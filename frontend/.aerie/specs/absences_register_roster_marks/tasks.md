# Tasks — Lista del curso with Presente/Falta/Atraso marks

Cross-project gate: backend `absence_register_prefs_and_notified` (#78) is merged; if `claim` reports it
not `done`, block with `BLOCKED_ON` (`harness/instructions/cross-project.md`).

Run while working: `node --test tests/absence_register_roster.test.mjs`,
`pnpm exec playwright test e2e/mocked/absences-register.spec.ts --project=mocked --project=mocked-tablet`
(after `pnpm e2e:build` once, or as `docs/verification.md` Level 4 says). Final check: `pnpm lint`,
`pnpm format:check`, `pnpm run build`, `node --test tests/*.test.mjs`, `pnpm e2e`.

Every new e2e test mocks `GET /api/auth/me/preferences` (`roster`, with or without
`absenceRegisterCourseId`), `GET /api/courses`, `GET /api/enrollments`, `GET /api/absences`, every `PUT`
it triggers, and pins the clock to `2026-12-08T10:00:00`. No test reads the text of `src/`,
`package.json` or lockfiles.

- [x] T1 (P1, P2) Baseline: run `absences-register.spec.ts` and `absences.spec.ts`; list in
  `progress/absences_register_roster_marks/impl.md` the 122 roster cases this feature replaces. Add the P1
  e2e case (`?tab=listado&course=<id>` filters Listado; picking a roster course leaves the filter bar and
  URL unchanged — it will fail until T3). Everything else green before touching code.
- [x] T2 (R4, R5 a) Add `tests/absence_register_roster.test.mjs` (table-driven) for
  `unsavedMarksLabel` (0/1 F/2 F + 1 AT/1 AT/2 AT) and
  `filterRoster` (multi-word, accents, empty query, input order kept); then add the helpers to `absence-register.util.ts`.
- [x] T3 (R1, P1) Add the R1 a–d e2e cases; then add `absenceRegisterCourseId` and
  `setAbsenceRegisterCourse` to `user-preferences.service.ts`, create `absence-register-roster.component.ts`
  with the Curso selector and remember hint, and mount it from `absences.component.ts` in place of the
  old roster block (removing its styles and unused members).
- [x] T4 (R2, R3) Add the R2 a–c and R3 a–e e2e cases (R3 a: response order different from `localeCompare`,
  one row with `rosterNumber: null`; R3 d: hold the mocked `GET /api/absences` answer, on a course change and
  on a date change); then add the date pill, the day's absences read with its pending, failed and late-answer
  handling, the header and the rows with `rosterNumber`, the Presente/Falta/Atraso group (`aria-pressed`,
  `disabled` while pending) and the already-saved label.
- [x] T5 (R4, R5 a) Add the R4 a–b and R5 a (one e2e) cases; then add the list search and the sticky
  unsaved bar with its Descartar button (wired in T6).
- [x] T6 (R5 b–c, R6) Add the R5 b–c (assert no request on Descartar) and R6 a–e e2e cases; then add
  `confirmDiscard()` (shared confirm dialog, `cancelLabel` if needed), wire the bar's Descartar to it, the
  course/date revert, and the parent's `modeShown` linkedSignal guard in `onRegisterModeChange`. Run the
  full final check.
