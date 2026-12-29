# Tasks — Request validation with zod (academic catalog)

Test file: `tests/academic-catalog-request-validation.test.ts` (R1–R11, P3; real app + DB). Register it in
**both** lists of `tests/run.sh`. No existing test file is edited (S18). Run one file by compiling it with
the same `tsc` flags `tests/run.sh` uses (plus `src/app.ts` and its helpers) and running the compiled `.js`
with `node --test`; full suite `timeout 580 bash tests/run.sh`, institutions suite `timeout 580 bash
tests/run-institutions.sh`; build `pnpm build`. Write each task's failing cases before its code. No test
may read the text of `package.json`, the lockfile or `src/` files: assert HTTP status, body, database rows
and files on disk only. Do not use `git stash`, `git restore` or `git checkout`.

- [x] T1 (R1–R11) Create `tests/academic-catalog-request-validation.test.ts` with the fixture from
      design.md "Testing" and an empty `test()` per rule; add it to `tests/run.sh`.
- [x] T2 (R2, R3, R5, R9) Add to `src/schemas/common.schema.ts` `START_DATE_INVALID`, `END_DATE_INVALID`,
      `IS_ACTIVE_INVALID`, `optionalBoolean`, `requiredName`, `nullableCalendarDate`; make
      `src/schemas/absence.schema.ts` import the two date constants (same text). `pnpm build` and
      `tests/attendance-request-validation.test.ts` pass.
- [x] T3 (R1) Write the R1 cases (a–d), including R1b (no file in `uploads/logos`); add
      `validate({ params: idParams })` to every `:id` route of the five controllers (before multer on the
      logo route) and replace every `+req.params.id`. The `PUT` routes get only `params` here; their body
      schemas come in T4–T10. R1 passes.
- [x] T4 (R2) Write the R2 cases (a–g); add `src/schemas/academic-year.schema.ts`, wire it on
      `POST /api/academic-years` and `PUT /:id`, type the service. R2 passes.
- [x] T5 (R3) Write the R3 cases (a–i); add `src/schemas/course.schema.ts` (with `SHIFTS` moved from the
      service), wire it on `POST /api/courses` and `PUT /:id`, drop the two `'Jornada inválida'` throws
      from `course.service.ts` (keep the upper-casing). R3 and `tests/course-section.test.ts` pass.
- [x] T6 (R4) Write the R4 cases (a–d); add `courseAcademicYearListQuery` in
      `src/schemas/course-academic-year.schema.ts`, wire it on `GET /api/course-academic-year`, remove the
      inline `+req.query` parsing. R4 passes.
- [x] T7 (R5) Write the R5 cases (a–g); add `courseAcademicYearCreate`/`courseAcademicYearUpdate`, wire
      them on `POST` and `PUT /:id`, type the service. R5 passes.
- [x] T8 (R6) Write the R6 cases (a–d); add `src/schemas/quarter.schema.ts` with `quarterListQuery`, wire
      it on `GET /api/quarters`, remove the inline `parseInt` block. R6 passes.
- [x] T9 (R7, P3) Write the R7 cases (a–k) and the P3 overlap and outside-the-year rows; add
      `quarterCreate`, wire it on `POST /api/quarters`, remove the inline period-date check from the
      controller and `assertValidName`/`assertValidSequenceNumber` from the service (keep
      `assertValidDates`). R7 and those P3 rows pass.
- [x] T10 (R8, P3) Write the R8 cases (a–h) and the P3 merged-range row (`{ startDate }` on a seeded
      quarter whose `endDate` is `null` → 400 without `issues`); add `quarterUpdate`, wire it on
      `PUT /api/quarters/:id`, remove the inline `null` check from the controller. R8 and that P3 row pass.
- [x] T11 (R9, P3) Write the R9 cases (a–h) and the P3 duplicate-name row (409 `'Registro duplicado'`,
      no `issues`); add `src/schemas/institution.schema.ts`, wire it on `POST /api/institutions` and
      `PUT /:id`, remove `assertValidColors`/`HEX_COLOR` from the service. R9 and
      `tests/withdrawal-reasons.test.ts` pass unedited.
- [x] T12 (R10, R11) Write the R10 cases (a–c) and the R11 cases (a–d); add `requireFile` to
      `src/middleware/upload.middleware.ts`, put it after `uploadLogo.single('logo')`, remove the inline
      `if (!req.file)`, and give the logo `fileFilter` error `{ status: 400 }` (text unchanged). R11 should
      already pass from the stripped bodies of T4, T5, T7 and T11; if a row fails, fix the schema, not the
      test. R10, R11 and `tests/upload-limit-errors.test.ts` (unedited) pass.
- [x] T13 (P1, P2) Run `pnpm build`, `timeout 580 bash tests/run.sh` and `timeout 580 bash
      tests/run-institutions.sh`; every suite passes with no existing test file edited. If an existing test
      sends a request the schemas reject, stop and report it (file, line, value) instead of loosening the
      schema or editing the test. Record results and the traceability map in
      `progress/request_validation_zod_academic_catalog/impl.md`.
