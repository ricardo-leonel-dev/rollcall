# Tasks — withdrawal_reasons_admin_tab

Test file for every static/behavioral check: `tests/withdrawal_reasons_admin_tab.test.mjs`
(`node --test tests/withdrawal_reasons_admin_tab.test.mjs`). Write each test block before the code it covers.

- [x] T1 (P1) Add the preservation block: snapshot the current eyebrow-suffix and title entries (not the
  numerals, which R1a changes), the admin subnav entries (label, icon, moduleKey, queryParams, order) and the
  citation-reasons tab markup/handlers in the test, and confirm it passes against the unchanged code.
- [x] T2 (R4) Add the table-driven test for `resolveResourcePermissions` (cases a–d, importing
  `src/app/shared/utils/permission.util.ts` directly), then create the util with `ResourceFlags` and `NO_FLAGS`.
- [x] T3 (R3) Add the `WithdrawalReason` interface to `src/app/core/models/index.ts`.
- [x] T4 (R1, R2d) Add the R1 a–e and R2d assertions (full numeral map, `moduleKey: 'admin'` on the new subnav
  entry), then in `admin.component.ts` renumber `ADMIN_TAB_CHAPTER_NUMERAL` in sidebar order
  (`withdrawal-reasons` VI, roster VII, institutions VIII) and add the eyebrow/title entries, and add the subnav,
  `MODULE_TREE` and `MODULE_KEYS` entries in `src/app/core/nav-items.ts`.
- [x] T5 (R3, R4e, P2) Add assertions for the load path, then extend `loadAll()`: `withdrawalReasons` and
  `withdrawalReasonFlags` signals, the reasons GET and the permissions GET each with their own `.catch`, the
  superadmin / no-institution short-circuits.
- [x] T6 (R2a-c, R3a-d, R5) Add assertions for the tab body guard (`activeTab() === 'withdrawal-reasons'` only,
  no `canAccessModule`), columns (no Estado, no Activo/Inactivo badge), `—` fallback, folio singular/plural,
  empty state and the per-flag `@if`s, then the template block and the folio selectors.
- [x] T7 (R6) Add assertions for the dialog (titles, fields, `maxlength`, disabled rule, POST/PUT URLs and
  body, toasts, error fallback, cancel), then create
  `src/app/features/admin/withdrawal-reason-dialog.component.ts` and `openWithdrawalReasonDialog`.
- [x] T8 (R7) Add assertions for the confirm copy, DELETE URL, toast and error fallback, then
  `deleteWithdrawalReason`.
- [x] T9 (R1–R7, P1, P2) `pnpm run build`, then the Level 3 Playwright smoke
  `progress/withdrawal_reasons_admin_tab/smoke.mjs` against the running stack (admin CRUD on a disposable
  `ZZ smoke <timestamp>` row incl. backend 400 message, inspector sees no actions, a user with `admin` but without
  `admin:withdrawal-reasons` still sees entry and body, roster/Instituciones eyebrows read "Capítulo VII" /
  "Capítulo VIII", other tabs still load), tearing down created data.
- [x] T10 (R3, R5) Level 4: `VISUAL_FEATURE=withdrawal_reasons_admin_tab node scripts/visual-smoke.mjs` at desktop
  and mobile widths (rows with/without description, empty state); attach the artifacts. In
  `scripts/visual-smoke.mjs` also refresh the stale numeral comments (Instituciones "Capítulo VII" ~L483, the
  feature-34 "II/IV/V/VI" lists ~L542 and ~L579) to the new map; they assert nothing, so no behavior changes.
