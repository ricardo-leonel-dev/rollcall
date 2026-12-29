# Tasks — Domain events audit trail (transactional outbox)

Test file for every task: `tests/domain-events.test.ts` (register it in both lists of `tests/run.sh`).
Run just this file by compiling it with the same `tsc` flags `tests/run.sh` uses and running the
compiled `.js` with `node --test`; full suite `bash tests/run.sh`; build check `pnpm run build`.
Write each task's failing test before its code.

- [x] T1 (R1, R2, R9e) Re-check `ls ../postgres/` for the next free number (expected `28`), then write
      `../postgres/28_domain_events.sql` exactly as in design.md "Migration".
- [x] T2 Create `tests/domain-events.test.ts` with the app, migration apply, fixtures (test
      institutions with course/year/student/enrollment, temporary roles, users), the purge-enabled
      cleanup and the request helper from design.md "Testing"; add it to `tests/run.sh`.
- [x] T3 (R1) Add the table test (cases a–d: columns from `information_schema.columns`, indexes from
      `pg_indexes`, no FK in `information_schema.table_constraints`, migration applied twice).
- [x] T4 (R2) Add the append-only test (cases a–e with raw statements and `assert.rejects`).
- [x] T5 (R3) Add the helper test (cases a–d with the counting spy on `em.query`), then
      `src/services/domain-event.service.ts` with `DomainEventInput` and `recordEvents`.
- [x] T6 (R4, P1) Add the `AbsenceRecorded` test (cases a–d) and the absence part of P1 (create
      response body and stored rows unchanged), then `absenceSnapshot` and the events in
      `absence.service.createRange`.
- [x] T7 (R5, P1) Add the `AbsenceDeleted` test (cases a–c) and the absence delete part of P1, then
      the `actorUserId` parameter and events in `absence.service.remove`, and pass `req.user?.id ?? null`
      from `src/controllers/absence.controller.ts`.
- [x] T8 (R6, P1) Add the `JustificationCreated` test (cases a–b) and the justification create part of
      P1, then `justificationSnapshot` and the event in `justification.service.create`.
- [x] T9 (R7, P1) Add the `JustificationDeleted` test (cases a–b) and the justification delete part of
      P1 (links removed, `deleted_at` set, attachments untouched), then the `DELETE ... RETURNING`,
      `actorUserId` parameter and event in `justification.service.remove`, and pass
      `req.user?.id ?? null` from `src/controllers/justification.controller.ts`.
- [x] T10 (R9) Add the permission test (cases a–e: no token, role without row / `can_read = false`,
      course-scoped caller, permitted caller, seeded rows), then
      `src/controllers/audit-event.controller.ts` with `requireInstitutionWide` and the mount in
      `src/routes/index.ts`.
- [x] T11 (R8) Add the list test (cases a–j, including keyset pagination over 3 events), then
      `findAll` in `src/services/domain-event.service.ts`.
- [x] T12 (R1–R9, P1) Run `bash tests/run.sh` and `pnpm run build`; record the traceability table in
      `progress/domain_events_audit/impl.md`.
