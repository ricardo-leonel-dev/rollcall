# Tasks — Student withdrawal

Test file for every task: `tests/student-withdrawal.test.ts` (fixtures in
`tests/helpers/test-withdrawal-fixtures.ts`). Run just this suite by compiling and running only that
file the way `tests/run.sh` does; the full suite is `bash tests/run.sh`. Build check:
`pnpm run build`. Migration 26 must be applied to the test DB before T3
(`psql $DATABASE_URL -f ../postgres/26_student_withdrawal.sql`).

- [ ] T1 (R3d–f) Write `../postgres/26_student_withdrawal.sql` exactly as in design.md "Migration"
      (columns, CHECK, partial index, `v_enrollments_detail` copied from `03_multi_tenant.sql` plus
      `e.withdrawn_at IS NULL`, permission seed). Apply it twice to the dev DB; second run must not
      error and must not add rows.
- [ ] T2 Add the four withdrawal columns to `src/entities/Student.ts`.
- [ ] T3 (P1) Create `tests/helpers/test-withdrawal-fixtures.ts` and `tests/student-withdrawal.test.ts`
      (app on the real `routes/index.ts` router + `errorMiddleware`, fixture institution, users:
      superadmin, inspector, scoped teacher, no-permission role); register the file in both lists of
      `tests/run.sh`. Add the P1 baseline snapshot of R4–R9 endpoints for the never-withdrawn student.
- [ ] T4 (R3a–c) Add the 403 table test, then create `src/controllers/student-withdrawal.controller.ts`
      (four routes, `const R = 'student_withdrawals'`) and mount it in `src/routes/index.ts` at
      `/student-withdrawals`.
- [ ] T5 (R1) Add the withdraw table test (cases a–i), then `withdraw` and its validation in
      `src/services/student-withdrawal.service.ts`.
- [ ] T6 (R2) Add the reinstate table test (cases a–d; case a re-checks one endpoint per R4–R8 shows
      the data again with identical values), then `reinstate`.
- [ ] T7 (R11) Add the list table test (cases a–c), then `findAll` with `lastEnrollment`.
- [ ] T8 (R12) Add the history table test (cases a–e), then `findHistory`.
- [ ] T9 (R4) Add the listing-hiding test (cases a–c), then the filters in `student.service.findAll`
      and `institution.service.attachStats` (enrollments are covered by the view from T1).
- [ ] T10 (R5) Add the absences/dashboard/reports test (cases a–c; dashboard compared against the same
      fixture with only the non-withdrawn student's absences), then the filters in
      `absence.service.findAll`, `dashboard.service.getSummary` (`notWithdrawnSql('m')`) and
      `reports.service.getStudentSummary`.
- [ ] T11 (R6) Add the justifications test, then the filter in `justification.service.findAll`.
- [ ] T12 (R7) Add the citations test (cases a–d), then `assertEnrollmentVisible` in
      `citation.service.findByEnrollment` (roster and conflict check come from the view).
- [ ] T13 (R8) Add the student-history test (summary and timeline), then `assertEnrollmentVisible` in
      `student-history.service.assertEnrollmentInScope`.
- [ ] T14 (R9) Add the AI roster test calling the exported `fetchEnrollments`, then export it and add
      `s.withdrawn_at IS NULL` in `src/services/ai.service.ts`.
- [ ] T15 (R10) Add the read-only table test (cases a–j, each asserting 409 and an unchanged DB row;
      case j posts a minimal .xlsx built with the `xlsx` package), then the `assertEnrollmentWritable` /
      `assertStudentWritable` calls in absence, justification, citation, enrollment and student
      services, the field whitelist in `student.service.update`, and the per-row check in
      `import.service.ts`.
- [ ] T16 (P2) Add the delete-preservation test: `DELETE /api/students/:id` on a non-withdrawn student
      still soft-deletes student, enrollments and absences, and the student is absent from
      `GET /api/student-withdrawals`.
- [ ] T17 (P1, all) Re-run the P1 baseline comparison, `bash tests/run.sh` and `pnpm run build`;
      record the traceability table in `progress/student_withdrawal/impl.md`.
