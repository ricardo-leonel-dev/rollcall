# Tasks — withdrawal_stats_panel

Test file for every behavioral and static check: `tests/withdrawal_stats_panel.test.mjs`
(`node --test tests/withdrawal_stats_panel.test.mjs`). It imports `src/app/shared/utils/withdrawal.util.ts` directly
(type stripping, as `tests/withdrawn_students_view.test.mjs` does) and reads component sources as text for the static
assertions. Write each test block before the code it covers.

- [x] T1 (P1) Run `node --test tests/withdrawn_students_view.test.mjs` before any change and confirm it passes; it is
  the preservation baseline for the list (no edits to that file).
- [x] T0 (dependency, quick check) The backend feature `withdrawal_stats_date_and_reason_filters` shipped (PR #159,
  verified by the leader 2026-11-23). Re-read `getStats` in `../backend/src/services/student-withdrawal.service.ts`
  and confirm it still matches design.md "Backend contract". If it differs, stop and report; do not implement
  against a guess.
- [x] T2 (R1b/f/g, R1a/d, R1c c1–c11, R2a–c/f–j, R3c, R4c/d, R6a/b/g) Add table-driven tests for `buildWithdrawalStatsQuery`,
  `withdrawalStatsUrl` (year only, year + course, year + reason, dates one by one and together, all five, none → bare
  URL; key order; never `status` / search / visibility keys; `reason_id` / `date_from` / `date_to` equal
  `buildWithdrawalListQuery`'s for the same input), `withdrawalReasonShare` (3/5 → 60, 2/5 → 40, 0/5 → 0, 1/3 → 33,
  2/2 → 100, total 0 → 0), `withdrawalStatsCaption` (one row per R1c case c1–c11 with the fixtures of that table:
  exact strings, " · " separator, "Del … al …" / "Desde …" / "Hasta …" in dd/mm/yyyy, deleted reason
  "Traslado (inactivo)", unknown id skipped, `reasons: null` skips the reason, no filter → `null`),
  `withdrawalStatsTotalLabel` (1, 0, 5), `withdrawalStatsErrorMessage` (400/403 with text,
  403 without text, 500, network) and `withdrawalStatsInitiallyExpanded` (375, 767 → false; 768, 1280 → true). Then add
  them (and the `WithdrawalStatsFilters` / `WithdrawalStatsCaptionSources` types; `withdrawalStatsCaption` reuses
  `withdrawalReasonLabel` and `formatWithdrawalDate`) to `src/app/shared/utils/withdrawal.util.ts` and
  `WithdrawalReasonCount` / `WithdrawalStats` to `src/app/core/models/index.ts`.
- [x] T3 (R1, R1c, R2e, R3, R4, R6) Add static assertions for
  `src/app/features/students/withdrawal-stats-panel.component.ts`: selector `app-withdrawal-stats-panel`; inputs
  `filters`, `caption` and `refreshToken`; `url` is a `computed` over `withdrawalStatsUrl(this.filters())`; the effect
  reads only `url()` and `refreshToken()` (not `expanded`, not `caption`) and calls `load` inside `untracked`; the
  caption is rendered from `caption()` under an `@if` inside the expanded body; `loadSeq` guard; rows from
  `stats().byReason` in order with `withdrawalReasonShare`; `expanded` initialised through
  `withdrawalStatsInitiallyExpanded`; the toggle is a `<button type="button">` with `[attr.aria-expanded]` and
  `[attr.aria-controls]` bound to the body id; the body is inside `@if (expanded())`; copy "Retiros vigentes por
  motivo", "Cargando estadísticas...", "Sin retiros
  vigentes con estos filtros" shown when `total === 0`, "Reintentar" calling `load`, collapsed error summary "No se
  pudieron cargar las estadísticas"; the source does not contain "Según el año"; the bar fill uses `var(--ink-soft)`
  and not `var(--stripe)`; the two-column rule has no `grid-auto-flow: column`. Then create the component following
  design.md "Visual direction".
- [x] T4 (R1c, R2, R3, R5) Add static assertions for `src/app/features/students/withdrawn-students.component.ts`: the
  panel tag sits after `.filter-bar` and before the list states, bound to `statsFilters()`, `statsCaption()` and
  `statsRefresh()`; `statsFilters` is a `computed` over `filters()` that drops `status`; `statsCaption` is a `computed`
  calling `withdrawalStatsCaption(this.statsFilters(), …)` with `academicYearContext.years()`, `courses()` and
  `reasons()`; `reinstate` bumps `statsRefresh` after success
  and inside the `closeAndReload` branch only; `changeVisibility` does not touch it. Then edit the host.
- [x] T5 (R1–R6, P1) `pnpm run build`, `node --test tests/withdrawal_stats_panel.test.mjs`,
  `node --test tests/withdrawn_students_view.test.mjs`, `node --test tests/student_withdraw_action.test.mjs`.
- [x] T6 (R1–R6) Level 3 functional smoke against a **mocked API**
  (`progress/withdrawal_stats_panel/smoke.mjs`, Playwright `context.route`), per design.md "Verification": rendered
  counts and shares per reason in order; caption text per filter change (year only on open, then course, reason,
  "Del … al …", "Hasta …" after clearing Desde, "(inactivo)" for the deleted reason, unchanged after Estado / search,
  never "Según el año"); stats URLs per year, course, reason and date change, with values equal to the
  list URL's; single-reason response at "100 %"; no stats request and unchanged panel after Estado / search; no
  `status` in any stats URL; `total: 0` empty copy; 403 text + "Reintentar" re-sending the same URL with the list still
  rendered, and list 500 with counts still shown; one more stats request after revert 200 (new total shown), none after
  revert 403 or a visibility save; stale-response guard; at 375 collapsed on open (total visible, reason names hidden,
  `aria-expanded="false"`), click and Enter toggle it, filter change while collapsed reloads and stays collapsed,
  collapsed error summary; at 1280 expanded on open. Assert acceptance behavior only, not DOM structure. Note in
  `progress/withdrawal_stats_panel/impl.md` that the real-backend run is pending the stack refresh.
- [x] T7 (R1, R4, R6) Level 4: add the `withdrawal_stats_panel` capture and stats mock to `scripts/visual-smoke.mjs` and
  run `VISUAL_FEATURE=withdrawal_stats_panel node scripts/visual-smoke.mjs` at 1280 and 375: panel with 5+ reasons
  (two columns filling row by row at 1280, neutral ink bars; collapsed and expanded at 375) and a multi-filter caption, empty state, error state. Eyeball against design.md "Visual
  direction" and attach the artifacts.
