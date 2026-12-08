import { createHash } from 'node:crypto';
import Redis from 'ioredis';
import { AppDataSource } from '../data-source';
import { ClientInfo } from '../middleware/client-info';
import { recordEvents } from './domain-event.service';

// The message of a blocked login: the same for every reason and for every
// username, so a blocked attempt does not tell an attacker whether the
// account exists.
export const LOGIN_RATE_LIMIT_MESSAGE =
  'Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde.';

export interface LoginLimitConfig {
  userMax: number;
  ipMax: number;
  userWindowSeconds: number;
  ipWindowSeconds: number;
}

const DEFAULT_USER_MAX = 5;
const DEFAULT_IP_MAX = 100;
const DEFAULT_USER_WINDOW_SECONDS = 300;
const DEFAULT_IP_WINDOW_SECONDS = 900;

// A setting that is not a positive whole number is not a limit: it falls
// back to its default, so a typo can neither open the limiter (0) nor block
// every login (a negative or a decimal).
function positiveInt(value: string | undefined, fallback: number): number {
  const raw = (value ?? '').trim();
  if (!/^\d+$/.test(raw)) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
}

// The four settings are read on every request, like CLIENT_IP_HEADER: a
// deployment changes them without a rebuild.
export function loginLimitConfig(): LoginLimitConfig {
  return {
    userMax: positiveInt(process.env.LOGIN_RATE_LIMIT_USER_MAX, DEFAULT_USER_MAX),
    ipMax: positiveInt(process.env.LOGIN_RATE_LIMIT_IP_MAX, DEFAULT_IP_MAX),
    userWindowSeconds: positiveInt(process.env.LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS, DEFAULT_USER_WINDOW_SECONDS),
    ipWindowSeconds: positiveInt(process.env.LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS, DEFAULT_IP_WINDOW_SECONDS),
  };
}

export interface CounterState {
  count: number;
  // The remaining life of the counter. Zero (or less) when the key is
  // absent: there is no window, so there is nothing to block.
  ttlMs: number;
}

export interface LoginAttemptStore {
  read(keys: string[]): Promise<CounterState[]>;
  // The failure of one attempt. The window of a key is set by its first
  // failure and does not move afterwards.
  addFailure(entries: { key: string; windowMs: number }[]): Promise<void>;
  clear(key: string): Promise<void>;
  // The marker of the audit event: only the first caller of a window wins.
  claimNotice(key: string, ttlMs: number): Promise<boolean>;
}

// ── Keys ───────────────────────────────────────────────────────────────────

const KEY_PREFIX = 'login-rl';

// The address of the client, or a placeholder when the request did not
// carry one.
function clientAddress(client: ClientInfo): string {
  return client.ip ?? 'unknown';
}

// The key of a pair of address and username. The username is trimmed,
// lowercased and cut to 100 characters (the size the audit trail stores)
// and then hashed: the key must not carry what the client sent.
function accountKey(username: string, ip: string): string {
  const normalized = String(username).trim().toLowerCase().slice(0, 100);
  const hash = createHash('sha256').update(normalized).digest('hex');
  return `${KEY_PREFIX}:u:${ip}:${hash}`;
}

function addressKey(ip: string): string {
  return `${KEY_PREFIX}:ip:${ip}`;
}

// The marker of the audit event of a counter. It lives as long as the
// window it describes, so the next window records its own event.
function noticeKey(counterKey: string): string {
  return `${KEY_PREFIX}:notice:${counterKey.slice(KEY_PREFIX.length + 1)}`;
}

// ── The store ──────────────────────────────────────────────────────────────

let storeOverride: LoginAttemptStore | null = null;
let redisStore: (LoginAttemptStore & { close(): Promise<void> }) | null = null;

// The tests install their own store; the production code uses the Redis one,
// shared by every pm2 worker.
export function setLoginAttemptStore(store: LoginAttemptStore | null): void {
  storeOverride = store;
}

export async function closeLoginAttemptStore(): Promise<void> {
  storeOverride = null;
  const current = redisStore;
  redisStore = null;
  if (current) await current.close();
}

function activeStore(): LoginAttemptStore {
  if (storeOverride) return storeOverride;
  if (!redisStore) redisStore = createRedisLoginAttemptStore();
  return redisStore;
}

const REDIS_CONNECT_TIMEOUT_MS = 500;
const REDIS_COMMAND_TIMEOUT_MS = 500;
// After a failure the store stays down for a moment: the login answers
// straight away instead of waiting for a connection that is not there.
const REDIS_COOLDOWN_MS = 5000;

// The counters live in Redis, so every pm2 worker counts the same attempts.
//
// The client of the limiter is its own: BullMQ needs
// `maxRetriesPerRequest: null`, which makes a command wait forever while
// Redis is down — the opposite of the fail-open the limiter needs.
//
// The offline queue stays on (the default): with it off ioredis rejects
// every command until the connection is ready, so the very first command of
// a fresh client would always fail. The connection itself gives up after
// `connectTimeout`, a command that hangs after it gives up after
// `commandTimeout`, and the retry strategy returns null, so there is no
// reconnect loop and no timer that would hold the event loop open.
export function createRedisLoginAttemptStore(redisUrl?: string): LoginAttemptStore & { close(): Promise<void> } {
  let client: Redis | null = null;
  let droppedAt = 0;

  function connect(): Redis {
    const url = new URL(redisUrl ?? process.env.REDIS_URL ?? 'redis://redis:6379');
    const redis = new Redis({
      host: url.hostname,
      port: Number(url.port) || 6379,
      ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
      commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
      retryStrategy: () => null,
    });
    // The error of the connection is answered by the command that waits for
    // it; without a listener ioredis would print it and throw.
    redis.on('error', () => undefined);
    return redis;
  }

  function drop(): void {
    const current = client;
    client = null;
    droppedAt = Date.now();
    if (current) current.disconnect(false);
  }

  function ensure(): Redis {
    if (client) return client;
    // Inside the cooldown the store is simply down: the login runs as if
    // the limiter was not there.
    if (droppedAt && Date.now() - droppedAt < REDIS_COOLDOWN_MS) {
      throw new Error('Redis no está disponible');
    }
    client = connect();
    return client;
  }

  async function run<T>(fn: (redis: Redis) => Promise<T>): Promise<T> {
    const redis = ensure();
    try {
      return await fn(redis);
    } catch (err) {
      drop();
      throw err;
    }
  }

  return {
    async read(keys: string[]): Promise<CounterState[]> {
      if (!keys.length) return [];
      return run(async (redis) => {
        const transaction = redis.multi();
        for (const key of keys) {
          transaction.get(key);
          transaction.pttl(key);
        }
        const results = await transaction.exec();

        const states: CounterState[] = [];
        for (let i = 0; i < keys.length; i += 1) {
          const value = results?.[i * 2]?.[1];
          const ttl = Number(results?.[i * 2 + 1]?.[1]);
          states.push({
            count: value === null || value === undefined ? 0 : Number(value) || 0,
            ttlMs: ttl > 0 ? ttl : 0,
          });
        }
        return states;
      });
    },

    async addFailure(entries: { key: string; windowMs: number }[]): Promise<void> {
      if (!entries.length) return;
      await run(async (redis) => {
        const transaction = redis.multi();
        for (const entry of entries) {
          transaction.incr(entry.key);
          // NX: the window is the one of the first failure of the key, and
          // the later failures do not move its end.
          transaction.pexpire(entry.key, entry.windowMs, 'NX');
        }
        await transaction.exec();
      });
    },

    async clear(key: string): Promise<void> {
      await run(async (redis) => { await redis.del(key); });
    },

    async claimNotice(key: string, ttlMs: number): Promise<boolean> {
      return run(async (redis) => {
        const result = await redis.set(key, '1', 'PX', ttlMs, 'NX');
        return result === 'OK';
      });
    },

    async close(): Promise<void> {
      const current = client;
      client = null;
      if (current) current.disconnect(false);
    },
  };
}

// ── The limiter ────────────────────────────────────────────────────────────

function warn(operation: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.warn(`[login-rate-limit] ${operation} failed, allowing login: ${message}`);
}

interface Counter {
  scope: 'ip_username' | 'ip';
  key: string;
  state: CounterState;
  limit: number;
  windowSeconds: number;
}

// The check runs before the password is compared: a blocked attempt answers
// 429 even with the right password, so the right password cannot be used to
// probe the limit.
export async function assertLoginAllowed(username: string, client: ClientInfo): Promise<void> {
  const config = loginLimitConfig();
  const ip = clientAddress(client);
  const account = accountKey(username, ip);
  const address = addressKey(ip);

  let states: CounterState[];
  try {
    states = await activeStore().read([account, address]);
  } catch (err) {
    // The store is down: the login runs as if the limiter was not there.
    warn('check', err);
    return;
  }

  const accountState = states[0] ?? { count: 0, ttlMs: 0 };
  const addressState = states[1] ?? { count: 0, ttlMs: 0 };

  const blocking: Counter[] = [];
  if (accountState.count >= config.userMax && accountState.ttlMs > 0) {
    blocking.push({
      scope: 'ip_username', key: account, state: accountState,
      limit: config.userMax, windowSeconds: config.userWindowSeconds,
    });
  }
  if (addressState.count >= config.ipMax && addressState.ttlMs > 0) {
    blocking.push({
      scope: 'ip', key: address, state: addressState,
      limit: config.ipMax, windowSeconds: config.ipWindowSeconds,
    });
  }
  if (!blocking.length) return;

  // One event per counter per window: the marker holds the window it
  // describes, so the next window records its own event.
  for (const counter of blocking) {
    let claimed = false;
    try {
      claimed = await activeStore().claimNotice(noticeKey(counter.key), counter.state.ttlMs);
    } catch (err) {
      warn('notice', err);
      continue;
    }
    if (!claimed) continue;
    await recordRateLimited(username, counter, client);
  }

  // The remaining life of the blocking counter: the largest one, so the
  // answer waits for the window that really holds the block.
  const remainingMs = Math.max(...blocking.map((counter) => counter.state.ttlMs));
  throw Object.assign(new Error(LOGIN_RATE_LIMIT_MESSAGE), {
    status: 429,
    retryAfter: Math.max(1, Math.ceil(remainingMs / 1000)),
  });
}

// The event of a blocked login: it has no tenant and no entity (the
// username is not resolved to a user, and the counter by address has no
// user at all), so only the platform view of the trail reads it.
async function recordRateLimited(username: string, counter: Counter, client: ClientInfo): Promise<void> {
  try {
    await recordEvents(AppDataSource.manager, [{
      institutionId: null,
      eventType: 'LoginRateLimited',
      entityType: 'access',
      entityId: null,
      actorUserId: null,
      payload: {
        before: null,
        after: null,
        scope: counter.scope,
        username: String(username).slice(0, 100),
        limit: counter.limit,
        windowSeconds: counter.windowSeconds,
        ip: client.ip,
        userAgent: client.userAgent,
      },
    }]);
  } catch (err) {
    // The trail is not worth a 500: the attempt is blocked either way.
    console.error('[login-rate-limit] the event of the blocked login failed:', err);
  }
}

// The failure of an attempt is counted in the two counters, each with its
// own window: the pair of address and username, and the address alone.
export async function recordLoginFailure(username: string, client: ClientInfo): Promise<void> {
  const config = loginLimitConfig();
  const ip = clientAddress(client);
  try {
    await activeStore().addFailure([
      { key: accountKey(username, ip), windowMs: config.userWindowSeconds * 1000 },
      { key: addressKey(ip), windowMs: config.ipWindowSeconds * 1000 },
    ]);
  } catch (err) {
    warn('count', err);
  }
}

// A successful login clears the counter of the pair only: the counter of
// the address keeps the failures of the other usernames.
export async function recordLoginSuccess(username: string, client: ClientInfo): Promise<void> {
  const ip = clientAddress(client);
  try {
    await activeStore().clear(accountKey(username, ip));
  } catch (err) {
    warn('reset', err);
  }
}
