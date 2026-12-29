# Requirements — redesign_tokens_theme

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Feature description (recorded with the feature, labelled as such):

> Parte 1 de la división de redesign_visual_foundation (102). Tokens de docs/design-system.md sección 2 como variables CSS en claro y [data-theme=dark], expuestos en Tailwind @theme; ThemeService usa data-theme; test de contraste AA de los pares de la sección 2; @fontsource/ibm-plex-sans reemplaza Inter/Nunito (63 literales a var(--font-sans)); material-symbols reemplaza material-icons; variables --mat-sys-* mapeadas a los tokens. Puente: las variables Cuaderno (--page-bg, --paper, --ink, ...) pasan a ser alias de los tokens nuevos. Los 26 hex de Tailwind v3 se mantienen. Cuaderno (chapter-header, sellos, .stamp, .ledger-card) se reemplaza, no se borra.

Owner decisions applied (progress/explore_redesign_decisions.md, 2026-12-12): (1) Cuaderno variables become aliases
of the new tokens, so unmigrated screens take the new palette and the dark theme now; (2) `applyInstitutionColors`
overrides the `acc` token behind a contrast guard — pick the light/dark on-accent text that meets AA, else fall back
to the system accent. Amended by the owner on 2026-12-12 (spec review): (3) the guard also requires the institution
colour to reach 3:1 against `card` and `bg` of the active theme and re-evaluates on every theme toggle; (4) the
institution secondary colour is kept as the gradient end stop `--accent-2` when it passes the same on-accent check.

## Assumptions

- S1: Token names follow design-system section 8 (`--color-<token>`), lowercased with `_` turned into `-`: `acc_soft` → `--color-acc-soft`, `F` → `--color-f`, `F_soft` → `--color-f-soft`, `AT_ink` → `--color-at-ink`, `bad`/`err_line` → `--color-bad`/`--color-err-line`. `shadow` goes to Tailwind's shadow namespace as `--shadow-card` (the doc says "expuestas también en la configuración de Tailwind", so utilities become `bg-card`, `text-ink`, `bg-f-soft`, `shadow-card`).
- S2: The "pairs of section 2" checked for AA are the foreground/background combinations the "Uso" column and section 5 describe (22 text pairs at 4.5:1, 7 graphic pairs at 3:1, listed in R4). Section 2 does not enumerate them; I derived them. All 29 already pass numerically in both themes (lowest: light `good` on `good_soft` 4.57:1, light `AT` on `bg` 3.05:1).
- S3: The dark theme is selected only by the existing toggle and its `localStorage` key `darkMode`; `prefers-color-scheme` is not followed (the description says "ThemeService usa data-theme", nothing about the OS setting).
- S4: The `html.dark` class is removed, not kept beside `data-theme` (the description says "ThemeService usa data-theme"). Every `html.dark` selector moves to `[data-theme='dark']`; no component uses the Tailwind `dark:` variant today, and the variant is re-pointed at `data-theme` for later features.
- S5: The guard has two conditions (owner decisions 2 and 3): (1) `#FFFFFF` or `#0F1A2E` reaches 4.5:1 on the institution primary (text on `acc`), AND (2) the primary itself reaches at least 3:1 against both `card` and `bg` of the **active** theme (accent used as foreground: links, focus ring, outlines). Thresholds are inclusive (`>=`). Because (2) depends on the theme, the guard runs on every theme toggle as well as on every institution change, with the last primary/secondary passed in; the same institution can be accepted in light and rejected in dark (R9). The surface values are light `card #FFFFFF`/`bg #F3F5F8`, dark `card #1E2733`/`bg #151C26` (design-system section 2). `acc-soft`/`acc-ink` keep the system blue even when an institution colour is active.
- S6: The institution **secondary** colour is kept (owner decision 4). It is only the end stop of `linear-gradient(var(--accent), var(--accent-2))` (seal-avatar, layout, student-detail-dialog, student-history-dialog, admin.component at 135deg; home banner at 90deg). The guard sets `--accent-2` to the secondary only when the primary was accepted, the secondary is a valid hex (S7 rule), and the on-accent chosen for the primary also reaches 4.5:1 on the secondary (text sits on the whole gradient); otherwise it removes the `--accent-2` override. The secondary is not checked against `card`/`bg` (it is never a foreground). The bridge default of `--accent-2` changes from `var(--color-acc-ink)` to `var(--color-acc)` (flat gradient): with `acc-ink`, an institution primary accepted in dark with white text (e.g. `#E11D48`, R9 e) and a rejected secondary would end the gradient on dark `acc-ink #B9CCFB`, where `#FFFFFF` reaches only 1.60:1; with `acc`, the end stop is always the colour the on-accent was chosen for. The visible cost is that the system accent's gradient becomes a solid `acc`. The hard-coded `color: white` on those gradients is not migrated here (S14). The secondary stays stored and editable in Admin (no backend or Admin change).
- S7: An institution colour that is not `#RGB` or `#RRGGBB` (case-insensitive) is treated like "no institution colour": the system accent applies.
- S8: Cuaderno variables map as in R8's table. `--ink-soft` and `--muted-strong` collapse onto `ink` and `muted` (the new palette has no intermediate step); the radius scale (`--radius-sm/md/lg`) is not a colour and stays untouched (shapes belong to 104).
- S9: "Fonts and icons served from the bundle" means no `fonts.googleapis.com`/`fonts.gstatic.com` reference anywhere in `src/`, and the families come from `@fontsource/ibm-plex-sans` (400/500/600/700) and `material-symbols` (Rounded) imported in `src/styles.css`. `@fontsource/inter`, `@fontsource/nunito` and `material-icons` are removed from `package.json`.
- S10: The "63 literals" of the description are every font declaration in `src/` that names Nunito or Inter (I count 72 lines today, including the Material `--mat-*-font` tokens in `styles.css`); all of them become `var(--font-sans)`. Comments that mention the old fonts are not declarations and may stay.
- S11: Material icon ligatures are rendered with Material Symbols Rounded at weight 400, `FILL 0` by default; a `.icon-filled` helper sets `FILL 1`, but applying it to the active menu item and status icons belongs to 104 (base components).
- S12: `--mat-sys-*` covers colour roles only (R7 table). Material typography/shape system tokens are not defined here; Material text inherits `var(--font-sans)` from `body`. The Material prebuilt theme stays un-imported (styles.css explains why).
- S13: The PWA `<meta name="theme-color">` and `manifest.webmanifest` colours are not changed in this feature.
- S14: Hard-coded hex values inside existing Material overrides and components (`#e2e8f0`, `#cbd5e1`, `#15803d`, `.stamp` colours, ...) are not migrated here; screen features (F2+) and 104 remove them.

## R1 — Design tokens in both themes

The system SHALL define every colour token of docs/design-system.md section 2 as a CSS custom property, with the
light value on the document root and the dark value under `[data-theme='dark']`, using exactly the hex values of
the section 2 tables.

| Case | Check                                                                                 | Expected                                                                  |
| ---- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| a    | the 10 base colour tokens (`bg` … `on_acc`), light                                     | each `--color-<token>` equals the "Claro" hex                             |
| b    | the 10 base colour tokens, dark                                                        | each equals the "Oscuro" hex                                              |
| c    | the 13 semantic tokens (`F` … `err_ink`, `bad` and `err_line` separately), light       | each equals the "Claro" hex                                               |
| d    | the 13 semantic tokens, dark                                                           | each equals the "Oscuro" hex                                              |
| e    | `--shadow-card`                                                                        | light `0 1px 2px rgba(26,36,51,.05)`, dark `none`                         |
| f    | the dark block                                                                         | declares every token of case a–e (no token falls through to its light value) |

## R2 — Tokens exposed as Tailwind utilities

The system SHALL expose the R1 tokens in the Tailwind `@theme` (emitted even when no utility uses them), so that
utilities such as `bg-card`, `text-ink`, `bg-f-soft`, `text-at-ink`, `border-line` and `shadow-card` compile to
`var(--color-…)`/`var(--shadow-card)` and follow the active theme.

| Case | Check                                                                 | Expected                                                     |
| ---- | --------------------------------------------------------------------- | ------------------------------------------------------------ |
| a    | `@theme` block of `src/styles.css`                                    | contains every `--color-<token>` of R1 and `--shadow-card`  |
| b    | production build CSS                                                  | contains a `--color-<token>` declaration for every R1 token |
| c    | `--font-sans` in `@theme`                                             | `'IBM Plex Sans', sans-serif`                                |

## R3 — Theme selected by `data-theme`

WHEN the theme is set (at boot from `localStorage.darkMode`, before first paint, and on every toggle), the system
SHALL set `data-theme="dark"` or `data-theme="light"` on `<html>` and SHALL NOT use the `dark` class.

| Case | Situation                                   | Expected                                                                 |
| ---- | ------------------------------------------- | ------------------------------------------------------------------------ |
| a    | `darkMode` = `'true'` at load               | inline script in `index.html` sets `data-theme="dark"` before Angular boots |
| b    | `darkMode` absent or `'false'` at load      | `data-theme="light"` (index.html script, then ThemeService constructor)   |
| c    | `toggle()` from light                       | `data-theme="dark"`, `darkMode` = `'true'`                               |
| d    | `toggle()` from dark                        | `data-theme="light"`, `darkMode` = `'false'`                             |
| e    | any source in `src/`                        | no `html.dark` selector, no `classList` use of `'dark'`                  |
| f    | Tailwind `dark:` variant                    | defined with `@custom-variant` on `[data-theme='dark']`                  |

## R4 — AA contrast of the section 2 pairs

The system SHALL keep every pair below at or above its WCAG 2.1 threshold in both themes, verified by an automated
test that reads the token values from `src/styles.css` (not from a copy in the test).

| Case | Pairs (foreground on background)                                                                                                                                                                                                                                                                                                       | Threshold |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| a    | ink/bg, ink/card, ink/fill, muted/bg, muted/card, muted/fill, acc/card, acc/bg, acc_ink/acc_soft, acc_ink/card, on_acc/acc, F_ink/F_soft, F_ink/card, AT_ink/AT_soft, AT_ink/card, good/good_soft, good/card, warn/card, warn/bg, bad/card, bad/bg, err_ink/err_bg — light                                                     | 4.5:1     |
| b    | the same 22 pairs — dark                                                                                                                                                                                                                                                                                                              | 4.5:1     |
| c    | F/card, F/bg, AT/card, AT/bg, acc/card, err_line/fill, good/card — light                                                                                                                                                                                                                                                              | 3:1       |
| d    | the same 7 pairs — dark                                                                                                                                                                                                                                                                                                               | 3:1       |
| e    | a token value missing from styles.css for a pair                                                                                                                                                                                                                                                                                      | test fails naming the token (never skipped) |

## R5 — IBM Plex Sans from the bundle

The system SHALL render all text in IBM Plex Sans (400, 500, 600, 700) loaded from `@fontsource/ibm-plex-sans`,
with every font declaration in `src/` pointing at `var(--font-sans)`.

| Case | Check                                                                                             | Expected                                     |
| ---- | ------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| a    | `src/styles.css` imports                                                                          | `@fontsource/ibm-plex-sans/{400,500,600,700}.css`, no `@fontsource/nunito`/`inter` |
| b    | every `font-family:`, `font:` and `--*-font:` declaration in `src/` (comments stripped)            | names neither `Nunito` nor `Inter`           |
| c    | `body` font-family                                                                                | `var(--font-sans)`                           |
| d    | `package.json` dependencies                                                                        | has `@fontsource/ibm-plex-sans`; no `@fontsource/inter`, `@fontsource/nunito` |
| e    | `src/` (html, ts, css)                                                                             | no `fonts.googleapis.com` / `fonts.gstatic.com` |

## R6 — Material Symbols Rounded from the bundle

The system SHALL render every `mat-icon` ligature with Material Symbols Rounded (weight 400, unfilled by default)
loaded from the `material-symbols` package.

| Case | Check                                                                                  | Expected                                                                  |
| ---- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| a    | `src/styles.css` imports                                                               | `material-symbols/rounded.css`; no `material-icons/...`                   |
| b    | `main.ts` default font set class                                                       | `material-symbols-rounded`                                                |
| c    | explicit `material-icons-round` classes in `src/`                                       | none left (replaced by `material-symbols-rounded`)                        |
| d    | default `font-variation-settings` of `.material-symbols-rounded`                       | `'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24`; `.icon-filled` sets `'FILL' 1` |
| e    | every static ligature in `src/` (`<mat-icon …>name</mat-icon>` and `icon: 'name'` in `core/nav-items.ts`) | exists in the name list shipped by `material-symbols`               |
| f    | `package.json` dependencies                                                             | has `material-symbols`; no `material-icons`                               |

## R7 — Material system colour roles mapped to tokens

The system SHALL define the Material `--mat-sys-*` colour roles below as `var(--color-…)` references, so Material
components follow both themes and the institution accent.

| Case | `--mat-sys-*` role(s)                                                            | Token          |
| ---- | -------------------------------------------------------------------------------- | -------------- |
| a    | `primary`, `surface-tint`                                                        | `acc`          |
| b    | `on-primary`                                                                     | `on-acc`       |
| c    | `primary-container`, `secondary-container`                                       | `acc-soft`     |
| d    | `on-primary-container`, `on-secondary-container`                                 | `acc-ink`      |
| e    | `background`                                                                     | `bg`           |
| f    | `surface`, `surface-container-lowest`, `surface-container-low`, `surface-container` | `card`      |
| g    | `surface-container-high`, `surface-container-highest`, `surface-variant`         | `fill`         |
| h    | `on-background`, `on-surface`, `inverse-surface`                                 | `ink`          |
| i    | `on-surface-variant`, `outline`                                                  | `muted`        |
| j    | `outline-variant`                                                                | `line`         |
| k    | `inverse-on-surface`                                                             | `bg`           |
| l    | `error`                                                                          | `bad`          |
| m    | `on-error`                                                                       | `card`         |
| n    | `error-container` / `on-error-container`                                         | `err-bg` / `err-ink` |
| o    | each role above                                                                  | declared once, on the root, as a `var()` (no hex), so `[data-theme='dark']` and the institution override flow through |

## R8 — Cuaderno variables bridged to the new tokens

The system SHALL redefine the Cuaderno variables as aliases of the new tokens in a single root block, with no
separate dark values, so unmigrated screens take the new palette and the dark theme.

| Case | Cuaderno variable                    | Value                    |
| ---- | ------------------------------------ | ------------------------ |
| a    | `--page-bg`                          | `var(--color-bg)`        |
| b    | `--paper`                            | `var(--color-card)`      |
| c    | `--paper-deep`                       | `var(--color-fill)`      |
| d    | `--ink`, `--ink-soft`                | `var(--color-ink)`       |
| e    | `--muted`, `--muted-strong`          | `var(--color-muted)`     |
| f    | `--border`, `--border-soft`          | `var(--color-line)`      |
| g    | `--stripe`                           | `var(--color-err-line)`  |
| h    | `--accent`                           | `var(--color-acc)`       |
| i    | `--accent-2`                         | `var(--color-acc)` (default; R9 may override it inline with the secondary) |
| j    | `--accent-soft`                      | `var(--color-acc-soft)`  |
| k    | `--invalid-border-soft`              | `var(--color-err-bg)`    |
| l    | `[data-theme='dark']` block          | redeclares none of the variables in a–k |
| m    | `--accent`                           | never set inline by ThemeService (only `--accent-2` is, by R9) |

## R9 — Institution accent with AA guard, per theme

WHEN the active institution changes or the theme toggles, the system SHALL apply the institution primary colour as
`--color-acc` with an `--color-on-acc` chosen between `#FFFFFF` and `#0F1A2E` that reaches 4.5:1 on it (at most one
of them can, so the choice is unambiguous), provided the primary also reaches 3:1 against both `card` and `bg` of the
active theme; IF no candidate reaches 4.5:1, the primary is below 3:1 against `card` or `bg`, or it is absent or
malformed, THEN the system SHALL remove both overrides so the theme's system accent applies.
WHEN the primary was accepted AND the secondary colour is a valid hex AND the chosen on-accent reaches 4.5:1 on it,
the system SHALL set `--accent-2` to the secondary (normalised `#RRGGBB`); otherwise it SHALL remove the
`--accent-2` override so the bridge default (R8 i) applies.

Ratios: on-accent on primary; primary vs `card` / `bg` of the active theme. "removed" means `removeProperty`.

| Case | Theme | Primary | Ratios | `--color-acc` | `--color-on-acc` |
| ---- | ----- | ------- | ------ | ------------- | ---------------- |
| a    | light | `#1E3A8A` | `#FFFFFF` 10.36; card 10.36, bg 9.48 | `#1E3A8A` | `#FFFFFF` |
| b    | dark  | `#1E3A8A` | `#FFFFFF` 10.36; card 1.46, bg 1.65 (fails 3:1) | removed | removed |
| c    | light | `#FACC15` | `#0F1A2E` 11.36; card 1.53, bg 1.40 (fails 3:1) | removed | removed |
| d    | dark  | `#FACC15` | `#0F1A2E` 11.36; card 9.84, bg 11.19 | `#FACC15` | `#0F1A2E` |
| e    | light and dark | `#E11D48` | `#FFFFFF` 4.70; light card 4.70, bg 4.30; dark card 3.21, bg 3.65 | `#E11D48` | `#FFFFFF` |
| f    | light and dark | `#777777` | `#FFFFFF` 4.48, `#0F1A2E` 3.88 (no text candidate) | removed | removed |
| g    | light and dark | `null` | — | removed | removed |
| h    | light and dark | `'red'`, `'#12'`, `'#GGGGGG'` | — | removed | removed |
| i    | light | `#abc` (short form → `#AABBCC`) | `#0F1A2E` 8.85; card 1.96, bg 1.80 (fails 3:1) | removed | removed |
| j    | dark  | `#abc` | `#0F1A2E` 8.85; card 7.67, bg 8.72 | `#AABBCC` | `#0F1A2E` |
| k    | toggle, no institution change | `#1E3A8A` set while light, then `toggle()` to dark, then `toggle()` to light | — | set → removed → set | `#FFFFFF` → removed → `#FFFFFF` |

Secondary colour (`--accent-2`); ratio is the on-accent chosen for the primary on the secondary.

| Case | Theme | Primary | Secondary | Ratio | `--accent-2` |
| ---- | ----- | ------- | --------- | ----- | ------------ |
| l    | light | `#1E3A8A` (accepted, `#FFFFFF`) | `#7C3AED` | `#FFFFFF` 5.70 | `#7C3AED` |
| m    | light | `#1E3A8A` (accepted, `#FFFFFF`) | `#8B5CF6` | `#FFFFFF` 4.23 | removed |
| n    | light | `#1E3A8A` (accepted, `#FFFFFF`) | `#A78BFA` | `#FFFFFF` 2.72 | removed |
| o    | dark  | `#FACC15` (accepted, `#0F1A2E`) | `#A78BFA` | `#0F1A2E` 6.39 | `#A78BFA` |
| p    | dark  | `#1E3A8A` (rejected, case b) | `#7C3AED` | not evaluated | removed |
| q    | light | `#1E3A8A` (accepted) | `null`, `'violet'`, `'#12'` | — | removed |
| r    | toggle | `#1E3A8A` + `#7C3AED` set while light, then `toggle()` to dark, then back | — | `#7C3AED` → removed → `#7C3AED` |
| s    | any case | — | — | — | `--accent` is never set inline (R8 m); `--accent-2` only as above |

## P1 — Tailwind v3 palette pins stay

The 26 `--color-<palette>-<step>` hex pins in `@theme` (red, amber, emerald, teal, sky, indigo, pink, slate, gray)
and the four `--text-*--line-height` pins keep their current values (test only).

## P2 — Cuaderno components stay in place

`app-chapter-header` (`shared/components/chapter-header/`), `app-seal-avatar` (`shared/components/seal-avatar/`)
and the `.stamp` / `.ledger-card` rules still exist and are still used by their current consumers; nothing is
deleted (test only — they are replaced in 104+).

## P3 — Theme preference key unchanged

The preference is still stored under `localStorage` key `darkMode` with values `'true'`/`'false'`, so a user's
saved choice survives the upgrade (covered by R3 c–d plus a load case with a pre-existing value; test only).
