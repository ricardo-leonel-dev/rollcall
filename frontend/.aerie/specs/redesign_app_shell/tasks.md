# Tasks — redesign_app_shell

Test file: `e2e/mocked/app-shell.spec.ts` (fixtures in `e2e/support/fixtures.ts`, data in `e2e/support/data.ts`).
The specs run against the production build: after a source change run
`timeout 580 pnpm build && timeout 580 npx playwright test --project=mocked e2e/mocked/app-shell.spec.ts`
(`-g "<describe>"` for one requirement). Before handing over: `timeout 580 pnpm e2e:build` (whole mocked suite,
including the existing `shell.spec.ts` and `absences.spec.ts`), `timeout 580 node --test tests/*.test.mjs`,
`pnpm lint`, `pnpm format:check`. Write each failing test before the code that satisfies it. Tests assert rendered
behaviour (computed styles, DOM/ARIA, keyboard, viewport, network), never the text of `src/`, `package.json` or the
lockfile. Nothing under `src/app/features/` changes.

- [x] T1 (P1, P2, P3) Add `SUPERADMIN`, `INSTITUTIONS` (two active, one inactive, one 60-character name) and a second
      academic year to `e2e/support/data.ts`; create `e2e/mocked/app-shell.spec.ts` with the token-probe helper
      (design.md "Test approach") and the three preservation tests against the current shell — they pass before
      any change. P1: teacher with `moduleKeys: ['dashboard']` sees only "Dashboard" under Inspectoría; admin does
      not see "Instituciones", superadmin does; Profesores placeholders show; `/admin` without the module redirects
      to `/home`. P2: delay `/api/institutions`, assert "Cargando…" and no dashboard request until it resolves, then
      every `/api/*` call carries `X-Institution-Id`. P3: dashboard heading renders inside `main`; scrolling the
      content keeps the top bar's top at 0.
- [x] T2 (R12, S14) Add `--color-scrim` to `src/styles.css` and its row to docs/design-system.md section 2. Add the
      R12 token test (rows a–k, light and dark; j walks every shell element) — it fails on the Cuaderno shell.
- [x] T3 (R2, R3, R5 a–b, R5 g) Add the home and section-menu tests and the desktop breakpoint rows; then create
      `shell-brand.component.ts` and `shell-nav.component.ts` and rewrite `layout.component.ts` (desktop rail,
      content area, breakpoint signals with the 1023px tablet max).
- [x] T4 (R4, R5 c–e) Add the collapse-toggle and tablet tests (900×1024; resize 1440 → 900); then the collapsed
      rail (80px, icon-only, tooltips, `aria-label`, `aria-expanded`, toggle icons and labels).
- [x] T5 (R9, R10) Add the selector tests (pill name and ARIA, menu items `menuitemradio`/`aria-checked`, keyboard,
      reload vs. no reload, `localStorage.selectedInstitutionId`, `X-Institution-Id` after reload, inactive
      institution absent, 240px ellipsis, empty years, no `/api/institutions` call for admin); then
      `context-pills.component.ts` with `mat-menu` and the same-id early return.
- [x] T6 (R11) Add the user-menu tests (initials, uploaded photo, preset, header, "Mi perfil" → `/profile`,
      "Cerrar sesión" → `/login` with the token gone, keyboard); then `user-menu.component.ts` and the shell avatar.
- [x] T7 (R1) Add the top-bar test (order for admin and superadmin, divider, theme label/icon in both themes, toggle
      flips `data-theme` and survives reload, 72px height and 32px padding, tablet compact user button); then wire
      the desktop/tablet top bar in the layout.
- [x] T8 (R5 f, R6) Add the mobile top-bar tests at 390×844 (section title from the current item, deep-route
      fallback to the section label, home variant, home context row present on mobile and absent at 1440px, no
      pills in the mobile top bar); then the mobile header and the home context row.
- [x] T9 (R7, R8) Add the mobile panel tests (dialog ARIA and size, contents order, focus on open, Tab trap,
      Escape / close / scrim / link dismissals with focus return, resize to 1440 while open, footer for admin and
      superadmin, "Mi perfil", "Cerrar sesión", pills open their menus); then the panel with `cdkTrapFocus`,
      scrim and footer.
- [x] T10 (R13) Add the accessibility test (icons `aria-hidden`, icon-only buttons named, every control ≥ 44×44 /
      panel links ≥ 48 high, Tab focus ring computed 3px `acc` offset 2px, transitions 200ms vs. ≤ 0.01ms with
      `emulateMedia({ reducedMotion: 'reduce' })`, landmarks); then fix anything it finds.
- [x] T11 (R12) Re-run the R12 test in both themes and fix any non-token colour by switching to a token, never by
      widening the allowed set.
- [x] T12 (R1–R13, P1–P3) Full verification (commands above); confirm `git diff --stat` touches only
      `src/app/shared/layout/`, `src/styles.css`, `docs/design-system.md`, `e2e/`; open the Playwright screenshots of
      desktop light, desktop dark, tablet, mobile home and mobile panel and compare them with the five mockups in
      `progress/explore_app_shell_mockup/`, noting any deviation in `progress/redesign_app_shell/impl.md`; write the
      traceability table there.
