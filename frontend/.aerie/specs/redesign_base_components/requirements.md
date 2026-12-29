# Requirements — redesign_base_components

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Feature description (recorded with the feature, labelled as such):

> Parte 2 de la división de 102. Clases opt-in ds-* (sin chocar con .card, .icon-btn, .badge-* legados): botones primary/soft/ghost/icon/danger, mat-form-field.ds-field + campo nativo + buscador pill, app-segmented standalone (radiogroup, flechas) reutilizado para tabs, chip de estado / marca de tipo / pill de contexto / chip 'En desarrollo', card / panel de dialog / avatar de iniciales; :focus-visible global; prefers-reduced-motion. Sección 9 'Uso' en docs/design-system.md documenta cada clase e input.

Acceptance (recorded): base components of section 5 available and documented; visible focus on every interactive
component; only F0a (feature 103) tokens, no loose colours. Out of scope: content, fields or actions that are not in
the approved canvas option.

Owner decision applied (progress/explore_redesign_decisions.md, 2026-12-12, item 5): segmented-selector tabs are
opt-in per screen; until a screen migrates, `mat-tab-group` keeps its current shape.

## Assumptions

- S1: No screen is migrated. Nothing in `src/app/features/` or `src/app/shared/layout/` changes; the `ds-*` classes
  and `app-segmented` have no consumer in this feature. The only changes that reach existing screens are the two
  global rules the description asks for (`:focus-visible`, `prefers-reduced-motion`, R8/R9).
- S2: Class names use the `ds-` prefix with BEM-style modifiers: `ds-btn` + `ds-btn--primary|soft|ghost|danger`,
  `ds-btn--lg` (54px, login), `ds-icon-btn` (+ `ds-icon-btn--sm` 40px for desktop tables), `ds-field`
  (on `mat-form-field`), `ds-label`, `ds-input` (native `input`/`select`/`textarea`), `ds-field-error`,
  `ds-search`, `ds-chip` + `ds-chip--justified|pending|dev`, `ds-type-mark` + `ds-type-mark--f|at`,
  `ds-context-pill`, `ds-card`, `ds-dialog` (MatDialog `panelClass`), `ds-avatar`.
- S3: The button classes style native `<button>` and `<a>` elements. Angular Material buttons (`mat-flat-button`,
  `mat-stroked-button`, ...) are not restyled; their current global overrides stay.
- S4: `mat-form-field.ds-field` is used with `appearance="fill"` and without `<mat-label>`: the label is a
  `.ds-label` element placed above the field (section 5: "etiqueta arriba"). Material's floating label and bottom
  line ripple are hidden inside `.ds-field`. `mat-error`/`mat-hint` keep working and sit under the field.
- S5: Hover colours. The design system defines no hover tokens, so hover only re-uses existing tokens: primary
  darkens with `filter: brightness(0.92)` in light and lightens with `brightness(1.1)` in dark (keeps working on an
  institution accent, which only overrides `--color-acc`); soft goes to `line`; ghost and icon buttons get a `fill`
  background and `ink` text; danger goes to `err_ink`. Disabled controls use `opacity: 0.5`, `cursor: not-allowed`
  and show no hover change.
- S6: Danger button: background `bad`, text `card` (white in light, `#1E2733` in dark). `on_acc` is not used for
  it because an institution accent can override `on_acc` (feature 103) and the danger button must not change with
  it. Computed: light 6.15:1, dark 6.20:1; hover on `err_ink`: 7.97:1 and 8.89:1.
- S7: Sizes the doc leaves open: button text 15px/600 (primary) and 15px/500 (soft, ghost, danger); icon inside a
  button 20px; icon button 44px default, 40px with `ds-icon-btn--sm`; context pill 44px tall (section 3 minimum
  touch area); search box 40px (section 5 is explicit, so it wins over the 44px rule); segmented options 40px tall
  inside the 4px-padded container (48px total).
- S8: "Chip 'En desarrollo'": `acc_soft` background, `acc_ink` text, no icon. Red and amber are reserved
  (section 2), and `fill`/`muted` is already "Pendiente", so the accent pair is the only free one.
- S9: Type mark text ("Falta", "Atraso") is `ink`, 14px/500; only the 10px square carries `F` or `AT`
  (section 2: texts never use the chart mark colour).
- S10: Status chip icons are provided by the consumer as a `material-symbols-rounded` span inside the chip
  (`check_circle` with `icon-filled` for Justificada, `schedule` for Pendiente); the chip styles the icon at 16px and
  `aria-hidden` is the consumer's markup. The chip classes do not inject the icon.
- S11: The avatar shows whatever the consumer puts inside: 1–2 initials as text, or an `<img>` (the Profile preset)
  that fills the circle. Computing initials is the consumer's job. Default size 40px, overridable with the custom
  property `--ds-avatar-size`; text is 40% of the size, 600.
- S12: Dialog panel: `panelClass: 'ds-dialog'` gives the Material surface `card`/`ink`, radius 24px and
  `--shadow-card`; title 19px/600; actions right-aligned with an 8px gap. The scrim (velo) keeps Material's default
  backdrop: there is no scrim token, and adding one is a design-system change, not this feature.
- S13: `app-segmented` API: `options` (required, `{ value, label, icon?, disabled?, controls? }[]`), `value`
  (two-way `model`), `ariaLabel` (required, the group's accessible name), `variant` (`'segmented'` default or
  `'tabs'`). Values are compared with `===`. Selecting the already-selected option emits nothing.
- S14: The `tabs` variant uses the ARIA tabs pattern (`role="tablist"`/`"tab"`, `aria-selected`, `aria-controls`
  from the option's `controls`) instead of `radiogroup`, because a screen reader must announce tabs as tabs. Same
  look and same keyboard model except that Up/Down do nothing (horizontal tablist). Activation is automatic: moving
  with the arrows selects, as in the radiogroup.
- S15: Keyboard model (both variants): the selected option is the only one in the tab order (roving `tabindex`;
  with nothing selected, the first enabled option); arrows move focus and select, skipping disabled options and
  wrapping at the ends; Home/End go to the first/last enabled option; Space and Enter on a focused option select it
  (native `<button>`).
- S16: Global `:focus-visible` ring is `outline: 3px solid var(--color-acc); outline-offset: 2px` on every focusable
  element, in a CSS layer. Consequences: (a) existing templates that remove the outline explicitly
  (`outline: none`, `focus:outline-none`; 2 files today) keep doing so until their screen migrates; (b) inputs,
  selects and textareas inside a legacy `mat-form-field` are excluded, because the field already shows focus with
  its outline colour and a ring inside it would double up; (c) in `.ds-field` and `.ds-search` the ring is drawn on
  the field's container, not on the inner input.
- S17: `prefers-reduced-motion: reduce` sets every `animation-duration` and `transition-duration` to `0.01ms`
  (`!important`), `animation-iteration-count: 1` and `scroll-behavior: auto`, globally. 0.01ms instead of 0s keeps
  `animationend`/`transitionend` firing, which Material's dialog and other overlays wait for. Visible consequence:
  the legacy `.spinner` and Material progress spinners stop rotating and show a static ring for users with that
  setting.
- S18: The only motion the base components add is a 120ms `ease-out` colour/background transition on buttons, icon
  buttons, the context pill and segmented options (it answers hover and selection). No entrance or decorative
  animation.
- S19: "No loose colours" is verified on the rendered result: every colour a base component computes, in both
  themes and in its rest, hover, focus, selected, invalid and disabled states, equals the computed value of one
  F103 token (`--color-*`, `--shadow-card`) or is transparent. It is not a scan of the source text.
- S20: Section 9 "Uso" of `docs/design-system.md` is written in Spanish like the rest of the document: one entry per
  class or component with its markup, modifiers and, for `app-segmented`, its inputs. Its check (R11) compares the
  `ds-*` class names the doc lists with the `ds-*` classes present in the compiled stylesheet, both ways.
- S21: Tests render the components in headless Chromium (Playwright, already installed) from a test harness:
  `src/styles.css` compiled with the project's PostCSS + Tailwind, plus a small Angular host bundled with esbuild in
  JIT mode. esbuild is resolved through `@angular/build`, which already depends on it, so no dependency is added;
  the unit test framework stays the decision of feature 73. If that harness cannot render Material or
  `app-segmented`, the implementer stops and reports it instead of falling back to source-text checks.
- S22: The legacy classes are not renamed, removed or restyled; the `ds-*` rules do not select `.card`,
  `.icon-btn`, `.badge-*` or any other legacy class (P1).

## R1 — Buttons

The system SHALL style `button`/`a` elements carrying `ds-btn` + a variant, and `ds-icon-btn`, as in section 5
(pill radius, 20px horizontal padding, variant colours from tokens), in both themes.

| Case | Element / state                                       | Expected (computed)                                                                  |
| ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| a    | `ds-btn ds-btn--primary`                              | height 44px, radius ≥ 22px, bg = `acc`, text = `on_acc`, weight 600, 15px            |
| b    | `ds-btn ds-btn--primary ds-btn--lg`                   | height 54px                                                                          |
| c    | `ds-btn ds-btn--soft`                                 | bg = `fill`, text = `ink`, weight 500                                                |
| d    | `ds-btn ds-btn--ghost`                                | bg transparent, text = `muted`                                                       |
| e    | `ds-btn ds-btn--danger`                               | bg = `bad`, text = `card`                                                            |
| f    | `ds-icon-btn` / `ds-icon-btn ds-icon-btn--sm`         | 44×44px / 40×40px circle, bg transparent, icon colour = `muted`                      |
| g    | hover on soft / ghost / icon / danger                 | soft bg = `line`; ghost and icon bg = `fill`, text = `ink`; danger bg = `err_ink`    |
| h    | hover on primary                                      | bg still = `acc`; `filter` is `brightness(0.92)` light, `brightness(1.1)` dark       |
| i    | `disabled` attribute or `aria-disabled="true"`, hover | opacity 0.5, `cursor: not-allowed`, colours equal to the rest state                  |
| j    | `--color-acc` overridden inline on `<html>` (institution accent) | primary bg = the override value                                           |

## R2 — Form fields and search box

The system SHALL give `mat-form-field.ds-field`, native `.ds-input` fields and the `.ds-search` box the section 5
field look, including the invalid state.

| Case | Element / state                                        | Expected (computed)                                                                       |
| ---- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| a    | `mat-form-field.ds-field` (fill, with `matInput`)      | text-field wrapper height 52px, bg = `fill`, radius 14px, no visible border or line ripple |
| b    | its input                                              | 16px, colour = `ink`; Material floating label not displayed                               |
| c    | `ds-field` invalid (touched + `Validators.required`)   | wrapper `box-shadow` = inset 0 0 0 2px `err_line`; `mat-error` colour = `bad`             |
| d    | `.ds-label` above a field                              | 14px, 600, colour = `muted`, 6px bottom margin                                            |
| e    | `input.ds-input`, `select.ds-input`                    | height 52px, bg = `fill`, border width 0, radius 14px, 16px, colour = `ink`, padding 16px |
| f    | `textarea.ds-input`                                    | min-height 104px, same colours/radius/padding as e                                        |
| g    | `.ds-input[aria-invalid="true"]`                       | `box-shadow` = inset 0 0 0 2px `err_line`                                                 |
| h    | `.ds-field-error`                                      | 13px, colour = `bad`                                                                      |
| i    | `.ds-search` (label wrapping icon + input)             | height 40px, bg = `fill`, pill radius, icon first and colour = `muted`, input bg transparent |
| j    | a legacy `mat-form-field appearance="outline"` without `ds-field` | unchanged (P1)                                                                 |

## R3 — Segmented selector: semantics and selection

The system SHALL provide a standalone `app-segmented` component that renders its `options` as a single-choice
group with the section 5 look and two-way binds the selected `value`.

| Case | Situation                                   | Expected                                                                                    |
| ---- | ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| a    | rendered, default variant                   | container `role="radiogroup"` with `aria-label` = `ariaLabel`; one `button role="radio"` per option, in order, with its label |
| b    | `value` equals option 2                     | option 2 `aria-checked="true"`, the others `"false"`                                        |
| c    | look                                        | container bg = `fill`, pill radius, padding 4px; selected option bg = `card`, weight 600, `box-shadow` = `--shadow-card`; others transparent, weight 500, colour `muted` |
| d    | click on an unselected enabled option       | `value` becomes its value; `valueChange` emits once; `aria-checked` moves                   |
| e    | click on the selected option                | nothing emitted                                                                             |
| f    | option with `disabled: true`                | `disabled` attribute set; click changes nothing; opacity 0.5                                |
| g    | option with `icon`                          | a `material-symbols-rounded` span with `aria-hidden="true"` before the label                |

## R4 — Segmented selector: keyboard

WHEN an option of `app-segmented` has focus and a navigation key is pressed, the system SHALL move focus and the
selection as below (S15).

| Case | Situation (options A, B, C, D; C disabled)      | Key                         | Expected focus + selection |
| ---- | ----------------------------------------------- | --------------------------- | -------------------------- |
| a    | B selected, Tab into the group                  | Tab                         | focus on B (only B has `tabindex="0"`, the rest `-1`) |
| b    | nothing selected, Tab into the group            | Tab                         | focus on A, nothing selected |
| c    | focus on A                                      | ArrowRight / ArrowDown      | B                          |
| d    | focus on B                                      | ArrowRight                  | D (C skipped)              |
| e    | focus on D                                      | ArrowRight                  | A (wraps)                  |
| f    | focus on A                                      | ArrowLeft / ArrowUp         | D (wraps)                  |
| g    | focus on D                                      | Home / End                  | A / D                      |
| h    | focus on an unselected option (after Tab-in with nothing selected) | Space / Enter | that option selected |
| i    | any other key (e.g. `a`)                        | `a`                         | nothing changes            |
| j    | B, C and D disabled, A selected and focused     | ArrowRight                  | A stays focused and selected, nothing emitted |

## R5 — Segmented selector as tabs

WHERE `app-segmented` has `variant="tabs"`, the system SHALL render it with the ARIA tabs pattern and the same
look, aligned to the start of its flex container.

| Case | Situation                                   | Expected                                                                       |
| ---- | ------------------------------------------- | ------------------------------------------------------------------------------ |
| a    | rendered                                    | container `role="tablist"` + `aria-label`; options `role="tab"` with `aria-selected`, no `aria-checked` |
| b    | option has `controls: 'panel-x'`            | that tab has `aria-controls="panel-x"`                                         |
| c    | placed in a `flex-direction: column` parent 600px wide | host `align-self` = `flex-start`; its width is the width of its options, less than 600px |
| d    | ArrowRight / ArrowLeft / Home / End         | same as R4 c–g                                                                 |
| e    | ArrowDown / ArrowUp                         | nothing changes                                                                |
| f    | look                                        | identical computed colours, radius and padding to the default variant (R3 c)   |

## R6 — Chips and marks

The system SHALL style the status chip, type mark, context pill and "En desarrollo" chip as section 5 describes.

| Case | Element                                    | Expected (computed)                                                                       |
| ---- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| a    | `ds-chip`                                  | inline-flex, padding 3px 10px, pill radius, 13px, 600, 4px gap; an inner icon is 16px      |
| b    | `ds-chip ds-chip--justified`               | bg = `good_soft`, text and icon = `good`                                                  |
| c    | `ds-chip ds-chip--pending`                 | bg = `fill`, text and icon = `muted`                                                      |
| d    | `ds-chip ds-chip--dev` with text "En desarrollo" | bg = `acc_soft`, text = `acc_ink`                                                   |
| e    | `ds-type-mark ds-type-mark--f` with text "Falta" | a 10×10px square (`::before`), radius 3px, bg = `F`; text colour = `ink`, 14px, 500 |
| f    | `ds-type-mark ds-type-mark--at` with text "Atraso" | square bg = `AT`; text colour = `ink`                                             |
| g    | `button.ds-context-pill` (icon + text + `expand_more` icon) | height 44px, bg = `fill`, pill radius, text = `ink` 14px 500, both icons = `muted`; hover bg = `line` |

## R7 — Card, dialog panel and avatar

The system SHALL style surfaces as section 5 describes.

| Case | Element                                                  | Expected (computed)                                                       |
| ---- | -------------------------------------------------------- | ------------------------------------------------------------------------- |
| a    | `ds-card`                                                | bg = `card`, colour = `ink`, radius 22px, padding 24px, shadow = `--shadow-card` (none in dark) |
| b    | MatDialog opened with `panelClass: 'ds-dialog'`          | `.mat-mdc-dialog-surface` bg = `card`, colour = `ink`, radius 24px        |
| c    | its `mat-dialog-title`                                   | 19px, 600, colour = `ink`                                                 |
| d    | its `mat-dialog-actions`                                 | `justify-content: flex-end`, gap 8px                                      |
| e    | a MatDialog opened without `ds-dialog`                   | unchanged (P1)                                                            |
| f    | `ds-avatar` containing "RA"                              | 40×40px circle, bg = `acc_soft`, text = `acc_ink`, 600, 16px              |
| g    | `ds-avatar` with `style="--ds-avatar-size: 64px"`        | 64×64px, text 25.6px                                                      |
| h    | `ds-avatar` containing an `<img>`                        | the image is 100% × 100%, `object-fit: cover`, clipped to the circle      |

## R8 — Visible focus

WHEN an interactive element receives keyboard focus, the system SHALL draw `outline: 3px solid` `acc` with a 2px
offset on it, in both themes (S16).

| Case | Element focused by keyboard (Tab / arrows)                         | Expected                                                           |
| ---- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| a    | every `ds-btn` variant, `ds-icon-btn`, `ds-context-pill`           | outline 3px solid, colour = `acc`, offset 2px                      |
| b    | a segmented option (default and tabs variant)                      | same as a                                                          |
| c    | `.ds-input` (input, select, textarea)                              | same as a                                                          |
| d    | input inside `.ds-search`                                          | the `.ds-search` container shows the ring; the input has no outline |
| e    | input inside `mat-form-field.ds-field`                             | the text-field wrapper shows the ring; the input has no outline    |
| f    | a plain `<button>`, `<a href>` and `[tabindex="0"]` with no `ds-*` class | same as a (global rule)                                      |
| g    | input inside a legacy `mat-form-field` (no `ds-field`)             | no outline on the input (S16 b)                                    |
| h    | a `ds-btn` clicked with the mouse                                  | no outline                                                         |

## R9 — Reduced motion

WHILE the user prefers reduced motion, the system SHALL reduce every animation and transition to 0.01ms
(S17); otherwise the base components keep their single 120ms colour transition (S18).

| Case | Media `prefers-reduced-motion`  | Element                                       | Expected (computed)                                     |
| ---- | ------------------------------- | --------------------------------------------- | ------------------------------------------------------- |
| a    | `no-preference`                 | `ds-btn`, `ds-icon-btn`, `ds-context-pill`, segmented option | `transition-duration` 0.12s, `transition-timing-function` ease-out |
| b    | `reduce`                        | the same elements                             | `transition-duration` ≤ 0.01ms                          |
| c    | `reduce`                        | an element with a legacy infinite animation (`.spinner`) | `animation-duration` ≤ 0.01ms, `animation-iteration-count` 1 |
| d    | `reduce`                        | MatDialog with `ds-dialog`                    | opens and closes (the `afterClosed` promise resolves)   |

## R10 — Token-only colours

The system SHALL compute every colour of the base components from F103 tokens (S19).

| Case | Scope                                                                                     | Expected                                                         |
| ---- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| a    | every element of the R1–R7 fixtures (for `ds-field`: wrapper, input, `mat-error`), light, rest state | `color`, `background-color`, visible border colours, `outline-color` (when an outline is drawn) and every `box-shadow` colour equal the computed value of a `--color-*` token or `--shadow-card`, or are transparent |
| b    | same, dark theme                                                                          | same rule against the dark token values                          |
| c    | hover, keyboard focus, selected, invalid and disabled states of R1–R8, both themes        | same rule                                                        |
| d    | a deliberately loose colour injected on one fixture by the test                           | the check fails naming the element, the property and the value   |

## R11 — Usage documentation

The system SHALL document in `docs/design-system.md`, section 9 "Uso", every `ds-*` class with its markup and
modifiers, and `app-segmented` with each of its inputs (S20).

| Case | Check                                                                          | Expected                              |
| ---- | ------------------------------------------------------------------------------ | ------------------------------------- |
| a    | every `ds-*` class name in the compiled stylesheet                             | listed in section 9                   |
| b    | every `ds-*` class name listed in section 9                                    | present in the compiled stylesheet    |
| c    | section 9 entry for `app-segmented`                                            | names `options`, `value`, `ariaLabel`, `variant` |

## P1 — Legacy classes and Material defaults stay as they are

Elements with the legacy `.card`, `.card-header`, `.card-title`, `.icon-btn`, `.icon-btn-danger`, `.icon-btn-muted`,
`.badge-F`, `.badge-AT`, `.badge-J`, `.badge-info`, `.badge-gray`, a legacy `mat-form-field appearance="outline"`
and a MatDialog without `ds-dialog` compute, in both themes and at rest, the same styles as before this feature
(baseline captured from the unchanged stylesheet in T1). An element with both a `ds-*` and a legacy class is not
part of this check; mixing them is not supported.
