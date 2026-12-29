# Tasks — redesign_dashboard_layout (feature 107)

Unit tests: `node --test tests/dashboard_view.test.mjs` (pure functions; pass `today`/`now` explicitly, never read the
clock). E2E: `npx playwright test e2e/mocked/dashboard.spec.ts` (run `pnpm build` first). Assertions check what the
user sees and does (`getByRole`, `getByText`, URL, request params, computed color of a visible mark) — never source
text, `package.json`, lockfiles or DOM structure/class names. Mock `/api/dashboard/summary` with string counts in
`topStudents` (as the real backend sends them). Never use `git stash`, `git restore` or `git checkout`.

- [x] T1 (R4, R8, R9) Update `DashboardSummary` in `core/models/index.ts` with the backend 96 fields; add
      `normalizeSummary` with a test that string counts become numbers.
- [x] T2 (R1) Tests for `greeting`, `formatRangePhrase`, `contextSubtitle` (cases a–j), then the functions in
      `dashboard-view.ts`.
- [x] T3 (R2) Tests for `resolvePresetRange`, `initialRange`, `rangeMenuSections`, `rangeLabel`,
      `validateCustomRange` (cases a–k), then the functions.
- [x] T4 (R4) Test for `periodKpis` (cases a–c), then the function.
- [x] T5 (R5) Test for `chartDays` (cases a–e: school days, zero days, weekend with records, cap at today, Monday-only
      labels over 15 bars, week starts), then the function.
- [x] T6 (R6, R8) Tests for `alertStudents`, `alertTitle`, `stripDays`, `studentStrip`, `stripLabel` (R6 a–c, R8 b–e
      and j–m: one test per precedence case, including justified atraso only → `ATJ` and unjustified atraso +
      justified falta → `AT`; `stripLabel` counting the 4 states, zero parts omitted), then the functions.
- [x] T7 (R9, R10) Tests for `courseRows` (a–d) and `seeAllQueryParams` (R10 b–d, g, h: Año completo with year dates,
      without year dates falling back to the first/last day of `absencesByDay`, and with no records sending only
      `tab`/`course`), then the functions.
- [x] T8 (R7) Move `CitationDialogComponent` to `src/app/shared/components/citation-dialog/` and update the import in
      `citations.component.ts`; `pnpm build` must pass.
- [x] T9 (R1–R13) Rewrite `dashboard.component.ts` per design.md (signals, menus, cards, chart, strip, tables, mobile,
      stale-response guard, cite gate and flow). Load `frontend-design` before touching the template.
- [x] T10 (R1, R2, R3, R4, R5, P2) `e2e/mocked/dashboard.spec.ts`: greeting and subtitle visible; range menu sections
      and choices change the summary request params (`date_from`, `date_to`, `course_id`, `academic_year_id`);
      Personalizado inverted shows the error and sends nothing; KPIs "36 %" and "27 de 74 faltas"; chart bar labels
      and a hovered/focused bar's text.
- [x] T11 (R6, R7) E2E: "Para atender" rows and copy; "Citar" visible with `citaciones` read+create, hidden without
      create, hidden when `/api/permissions/me` fails; click opens the dialog showing the student's name (mock
      `/api/citations?course_id=…` and `/api/citation-reasons`); missing roster row shows the error toast.
- [x] T12 (R8, R9) E2E: student rows with totals, the 4-item legend, strip accessible label naming a justified
      atraso, click navigates to
      `/absences?course=…&student=…`; Cursos order and Justificadas %; empty states for both.
- [x] T13 (R10) E2E `@responsive` at 390×844: 5 students and "Ver todo" navigates to
      `/absences?tab=listado&dateFrom=…&dateTo=…&course=…` and the Listado tab is the one shown; with Año completo on a
      year without dates, "Ver todo" sends the first/last day of the mocked `absencesByDay`; no horizontal
      scroll; at 1440 no "Ver todo" and 10 rows.
- [x] T14 (R11) E2E light and dark (`localStorage.darkMode`): a Falta mark and an Atraso cell resolve to the
      `--color-f`/`--color-at` values of that theme (a "Falta justificada" and an "Atraso justificado" cell show the
      ring in that color); toggling the theme on screen changes them; no `canvas` role/img
      from Chart.js is present.
- [x] T15 (R12) E2E: delayed summary shows "Cargando el resumen…"; 500 shows "No se pudo cargar el resumen." and
      "Reintentar" repeats the request; two quick filter changes show only the last response.
- [x] T16 (R13, P1) E2E as admin and as superadmin: no "Hoy," band, no "Registrar inasistencias", no "vs." deltas, no
      "Exportar a Excel", no photo/voice control on the dashboard.
- [x] T17 Final check: `pnpm lint` (0 errors), `pnpm format:check`, `pnpm build`, `node --test tests/*.test.mjs`,
      `pnpm e2e`; open the screenshots (desktop light, desktop dark, mobile) and compare with the mockup boards.
