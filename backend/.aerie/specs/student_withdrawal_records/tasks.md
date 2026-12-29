# Tasks — Student withdrawal records

All tests live in `tests/student-withdrawals.test.ts` (run with `tests/run.sh`, or compile and run only
that file with the same `tsc` flags). Write each rule's failing test before its code.

- [x] T1 (R1) Write `../postgres/29_student_withdrawals.sql` (table, CHECK, partial unique index, two
      indexes; permission seed comes in T2). Add `tests/student-withdrawals.test.ts` with the test app,
      fixture and cleanup from design.md "Testing", register it in both lists of `tests/run.sh`, then
      add the table-driven `withdrawals table` test (cases a–f; f counts permission rows after T2).
- [x] T2 (R2) Add the permission seed to migration 29; add `src/controllers/student-withdrawal.controller.ts`
      with the five routes and guards (service functions may throw "not implemented" for now) and mount
      it in `src/routes/index.ts`; then the `withdrawal permissions` test (cases a–f, including the
      teacher reading `GET /api/withdrawal-reasons`).
- [x] T3 (R3, R4) In `src/services/domain-event.service.ts` add `StudentWithdrawn`/`StudentReinstated`,
      `'student_withdrawal'` and export `LOCAL_TIME_ZONE`. Write the `withdraw an enrollment` test
      (cases a–l, incl. the concurrent pair) and the `StudentWithdrawn event` test (cases a–c, with the
      temporary `tmp_sw_force_fail` constraint), then `withdraw` plus the shared item query in
      `src/services/student-withdrawal.service.ts`.
- [x] T4 (R5, R6) Write the `reinstate an enrollment` test (cases a–e, incl. concurrent reverts and the
      re-withdraw of case b) and the `StudentReinstated event` test (cases a–c), then `revert`.
- [x] T5 (R7) Write the `list withdrawals` test (cases a–i), then `findAll` with its query parsing.
- [x] T6 (R8) Write the `student withdrawal history` test (cases a–e), then `findStudentHistory`.
- [x] T7 (R9) Write the `statistics by reason` test (cases a–g), then `getStats`.
- [x] T8 (P1) Write the `student delete keeps its behavior` test: withdraw one of the student's
      enrollments, `DELETE /api/students/:id`, assert the student/enrollments/absences are soft-deleted as
      before, the `student_withdrawals` row is unchanged, and it is absent from R7/R8/R9 responses.
- [x] T9 Run the full `tests/run.sh` and `pnpm build`; record the traceability map (R1–R9, P1 → test
      names) in `progress/student_withdrawal_records/impl.md`.
