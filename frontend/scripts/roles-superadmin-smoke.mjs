#!/usr/bin/env node
/**
 * Browser smoke for the roles screen of the admin (feature 64,
 * `roles_editing_superadmin_only_ui`).
 *
 * What it proves: what each role SEES on the Permisos tab of /admin. The
 * superadmin keeps the three write actions (add role, edit role, save
 * permissions), anybody else sees a read-only table with a note, the
 * protected `superadmin` role cannot be renamed from the dialog, and a
 * refused write shows the reason of the backend in the toast.
 *
 * It drives the real production build (dist/frontend/browser) served by a
 * local static server that proxies /api/* to the real backend on :3000 — the
 * API is NOT mocked. The only interception is one case on purpose (d2: the
 * 403 of the toast), which is announced in the JSON.
 *
 * Usage: node scripts/roles-superadmin-smoke.mjs
 * Env:   SMOKE_PORT (default 4381)
 *        SMOKE_BACKEND (default http://localhost:3000)
 *        SMOKE_SUPERADMIN_PASSWORD (overrides the password read from the seed)
 */

import { chromium } from 'playwright';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT_DIR = join(ROOT, 'progress');
const JSON_PATH = join(OUT_DIR, 'roles_superadmin_smoke.json');
const DIST_DIR = join(ROOT, 'dist', 'frontend', 'browser');

const PORT = Number(process.env.SMOKE_PORT || 4381);
const BACKEND = process.env.SMOKE_BACKEND || 'http://localhost:3000';
const BASE_URL = `http://localhost:${PORT}`;

const VIEWPORTS = [
  { name: '1280x900', width: 1280, height: 900 },
  { name: '375x812', width: 375, height: 812 },
];

const READ_ONLY_NOTE = 'Solo un superadmin puede crear roles y cambiar sus permisos';
const PROTECTED_HINT = 'El rol superadmin no se puede renombrar';
const RESERVED_MESSAGE = 'El nombre superadmin está reservado';
const FORBIDDEN_MESSAGE = 'Solo un superadmin puede modificar roles y permisos';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const cases = [];
const teardown = [];

function addCase(entry) {
  cases.push(entry);
  console.log(`[${entry.pass ? 'PASS' : 'FAIL'}] ${entry.case} (${entry.role}, ${entry.viewport})`);
  if (!entry.pass) {
    console.log(`        esperado: ${entry.expected}`);
    console.log(`        real:     ${entry.actual}`);
  }
}

// A case that throws is a failed case, not a crashed run: the reason goes to
// the JSON so the handoff can tell a broken flow from a broken expectation.
async function runCase(id, role, viewport, fn) {
  try {
    const result = await fn();
    addCase({ case: id, role, viewport, ...result, pass: result.pass !== false });
  } catch (err) {
    addCase({
      case: id,
      role,
      viewport,
      expected: 'the flow reaches the screen and the assertion holds',
      actual: `ERROR: ${err.message}`,
      pass: false,
    });
  }
}

// ---------- the build must be fresh ----------

function newestSourceMtime(dir) {
  let newest = 0;
  let newestPath = '';
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = newestSourceMtime(full);
      if (found.mtime > newest) {
        newest = found.mtime;
        newestPath = found.path;
      }
      continue;
    }
    const mtime = statSync(full).mtimeMs;
    if (mtime > newest) {
      newest = mtime;
      newestPath = full;
    }
  }
  return { mtime: newest, path: newestPath };
}

function assertFreshBuild() {
  const indexPath = join(DIST_DIR, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error(`No hay build en ${DIST_DIR} — corre "pnpm run build" antes del smoke.`);
  }
  const built = statSync(indexPath).mtimeMs;
  const newest = newestSourceMtime(join(ROOT, 'src', 'app'));
  if (newest.mtime > built) {
    throw new Error(
      `El build en dist/ es más viejo que ${newest.path.replace(ROOT + '/', '')} — corre "pnpm run build" antes del smoke.`,
    );
  }
}

// ---------- the password of the superadmin ----------

// The password is not written in this file: it is read from the seed of the
// backend repo (a sibling of this one) so the script never carries a
// credential. SMOKE_SUPERADMIN_PASSWORD wins when it is set.
function readSuperadminPassword() {
  const override = process.env.SMOKE_SUPERADMIN_PASSWORD;
  if (override) return override;

  const seedPath = resolve(ROOT, '..', 'backend', 'src', 'seed.ts');
  if (!existsSync(seedPath)) {
    throw new Error(
      `No se encuentra el seed del backend en ${seedPath} — usa SMOKE_SUPERADMIN_PASSWORD.`,
    );
  }
  const seed = readFileSync(seedPath, 'utf8');
  const usernameAt = seed.indexOf("username: 'superadmin'");
  const hashes = [...seed.matchAll(/bcrypt\.hash\(\s*['"]([^'"]+)['"]/g)];
  const own = hashes.filter((m) => usernameAt === -1 || m.index < usernameAt).pop();
  if (!own)
    throw new Error(
      'No se encontró la contraseña del superadmin en el seed — usa SMOKE_SUPERADMIN_PASSWORD.',
    );
  return own[1];
}

// ---------- the static server with the API proxy ----------

let server = null;

function proxyToBackend(req, res, url) {
  const target = new URL(url.pathname + url.search, BACKEND);
  const headers = {};
  for (const name of [
    'authorization',
    'x-institution-id',
    'content-type',
    'content-length',
    'accept',
  ]) {
    const value = req.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      path: target.pathname + target.search,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      const out = { ...upstreamRes.headers };
      delete out['transfer-encoding'];
      delete out['connection'];
      delete out['keep-alive'];
      res.writeHead(upstreamRes.statusCode, out);
      upstreamRes.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`El backend no respondió: ${err.message}`);
  });
  req.pipe(upstream);
}

function startServer() {
  return new Promise((resolveReady, rejectReady) => {
    server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url, BASE_URL);
        if (url.pathname.startsWith('/api/')) {
          proxyToBackend(req, res, url);
          return;
        }
        let filePath = join(DIST_DIR, decodeURIComponent(url.pathname));
        let stat = null;
        try {
          stat = statSync(filePath);
        } catch {
          stat = null;
        }
        if (!stat || !stat.isFile()) {
          const ext = extname(url.pathname);
          if (ext && ext !== '.html') {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found');
            return;
          }
          filePath = join(DIST_DIR, 'index.html');
        }
        res.writeHead(200, {
          'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        createReadStream(filePath).pipe(res);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(String(err));
      }
    });
    server.on('error', rejectReady);
    server.listen(PORT, '127.0.0.1', () => resolveReady());
  });
}

function stopServer() {
  return new Promise((resolveStop) => {
    if (!server) return resolveStop();
    server.close(() => resolveStop());
  });
}

// ---------- the API, through the proxy of the smoke server ----------

async function apiFetch(path, { method = 'GET', token, institutionId, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (institutionId !== undefined && institutionId !== null)
    headers['X-Institution-Id'] = String(institutionId);
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let payload;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  return { status: res.status, body: payload };
}

// ---------- the browser ----------

async function login(page, username, password) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  await page.waitForURL('**/home', { timeout: 30000 });
}

async function openPermissions(page) {
  // The list of roles fills the select asynchronously: the panel must not be
  // opened before GET /api/roles answers, or it opens empty.
  const rolesLoaded = page.waitForResponse(
    (res) => /\/api\/roles(\?|$)/.test(res.url()) && res.request().method() === 'GET',
    { timeout: 30000 },
  );
  await page.goto(`${BASE_URL}/admin?tab=permissions`, { waitUntil: 'domcontentloaded' });
  await page
    .locator('.tab-content mat-select')
    .first()
    .waitFor({ state: 'visible', timeout: 30000 });
  await rolesLoaded;
}

async function selectRole(page, roleName) {
  const select = page.locator('.tab-content mat-select').first();
  const options = page.locator('mat-option');
  const exact = new RegExp(`^\\s*${roleName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);

  for (let attempt = 0; attempt < 3; attempt++) {
    // The select of the tab does not open with a plain click (the placeholder
    // of the empty field swallows it) — the same forced click the other
    // smokes of this repo use.
    await select.click({ force: true });
    try {
      await options.first().waitFor({ state: 'visible', timeout: 5000 });
      const option = options.filter({ hasText: exact }).first();
      await option.waitFor({ state: 'visible', timeout: 5000 });
      await option.click();
      return;
    } catch {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
  }
  throw new Error(`No se pudo elegir el rol "${roleName}" en el selector.`);
}

async function waitForPermissionTable(page) {
  await page.locator('.tab-content table.data-table').waitFor({ state: 'visible', timeout: 20000 });
}

// The toasts of one run can overlap (an error toast lives 4s), so the helper
// waits for the one that carries the expected text instead of taking the last
// one on screen.
async function toastMessage(page, { timeout = 10000, contains } = {}) {
  const deadline = Date.now() + timeout;
  let last = '';
  while (Date.now() < deadline) {
    const toasts = page.locator('.app-toast-panel .message');
    const count = await toasts.count();
    for (let i = 0; i < count; i++) {
      const text = (await toasts.nth(i).innerText()).trim();
      if (!contains || text.includes(contains)) return text;
      last = text;
    }
    await page.waitForTimeout(200);
  }
  return last;
}

const tab = (page) => page.locator('.tab-content');
const addRoleButton = (page) => tab(page).getByRole('button', { name: 'Agregar rol' });
const editRoleButton = (page) => tab(page).locator('button:has(mat-icon:text-is("edit"))');
const savePermissionsButton = (page) => tab(page).getByRole('button', { name: 'Guardar permisos' });

// ---------- the run ----------

async function main() {
  const startedAt = new Date().toISOString();
  const commands = ['pnpm run build', 'node scripts/roles-superadmin-smoke.mjs'];

  assertFreshBuild();

  const superadminPassword = readSuperadminPassword();
  const stamp = Date.now();
  const disposableUsername = `zz-smoke-rector-${stamp}`;
  const disposablePassword = `Smoke-${stamp}-aB3`;
  const disposableRoleName = `zz-smoke-role-${stamp}`;

  let browser = null;
  let disposableUserId = null;
  let disposableRoleId = null;
  let institutionId = null;
  let superadminToken = null;

  await startServer();
  console.log(`Servidor del build en ${BASE_URL} (API → ${BACKEND})`);

  try {
    browser = await chromium.launch({ headless: true });

    // --- the superadmin signs in through the real form ---
    const superadminContext = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    const superadminPage = await superadminContext.newPage();
    await login(superadminPage, 'superadmin', superadminPassword);
    superadminToken = await superadminPage.evaluate(
      () => localStorage.getItem('token') || sessionStorage.getItem('token'),
    );
    if (!superadminToken) throw new Error('El login del superadmin no devolvió un token.');

    // --- the disposable fixtures ---
    const institutions = await apiFetch('/api/institutions', { token: superadminToken });
    const active = (institutions.body || []).find((i) => i.isActive);
    if (!active) throw new Error('No hay una institución activa en la base de desarrollo.');
    institutionId = active.id;

    const roles = await apiFetch('/api/roles', { token: superadminToken });
    const rectorRole = (roles.body || []).find((r) => r.name === 'rector');
    if (!rectorRole) throw new Error('No se encontró el rol rector en la base de desarrollo.');

    const created = await apiFetch('/api/users', {
      method: 'POST',
      token: superadminToken,
      institutionId,
      body: {
        username: disposableUsername,
        password: disposablePassword,
        fullName: 'Smoke Rector',
        roleId: rectorRole.id,
        institutionId,
      },
    });
    if (created.status !== 201) {
      throw new Error(
        `No se pudo crear el usuario descartable: ${created.status} ${JSON.stringify(created.body)}`,
      );
    }
    disposableUserId = created.body.id;

    const modules = await apiFetch(`/api/users/${disposableUserId}/modules`, {
      method: 'PUT',
      token: superadminToken,
      institutionId,
      body: { moduleKeys: ['admin'] },
    });
    if (modules.status !== 200) {
      throw new Error(
        `No se pudo dar el módulo admin: ${modules.status} ${JSON.stringify(modules.body)}`,
      );
    }

    // A disposable role with one permission row: the table of permissions
    // only renders when the role has rows, and saving it touches nothing real.
    const roleCreated = await apiFetch('/api/roles', {
      method: 'POST',
      token: superadminToken,
      body: { name: disposableRoleName, description: 'Rol descartable del smoke' },
    });
    if (roleCreated.status !== 201) {
      throw new Error(
        `No se pudo crear el rol descartable: ${roleCreated.status} ${JSON.stringify(roleCreated.body)}`,
      );
    }
    disposableRoleId = roleCreated.body.id;
    const seeded = await apiFetch(`/api/roles/permissions/${disposableRoleId}`, {
      method: 'PUT',
      token: superadminToken,
      body: [
        { resource: 'roles', canRead: true, canCreate: false, canUpdate: false, canDelete: false },
      ],
    });
    if (seeded.status !== 200) {
      throw new Error(`No se pudieron sembrar los permisos del rol descartable: ${seeded.status}`);
    }

    // --- cases a and b, in both viewports ---
    for (const viewport of VIEWPORTS) {
      const tag = viewport.name;

      // ---------- a: the user who is not the superadmin ----------
      const rectorContext = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        serviceWorkers: 'block',
      });
      const rectorPage = await rectorContext.newPage();
      await login(rectorPage, disposableUsername, disposablePassword);
      await openPermissions(rectorPage);
      await selectRole(rectorPage, 'rector');
      await waitForPermissionTable(rectorPage);

      await runCase('a1-sin-acciones-de-escritura', 'rector', tag, async () => {
        const add = await addRoleButton(rectorPage).count();
        const edit = await editRoleButton(rectorPage).count();
        const save = await savePermissionsButton(rectorPage).count();
        const pass = add === 0 && edit === 0 && save === 0;
        return {
          expected: '0 botones "Agregar rol", 0 íconos de editar y 0 botones "Guardar permisos"',
          actual: `botón "Agregar rol": ${add}, ícono de editar: ${edit}, botón "Guardar permisos": ${save}`,
          pass,
        };
      });

      await runCase('a2-la-lectura-sigue-disponible', 'rector', tag, async () => {
        const selectVisible = await tab(rectorPage).locator('mat-select').first().isVisible();
        const tableVisible = await tab(rectorPage).locator('table.data-table').isVisible();
        const rows = await tab(rectorPage).locator('table.data-table tbody tr').count();
        const noteVisible = await rectorPage
          .getByText(READ_ONLY_NOTE, { exact: false })
          .isVisible();
        const pass = selectVisible && tableVisible && rows > 0 && noteVisible;
        return {
          expected:
            'el selector de rol y la tabla de permisos se renderizan, con filas y la nota de solo lectura',
          actual: `selector visible: ${selectVisible}, tabla visible: ${tableVisible}, filas: ${rows}, nota visible: ${noteVisible}`,
          pass,
        };
      });

      await runCase('a3-los-checkboxes-estan-deshabilitados', 'rector', tag, async () => {
        const all = tab(rectorPage).locator('table.data-table input[type=checkbox]');
        const total = await all.count();
        const disabled = await tab(rectorPage)
          .locator('table.data-table input[type=checkbox]:disabled')
          .count();
        const pass = total > 0 && total === disabled;
        return {
          expected: 'todos los checkboxes de la tabla deshabilitados',
          actual: `${disabled} de ${total} checkboxes deshabilitados`,
          pass,
        };
      });

      await rectorContext.close();

      // ---------- b: the superadmin ----------
      const adminContext = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        serviceWorkers: 'block',
      });
      const adminPage = await adminContext.newPage();
      const putPermissions = [];
      adminPage.on('request', (req) => {
        if (req.method() === 'PUT' && req.url().includes('/api/roles/permissions/')) {
          putPermissions.push({ url: req.url(), body: req.postData() });
        }
      });
      await login(adminPage, 'superadmin', superadminPassword);
      await openPermissions(adminPage);
      await selectRole(adminPage, disposableRoleName);
      await waitForPermissionTable(adminPage);

      await runCase('b1-las-acciones-estan-visibles-y-habilitadas', 'superadmin', tag, async () => {
        const add = addRoleButton(adminPage);
        const edit = editRoleButton(adminPage);
        const save = savePermissionsButton(adminPage);
        const addVisible = await add.isVisible();
        const editVisible = await edit.isVisible();
        const saveVisible = await save.isVisible();
        const addEnabled = addVisible ? await add.isEnabled() : false;
        const editEnabled = editVisible ? await edit.isEnabled() : false;
        const saveEnabled = saveVisible ? await save.isEnabled() : false;
        const pass =
          addVisible && editVisible && saveVisible && addEnabled && editEnabled && saveEnabled;
        return {
          expected: 'las tres acciones visibles y habilitadas',
          actual: `agregar: ${addVisible}/${addEnabled}, editar: ${editVisible}/${editEnabled}, guardar: ${saveVisible}/${saveEnabled} (visible/habilitado)`,
          pass,
        };
      });

      await runCase('b2-guardar-permisos-emite-put-y-avisa', 'superadmin', tag, async () => {
        putPermissions.length = 0;
        await savePermissionsButton(adminPage).click();
        const message = await toastMessage(adminPage, { contains: 'Permisos guardados' });
        const request = putPermissions[0];
        const pass =
          !!request &&
          request.url.includes(`/api/roles/permissions/${disposableRoleId}`) &&
          message === 'Permisos guardados';
        return {
          expected: `PUT /api/roles/permissions/${disposableRoleId} y el toast "Permisos guardados"`,
          actual: request
            ? `petición ${request.url.replace(BASE_URL, '')} con cuerpo ${request.body}, toast "${message}"`
            : `no se emitió ninguna PUT /api/roles/permissions/, toast "${message}"`,
          pass,
        };
      });

      await adminContext.close();
    }

    // ---------- c: the protected role cannot be renamed ----------
    const cContext = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    const cPage = await cContext.newPage();
    const putRoles = [];
    cPage.on('request', (req) => {
      if (req.method() === 'PUT' && /\/api\/roles\/\d+$/.test(req.url())) {
        putRoles.push({ url: req.url(), body: req.postData() });
      }
    });
    await login(cPage, 'superadmin', superadminPassword);
    await openPermissions(cPage);
    await selectRole(cPage, 'superadmin');
    await waitForPermissionTable(cPage);
    await editRoleButton(cPage).click();
    const dialog = cPage.locator('mat-dialog-container');
    await dialog.waitFor({ state: 'visible', timeout: 15000 });

    await runCase(
      'c1-el-nombre-del-rol-protegido-esta-bloqueado',
      'superadmin',
      '1280x900',
      async () => {
        const nameInput = dialog.locator(
          'mat-form-field:has(mat-label:text-is("Nombre")) input[matInput]',
        );
        const disabled = await nameInput.isDisabled();
        const hintVisible = await dialog.getByText(PROTECTED_HINT, { exact: false }).isVisible();
        const pass = disabled && hintVisible;
        return {
          expected:
            'el input de nombre deshabilitado y la pista "El rol superadmin no se puede renombrar" visible',
          actual: `input deshabilitado: ${disabled}, pista visible: ${hintVisible}`,
          pass,
        };
      },
    );

    await runCase(
      'c2-guardar-el-rol-protegido-no-envia-el-nombre',
      'superadmin',
      '1280x900',
      async () => {
        const description = await dialog
          .locator(
            'mat-form-field:has(mat-label:text-is("Descripción (opcional)")) input[matInput]',
          )
          .inputValue();
        putRoles.length = 0;
        await dialog.getByRole('button', { name: 'Guardar' }).click();
        await cPage.waitForTimeout(1500);
        const request = putRoles[0];
        const body = request ? JSON.parse(request.body || '{}') : null;
        const hasName = body ? Object.prototype.hasOwnProperty.call(body, 'name') : true;
        const sameDescription = body ? body.description === description : false;
        const pass = !!request && !hasName && sameDescription;
        return {
          expected: `PUT /api/roles/<id> sin "name" en el cuerpo (la descripción se guarda igual: "${description}")`,
          actual: request
            ? `petición ${request.url.replace(BASE_URL, '')} con cuerpo ${request.body}`
            : 'no se emitió ninguna PUT /api/roles/<id>',
          pass,
        };
      },
    );

    await cContext.close();

    // ---------- d: a refused write shows the reason of the backend ----------
    const dContext = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    const dPage = await dContext.newPage();
    const responses = [];
    dPage.on('response', (res) => {
      if (res.url().includes('/api/roles'))
        responses.push({ url: res.url(), status: res.status() });
    });
    await login(dPage, 'superadmin', superadminPassword);
    await openPermissions(dPage);

    await runCase('d1-crear-el-rol-superadmin-responde-409', 'superadmin', '1280x900', async () => {
      await addRoleButton(dPage).click();
      const dialog = dPage.locator('mat-dialog-container');
      await dialog.waitFor({ state: 'visible', timeout: 15000 });
      await dialog
        .locator('mat-form-field:has(mat-label:text-is("Nombre")) input[matInput]')
        .fill('superadmin');
      responses.length = 0;
      await dialog.getByRole('button', { name: 'Crear' }).click();
      const message = await toastMessage(dPage, { contains: RESERVED_MESSAGE });
      const created = responses.find((r) => r.url.endsWith('/api/roles') && r.status === 201);
      const conflict = responses.find((r) => r.url.endsWith('/api/roles') && r.status === 409);
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
      const pass = !!conflict && !created && message === RESERVED_MESSAGE;
      return {
        expected: `409 con el toast "${RESERVED_MESSAGE}" y ningún rol creado`,
        actual: `respuestas ${JSON.stringify(responses)}, toast "${message}"`,
        pass,
      };
    });

    await runCase('d2-un-403-muestra-el-motivo-del-backend', 'superadmin', '1280x900', async () => {
      // Only this one request is intercepted: the 403 of the toast cannot be
      // produced by the real backend while signed in as the superadmin.
      let intercepted = 0;
      await dPage.route(/\/api\/roles\/permissions\/\d+$/, (route) => {
        // Only the write is intercepted: the read of the permissions has to
        // reach the backend, or the table never renders.
        if (route.request().method() !== 'PUT') return route.continue();
        intercepted++;
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ error: FORBIDDEN_MESSAGE }),
        });
      });
      await selectRole(dPage, disposableRoleName);
      await waitForPermissionTable(dPage);
      await savePermissionsButton(dPage).click();
      const message = await toastMessage(dPage, { contains: FORBIDDEN_MESSAGE });
      await dPage.unroute(/\/api\/roles\/permissions\/\d+$/);
      const pass = intercepted === 1 && message === FORBIDDEN_MESSAGE;
      return {
        expected: `el toast "${FORBIDDEN_MESSAGE}" (petición interceptada con 403)`,
        actual: `peticiones interceptadas: ${intercepted}, toast "${message}"`,
        pass,
      };
    });

    await dContext.close();
  } finally {
    // ---------- teardown ----------
    if (disposableUserId !== null) {
      const res = await apiFetch(`/api/users/${disposableUserId}`, {
        method: 'DELETE',
        token: superadminToken,
        institutionId,
      });
      teardown.push({
        what: `${disposableUsername} (usuario descartable)`,
        action: `DELETE /api/users/${disposableUserId}`,
        result:
          res.status === 204 ? 'soft-deleted (deleted_at + is_active=false)' : `HTTP ${res.status}`,
      });
    }
    if (disposableRoleId !== null) {
      const res = await apiFetch(`/api/roles/${disposableRoleId}`, {
        method: 'DELETE',
        token: superadminToken,
      });
      teardown.push({
        what: `${disposableRoleName} (rol descartable)`,
        action: `DELETE /api/roles/${disposableRoleId}`,
        result:
          res.status === 204 ? 'soft-deleted (deleted_at + is_active=false)' : `HTTP ${res.status}`,
      });
    }

    // Sweep: every leftover of an earlier run (a user or a role whose name
    // starts with zz-smoke-) is soft-deleted too, so the development database
    // does not accumulate the fixtures of the smoke.
    if (superadminToken) {
      const users = await apiFetch('/api/users', { token: superadminToken, institutionId });
      for (const user of users.body || []) {
        if (typeof user.username !== 'string' || !user.username.startsWith('zz-smoke-')) continue;
        if (user.id === disposableUserId) continue;
        const res = await apiFetch(`/api/users/${user.id}`, {
          method: 'DELETE',
          token: superadminToken,
          institutionId,
        });
        teardown.push({
          what: `${user.username} (resto de una corrida anterior)`,
          action: `DELETE /api/users/${user.id}`,
          result:
            res.status === 204
              ? 'soft-deleted (deleted_at + is_active=false)'
              : `HTTP ${res.status}`,
        });
      }
      const roles = await apiFetch('/api/roles', { token: superadminToken });
      for (const role of roles.body || []) {
        if (typeof role.name !== 'string' || !role.name.startsWith('zz-smoke-')) continue;
        if (role.id === disposableRoleId) continue;
        const res = await apiFetch(`/api/roles/${role.id}`, {
          method: 'DELETE',
          token: superadminToken,
        });
        teardown.push({
          what: `${role.name} (resto de una corrida anterior)`,
          action: `DELETE /api/roles/${role.id}`,
          result:
            res.status === 204
              ? 'soft-deleted (deleted_at + is_active=false)'
              : `HTTP ${res.status}`,
        });
      }
    }

    if (browser) await browser.close();
    await stopServer();
  }

  const failed = cases.filter((c) => !c.pass).length;
  const report = {
    feature: 'roles_editing_superadmin_only_ui',
    generatedAt: new Date().toISOString(),
    startedAt,
    baseUrl: BASE_URL,
    backend: BACKEND,
    build: 'dist/frontend/browser (pnpm run build)',
    commands,
    notes: [
      'Los casos a, b, c y d1 corren contra el backend real; no se mockea /api/*.',
      'El caso d2 intercepta SOLO la PUT /api/roles/permissions/:id para provocar el 403 que el backend no concede al superadmin.',
      'El caso c2 guarda el rol real superadmin con su MISMA descripción: no cambia ningún dato.',
      'El caso b2 guarda los permisos del rol descartable, sin tocarlos: el cuerpo es el mismo que ya estaba.',
      'Los deletes del backend son soft-delete: el usuario y el rol quedan con deleted_at.',
    ],
    cases,
    summary: { total: cases.length, passed: cases.length - failed, failed },
    teardown,
  };

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(JSON_PATH, JSON.stringify(report, null, 2) + '\n');

  console.log('');
  console.log(
    `Resumen: ${report.summary.passed}/${report.summary.total} casos OK, ${failed} fallidos.`,
  );
  for (const entry of teardown) {
    console.log(`  limpieza: ${entry.what} → ${entry.action} → ${entry.result}`);
  }
  console.log(`JSON: ${JSON_PATH}`);

  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`El smoke no pudo terminar: ${err.message}`);
  try {
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(
      JSON_PATH,
      JSON.stringify(
        {
          feature: 'roles_editing_superadmin_only_ui',
          generatedAt: new Date().toISOString(),
          baseUrl: BASE_URL,
          backend: BACKEND,
          commands: ['pnpm run build', 'node scripts/roles-superadmin-smoke.mjs'],
          cases,
          summary: {
            total: cases.length,
            passed: cases.filter((c) => c.pass).length,
            failed: cases.filter((c) => !c.pass).length + 1,
          },
          teardown,
          error: err.message,
        },
        null,
        2,
      ) + '\n',
    );
  } catch {
    // the report is a nice-to-have; the message above is the real failure
  }
  process.exitCode = 1;
});
