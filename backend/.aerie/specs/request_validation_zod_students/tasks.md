# Tasks — Request validation with zod (students)

Test file: `tests/students-request-validation.test.ts` (**new**, R1–R12 and P1 rows; real routers + DB as
design.md "Testing"). Register it in **both** lists of `tests/run.sh`. Existing tests may be edited **only**
as requirements.md S11 lists (four malformed-id rows); each edit is reported with file, test name, before
and after in `impl.md`. Run one file by compiling it with the same `tsc` flags `tests/run.sh` uses (plus
`src/app.ts` and its helpers) and running the compiled `.js` with `node --test`; full suite
`timeout 900 bash tests/run.sh`, institutions suite `timeout 900 bash tests/run-institutions.sh`; build
`pnpm build`. Write each task's failing cases before its code. No test may read the text of
`package.json`, the lockfile or `src/` files: assert HTTP status, body, database rows and events only.
**Do not use `git stash`, `git restore` or `git checkout`.** No migration, no change to the `students`,
`guardians` or `enrollments` columns. If `git diff --stat -- src/` passes 480 changed lines, stop and report
(design.md "Production diff estimate").

- [x] T1 (R1–R12, P1) Create `tests/students-request-validation.test.ts` with the fixture, migrations and
      cleanup of design.md "Testing" and an empty `test()` per rule; add it to `tests/run.sh`.
- [x] T2 (R2, R3, R8) Write the R2 student rows (a–e), R3 (a–j) and R8 a–b; add
      `src/schemas/guardian.schema.ts` `ID_NUMBER_FIELD` and `src/schemas/student.schema.ts`; wire the four
      student routes (`idParams` on `PUT`/`DELETE`), drop `academicYearId()`; type `student.service`
      `create`/`update`. `tests/withdrawn-enrollment-hiding.test.ts` student-list rows and
      `tests/students-name-collation.test.ts` pass unedited.
- [x] T3 (R2, R4, R8) Write the R2 guardian `search` row, R4 (a–i) and R8 c–d; complete
      `src/schemas/guardian.schema.ts`; wire the four guardian routes; type `guardian.service`
      (`whatsappLink` out of the input types).
- [x] T4 (R5, R6, R7, R8) Write R5 (a–e), R6 (a–g), R7 (a–f) and R8 e; add
      `src/schemas/enrollment.schema.ts`; wire the four enrollment routes (parsed query, no `split`); type
      `enrollment.service` `create`/`update`. `tests/enrollment-lifecycle-events.test.ts`,
      `tests/enrollment-updated-event.test.ts`, `tests/delete-only-empty-enrollments.test.ts`,
      `tests/drop-enrollment-is-enrolled.test.ts`, `tests/drop-roster-number.test.ts`,
      `tests/alphabetical-roster-numbering.test.ts` pass unedited.
- [x] T5 (R9, R10, R11) Write R9 (a–h), R10 (a–d), R11 (a–d); add `src/schemas/student-withdrawal.schema.ts`;
      wire `GET /`, `/stats`, `POST /`, `PATCH /:id`; move the shape checks out of
      `student-withdrawal.service` `withdraw`/`updateStatsVisibility`/`findAll`/`getStats` and delete the
      parsing helpers (design.md "Services").
- [x] T6 (R1) Write R1 (a–f) on every route; wire `idParams` on `POST /:id/revert` and `PATCH /:id`,
      `studentIdParams` on the history route; drop the `isPositiveInt` guards of `revert`,
      `updateStatsVisibility`, `findStudentHistory`. Apply the S11 edits to
      `tests/student-withdrawals.test.ts` (three loops) and `tests/withdrawn-enrollment-hiding.test.ts`
      (`notANumber` → 400) and nothing else; both suites pass.
- [x] T7 (R12) Write R12 (a–c) on both routes; add `src/schemas/student-history.schema.ts`; wire both
      history routes (handler maps `date_from`/`date_to` to `{ dateFrom, dateTo }`).
      `tests/student-history-timeline.test.ts`, `tests/withdrawn-students-support.test.ts`,
      `tests/history-roster-number-period-cohort.test.ts` pass unedited.
- [x] T8 (P1) Write the P1 rows (status, today's `error`, no `issues`) for each listed answer reachable
      through these routes.
- [x] T9 (P2) `pnpm build`, `timeout 900 bash tests/run.sh` and `timeout 900 bash tests/run-institutions.sh`
      pass; record `git diff --stat -- src/` against the estimate in `impl.md`, with the traceability map.
