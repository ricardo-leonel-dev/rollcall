import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { AddressInfo } from 'net';
import { Writable } from 'node:stream';
import { createLogger } from '../src/logger';
import { AppDataSource } from '../src/data-source';
import authRouter from '../src/controllers/auth.controller';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import {
  closeLoginAttemptStore,
  loginLimitConfig,
  setLoginAttemptStore,
  LOGIN_RATE_LIMIT_MESSAGE,
} from '../src/services/login-rate-limit.service';
import { recordEvents } from '../src/services/domain-event.service';
import { FailingLoginAttemptStore, MemoryLoginAttemptStore } from './helpers/memory-login-store';

// The limiter of the login: the counters live in the store, the trail lives
// in the table of the domain events. The migrations it needs are the ones of
// the table itself, the actor snapshot, the platform access and the event of
// a blocked login.
const MIGRATION_FILES = [
  '28_domain_events.sql',
  '38_domain_events_actor_snapshot.sql',
  '39_domain_events_platform_access.sql',
  '40_domain_events_login_rate_limited.sql',
];

const TEST_USER_PREFIX = 'testuser_rl_';

const LIMIT_ENV_KEYS = [
  'LOGIN_RATE_LIMIT_USER_MAX',
  'LOGIN_RATE_LIMIT_IP_MAX',
  'LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS',
  'LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS',
];

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let previousClientIpHeader: string | undefined;
const savedLimits: Record<string, string | undefined> = {};

let counter = 0;
let ipCounter = 0;
let testUserIds: number[] = [];

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
}

// Every case has its own address, so the counters of one case never reach
// the counters of another one.
function nextIp(): string {
  ipCounter += 1;
  return `198.51.100.${ipCounter % 250}`;
}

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

// The rows of the audit table are removed only inside a transaction with the
// purge flag set: the table is append-only.
async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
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
  await purgeRows(
    `DELETE FROM domain_events
      WHERE institution_id IS NULL AND entity_type = 'access'
        AND (payload->>'username' LIKE ANY($1::text[]) OR actor_username LIKE ANY($1::text[]))`,
    [LEFTOVER_PREFIXES],
  );
}

async function purge(): Promise<void> {
  const ids = testUserIds;
  testUserIds = [];
  await purgeRows(
    `DELETE FROM domain_events
      WHERE entity_type = 'access'
        AND (payload->>'username' LIKE $1 OR actor_username LIKE $1 OR entity_id = ANY($2::int[]))`,
    [`${TEST_USER_PREFIX}%`, ids],
  );
  await deleteTestUsersByPrefix(TEST_USER_PREFIX);
}

// The four settings of the limiter: a case sets what it needs and the
// beforeEach puts the defaults back.
function setLimits(values: Partial<Record<string, string>> = {}): void {
  for (const key of LIMIT_ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
}

interface TestUser {
  id: number;
  username: string;
  password: string;
}

async function newUser(): Promise<TestUser> {
  const username = uniqueName(TEST_USER_PREFIX);
  const user = await createTestUser({ username });
  testUserIds.push(user.id);
  return { id: user.id, username, password: 'TestPass123!' };
}

interface LoginResult {
  status: number;
  body: any;
  retryAfter: string | null;
}

async function postLogin(
  username: string | null,
  password: string | null,
  ip: string | null,
  headers: Record<string, string> = {},
): Promise<LoginResult> {
  const body: Record<string, string> = {};
  if (username !== null) body.username = username;
  if (password !== null) body.password = password;

  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      // Without the header the socket names the client.
      ...(ip !== null ? { 'x-test-client-ip': ip } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }

  return { status: res.status, body: parsed, retryAfter: res.headers.get('retry-after') };
}

async function rateLimitedEvents(): Promise<any[]> {
  return AppDataSource.query(
    `SELECT id, event_type, entity_type, entity_id, actor_user_id, actor_username, institution_id, payload
       FROM domain_events WHERE event_type = 'LoginRateLimited' ORDER BY id`,
  );
}

async function countEventsOf(type: string, username: string): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM domain_events
      WHERE event_type = $1 AND payload->>'username' = $2`,
    [type, username],
  );
  return Number(rows[0].n);
}

async function countSucceeded(userId: number): Promise<number> {
  const rows = await AppDataSource.query(
    `SELECT count(*)::int AS n FROM domain_events
      WHERE event_type = 'LoginSucceeded' AND entity_id = $1`,
    [userId],
  );
  return Number(rows[0].n);
}

// The payload of the event of a blocked login carries no password: neither
// the submitted one nor a key that could hold one.
function assertNoPassword(payload: Record<string, unknown>, secrets: string[]): void {
  const text = JSON.stringify(payload);
  for (const secret of secrets) {
    assert.equal(text.includes(secret), false, 'the payload carries a secret');
  }

  const walk = (value: unknown): void => {
    if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        assert.equal(/^password(_?hash)?$/i.test(key), false, `the payload has a "${key}" key`);
        walk(inner);
      }
    }
  };
  walk(payload);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// The warnings of the limiter, captured while a case runs.
async function captureWarnings(fn: () => Promise<void>): Promise<string[]> {
  const loggerModule = require('../src/logger') as { logger: ReturnType<typeof createLogger> };
  const original = loggerModule.logger;
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of chunk.toString().split('\n')) {
        if (line.trim() === '') continue;
        const record = JSON.parse(line) as { level: number; msg?: string };
        if (record.level === 40) lines.push(String(record.msg));
      }
      callback();
    },
  });
  loggerModule.logger = createLogger(destination);
  try {
    await fn();
  } finally {
    loggerModule.logger = original;
  }
  return lines;
}

before(async () => {
  await AppDataSource.initialize();
  for (const file of MIGRATION_FILES) {
    if (file === '39_domain_events_platform_access.sql') await purgeTenantlessLeftovers();
    await runMigration(file);
  }

  // The address of the client comes from the header the deployment names,
  // so a case can play the part of two different clients.
  previousClientIpHeader = process.env.CLIENT_IP_HEADER;
  process.env.CLIENT_IP_HEADER = 'x-test-client-ip';

  for (const key of LIMIT_ENV_KEYS) savedLimits[key] = process.env[key];

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/auth', authRouter);
  app.use(errorMiddleware);

  await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeLoginAttemptStore();
  await purge();
  if (previousClientIpHeader === undefined) delete process.env.CLIENT_IP_HEADER;
  else process.env.CLIENT_IP_HEADER = previousClientIpHeader;
  for (const key of LIMIT_ENV_KEYS) {
    if (savedLimits[key] === undefined) delete process.env[key];
    else process.env[key] = savedLimits[key];
  }
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

beforeEach(async () => {
  setLimits();
  setLoginAttemptStore(new MemoryLoginAttemptStore());
  await purge();
});

// ─────────────────────────────────────────────────────────────────────
// R1 — the limit of a pair of address and username
// ─────────────────────────────────────────────────────────────────────
test('R1: the limit of a pair of address and username blocks the next attempt', async () => {
  const user = await newUser();
  const ipA = nextIp();
  const ipB = nextIp();
  const wrong = 'WrongPassword123!';

  // a: five wrong passwords answer 401, the sixth answers 429.
  for (let i = 0; i < 5; i++) {
    const res = await postLogin(user.username, wrong, ipA);
    assert.equal(res.status, 401, `the attempt ${i + 1} answered 401`);
    assert.equal(res.body.error, 'Credenciales inválidas');
  }
  const sixth = await postLogin(user.username, wrong, ipA);
  assert.equal(sixth.status, 429, 'the sixth attempt is blocked');

  // b: the right password does not open the block.
  const withRightPassword = await postLogin(user.username, user.password, ipA);
  assert.equal(withRightPassword.status, 429, 'the right password is still blocked');
  assert.equal(withRightPassword.body.token, undefined, 'no token was issued');
  assert.equal(withRightPassword.body.user, undefined);

  // c: another address is another counter.
  const otherIp = await postLogin(user.username, user.password, ipB);
  assert.equal(otherIp.status, 200, 'the other address is not blocked');
  assert.ok(otherIp.body.token, 'the other address got a token');

  // d: another username is another counter.
  const otherName = await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipA);
  assert.equal(otherName.status, 401, 'the other username is not blocked');
  assert.notEqual(otherName.status, 429);

  // f: the username does not have to exist.
  const unknown = uniqueName(TEST_USER_PREFIX);
  const unknownIp = nextIp();
  for (let i = 0; i < 5; i++) {
    const res = await postLogin(unknown, wrong, unknownIp);
    assert.equal(res.status, 401, `the attempt ${i + 1} of the unknown user answered 401`);
  }
  const unknownSixth = await postLogin(unknown, wrong, unknownIp);
  assert.equal(unknownSixth.status, 429, 'the unknown username is blocked too');
});

test('R1: the window of the pair ends the block', async () => {
  const user = await newUser();
  const ip = nextIp();
  const wrong = 'WrongPassword123!';

  // e: the window of one second expires and the right password works.
  setLimits({ LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS: '1' });
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  }
  assert.equal((await postLogin(user.username, user.password, ip)).status, 429, 'the attempt is blocked');

  await sleep(1100);

  const afterWindow = await postLogin(user.username, user.password, ip);
  assert.equal(afterWindow.status, 200, 'the window is over');
  assert.ok(afterWindow.body.token, 'the login got a token');

  // g: the window of the pair ends, the window of the address does not.
  const otherUser = await newUser();
  const otherIp = nextIp();
  setLimits({
    LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS: '1',
    LOGIN_RATE_LIMIT_IP_MAX: '6',
    LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS: '60',
  });
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(otherUser.username, wrong, otherIp)).status, 401);
  }
  assert.equal((await postLogin(otherUser.username, wrong, otherIp)).status, 429, 'the pair is blocked');

  await sleep(1100);

  const afterPairWindow = await postLogin(otherUser.username, wrong, otherIp);
  assert.equal(afterPairWindow.status, 401, 'the window of the pair is over');
  const stillBlocked = await postLogin(otherUser.username, wrong, otherIp);
  assert.equal(stillBlocked.status, 429, 'the window of the address still holds');
});

// ─────────────────────────────────────────────────────────────────────
// R2 — the limit of the address
// ─────────────────────────────────────────────────────────────────────
test('R2: the limit of the address blocks the next attempt, whatever the username', async () => {
  const user = await newUser();
  const ipA = nextIp();
  const ipB = nextIp();
  const wrong = 'WrongPassword123!';

  // a: four failures with four different usernames, the fifth is blocked.
  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '100', LOGIN_RATE_LIMIT_IP_MAX: '4' });
  for (let i = 0; i < 4; i++) {
    const res = await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipA);
    assert.equal(res.status, 401, `the attempt ${i + 1} answered 401`);
  }
  const fifth = await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipA);
  assert.equal(fifth.status, 429, 'the fifth attempt is blocked');

  // b: the right password of an existing user does not open the block.
  const withRightPassword = await postLogin(user.username, user.password, ipA);
  assert.equal(withRightPassword.status, 429, 'the right password is still blocked');
  assert.equal(withRightPassword.body.token, undefined, 'no token was issued');

  // c: another address is another counter.
  const otherIp = await postLogin(user.username, user.password, ipB);
  assert.equal(otherIp.status, 200, 'the other address is not blocked');

  // d: the window of the address ends the block.
  const otherIp2 = nextIp();
  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '100', LOGIN_RATE_LIMIT_IP_MAX: '4', LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS: '1' });
  for (let i = 0; i < 4; i++) {
    assert.equal((await postLogin(uniqueName(TEST_USER_PREFIX), wrong, otherIp2)).status, 401);
  }
  assert.equal((await postLogin(uniqueName(TEST_USER_PREFIX), wrong, otherIp2)).status, 429, 'the address is blocked');

  await sleep(1100);

  const afterWindow = await postLogin(uniqueName(TEST_USER_PREFIX), wrong, otherIp2);
  assert.equal(afterWindow.status, 401, 'the window of the address is over');
  assert.notEqual(afterWindow.status, 429);
});

// ─────────────────────────────────────────────────────────────────────
// R3 — the answer of a blocked attempt
// ─────────────────────────────────────────────────────────────────────
test('R3: a blocked attempt answers 429 with the header and the message of the limit', async () => {
  const user = await newUser();
  const wrong = 'WrongPassword123!';

  // a: blocked by the pair only: the wait is inside the window of the pair.
  setLimits();
  const ipPair = nextIp();
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ipPair)).status, 401);
  }
  const blockedByPair = await postLogin(user.username, wrong, ipPair);
  assert.equal(blockedByPair.status, 429);
  assert.equal(blockedByPair.body.error, LOGIN_RATE_LIMIT_MESSAGE);
  assert.ok(blockedByPair.retryAfter, 'the answer carries the header');
  const pairSeconds = Number(blockedByPair.retryAfter);
  assert.ok(Number.isInteger(pairSeconds), 'the header is a whole number');
  assert.ok(pairSeconds >= 1 && pairSeconds <= 300, `the header is inside the window of the pair (${pairSeconds})`);

  // b: blocked by the address only: the wait is inside the window of the
  // address, and the body is the same.
  const ipAddress = nextIp();
  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '100', LOGIN_RATE_LIMIT_IP_MAX: '3' });
  for (let i = 0; i < 3; i++) {
    assert.equal((await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipAddress)).status, 401);
  }
  const blockedByAddress = await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipAddress);
  assert.equal(blockedByAddress.status, 429);
  assert.deepEqual(blockedByAddress.body, blockedByPair.body, 'the body is the same');
  const addressSeconds = Number(blockedByAddress.retryAfter);
  assert.ok(Number.isInteger(addressSeconds), 'the header is a whole number');
  assert.ok(addressSeconds >= 1 && addressSeconds <= 900, `the header is inside the window of the address (${addressSeconds})`);

  // c: an existing username and an unknown one are answered the same.
  setLimits();
  const ipExisting = nextIp();
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ipExisting)).status, 401);
  }
  const existing = await postLogin(user.username, wrong, ipExisting);

  const ipUnknown = nextIp();
  const unknownName = uniqueName(TEST_USER_PREFIX);
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(unknownName, wrong, ipUnknown)).status, 401);
  }
  const unknown = await postLogin(unknownName, wrong, ipUnknown);

  assert.equal(existing.status, unknown.status, 'the same status');
  assert.deepEqual(existing.body, unknown.body, 'the same body');
  assert.equal(existing.retryAfter === null, unknown.retryAfter === null, 'the same header');

  // d: both counters block: the wait is the longer one.
  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '5', LOGIN_RATE_LIMIT_IP_MAX: '5' });
  const ipBoth = nextIp();
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ipBoth)).status, 401);
  }
  const blockedByBoth = await postLogin(user.username, wrong, ipBoth);
  assert.equal(blockedByBoth.status, 429);
  const bothSeconds = Number(blockedByBoth.retryAfter);
  assert.ok(bothSeconds > 300, `the wait is the longer one (${bothSeconds})`);
  assert.ok(bothSeconds <= 900, `the wait is inside the window of the address (${bothSeconds})`);

  // e: the body of a blocked attempt carries only the error.
  assert.deepEqual(Object.keys(blockedByPair.body).sort(), ['error'], 'the body has only the error');
});

// ─────────────────────────────────────────────────────────────────────
// R4 — a successful login clears only the counter of the pair
// ─────────────────────────────────────────────────────────────────────
test('R4: a successful login clears the counter of the pair and not the one of the address', async () => {
  const user = await newUser();
  const ip = nextIp();
  const wrong = 'WrongPassword123!';

  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '3', LOGIN_RATE_LIMIT_IP_MAX: '6' });

  // a: two failures, a success, two more failures: the third failure after
  // the success is still answered 401.
  assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  assert.equal((await postLogin(user.username, user.password, ip)).status, 200, 'the login succeeded');
  assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  const third = await postLogin(user.username, wrong, ip);
  assert.equal(third.status, 401, 'the counter of the pair started again');
  assert.equal((await postLogin(user.username, wrong, ip)).status, 429, 'the counter of the pair is full again');

  // b: two failures, a success, three failures: the next attempt is blocked.
  const ipB = nextIp();
  assert.equal((await postLogin(user.username, wrong, ipB)).status, 401);
  assert.equal((await postLogin(user.username, wrong, ipB)).status, 401);
  assert.equal((await postLogin(user.username, user.password, ipB)).status, 200, 'the login succeeded');
  for (let i = 0; i < 3; i++) {
    assert.equal((await postLogin(user.username, wrong, ipB)).status, 401, `the failure ${i + 1} answered 401`);
  }
  assert.equal((await postLogin(user.username, wrong, ipB)).status, 429, 'the counter of the pair is full again');

  // c: the counter of the address keeps the failures of the other
  // usernames.
  const ipC = nextIp();
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipC)).status, 401);
  }
  assert.equal((await postLogin(user.username, user.password, ipC)).status, 200, 'the login succeeded');
  const sixth = await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipC);
  assert.equal(sixth.status, 401, 'the sixth failure of the address answered 401');
  assert.equal((await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipC)).status, 429, 'the address is full');
});

// ─────────────────────────────────────────────────────────────────────
// R5 — a blocked attempt touches nothing
// ─────────────────────────────────────────────────────────────────────
test('R5: a blocked attempt does not compare the password nor count anything', async () => {
  const user = await newUser();
  const ip = nextIp();
  const wrong = 'WrongPassword123!';

  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  }
  const failedBefore = await countEventsOf('LoginFailed', user.username);
  const succeededBefore = await countSucceeded(user.id);

  // a: three blocked attempts write no failed attempt.
  for (let i = 0; i < 3; i++) {
    assert.equal((await postLogin(user.username, wrong, ip)).status, 429, 'the attempt is blocked');
  }
  assert.equal(await countEventsOf('LoginFailed', user.username), failedBefore, 'no failed attempt was written');

  // b: the wait does not grow: the window is not extended.
  const first = await postLogin(user.username, wrong, ip);
  assert.equal(first.status, 429);
  await sleep(1100);
  const later = await postLogin(user.username, wrong, ip);
  assert.equal(later.status, 429);
  assert.ok(Number(later.retryAfter) <= Number(first.retryAfter), 'the wait did not grow');

  // c: a blocked attempt with the right password writes no success.
  const blocked = await postLogin(user.username, user.password, ip);
  assert.equal(blocked.status, 429);
  assert.equal(await countSucceeded(user.id), succeededBefore, 'no successful login was written');
});

// ─────────────────────────────────────────────────────────────────────
// R6 — one event per blocked window
// ─────────────────────────────────────────────────────────────────────
test('R6: a blocked window writes exactly one event of the block', async () => {
  const user = await newUser();
  const ip = nextIp();
  const wrong = 'WrongPassword123!';

  // a: four blocked attempts write one event.
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  }
  for (let i = 0; i < 4; i++) {
    assert.equal((await postLogin(user.username, wrong, ip)).status, 429, 'the attempt is blocked');
  }

  const events = await rateLimitedEvents();
  assert.equal(events.length, 1, 'one event was written');
  assert.equal(events[0].payload.scope, 'ip_username');

  // c: the shape of the event.
  const event = events[0];
  assert.equal(event.institution_id, null, 'the event has no institution');
  assert.equal(event.entity_id, null, 'the event has no entity');
  assert.equal(event.actor_user_id, null, 'the event has no actor');
  assert.equal(event.entity_type, 'access');
  assert.equal(event.payload.username, user.username);
  assert.equal(event.payload.limit, 5);
  assert.equal(event.payload.windowSeconds, 300);
  assert.equal(event.payload.ip, ip);
  assertNoPassword(event.payload, [user.password]);
  for (const key of Object.keys(event.payload)) {
    assert.equal(/password/i.test(key), false, `the payload has a "${key}" key`);
  }

  // b: the block of the address writes an event of its own.
  const ipAddress = nextIp();
  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '100', LOGIN_RATE_LIMIT_IP_MAX: '2' });
  for (let i = 0; i < 2; i++) {
    assert.equal((await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipAddress)).status, 401);
  }
  assert.equal((await postLogin(uniqueName(TEST_USER_PREFIX), wrong, ipAddress)).status, 429, 'the address is blocked');

  const addressEvents = await rateLimitedEvents();
  assert.equal(addressEvents.length, 2, 'the block of the address wrote its own event');
  const addressEvent = addressEvents[1];
  assert.equal(addressEvent.payload.scope, 'ip');
  assert.equal(addressEvent.payload.windowSeconds, 900, 'the window of the address');
  assert.equal(addressEvent.payload.limit, 2);
});

test('R6: every window writes its own event, and every counter its own', async () => {
  const user = await newUser();
  const ip = nextIp();
  const wrong = 'WrongPassword123!';

  // d: the window of one second ends and the next block writes its own
  // event.
  setLimits({ LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS: '1' });
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  }
  assert.equal((await postLogin(user.username, wrong, ip)).status, 429, 'the attempt is blocked');
  assert.equal((await rateLimitedEvents()).length, 1, 'one event was written');

  await sleep(1100);

  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ip)).status, 401);
  }
  assert.equal((await postLogin(user.username, wrong, ip)).status, 429, 'the attempt is blocked again');

  const afterSecondWindow = await rateLimitedEvents();
  assert.equal(afterSecondWindow.length, 2, 'the second window wrote its own event');
  assert.equal(afterSecondWindow[1].payload.scope, 'ip_username');
  assert.equal(afterSecondWindow[1].payload.windowSeconds, 1);

  // f: both counters block: each one writes its own event with the window
  // it holds.
  const ipBoth = nextIp();
  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '5', LOGIN_RATE_LIMIT_IP_MAX: '5' });
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, ipBoth)).status, 401);
  }
  assert.equal((await postLogin(user.username, wrong, ipBoth)).status, 429, 'the attempt is blocked');

  const both = (await rateLimitedEvents()).filter((e: any) => e.payload.ip === ipBoth);
  const pairEvent = both.find((e: any) => e.payload.scope === 'ip_username');
  const addressEvent = both.find((e: any) => e.payload.scope === 'ip');
  assert.ok(pairEvent, 'the block of the pair wrote an event');
  assert.ok(addressEvent, 'the block of the address wrote an event');
  assert.equal(pairEvent.payload.windowSeconds, 300, 'the window of the pair');
  assert.equal(addressEvent.payload.windowSeconds, 900, 'the window of the address');
  assert.equal(pairEvent.payload.limit, 5);
  assert.equal(addressEvent.payload.limit, 5);
});

test('R6: the migration of the event of a blocked login is idempotent', async () => {
  // e: the migration runs twice and changes nothing.
  await runMigration('40_domain_events_login_rate_limited.sql');
  await runMigration('40_domain_events_login_rate_limited.sql');

  const constraints = await AppDataSource.query(
    `SELECT conname, count(*)::int AS n
       FROM pg_constraint
      WHERE conrelid = 'domain_events'::regclass
        AND conname IN ('chk_domain_events_institution', 'chk_domain_events_entity')
      GROUP BY conname`,
  );
  const byName = new Map(constraints.map((c: any) => [c.conname, Number(c.n)]));
  assert.equal(byName.get('chk_domain_events_institution'), 1, 'the institution constraint exists once');
  assert.equal(byName.get('chk_domain_events_entity'), 1, 'the entity constraint exists once');

  // A blocked login is accepted without institution and without entity.
  await recordEvents(AppDataSource.manager, [{
    institutionId: null,
    eventType: 'LoginRateLimited',
    entityType: 'access',
    entityId: null,
    actorUserId: null,
    payload: { before: null, after: null, scope: 'ip_username', username: uniqueName(TEST_USER_PREFIX), limit: 5, windowSeconds: 300, ip: '198.51.100.1', userAgent: null },
  }]);

  const stored = await rateLimitedEvents();
  assert.equal(stored.length, 1, 'the event was stored');

  // Another event without an institution is still refused.
  await assert.rejects(
    () => recordEvents(AppDataSource.manager, [{
      institutionId: null,
      eventType: 'ExcelExported',
      entityType: 'academic_year',
      entityId: 1,
      actorUserId: null,
      payload: { before: null, after: null },
    }]),
    /chk_domain_events_institution/,
    'an export without an institution is refused',
  );
});

// ─────────────────────────────────────────────────────────────────────
// R7 — the address of the client
// ─────────────────────────────────────────────────────────────────────
test('R7: the counters use the address of the configured header', async () => {
  const user = await newUser();
  const wrong = 'WrongPassword123!';

  // a: another address in the header is another counter.
  for (let i = 0; i < 5; i++) {
    assert.equal((await postLogin(user.username, wrong, '203.0.113.5')).status, 401);
  }
  assert.equal((await postLogin(user.username, wrong, '203.0.113.5')).status, 429, 'the address is blocked');

  const otherAddress = await postLogin(user.username, wrong, '203.0.113.6');
  assert.notEqual(otherAddress.status, 429, 'the other address is not blocked');

  // b: the same address again is blocked.
  const sameAddress = await postLogin(user.username, wrong, '203.0.113.5');
  assert.equal(sameAddress.status, 429, 'the address is still blocked');

  // c: a header with a list is not an address: the socket names the client.
  for (let i = 0; i < 5; i++) {
    const res = await postLogin(user.username, wrong, '1.1.1.1, 2.2.2.2');
    assert.equal(res.status, 401, `the attempt ${i + 1} answered 401`);
  }
  const blocked = await postLogin(user.username, wrong, '1.1.1.1, 2.2.2.2');
  assert.equal(blocked.status, 429, 'the list is counted under the socket');

  // The same counter is the one of a request without the header.
  const withoutHeader = await postLogin(user.username, wrong, null);
  assert.equal(withoutHeader.status, 429, 'the socket is the same counter');
});

// ─────────────────────────────────────────────────────────────────────
// R9 — the store is down
// ─────────────────────────────────────────────────────────────────────
test('R9: a store that fails lets the login through and warns', async () => {
  const user = await newUser();
  const ip = nextIp();
  const wrong = 'WrongPassword123!';

  // a: the check fails.
  setLoginAttemptStore(new FailingLoginAttemptStore('read'));
  let warnings = await captureWarnings(async () => {
    const right = await postLogin(user.username, user.password, ip);
    assert.equal(right.status, 200, 'the right password worked');
    assert.ok(right.body.token, 'the answer carries a token');

    const bad = await postLogin(user.username, wrong, ip);
    assert.equal(bad.status, 401, 'the wrong password was refused');
    assert.equal(bad.body.error, 'Credenciales inválidas');
  });
  assert.ok(warnings.length > 0, 'a warning was logged');
  assert.ok(warnings.every((line) => line.startsWith('[login-rate-limit]')), 'the warning carries the prefix');

  // b: the counting fails.
  setLoginAttemptStore(new FailingLoginAttemptStore('addFailure'));
  warnings = await captureWarnings(async () => {
    const bad = await postLogin(user.username, wrong, ip);
    assert.equal(bad.status, 401, 'the wrong password was refused');
  });
  assert.ok(warnings.length > 0, 'a warning was logged');
  assert.ok(warnings.every((line) => line.startsWith('[login-rate-limit]')), 'the warning carries the prefix');

  // c: the reset fails.
  setLoginAttemptStore(new FailingLoginAttemptStore('clear'));
  warnings = await captureWarnings(async () => {
    const right = await postLogin(user.username, user.password, ip);
    assert.equal(right.status, 200, 'the right password worked');
    assert.ok(right.body.token, 'the answer carries a token');
  });
  assert.ok(warnings.length > 0, 'a warning was logged');
  assert.ok(warnings.every((line) => line.startsWith('[login-rate-limit]')), 'the warning carries the prefix');
});

// ─────────────────────────────────────────────────────────────────────
// R10 — the settings of the limiter
// ─────────────────────────────────────────────────────────────────────
test('R10: the four settings are read on every request, and a wrong one falls back', () => {
  // a: nothing set.
  setLimits();
  assert.deepEqual(loginLimitConfig(), { userMax: 5, ipMax: 100, userWindowSeconds: 300, ipWindowSeconds: 900 });

  // b: every setting is read.
  setLimits({
    LOGIN_RATE_LIMIT_USER_MAX: '3',
    LOGIN_RATE_LIMIT_IP_MAX: '10',
    LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS: '60',
    LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS: '120',
  });
  assert.deepEqual(loginLimitConfig(), { userMax: 3, ipMax: 10, userWindowSeconds: 60, ipWindowSeconds: 120 });

  // c: a setting that is not a positive whole number falls back.
  const fallbacks: Record<string, number> = {
    LOGIN_RATE_LIMIT_USER_MAX: 5,
    LOGIN_RATE_LIMIT_IP_MAX: 100,
    LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS: 300,
    LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS: 900,
  };
  for (const key of Object.keys(fallbacks)) {
    for (const value of ['0', '-1', '1.5', 'abc', '']) {
      setLimits({ [key]: value });
      const config = loginLimitConfig();
      const read = key.endsWith('_MAX')
        ? (key.startsWith('LOGIN_RATE_LIMIT_USER') ? config.userMax : config.ipMax)
        : (key.startsWith('LOGIN_RATE_LIMIT_USER') ? config.userWindowSeconds : config.ipWindowSeconds);
      assert.equal(read, fallbacks[key], `"${value}" falls back to the default of ${key}`);
    }
  }

  // d: the name of the first draft is ignored.
  setLimits();
  process.env.LOGIN_RATE_LIMIT_WINDOW_SECONDS = '60';
  try {
    const config = loginLimitConfig();
    assert.equal(config.userWindowSeconds, 300, 'the window of the pair is the default');
    assert.equal(config.ipWindowSeconds, 900, 'the window of the address is the default');
  } finally {
    delete process.env.LOGIN_RATE_LIMIT_WINDOW_SECONDS;
  }
});

// ─────────────────────────────────────────────────────────────────────
// P1 — the logins inside the limit did not change
// ─────────────────────────────────────────────────────────────────────
test('P1: a request without a field is answered 400 and is never counted', async () => {
  const user = await newUser();
  const ip = nextIp();

  setLimits({ LOGIN_RATE_LIMIT_USER_MAX: '3' });

  // Ten requests without a field: none of them is an attempt.
  for (let i = 0; i < 10; i++) {
    const missing = await postLogin(user.username, null, ip);
    assert.equal(missing.status, 400, 'the request without a field is refused');
    assert.equal(missing.body.error, 'username y password requeridos');
  }

  // The counters never moved: the attempt below is the first one.
  const attempt = await postLogin(user.username, 'WrongPassword123!', ip);
  assert.equal(attempt.status, 401, 'the attempt is answered 401');
  assert.notEqual(attempt.status, 429);

  // And the second one is the second.
  const second = await postLogin(user.username, 'WrongPassword123!', ip);
  assert.equal(second.status, 401, 'the second attempt is answered 401');

  // The third one reaches the limit of the pair: the next is blocked.
  const third = await postLogin(user.username, 'WrongPassword123!', ip);
  assert.equal(third.status, 401, 'the third attempt is answered 401');
  assert.equal((await postLogin(user.username, 'WrongPassword123!', ip)).status, 429, 'the pair is blocked');
});

test('a blocked login left by an aborted run does not break the migration of the platform events', async () => {
  // The row an aborted run leaves behind: a blocked login of a test user,
  // which the narrower check of the platform events refuses.
  const leftover = uniqueName(TEST_USER_PREFIX);
  await recordEvents(AppDataSource.manager, [{
    institutionId: null,
    eventType: 'LoginRateLimited',
    entityType: 'access',
    entityId: null,
    actorUserId: null,
    payload: { before: null, after: null, scope: 'ip', username: leftover, limit: 5, windowSeconds: 900, ip: '198.51.100.2', userAgent: null },
  }]);

  try {
    // The setup of the suites purges it first, so the migration applies.
    await purgeTenantlessLeftovers();
    await runMigration('39_domain_events_platform_access.sql');

    const left = await AppDataSource.query(
      `SELECT count(*)::int AS n FROM domain_events WHERE payload->>'username' = $1`,
      [leftover],
    );
    assert.equal(Number(left[0].n), 0, 'the leftover row was purged');
  } finally {
    // The blocked login is accepted again by the rest of the run.
    await runMigration('40_domain_events_login_rate_limited.sql');
  }
});
