# Tasks — Registrar faltas: mode selector and "Buscar estudiante"

Cross-project gate: claim only when backend `absence_register_prefs_and_notified` is `done`; otherwise
block with `BLOCKED_ON` (`harness/instructions/cross-project.md`).

Run while working: `node --test tests/absence_register_search.test.mjs`,
`pnpm exec playwright test e2e/mocked/absences-register.spec.ts e2e/mocked/absences.spec.ts --project=mocked --project=mocked-tablet`
(after `pnpm e2e:build` once, or as `docs/verification.md` Level 4 says). Final check: `pnpm lint`,
`pnpm format:check`, `pnpm run build`, `node --test tests/*.test.mjs`, `pnpm e2e`.

Every new e2e test mocks `GET /api/auth/me/preferences`, `GET /api/enrollments`, `GET /api/absences`
and the `POST`/`DELETE` it triggers, and pins the clock to `2026-12-08T10:00:00`.

- [x] T1 (P1, P2, P3) In `e2e/mocked/absences.spec.ts`, add the `GET /api/auth/me/preferences` mock
  (`{ absenceRegisterMode: 'roster', absenceRegisterCourseId: null }`) to `mockScreen`, and change the
  expected tab text "Manual" to "Registrar"; add one test that `?tab=manual&course=<id>` opens Registrar
  with that course in Lista del curso and, on Listado, in the bar's Curso field; add one test that
  Listado still shows the quarter selector, Curso field and its list. Run it red, then continue.
- [x] T2 (R3 b–d, f–h; R4 a–b; R5 a–c) Add `tests/absence_register_search.test.mjs` (table-driven) for
  `normalizeName`, `searchEnrollments`, `matchCountLabel`, `registerDateLabel`, `markedLabel`; then write
  `src/app/features/absences/absence-register.util.ts` (also exporting `AbsenceSaveResponse`).
- [x] T3 (R1) Add `e2e/mocked/absences-register.spec.ts` with the R1 cases a–e; then rename the tab,
  hide the filter bar with `[hidden]` on Registrar, and update the `openManualAdd` toast in
  `absences.component.ts`. T1 goes green here.
- [x] T4 (R2) Add the R2 cases a–i to `absences-register.spec.ts`; then add `AbsenceRegisterMode` /
  `UserPreferences` to `core/models/index.ts`, `core/services/user-preferences.service.ts`, and the
  `app-segmented` mode selector + loading line + panel switch in `absences.component.ts`.
- [x] T5 (R3, R4) Add the R3 a, e, i–k and R4 a–e e2e cases; then create
  `src/app/features/absences/absence-register-search.component.ts` with the year effect, enrollments load
  and Reintentar, search field, results, count/limit lines and the date pill + hidden `mat-datepicker`
  with `[max]` = today;
  mount it in the Registrar panel with `[hidden]`.
- [x] T6 (R5) Add the R5 a–e e2e cases; then load the day's absences per year/date and render the
  anotada label instead of the buttons.
- [x] T7 (R6) Add the R6 a–f e2e cases (assert POST bodies and counts through `api.calls`); then
  implement the instant mark, the busy row, the idempotent toast and the `conflict` output; extract the
  parent's conflict branch into `openSaveConflicts(...)` used by both `saveAbsenceRange` and
  `onSearchConflict`, and add `onSearchChanged`.
- [x] T8 (R7) Add the R7 a–h e2e cases (b–c: the student has absences on other dates in the mock and
  only `DELETE /api/absences/41` is called); then implement the id read, the card, Deshacer, the close
  button, the `active` input and the mobile fixed card.
- [x] T9 (R8) Add the R8 a–g e2e cases; then restyle the roster in `absences.component.ts`: in-panel
  Curso selector bound to `selCourse`, empty state, `ds-search`, rows, "Atraso" text; remove the
  `.manual-search` rules. Confirm the parent's component styles did not grow (`pnpm run build` shows no
  new `anyComponentStyle` warning for `absences.component.ts`).
- [x] T10 (R9) Add the R9 a–e e2e cases (light and dark via `localStorage.darkMode`, viewport 390×844,
  keyboard focus); then fix whatever they expose in the Visual direction classes.
- [x] T11 (all) Run the final check; smoke the Registrar tab in light, dark and mobile against the
  `C`/`CMovil` boards and save the screenshots under `progress/absences_register_search_mode/`.
