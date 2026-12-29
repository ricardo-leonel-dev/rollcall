# Design — jwt_secret_required

Conventions: `docs/architecture.md` (layering, cross-cutting top-level files like `data-source.ts`),
`docs/conventions.md` (tests: `node:test`, `tests/run.sh` lists every file twice, helpers in
`tests/helpers/`).

## Current state (grep of `JWT_SECRET`, `jsonwebtoken`, `|| 'secret'`)

| File | Use | Today |
|---|---|---|
| `src/services/auth.service.ts:12,56` | `jwt.sign` in `login()` | `process.env.JWT_SECRET \|\| 'secret'` |
| `src/middleware/auth.middleware.ts:33` | `jwt.verify` Bearer | `process.env.JWT_SECRET \|\| 'secret'` |
| `src/controllers/bull-board.ts:16` | `jwt.verify` `bbs` cookie | `process.env.JWT_SECRET!` |
| `tests/helpers/test-users.ts:7` | `jwt.sign` test tokens | `\|\| 'secret'` |
| `tests/withdrawal-reasons.test.ts:655` | `jwt.sign` | `\|\| 'secret'` |
| `tests/institutions-stats.test.ts:23` | `jwt.sign` (runs via `run-institutions.sh`) | `\|\| 'secret'` |

No other `jwt.sign/verify/decode` in `src/` (workers, seed, queues do not touch it). Other `||`/`??`
defaults in `src/` (`DB_SCHEMA`, `REDIS_URL`, `EXCEL_SERVICE_URL`, AI URLs, `JWT_EXPIRES_IN`) are not
secrets and stay as they are.

Env values today: `backend/.env` and `../.env` hold a 49-char secret (pass); `../.env.example` holds
`change_me_to_a_long_random_secret` (33 chars, denylisted by S2); `docker-compose.yml:85` and
`docker-compose.prod.yml:51` pass `- JWT_SECRET=${JWT_SECRET}` through (changed by S7); `docker-compose.demo.yml` sets a 37-char literal (passes).

## New module: `src/jwt-secret.ts`

A top-level cross-cutting file next to `data-source.ts` (no new folder, so `docs/architecture.md` only
gets one line in its cross-cutting list).

```ts
export const JWT_SECRET_MIN_LENGTH = 32;
const WEAK_SECRETS = ['secret', 'change_me_to_a_long_random_secret'];

/** Returns null when valid, otherwise the Spanish reason used in the startup log. Never includes the value. */
export function jwtSecretProblem(value: string | undefined): string | null;
//  undefined                          -> 'JWT_SECRET no está definida'
//  value.trim() === ''                -> 'JWT_SECRET está vacía'
//  WEAK_SECRETS has value.trim().toLowerCase()
//                                     -> 'JWT_SECRET usa un valor inseguro conocido'
//  value.length < 32                  -> 'JWT_SECRET debe tener al menos 32 caracteres'
//  else                               -> null

/** Reads process.env.JWT_SECRET on every call; throws Error(problem) if invalid. No default. */
export function getJwtSecret(): string;
```

`getJwtSecret()` reads the env on each call (not memoized at import) so `dotenv.config()` order in
`app.ts`/`test-app.ts` does not matter and tests can change `process.env.JWT_SECRET` per case.

## Call sites

- `src/services/auth.service.ts`: delete the local `JWT_SECRET` arrow; `jwt.sign(payload, getJwtSecret(), ...)`.
  `JWT_EXPIRES_IN` untouched. If the key is invalid, `getJwtSecret()` throws a plain `Error` → 500 via
  `errorMiddleware`, no token (R2 f). Only reachable when the startup gate is bypassed.
- `src/middleware/auth.middleware.ts`: `jwt.verify(token, getJwtSecret())` inside the existing `try`, so an
  invalid key yields the existing 401 `Token inválido o expirado` (R2 e).
- `src/controllers/bull-board.ts`: `jwt.verify(token, getJwtSecret())` inside its existing `try` → 401.
- `src/app.ts` `bootstrap()`: first statement, before `AppDataSource.initialize()`:
  ```ts
  const jwtProblem = jwtSecretProblem(process.env.JWT_SECRET);
  if (jwtProblem) {
    console.error(`[config] ${jwtProblem}. Defínela en .env con al menos ${JWT_SECRET_MIN_LENGTH} caracteres aleatorios (p. ej. openssl rand -hex 32).`);
    process.exit(1);
  }
  ```
  Synchronous, before any `await`, so it exits on the same tick: no DB connection, no `listen`. It runs
  after the module imports, which do not need the key (queues open Redis lazily; process exit ends them).

## Tests

- New `tests/jwt-secret-required.test.ts` (added to both lists in `tests/run.sh`, plus `src/app.ts` to the
  `tsc` list so `/tmp/test-build/src/app.js` exists for the child process):
  - **R1** — table-driven: for each case spawn `node /tmp/test-build/src/app.js` with `child_process.spawn`,
    `cwd` = a fresh `fs.mkdtempSync` dir (no `.env` there, so `dotenv` cannot fill a missing value; the
    `uploads/` dirs app.ts creates land in it), env = `{ PATH, NODE_PATH, REDIS_URL: 'redis://127.0.0.1:1',
    DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x', JWT_SECRET?: <case> }`. Assert exit code 1, the stderr
    reason, absence of `[db] Conexión establecida`, absence of the value. Case g: with a 32-char key the
    output contains `[bootstrap] Error fatal` (DB refused on port 1) and no `[config] JWT_SECRET` line —
    proof the gate passed and startup reached DB init. Per-child timeout 15 s, kill on timeout.
    A unit table on `jwtSecretProblem()` (same rows) gives fast, precise failures alongside it.
  - **R2** — in-process, with `startTestApp()`: (a) create a user via `createTestUser`, call
    `login(username, 'TestPass123!')`, `jwt.verify(token, process.env.JWT_SECRET)` succeeds; (b) `'secret'`-
    signed superadmin token on `GET /api/auth/me` → 401; (c)/(d) call `bullBoardCookieAuth` directly with a
    fake `req.headers.cookie = 'bbs=<token>'` and a stub `res`/`next`; (e)/(f) temporarily `delete
    process.env.JWT_SECRET`, restore in `finally`. Importing `bull-board.ts` creates two BullMQ queues; the
    test closes them (`voiceAbsenceQueue.close()`, `photoAbsenceQueue.close()`) in `after` so `node --test`
    does not hang. If closing proves unreliable, (c)/(d) may instead mount `bullBoardCookieAuth` on a small
    express app in the child-process style — record the choice in `impl.md`.
  - **P1** — the existing suite already exercises `createTestUser` tokens on protected routes; plus one
    assertion in the new file that a helper token is accepted (200) on `GET /api/auth/me` (auth-only, no permission check).
- `tests/helpers/test-users.ts`, `tests/withdrawal-reasons.test.ts`, `tests/institutions-stats.test.ts`:
  replace the local fallback with `getJwtSecret()` from `../../src/jwt-secret` (`../src/jwt-secret` for the
  two test files). A missing `.env` then fails loudly instead of silently signing with `'secret'`.

## Docs and env

- `../.env.example`: above `JWT_SECRET=`, add `# Obligatoria: mínimo 32 caracteres aleatorios
  (openssl rand -hex 32). El backend no arranca sin ella ni con este valor de ejemplo.` Value unchanged.
- `docs/architecture.md`: add `jwt-secret.ts` (single reader of `JWT_SECRET`, validated at startup) to the
  cross-cutting list.
- `../docker-compose.yml` (line 85) and `../docker-compose.prod.yml` (line 51): replace
  `- JWT_SECRET=${JWT_SECRET}` with `- JWT_SECRET=${JWT_SECRET:?JWT_SECRET es obligatoria}` (S7). Compose
  interpolation then aborts with that message when the variable is unset or empty, before any container
  starts. `../docker-compose.demo.yml` (line 43, 37-char literal) is unchanged.
- Verification of the compose guard (no containers started), from the repo root, with `--env-file
  /dev/null` so the root `.env` cannot supply the value:
  - `env -u JWT_SECRET docker compose --env-file /dev/null -f docker-compose.yml config` → non-zero exit,
    stderr contains `JWT_SECRET es obligatoria`; same for `-f docker-compose.prod.yml`.
  - `JWT_SECRET=<any 32+ char value> docker compose --env-file /dev/null -f docker-compose.yml config` →
    exit 0 (other unset variables only warn); same for `-f docker-compose.prod.yml`.
- Outside-surface note: `../.env.example`, `../docker-compose.yml` and `../docker-compose.prod.yml` are
  outside `backend/`; `log-out --changes` lists only `backend/` files and the closure names those three
  (known harness gap).

## Error paths

| Where | Condition | Result |
|---|---|---|
| `bootstrap()` | invalid key | `[config] <reason>. …` on stderr, `process.exit(1)` |
| `authMiddleware` | invalid key at request time | 401 `Token inválido o expirado` |
| `bullBoardCookieAuth` | invalid key at request time | 401 `Sesión expirada. Abre desde la app.` |
| `login()` | invalid key at request time | 500 via `errorMiddleware` (message has no secret value) |

## Discarded alternatives

- **Throw at import time in `jwt-secret.ts`** (top-level `const JWT_SECRET = validate(process.env...)`):
  rejected — every test file that imports the middleware would crash at load if `.env` is absent, the
  error would surface as an unhandled stack trace instead of one clear line, and it would depend on
  `dotenv.config()` running before that import, which is fragile ordering.
- **New `src/config/` folder with a general env loader (zod-style schema for all variables)**: rejected —
  wider than the request, touches unrelated defaults, and a new top-level folder needs an architecture
  change first. One file for the one secret is enough.
- **Memoize the key at first call**: rejected — tests that unset/change the env per case would see a stale
  value; reading `process.env` per call is negligible cost.
