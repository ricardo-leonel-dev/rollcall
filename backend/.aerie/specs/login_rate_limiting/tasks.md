# Tasks — login_rate_limiting

Run tests with `timeout 580 bash tests/run.sh` from `backend/` (both new files must be in both lists of
`tests/run.sh`). Do not use `git stash`/`restore`/`checkout`.

- [x] T1 (R6) Write `../postgres/40_domain_events_login_rate_limited.sql` (two CHECKs widened, idempotent) and add `'LoginRateLimited'` to `DomainEventType` in `src/services/domain-event.service.ts`; add the R6e case (apply twice, NULL-tenant `LoginRateLimited` accepted, NULL-tenant `AbsenceRecorded` refused) to `tests/login-rate-limit.test.ts`.
- [x] T2 (R10) Add `tests/helpers/memory-login-store.ts` (store with a per-entry window in `addFailure`, + failing variant) and the R10 table test (cases a–d: four vars, defaults 5/100/300/900, old single-window name ignored) in `tests/login-rate-limit.test.ts`; then `loginLimitConfig()` (`userMax`, `ipMax`, `userWindowSeconds`, `ipWindowSeconds`) and `LoginAttemptStore` in `src/services/login-rate-limit.service.ts`. Register the new files in `tests/run.sh`.
- [x] T3 (R1, R3, R5) Add the R1 (a–g), R3 (a–e, `Retry-After` bounded by the blocking counter's own window) and R5 (a–c) tests in `tests/login-rate-limit.test.ts`; then `assertLoginAllowed`/`recordLoginFailure`, the `authenticate()` extraction in `src/services/auth.service.ts`, and the `Retry-After` lines in `src/middleware/error.middleware.ts`.
- [x] T4 (R2) Add the R2 (a–d) tests in `tests/login-rate-limit.test.ts`; adjust the limiter until they pass.
- [x] T5 (R4) Add the R4 (a–c) tests in `tests/login-rate-limit.test.ts`; then `recordLoginSuccess`.
- [x] T6 (R6) Add the R6 (a–d, f) tests in `tests/login-rate-limit.test.ts`; then the notice marker and the `LoginRateLimited` event (S7 shape, `windowSeconds` of the blocking counter, S8 swallow).
- [x] T7 (R7) Add the R7 (a–c) tests with `CLIENT_IP_HEADER=x-test-client-ip` in `tests/login-rate-limit.test.ts`.
- [x] T8 (R9) Add the R9 (a–c) tests with the failing memory store and captured `console.warn` in `tests/login-rate-limit.test.ts`; then the fail-open wrappers.
- [x] T9 (R8, R9) Add `tests/login-rate-limit-redis.test.ts` (R8 a–d gated on `TEST_REDIS_URL`, R9d always); then `createRedisLoginAttemptStore` (own ioredis client, no reconnect loop, `MULTI` + `PEXPIRE NX`), `setLoginAttemptStore`, `closeLoginAttemptStore`. Run the R8 cases once against a disposable `redis:7-alpine` (commands in design.md "Tests") and paste the output in `progress/login_rate_limiting/impl.md`.
- [x] T10 (P1) Add the missing-field-400-never-429 case to `tests/login-rate-limit.test.ts`; confirm `tests/access-events.test.ts` and the whole suite stay green and the run exits on its own.
- [x] T11 (R10) Document `LOGIN_RATE_LIMIT_USER_MAX=5`, `LOGIN_RATE_LIMIT_IP_MAX=100`, `LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS=300`, `LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS=900` in `../.env.example` (Spanish comments, after `CLIENT_IP_HEADER`; the IP comment notes it is high on purpose because a whole school may share one NAT address) and add the one sentence to `docs/architecture.md`.
