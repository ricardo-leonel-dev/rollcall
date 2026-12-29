# Tasks — academic_year_course_delete_superadmin_only

Write each failing test before the code that satisfies it. Run the suite with
`timeout 580 bash tests/run.sh` from `backend/` (no per-file flag).

- [x] T1 Create `tests/academic-year-course-delete.test.ts` with its fixture (institution, year and course by
  SQL, a superadmin actor with `X-Institution-Id`, an admin whose role grants `academic_years`/`courses`
  `can_delete` and `users` `can_update`) and add it to **both** lists in `tests/run.sh`.
- [x] T2 (R1) Add `only a superadmin deletes academic years and courses` (cases a–e), then
  `src/controllers/academic-year.controller.ts` and `src/controllers/course.controller.ts` replace
  `requirePermission(R,'delete')` with `requireSuperadmin(...)` (design change 7).
- [x] T3 (R2, R3) Add `an academic year or a course with related data is not deleted` (table-driven: R2 a–j,
  R3 a–f; each row asserts 409, the exact message, and that the owner, its enrollments and all its quarters,
  touched or untouched, are unchanged and no domain event was written), then
  `src/services/owner-related-data.ts` with the touched-quarter predicate (design change 1)
  and the new `remove` in `src/services/academic-year.service.ts` and `src/services/course.service.ts`
  (design changes 2, 3; drop `actorUserId` there and in the controllers).
- [x] T4 (R4) Add `an academic year or a course without related data is deleted with only its untouched
  quarters` (cases a–l; assert 204, the owner's `deleted_at`/`is_active`, the untouched quarters now
  soft-deleted, every other row unchanged; case l with the test trigger), then `lockYearQuarters` and
  `softDeleteUntouchedQuarters` in `src/services/quarter.service.ts`, wired into
  `src/services/academic-year.service.ts::remove` in the design's order, and delete
  `cascadeSoftDeleteQuarters` (design changes 1b, 2, 4).
- [x] T5 (R5) In `tests/delete-only-empty-enrollments.test.ts`, rewrite the course/year rows that assumed the
  cascade (list in design.md "Tests"): creation-first race → 409 and live enrollment; import-first race → 409;
  the deadlock test → student delete vs course delete with the outcomes in design.md "Concurrency"; the
  "with records" rows → the new 409 message. Run them against the code from T3.
- [x] T6 (R6) Add `writers of related data reject a deleted or being-deleted owner` (cases a–h; races driven
  with the `waitForLockWaits` pattern from `tests/delete-only-empty-enrollments.test.ts`), then the locks in
  `src/services/quarter.service.ts::create`, `src/services/course-academic-year.service.ts::create` and
  `src/services/user.service.ts::setCourses` (design changes 4, 5, 6).
- [x] T7 (R7) Add `a quarter edited during an academic year delete is never lost or left live` (cases a–c in
  `tests/academic-year-course-delete.test.ts`, with `waitForLockWaits` and `inOrder` as design.md "Tests"
  says). They pass on the code from T4; if one fails, fix the lock order in `academic-year.service.ts::remove`.
- [x] T8 (P1) Confirm the student rows of `tests/delete-only-empty-enrollments.test.ts` (empty enrollments
  deleted with one event each; 409 with records) still pass unchanged.
- [x] T9 (P2) Add `the other academic year, course and quarter routes keep their role permissions`: an admin
  with the grant gets 2xx on `POST`/`PUT` year and course and `DELETE /api/quarters/:id`; a role without the
  grant gets 403.
- [x] T10 (P3) Add `a superadmin deleting an unknown or deleted academic year or course gets 404`.
- [x] T11 Run the full suite; confirm `tests/withdrawn-enrollment-hiding.test.ts` ("... with a withdrawn
  enrollment cannot be deleted") passes without changes, and that `grep -rn "cascadeSoftDeleteQuarters\|
  removeEmptyEnrollmentsOf" src/services/academic-year.service.ts src/services/course.service.ts` is empty.
