# Design — redesign_tokens_theme

Conventions: docs/architecture.md (layers, signals, OnPush) and docs/conventions.md (naming, Prettier, lint).
Visual source of truth: docs/design-system.md sections 1, 2 and 8. This feature changes the foundation only:
no template structure, no new component, no new copy.

## Files to touch

| File | Change |
| ---- | ------ |
| `package.json`, `pnpm-lock.yaml` | add `@fontsource/ibm-plex-sans`, `material-symbols`; remove `@fontsource/inter`, `@fontsource/nunito`, `material-icons` |
| `src/styles.css` | imports, new `@theme static` token block, dark block, `@custom-variant dark`, `--mat-sys-*` block, Cuaderno bridge, `html.dark` → `[data-theme='dark']`, font literals, icon variation settings |
| `src/index.html` | pre-paint script sets `data-theme` |
| `src/main.ts` | `setDefaultFontSetClass('material-symbols-rounded')` |
| `src/app/core/services/theme.service.ts` | uses the new utils; keeps `applyInstitutionColors(primary, secondary)`, remembers both and re-runs the guard on `toggle()` |
| `src/app/shared/utils/theme.util.ts` (new) | `applyThemeAttribute` |
| `src/app/shared/utils/contrast.util.ts` (new) | colour parsing, luminance, contrast, theme surfaces, institution accent guard |
| `src/app/shared/components/timeline/timeline.component.ts`, `src/app/shared/components/audit-events-list/audit-events-list.component.ts` | `material-icons-round` → `material-symbols-rounded` (class and the `.empty-state` selector) |
| ~35 components listed by `grep -rln "Nunito\|Inter" src/app` | font literal → `var(--font-sans)` (one-line edits) |
| `tests/design_tokens_theme.test.mjs` (new) | R1, R2, R4, R7, R8, P1 |
| `tests/theme_fonts_icons.test.mjs` (new) | R3, R5, R6, R9, P2, P3 |

Estimated production diff: ~395 lines (styles.css ~170, utils ~85, ThemeService ~30, index/main ~6, ~72 one-line
font swaps, 3 icon class swaps). Close to the 400-line review budget; most of it is mechanical.

## Token layer (`src/styles.css`)

```css
@custom-variant dark (&:where([data-theme='dark'], [data-theme='dark'] *));

@theme static {
  --font-sans: 'IBM Plex Sans', sans-serif;   /* moves here from the existing @theme block */
  --color-bg: #f3f5f8;  --color-card: #ffffff;  --color-ink: #1a2433;  --color-muted: #5b6676;
  --color-fill: #ebeff4; --color-line: #e3e8ee; --color-acc: #2e5bd8; --color-acc-soft: #e4ebfc;
  --color-acc-ink: #1f45b5; --color-on-acc: #ffffff;
  --color-f: #d1453b; --color-f-soft: #fbe7e5; --color-f-ink: #a3261c;
  --color-at: #bf8000; --color-at-soft: #fcf1da; --color-at-ink: #7a4e00;
  --color-good: #1f7a55; --color-good-soft: #e3f2ea; --color-warn: #8a5a00;
  --color-bad: #b4321f; --color-err-line: #c4321f; --color-err-bg: #fce9e7; --color-err-ink: #9b2216;
  --shadow-card: 0 1px 2px rgba(26, 36, 51, 0.05);
}

[data-theme='dark'] { /* every token above with its "Oscuro" value; --shadow-card: none */ }
```

- `@theme static` makes Tailwind emit every variable even when no utility uses it yet — the bridge, the
  `--mat-sys-*` block and plain CSS reference them via `var()`, which Tailwind does not count as usage.
- The existing `@theme` block (primary-*, 26 v3 pins, line-height pins) stays as is except that `--font-sans`
  moves to the static block (P1). Hex values are written lowercase (Prettier keeps them); tests compare
  case-insensitively.
- Tailwind emits `@theme` variables in `@layer theme` on `:root, :host`. The dark block is **unlayered**, so it
  beats the layered root at equal specificity; the institution override is an inline style on `<html>`, so it
  beats both. Every alias (`--mat-sys-*`, Cuaderno) is declared on `:root` too: a custom property holding
  `var(--color-acc)` is resolved on the element that declares it, so declaring aliases on `<html>` — the same
  element that carries `data-theme` and the inline override — is what makes them follow both.
- Tailwind utilities `bg-card`, `text-ink`, `bg-f-soft`, `text-at-ink`, `border-line`, `shadow-card` come for free
  from the namespace.

`--mat-sys-*` (R7) and the Cuaderno bridge (R8) are two `:root` blocks of `var()` references, placed right after
the dark block. The old `html.dark { --page-bg … }` block is deleted (R8 l); the Material surface overrides under
`html.dark …` are kept but re-selected as `[data-theme='dark'] …`.

## Fonts and icons

```css
@import '@fontsource/ibm-plex-sans/400.css';  /* + 500, 600, 700 */
@import 'material-symbols/rounded.css';

.material-symbols-rounded { font-variation-settings: 'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24; }
.material-symbols-rounded.icon-filled { font-variation-settings: 'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24; }
```

`body { font-family: var(--font-sans); }`; every `'Nunito', sans-serif` / `Inter, …` literal, including
`--mat-stepper-header-label-text-font` and `--mat-datepicker-calendar-text-font`, becomes `var(--font-sans)`.
The Nunito weight compensation comment/rule near line 321 of styles.css is left alone unless it names the family.

Ligature risk: a few Material Icons names do not exist in Material Symbols. R6 e catches them; the implementer
replaces any missing name with its Symbols equivalent and lists the swaps in `progress/<name>/impl.md`. The name
list comes from the installed package (current releases ship it as the string union in
`material-symbols/index.d.ts`; confirm the path after install and read it from `node_modules` in the test).

pnpm: if `pnpm add` reports "No matching version found", retry with a fresh `--config.cache-dir` (stale metadata
cache); never add `overrides`.

## Theme switching

```ts
// src/app/shared/utils/theme.util.ts
export const THEME_STORAGE_KEY = 'darkMode';
export function applyThemeAttribute(root: Pick<Element, 'setAttribute'>, dark: boolean): void;
// sets data-theme="dark" | "light"
```

`ThemeService` keeps its public API (`dark`, `toggle()`); `apply()` calls `applyThemeAttribute(document.documentElement, dark)`.
`index.html`'s inline script becomes
`document.documentElement.setAttribute('data-theme', localStorage.getItem('darkMode') === 'true' ? 'dark' : 'light');`
(it cannot import the util — it runs before the bundle; the test executes it in `node:vm` with fake globals).

## Institution accent

```ts
// src/app/shared/utils/contrast.util.ts
export const ON_ACCENT_LIGHT = '#FFFFFF';
export const ON_ACCENT_DARK = '#0F1A2E';
export const AA_TEXT = 4.5;
export const AA_GRAPHIC = 3;
export type ThemeName = 'light' | 'dark';
export const THEME_SURFACES: Record<ThemeName, { card: string; bg: string }> = {
  light: { card: '#FFFFFF', bg: '#F3F5F8' },
  dark: { card: '#1E2733', bg: '#151C26' },
};
export function parseHexColor(value: string | null | undefined): string | null; // '#abc' | '#aabbcc' → '#AABBCC', else null
export function relativeLuminance(hex: string): number;                          // WCAG 2.1 formula
export function contrastRatio(a: string, b: string): number;
export function pickOnAccent(accent: string): string | null;                    // candidate reaching AA_TEXT, else null
export interface InstitutionAccent { acc: string; onAcc: string; accent2: string | null }
export function resolveInstitutionAccent(
  primary: string | null | undefined,
  secondary: string | null | undefined,
  theme: ThemeName,
): InstitutionAccent | null; // pure decision, R9 tables
export function applyInstitutionAccent(
  style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>,
  primary: string | null | undefined,
  secondary: string | null | undefined,
  theme: ThemeName,
): void; // writes --color-acc/--color-on-acc/--accent-2, or removes them
```

`resolveInstitutionAccent` logic, in order:

1. `acc = parseHexColor(primary)`; null → return null.
2. `onAcc = pickOnAccent(acc)`; null → return null.
3. `s = THEME_SURFACES[theme]`; if `contrastRatio(acc, s.card) < AA_GRAPHIC` or `contrastRatio(acc, s.bg) < AA_GRAPHIC`
   → return null.
4. `sec = parseHexColor(secondary)`; `accent2 = sec && contrastRatio(onAcc, sec) >= AA_TEXT ? sec : null`.
5. return `{ acc, onAcc, accent2 }`.

`applyInstitutionAccent` writes the result: null → remove `--color-acc`, `--color-on-acc`, `--accent-2`; otherwise set
the first two and set or remove `--accent-2` by `accent2`. It never touches `--accent` (R8 m, R9 s).

`ThemeService`:

```ts
private institutionPrimary: string | null = null;
private institutionSecondary: string | null = null;

applyInstitutionColors(primary: string | null, secondary: string | null): void {
  this.institutionPrimary = primary;
  this.institutionSecondary = secondary;
  this.refreshAccent();
}

private apply(dark: boolean): void {
  applyThemeAttribute(document.documentElement, dark);
  this.refreshAccent();                // R9 k, r: the toggle re-runs the guard
}

private refreshAccent(): void {
  applyInstitutionAccent(document.documentElement.style, this.institutionPrimary,
    this.institutionSecondary, this._dark() ? 'dark' : 'light');
}
```

`toggle()` sets `_dark` before calling `apply`, so `refreshAccent` reads the new theme. The constructor's `apply`
runs with no institution stored yet, which only removes overrides (a no-op on a fresh document). `app.component.ts`
is unchanged: it already passes `primaryColor` and `secondaryColor`.

`THEME_SURFACES` duplicates four token values from styles.css; the DT test asserts they equal the `card`/`bg` values
read from the `@theme static` and `[data-theme='dark']` blocks, so the two cannot drift. The util has no Angular
import, so the node tests import it directly through Node's type stripping (Node 22.23 here), like
`tests/withdrawal_stats_panel.test.mjs`.

Error paths: a malformed or null colour never throws; it removes the overrides (R9 g–h, q). Nothing is logged — a
bad stored colour is not actionable for the user, and the system accent is a valid outcome.

## Tests (node --test, no new framework)

- `tests/design_tokens_theme.test.mjs`: reads `src/styles.css`, strips comments, extracts the declarations of the
  `@theme static` block, the `[data-theme='dark']` block and the `:root` alias blocks with a small brace-matching
  helper. R1/P1 compare against literal tables in the test (the doc values); R4 computes ratios with
  `contrast.util.ts` on the values **read from styles.css** and fails with the pair name and ratio. R2 b compiles
  `src/styles.css` with the project's own `postcss` + `@tailwindcss/postcss` (already devDependencies) and asserts
  every `--color-<token>` appears in the output. It also asserts `THEME_SURFACES` equals the `card`/`bg` values read from both
  blocks.
- `tests/theme_fonts_icons.test.mjs`: R3 runs the `index.html` script in `node:vm` for `'true'`, `'false'`, absent,
  and calls `applyThemeAttribute` on a fake element; greps `src/` for `html.dark`/`classList…'dark'`. R5/R6 walk
  `src/` files (comments stripped) and `package.json`. R9 drives `applyInstitutionAccent` with a fake style
  recorder, table-driven over cases a–j and l–s (theme passed explicitly); case k/r drive the real
  `ThemeService` with a fake `document`/`localStorage` installed on `globalThis` before importing it, or, if
  importing the Angular service in node proves impractical, a source check that `apply()` calls `refreshAccent()`
  plus the util run in sequence light → dark → light. P2 asserts the files/rules exist and are referenced by a consumer.
- Run: `node --test tests/design_tokens_theme.test.mjs tests/theme_fonts_icons.test.mjs`; full suite
  `node --test tests/*.test.mjs`. Plus `pnpm build`, `pnpm lint`, `pnpm format:check`.

## Discarded alternatives

1. **Keep the `dark` class next to `data-theme`.** Rejected: two sources of truth for one state, and new code
   would keep writing `html.dark`. Only ThemeService, `index.html` and `styles.css` use it, so the move is cheap now.
2. **CSS-only on-accent text with `contrast-color()` or `color-mix()`.** Rejected: `contrast-color()` is not
   available in every browser the PWA targets, it picks black/white rather than the design's `#0F1A2E`, and CSS
   cannot express "if neither passes, drop the institution colour" (owner decision 2).
3. **Raw tokens under other names plus `@theme inline` aliases (`--color-card: var(--card)`).** Rejected:
   design-system section 8 names the variables `--color-*`; a second name per token doubles what screens can
   reach for.
4. **Vitest/Jest for the contrast test.** Rejected: the unit framework is feature 73 (pending); a new dev
   dependency here would pre-empt that decision. Pure utils + `node --test` cover it.
5. **Read `card`/`bg` with `getComputedStyle(document.documentElement)` instead of `THEME_SURFACES`.** Rejected:
   it depends on the style recalculation having picked up the new `data-theme` in the same tick, returns the
   values in whatever format the browser serialises, and cannot run in the node tests. The constant plus a
   drift test gives the same guarantee.
6. **Keep `--accent-2` defaulting to `var(--color-acc-ink)`.** Rejected: an institution primary accepted with
   white text in dark (`#E11D48`) plus a rejected secondary would end the gradient on `#B9CCFB`, where `#FFFFFF`
   is 1.60:1. Defaulting to `var(--color-acc)` keeps the whole gradient on the colour the on-accent was picked for.
7. **Map `--ink-soft`/`--muted-strong` to `color-mix()` intermediates.** Rejected: values outside the token table
   would need their own contrast check; the design system has no intermediate step.

## Visual direction

Written by hand against docs/design-system.md (the `frontend-design` skill was loaded; the direction is already
pinned by the approved canvas, so it was used only to check that nothing here adds decoration beyond the doc).

- **Palette:** exactly the section 2 tokens, both themes. Light reads cool grey-blue (`bg #F3F5F8`, `card #FFFFFF`,
  `ink #1A2433`) with a single cobalt accent `#2E5BD8`; dark is hand-picked navy (`bg #151C26`, `card #1E2733`) with
  `#7096F7`. Red/amber stay reserved for Falta, Atraso and errors. Tailwind class strings available after this
  feature: `bg-bg`, `bg-card`, `bg-fill`, `text-ink`, `text-muted`, `border-line`, `bg-acc text-on-acc`,
  `bg-acc-soft text-acc-ink`, `bg-f-soft text-f-ink`, `bg-at-soft text-at-ink`, `bg-good-soft text-good`,
  `text-warn`, `text-bad`, `bg-err-bg text-err-ink`, `shadow-card`, `dark:` (data-theme based).
- **Type:** IBM Plex Sans 400/500/600/700 everywhere through `var(--font-sans)`; sizes are not changed here (the
  section 1 scale lands with 104 and the screen features).
- **Icons:** Material Symbols Rounded, weight 400, unfilled; `.icon-filled` exists for 104.
- **Layout per breakpoint:** unchanged in this feature (desktop/tablet/mobile shells are 104+).
- **Interaction states:** no new states. Material focus/selected colours now come from `--mat-sys-primary`
  (= `acc`), so the datepicker, stepper and form fields follow the institution accent and the dark theme. An
  institution colour that is too dark for the dark theme (or too light for the light one) falls back to the system
  accent in that theme only, so the focus ring and links stay at 3:1 or more on `card`/`bg`.
- **Motion:** none added.
- **Expected visible effect:** every unmigrated screen moves from the warm Cuaderno paper to the new palette, and
  dark mode turns navy. Cuaderno pieces (chapter header, seals, `.stamp`, `.ledger-card`) still render; their
  surfaces follow the bridge, their own hard-coded inks stay until they are replaced. Accent gradients (seals, sidebar avatar, banners)
  render solid `acc` unless the institution's secondary passes R9; then they run primary → secondary.
- **UI copy:** no new strings.
