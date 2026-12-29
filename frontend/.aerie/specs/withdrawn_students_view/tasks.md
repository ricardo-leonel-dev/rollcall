# Tasks — withdrawn_students_view

Test file for every behavioral and static check: `tests/withdrawn_students_view.test.mjs`
(`node --test tests/withdrawn_students_view.test.mjs`). It imports `src/app/shared/utils/withdrawal.util.ts` and
`src/app/shared/utils/permission.util.ts` directly (type stripping, as `tests/student_withdraw_action.test.mjs` does)
and reads component sources as text for the static assertions. Write each test block before the code it covers.

- [x] T1 (P1, P2, P3) Add the preservation blocks against the unchanged code: `student-history.component.ts`
  `openHistory` passes the full `Enrollment` plus `appliedDateFrom`/`appliedDateTo` and the dialog's
  `goToAbsence`/`goToJustification` navigate to `/absences` / `/justifications` with the same query params; the
  "Administración de estudiantes" and "Historial" entries of `SECTIONS` keep route, icon, label, module key and
  order; the four existing `TYPE_META` lines of `src/app/shared/components/timeline/timeline.component.ts`
  (`enrollment`, `absence`, `tardy`, `justification`: icon, classes, rotate) match literally (P3). Confirm they pass
  before any change.
- [x] T2 (R2, R3a–e, R4c/e/f/h, R5c/e, R8d–f, R9d–f) Add the table-driven tests for `WITHDRAWAL_STATUS_OPTIONS`,
  `buildWithdrawalListQuery`, `statsVisibilityLabel`, `formatRevertedDate`, `withdrawnByName`,
  `withdrawalRowActions` (combined with `resolveResourcePermissions` for R2 a–g: each flag alone, both, neither,
  failure, superadmin, reverted), `filterWithdrawals`,
  `withdrawalListErrorMessage`, `withdrawalMutationErrorOutcome` and `WITHDRAWAL_RECORD_ERROR`, then add them to
  `src/app/shared/utils/withdrawal.util.ts`. Re-run `node --test tests/student_withdraw_action.test.mjs` (shared util).
- [x] T3 (R1) Add assertions for the `students/withdrawn` route (lazy `WithdrawnStudentsComponent`, `moduleGuard`,
  module `students`), the third subnav entry, and the chapter header + separate h1. Then edit
  `src/app/app.routes.ts`, `src/app/core/nav-items.ts`, and create the shell of
  `src/app/features/students/withdrawn-students.component.ts`.
- [x] T4 (R2, R3f, R3g, R4, R5) Add static assertions for the page: flags loaded like feature 50 (superadmin
  short-circuit, isolated `.catch`), "Cambiar visibilidad" under `canChangeVisibility` and "Reincorporar" under `canReinstate` from
  `withdrawalRowActions(...)` in both menus, the `effect` on
  `selectedId` calling `load()`, the `loadSeq` guard, the request built with `buildWithdrawalListQuery`, reasons
  `.catch(() => null)` hiding the filter, the R4 cells, and the R5 state copy, "Reintentar" and counter. Then build
  the list, filters, states and menus following design.md "Visual direction".
- [x] T5 (R6) Add assertions for `StudentHistoryEnrollmentRef`, the `readOnly` guard in `goToAbsence` /
  `goToJustification` (returns before `router.navigate`), the static summary-item styling, and the page's
  `openHistory` dialog data (`readOnly: true`, null range, mapped fields). Then edit
  `src/app/features/students/student-history-dialog.component.ts` and implement `openHistory`.
- [x] T6 (R7) Add assertions for the record dialog URL, in-flight spinner, `WITHDRAWAL_RECORD_ERROR`, empty copy,
  per-entry fields and stamps, and `openRecord` not reloading on close. Then create
  `src/app/features/students/student-withdrawals-dialog.component.ts` and `openRecord`.
- [x] T7 (R8) Add assertions for the confirm data (title, message, label, icon, severity), no request on cancel, the
  revert URL, success toast + reload, the error branch through `withdrawalMutationErrorOutcome` with reload only when
  `closeAndReload`, and the `busyId` guard. Then implement `reinstate`.
- [x] T8 (R9) Add assertions for the visibility dialog: options from `STATS_VISIBILITY_OPTIONS` preselected to the
  item's value, `canSave` disabled when unchanged or saving, `disableClose` while saving, PATCH URL and body, toast,
  `close('updated' | 'stale')`, stay open on 400/403/other; and `changeVisibility` reloading on `'updated' | 'stale'`.
  Then create `src/app/features/students/withdrawal-visibility-dialog.component.ts` and `changeVisibility`.
- [x] T9 (R10, P3) In `tests/withdrawn_students_view.test.mjs`, add source assertions (read as text) that
  `timeline.component.ts` `TYPE_META` has the `citation` line `{ icon: 'campaign', classes: 'bg-sky-50 text-sky-700
  border-sky-200', rotate: '1.5deg' }`, that `src/app/core/models/index.ts` has `'citation'` in `TimelineEvent`'s
  `type` union, exports `StudentCitationSummaryItem` with the six fields of R10c, types
  `StudentHistorySummary.citations` as `{ total: number; items: StudentCitationSummaryItem[] }`, and contains no
  `not_implemented`; re-check the P3 block from T1 still passes. See them fail, then edit both files (design.md "Signatures").
  `pnpm run build` must pass (the `Record` type proves the union is covered).
- [x] T10 (R11) In `tests/student_withdraw_action.test.mjs`, change the assertion of the test "the visibility of the
  records is a radio group with the three options" (~line 490) to expect
  `signal<StatsVisibility>('whole_year')`; leave every other assertion and fixture (`validForm`, payload tests) as
  is. See it fail, then change `src/app/features/students/student-withdraw-dialog.component.ts:165` to
  `'whole_year'`. Run `node --test tests/student_withdraw_action.test.mjs`.
- [x] T11 (R1–R11, P1–P3) `pnpm run build`, `node --test tests/withdrawn_students_view.test.mjs`, and re-run
  `node --test tests/student_withdraw_action.test.mjs` (now including the R11 change) and
  `node --test tests/withdrawal_reasons_admin_tab.test.mjs`.
- [x] T12 (R2, R3, R5c, R6b, R8, R9, R10, R11, P1) Level 3 functional smoke against a **mocked API**
  (`progress/withdrawn_students_view/smoke.mjs`, Playwright `context.route`), per design.md "Verification": captured
  list URLs per filter and year change, reinstate POST + toast + reload + row gone, both revert 409 texts mapped,
  PATCH body and "Guardar" disabled when unchanged, `canUpdate` only → only "Cambiar visibilidad", `canDelete` only →
  only "Reincorporar", neither → none, no actions on reverted rows, history from
  Retirados does not navigate while Historial still does, 403 + "Reintentar"; a timeline fixture with a `citation`
  event whose "Histórica" tab shows "Citación al representante" plus the other events with no console error, opened
  both from Retirados and from `/students/history` (R10d/e); and the withdraw dialog from Administración de
  estudiantes confirmed untouched sending `"statsVisibility":"whole_year"` (R11a/b). Assert acceptance behavior only, not
  DOM structure. Note in `progress/withdrawn_students_view/impl.md` that the real-backend run is pending the stack
  refresh.
- [x] T13 (R1, R4, R5, R7, R9, R10) Level 4: add the `withdrawn_students_view` capture and mocks to
  `scripts/visual-smoke.mjs` and run `VISUAL_FEATURE=withdrawn_students_view node scripts/visual-smoke.mjs` at 1280
  and 375: list with an active and a reverted row, row menu open, empty state, error state, visibility dialog, record
  dialog, and the history dialog's "Histórica" tab with the `citation` event (timeline mock includes one). Eyeball
  against design.md "Visual direction" and attach the artifacts.
