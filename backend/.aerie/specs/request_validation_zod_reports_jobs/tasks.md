# Tasks — Request validation with zod (reports and jobs)

Test files: `tests/reports-jobs-request-validation.test.ts` (**new**, R3–R11, P3 rows except export; real app
+ DB, queues stubbed as design.md "Testing") and `tests/export-modes.test.ts` (R1, R2, export P3 rows).
Register the new file in **both** lists of `tests/run.sh`. Only the existing tests named in requirements.md
S14 may be edited, and only as described there. Run one file by compiling it with the same `tsc` flags
`tests/run.sh` uses (plus `src/app.ts` and its helpers) and running the compiled `.js` with `node --test`;
full suite `timeout 580 bash tests/run.sh`, institutions suite `timeout 580 bash tests/run-institutions.sh`;
build `pnpm build`. Write each task's failing cases before its code. No test may read the text of
`package.json`, the lockfile or `src/` files: assert HTTP status, body, database rows, recorded jobs and
excel-service requests only. Do not use `git stash`, `git restore` or `git checkout`.

- [x] T1 (R3–R11) Create `tests/reports-jobs-request-validation.test.ts` with the fixture and queue recorders
      from design.md "Testing" and an empty `test()` per rule; add it to `tests/run.sh`.
- [x] T2 (R1, R3, R8, R10) Add `requiredQueryId`, `requiredQueryDate`, `idListParam`, `digitsId` to
      `src/schemas/common.schema.ts`. `pnpm build`, `tests/attendance-request-validation.test.ts` and
      `tests/academic-catalog-request-validation.test.ts` pass.
- [x] T3 (R1, R2, P3) In `tests/export-modes.test.ts`, change the invalid-row loop to assert `error` and
      `issues[0].location === 'query'` (not a deep-equal to `{ error }`), and add the new R1 rows (b `12abc`,
      `0`, `-1`, `1.5`; c; e `12abc`; f; h; i). Then add `src/schemas/export.schema.ts`, wire it in
      `src/controllers/export.controller.ts`, remove `parseExportQuery` and its helpers from
      `src/services/export.service.ts`. Every export-modes test (including R4 excel-service errors and the
      scope 404) and `tests/access-events.test.ts` pass.
- [x] T4 (R3) Write the R3 cases (a–f); add `src/schemas/reports.schema.ts`, wire it, remove the inline
      checks. R3 and `tests/alphabetical-roster-numbering.test.ts` pass.
- [x] T5 (R4) Write the R4 cases (a–d); add `src/schemas/dashboard.schema.ts`, wire it, remove the
      `+req.query` parsing. R4, `tests/dashboard-summary-split.test.ts` and
      `tests/withdrawn-enrollment-hiding.test.ts` pass.
- [x] T6 (R5, R6, P3) Write the R5 (a–k) and R6 (a–c) cases and the audit P3 row (404 `'Enrollment not
      found'`, no `issues`); add `src/schemas/audit-event.schema.ts`, wire both listings, make `platformScope`
      raise `RequestValidationError`, remove the parse helpers from `src/services/domain-event.service.ts`
      and type `buildAuditEventSql` with the parsed `AuditEventQuery`. Apply the two S14 test edits
      (`audit-events-text-filters` "not a string" test against the schemas; `domain-events` numeric
      `enrollment_id`). R5, R6, `domain-events`, `access-events`, `audit-events-text-filters` and
      `user-domain-events` pass.
- [x] T7 (R7) Write the R7 cases (a–g) with seeded `voice_absence_logs` rows; add `voiceLogsQuery` in
      `src/schemas/jobs.schema.ts`, wire it on `/voice-logs`, remove the inline `Number(...)` parsing. R7
      passes.
- [x] T8 (R8) Write the R8 cases (a–e) against the queue recorders; add `jobIdParams`/`jobConfirmParams`,
      wire them on `/:id` and `/:jobId/confirm`. R8 passes.
- [x] T9 (R9) Write the R9 cases (a–e); add `jobConfirmBody`, wire it, remove the inline `typeof confirmed`
      check. R9 passes.
- [x] T10 (R10, P1) Write the R10 cases (a–g); add `src/schemas/ai.schema.ts`, put `requireFile` and
      `validate({ body })` after each `upload.single(...)` in `src/controllers/ai.controller.ts`, remove the
      inline checks. R10 and `tests/upload-limit-errors.test.ts` (unedited) pass.
- [x] T11 (R11, P1, P3) Write the R11 cases (a–b) and the import P3 rows (`.xlsx` refusal, no active year);
      put `requireFile('file', 'Archivo requerido')` in `src/controllers/import.controller.ts`, remove the
      inline check. R11, `tests/roster-import-transaction.test.ts`, `tests/roster-import-size-limit.test.ts`
      and `tests/upload-limit-errors.test.ts` pass.
- [x] T12 (P1, P2) Run `pnpm build`, `timeout 580 bash tests/run.sh` and `timeout 580 bash
      tests/run-institutions.sh`; every suite passes with only the S14 edits. If another existing test sends a
      request the schemas reject, stop and report it (file, line, value) instead of loosening the schema or
      editing the test. Record results and the traceability map in
      `progress/request_validation_zod_reports_jobs/impl.md`.
