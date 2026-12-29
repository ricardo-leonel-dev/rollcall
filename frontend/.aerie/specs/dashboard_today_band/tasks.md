# Tasks — dashboard_today_band (feature 108)

Unit tests: `timeout 580 node --test tests/dashboard_view.test.mjs` (pure functions; pass `today` explicitly, never
read the clock). E2E: `npx playwright test e2e/mocked/dashboard.spec.ts` (run `pnpm build` first; fixed clock via the
existing `go()` helper). `scripts/harness.sh test` does not work in this project. Assertions check what the user sees
and does (`getByRole`, `getByText`, URL, request params, computed colors) — never source text, `package.json`,
lockfiles or class names. Mock `/api/dashboard/summary` by query (band = `date_from` = `date_to` = TODAY) and send
counts as strings in some fixtures. Never use `git stash`, `git restore` or `git checkout`.

- [x] T1 (R1) Tests for `todayHeading` (a, i) and `todayHeadline` (b–h, j: plurals, zero parts omitted, course
      name, empty texts, string counts), then the functions in `dashboard-view.ts`.
- [x] T2 (R2) Tests for `todayChips` (a–f: count text, order F desc / AT desc / name, spoken text), then the function.
- [x] T3 (R5) Tests for `registerQueryParams` (f, g) and `canRegisterAbsences` (a–e: create + module, no create, no
      module, rows null, superadmin), then the functions.
- [x] T4 (R1–R7, P2) Component per design.md: band section, `loadToday()` with its own stale guard and no toast,
      issued before `loadSummary()` on open and course change only; `loadPermissions()` replacing `loadCiteGate()`;
      register link with `RouterLink`. Follow the Visual direction section.
- [x] T5 (R1, R2, R3) E2E in `e2e/mocked/dashboard.spec.ts`: band heading and headline with the mocked today data;
      chips in order with spoken text; band request params on open; course change sends a band request with
      `course_id` and shows one chip and "… en 10mo A"; a range change sends no band request; empty-day text.
- [x] T6 (R4) E2E: delayed band shows "Cargando el día…" with `aria-busy`; band 500 shows "No se pudo cargar el día
      de hoy." with no toast while period cards render; "Reintentar" repeats only the band request; period 500 with
      band OK still shows the band.
- [x] T7 (R5) E2E: link visible with `absences` module + create; hidden without create, without module, and when
      `/api/permissions/me` fails; superadmin sees it without that request; `/api/permissions/me` requested at most
      once; click navigates to `/inspectors/absences?tab=manual` (and `&course=7` with course 7) and the "Manual"
      tab is the selected one, also as superadmin.
- [x] T8 (R6) E2E light and dark (`localStorage.darkMode`): band background resolves to `--color-acc-soft`, headline
      to `--color-ink`, date and chip counts to `--color-acc-ink`, button to `--color-acc`/`--color-on-acc`; compute
      the WCAG ratio from the computed colors (parse both `rgb()` and `color(srgb …)`) for the 5 pairs and assert
      ≥ 4.5; toggling the theme changes the band colors without reload.
- [x] T9 (R7) E2E `@responsive`: at 1440 the band sits between the filters and "Para atender" (bounding boxes) with
      the button right of the headline; at 390×844 the band follows the filters, the button spans the band width and
      is ≥ 44px high, and 25 chips cause no horizontal scroll.
- [x] T10 (P1, P2) Update the 107 test "no aparece la banda Hoy, las tendencias ni la exportación": drop its two
      band assertions, keep trends/export/photo/voice, and add that the band has no photo/voice control for admin
      and superadmin. Confirm the existing period tests (params, stale response, Personalizado) pass unchanged.
- [x] T11 Final check: `pnpm lint` (0 errors), `pnpm format:check`, `pnpm build`,
      `timeout 580 node --test tests/*.test.mjs`, `pnpm e2e`; open screenshots (desktop light, desktop dark, mobile)
      and compare the band with the boards' layout (colors per D1, not the boards' hex).
