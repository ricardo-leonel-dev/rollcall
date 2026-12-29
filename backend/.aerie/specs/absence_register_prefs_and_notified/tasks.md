# Tasks — Register mode preference and "Avisado" state

Order: migration and entities first, then preferences (mode, then course), then "Avisado", then the
catalog placeholder. For each rule, write the failing test before the code. Test files:
`tests/user-preferences.test.ts`, `tests/absence-notified.test.ts`,
`tests/absence-motivo-placeholder.test.ts`, all added to the `tsc` list and the `node --test` list of
`tests/run.sh`. Run a single file while working (`timeout 900 tests/run.sh` runs the full suite; run
it once at the end). The migration `../postgres/42_absence_register_prefs_and_notified.sql` goes in
`--closure`, not `--changes` (design.md "Surfaces and the migration path"). Tests assert HTTP and DB
behavior only; none reads the text of `src/`, `package.json` or the lockfile.

- [x] T1 (R1) Write `../postgres/42_absence_register_prefs_and_notified.sql` (design.md "Migration",
  including the `user_preferences.absence_register_course_id` column and the catalog update).
  Create `tests/absence-notified.test.ts` with the app/migration/cleanup scaffolding (design.md
  "Tests") and add it to both lists in `tests/run.sh`; add the R1 a, b, e, f checks there.
- [x] T2 (R1) Create `tests/user-preferences.test.ts` with its scaffolding (migration applied in
  `before()`; two test institutions with a course each), add it to both lists in `tests/run.sh`, and
  add the R1 c, d, g checks.
- [x] T3 (R1) Add `notifiedAt`/`notifiedByUserId` to `src/entities/Absence.ts`; create
  `src/entities/UserPreference.ts` (with `absenceRegisterCourseId`) and register it in
  `src/data-source.ts`. Run both test files: R1 passes and the existing `tests/absence-update.test.ts`
  still passes.
- [x] T4 (R2) In `tests/user-preferences.test.ts` add the table-driven test for R2 a–d (body has both
  keys); then `src/services/user-preference.service.ts` `getPreferences` and `GET /me/preferences`
  (`authMiddleware`, `institutionMiddleware`) in `src/controllers/auth.controller.ts`.
- [x] T5 (R3) Add the table-driven test for R3 a–i; then `src/schemas/user-preference.schema.ts`
  (both keys optional, at least one), `updatePreferences` (upsert of the keys sent only) and
  `PUT /me/preferences`.
- [x] T6 (R10) Add the table-driven test for R10 a–l (each refusal also checks the stored row is
  unchanged); then `isUsableCourse`, the course checks in `updatePreferences` (400 without
  institution, 404 `Curso no encontrado`) and the "valid or null" read in `getPreferences`.
- [x] T7 (R5) In `tests/absence-notified.test.ts` add the table-driven test for R5 a–d (each case
  also checks the row is unchanged); then `absenceNotifiedBody` in `src/schemas/absence.schema.ts` and
  the `PUT /:id/notified` route in `src/controllers/absence.controller.ts` (calling a `setNotified`
  stub is fine until T8).
- [x] T8 (R4) Add the table-driven test for R4 a–f (response body incl. `notifiedByName`, and DB
  row); then `setNotified` in `src/services/absence.service.ts` (design.md "Avisado" steps 1–6,
  without the event yet).
- [x] T9 (R6) Add the table-driven test for R6 a–f (each refusal also checks the row is unchanged);
  make it pass (scope callback, `lockRecordOfEnrollment`, 404 on `null`).
- [x] T10 (R7) Add the test for R7 a–e (`domain_events` rows; audit listing by `enrollment_id`;
  failing trigger rolls the change back); then `'AbsenceNotifiedChanged'` in
  `src/services/domain-event.service.ts`, `notifiedSnapshot` and the `recordEvents` call in
  `setNotified`.
- [x] T11 (R8) Add the test for R8 a–d against `GET /api/absences` (soft- and hard-deleted notifier);
  then the three fields and the `LEFT JOIN users nu` in `findAll`.
- [x] T12 (R9) Add the test for R9 a (mark, delete, record again); then clear the two columns in the
  restore path of `createRange`.
- [x] T13 (P1) Add the test for P1 against the unchanged `PUT /api/absences/:id` (row stays marked;
  `AbsenceUpdated` `after` keys are exactly `id, enrollmentId, date, type, notes`).
- [x] T14 (R11) Create `tests/absence-motivo-placeholder.test.ts` (design.md "Tests", R11), add it to
  both lists in `tests/run.sh`, and add the R11 a–e checks; they pass with the T1 migration (no code
  change expected — if one is needed, stop and report).
- [x] T15 (R1–R11, P1) Run `timeout 900 tests/run.sh` once; record the traceability map in
  `progress/absence_register_prefs_and_notified/impl.md`.
