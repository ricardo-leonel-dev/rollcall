# Design — redesign_app_shell

Follows docs/architecture.md and docs/conventions.md (standalone components, signals, `OnPush`, lazy routes) and
docs/design-system.md (tokens section 2, shape section 3, layout section 4, components section 5, `ds-*` usage
section 9). Only the shell changes; every routed screen keeps its own markup.

## Files

| File | Change |
| ---- | ------ |
| `src/app/shared/layout/layout.component.ts` | Rewritten as the orchestrator: breakpoint signals, `collapsed`/`mobileOpen` state, active section and current item, bootstrap (`ngOnInit` unchanged), the content area and the mobile home context row (S11). Template composes the pieces below. |
| `src/app/shared/layout/shell-brand.component.ts` | New. Logo SVG + "Sistema de Asistencia" + institution name. Input `compact: boolean` (logo only). |
| `src/app/shared/layout/shell-nav.component.ts` | New. "Inicio" link, section label, items. Inputs `section`, `items`, `currentItem`, `variant: 'rail' \| 'panel'`, `collapsed`. Output `navigate` (the panel closes on it). |
| `src/app/shared/layout/context-pills.component.ts` | New. Institution pill (superadmin) and year pill, each a `ds-context-pill` button + `mat-menu`. Input `layout: 'row' \| 'stack'` (stack = full width, mobile panel). |
| `src/app/shared/layout/user-menu.component.ts` | New. User button (avatar, name, role, chevron; input `compact` = avatar + chevron) + `mat-menu` with header, "Mi perfil", "Cerrar sesión". Also exports the `ShellAvatarComponent` (ds-avatar with photo / preset / initials, S17) reused by the mobile panel footer. |
| `src/app/core/services/layout-breakpoints.ts` (optional, may stay inside the layout) | `DESKTOP_MIN = 1024`, `MOBILE_MAX = 767` media queries. |
| `src/styles.css` | Add `--color-scrim: rgba(21, 28, 38, 0.45)` to `@theme static` (same value in dark, no override needed). |
| `docs/design-system.md` | Section 2 "Base" table: new row `scrim` / `rgba(21,28,38,.45)` / same / "Velo del menú móvil y de diálogos". |
| `e2e/mocked/app-shell.spec.ts` | New. All R and P tests (see tasks.md). |
| `e2e/support/data.ts` | Add `SUPERADMIN` user (`roleName: 'superadmin'`, `institutionId: null`, `institution: null`) and an `INSTITUTIONS` list (two active, one inactive, one with a 60-character name), plus a second academic year for R9. Shapes as in `src/app/core/models/index.ts`. |

`SealAvatarComponent` stays (other screens use it); the shell stops importing it. `MatSelectModule` and
`FormsModule` leave the layout. `SECTIONS`/`SubNavItem` (`core/nav-items.ts`) are read, not changed. Estimated
production diff ≈ 450–520 lines (mostly template/styles replacing the current ~560-line file); over the 400
advisory budget but a single coherent shell, see "Discarded alternatives".

## State and signals (layout.component.ts)

```ts
readonly isMobile  = toSignal(bp.observe('(max-width: 767px)').pipe(map(r => r.matches)), { initialValue: false });
readonly isTablet  = toSignal(bp.observe('(min-width: 768px) and (max-width: 1023px)').pipe(map(r => r.matches)), { initialValue: false });
readonly collapsed = signal(false);          // rail width; reset to true on entering tablet (effect kept)
readonly mobileOpen = signal(false);
readonly activeSectionData = computed(...);  // unchanged logic
readonly visibleSubnav = computed(...);      // unchanged filtering (P1)
readonly currentItem = computed<SubNavItem | null>(() => visibleSubnav().find(i => isSubnavActive(i)) ?? null);
readonly screenTitle = computed(() => currentItem()?.label ?? activeSectionData()?.label ?? '');  // R6 a/b
```

- `effect`: when `isMobile()` becomes false, `mobileOpen.set(false)` (R7 h). The tablet auto-collapse effect stays.
- `toggleMenu()` keeps its two branches (mobile → panel, else → collapse).
- `onInstitutionChange(id)` / `onYearChange(id)` keep their bodies (`select(id); location.reload();`) and gain an
  early return when `id === selectedId()` (R9 e, R10 e — matches today's `mat-select`, which emits nothing then).
  They move to `ContextPillsComponent` or stay in the layout and are passed as outputs; either is fine.

## Template structure

```
:host (flex, 100dvh, overflow hidden, bg)
├─ aside.shell-rail            @if (showSidebar() && !isMobile())      width 280 | 80
│   ├─ shell-brand [compact]=collapsed
│   └─ shell-nav variant=rail [collapsed]
├─ div.shell-main (flex column, min-width 0)
│   ├─ header (role banner) — desktop/tablet: R1; mobile: R6
│   └─ main.shell-content (overflow-y auto, padding 32 | 16)
│        ├─ @if (isMobile() && !showSidebar()) context-pills layout=row   (S11)
│        └─ router-outlet | "Cargando…"
└─ @if (isMobile() && showSidebar())
    ├─ div.shell-scrim (click → close)           shown while mobileOpen
    └─ div.shell-panel role=dialog aria-modal aria-label="Menú" cdkTrapFocus [cdkTrapFocusAutoCapture]
        ├─ shell-brand + close button
        ├─ shell-nav variant=panel (navigate → close)
        └─ footer: context-pills layout=stack, user row (avatar, name, role, Mi perfil, Cerrar sesión)
```

The panel stays in the DOM while closed (transform `translateX(-100%)`, `visibility: hidden`) so the slide can
animate; `visibility: hidden` keeps it out of the tab order and the accessibility tree when closed. Escape is a
`(keydown.escape)` on the panel; focus return uses a `viewChild` ref to the "Abrir menú" button. `A11yModule`
(`@angular/cdk/a11y`) provides `cdkTrapFocus`.

Menus: `MatMenuModule`. Each option is `<button mat-menu-item role="menuitemradio" [attr.aria-checked]>` with a
`check` icon (`aria-hidden`) on the selected one. `mat-menu` already gives Enter/Space/arrows/Escape and focus
return (R9 c, R11 h). Collapsed rail tooltips keep `MatTooltipModule` with `matTooltipPosition="right"`, enabled
only while collapsed; each rail link carries `[attr.aria-label]="item.label"` while collapsed so its name survives
the hidden text (R4 d).

Icons: plain `<span class="material-symbols-rounded" aria-hidden="true">` (the font feature 103 set up), current
item adds `icon-filled` (existing class, `FILL 1`). No `mat-icon` in the shell.

## Error paths

- `/api/institutions` or `/api/academic-years` fails: unchanged — `ngOnInit` behaves as today (the error
  interceptor reports it); the shell adds no handling of its own.
- No active institution for the superadmin: pill reads "Institución" (R10 b), menu lists nothing selectable.
- No years: no year pill (R9 f).
- Unknown preset id / broken upload URL: `resolveAvatarPreset` returns null → initials (as today); a broken image
  shows the browser's broken image, as today.

## Discarded alternatives

1. **Keep `mat-select` for the year and institution selectors** (restyled). Rejected: the approved pill (icon, text,
   chevron, `fill` pastilla) is `ds-context-pill` from feature 104, and restyling the `mat-select` trigger means
   overriding Material internals with `!important`, which section 9 avoids; `mat-menu` + a real button gives the
   same keyboard model with a native-button trigger that already carries the 44px size and focus ring.
2. **`MatSidenav` for the rail and the mobile panel.** Rejected: `mat-sidenav-container` becomes the scroll
   container and imposes its own backdrop and surface colours (more overrides to stay token-only), and the rail's
   80px collapsed mode is not a sidenav mode. The panel needs only `cdkTrapFocus`, Escape and a scrim.
3. **Split into two features (desktop/tablet shell, then mobile).** Rejected: the old mobile rules live in the same
   stylesheet being replaced, so the first part would ship a broken phone layout until the second merged, and the
   rules count (13) fits the limit.
4. **Persist the collapsed state in `localStorage`.** Rejected: not in the mockup nor today's behaviour (out of
   scope).

## Visual direction

The approved canvas fixes the direction; nothing here is new styling. Written by hand from
`progress/explore_app_shell_mockup/` and docs/design-system.md (the `frontend-design` skill was loaded; with the
direction pinned by the owner it only served as a checklist for focus, motion and restraint). Values below are
literal; colours are always `var(--color-*)` or the Tailwind token utilities (`bg-card`, `text-ink`, `text-muted`,
`bg-fill`, `border-line`, `bg-acc-soft`, `text-acc-ink`, `text-acc`, `bg-bg`) — never hex.

### Palette (both themes via tokens)

| Part | Token |
| ---- | ----- |
| Page / content area | `bg` |
| Top bar, side menu, mobile panel, menus | `card` |
| Borders (top bar bottom, rail right, footer top, divider) | `line`, 1px |
| Brand name, items, pill text, user name | `ink` |
| Institution name, section label, "Inicio", role, icon buttons, pill icons | `muted` |
| Logo (stroke 3, `currentColor`) | `acc` |
| Current item | `acc_soft` background, `acc_ink` text and icon |
| Avatar | `acc_soft` / `acc_ink` (or photo / preset, S17) |
| Scrim | `--color-scrim` (new, S14) |

### Type (IBM Plex Sans, inherited)

Brand 16px/600 + 13px/400 (line-height 1.2). Menu links 15px (panel 16px), current 600, others 400. Section label
13px/600, sentence case. Pill text 14px/500 (the `ds-context-pill` default). User name 14px/600, role 13px/400
(line-height 1.25). Mobile title 17px/600, single line, ellipsis.

### Layout per breakpoint

- **Desktop ≥ 1024px.** Rail 280px, padding 20px 16px; brand block padding 4px 8px 24px; nav column gap 20px
  between "Inicio" and the section group; section group gap 6px (label to list), list gap 2px; link min-height
  44px, padding 0 14px, radius 12px, gap 12px icon-text, icon 22px. Top bar 72px, padding 0 32px, gap 12px; menu
  toggle `ds-icon-btn` with margin-left −12px; spacer `flex: 1`; divider 1×28px `line`, margin 0 4px; user button
  min-height 44px, padding 4px 10px 4px 4px, radius 999px, transparent, avatar 36px (`--ds-avatar-size: 36px`),
  gap 10px. Content padding 32px. On `/home` the brand sits at the top bar's left with the same 28px logo.
- **Tablet 768–1023px.** Same as desktop with the rail collapsed by default: 80px, padding 20px 12px, links
  centred icon only (padding 0, justify-content center, width 56px), brand shows the logo only, section label
  hidden. User button compact (avatar + chevron, padding 4px).
- **Mobile < 768px.** Top bar 64px, padding 0 8px 0 16px, gap 4px. Section: "Abrir menú" `ds-icon-btn` (`menu`),
  title (flex 1), theme toggle, avatar button (padding 4px, avatar only). Home: 26px logo, spacer, theme toggle,
  avatar button. Content padding 16px. Home context row: flex-wrap, gap 8px, margin-bottom 16px, pills
  `align-self: flex-start`. Panel: fixed, top 0 bottom 0 left 0, width `min(320px, 100vw - 48px)`, `card`, radius
  0 24px 24px 0, padding 16px 12px 20px, column gap 16px; header row space-between (brand padding 0 4px 0 8px,
  close `ds-icon-btn`); nav links min-height 48px, 16px; spacer; footer with `border-top: 1px solid line`,
  padding-top 16px, gap 8px; year/institution pills full width (`justify-content: flex-start`, text grows, chevron
  last); user row padding 8px 4px 0 8px, gap 12px, two `ds-icon-btn`. Scrim fixed inset 0, z-index below the panel.

### Interaction states

- Rail links: hover → background `fill` (current item keeps `acc_soft`); focus-visible → global 3px `acc` ring
  (feature 104), offset 2px; current → `aria-current="page"`, `acc_soft`/`acc_ink`/600/`icon-filled`.
- Icon buttons, pills, user button: `ds-icon-btn` / `ds-context-pill` hover rules (`fill` / `line`); user button
  hover `fill`.
- Menu items: Material's own hover/focus on `card` (roles already map to tokens); selected option shows `check`.
- Disabled: none in the shell.

### Motion

Only two, both answering a click, 200ms ease-out: the rail `width` (280 ↔ 80) and the panel `transform`
(`translateX(-100%)` ↔ `0`) with the scrim `opacity`. The global reduced-motion rule of feature 104 flattens both.
Nothing animates on load.

### UI copy (Spanish, sentence case)

| Element | Text |
| ------- | ---- |
| Brand | "Sistema de Asistencia" / institution name |
| Back link | "Inicio" |
| Menu toggle | "Contraer menú" / "Expandir menú" |
| Mobile menu | "Abrir menú", "Cerrar menú", dialog label "Menú" |
| Theme | "Cambiar a modo oscuro" / "Cambiar a modo claro" |
| Year pill | accessible name "Cambiar año lectivo, <name>" |
| Institution pill | accessible name "Cambiar institución, <name>"; empty text "Institución" |
| User button | "Menú de usuario: <name>" |
| User menu items | "Mi perfil", "Cerrar sesión" |
| Loading | "Cargando…" (unchanged) |

## Test approach

All tests are Playwright specs in `e2e/mocked/app-shell.spec.ts` against the production build (`e2e/serve.mjs`),
using the fixtures of `e2e/support/fixtures.ts` (`api.on`, `loginAs`, console-error and unmocked-call guards). They
set their own viewport with `page.setViewportSize` (1440×900, 1024×768, 900×1024, 390×844) and do not use the
`@responsive` tag, so the `mocked-tablet` project does not run them twice. Theme is forced by
`localStorage` (the `ThemeService` storage key) in an init script. Reduced motion uses `page.emulateMedia`.

Token comparisons resolve each token in the page: a helper sets `probe.style.color = 'var(--color-x)'` on a hidden
element and reads `getComputedStyle(probe).color`, then compares it with the element's computed property. R12 j
walks every element under the top bar, rail and panel and collects any computed colour that is not in the resolved
token set of the active theme, `transparent`/`rgba(0, 0, 0, 0)`, `currentColor`-equal, or the preset avatar
background; the expected list is empty.

Reload detection (R9 d, R10 d): `page.waitForEvent('load')` after picking; the "no reload" cases put a marker on
`window` before picking and assert it still exists afterwards.

No test reads the text of `src/`, `package.json` or the lockfile.

## Coverage grouping

One `test.describe` per requirement, one test per case row (table-driven where rows share a setup). R12 rows a–i are
one table-driven test per theme. P1–P3 are one test each.
