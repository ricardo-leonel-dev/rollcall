# Tasks — dashboard_period_comparison (feature 109)

Unit tests: `timeout 580 node --test tests/dashboard_view.test.mjs` (pure functions; pass `today` explicitly, never
read the clock; `dashboard-view.ts` keeps type-only imports so the test can import it). E2E:
`npx playwright test e2e/mocked/dashboard.spec.ts` (run `pnpm build` first; fixed clock 2026-12-15 via the existing
`go()` helper; default range Segundo trimestre 2026-12-01..2026-12-15). `scripts/harness.sh test` does not work in
this project. Assertions check what the user sees and does (`getByRole`, `getByText`, URL, request params, computed
colors) — never source text, `package.json`, lockfiles or class names. Send some counts as strings in fixtures. Never
use `git stash`, `git restore` or `git checkout`.

- [x] T1 (R1) Tests for `comparisonLookup` and `previousPeriod` (cases a–l, with the exact dates of the table), then
      the functions in `dashboard-view.ts`; add the `NonSchoolDay` type to `core/models/index.ts`.
- [x] T2 (R3) Tests for `comparisonWords` (a–e, desktop and mobile) and the detail strings (f, g), then the function.
- [x] T3 (R4, R5) Tests for `delta` (up/down/equal, string inputs, U+2212) and `courseRows` with a previous list
      (R5 a–e, g) and without one (R5 f, existing 107 cases unchanged), then the code.
- [x] T4 (R6) Tests for `doubledItems` (a–i, including the S8 zero-total case and the order of case g), then the
      function.
- [x] T5 (R7, R10) Tests for `courseIdByName` (one match, none, two), then the function.
- [x] T6 (R8, R9) Tests for `oldUnjustifiedCutoff`, `longDate` and `oldUnjustified` (R8 c–f titles/details, R9 a, b,
      d, e grouping and order), then the functions.
- [x] T7 (R2, R4–R11) Component per design.md "Component wiring" and "Visual direction": signals, `loadComparison()`
      and `loadOldUnjustified()` with their own request ids and no toast, `absencesReadable` from the existing
      permissions response, KPI deltas, Cursos column, Para atender items in the S17 order, "Revisar" toggle,
      "Justificar" link, `seeCourse()` with focus on the course pill.
- [x] T8 (P1, P2) In `e2e/mocked/dashboard.spec.ts`: add `/api/non-school-days` and `/api/absences` to `mockApi`;
      make the summary mock answer the previous-period query (`date_from=2026-11-16`) with its own fixture; update
      the two 107 assertions that the comparison is absent (keep export/photo/voice checks). Confirm the existing
      band and period tests pass unchanged; add one asserting a 500 on the comparison and on `/api/absences` leaves
      the band and the period cards rendered.
- [x] T9 (R2) E2E: request URLs and params on open (a), with course 7 (b); Año completo and incomplete Personalizado
      send neither comparison request (c, d); 500 shows the error line, no toast, and "Reintentar" repeats only the
      comparison requests (e, f); a delayed previous answer after a range change is discarded (g); pending shows no
      delta (h).
- [x] T10 (R4, R5) E2E: deltas "+9 vs. 15 días anteriores"-style texts and icons for Faltas/Atrasos with the mocked
      data in the quarter wording ("vs. los 11 días hábiles anteriores"); "Últimos 15 días" shows "vs. 15 días
      anteriores"; equal shows "Sin cambio"; Cursos column values per row incl. "igual" and a course missing before;
      mobile 390×844 shows "vs. … antes".
- [x] T11 (R6, R7) E2E: "duplicó" item texts, the "subió" item from 0, no item when the previous summary is all zero;
      "Ver curso" sets the pill to the course, sends `course_id` on main, band and comparison requests, keeps the URL,
      focuses the pill; no "Ver curso" for an unknown name or for the selected course.
- [x] T12 (R8, R9, R10) E2E: `/api/absences` params (a, b), item texts (c, d), no item for 0 (f), no request on range
      change (g), no item/request without `absences:read` or with a failed permissions request and a request for
      superadmin (h), error + "Reintentar" (i); "Revisar"/"Ocultar" with `aria-expanded` and grouped rows; "Justificar"
      navigates to `/inspectors/justifications?course=7&enrollmentId=101` and that screen opens on the course (mock
      what it calls); no "Justificar" without the module or with an unknown course name.
- [x] T13 (R11) E2E: the S17 order by bounding boxes; empty text only when nothing is shown.
- [x] T14 (R12) E2E light and dark (`localStorage.darkMode`): up/down/equal resolve to `--color-bad`/`--color-good`/
      `--color-muted`, contrast ≥ 4.5 on the card computed from colors (parse `rgb()` and `color(srgb …)`); theme
      toggle changes them without reload; item and list buttons ≥ 44px; `@responsive` 390×844 with 8 courses and an
      open list of 10 rows has no horizontal scroll.
- [x] T15 Final check: `pnpm lint` (0 errors), `pnpm format:check`, `pnpm build`,
      `timeout 580 node --test tests/*.test.mjs`, `pnpm e2e`; open screenshots (desktop light, desktop dark, mobile)
      and compare with the boards' layout (colors per tokens, not the boards' hex).
