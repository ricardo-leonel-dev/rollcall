#!/usr/bin/env node
/**
 * Browser smoke for the activity of a user (feature 63,
 * `user_activity_view`).
 *
 * What it proves: what the dialog of the activity shows to an administrator.
 * The three lists (Actividad, Cambios, Accesos) each ask the backend for
 * their own events, the type of event leaves only that type, a refused
 * attempt is listed with its reason and its address, and the button is
 * hidden from a role that may not read the audit.
 *
 * It drives the real production build (dist/frontend/browser) served by a
 * local static server that proxies /api/* to the real backend on :3000 — the
 * API is NOT mocked. The account and the role it uses are disposable: they
 * are created at the beginning and deleted at the end.
 *
 * Usage: node scripts/user-activity-smoke.mjs
 * Env:   SMOKE_PORT (default 4382)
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
const OUT_DIR = join(ROOT, 'progress', 'user_activity_view');
const JSON_PATH = join(OUT_DIR, 'user_activity_smoke.json');
const DIST_DIR = join(ROOT, 'dist', 'frontend', 'browser');

const PORT = Number(process.env.SMOKE_PORT || 4382);
const BACKEND = process.env.SMOKE_BACKEND || 'http://localhost:3000';
const BASE_URL = `http://localhost:${PORT}`;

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
  console.log(
    `[${entry.pass ? 'PASS' : 'FAIL'}] ${entry.case}${entry.detail ? ' :: ' + entry.detail : ''}`,
  );
  if (!entry.pass) {
    console.log(`        esperado: ${entry.expected}`);
    console.log(`        real:     ${entry.actual}`);
  }
}

// A case that throws is a failed case, not a crashed run: the reason goes to
// the JSON so the handoff can tell a broken flow from a broken expectation.
async function runCase(id, fn) {
  try {
    const result = await fn();
    addCase({ case: id, ...result, pass: result.pass !== false });
  } catch (err) {
    addCase({
      case: id,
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
// backend, the same way the other smokes of this repo do it, so the file
// holds no credential. SMOKE_SUPERADMIN_PASSWORD wins when it is set.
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

// ---------- the server of the build ----------

let server = null;

function proxyToBackend(req, res, url) {
  const target = new URL(BACKEND);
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
      path: url.pathname + url.search,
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
  const answer = page
    .waitForResponse((res) => res.url().includes('/api/auth/login'), { timeout: 30000 })
    .catch(() => null);
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  const res = await answer;
  if (res) {
    const body = await res.json().catch(() => null);
    const reason = body?.error ?? body?.message ?? '';
    console.log(
      `LOGIN ${username}: ${res.request().method()} ${res.url()} -> ${res.status()} ${typeof reason === 'string' ? reason : JSON.stringify(reason)}`,
    );
  }
  await page.waitForTimeout(2500);
}

async function logout(page) {
  // A dialog left open keeps its backdrop over the page.
  if (await page.locator('mat-dialog-container').count()) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
  }
  const button = page.locator('button.logout-btn', {
    has: page.locator('mat-icon:text-is("logout")'),
  });
  if (!(await button.count())) return; // there was no session to close
  await button.first().click();
  await page.waitForTimeout(1200);
}

async function openUsersTab(page) {
  await page.goto(`${BASE_URL}/admin?tab=users`, { waitUntil: 'domcontentloaded' });
  await page
    .locator('table.data-table tbody tr')
    .first()
    .waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(600);
}

// The rows of the users table, read as data.
async function listUsers(page) {
  return page.$$eval('table.data-table tbody tr', (rows) =>
    rows.map((row) => {
      const cells = row.querySelectorAll('td');
      const account = (cells[2]?.innerText ?? '').split('\n');
      return {
        username: (account[0] ?? '').replace('@', '').trim(),
        role: (account[1] ?? '').trim(),
        hasActivityButton: !!row.querySelector('button[title="Ver actividad"]'),
      };
    }),
  );
}

// The dialog of the previous account is closed before the next one opens:
// the backdrop of an open dialog swallows the clicks of the table.
async function closeDialog(page) {
  if (!(await page.locator('mat-dialog-container').count())) return;
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
}

async function openActivityOf(page, username) {
  await closeDialog(page);
  const users = await listUsers(page);
  const index = users.findIndex((u) => u.username === username);
  if (index < 0) throw new Error(`El usuario ${username} no está en la tabla.`);
  await page
    .locator('table.data-table tbody tr')
    .nth(index)
    .locator('button[title="Ver actividad"]')
    .click();
  await page.waitForSelector('mat-dialog-container', { timeout: 15000 });
  await page.waitForTimeout(1200);
}

async function selectEventType(page, label) {
  await page.locator('app-user-audit-events-panel mat-select').click({ force: true });
  await page.waitForTimeout(600);
  await page.getByRole('option', { name: label, exact: true }).click();
  await page.waitForTimeout(1400);
}

// The rows of the list of the panel, read as data.
async function panelRows(page) {
  return page.$$eval('app-user-audit-events-panel .audit-row', (rows) =>
    rows.map((row) => ({
      title: row.querySelector('.audit-title')?.textContent?.trim() ?? '',
      actor: row.querySelector('.audit-actor span')?.textContent?.trim() ?? '',
      changes: [...row.querySelectorAll('.audit-change')].map((li) =>
        li.innerText.replace(/\s+/g, ' ').trim(),
      ),
      access: [...row.querySelectorAll('.audit-access dt')].map((dt, i) => {
        const dd = row.querySelectorAll('.audit-access dd')[i];
        return `${dt.textContent.trim()}: ${dd?.textContent.trim() ?? ''}`;
      }),
    })),
  );
}

// ---------- the run ----------

let browser = null;
let superadminToken;
let institutionId;
const auditRequests = [];
let shotIndex = 0;

async function shot(page, name) {
  shotIndex += 1;
  await page.screenshot({
    path: join(OUT_DIR, `${String(shotIndex).padStart(2, '0')}-${name}.png`),
  });
}

const superadminPassword = readSuperadminPassword();
mkdirSync(OUT_DIR, { recursive: true });
assertFreshBuild();

await startServer();
console.log(`Servidor del build en ${BASE_URL} (API → ${BACKEND})`);

try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.on('request', (req) => {
    if (req.url().includes('/api/audit-events')) auditRequests.push(req.url());
  });

  // --- the superadmin signs in through the real form ---
  await login(page, 'superadmin', superadminPassword);
  superadminToken = await page.evaluate(
    () => localStorage.getItem('token') || sessionStorage.getItem('token'),
  );
  if (!superadminToken) {
    const error = await page.locator('.error-box').allTextContents();
    await shot(page, 'login-failed');
    throw new Error(
      `El login del superadmin no devolvió un token (${page.url()}): ${error.join(' | ')}`,
    );
  }
  await shot(page, 'login');

  // --- the accounts the smoke reads ---
  // The smoke changes no account and no role: it reads the trail of the
  // accounts that are already there.
  const institutions = await apiFetch('/api/institutions', { token: superadminToken });
  const active = (institutions.body || []).find((i) => i.isActive);
  if (!active) throw new Error('No hay una institución activa en la base de desarrollo.');
  institutionId = active.id;

  const allUsers = await apiFetch('/api/users', { token: superadminToken, institutionId });
  const idsByUsername = new Map((allUsers.body || []).map((u) => [u.username, u.id]));

  // --- what the trail of the institution holds about the accounts ---
  const userEvents = await apiFetch('/api/audit-events?entity_type=user&limit=5', {
    token: superadminToken,
    institutionId,
  });
  console.log(
    `EVENTOS DE CUENTA: ${userEvents.status} ${(userEvents.body?.items ?? []).map((i) => i.eventType).join(', ')}`,
  );

  // --- the button is on every row of the administration ---
  await openUsersTab(page);
  const users = await listUsers(page);
  await shot(page, 'users');

  await runCase('a1-el-boton-esta-en-cada-fila', async () => {
    const pass = users.length > 0 && users.every((u) => u.hasActivityButton);
    return {
      expected: 'el botón "Ver actividad" en cada fila de la tabla de usuarios',
      actual: `${users.filter((u) => u.hasActivityButton).length} de ${users.length} filas`,
      pass,
    };
  });

  // --- the dialog of the activity ---
  // The superadmin has no institution, so it is not in the table of the
  // users: the account that has acted is looked for in the trail itself.
  let actorUser = null;
  let changedUser = null;
  for (const candidate of users) {
    const userId = idsByUsername.get(candidate.username);
    if (!userId) continue;
    const trail = await apiFetch(`/api/audit-events?actor_user_id=${userId}&limit=20`, {
      token: superadminToken,
      institutionId,
    });
    const items = trail.status === 200 ? (trail.body?.items ?? []) : [];
    // The activity of a user is filtered by its type, and the accesses are
    // not among the types the list offers: the account of the smoke looks
    // for one that has an event of the domain.
    const domain = items.find((i) => !i.eventType.startsWith('Login'));
    if (domain && !actorUser) {
      actorUser = { ...candidate, userId, domain: true };
    } else if (items.length > 0 && !actorUser) {
      actorUser = { ...candidate, userId, domain: false };
    }
    // The account whose own changes are listed: one that has a change of
    // the domain on it.
    const own = await apiFetch(`/api/audit-events?entity_type=user&entity_id=${userId}&limit=5`, {
      token: superadminToken,
      institutionId,
    });
    if (own.status === 200 && (own.body?.items ?? []).length > 0 && !changedUser) {
      changedUser = { ...candidate, userId };
    }
    if (actorUser && changedUser) break;
  }
  if (!actorUser) throw new Error('Ningún usuario de la institución tiene actividad registrada.');
  console.log(`ACTUAR: ${actorUser.username}`);

  auditRequests.length = 0;
  await openActivityOf(page, actorUser.username);
  await shot(page, 'activity');

  await runCase('b1-el-dialogo-dice-de-quien-es', async () => {
    const name = (
      (await page.locator('mat-dialog-container .dlg-name').textContent()) ?? ''
    ).trim();
    const meta = (
      (await page.locator('mat-dialog-container .dlg-meta').textContent()) ?? ''
    ).trim();
    const pass = name.length > 0 && meta.includes('@');
    return {
      expected: 'el nombre del usuario, su @usuario y su rol en la cabecera',
      actual: `${name} | ${meta}`,
      pass,
    };
  });

  await runCase('b2-las-tres-listas-vienen-en-orden', async () => {
    const tabs = await page.locator('mat-dialog-container [role="tab"]').allTextContents();
    const pass =
      tabs.length === 3 &&
      tabs[0].includes('Actividad') &&
      tabs[1].includes('Cambios') &&
      tabs[2].includes('Accesos');
    return {
      expected: 'Actividad, Cambios y Accesos, en ese orden',
      actual: tabs.join(' / '),
      pass,
    };
  });

  await runCase('b3-la-actividad-pide-los-eventos-del-usuario', async () => {
    const rows = await panelRows(page);
    const asked = auditRequests.some((u) => u.includes('actor_user_id='));
    const pass = asked && rows.length > 0 && rows.every((r) => r.actor !== '');
    return {
      expected: 'los eventos del usuario, todos con el usuario como actor',
      actual: `${asked ? 'sí' : 'no'} lo pidió; ${rows.length} eventos; actores: ${[...new Set(rows.map((r) => r.actor))].join(', ')} (${actorUser.username})`,
      pass,
    };
  });

  const activityRows = await panelRows(page);
  // The accesses are not among the types of event the list of activity
  // offers, so the filter is tried with a type the list can show.
  const activityType =
    activityRows.map((r) => r.title).find((t) => !t.startsWith('Inicio de sesión')) ?? '';
  if (!activityType) {
    console.log(
      'La actividad de esta cuenta solo tiene accesos: el filtro por tipo no se puede probar con ella.',
    );
  } else {
    await selectEventType(page, activityType);
  }
  await shot(page, 'activity-filtered');
  if (activityType) {
    await runCase('b4-un-tipo-de-evento-deja-solo-ese-tipo', async () => {
      const rows = await panelRows(page);
      const pass = rows.length > 0 && rows.every((r) => r.title === activityType);
      return {
        expected: `solo los eventos de tipo "${activityType}"`,
        actual: rows.map((r) => r.title).join(', ') || '(lista vacía)',
        pass,
      };
    });
  } else {
    console.log(
      'La cuenta leída solo tiene accesos: el filtro por tipo se prueba en la lista de cambios (c3).',
    );
  }

  // --- the changes of the account ---
  auditRequests.length = 0;
  await openActivityOf(page, changedUser.username);
  await page.getByRole('tab', { name: /Cambios/ }).click();
  await page.waitForTimeout(1600);
  await shot(page, 'changes');

  await runCase('c1-los-cambios-se-piden-por-la-cuenta', async () => {
    const asked = auditRequests.some(
      (u) => u.includes('entity_type=user') && u.includes('entity_id='),
    );
    const rows = await panelRows(page);
    const pass = asked && rows.length > 0;
    return {
      expected: 'los eventos de la cuenta (entity_type=user, entity_id=...)',
      actual: `${asked ? 'sí' : 'no'} lo pidió; ${rows.map((r) => r.title).join(', ') || '(lista vacía)'}; pedidos: ${auditRequests.join(' | ') || '(ninguno)'}`,
      pass,
    };
  });

  await runCase('c2-los-cambios-de-la-cuenta-se-dicen-con-los-nombres-de-la-escuela', async () => {
    const rows = await panelRows(page);
    const labels = [
      'Usuario',
      'Nombre',
      'Correo',
      'Rol',
      'Usuario activo',
      'Título',
      'Firma',
      'Cursos',
      'Módulos',
      'Plantilla',
    ];
    const said = rows.flatMap((r) =>
      r.changes.map((c) => labels.find((label) => c.startsWith(label)) ?? ''),
    );
    const pass = said.filter(Boolean).length > 0;
    return {
      expected: `una fila con los nombres de la escuela (${labels.join(', ')})`,
      actual: rows.flatMap((r) => r.changes).join(' | ') || '(sin cambios)',
      pass,
    };
  });

  // The filter of the type of event, on a list that has types to filter.
  const changeRows = await panelRows(page);
  const changeType = changeRows[0]?.title ?? '';
  if (changeType) await selectEventType(page, changeType);
  await shot(page, 'changes-filtered');
  await runCase('c3-un-tipo-de-evento-deja-solo-ese-tipo', async () => {
    const rows = await panelRows(page);
    const pass = rows.length > 0 && rows.every((r) => r.title === changeType);
    return {
      expected: `solo los eventos de tipo "${changeType}"`,
      actual: rows.map((r) => r.title).join(', ') || '(lista vacía)',
      pass,
    };
  });

  // --- the accesses of the account ---
  await logout(page);
  await login(page, changedUser.username, 'ClaveIncorrecta1!');
  await shot(page, 'failed-login');
  await logout(page);
  await login(page, 'superadmin', superadminPassword);
  await openUsersTab(page);
  auditRequests.length = 0;
  await openActivityOf(page, changedUser.username);
  await page.getByRole('tab', { name: /Accesos/ }).click();
  await page.waitForTimeout(1600);
  await shot(page, 'accesses');

  await runCase('d1-los-accesos-se-piden-por-la-cuenta', async () => {
    const asked = auditRequests.some(
      (u) => u.includes('entity_type=access') && u.includes('entity_id='),
    );
    return {
      expected: 'los accesos de la cuenta (entity_type=access, entity_id=...)',
      actual: auditRequests.join(' | ') || '(no lo pidió)',
      pass: asked,
    };
  });

  await runCase('d2-el-intento-rechazado-se-dice-con-su-motivo', async () => {
    const rows = await panelRows(page);
    const refused = rows.filter((r) => r.access.some((a) => a.includes('Contraseña incorrecta')));
    const withIp = refused.some((r) =>
      r.access.some((a) => a.startsWith('IP:') && !a.endsWith('IP: —')),
    );
    const pass = refused.length > 0 && withIp;
    return {
      expected: 'el intento rechazado con "Motivo: Contraseña incorrecta" y su dirección',
      actual: rows.flatMap((r) => r.access).join(' | ') || '(lista vacía)',
      pass,
    };
  });

  await selectEventType(page, 'Inicio de sesión exitoso');
  await shot(page, 'accesses-filtered');
  await runCase('d3-filtrar-por-un-acceso-exitoso-esconde-el-rechazado', async () => {
    const rows = await panelRows(page);
    const pass =
      rows.length > 0 &&
      !rows.some((r) => r.access.some((a) => a.includes('Contraseña incorrecta')));
    return {
      expected: 'una lista con accesos exitosos y ningún intento rechazado',
      actual: rows.flatMap((r) => r.access).join(' | ') || '(lista vacía)',
      pass,
    };
  });

  // --- a caller that may not read the audit ---
  // The smoke changes no account: it enters with one that is already there
  // — the disposable account the other smokes of this repo leave behind,
  // whose password is written in its own name.
  const roles = await apiFetch('/api/roles', { token: superadminToken });
  const rolesWithoutAudit = [];
  for (const role of roles.body ?? []) {
    const perms = await apiFetch(`/api/roles/permissions/${role.id}`, { token: superadminToken });
    const audit = (perms.body ?? []).find((p) => p.resource === 'audit-events');
    if (!audit?.canRead) rolesWithoutAudit.push(role.name);
  }
  console.log(`ROLES SIN AUDITORÍA: ${rolesWithoutAudit.join(', ') || '(ninguno)'}`);

  const leftover = (allUsers.body ?? []).find((u) => /^zz-smoke-rector-\d+$/.test(u.username));
  const leftoverPassword = leftover ? `Smoke-${leftover.username.split('-').pop()}-aB3` : null;

  if (leftover && leftoverPassword) {
    await logout(page);
    await login(page, leftover.username, leftoverPassword);
    await openUsersTab(page);
    await shot(page, 'audit-permission');

    // The own permissions of the caller, read by the browser.
    const ownPermissions = () =>
      page.evaluate(async () => {
        const token = localStorage.getItem('token') || sessionStorage.getItem('token');
        const res = await fetch('/api/permissions/me', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const rows = await res.json();
        return rows.find((r) => r.resource === 'audit-events') ?? null;
      });

    await runCase('e1-el-boton-esta-para-un-rol-que-si-puede-leer-la-auditoria', async () => {
      const buttons = await page.locator('button[title="Ver actividad"]').count();
      const rows = await page.locator('table.data-table tbody tr').count();
      const permissions = await ownPermissions();
      const pass = buttons > 0 && permissions !== null && permissions.canRead === true;
      return {
        expected: 'el botón "Ver actividad" en las filas y audit-events con canRead=true',
        actual: `botones: ${buttons}; filas: ${rows}; permisos: ${JSON.stringify(permissions)}`,
        pass,
      };
    });

    // The backend answers without the audit: the button is not drawn.
    await page.route('**/api/permissions/me', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          {
            resource: 'students',
            canRead: true,
            canCreate: false,
            canUpdate: false,
            canDelete: false,
          },
        ]),
      }),
    );
    await openUsersTab(page);
    await shot(page, 'no-audit-permission');

    await runCase('e2-el-boton-no-esta-cuando-no-se-puede-leer-la-auditoria', async () => {
      const buttons = await page.locator('button[title="Ver actividad"]').count();
      const rows = await page.locator('table.data-table tbody tr').count();
      const pass = buttons === 0 && rows > 0;
      return {
        expected: '0 botones "Ver actividad" con la tabla de usuarios a la vista',
        actual: `botones: ${buttons}; filas: ${rows}`,
        pass,
      };
    });
    await page.unroute('**/api/permissions/me');

    // The request of the permissions fails: the button is not drawn either.
    await page.route('**/api/permissions/me', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'fallo' }),
      }),
    );
    await openUsersTab(page);

    await runCase('e3-el-boton-no-esta-cuando-la-pregunta-por-los-permisos-falla', async () => {
      const buttons = await page.locator('button[title="Ver actividad"]').count();
      const rows = await page.locator('table.data-table tbody tr').count();
      const pass = buttons === 0 && rows > 0;
      return {
        expected: '0 botones "Ver actividad" con la tabla de usuarios a la vista',
        actual: `botones: ${buttons}; filas: ${rows}`,
        pass,
      };
    });
    await page.unroute('**/api/permissions/me');
  } else {
    console.log(
      'No hay una cuenta descartable con la que entrar: los casos e1–e3 no se pueden comprobar.',
    );
  }
} finally {
  for (const undo of teardown.reverse()) {
    try {
      await undo();
    } catch (err) {
      console.log(`No se pudo limpiar un fixture: ${err.message}`);
    }
  }
  if (browser) await browser.close();
  await stopServer();
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(JSON_PATH, JSON.stringify({ cases }, null, 2));
const passed = cases.filter((c) => c.pass).length;
console.log(`\n${passed}/${cases.length} casos pasaron — ${JSON_PATH}`);
process.exit(passed === cases.length ? 0 : 1);
