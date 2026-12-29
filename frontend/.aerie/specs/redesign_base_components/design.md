# Design — redesign_base_components

Conventions: docs/architecture.md (layers, standalone + OnPush, signals, inline template/styles, `inject()`) and
docs/conventions.md (naming, Prettier, lint). Visual source of truth: docs/design-system.md sections 3, 5 and 6,
using only the F103 tokens of section 2 (`--color-*`, `--shadow-card`, declared in `src/styles.css`).

## Files to touch

| File | Change |
| ---- | ------ |
| `src/styles/ds.css` (new) | every `ds-*` class, inside `@layer components` (~230 lines) |
| `src/styles.css` | `@import './styles/ds.css';` right after `@import 'tailwindcss' important;`; the global `:focus-visible` and `prefers-reduced-motion` rules in `@layer base` (~25 lines) |
| `src/app/shared/utils/segmented.util.ts` (new) | pure keyboard decision (~35 lines) |
| `src/app/shared/components/segmented/segmented.component.ts` (new) | `app-segmented` (~110 lines) |
| `docs/design-system.md` | new section `## 9. Uso` |
| `tests/support/ds-harness.mjs` (new) | builds CSS + JIT bundle, opens Chromium |
| `tests/support/ds-harness/main.ts` (new) | Angular host with every fixture |
| `tests/fixtures/ds-legacy-baseline.json` (new, generated in T1) | P1 baseline |
| `tests/ds_base_components.test.mjs` (new) | R1, R2, R6, R7, R10, P1 |
| `tests/ds_segmented.test.mjs` (new) | R3, R4, R5 |
| `tests/ds_focus_motion.test.mjs` (new) | R8, R9 |
| `tests/ds_usage_docs.test.mjs` (new) | R11 |

Nothing under `src/app/features/` or `src/app/shared/layout/` changes (S1). Estimated production diff: ~400 lines
(CSS ~255, component + util ~145). At the review budget; most of it is declarative CSS.

## Cascade placement

`src/styles.css` has unlayered legacy rules on Material internals, most with `!important`
(`[data-theme='dark'] .mat-mdc-text-field-wrapper { background: var(--paper) !important }`,
`.mat-mdc-dialog-container .mdc-dialog__surface { … !important }`, `.mat-mdc-form-field-infix { padding … !important }`).

- `ds.css` content lives in `@layer components`. Plain `ds-*` classes need no `!important`: no legacy rule selects
  them, and Tailwind utilities (emitted `!important` because of the `important` import flag) still win when a
  consumer adds one, which is the intended escape hatch.
- The rules that restyle Material internals under `.ds-field` and `.ds-dialog` use `!important`: a layered
  `!important` beats an unlayered `!important` regardless of specificity, so they win over the legacy overrides
  without a specificity race, and only where the opt-in class is present.
- The global `:focus-visible` rule is a normal declaration in `@layer base`, so any explicit `outline: none` in a
  component's own (unlayered) styles or a `focus:outline-none` utility still wins (S16 a). The reduced-motion rule
  is `!important` in `@layer base`, so it wins over every transition and animation, layered or not.
- `@import './styles/ds.css'` is resolved by Tailwind's PostCSS plugin (as it already does for `tailwindcss`); the
  file is not added to `angular.json`.

## `src/styles/ds.css` (shape)

```css
@layer components {
  .ds-btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:44px;
    padding:0 20px; border:0; border-radius:999px; font:inherit; font-size:15px; font-weight:500;
    line-height:1; text-decoration:none; cursor:pointer;
    transition: background-color 120ms ease-out, color 120ms ease-out, filter 120ms ease-out; }
  .ds-btn .material-symbols-rounded { font-size:20px; }
  .ds-btn--primary { background:var(--color-acc); color:var(--color-on-acc); font-weight:600; }
  .ds-btn--soft    { background:var(--color-fill); color:var(--color-ink); }
  .ds-btn--ghost   { background:transparent; color:var(--color-muted); }
  .ds-btn--danger  { background:var(--color-bad); color:var(--color-card); }
  .ds-btn--lg      { height:54px; }
  /* hover only when enabled */
  .ds-btn--primary:not(:disabled,[aria-disabled='true']):hover { filter:brightness(0.92); }
  [data-theme='dark'] .ds-btn--primary:not(:disabled,[aria-disabled='true']):hover { filter:brightness(1.1); }
  /* … soft → line, ghost → fill/ink, danger → err-ink (S5) */
  .ds-btn:is(:disabled,[aria-disabled='true']),
  .ds-icon-btn:is(:disabled,[aria-disabled='true']) { opacity:.5; cursor:not-allowed; }

  .ds-icon-btn { inline-size:44px; block-size:44px; border-radius:50%; background:transparent;
    color:var(--color-muted); … }   .ds-icon-btn--sm { inline-size:40px; block-size:40px; }

  .ds-label { display:block; margin-bottom:6px; font-size:14px; font-weight:600; color:var(--color-muted); }
  .ds-input { block-size:52px; inline-size:100%; padding:0 16px; border:0; border-radius:14px;
    background:var(--color-fill); color:var(--color-ink); font:inherit; font-size:16px; }
  textarea.ds-input { block-size:auto; min-block-size:104px; padding:16px; }
  .ds-input::placeholder { color:var(--color-muted); }
  .ds-input[aria-invalid='true'] { box-shadow: inset 0 0 0 2px var(--color-err-line); }
  .ds-field-error { margin-top:6px; font-size:13px; color:var(--color-bad); }

  .ds-search { display:inline-flex; align-items:center; gap:8px; block-size:40px; padding:0 16px 0 12px;
    border-radius:999px; background:var(--color-fill); color:var(--color-muted); }
  .ds-search input { flex:1; min-inline-size:0; border:0; background:transparent; color:var(--color-ink);
    font:inherit; font-size:16px; outline:none; }
  .ds-search:focus-within { outline:3px solid var(--color-acc); outline-offset:2px; }

  /* mat-form-field.ds-field — appearance="fill", no <mat-label> (S4) */
  .ds-field .mat-mdc-text-field-wrapper { height:52px !important; background:var(--color-fill) !important;
    border-radius:14px !important; padding:0 16px !important; }
  .ds-field .mdc-line-ripple, .ds-field .mdc-floating-label { display:none !important; }
  .ds-field .mat-mdc-form-field-infix { padding:14px 0 !important; min-height:0 !important; }
  .ds-field input.mat-mdc-input-element { color:var(--color-ink) !important; font-size:16px !important;
    outline:none !important; }
  .ds-field.mat-focused .mat-mdc-text-field-wrapper:has(:focus-visible) { outline:3px solid var(--color-acc);
    outline-offset:2px; }
  .ds-field.mat-form-field-invalid .mat-mdc-text-field-wrapper {
    box-shadow: inset 0 0 0 2px var(--color-err-line) !important; }
  .ds-field .mat-mdc-form-field-error { color:var(--color-bad) !important; }
  /* the fill appearance's state layer (focus overlay) is hidden: it paints a translucent on-surface tint
     that is not a token value */
  .ds-field .mat-mdc-form-field-focus-overlay { display:none !important; }

  .ds-chip { display:inline-flex; align-items:center; gap:4px; padding:3px 10px; border-radius:999px;
    font-size:13px; font-weight:600; line-height:1.4; }
  .ds-chip .material-symbols-rounded { font-size:16px; }
  .ds-chip--justified { background:var(--color-good-soft); color:var(--color-good); }
  .ds-chip--pending   { background:var(--color-fill); color:var(--color-muted); }
  .ds-chip--dev       { background:var(--color-acc-soft); color:var(--color-acc-ink); }

  .ds-type-mark { display:inline-flex; align-items:center; gap:8px; font-size:14px; font-weight:500;
    color:var(--color-ink); }
  .ds-type-mark::before { content:''; inline-size:10px; block-size:10px; border-radius:3px; }
  .ds-type-mark--f::before  { background:var(--color-f); }
  .ds-type-mark--at::before { background:var(--color-at); }

  .ds-context-pill { display:inline-flex; align-items:center; gap:8px; block-size:44px; padding:0 14px;
    border:0; border-radius:999px; background:var(--color-fill); color:var(--color-ink); font:inherit;
    font-size:14px; font-weight:500; cursor:pointer; transition: background-color 120ms ease-out; }
  .ds-context-pill .material-symbols-rounded { font-size:20px; color:var(--color-muted); }
  .ds-context-pill:hover { background:var(--color-line); }

  .ds-card { background:var(--color-card); color:var(--color-ink); border-radius:22px; padding:24px;
    box-shadow:var(--shadow-card); }

  .ds-dialog .mat-mdc-dialog-surface { background:var(--color-card) !important; color:var(--color-ink) !important;
    border-radius:24px !important; box-shadow:var(--shadow-card) !important; }
  .ds-dialog .mat-mdc-dialog-title { font-size:19px !important; font-weight:600 !important;
    color:var(--color-ink) !important; }
  .ds-dialog .mat-mdc-dialog-content { color:var(--color-ink) !important; }
  .ds-dialog .mat-mdc-dialog-actions { justify-content:flex-end !important; gap:8px; padding:16px 24px 24px !important; }

  .ds-avatar { --ds-avatar-size:40px; display:inline-grid; place-items:center; inline-size:var(--ds-avatar-size);
    block-size:var(--ds-avatar-size); border-radius:50%; overflow:hidden; background:var(--color-acc-soft);
    color:var(--color-acc-ink); font-size:calc(var(--ds-avatar-size) * 0.4); font-weight:600; }
  .ds-avatar img { inline-size:100%; block-size:100%; object-fit:cover; }
}
```

Exact pixel values are those of the R tables; the block above is the shape, not a line count. The implementer
checks the real Material 22 class names (`mdc-floating-label`, `mat-mdc-form-field-focus-overlay`,
`mdc-line-ripple`) against the rendered DOM in the harness and adjusts selectors, not behaviour. Material 22's
dialog surface selector is `.mat-mdc-dialog-surface` (also selected by the legacy dark rule); `panelClass` lands on
the `cdk-overlay-pane`, which is an ancestor of the surface, so `.ds-dialog .mat-mdc-dialog-surface` matches.
The `.ds-avatar` custom property default is declared on the class, so an inline `style="--ds-avatar-size: 64px"`
wins (inline beats any stylesheet rule).

## Global rules (`src/styles.css`, `@layer base`)

```css
@layer base {
  :focus-visible { outline: 3px solid var(--color-acc); outline-offset: 2px; }
  .mat-mdc-form-field:not(.ds-field) :is(input, textarea, select, .mat-mdc-select):focus-visible { outline: none; }
  .ds-field :is(input, textarea, select, .mat-mdc-select):focus-visible { outline: none; }
}
@media (prefers-reduced-motion: reduce) {
  @layer base {
    *, ::before, ::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
  }
}
```

`:focus-visible` already excludes mouse clicks on buttons in Chromium (R8 h); text inputs match it on any focus,
which is the browser's intended behaviour for fields. Because the ring uses `var(--color-acc)`, it follows an
institution accent; F103's guard already keeps `acc` at ≥ 3:1 against `card` and `bg` in the active theme
(system accent: light 5.33:1 on `bg`, dark 6.03:1).

## `app-segmented`

```ts
// src/app/shared/utils/segmented.util.ts
export type SegmentedVariant = 'segmented' | 'tabs';
/** Index to focus and select after `key`, or null when the key is not handled or nothing moves. */
export function nextSegmentIndex(
  disabled: readonly boolean[],
  current: number,
  key: string,
  variant: SegmentedVariant,
): number | null;
/** Index that carries tabindex="0": the selected enabled option, else the first enabled one, else -1. */
export function tabStopIndex(disabled: readonly boolean[], selected: number): number;
```

`nextSegmentIndex` handles `ArrowRight`, `ArrowLeft`, `Home`, `End` in both variants and `ArrowDown`/`ArrowUp` only
in `segmented`; it walks in the key's direction with wrap-around, skipping disabled indexes; it returns `null` when
the result equals `current` (R4 j) or the key is not handled (R4 i, R5 e).

```ts
// src/app/shared/components/segmented/segmented.component.ts
export interface SegmentedOption<T> {
  value: T;
  label: string;
  icon?: string;
  disabled?: boolean;
  controls?: string; // tabs variant: id of the panel this tab shows
}

@Component({
  selector: 'app-segmented',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.ds-segmented--tabs]': "variant() === 'tabs'" },
  template: `
    <div class="ds-segmented" [attr.role]="variant() === 'tabs' ? 'tablist' : 'radiogroup'"
         [attr.aria-label]="ariaLabel()" (keydown)="onKeydown($event)">
      @for (option of options(); track $index; let i = $index) {
        <button #optionButton type="button" class="ds-segmented__option"
          [attr.role]="variant() === 'tabs' ? 'tab' : 'radio'"
          [attr.aria-checked]="variant() === 'tabs' ? null : i === selectedIndex()"
          [attr.aria-selected]="variant() === 'tabs' ? i === selectedIndex() : null"
          [attr.aria-controls]="variant() === 'tabs' ? (option.controls ?? null) : null"
          [attr.tabindex]="i === tabStop() ? 0 : -1"
          [disabled]="option.disabled ?? false"
          (click)="select(i)">
          @if (option.icon) { <span class="material-symbols-rounded" aria-hidden="true">{{ option.icon }}</span> }
          {{ option.label }}
        </button>
      }
    </div>`,
  styles: [`/* :host inline-flex; tabs host align-self:flex-start; .ds-segmented fill/pill/4px;
             option 40px, muted 500, transparent; [aria-checked=true],[aria-selected=true] card/ink/600/shadow-card;
             option:not(:disabled):hover ink; :disabled opacity .5; transition 120ms ease-out */`],
})
export class SegmentedComponent<T = string> {
  readonly options = input.required<readonly SegmentedOption<T>[]>();
  readonly value = model<T | null>(null);
  readonly ariaLabel = input.required<string>();
  readonly variant = input<SegmentedVariant>('segmented');

  protected readonly selectedIndex = computed(() => this.options().findIndex((o) => o.value === this.value()));
  protected readonly tabStop = computed(() => tabStopIndex(this.disabledFlags(), this.selectedIndex()));
  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('optionButton');

  protected select(index: number): void;      // no-op if disabled or already selected (R3 e)
  protected onKeydown(event: KeyboardEvent): void; // nextSegmentIndex → preventDefault, select, focus button
}
```

- Disabled options are real `disabled` buttons, so they leave the tab order and ignore clicks natively. A focused
  button is never disabled by the keyboard path because `nextSegmentIndex` skips disabled indexes.
- Space/Enter are native button activation → `click` → `select` (R4 h); `onKeydown` does not handle them.
- Styles are inline in the component (convention); they reference only `var(--color-*)` and `var(--shadow-card)`.
  The visible classes `ds-segmented*` exist only inside the component's emulated styles, so R11's compiled-stylesheet
  check does not list them; section 9 documents the component by its selector and inputs instead.
- Error paths: an empty `options` renders an empty group (no stop, nothing focusable); a `value` matching no option
  renders nothing selected and the first enabled option is the tab stop (R4 b). Nothing throws.

## Test harness

`tests/support/ds-harness.mjs` exports `openHarness({ theme = 'light', reducedMotion = 'no-preference' })` →
`{ page, close }`, plus `TOKEN_PROBE` helpers used by R10:

1. Compile `src/styles.css` with `postcss([tailwind()])` (same call as `tests/design_tokens_theme.test.mjs`),
   cached once per process.
2. Bundle `tests/support/ds-harness/main.ts` with esbuild, resolved from the real path of `@angular/build`
   (`createRequire(realpathSync('node_modules/@angular/build/package.json')).resolve('esbuild')`): `bundle: true`,
   `format: 'esm'`, `platform: 'browser'`, `tsconfigRaw: { compilerOptions: { experimentalDecorators: true,
   useDefineForClassFields: false } }`. `main.ts` imports `@angular/compiler` first (JIT; Material's partial
   declarations are linked at runtime by the JIT compiler) and calls `bootstrapApplication(HarnessComponent,
   { providers: [provideZonelessChangeDetection()] })`. Cached once per process.
3. Launch Chromium (`playwright`), `page.emulateMedia({ reducedMotion })`, `setContent` an HTML page with
   `data-theme` on `<html>`, the compiled CSS in a `<style>` and the bundle in a module `<script>`; wait for
   `[data-harness-ready]`.

`HarnessComponent` renders one `data-testid` per case: every `ds-btn` variant (enabled, `disabled`,
`aria-disabled`), icon buttons, a `ds-field` bound to a `FormControl('', Validators.required)` (plus one already
marked touched to show the error), `.ds-label` + `.ds-input` input/select/textarea (+ invalid), a `.ds-search`, two
`app-segmented` (A, B, C disabled, D; one per variant, one with nothing selected, one with B–D disabled), chips,
type marks, a context pill, a card, avatars (text, sized, image as a data URL), a `.spinner`, the legacy fixtures
of P1, plain `<button>`/`<a href>`/`[tabindex="0"]`, and a legacy outline `mat-form-field`. It exposes
`window.harness = { openDialog(ds: boolean): Promise<void>, closeDialog(): Promise<void>, events: unknown[] }`;
`valueChange` emissions are pushed to `events`.

R10's allowed set is built in the page: one probe element per token with `color: var(--color-<token>)` (and one
with `box-shadow: var(--shadow-card)`), read back with `getComputedStyle`, so the comparison is between browser
serialisations, not hex strings. Box-shadow colours are extracted with a regex over `rgb(...)`/`rgba(...)`.

P1: `tests/fixtures/ds-legacy-baseline.json` maps each legacy fixture and theme to its computed
`color`, `background-color`, `border-*`, `border-radius`, `padding`, `height`, `font-size`, `font-weight`,
`box-shadow`. T1 generates it with `DS_BASELINE=write node --test tests/ds_base_components.test.mjs` **before**
`ds.css` and the global rules exist; afterwards the test compares and never rewrites it unless that variable is set.

Every test file opens one harness per theme/media combination and closes it in `after`; run time is a few seconds
per file. Run: `node --test tests/ds_*.test.mjs`; full suite `timeout 580 node --test tests/*.test.mjs`; plus
`pnpm build`, `pnpm lint`, `pnpm format:check`.

## Section 9 "Uso" (docs/design-system.md)

Spanish, like the rest of the document. One subsection per group (Botones, Campos, Selector segmentado y
pestañas, Chips y marcas, Superficies, Foco y movimiento). Each entry: class or selector in backticks, a minimal
markup snippet, modifiers, the do-not-mix note for legacy classes (S22) and, for `app-segmented`, a table of its
inputs (`options`, `value`, `ariaLabel`, `variant`) and of `SegmentedOption` fields. R11 reads every backticked
token starting with `.ds-` or `ds-` in that section.

## Discarded alternatives

1. **Angular components for every base piece (`<app-button>`, `<app-chip>`, `<app-card>`).** Rejected: wrapping a
   native `<button>` in a component breaks `type`, `form`, `routerLink` and attribute pass-through and adds a
   host element that interferes with flex layouts; the description asks for classes, and only the segmented
   selector has behaviour that needs code.
2. **Restyle the legacy classes (`.card`, `.icon-btn`, `.badge-*`) in place.** Rejected: every unmigrated screen
   would change at once, which is what the screen-by-screen plan avoids, and the description asks for opt-in
   classes that do not clash.
3. **A dev-only route in the app plus a Playwright spec against the build.** Rejected: the e2e projects serve the
   production build, which must not include a catalog (owner decision 4), and the catalog itself belongs to
   feature 101.
4. **Add Vitest or esbuild as a direct devDependency now.** Rejected: the unit test framework is feature 73's
   decision; esbuild resolved through `@angular/build` gives the same capability with no new dependency.
5. **Write the `ds-*` rules unlayered with high specificity.** Rejected: every Material override would become a
   specificity race against the legacy `[data-theme='dark'] …` rules; a layered `!important` wins
   deterministically and only under the opt-in class.
6. **`mat-button-toggle-group` for the segmented selector.** Rejected: its DOM and focus model are Material's
   (`role="group"`/`aria-pressed`, no arrow-key selection), the pill shape needs deep overrides, and it cannot also
   serve as an ARIA tablist.
7. **`color-mix()` hover shades for primary.** Rejected: the result is not a token value (fails R10) and would
   need its own contrast check; `filter: brightness()` keeps the institution accent working with no new colour.

## Visual direction

Written against docs/design-system.md with the `frontend-design` skill loaded; the direction is already pinned by
the approved canvas, so the skill was used to keep the pieces quiet and avoid extra decoration (no gradients, no
per-card hover lifts, no all-caps labels), not to invent a new look.

- **Palette (token → usage):** primary `bg-acc text-on-acc`; soft `bg-fill text-ink` (hover `bg-line`); ghost
  `text-muted` (hover `bg-fill text-ink`); danger `bg-bad text-card` (hover `bg-err-ink`); fields `bg-fill text-ink`,
  label `text-muted`, invalid inset `err-line`, error text `text-bad`; chips `bg-good-soft text-good`,
  `bg-fill text-muted`, `bg-acc-soft text-acc-ink`; type mark square `bg-f` / `bg-at` with `text-ink`; card and
  dialog `bg-card text-ink shadow-card`; avatar `bg-acc-soft text-acc-ink`; focus ring `acc`. Same names in dark,
  with the section 2 dark values.
- **Type:** IBM Plex Sans throughout (inherited). Buttons 15px (600 primary, 500 others); field text 16px; labels
  14px/600; chips 13px/600; type mark and context pill 14px/500; dialog title 19px/600; sentence case everywhere.
- **Shape:** pills (999px) for buttons, chips, search, context pill and the segmented container; 14px fields;
  22px card; 24px dialog; 3px type-mark square; circles for icon buttons and avatars.
- **Layout per breakpoint:** the classes are size-stable across breakpoints. Mobile full-width actions are the
  consumer's job (`w-full` utility on a `ds-btn` works because utilities are `!important`). Tabs align to the start
  and never stretch; the segmented selector sizes to its content.
- **Interaction states:** hover as in the palette line (S5); keyboard focus = 3px `acc` ring, 2px offset (on the
  container for `ds-field` and `ds-search`); selected segmented option = `card` surface, 600, `shadow-card`;
  disabled = 50% opacity, `not-allowed`, no hover; invalid field = 2px inset `err-line`.
- **Motion:** one — 120ms `ease-out` on background/colour/filter of buttons, icon buttons, context pill and
  segmented options. Reduced motion collapses it (and every other animation) to 0.01ms.
- **UI copy:** "En desarrollo" (dev chip, used by consumers), "Justificada", "Pendiente", "Falta", "Atraso" appear
  only in the harness and in section 9 examples; this feature adds no string to any screen.
