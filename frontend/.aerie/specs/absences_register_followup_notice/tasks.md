# Tasks — Registrar faltas: motivo, WhatsApp and "Avisado" after marking

Cross-project gate: backend `absence_register_prefs_and_notified` (#78) is merged; if `claim` reports it
not `done`, block with `BLOCKED_ON` (`harness/instructions/cross-project.md`).

Run while working: `node --test tests/absence_notice.test.mjs`,
`pnpm exec playwright test e2e/mocked/absences-register.spec.ts e2e/mocked/absences.spec.ts e2e/mocked/profile-templates.spec.ts --project=mocked --project=mocked-tablet`
(after `pnpm e2e:build` once, or as `docs/verification.md` Level 4 says). Final check: `pnpm lint`,
`pnpm format:check`, `pnpm run build`, `node --test tests/*.test.mjs`, `pnpm e2e`.

Every new e2e test mocks `GET /api/auth/me/preferences` (`search`), `GET /api/enrollments`, `GET
/api/absences`, `GET /api/notification-templates`, every `PUT`/`POST`/`DELETE` it triggers, stubs
`window.open` with `page.addInitScript` (records URLs, returns a fake window with writable
`location.href`), and pins the clock to `2026-12-08T10:00:00`.

- [x] T1 (P1, P2) Run the existing `absences-register.spec.ts` R7 cases and the Listado tests of
  `absences.spec.ts`; add one Listado test asserting the row WhatsApp button opens
  `<link>?text=<template>` for an unjustified absence, the bare link for a justified one, and sends no
  `PUT …/notified`. All green before touching code (baseline).
- [x] T2 (R3 a–b, d, f; R5 a, c) Add `tests/absence_notice.test.mjs` (table-driven) for
  `absenceMessageVars`, `normalizeMotivo`, `dayCountLabel`, `groupByCourse`; then write
  `src/app/features/absences/absence-notice.util.ts`.
- [x] T3 (R3, P2) Add the R3 e, i, h e2e cases to `absences.spec.ts`; then add the notified fields to
  `Absence` in `core/models/index.ts`, create `absence-notice.service.ts` (`openWhatsapp`, `setNotified`)
  and make `absences.component.ts#notifyGuardian` delegate to it, passing the notes from each caller.
  T1 stays green.
- [x] T4 (R7) Add `e2e/mocked/profile-templates.spec.ts` (R7 a–c, catalog mocked with the `motivo`
  placeholder); then add `motivo: 'Cita médica'` to `PLACEHOLDER_SAMPLES` in
  `shared/utils/template.util.ts`.
- [x] T5 (R5 f) In `absences-register.spec.ts` add R5 f; then turn `readAbsenceId` into
  `readCreatedRow` and replace the synthetic row with the server row.
- [x] T6 (R2, R3 a–c, R4) Add the R2 a–g, R3 a–c and R4 a–f e2e cases (card side); then add the
  guardian line, "Enviar WhatsApp" / "Ahora no" / Avisado and the optimistic `notice()` with revert and
  `busyIds` to `absence-register-search.component.ts`.
- [x] T7 (R1) Add the R1 a–i e2e cases (d–f with `page.clock` to pass the 800 ms); then add the motivo
  field, chips, debounce and `flushMotivo()` (called on close, replace, Ahora no, Enviar WhatsApp and
  the `active` effect).
- [x] T8 (R5, R6, R4 g) Add the R5 a–e, g–i and R6 a–f e2e cases; then create
  `absence-register-today.component.ts` (inputs/outputs per design.md, `mat-menu` row menu) and mount it
  from the search component, wiring `avisar`, `setNotified` and `retry`.
- [x] T9 (R8) Add the R8 a–g e2e cases (light and dark, 1440px and 390px viewports, keyboard focus);
  then the two-column grid, the mobile card height handling (`ResizeObserver` padding) and the styles,
  tokens only. Check the parent's and the new components' styles stay under the `anyComponentStyle`
  budget (`pnpm run build` warns).
- [ ] T10 (P1) Re-run the full `absences-register.spec.ts` (122's cases included; adjust only the 122
  cases whose mocks now need `whatsappLink`/catalog, never their assertions) and the final checks above.
  Pendiente: el `pnpm e2e` completo deja 10 fallos ajenos a esta feature (ver `impl.md`, "Fallos previos").
