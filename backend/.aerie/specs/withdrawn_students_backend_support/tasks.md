# Tasks — Withdrawn students backend support

Run one file while iterating (compile + `node --test` on just that file, mirroring `tests/run.sh`); run the full
`tests/run.sh` before reporting ready.

- [x] T1 (—) Create `tests/withdrawn-students-support.test.ts` with fixtures (institution, active and non-active
  academic year, course, student, enrollment, withdrawal reason, citation reasons, cleanup by prefix) copied from
  the shape of `tests/student-withdrawals.test.ts`; `before()` runs migrations 29, 30 and 33. Add the file to both
  lists in `tests/run.sh`.
- [x] T2 (R5, P1) Add `migration 33 seeds the reinstate permission and is re-runnable` (cases a–e) and
  `migration 33 keeps the visibility of existing withdrawals` (rows with each of the three values). Then write
  `../postgres/33_student_withdrawals_reinstate_permission.sql`.
- [x] T3 (R6) Add `a new withdrawal defaults to whole_year` (cases a–c, including the event payload). Then change
  the fallback in `withdraw` (`src/services/student-withdrawal.service.ts`).
- [x] T4 (R4) Add `each withdrawal action has its own permission flag` (cases a–e). Then change the revert guard
  in `src/controllers/student-withdrawal.controller.ts` to `delete`.
- [x] T5 (R3) Add `reinstate is only allowed in the active academic year` (cases a–e, asserting `reverted_at`
  and the absence of a `StudentReinstated` event in b). Then add the active-year check in `revert`.
- [x] T6 (R1) Add `the history summary lists the enrollment citations` (cases a–g) against
  `/api/student-history/:id/summary`. Then add `fetchCitationSummary` and wire it into `getSummary`
  (`src/services/student-history.service.ts`).
- [x] T7 (R2) Add `the history timeline includes a citation event` (cases a–f). Then add the citation query and
  events in `getTimeline` and `'citation'` to `TimelineEvent.type`.
- [x] T8 (P2) In `tests/withdrawn-enrollment-hiding.test.ts`, extend the existing history case (~2881) to also
  assert `summary.body.citations` is `{ total, items }` and keep its other assertions unchanged.
- [x] T9 (P3) Update the existing tests listed in design.md "Existing tests that encode the old behavior":
  add `canDelete: true` to roles that revert (`tests/student-withdrawals.test.ts`,
  `tests/withdrawn-enrollment-hiding.test.ts`, `tests/domain-events.test.ts`, `tests/withdrawal-reasons.test.ts` if
  any reverts), run migration 33 in the `before()` of files that assert the default, move the three
  `until_withdrawal` default cases and the ~1197 payload to `whole_year`, and pass `statsVisibility:
  'until_withdrawal'` explicitly in hiding cases that relied on the old default. Change no other assertion.
- [x] T10 (—) Run the full `tests/run.sh`; all files green. Record in `progress/withdrawn_students_backend_support/impl.md`
  the traceability (R1–R6, P1–P3) and that frontend #51 must gate "Reincorporar" on `canDelete`.
