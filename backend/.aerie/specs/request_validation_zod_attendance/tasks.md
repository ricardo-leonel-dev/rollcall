# Tasks — Request validation with zod (attendance)

Test file: `tests/attendance-request-validation.test.ts` (R1–R12, P3; real app + DB). Register it in
**both** lists of `tests/run.sh`. Existing files touched: `tests/absence-update.test.ts` (only the two
English messages, S5) and `tests/withdrawal-reasons.test.ts` (only the three values of S15). Run one file by compiling it with the same `tsc` flags `tests/run.sh` uses (plus
`src/app.ts` and its helpers) and running the compiled `.js` with `node --test`; full suite
`timeout 580 bash tests/run.sh`; build `pnpm build`. Write each task's failing cases before its code.
No test may read the text of `package.json`, the lockfile or `src/` files: assert HTTP status, body and
database rows only. Do not use `git stash`, `git restore` or `git checkout`.

- [x] T1 (R1–R12) Create `tests/attendance-request-validation.test.ts` with the fixture from design.md
      "Testing" and an empty `test()` per rule; add it to `tests/run.sh`.
- [x] T2 (R1–R12) Add the shared builders to `src/schemas/common.schema.ts` (`idParam`, `idParams`,
      `attachmentParams`, `firstValue`, `optionalQueryId`, `optionalQueryDate`, exported `emptyAsMissing`, `isCalendarDate` moved
      verbatim from `absence.service.ts`, `calendarDate`, `positiveId`, `idList`, `optionalText`, the
      message constants). `pnpm build` passes.
- [x] T3 (R1) Write the R1 cases (a–e) for the 13 attendance routes with an id, including R1d on both upload routes
      (no file left on disk); then add `validate({ params })` to every `:id` route of the three
      controllers, before multer on the upload routes, and replace `+req.params.id`/`+req.params.attachmentId`
      with the parsed values. R1 passes.
- [x] T4 (R2) Write the R2 cases (a–g); add `src/schemas/absence.schema.ts` with `absenceListQuery` and
      use it on `GET /api/absences`, mapping the parsed query into `AbsenceFilters`. R2 passes.
- [x] T5 (R3, P3) Write the R3 cases (a–h) and the P3 weekend-range case; add `absenceCreate`, wire it on
      `POST /api/absences`, make `createRange` take `AbsenceCreate` and drop its type/order checks (keep
      `'El rango no contiene días hábiles'`). R3 and that P3 row pass.
- [x] T6 (R4) Write the R4 cases (a–e); add `absenceUpdate`, wire it on `PUT /api/absences/:id`, make
      `update` take `AbsenceUpdate` and drop its type/date checks and `isCalendarDate`/`DATE_RE`. Update
      the two English messages in `tests/absence-update.test.ts` (`'Invalid type. Only F or AT'` →
      `'El tipo debe ser F (falta) o AT (atraso)'`; `'Invalid date. Use YYYY-MM-DD'` → `'La fecha debe ser
      una fecha válida (YYYY-MM-DD)'`) and nothing else in that file. R4 and `absence-update.test.ts` pass.
- [x] T7 (R5) Write the R5 cases (a–e); add `src/schemas/justification.schema.ts` with
      `justificationListQuery`, wire it on `GET /api/justifications`, drop the format/order checks from
      `findAll`. R5 passes.
- [x] T8 (R6, P3) Write the R6 cases (a–g) and the P3 absence-of-another-enrollment case; add
      `justificationCreate`, wire it, drop the empty-`absenceIds` check from `create`. R6 passes.
- [x] T9 (R7) Write the R7 cases (a–e) plus a row proving `reason: ''` leaves the reason unchanged (S11);
      add `justificationUpdate`, wire it. R7 passes.
- [x] T10 (R8) Write the R8 cases (a–e); add `src/schemas/citation.schema.ts` with `citationListQuery`,
      wire it on `GET /api/citations`, remove the two inline `res.status(400)` answers from the handler
      and the status check from `findByEnrollment`. R8 passes.
- [x] T11 (R9, P3) Write the R9 cases (a–k) and the P3 enrollment-without-guardian case; add
      `citationCreate`, wire it, drop the time/date checks from `create` and the array/empty branch of
      `assertReasonIds` (parameter becomes `number[]`). R9 passes.
- [x] T12 (R10) Write the R10 cases (a–h); add `citationUpdate`, wire it, drop the time check from
      `update`. R10 passes.
- [x] T13 (R11) Write the R11 cases (a–c) for both upload routes; add `requireFiles` to
      `src/middleware/upload.middleware.ts`, put it after multer on both routes and remove the inline
      `if (!files.length)` from both handlers. R11 passes.
- [x] T14 (R1) Write the R1 cases f–g for `PUT`/`DELETE /:id` of `/api/citation-reasons` and
      `/api/withdrawal-reasons` (rows unchanged after a 400); then add `validate({ params: idParams })`
      to those four routes in `src/controllers/citation-reason.controller.ts` and
      `src/controllers/withdrawal-reason.controller.ts` (keeping the feature 77 body schema on `PUT`) and
      replace `+req.params.id`. In `tests/withdrawal-reasons.test.ts` remove only `'no-es-un-id'` from the
      two 404 loops (S15). R1f–g and `withdrawal-reasons.test.ts` pass.
- [x] T15 (R12) Write the R12 cases (a–f); add `withdrawalReasonListQuery` to
      `src/schemas/withdrawal-reason.schema.ts`, wire it on `GET /api/withdrawal-reasons`, make
      `findAll` take a boolean and remove `includesInactive`. In `tests/withdrawal-reasons.test.ts`
      remove only `'no'` from the "any other value" loop (S15). R12 and `withdrawal-reasons.test.ts` pass.
- [x] T16 (P1, P2) Run `tests/upload-limit-errors.test.ts` unedited, then `pnpm build` and
      `timeout 580 bash tests/run.sh`; every suite passes with only the T6, T14 and T15 test edits (the other reason suites unedited). If an existing test
      sends a request the schemas reject, stop and report it instead of loosening the schema or editing
      the test. Record results and the traceability map in
      `progress/request_validation_zod_attendance/impl.md`.
