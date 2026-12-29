# Tasks — jwt_secret_required

Test file for every task: `tests/jwt-secret-required.test.ts` (new). Run the suite with
`timeout 580 bash tests/run.sh` from `backend/`; `tests/run-institutions.sh` separately for T6.

- [x] T1 (R1) Create `tests/jwt-secret-required.test.ts` with the `jwtSecretProblem()` table (R1 cases a–e, g)
      and add it to both lists in `tests/run.sh`; then add `src/jwt-secret.ts` with `JWT_SECRET_MIN_LENGTH`,
      the two-value denylist, `jwtSecretProblem()` and `getJwtSecret()` (design.md "New module").
- [x] T2 (R1) Add the child-process test (cases a–g, including f: no `[db] Conexión establecida`, value not
      echoed) and add `src/app.ts` to the `tsc` list in `tests/run.sh`; then add the startup gate as the first
      statement of `bootstrap()` in `src/app.ts`.
- [x] T3 (R2) Add the R2 tests (cases a–f; `GET /api/auth/me` via `startTestApp()`, `bullBoardCookieAuth` called
      directly, BullMQ queues closed in `after`, env restored in `finally`); then switch
      `src/services/auth.service.ts`, `src/middleware/auth.middleware.ts` and `src/controllers/bull-board.ts`
      to `getJwtSecret()`, removing the `|| 'secret'` fallbacks and the `JWT_SECRET!` read.
- [x] T4 (P1) Add the helper-token-accepted assertion (200 on `GET /api/auth/me`) to the same file.
- [x] T5 (R2, P1) Replace the local `'secret'` fallbacks in `tests/helpers/test-users.ts`,
      `tests/withdrawal-reasons.test.ts` and `tests/institutions-stats.test.ts` with `getJwtSecret()`.
- [x] T6 (P1) Run `timeout 580 bash tests/run.sh` and `timeout 580 bash tests/run-institutions.sh`; both green.
      Confirm `grep -rn "JWT_SECRET" src` only matches `src/jwt-secret.ts` and the gate in `src/app.ts`, and
      `grep -rn "'secret'" src tests` only matches the denylist and the R1/R2 test fixtures.
- [x] T7 (R1) Docs and compose: comment above `JWT_SECRET=` in `../.env.example` (design.md "Docs and env"),
      one line for `jwt-secret.ts` in the cross-cutting list of `docs/architecture.md`, and
      `- JWT_SECRET=${JWT_SECRET:?JWT_SECRET es obligatoria}` in `../docker-compose.yml` and
      `../docker-compose.prod.yml` (`../docker-compose.demo.yml` unchanged). Verify with `docker compose
      --env-file /dev/null -f <file> config` for both files: with `JWT_SECRET` unset it fails with
      `JWT_SECRET es obligatoria`; with a 32+ char value it succeeds (commands in design.md "Docs and env";
      no containers started). Name `../.env.example`, `../docker-compose.yml` and `../docker-compose.prod.yml`
      in the closure, not in `--changes`.
