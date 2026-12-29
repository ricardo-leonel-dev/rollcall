# Requirements — jwt_secret_required

## Request (verbatim)
si hazlo (2026-12-04): crear la feature chica para que el backend no arranque sin JWT_SECRET

Feature description (recorded with the request): auth.middleware.ts y auth.service.ts usan
process.env.JWT_SECRET || 'secret': si falta la variable, cualquiera puede firmar un token con roleName
'superadmin'. El backend debe negarse a arrancar (error claro en el log) si JWT_SECRET falta o es débil
(vacía, 'secret' o muy corta), y quitar el fallback. bull-board.ts ya usa JWT_SECRET! sin fallback:
unificar en un solo lugar. Revisar tests/helpers y .env.example para que la suite y el docker compose
sigan funcionando.

## Assumptions
- S1: "muy corta" means fewer than **32 characters** (256 bits of ASCII, the HS256 key size). The length
  is counted on the raw value; a value that is only whitespace counts as empty.
- S2: the weak-value denylist is compared case-insensitively after trimming and holds exactly two values:
  `secret` (named in the request) and `change_me_to_a_long_random_secret` (the `../.env.example`
  placeholder, 33 characters, which would otherwise pass the length check). Copying `.env.example`
  without editing it therefore refuses to start, on purpose. The local `backend/.env` value (49 chars) and
  the `docker-compose.demo.yml` value (37 chars) are **not** denylisted, so local dev, the test suite and
  the demo stack keep starting.
- S3: the check runs at startup in `bootstrap()`, before `AppDataSource.initialize()` and before
  `app.listen`, not at module import, so importing `auth.middleware`/`bull-board` in tests never throws.
  The process exits with code 1.
- S4: the log line is in Spanish like the existing startup logs (`[db] Conexión establecida`), names the
  reason, and never prints the secret value or its length.
- S5: besides the startup gate, every sign/verify reads the key through one function that applies the
  same rule and never falls back to a default. If it is ever reached with an invalid key (only possible
  when the startup gate is bypassed, as `tests/helpers/test-app.ts` does), verification fails (401) and
  login issues no token.
- S6: a missing (or empty) `JWT_SECRET` under Docker is caught by the compose guard of S7: `docker compose
  up`/`config` fails before any container starts. A value that is present but weak (denylisted or under 32
  chars) still reaches the container, which runs `pm2-runtime dist/app.js -i max`; pm2 restarts a process
  that exits, so that case shows the same error repeatedly in `docker compose logs backend` instead of the
  container stopping. No pm2 change is made for that.
- S7: `../docker-compose.yml` and `../docker-compose.prod.yml` change `- JWT_SECRET=${JWT_SECRET}` to
  `- JWT_SECRET=${JWT_SECRET:?JWT_SECRET es obligatoria}`, so `docker compose` refuses to start when the
  variable is unset or empty. `../docker-compose.demo.yml` keeps its 37-char literal. `../.env.example`
  gets a comment with the minimum length and a generation command (`openssl rand -hex 32`). These three
  files live outside `backend/`, so they are named in the closure rather than in `--changes`.
- S8: with `pnpm dev` (`ts-node-dev --respawn`), a refused start leaves ts-node-dev waiting for a source
  change; it does not watch `.env`, so the developer restarts it after fixing the variable. No change.
- S9: `JWT_EXPIRES_IN` keeps its `'7d'` default; it is not a secret and is out of scope. Rotating the
  secret and session revocation (feature 12) are out of scope.
- S10: there is no entropy/randomness check: any value of 32 or more characters that is not on the S2
  denylist passes (e.g. 32 × `a`). Accepted by the user as deliberate.

## R1 — Startup refuses a missing or weak JWT_SECRET
WHEN the backend starts (`bootstrap()` in `src/app.ts`), the system SHALL validate `JWT_SECRET` before
initializing the database, and IF it is missing or weak THEN the system SHALL write one error line to
stderr naming the reason and exit with code 1 without connecting to the database or listening on a port.

| Case | `JWT_SECRET` | Expected |
|---|---|---|
| a | not set (and no `.env` providing it) | exit 1; stderr contains `JWT_SECRET no está definida` |
| b | `""` or `"   "` | exit 1; stderr contains `JWT_SECRET está vacía` |
| c | `secret`, `SECRET`, ` secret ` | exit 1; stderr contains `JWT_SECRET usa un valor inseguro conocido` |
| d | `change_me_to_a_long_random_secret` | exit 1; stderr contains `JWT_SECRET usa un valor inseguro conocido` |
| e | 31 random characters | exit 1; stderr contains `JWT_SECRET debe tener al menos 32 caracteres` |
| f | any case a–e | stdout does not contain `[db] Conexión establecida`; stderr does not contain the value itself (cases c–e) |
| g | 32 random characters | no `JWT_SECRET` error; startup proceeds to database initialization |

Precedence when several apply: a, then b, then c/d, then e.

## R2 — One key for signing and verifying, without fallback
The system SHALL sign login tokens and verify Bearer tokens and the Bull Board `bbs` cookie with the same
key, read from `JWT_SECRET` through a single function, and SHALL NOT use any default key.

| Case | Situation | Expected |
|---|---|---|
| a | token returned by `login()` | verifies with the configured `JWT_SECRET` |
| b | superadmin token signed with `'secret'` (configured key differs) sent as Bearer to `GET /api/auth/me` | 401 `Token inválido o expirado` |
| c | superadmin token signed with `'secret'` sent as `bbs` cookie to `bullBoardCookieAuth` | 401 |
| d | superadmin token signed with the configured key sent as `bbs` cookie to `bullBoardCookieAuth` | `next()` called, no 401/403 |
| e | `JWT_SECRET` unset at request time, token signed with `'secret'` sent to `authMiddleware` | 401 (no fallback key accepts it) |
| f | `JWT_SECRET` unset at request time, `login()` with valid credentials | rejects; no token returned |

## P1 — Existing authenticated flow keeps working
With the `backend/.env` secret, a token from `tests/helpers/test-users.ts` is still accepted (200) on
`GET /api/auth/me` of the test app (existing behavior; test only). The full suite (`tests/run.sh`) and
`tests/run-institutions.sh` keep passing.
