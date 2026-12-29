# Tasks — student_withdraw_action

Test file for every behavioral and static check: `tests/student_withdraw_action.test.mjs`
(`node --test tests/student_withdraw_action.test.mjs`). It imports `src/app/shared/utils/withdrawal.util.ts` and
`src/app/shared/utils/permission.util.ts` directly (type stripping, as `tests/withdrawal_reasons_admin_tab.test.mjs`
does) and reads component sources for the static assertions. Write each test block before the code it covers.

- [x] T1 (P1, P2) Add the preservation blocks against the unchanged code: `rosterNumber` bound directly (no
  `$index`-derived number) in `student-management.component.ts`, `student-history.component.ts` and
  `absences.component.ts`, and `load()` stores the response without remapping numbers; Ver / Editar / Eliminar items
  in both menus, the row click to `openDetail`, and the `deleteStudent` body (confirm copy, URL, toast, reload).
  Confirm they pass before any change.
- [x] T2 (R3, R4, R5a, R7a-c, R9a-g) In `src/app/core/models/index.ts` add `StatsVisibility`,
  `CreateStudentWithdrawalPayload`, `WithdrawalActor`, `WithdrawalItem`. Add the table-driven tests for
  `withdrawalDateBounds` (R3 a–e), `validateWithdrawalForm` (R4 a–h, including the check order), `STATS_VISIBILITY_OPTIONS`
  (R5a values, order, label and help copy), `buildWithdrawalPayload` (R7 a–c), `formatWithdrawalDate`, and
  `withdrawalErrorOutcome` (R9 a–g), then create `src/app/shared/utils/withdrawal.util.ts`.
- [x] T3 (R1) Add assertions for the management component: `withdrawalFlags` signal, superadmin short-circuit with
  no request, `GET /api/roles/permissions/${roleId}` with its own `.catch(() => null)`, flags from
  `resolveResourcePermissions(..., 'student-withdrawals', ...)`, and a "Retirar" item with icon `person_remove`
  inside `@if (withdrawalFlags().canCreate)` in BOTH menus, between Editar and Eliminar. Then implement them in
  `src/app/features/students/student-management.component.ts`.
- [x] T4 (R2, R3f, R4i, R5b) Add assertions for the dialog shell: reasons URL, `isActive` filter, loading / empty /
  error states and copy, datepicker `[min]`/`[max]` bound to the bounds, notes `maxlength="1000"` and counter, radio
  group over `STATS_VISIBILITY_OPTIONS` preset to `until_withdrawal`, field error messages, "Retirar" disabled while
  `formError()` or `saving()`. Then create `src/app/features/students/student-withdraw-dialog.component.ts` with the
  form (signals + `computed` validation) following design.md "Visual direction".
- [x] T5 (R6, R7d) Add assertions for the confirmation data (title, message built with `formatWithdrawalDate`,
  `confirmLabel`, `icon`), no request on cancel, and the in-flight guard (`saving` + `disableClose`). Then implement
  the confirmation step in `submit()`.
- [x] T6 (R7, R8, R9h) Add assertions for the POST URL and the `buildWithdrawalPayload` call, the success toast and
  `close('withdrawn')`, the error branch through `withdrawalErrorOutcome` with `close('stale')` only when
  `closeAndReload`, and `openWithdraw` passing the enrollment and its year and reloading on `'withdrawn' | 'stale'`.
  Then implement them in the dialog and `openWithdraw` in the management component.
- [x] T7 (R1–R9, P1, P2) `pnpm run build` and `node --test tests/student_withdraw_action.test.mjs`; also re-run
  `node --test tests/withdrawal_reasons_admin_tab.test.mjs` (shared `permission.util.ts` and models).
- [x] T8 (R1, R2, R6–R9, P1) Level 3 Playwright smoke `progress/student_withdraw_action/smoke.mjs` against the running
  stack (`docker ps` first), per design.md "Verification": disposable student + enrollment, withdraw with non-default
  visibility and notes, row gone and other numbers unchanged, 409 and 400 mapped, a role without create sees no
  "Retirar"; tear down by reverting the withdrawal and deleting the disposable student.
- [x] T9 (R1–R6) Level 4: add the `student_withdraw_action` capture to `scripts/visual-smoke.mjs` (mocked roster,
  permissions, reasons) and run `VISUAL_FEATURE=student_withdraw_action node scripts/visual-smoke.mjs` at 1280 and
  375 widths: menu with "Retirar", default dialog, notes counter near the limit, no-active-reasons notice, the
  confirmation. Eyeball against design.md "Visual direction" and attach the artifacts.
