import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { AddressInfo } from 'net';
import { AppDataSource } from '../src/data-source';
import authRouter from '../src/controllers/auth.controller';
import { errorMiddleware } from '../src/middleware/error.middleware';
import { createTestUser, deleteTestUsersByPrefix } from './helpers/test-users';
import {
  closeLoginAttemptStore,
  createRedisLoginAttemptStore,
  setLoginAttemptStore,
} from '../src/services/login-rate-limit.service';

// The store of the counters in Redis: the counters have to be shared by every
// worker of the cluster, so the store is the same for all of them.
//
// The cases of the shared counters need a real Redis, named by TEST_REDIS_URL.
// Without it they are skipped: the default suite has no Redis.
const TEST_REDIS_URL = process.env.TEST_REDIS_URL;

const TEST_USER_PREFIX = 'testuser_rlr_';

let baseUrl = '';
let server: ReturnType<express.Express['listen']>;
let previousClientIpHeader: string | undefined;

let counter = 0;
let testUserIds: number[] = [];

// The rows of the audit table are removed only inside a transaction with the
// purge flag set: the table is append-only.
async function purgeRows(sql: string, params: unknown[] = []): Promise<void> {
  await AppDataSource.transaction(async (em) => {
    await em.query(`SET LOCAL app.domain_events_purge = 'on'`);
    await em.query(sql, params);
  });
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

function uniqueName(prefix: string): string {
  counter += 1;
  return `${prefix}${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}${counter.toString(36)}`;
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

async function postLogin(
  username: string | null,
  password: string | null,
  ip: string,
): Promise<{ status: number; body: any }> {
  const body: Record<string, string> = {};
  if (username !== null) body.username = username;
  if (password !== null) body.password = password;

  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-client-ip': ip },
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

before(async () => {
  await AppDataSource.initialize();

  previousClientIpHeader = process.env.CLIENT_IP_HEADER;
  process.env.CLIENT_IP_HEADER = 'x-test-client-ip';

  const app = express();
  app.use(express.json({ limit: '10mb' }));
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
  if (AppDataSource.isInitialized) await AppDataSource.destroy();
});

// ─────────────────────────────────────────────────────────────────────
// R8 — the counters are shared through Redis
// ─────────────────────────────────────────────────────────────────────
test('R8: two stores of the same Redis share the counters', async (t) => {
  if (!TEST_REDIS_URL) {
    t.skip('TEST_REDIS_URL is not set');
    return;
  }

  const suffix = `${process.pid.toString(36)}${Date.now().toString(36)}`;
  const key = `login-rl:test:${suffix}`;
  const marker = `login-rl:notice:test:${suffix}`;
  const windowMs = 60_000;

  const first = createRedisLoginAttemptStore(TEST_REDIS_URL);
  const second = createRedisLoginAttemptStore(TEST_REDIS_URL);

  try {
    // a: three failures through one store and two through the other: both
    // read the same count.
    await first.addFailure([{ key, windowMs }]);
    await first.addFailure([{ key, windowMs }]);
    await first.addFailure([{ key, windowMs }]);
    await second.addFailure([{ key, windowMs }]);
    await second.addFailure([{ key, windowMs }]);

    const [fromFirst, fromSecond] = await Promise.all([first.read([key]), second.read([key])]);
    assert.equal(fromFirst[0].count, 5, 'the first store reads five');
    assert.equal(fromSecond[0].count, 5, 'the second store reads five');

    // b: the window of the first failure holds: the later failures do not
    // move its end.
    const ttl = fromFirst[0].ttlMs;
    assert.ok(ttl > 0, 'the key has a window');
    assert.ok(ttl <= windowMs, 'the window is the one of the counter');
    assert.ok(ttl > windowMs - 5000, 'the window did not move');

    // c: the clear of one store is seen by the other.
    await second.clear(key);
    const afterClear = await first.read([key]);
    assert.equal(afterClear[0].count, 0, 'the counter is empty');

    // d: the marker of the event is claimed once.
    const claimedByFirst = await first.claimNotice(marker, windowMs);
    const claimedBySecond = await second.claimNotice(marker, windowMs);
    assert.equal(claimedByFirst, true, 'the first store claimed the marker');
    assert.equal(claimedBySecond, false, 'the second store did not claim it');
  } finally {
    await first.clear(key);
    await first.clear(marker);
    await first.close();
    await second.close();
  }
});

// ─────────────────────────────────────────────────────────────────────
// R9 — the store is down
// ─────────────────────────────────────────────────────────────────────
test('R9: a Redis that cannot be reached lets the login through', async () => {
  const user = await newUser();

  // The store points at a port where nothing listens: the connection fails
  // at once and the limiter lets the login through.
  const store = createRedisLoginAttemptStore('redis://127.0.0.1:1');
  setLoginAttemptStore(store);

  try {
    const started = Date.now();
    const right = await postLogin(user.username, user.password, '203.0.113.9');
    const elapsed = Date.now() - started;

    assert.equal(right.status, 200, 'the right password worked');
    assert.ok(right.body.token, 'the answer carries a token');
    assert.ok(elapsed < 2000, `the answer came in time (${elapsed}ms)`);

    const wrong = await postLogin(user.username, 'WrongPassword123!', '203.0.113.9');
    assert.equal(wrong.status, 401, 'the wrong password was refused');
    assert.equal(wrong.body.error, 'Credenciales inválidas');
  } finally {
    setLoginAttemptStore(null);
    await store.close();
  }
});
