import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import jwt from 'jsonwebtoken';
import { Request, Response } from 'express';

import { jwtSecretProblem, JWT_SECRET_MIN_LENGTH } from '../src/jwt-secret';
import { AppDataSource } from '../src/data-source';
import { login } from '../src/services/auth.service';
import { recordEvents } from '../src/services/domain-event.service';
import { bullBoardCookieAuth } from '../src/controllers/bull-board';
import { voiceAbsenceQueue } from '../src/queues/voice-absence.queue';
import { photoAbsenceQueue } from '../src/queues/photo-absence.queue';
import { startTestApp, stopTestApp } from './helpers/test-app';
import { createTestUser, deleteTestUser } from './helpers/test-users';

// The Bull Board module opens its queues on import and this suite has no
// Redis: swallow the connection errors and close the queues when done.
voiceAbsenceQueue.on('error', () => {});
photoAbsenceQueue.on('error', () => {});

const APP_ENTRY = path.join(__dirname, '..', 'src', 'app.js');
const NODE_MODULES = path.join(process.cwd(), 'node_modules');
const CHILD_TIMEOUT_MS = 15_000;

const UNUSABLE: { name: string; value: string | undefined; reason: string }[] = [
  { name: 'not defined', value: undefined, reason: 'JWT_SECRET no está definida' },
  { name: 'empty', value: '', reason: 'JWT_SECRET está vacía' },
  { name: 'blank', value: '   ', reason: 'JWT_SECRET está vacía' },
  { name: 'the literal "secret"', value: 'secret', reason: 'JWT_SECRET usa un valor inseguro conocido' },
  { name: 'uppercase "SECRET"', value: 'SECRET', reason: 'JWT_SECRET usa un valor inseguro conocido' },
  { name: 'padded " secret "', value: ' secret ', reason: 'JWT_SECRET usa un valor inseguro conocido' },
  {
    name: 'the .env.example placeholder',
    value: 'change_me_to_a_long_random_secret',
    reason: 'JWT_SECRET usa un valor inseguro conocido',
  },
  {
    name: 'one character below the minimum',
    value: 'a'.repeat(JWT_SECRET_MIN_LENGTH - 1),
    reason: `JWT_SECRET debe tener al menos ${JWT_SECRET_MIN_LENGTH} caracteres`,
  },
];

const FOREIGN_KEY = 'secret';

type ChildResult = { code: number | null; stdout: string; stderr: string; output: string };

async function runApp(jwtSecret: string | undefined): Promise<ChildResult> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'jwt-secret-'));
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    NODE_PATH: NODE_MODULES,
    DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x',
    REDIS_URL: 'redis://127.0.0.1:1',
  };
  if (jwtSecret !== undefined) env.JWT_SECRET = jwtSecret;

  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [APP_ENTRY], { cwd, env });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      const timer = setTimeout(() => { child.kill('SIGKILL'); }, CHILD_TIMEOUT_MS);
      child.on('error', (err) => { clearTimeout(timer); reject(err); });
      child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, output: stdout + stderr }); });
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

let baseUrl = '';
let close: () => Promise<void>;

let counter = 0;

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

const ACCESS_MIGRATION_FILE = '39_domain_events_platform_access.sql';
const LOGIN_RATE_LIMITED_MIGRATION_FILE = '40_domain_events_login_rate_limited.sql';

// The migrations the access trail needs: the table itself, the snapshot of
// the actor and the platform access (migration 39).
const MIGRATION_FILES = [
  '28_domain_events.sql',
  '38_domain_events_actor_snapshot.sql',
  ACCESS_MIGRATION_FILE,
];

function migrationPath(filename: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'postgres', filename),
    path.resolve(process.cwd(), '..', 'postgres', filename),
  ];
  const p = candidates.find(p => fs.existsSync(p));
  if (!p) throw new Error(`migration SQL not found in any of: ${candidates.join(', ')}`);
  return p;
}

async function runMigration(filename: string): Promise<void> {
  await AppDataSource.query(fs.readFileSync(migrationPath(filename), 'utf8'));
}

// A login records an access event, and the test user has no institution:
// the row has no tenant, so it is purged by the user it names.
async function purgeLoginEvents(userId: number): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(`DELETE FROM domain_events WHERE entity_type = 'access' AND entity_id = $1`, [userId]);
  });
}

// The tenantless access rows an aborted run of the suites of the access
// trail can leave behind (a blocked login, a failed attempt of a test user).
// They are purged before the migration of the platform events runs: that
// migration narrows the check of the tenantless rows, and a leftover of a
// later type would make it fail. Only the prefixes of those suites are
// purged, never a row of a real user.
const LEFTOVER_PREFIXES = ['testuser\\_acc\\_%', 'testuser\\_rl\\_%', 'testuser\\_tf\\_%', '\\_\\_test\\_tf\\_attempt\\_%'];

async function purgeTenantlessLeftovers(): Promise<void> {
  // The audit table is append-only, so the rows go away only inside a
  // transaction with the purge flag set.
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(
      `DELETE FROM domain_events
        WHERE institution_id IS NULL AND entity_type = 'access'
          AND (payload->>'username' LIKE ANY($1::text[]) OR actor_username LIKE ANY($1::text[]))`,
      [LEFTOVER_PREFIXES],
    );
  });
}

before(async () => {
  const app = await startTestApp();
  baseUrl = app.baseUrl;
  close = app.close;
  for (const file of MIGRATION_FILES) {
    // The access event of a login without an institution needs the column to
    // be nullable. The leftovers of an aborted run are purged before the
    // migration that narrows the check of the tenantless rows.
    if (file === ACCESS_MIGRATION_FILE) await purgeTenantlessLeftovers();
    await runMigration(file);
  }
});

after(async () => {
  await stopTestApp(close);
  await voiceAbsenceQueue.close().catch(() => {});
  await photoAbsenceQueue.close().catch(() => {});
});

function superadminToken(key: string): string {
  return jwt.sign(
    { id: 1, username: 'intruder', roleId: 1, roleName: 'superadmin', institutionId: null },
    key,
    { expiresIn: '1h' },
  );
}

async function getMe(token: string): Promise<{ status: number; error?: string }> {
  const res = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return { status: res.status, error: body.error };
}

function callBullBoardAuth(token: string): { status: number; nextCalled: boolean } {
  const req = { headers: { cookie: `bbs=${token}` } } as unknown as Request;
  const state = { status: 0 };
  const res = {
    status(code: number) { state.status = code; return res; },
    send() { return res; },
    json() { return res; },
  } as unknown as Response;
  let nextCalled = false;
  bullBoardCookieAuth(req, res, () => { nextCalled = true; });
  return { status: state.status, nextCalled };
}

async function withoutJwtSecret<T>(run: () => Promise<T>): Promise<T> {
  const saved = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  try {
    return await run();
  } finally {
    if (saved === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = saved;
  }
}

// The constant JWT_SECRET contains "SECRET", so the value is looked for as a
// standalone token: a value echoed on its own stands apart from the name.
function echoesValue(stderr: string, value: string): boolean {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w-])${escaped}([^\\w-]|$)`).test(stderr);
}

test('the startup check names the reason of every unusable JWT_SECRET', () => {
  for (const c of UNUSABLE) {
    assert.equal(jwtSecretProblem(c.value), c.reason, c.name);
  }
});

test('a JWT_SECRET of at least the minimum length is accepted', () => {
  assert.equal(jwtSecretProblem('a'.repeat(JWT_SECRET_MIN_LENGTH)), null);
});

test('the backend refuses to start without a usable JWT_SECRET', async () => {
  for (const c of UNUSABLE) {
    const child = await runApp(c.value);
    assert.equal(child.code, 1, `${c.name}: exit code`);
    assert.ok(child.output.includes(c.reason), `${c.name}: the log names the reason`);
    assert.ok(!child.output.includes('[db] Conexión establecida'), `${c.name}: the database was not reached`);
    if (c.value && c.value.trim() !== '') {
      assert.ok(!echoesValue(child.output, c.value), `${c.name}: the value was not echoed`);
    }
  }
});

test('the backend starts with a JWT_SECRET of at least the minimum length', async () => {
  const child = await runApp('a'.repeat(JWT_SECRET_MIN_LENGTH));
  assert.ok(!child.output.includes('[config] JWT_SECRET'), 'the startup check did not refuse the key');
  assert.ok(child.output.includes('[bootstrap] Error fatal'), 'startup reached the database initialization');
});

test('login issues a token signed with the configured JWT_SECRET', async () => {
  const user = await createTestUser({});
  try {
    const result = await login(user.username, 'TestPass123!');
    const decoded = jwt.verify(result.token, process.env.JWT_SECRET as string) as { username: string };
    assert.equal(decoded.username, user.username);
  } finally {
    await purgeLoginEvents(user.id);
    await deleteTestUser(user.id);
  }
});

test('a token signed with another key is rejected', async () => {
  const res = await getMe(superadminToken(FOREIGN_KEY));
  assert.equal(res.status, 401);
  assert.equal(res.error, 'Token inválido o expirado');
});

test('the Bull Board cookie rejects a token signed with another key', () => {
  const result = callBullBoardAuth(superadminToken(FOREIGN_KEY));
  assert.equal(result.status, 401);
  assert.equal(result.nextCalled, false);
});

test('the Bull Board cookie accepts a superadmin token signed with the configured key', () => {
  const result = callBullBoardAuth(superadminToken(process.env.JWT_SECRET as string));
  assert.equal(result.nextCalled, true);
  assert.equal(result.status, 0);
});

test('no token is accepted while JWT_SECRET is unset', async () => {
  const res = await withoutJwtSecret(() => getMe(superadminToken(FOREIGN_KEY)));
  assert.equal(res.status, 401);
});

test('login issues no token while JWT_SECRET is unset', async () => {
  const user = await createTestUser({});
  try {
    await withoutJwtSecret(async () => {
      await assert.rejects(() => login(user.username, 'TestPass123!'));
    });
  } finally {
    await purgeLoginEvents(user.id);
    await deleteTestUser(user.id);
  }
});

test('a token issued by the test helper is still accepted', async () => {
  const user = await createTestUser({});
  try {
    const res = await getMe(user.token);
    assert.equal(res.status, 200);
  } finally {
    await deleteTestUser(user.id);
  }
});

test('a leftover of an aborted run does not break the migration of the platform events', async () => {
  // The event of a blocked login is accepted without a tenant only by the
  // migration that follows the platform access, so that one is applied
  // first: the row below is the one an aborted run of the access trail
  // leaves behind.
  await runMigration(LOGIN_RATE_LIMITED_MIGRATION_FILE);
  const leftover = uniqueName('testuser_acc_');
  await recordEvents(AppDataSource.manager, [{
    institutionId: null,
    eventType: 'LoginRateLimited',
    entityType: 'access',
    entityId: null,
    actorUserId: null,
    payload: { before: null, after: null, scope: 'ip', username: leftover, limit: 5, windowSeconds: 900, ip: '198.51.100.2', userAgent: null },
  }]);

  try {
    // The setup of the suite purges it first, so the migration applies.
    await purgeTenantlessLeftovers();
    await runMigration(ACCESS_MIGRATION_FILE);

    const left = await AppDataSource.query(
      `SELECT count(*)::int AS n FROM domain_events WHERE payload->>'username' = $1`,
      [leftover],
    );
    assert.equal(Number(left[0].n), 0, 'the leftover row was purged');
  } finally {
    // The blocked login is accepted again by the rest of the run.
    await runMigration(LOGIN_RATE_LIMITED_MIGRATION_FILE);
  }
});
