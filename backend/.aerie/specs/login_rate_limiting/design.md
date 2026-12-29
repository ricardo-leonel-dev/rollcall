# Design — login_rate_limiting

Conventions: `docs/architecture.md` (thin controller, logic in `services/`, errors thrown with `status`,
`middleware/client-info.ts` as the single reader of `CLIENT_IP_HEADER`) and `docs/conventions.md`
(function-module services, `node:test` integration tests listed in `tests/run.sh`).

## Files

| File | Change |
|---|---|
| `src/services/login-rate-limit.service.ts` (new) | Config reader, the `LoginAttemptStore` interface, the Redis store, the limiter functions and the `LoginRateLimited` event (R1–R10). Single reader of `LOGIN_RATE_LIMIT_*`. |
| `src/services/auth.service.ts` | `login()` calls the limiter: check first, count on 401, reset on success (R1–R5). |
| `src/services/domain-event.service.ts` | Add `'LoginRateLimited'` to `DomainEventType`; update the two comments that say NULL is only for login events. |
| `src/middleware/error.middleware.ts` | When the error carries a numeric `retryAfter`, set `Retry-After` before the JSON body (R3). Three lines. |
| `../postgres/40_domain_events_login_rate_limited.sql` (new; outside `backend/`, name it in `--closure`, not `--changes`) | Recreate the two CHECKs of migration 39 including `LoginRateLimited` (R6e). Idempotent, `BEGIN/COMMIT`, `SET search_path TO attendance, public;` like 39. |
| `../.env.example` (outside `backend/`, name it in `--closure`) | Document the four env vars under the Backend block, after `CLIENT_IP_HEADER` (R10). |
| `docs/architecture.md` | One sentence in "Cross-cutting": `services/login-rate-limit.service.ts` is the single reader of `LOGIN_RATE_LIMIT_*` and keeps its counters in Redis (its own client, not BullMQ's). |
| `tests/login-rate-limit.test.ts` (new) | R1–R7, R9 a–c, R10, P1 against the real app/Postgres with the in-memory store. |
| `tests/login-rate-limit-redis.test.ts` (new) | R8 and R9d against real Redis (`TEST_REDIS_URL`; R8 skipped when unset). |
| `tests/helpers/memory-login-store.ts` (new) | In-memory `LoginAttemptStore` with real TTLs (`Date.now()`), plus a failing variant per operation. |
| `tests/run.sh` | Add both new test files and the helper to both lists. |

Estimated production code: ~200 lines (service ~150, auth ~20, migration ~25, rest < 10).

## Signatures (`src/services/login-rate-limit.service.ts`)

```ts
export const LOGIN_RATE_LIMIT_MESSAGE =
  'Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde.';

export interface LoginLimitConfig {
  userMax: number;            // LOGIN_RATE_LIMIT_USER_MAX, default 5
  ipMax: number;              // LOGIN_RATE_LIMIT_IP_MAX, default 100
  userWindowSeconds: number;  // LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS, default 300
  ipWindowSeconds: number;    // LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS, default 900
}
export function loginLimitConfig(): LoginLimitConfig;          // reads env per call, S10 fallbacks per var

export interface CounterState { count: number; ttlMs: number }  // ttlMs <= 0 when the key is absent
export interface LoginAttemptStore {
  read(keys: string[]): Promise<CounterState[]>;
  addFailure(entries: { key: string; windowMs: number }[]): Promise<void>; // INCR; TTL set only on the first INCR
  clear(key: string): Promise<void>;
  claimNotice(key: string, ttlMs: number): Promise<boolean>;    // true only for the first caller
}

export function createRedisLoginAttemptStore(redisUrl?: string): LoginAttemptStore & { close(): Promise<void> };
export function setLoginAttemptStore(store: LoginAttemptStore | null): void; // tests; null = default Redis store
export async function closeLoginAttemptStore(): Promise<void>;               // tests' after hooks

export async function assertLoginAllowed(username: string, client: ClientInfo): Promise<void>; // throws 429
export async function recordLoginFailure(username: string, client: ClientInfo): Promise<void>;
export async function recordLoginSuccess(username: string, client: ClientInfo): Promise<void>;
```

### Keys

- per account: `login-rl:u:<ip>:<sha256(lower(trim(String(username))).slice(0,100))>` — TTL
  `userWindowSeconds * 1000`
- per IP: `login-rl:ip:<ip>` — TTL `ipWindowSeconds * 1000`
- event markers: `login-rl:notice:<counter key without the "login-rl:" prefix>`

`recordLoginFailure` calls `addFailure([{ key: acctKey, windowMs: userWindowSeconds * 1000 }, { key: ipKey,
windowMs: ipWindowSeconds * 1000 }])`, so each key gets its own window on its first failure and the two
expire independently (S2). A window value changed in env applies only to keys created after the change.

`<ip>` is `client.ip ?? 'unknown'`. Hashing keeps arbitrary client text (spaces, colons, 10 MB bodies) out
of key names.

### Flow inside `auth.service.login`

```ts
export async function login(username, password, client = NO_CLIENT) {
  await assertLoginAllowed(username, client);          // 429 before any DB read (R5)
  let result;
  try {
    result = await authenticate(username, password, client); // today's body, unchanged
  } catch (err) {
    if ((err as { status?: number }).status === 401) await recordLoginFailure(username, client);
    throw err;
  }
  await recordLoginSuccess(username, client);          // clears only the per-account key (R4)
  return result;
}
```

The existing body moves verbatim into a private `authenticate()`; its `LoginFailed`/`LoginSucceeded`
writes stay where they are (P1). The controller does not change: the 400 for missing fields is answered
there before the service runs (S1).

### `assertLoginAllowed`

1. `cfg = loginLimitConfig()`; `[acct, ip] = await store.read([acctKey, ipKey])` — on throw: warn, return.
2. Blocking counters: `acct.count >= cfg.userMax && acct.ttlMs > 0`, `ip.count >= cfg.ipMax && ip.ttlMs > 0`.
   None → return.
3. For each blocking counter: `claimNotice(markerKey, counter.ttlMs)`; if true, `recordEvents(
   AppDataSource.manager, [LoginRateLimited event])` with `payload.limit` / `payload.windowSeconds` taken
   from that counter (`userMax`/`userWindowSeconds` for `ip_username`, `ipMax`/`ipWindowSeconds` for `ip`). A claim error is warned and treated as false; an event
   write error is logged with `console.error` and swallowed (S8).
4. `throw Object.assign(new Error(LOGIN_RATE_LIMIT_MESSAGE), { status: 429, retryAfter:
   Math.max(1, Math.ceil(maxTtlMs / 1000)) })`, where `maxTtlMs` is the largest remaining `ttlMs` among the
   blocking counters only (a non-blocking counter's TTL never lengthens it). Each counter's TTL is bounded
   by its own window, so the value is in `1..userWindowSeconds` when only the per-account counter blocks and
   in `1..ipWindowSeconds` when the per-IP one does (R3a/b/d).

The marker's TTL equals the counter's remaining TTL, so it expires with the window it describes: the next
window gets its own event (R6d).

### Redis store

- Own `ioredis` client (already a dependency), built from `REDIS_URL` (default `redis://redis:6379`, same
  parsing as `queues/*.queue.ts`), **not** BullMQ's connection options: BullMQ needs
  `maxRetriesPerRequest: null`, which makes a command wait forever while Redis is down — the opposite of
  fail-open. Options: `lazyConnect: true`, `enableOfflineQueue: false`, `maxRetriesPerRequest: 0`,
  `connectTimeout: 500`, `commandTimeout: 500`, `retryStrategy: () => null`.
- No reconnect loop: on a connection error the store disconnects and drops the client, and creates a new
  one on the next call made at least 5 s later (timestamp check, no timer). Calls inside that cool-down fail
  immediately → fail-open. This keeps a test process (and a worker whose Redis is gone) free of timers that
  hold the event loop open — the suite must still exit on its own (lesson of the 30 h hang).
- `read`: one `MULTI` of `GET k` + `PTTL k` per key.
- `addFailure`: one `MULTI` of `INCR k` + `PEXPIRE k <that entry's windowMs> NX` per entry (Redis 7, `redis:7-alpine` in
  compose). `NX` keeps the TTL of the first failure (fixed window, S2) and is atomic per key.
- `clear`: `DEL k`. `claimNotice`: `SET k 1 PX ttlMs NX` → `'OK'` means claimed.

### Warnings

`console.warn('[login-rate-limit] <operation> failed, allowing login: <err.message>')` — one line per
failed operation per request.

### `error.middleware.ts`

```ts
const retryAfter = (err as { retryAfter?: unknown }).retryAfter;
if (typeof retryAfter === 'number') res.set('Retry-After', String(retryAfter));
```
placed right before the generic `res.status(...).json(...)` branch. The body stays `{ error }`.

### Migration 40

```sql
ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_institution;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_institution
    CHECK (institution_id IS NOT NULL OR event_type IN ('LoginSucceeded', 'LoginFailed', 'LoginRateLimited'));
ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_entity;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_entity
    CHECK (entity_id IS NOT NULL OR (event_type IN ('LoginFailed', 'LoginRateLimited') AND institution_id IS NULL));
```
Header comment in Spanish, like 39. Deploy note for `--closure`: apply 40 after 39 (Supabase is behind;
see the batch deploy plan).

## Tests

- `tests/login-rate-limit.test.ts` boots an Express app with `authRouter` + `errorMiddleware` (the shape of
  `tests/access-events.test.ts`), runs migrations 28/38/39/40, installs the memory store with
  `setLoginAttemptStore` and resets it in `beforeEach`. Env vars are set per case and restored in
  `afterEach`. The client IP is driven by `CLIENT_IP_HEADER=x-test-client-ip` and a unique address per
  case, so cases never share counters. Rows are cleaned with the purge-flag pattern of
  `access-events.test.ts`. Window-expiry cases use `LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS=1` (R1e, R1g, R6d) or
  `LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS=1` (R2d) and wait ~1.1 s.
- R9 a–c: the failing memory-store variant throws on the named operation; the test captures `console.warn`.
- `tests/login-rate-limit-redis.test.ts`: R8 skips (with `t.skip('TEST_REDIS_URL not set')`) when unset;
  keys use a random prefix-suffix and are deleted in `after`. R9d always runs: `createRedisLoginAttemptStore(
  'redis://127.0.0.1:1')` installed, login with real credentials answers 200 within 2 s, and the file closes
  the store in `after`. Implementer evidence for R8:
  `docker run --rm -d --name rl-test-redis -p 127.0.0.1:6390:6379 redis:7-alpine`, then
  `TEST_REDIS_URL=redis://127.0.0.1:6390 timeout 580 bash tests/run.sh`, then `docker stop rl-test-redis`.
- Other suites (`access-events`, `jwt-secret-required`, …) log in without a store override: the default
  Redis store has no reachable host there and fails open, so they stay green (P1) — and must still exit.

## Error paths

| Situation | Result |
|---|---|
| blocked | 429, `Retry-After`, generic message; no DB read except the event insert on the first block |
| store error on any operation | warn, behave as without limiter |
| event insert fails on a blocked request | `console.error`, still 429 |
| `authenticate` throws non-401 (500) | not counted, rethrown unchanged |

## Discarded alternatives

- **`express-rate-limit` + `rate-limit-redis` middleware.** Rejected: it counts requests, not failures, so
  a success cannot reset the per-account counter and a correct login would itself consume the budget; it
  has no hook for one audit event per window; and it adds two dependencies for ~60 lines of Redis calls.
- **Limiter as route middleware with `res.on('finish')` counting.** Rejected: the failure would be counted
  after the response is sent, so the next request can race ahead of the count (and tests become timing
  dependent); the decision also belongs in `services/` per `docs/architecture.md`.
- **In-process `Map` counters.** Rejected by the request: under `pm2 -i max` every worker would keep its
  own count, multiplying the limit by the number of cores.
- **One shared window for both counters** (the first draft's `LOGIN_RATE_LIMIT_WINDOW_SECONDS`). Rejected
  by the owner: a legit user locked out because someone on the same school network hit the per-IP limit
  would wait the full 15 min; separate windows let the per-account block end after 5 min while the per-IP
  counter keeps its longer memory against spraying.
- **Sliding window (sorted sets).** Rejected: more Redis work per attempt for no practical gain at these
  thresholds; a fixed window gives a stable `Retry-After`.
- **Resolve the username to its user to file `LoginRateLimited` under the user's institution.** Rejected
  (S7): adds a DB read to every first-blocked request and does not apply to the per-IP counter, which has
  no user; the superadmin platform view already reads tenantless access events.
- **Reuse BullMQ's `connectionOptions`.** Rejected: `maxRetriesPerRequest: null` blocks commands while Redis
  is down, which breaks fail-open (R9).
