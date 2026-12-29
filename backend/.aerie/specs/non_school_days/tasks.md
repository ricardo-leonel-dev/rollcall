# Tasks — Non-school days per institution

Test file for every task: `tests/non-school-days.test.ts` (run it alone by temporarily trimming the
lists in `tests/run.sh`, or the full suite with `timeout 900 bash tests/run.sh`). Write each failing
test before the code that makes it pass.

Surfaces (`set-surfaces`): `src/entities/NonSchoolDay.ts`, `src/data-source.ts`,
`src/schemas/non-school-day.schema.ts`, `src/schemas/user.schema.ts`, `src/services/business-days.ts`,
`src/services/absence.service.ts`, `src/services/non-school-day.service.ts`,
`src/controllers/non-school-day.controller.ts`, `src/routes/index.ts`,
`src/services/quarter.service.ts`, `src/services/academic-year.service.ts`,
`src/controllers/quarter.controller.ts`, `src/controllers/academic-year.controller.ts`,
`tests/non-school-days.test.ts`, `tests/run.sh`. The migration `../postgres/41_non_school_days.sql`
is created too but stays out of the surfaces and `--changes` (log-out rejects `../postgres`); name it
in `--closure`.

- [x] T1 (R1, R2, R13) Create `tests/non-school-days.test.ts` with the app/migration/cleanup scaffolding
  (design.md "Tests"), including the academic years and quarters of the R13 fixture, and add it to both lists in `tests/run.sh`. Add the migration tests: columns
  (R1 a), unique and partial-index cases (R1 b–d), second run (R1 e), permission rows (R2 a–e), and
  the pre-existing row kept (R2 f, on a test role). Then write `../postgres/41_non_school_days.sql`.
- [x] T2 (P1) Add the absence range test (Fri–Mon creates 2 absences; Sat–Sun answers 400 `El
  rango no contiene días hábiles`) and check it passes on the current code. Then move
  `businessDaysInRange` to `src/services/business-days.ts` and import it in `absence.service.ts`;
  the test still passes.
- [x] T3 (R3, R4, R11) Add the GET tests: list contents, order, bounds, deleted rows, creator fields
  (R3 a–e); query validation table (R4 a–g); institution scope on GET (R11 a–c, d for GET, e).
  Then add `src/entities/NonSchoolDay.ts` + its `data-source.ts` entry, `nonSchoolDayListQuery` in
  `src/schemas/non-school-day.schema.ts`, `findAll` in `src/services/non-school-day.service.ts`, the
  router with `requireInstitution` + GET in `src/controllers/non-school-day.controller.ts`, and the
  mount in `src/routes/index.ts`.
- [x] T4 (R5, R6, R8) Add the POST tests: single day and range (R5 a–e), weekends (R6 a–d), body
  validation table (R8 a–f). Then add `nonSchoolDayCreate`, `create()` with the single
  `INSERT ... ON CONFLICT ... DO NOTHING RETURNING` statement, and the POST route.
- [x] T5 (R7) Add the already-registered tests (R7 a–f, including the concurrent pair with
  `Promise.all`). Then the `skippedDates` computation and the 409 when nothing was created.
- [x] T6 (R13) Add the school-period tests (R13 a–m): inside the active year, inside a non-active
  year, a whole period over 31 days, a break between quarters, both bounds, one day outside, outside
  every year, crossing a year boundary, a year without quarters, a deleted year, another
  institution's year, the same day under B, and a weekend-only range outside. Assert status, body
  and the rows in `non_school_days`. Then wrap `create()` in a transaction, add the `FOR SHARE OF q`
  quarter lock and `assertInsideSchoolPeriod`, and call them first.
- [x] T7 (R9) Add the DELETE tests (R9 a–e). Then `remove()` with the conditioned soft-delete
  `UPDATE ... RETURNING id` and the DELETE route.
- [x] T8 (R10, R11) Add the permission tests (R10 a–g) and the remaining scope cases (R11 b for POST,
  d for POST and DELETE). They should pass with the routes as written; fix the routes if not.
- [x] T9 (P2) Mount `quarterRouter` and `academicYearRouter` in the test app and add the institution C
  fixture helper (design.md "Tests"). Add the year-delete test: a year with a dated quarter answers
  409 `El año lectivo tiene datos relacionados (trimestres): no se puede borrar` and nothing changes;
  a year with only untouched quarters answers 204 and has no live quarter left. Check it passes on
  the current code (no code change).
- [x] T10 (R14) Add the cleanup tests (R14 a–i): middle quarter deleted keeps every day, last quarter
  deleted removes the days after the new end, all quarters deleted removes the year's days and keeps
  the other year's, an already deleted row untouched, another institution's row untouched, year
  delete removes a day already outside every period, quarter date change keeps the days, refused
  deletes change nothing, a removed day is not listed and cannot be posted again. Assert status and
  whole rows (`deleted_at`, `deleted_by`, `is_active`, `reason`, `updated_at`). Then add
  `softDeleteDaysOutsideSchoolPeriods` to `non-school-day.service.ts`, call it from
  `quarter.service.remove` (now in a transaction) and last in `academic-year.service.remove`, add the
  `userId` parameter to both, and pass `req.user!.id` from both controllers' DELETE routes.
- [x] T11 (R12) Add the module-key test (R12 a–b) through `PUT /api/users/:id/modules` as superadmin.
  Then add `'admin:non-school-days'` to `MODULE_KEYS` in `src/schemas/user.schema.ts`.
- [x] T12 (R1–R14, P1, P2) Run the full suite with `timeout 900 bash tests/run.sh` (it includes `tests/academic-year-course-delete.test.ts`, which must still pass after the `remove` signature change) and `pnpm build`;
  record the traceability map (one line per R/P id → test name) in `progress/non_school_days/impl.md`.
