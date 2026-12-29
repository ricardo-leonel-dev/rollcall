# Tasks — Drop `enrollments.is_enrolled`

Test file for every new test: `tests/drop-enrollment-is-enrolled.test.ts` (run with `tests/run.sh`).
Write each test before the code that makes it pass.

- [x] T1 Create `tests/drop-enrollment-is-enrolled.test.ts` with setup (re-add legacy column + legacy view,
      apply migrations 26/28/29/30, fixtures with `is_enrolled` FALSE, TRUE and NULL) and teardown; register
      it in both lists of `tests/run.sh`.
- [x] T2 (R1) Add tests for R1 cases a–e, then write `../postgres/31_drop_enrollment_is_enrolled.sql`:
      `v_enrollments_detail` recreation (03_multi_tenant.sql definition minus `m.is_enrolled`, checked against
      `pg_get_viewdef` first, `DROP VIEW` without `CASCADE`) and
      `ALTER TABLE enrollments DROP COLUMN IF EXISTS is_enrolled`, all inside `BEGIN`/`COMMIT`; no row changes.
- [x] T3 (R2) Add tests for R2 cases a–d, then remove `isEnrolled` from `src/entities/Enrollment.ts`,
      from `findAll`'s select in `src/services/enrollment.service.ts`, and whitelist the body fields in
      `create`/`update`.
- [x] T4 (R3) Add tests for R3 cases a–d (in-memory workbook posted to `/api/import/roster`), then remove
      `colEnroll`, `enrolled` and both `isEnrolled` uses from `src/services/import.service.ts`.
- [x] T5 (P1) Add a test: an import row marked `SI` creates the student/guardian/enrollment, and a second
      import updates roster number/phone/email/guardian with the same `stats` counters as before.
- [x] T6 (R1, R2) Remove `is_enrolled`/`isEnrolled` from fixtures in `tests/justification-update.test.ts`,
      `tests/domain-events.test.ts`, `tests/student-withdrawals.test.ts`,
      `tests/withdrawn-enrollment-hiding.test.ts`; run the whole `tests/run.sh` twice in a row (the second
      run proves the suite passes on a test DB where the column is already dropped).
- [x] T7 `pnpm run build`; `grep -rn -i "is_enrolled\|isEnrolled" src tests` returns only the legacy-setup
      lines of `tests/drop-enrollment-is-enrolled.test.ts`. In `--closure`: name
      `../postgres/31_drop_enrollment_is_enrolled.sql` (outside the surface gate), the deploy order
      (code first, then migration), and the frontend follow-up (#47 `drop_enrollment_is_enrolled_model`).
