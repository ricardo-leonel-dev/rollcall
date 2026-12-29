# Requirements — redesign_app_shell

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Feature description (recorded with the feature, labelled as such):

> Barra superior de 72px (tema, selector de institución para superadmin, año lectivo, menú de usuario), menú lateral
> de 280px por sección con 'Inicio', contraído en tablet, panel en móvil. Mockup aprobado: canvas
> https://claude.ai/artifact/8ECqjNtxJVsgNawaJiQUrH, página 'Marco de la app'. Sigue docs/design-system.md.

Acceptance (recorded): same content and fields as today except the approved additions; light, dark and mobile match
the approved canvas option; only F0/F1 tokens and components, no loose colours; desktop, tablet and mobile follow
section 4 of docs/design-system.md; the academic year and institution selectors keep their current behaviour.
Out of scope (recorded): content, fields or actions that are not in the approved canvas option.

Approved mockup: `progress/explore_app_shell_mockup/` — `Inicio.dc.html` (desktop home, superadmin),
`Seccion.dc.html` (desktop section), `SeccionOscuro.dc.html` (dark), `InicioMovil.dc.html` (mobile home),
`MenuMovil.dc.html` (mobile menu open).

## Assumptions

- S1: Scope is the shell only: `src/app/shared/layout/` (top bar, side menu, mobile header and panel). The home
  module cards and greeting ("Bienvenida, María", module grid) visible in `Inicio.dc.html`/`InicioMovil.dc.html` are
  feature 80 `redesign_home`; the placeholder cards inside `Seccion.dc.html` are each screen's own feature. No file
  under `src/app/features/` changes.
- S2: The desktop side menu no longer carries the user card (avatar, name, role, Mi perfil, Cerrar sesión): the
  mockup moves them into the top bar's user menu. The user menu holds the same two actions as today, "Mi perfil"
  (navigates to `/profile`) and "Cerrar sesión" (`auth.logout()`), headed by the user's name and role (the mockup
  does not draw the open menu; this is the minimum that keeps today's content).
- S3: The role line shows `auth.roleName()` exactly as today (for example `admin`); the mockup's "Rectora" is
  sample data, not a new role-label mapping.
- S4: Brand text changes from "Asistencia" to "Sistema de Asistencia" (mockup copy); the second line stays the
  active institution name and is omitted when there is none. The logo becomes the mockup's checkbox mark (inline
  SVG drawn in `acc`), replacing the gradient `school` tile.
- S5: The year and institution selectors become context pills (`ds-context-pill`) that open a menu instead of
  `mat-select`. The pill shows the selected item's `name` verbatim (the year names already read "Año Lectivo
  2026"; no prefix is added). Picking an option calls the same service method and reloads the page exactly as
  today; picking the already-selected option does nothing (today's `mat-select` emits no change either). The known
  issue that the selected year is not kept after the reload is not fixed here.
- S6: The year pill is hidden while there are no academic years and the institution pill only exists for the
  superadmin — both as today.
- S7: Breakpoints follow docs/design-system.md section 4 literally: desktop is ≥ 1024px, tablet 768–1023px, mobile
  < 768px. This moves 1024px from tablet (today's `max-width: 1024px`) to desktop. Today's tablet rule is kept: on
  entering the tablet range the menu resets to collapsed; the toggle still expands it there.
- S8: Collapsed menu (tablet default, and desktop after the toggle) is 80px wide, icons only; each link keeps its
  label as accessible name and shows it as a tooltip on the right, as today. The toggle reads "Contraer menú"
  (`left_panel_close`) when expanded and "Expandir menú" (`left_panel_open`) when collapsed; only the first is drawn
  in the mockup.
- S9: Tablet top bar: same contents as desktop, but the user button shows only the avatar and the chevron (name and
  role stay in the open menu, S2) so the superadmin's two pills fit at 768px. Pills truncate with an ellipsis
  (institution max 240px, year max 200px) at every width.
- S10: Mobile top bar inside a section (not drawn in the mockup; section 4 says "botón de menú, título de la
  pantalla y avatar"): menu button "Abrir menú", the screen title, the theme toggle, the avatar. The theme toggle is
  kept because the mobile header has it today and `InicioMovil.dc.html` shows it. The screen title is the label of
  the active menu item; when no item matches the URL (a deep route), the section label.
- S11: Mobile home (no section, so no menu panel): logo, theme toggle and avatar as in `InicioMovil.dc.html`. The
  year pill (and the institution pill for the superadmin) are rendered by the shell in a row at the top of the
  content area, so the selectors keep working on the phone before feature 80 redesigns the home; feature 80 may move
  that row below its greeting.
- S12: The mobile panel footer shows the institution pill for the superadmin above the year pill (not drawn in
  `MenuMovil.dc.html`, which shows a non-superadmin; needed to keep the selector reachable on the phone).
- S13: The mobile panel is a modal: opening it moves focus to its close button, Tab stays inside it, Escape, the
  close button, a tap on the scrim or following any link inside closes it, and focus returns to the menu button.
- S14: The scrim colour `rgba(21, 28, 38, 0.45)` from `MenuMovil.dc.html` has no token; it is added as
  `--color-scrim` (same value in both themes) to `src/styles.css` and to section 2 of docs/design-system.md, which
  says a missing token is added there first.
- S15: The only shell motion is the menu width change (collapse/expand) and the mobile panel slide, 200ms ease-out,
  both answering a user action; `prefers-reduced-motion` flattens them through the existing global rule (feature
  104).
- S16: Content padding follows docs/design-system.md section 3 (32px desktop and tablet, 16px mobile), not the
  mockup's 40px 48px, because the document wins when the canvas contradicts it.
- S17: The avatar keeps today's three sources: uploaded photo, chosen preset (its icon on its own colour, the
  preset's stored colour is user data, not a design colour), otherwise the initials on `acc_soft`/`acc_ink`.

## R1 — Top bar

The system SHALL render, at ≥ 768px, a 72px-high top bar with `card` background and a 1px `line` bottom border,
whose controls appear left to right as listed, and WHEN the theme toggle is activated the system SHALL switch theme
and update its label.

| Case | Context                          | Expected                                                                                                                                                                  |
| ---- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a    | inside a section, admin, desktop | order: menu toggle, (space), theme toggle, year pill, 1px `line` divider (28px, `aria-hidden`), user button showing avatar, name, role, `expand_more`                     |
| b    | inside a section, superadmin     | the institution pill sits between the theme toggle and the year pill                                                                                                      |
| c    | light theme                      | theme toggle `aria-label="Cambiar a modo oscuro"`, icon `dark_mode`                                                                                                       |
| d    | dark theme                       | theme toggle `aria-label="Cambiar a modo claro"`, icon `light_mode`                                                                                                       |
| e    | toggle activated                 | `<html data-theme>` flips and the choice survives a reload (existing `ThemeService` behaviour)                                                                           |
| f    | tablet (768–1023px)              | same order as a/b; the user button shows only avatar and `expand_more` (S9)                                                                                               |
| g    | any width ≥ 768px                | top bar height computes to 72px; horizontal padding 32px                                                                                                                  |

## R2 — Home without side menu

WHILE the route is `/home` (or `/`) at ≥ 768px, the system SHALL show no side menu and no menu toggle, and SHALL
show the brand at the left of the top bar.

| Case | Context           | Expected                                                                                                                    |
| ---- | ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| a    | admin on `/home`  | no `navigation` landmark for a section; no button named "Contraer menú"/"Expandir menú"                                     |
| b    | admin on `/home`  | top bar starts with the logo, "Sistema de Asistencia" (16px/600 `ink`) and the institution name (13px `muted`)               |
| c    | superadmin, `/home` with no institution selected | brand shows only "Sistema de Asistencia"                                                                         |
| d    | `/home` → `/inspectors/dashboard` | the side menu appears and the brand moves from the top bar into it                                                  |

## R3 — Section menu content

WHILE the route is inside a section at ≥ 768px with the menu expanded, the system SHALL render a 280px side menu
with `card` background and a 1px `line` right border containing, top to bottom: the brand, the "Inicio" link, the
section label and the visible items of that section, the current one marked.

| Case | Context                                  | Expected                                                                                                                                       |
| ---- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| a    | `/inspectors/dashboard`, admin           | `nav` with `aria-label="Inspectoría"`; "Inicio" link (`arrow_back`, `muted`) to `/home`; label "Inspectoría" 13px/600 `muted`, not uppercase |
| b    | same                                     | items in order: Dashboard, Administración de faltas, Administración de justificaciones, Informe estudiantil, Administración de citaciones     |
| c    | current item                             | `aria-current="page"`, background `acc_soft`, text `acc_ink`, weight 600, icon with `FILL 1`                                                  |
| d    | other items                              | no `aria-current`, transparent background, text `ink`, weight 400, icon `FILL 0`                                                              |
| e    | `/admin?tab=courses`                     | only "Cursos" is current (query-param matching as today)                                                                                      |
| f    | every link                               | height ≥ 44px, radius 12px, font 15px                                                                                                         |
| g    | click "Inicio"                           | navigates to `/home`                                                                                                                          |

## R4 — Collapse toggle

WHEN the menu toggle is activated at ≥ 768px, the system SHALL switch the side menu between expanded (280px) and
collapsed (80px, icons only).

| Case | Context                    | Expected                                                                                                       |
| ---- | -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| a    | expanded                   | toggle `aria-label="Contraer menú"`, icon `left_panel_close`, `aria-expanded="true"`                           |
| b    | toggle activated           | menu width computes to 80px; toggle `aria-label="Expandir menú"`, icon `left_panel_open`, `aria-expanded="false"` |
| c    | collapsed                  | brand text, section label and link texts are not visible; the logo and every icon are                          |
| d    | collapsed, each link       | accessible name equals its label ("Inicio", "Dashboard", …); hovering shows a tooltip with that label          |
| e    | collapsed, current item    | still `aria-current="page"` with `acc_soft` background                                                          |
| f    | toggle activated again     | width back to 280px and texts visible                                                                          |

## R5 — Breakpoints

The system SHALL lay the shell out by viewport width as docs/design-system.md section 4 defines.

| Case | Width (section route)                  | Expected                                                                                     |
| ---- | -------------------------------------- | -------------------------------------------------------------------------------------------- |
| a    | 1440px                                 | side menu expanded (280px) by default                                                        |
| b    | 1024px                                 | desktop: expanded by default (S7)                                                            |
| c    | 900px                                  | tablet: collapsed (80px) by default                                                          |
| d    | 900px, toggle activated                | expands to 280px                                                                             |
| e    | 1440px expanded → resize to 900px      | collapses (reset on entering the tablet range, existing rule)                                |
| f    | 390px                                  | no side menu in the layout flow; compact top bar (R6); content padding 16px                  |
| g    | 1440px and 900px                       | content area padding 32px, background `bg`                                                   |

## R6 — Mobile top bar

WHILE the viewport is < 768px, the system SHALL render a 64px top bar with `card` background and a 1px `line` bottom
border, whose contents depend on the route.

| Case | Context                | Expected                                                                                                                                         |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| a    | `/inspectors/absences` | left to right: button "Abrir menú" (`menu`, `aria-expanded="false"`), title "Administración de faltas" (current item label), theme toggle, avatar button |
| b    | deep route without a matching item | title is the section label (S10)                                                                                                       |
| c    | `/home`                | logo only at the left (no text), then theme toggle and avatar button; no "Abrir menú"                                                            |
| d    | `/home`                | year pill (and institution pill for the superadmin) shown in a row at the top of the content area (S11); not shown on `/home` at ≥ 768px          |
| e    | any                    | no year or institution pill inside the mobile top bar; the avatar button opens the user menu (R11)                                               |

## R7 — Mobile menu panel

WHEN "Abrir menú" is activated at < 768px, the system SHALL open the section menu as a panel over the content, and
SHALL close it on any dismiss action.

| Case | Action / state         | Expected                                                                                                                                          |
| ---- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| a    | open                   | panel `role="dialog"`, `aria-modal="true"`, `aria-label="Menú"`, 320px wide (never wider than the viewport minus 48px), `card` background, radius 0 24px 24px 0; scrim `--color-scrim` behind it; "Abrir menú" has `aria-expanded="true"` |
| b    | open                   | contents top to bottom: brand + "Cerrar menú" button (`close`); "Inicio"; section label; section items (≥ 48px high, 16px); footer (R8)          |
| c    | open                   | focus is on "Cerrar menú"; Tab and Shift+Tab never leave the panel                                                                                |
| d    | Escape                 | panel closes; focus returns to "Abrir menú"                                                                                                       |
| e    | "Cerrar menú"          | panel closes; focus returns to "Abrir menú"                                                                                                       |
| f    | tap on the scrim       | panel closes                                                                                                                                      |
| g    | follow an item link    | navigates and the panel closes                                                                                                                    |
| h    | resize to ≥ 768px while open | panel and scrim are gone; the side menu of R3/R5 is shown                                                                                    |

## R8 — Mobile panel footer

WHILE the mobile panel is open, the system SHALL show, under a 1px `line` top border at the bottom of the panel, the
context pills and the user row.

| Case | Context      | Expected                                                                                                                          |
| ---- | ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| a    | admin        | year pill (full panel width), then a row: avatar, name (15px/600), role (13px `muted`), icon button "Mi perfil" (`settings`), icon button "Cerrar sesión" (`logout`) |
| b    | superadmin   | the institution pill sits above the year pill (S12)                                                                               |
| c    | "Mi perfil"  | navigates to `/profile` and closes the panel                                                                                      |
| d    | "Cerrar sesión" | logs out: the stored token is gone and the app is on `/login`                                                               |
| e    | year/institution pill | opens the same menus as R9/R10                                                                                           |

## R9 — Academic year selector

The system SHALL show the selected academic year as a context pill that opens a menu of the years, and WHEN a
different year is picked the system SHALL select it and reload the page as today.

| Case | Context                  | Expected                                                                                                                               |
| ---- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| a    | years loaded             | pill (`ds-context-pill`): icon `event`, the selected year's name, icon `expand_more`; accessible name "Cambiar año lectivo, <name>"; `aria-haspopup="menu"` |
| b    | pill activated           | a menu lists every year by name, each `role="menuitemradio"`, the selected one `aria-checked="true"`                                   |
| c    | keyboard                 | Enter or Space on the focused pill opens the menu; arrow keys move between options; Escape closes it and returns focus to the pill       |
| d    | a different year picked  | the page reloads (a new document load occurs)                                                                                          |
| e    | the selected year picked | the menu closes and the page does not reload                                                                                           |
| f    | `/api/academic-years` returns `[]` | no year pill anywhere in the shell                                                                                          |

## R10 — Institution selector (superadmin)

WHERE the user is a superadmin, the system SHALL show the selected institution as a context pill that opens a menu
of the active institutions, and WHEN a different one is picked the system SHALL select it and reload the page as
today.

| Case | Context                          | Expected                                                                                                                         |
| ---- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| a    | superadmin                       | pill: icon `corporate_fare`, selected institution name, `expand_more`; accessible name "Cambiar institución, <name>"; `aria-haspopup="menu"` |
| b    | none selected yet                | the pill text reads "Institución"                                                                                                |
| c    | pill activated                   | menu lists only institutions with `isActive: true`, each `menuitemradio`, the selected one `aria-checked="true"`                 |
| d    | a different institution picked   | `localStorage.selectedInstitutionId` becomes its id, the page reloads, and the next `/api/*` requests carry `X-Institution-Id: <id>` |
| e    | the selected institution picked  | no reload                                                                                                                        |
| f    | admin (non-superadmin)           | no institution pill anywhere in the shell and no request to `/api/institutions`                                                  |
| g    | long name (60 characters)        | pill width ≤ 240px, the text ends in an ellipsis, the top bar does not wrap                                                      |

## R11 — User menu

The system SHALL render a user button that opens a menu with the user's identity and the profile and logout actions.

| Case | Context                 | Expected                                                                                                                |
| ---- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| a    | any                     | button accessible name "Menú de usuario: <fullName or username>", `aria-haspopup="menu"`                                 |
| b    | no avatar               | a 36px `ds-avatar` with up to two initials in `acc_ink` on `acc_soft`                                                    |
| c    | uploaded avatar (`/api/uploads/...`) | the avatar shows that image                                                                                 |
| d    | preset avatar (`preset:<id>`) | the avatar shows the preset's icon on the preset's colour                                                          |
| e    | menu open               | header with name and role (`auth.roleName()`), then items "Mi perfil" (`settings`) and "Cerrar sesión" (`logout`)        |
| f    | "Mi perfil"             | navigates to `/profile`                                                                                                 |
| g    | "Cerrar sesión"         | logs out: the app is on `/login` and the stored token is gone                                                            |
| h    | keyboard                | Enter opens the menu, arrows move, Escape closes and returns focus to the button                                         |

## R12 — Shell colours come from tokens

The system SHALL paint every shell surface, text, icon and border with the design tokens of the active theme, so
the shell matches the approved light and dark mockups.

| Case | Element (light and dark)                    | Expected computed value equals the token                                 |
| ---- | ------------------------------------------- | ------------------------------------------------------------------------- |
| a    | top bar and side menu background            | `card`                                                                    |
| b    | top bar bottom border, side menu right border, divider | `line`                                                         |
| c    | content area background                     | `bg`                                                                      |
| d    | brand name / institution name               | `ink` / `muted`                                                           |
| e    | logo stroke                                 | `acc`                                                                     |
| f    | "Inicio" link and section label / items     | `muted` / `ink`                                                           |
| g    | current item background / text              | `acc_soft` / `acc_ink`                                                    |
| h    | pills background / text                     | `fill` / `ink`                                                            |
| i    | icon buttons (toggle, theme, close)         | `muted`                                                                   |
| j    | every element inside the shell (top bar, side menu, mobile panel), at rest | each computed `color`, `background-color` and `border-*-color` is a token of the active theme, transparent, or the preset avatar colour (S17) |
| k    | institution accent active (mock institution `#6366f1`) | the current item and logo follow `--color-acc`/`--color-acc-soft` as overridden on `<html>` |

## R13 — Shell accessibility baseline

The system SHALL make every shell control reachable and named, with the global focus ring and the 44px target.

| Case | Context                                  | Expected                                                                                                   |
| ---- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| a    | every icon in the shell                  | `aria-hidden="true"`; the logo SVG too                                                                     |
| b    | every icon-only button                   | has an `aria-label`                                                                                        |
| c    | every button and link in the shell       | rendered box ≥ 44×44px (menu links ≥ 44px high, mobile panel links ≥ 48px)                                 |
| d    | Tab through the top bar and side menu    | each focused control shows `outline: 3px solid` in `acc` with 2px offset                                   |
| e    | `prefers-reduced-motion: reduce`         | the side menu width change and the panel slide compute a transition duration ≤ 0.01ms                      |
| f    | no reduced motion                        | those two transitions compute 200ms                                                                        |
| g    | landmarks                                | one `banner` (top bar), one section `navigation` when a section is open, one `main` holding the routed page |

## P1 — Module visibility and item filtering stay as they are

The items shown in the side menu and the mobile panel keep today's rules: items with a `moduleKey` the user lacks
are hidden, `superAdminOnly` items ("Instituciones") show only to the superadmin, placeholder items (Profesores)
always show, and `moduleGuard` still redirects a user without the module to `/home` (test only).

## P2 — Superadmin institution gating stays as it is

For the superadmin, the routed screen still waits until `/api/institutions`, `/api/academic-years` and
`/api/quarters` have resolved ("Cargando…" in the content area meanwhile), and every institution-scoped request
carries `X-Institution-Id` of the selected institution (test only).

## P3 — Routed screens render unchanged inside the shell

A routed screen (for example the dashboard with its chapter header) still renders inside the content area with its
own heading, and the content area scrolls independently of the top bar, which stays in view (test only).
