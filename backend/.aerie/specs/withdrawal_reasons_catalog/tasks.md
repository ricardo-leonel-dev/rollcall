# Tasks — Withdrawal reasons catalog

Test file for every task: `tests/withdrawal-reasons.test.ts` (register it in both lists of
`tests/run.sh`). Run just this file by compiling it with the same `tsc` flags `tests/run.sh` uses and
running the compiled `.js` with `node --test`; full suite `bash tests/run.sh`; build check
`pnpm run build`. Write each task's failing test before its code.

- [x] T1 (R1, R2, R8d–f) Re-check `ls ../postgres/` for the next free number (expected `26`), then
      write `../postgres/26_withdrawal_reasons.sql` exactly as in design.md "Migration".
- [x] T2 (R1) Add `src/entities/WithdrawalReason.ts` and register it in `src/data-source.ts`.
- [x] T3 Create `tests/withdrawal-reasons.test.ts` with the app, `before`/`after` cleanup, fixtures
      (test institutions, temporary roles, users) and the request helper from design.md "Testing";
      add it to `tests/run.sh`.
- [x] T4 (R1) Add the table test (cases a–e: column metadata from `information_schema.columns`,
      case-insensitive duplicate, re-create after soft delete, two institutions, migration applied twice).
- [x] T5 (R2) Add the migration-seed test (cases a–d, each re-applying the migration SQL after
      preparing its precondition).
- [x] T6 (R8) Add the permission test (cases a–f: 401 without token, 403 on writes for a role without
      the flag and for a role with only `student-withdrawals` rows, seeded rows for admin/rector/
      superadmin, no rows for other roles, one row per role after a second migration run), then
      `src/controllers/withdrawal-reason.controller.ts` and the mount in `src/routes/index.ts`.
- [x] T7 (R9) Add the read-access test (cases a–e with temporary roles), then confirm the `GET` line
      uses `requireAnyPermission` with the three checks.
- [x] T8 (R4) Add the list test (cases a–e), then `findAll` in
      `src/services/withdrawal-reason.service.ts`.
- [x] T9 (R5) Add the create test (cases a–g, each asserting the row count where "no row created"),
      then `create`, `assertValidName` and `normalizeDescription`.
- [x] T10 (R6) Add the update test (cases a–e, asserting the stored row is unchanged on errors), then
      `findOwned` and `update`.
- [x] T11 (R7) Add the delete test (cases a–b, checking `deleted_at`/`is_active` in the table), then
      `remove`.
- [x] T12 (R3) Add the institution-create test (cases a–c, case b comparing sorted names with an
      R2-seeded institution and with `DEFAULT_WITHDRAWAL_REASONS`), then `DEFAULT_WITHDRAWAL_REASONS`,
      `seedDefaults` and the transaction in `institution.service.create`.
- [x] T13 (R10) Add the module-key test (cases a–b via `PUT /api/users/:id/modules`), then add
      `'admin:withdrawal-reasons'` to `MODULE_KEYS` in `src/services/user.service.ts`, after `'admin:roster'`.
- [x] T14 (R1–R10) Run `bash tests/run.sh` and `pnpm run build`; record the traceability table in
      `progress/withdrawal_reasons_catalog/impl.md`.
