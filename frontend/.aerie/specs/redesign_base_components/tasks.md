# Tasks — redesign_base_components

Test files: `tests/ds_base_components.test.mjs` (BC), `tests/ds_segmented.test.mjs` (SEG),
`tests/ds_focus_motion.test.mjs` (FM), `tests/ds_usage_docs.test.mjs` (DOC), sharing `tests/support/ds-harness.mjs`.
Run one: `node --test tests/<file>`; full suite before handing over: `timeout 580 node --test tests/*.test.mjs`,
then `pnpm build`, `pnpm lint`, `pnpm format:check`. Write each failing test before the code that satisfies it.
Tests assert rendered behaviour (computed styles, DOM attributes, keyboard results), never the text of `src/` or
config files. No file under `src/app/features/` or `src/app/shared/layout/` is touched.

- [x] T1 (P1) Build `tests/support/ds-harness.mjs` and `tests/support/ds-harness/main.ts` (design.md "Test harness") with only the legacy fixtures and a minimal `app-segmented`-free host; prove it renders a real `mat-form-field` and a MatDialog in Chromium. If JIT + esbuild cannot render Material, stop and report (S21). Then add the P1 test in BC and generate `tests/fixtures/ds-legacy-baseline.json` with `DS_BASELINE=write` against the unchanged `src/styles.css`; the test passes before any other change.
- [x] T2 (R1) In BC add the button test (cases a–j, light and dark); then create `src/styles/ds.css` with the button and icon-button rules and import it from `src/styles.css`.
- [x] T3 (R2) In BC add the field test (cases a–i; j is covered by P1); then add `ds-label`, `ds-input`, `ds-field-error`, `ds-search` and the `mat-form-field.ds-field` rules. Check the real Material 22 class names in the harness DOM and list any selector adjustments in `progress/redesign_base_components/impl.md`.
- [x] T4 (R6) In BC add the chips-and-marks test (cases a–g); then add `ds-chip*`, `ds-type-mark*`, `ds-context-pill`.
- [x] T5 (R7) In BC add the surfaces test (cases a–h; e is covered by P1), opening the dialog through `window.harness.openDialog(true)`; then add `ds-card`, `ds-dialog`, `ds-avatar`.
- [x] T6 (R4, R5 d–e) In SEG add the table-driven test of `nextSegmentIndex` and `tabStopIndex` (imported from the TS source with Node's type stripping, like `tests/withdrawal_stats_panel.test.mjs`) over R4 c–j and R5 d–e; then write `src/app/shared/utils/segmented.util.ts`.
- [x] T7 (R3, R4 a–b, R4 h, R5) In SEG add the rendered tests (R3 a–g, R4 a, b, h and a rendered pass of R4 c–g, R5 a–f), reading `window.harness.events` for emissions; then write `src/app/shared/components/segmented/segmented.component.ts` and add its fixtures to the harness host.
- [x] T8 (R8) In FM add the focus test (cases a–h, both themes, focus reached with `page.keyboard`; h uses `page.mouse.click`); then add the global `:focus-visible` rules in `@layer base` of `src/styles.css` and the container rings of `ds-search`/`ds-field`.
- [x] T9 (R9) In FM add the motion test (cases a–d with `emulateMedia`); then add the 120ms transitions (if T2–T7 did not already) and the `prefers-reduced-motion` block.
- [x] T10 (R10) In BC add the token-only test (cases a–d: walk every R1–R7 fixture in light and dark, at rest and in the hover/focus/selected/invalid/disabled states, against the in-page token probes; case d injects `style="color: #123456"` on one fixture and asserts the check reports it). Fix any loose colour it finds by switching to a token, never by widening the allowed set.
- [x] T11 (R11) In DOC add the docs-coverage test (cases a–c: compiled-stylesheet `ds-*` classes vs. backticked `ds-*` names in section 9, both ways; the four inputs named in the `app-segmented` entry); then write `## 9. Uso` in `docs/design-system.md` (design.md "Section 9").
- [x] T12 (R1–R11, P1) Run the full suite, `pnpm build`, `pnpm lint`, `pnpm format:check`; confirm `git diff --stat` shows no change under `src/app/features/` or `src/app/shared/layout/`; take one harness screenshot per theme into `progress/redesign_base_components/` for the human review; write the traceability table in `impl.md`.
