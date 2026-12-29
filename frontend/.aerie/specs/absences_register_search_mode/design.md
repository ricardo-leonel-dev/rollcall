# Design — Registrar faltas: mode selector and "Buscar estudiante"

Conventions: `docs/architecture.md` (standalone + OnPush, signals, `inject()`, `await
firstValueFrom(...)` in `try/catch`, errors through `NotificationService`) and `docs/conventions.md`
(inline template/styles, import order). Visual rules: `docs/design-system.md`; only tokens, `ds-*`
classes, Tailwind token utilities (`bg-card`, `text-muted`, `bg-f-soft`, ...) and `app-segmented`.
Never copy a hex value from the mockup boards.

## Files to touch

| File | Change | Est. lines |
| ---- | ------ | ---------- |
| `src/app/core/models/index.ts` | `AbsenceRegisterMode = 'search' \| 'roster'`, `UserPreferences` | +6 |
| `src/app/core/services/user-preferences.service.ts` | New: read once, save the mode (R2) | +40 |
| `src/app/features/absences/absence-register.util.ts` | New, pure: name normalization, search, date labels (R3, R4, R5) | +55 |
| `src/app/features/absences/absence-register-search.component.ts` | New: the Buscar panel (R3–R7, R9) | +230 |
| `src/app/features/absences/absences.component.ts` | Tab label, hidden bar, mode selector, panel switch, roster restyle, conflict hand-off (R1, R2, R8) | ~+70 / −60 |
| `tests/absence_register_search.test.mjs` | New: `node --test` of the util (R3 b–d, f–h; R4 a–b labels; R5 a–c labels) | tests |
| `e2e/mocked/absences-register.spec.ts` | New: Playwright mocked (R1–R9, P1) | tests |
| `e2e/mocked/absences.spec.ts` | Mock `GET /api/auth/me/preferences`; "Manual" → "Registrar" in its tab assertions (P1, P2, P3) | tests |

Estimated production diff ≈ 400 lines, at the review budget. The Buscar panel is a separate component
because `absences.component.ts` is ~2,000 lines and its `styles` are already ~4.2 kB against the 5 kB
`anyComponentStyle` error budget (`angular.json`); new styles go in the new component, and the roster
restyle must leave the parent's styles no larger than today (it replaces the `.manual-search` rules
with `ds-search`, so it should shrink them).

## Types and service

```ts
// core/models/index.ts
export type AbsenceRegisterMode = 'search' | 'roster';
export interface UserPreferences {
  absenceRegisterMode: AbsenceRegisterMode;
  absenceRegisterCourseId: number | null; // read but unused in this part (part 3)
}

// core/services/user-preferences.service.ts  (providedIn: 'root')
export class UserPreferencesService {
  private readonly _absenceRegisterMode = signal<AbsenceRegisterMode | null>(null); // null = not read yet
  readonly absenceRegisterMode = this._absenceRegisterMode.asReadonly();
  load(): Promise<void>;                                    // GET once; later calls reuse the same promise
  setAbsenceRegisterMode(mode: AbsenceRegisterMode): Promise<void>; // sets the signal first, then PUT
}
```

- `load()` keeps one in-flight promise per service instance; on error it sets `'search'` and does not
  notify (S3). Because the service is root-scoped, a second visit of the screen in the same session does
  not GET again — R2 h only requires no second GET within one visit, so either is fine; root-scoped is
  simpler. On logout the value is stale for the next user: `load()` therefore remembers the user id it
  loaded for (`AuthService` current user) and reloads when it differs.
- `setAbsenceRegisterMode(mode)`: no-op when `mode` equals the current value (R2 f); sets the signal,
  then `PUT /api/auth/me/preferences` with `{ absenceRegisterMode: mode }` only (never the course key,
  which would clear part 3's stored course). On failure: `notify.error('No se pudo recordar tu elección.
  Se usará solo en esta visita.')`, signal unchanged (R2 g).

## Pure helpers (`absence-register.util.ts`)

```ts
export function normalizeName(s: string): string;            // NFD, strip \p{M}, lower case, collapse spaces
export function searchEnrollments<T extends { fullName: string }>(
  list: readonly T[], query: string, limit = 8,
): { shown: T[]; total: number } | null;                     // null when < 2 letters after trim
export function registerDateLabel(date: string, today: string): string;
  // 'Hoy, martes 8 de diciembre' | 'Lunes 7 de diciembre'
export function markedLabel(type: 'F' | 'AT', date: string, today: string): string;
  // 'Falta anotada hoy' | 'Atraso anotado hoy' | 'Falta anotada el 7 de diciembre'
export function matchCountLabel(total: number): string;     // '1 coincidencia' | 'N coincidencias'
```

- Every word of the normalized query must be a substring of the normalized name (S6). Sort the matches
  with `localeCompare(b, 'es')` on `fullName` before slicing.
- Dates are `YYYY-MM-DD` strings (`dateToDateString`), parsed as local dates, never `new
  Date('YYYY-MM-DD')` (UTC). Weekday and month names come from fixed Spanish arrays, not `Intl`
  (its `es` output inserts a comma: "martes, 8 de diciembre"), so the label is identical on every
  machine and testable under `node --test`.
- Imports nothing from Angular, so `tests/absence_register_search.test.mjs` imports the `.ts` with
  Node type stripping, like `tests/absences_tabs.test.mjs`.

## Buscar panel (`AbsenceRegisterSearchComponent`, selector `app-absence-register-search`)

Inputs/outputs (the parent owns the tab, the course and the Listado):

```ts
readonly conflict = output<{ enrollment: Enrollment; type: 'F' | 'AT'; date: string; result: AbsenceSaveResponse }>();
readonly changed = output<void>(); // after every created or undone absence
```

`AbsenceSaveResponse` moves from a private interface of `absences.component.ts` to an exported one in
`absence-register.util.ts` so both files share it.

State (signals): `query`, `date` (string, today), `enrollments`, `enrollLoad: 'idle'|'loading'|'error'`,
`dayAbsences: Absence[]`, `busyId: number | null` (enrollment in flight), `card: { enrollment, type,
absenceId: number | null } | null`. `results = computed(() => searchEnrollments(enrollments(),
query()))`; `markedFor(enrollmentId)` reads `dayAbsences`.

- Year: an `effect` on `AcademicYearContextService.selected()` loads `GET /api/enrollments?
  academic_year_id=Y` and the day's absences when the id changes (R3 a, j); a load for the same year is
  never repeated (R3 k). The parent keeps this component mounted and hides it with `[hidden]` while
  Lista del curso is shown, so the enrollments, query and date survive a mode switch (R3 k, R4 c);
  an input `active` (false when hidden or another tab is selected) clears the card on change (R7 g).
- Date: a `ds-context-pill` button showing `registerDateLabel`, which calls `picker.open()` on a
  `mat-datepicker` whose input is visually hidden (`class="sr-only"`, `tabindex="-1"`,
  `aria-hidden="true"`). The input gets `[max]="today"` (a `Date` built once from the pinned clock /
  `new Date()`), so the calendar disables every day after today and the picker cannot emit one (S7,
  R4 e). On change: set `date`, clear the card, reload the day's absences (R4 b).
- Mark (R6): `busyId.set(e.enrollmentId)`, POST, then:
  - `created === 1` → GET the id (S11) → `card.set({ ..., absenceId })` (null on failure); add the row to
    `dayAbsences` locally (no reload of the whole day); emit `changed`.
  - `created === 0` and every `skippedDetails[i].conflict === false` → info toast (R6 b) and add a
    synthetic `{ enrollmentId, type, date }` to `dayAbsences` so the row shows the anotada label.
  - any conflict → emit `conflict` and reload the day's absences; the parent opens the dialog with its
    existing code (S13).
  - error → `notify.error(err?.error?.error ?? 'No se pudo guardar')`.
  - `finally` → `busyId.set(null)`. Buttons of the busy row have `[disabled]` (R6 e).
- Deshacer (R7 b–d): `DELETE /api/absences/<absenceId>`; on success remove that id from `dayAbsences`,
  clear the card, `notify.success('Se quitó la falta de <nombre>.')` (or `el atraso`), emit `changed`.
  On error `notify.error(err?.error?.error ?? 'No se pudo deshacer. Revisa en Listado.')`, card stays.
  The button is disabled while the DELETE is in flight.

## Parent changes (`absences.component.ts`)

- Tab label `Manual` → `Registrar` (icon kept). `openManualAdd` toast text per S19 (R1 e).
- Filter bar: `[hidden]="selectedTab() === 'manual'"` on `.filter-bar` — hidden, not removed, so
  `app-quarter-selector` keeps its state and `onQuarterChange` keeps firing exactly as today (R1 c–d,
  P3).
- Inside the Registrar tab:
  ```html
  @if (registerMode() === null) { <p class="text-muted">Cargando…</p> }
  @else {
    <app-segmented [options]="registerModes" [value]="registerMode()"
      (valueChange)="onRegisterModeChange($event)" ariaLabel="Forma de registrar" />
    <app-absence-register-search [hidden]="registerMode() !== 'search'"
      [active]="registerMode() === 'search' && selectedTab() === 'manual'"
      (conflict)="onSearchConflict($event)" (changed)="onSearchChanged()" />
    @if (registerMode() === 'roster') { …roster… }
  }
  ```
  `registerMode = this.preferences.absenceRegisterMode`; `ngOnInit` calls `preferences.load()` without
  awaiting it before the existing logic, so the rest of the screen is not delayed.
- `onSearchConflict`: extract the existing conflict branch of `saveAbsenceRange` (navigate with
  `serializeFiltersToQueryParams`, open `AbsenceSaveResultDialogComponent`, set `_pendingHighlight`,
  `applyHighlight` on close) into `private openSaveConflicts(enrollment, type, dateFrom, dateTo,
  result)`, called by both `saveAbsenceRange` and `onSearchConflict` — no duplicated block.
- `onSearchChanged`: `loadTodayAbsences()` and `loadAbsences()` when a course is selected, so Lista del
  curso's "Falta hoy" and Listado stay current.
- Roster (R8): course selector inside the panel bound to the same `selCourse` with `(ngModelChange)=
  "onFiltersChange()"` (S15); empty state text; `ds-search` replaces `.manual-search`; rows use the
  same row classes as the Buscar results (see Visual direction); "Atrasado" → "Atraso"; buttons still
  call `openRangeForm` (dialog unchanged).

## Error paths

| Where | Failure | Behavior |
| ----- | ------- | -------- |
| preferences GET | any | mode `search`, silent |
| preferences PUT | any | error toast, mode kept for the visit |
| enrollments GET | any | inline error with Reintentar |
| day absences GET | any | error toast; rows show buttons (a POST then answers idempotent/conflict normally) |
| POST | 4xx/5xx | error toast with backend `error` |
| id read after create | any | card without Deshacer |
| DELETE | 4xx/5xx (e.g. 409 withdrawn, 404 already deleted) | error toast, card stays |

## Discarded alternatives

- **Resolve the id at Deshacer time instead of right after the POST.** Rejected: between the mark and
  the click another user could delete and re-create that date (the restore path reuses the row), and
  Deshacer would then delete a record this mark did not create. Reading the id immediately narrows that
  window to one round trip and makes "only what was created" checkable (R7 b–c).
- **Ask the backend to return the created ids from `POST /api/absences`.** Cleaner, but it changes a
  shared endpoint used by photo/voice/roster and needs a backend feature; the extra GET costs one
  request per mark. Left as a possible follow-up.
- **Build the read-only "Anotadas hoy" list here.** Rejected (S14): its rows exist to show Avisado/Avisar
  (part 2) and it would push this part ~80 lines over the budget.
- **Put Buscar inside `absences.component.ts`.** Rejected: the parent's styles are near the 5 kB
  component-style error budget and the file is ~2,000 lines; a separate component keeps the new styles
  and the review isolated.
- **`@if` to remove the filter bar on Registrar.** Rejected: destroying `app-quarter-selector` would
  re-emit its initial quarter on every return to Listado and could reset Listado's dates; `[hidden]`
  keeps it alive.
- **Store the mode in `localStorage`.** Rejected: the request says per user ("se recuerda por
  usuario") and the backend contract exists; localStorage is per browser.

## Visual direction

Written with the `frontend-design` skill loaded. The approved board (Faltas opción C, boards `C` and
`CMovil` in `progress/explore_absences_register_mockup/`) and `docs/design-system.md` pin the
direction; this section translates them into tokens. The one memorable element is the large search
field: everything around it stays quiet.

### Palette (tokens only)

| Element | Classes / tokens |
| ------- | ---------------- |
| Panel surface (Buscar column) | none: sits on `bg`; results and card are `bg-card` surfaces |
| Search field | `bg-card`, radius 20px, `box-shadow: inset 0 0 0 2px var(--color-acc), var(--shadow-card)` while focused, `inset 0 0 0 1px var(--color-line)` otherwise; icon `text-muted`; input text `text-ink` |
| Results list | `bg-card rounded-[20px] p-2`, `box-shadow: var(--shadow-card)`; hovered/keyboard-active row `bg-fill` |
| Name / course | `text-ink font-semibold text-[15px]` / `text-muted text-sm` |
| Falta button | `ds-btn` base sizes with `bg-f-soft text-f-ink font-semibold` (min-height 40px desktop, 44px < 768px) |
| Atraso button | same with `bg-at-soft text-at-ink` |
| Anotada state | `text-muted text-sm font-medium` + `check` icon (not filled) |
| Count | `text-muted text-sm` inside the field on desktop, below it on mobile |
| Confirmation card (desktop) | `ds-card`, radius 20px, padding 18px 20px; icon `check_circle` FILL 1 `text-good`; title `text-ink 16px/600`; Deshacer `ds-btn ds-btn--ghost` with `text-acc-ink font-semibold`; close `ds-icon-btn ds-icon-btn--sm` |
| Confirmation card (mobile) | inverted: `bg-ink text-bg`, Deshacer text `text-acc-soft`, close icon `text-bg` |
| Errors | inline load error `bg-err-bg text-err-ink rounded-[14px] p-4`; field-less |
| Mode selector | `app-segmented` variant `segmented` (its own tokens) |
| Date pill | `ds-context-pill` |

No `#hex`, `rgb()` or Material palette colors in new styles; if a value is missing, it is added to
`docs/design-system.md` first (design-system §8).

### Type

IBM Plex Sans throughout (already global). Search input 18px desktop / 16px mobile (16px avoids iOS
zoom). Names 15px/600, course 14px/400 `muted`, help line 15px `muted`, card title 16px/600, buttons
14–15px/600. Sentence case everywhere.

### Layout

Desktop ≥ 1024px (Buscar):

```
Inasistencias                                    (h1, existing)
[ Registrar | Listado ]                          (existing tab bar)
┌ column max-width 760px, gap 16px ─────────────────────────────┐
│ [🔍 Buscar estudiante | ☰ Lista del curso]  [📅 Hoy, martes 8 de diciembre ▾] │
│ Escribe el nombre de cualquier estudiante del colegio y anota  │
│ su falta o atraso. Se guarda al instante.                      │
│ ┌ search 60px ───────────────────────────── 3 coincidencias ┐ │
│ └───────────────────────────────────────────────────────────┘ │
│ ┌ results ───────────────────────────────────────────────────┐ │
│ │ Morocho Tacuri Jhon / 8vo A               [Falta] [Atraso] │ │
│ │ Morales Pinos Ana Lucía / 10mo B      ✓ Falta anotada hoy  │ │
│ └────────────────────────────────────────────────────────────┘ │
│ ┌ card role=status ──────────────────────────────────────────┐ │
│ │ ✔ Falta anotada a Morales Pinos Ana Lucía, 10mo B  Deshacer ✕│ │
│ └────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────┘
```

Left-aligned column; the right side stays empty in this part (part 2 puts "Anotadas hoy" there, 460px).
Tablet 768–1023px: same column, full width of the content area. Mobile < 768px: mode selector full width
(options `flex: 1`), date pill full width below it, help line hidden (the field's placeholder carries it),
search field 52px, result rows keep name/course left and the two buttons right (`gap: 8px`, padding
`0 12px`); the card is `position: fixed; left: 12px; right: 12px; bottom: 12px` above content (z-index
below dialogs), and the results list gets `padding-bottom` equal to the card height while it shows, so
the last row is never hidden.

Lista del curso: the panel starts with the same mode row; below it, `ds-label` "Curso" and a
`mat-form-field.ds-field` select (max-width 320px desktop, full width mobile); then a `ds-card` with a
header row (`N estudiantes` `text-muted text-sm` left, `ds-search` right, full width on mobile) and the
rows: number (`text-muted`, tabular figures, 28px column), name 15px/500, `Falta hoy`/`Atraso hoy` as
`ds-type-mark ds-type-mark--f`/`--at`, buttons as in Buscar. Rows separated by `border-t border-line`,
padding 10px 16px.

### Interaction states

- Hover (pointer devices): result row `bg-fill`; Falta/Atraso buttons darken via `ds-btn` hover; no
  hover on the card.
- Focus: design-system ring (`outline 3px var(--color-acc)`, offset 2px) on every button, the pill and
  the select; the search field draws its 2px inset `acc` ring on `:focus-within` (as `ds-search`).
- Selected: mode option per `app-segmented`.
- Disabled: the busy row's buttons and Deshacer while its request runs use `disabled` (50% opacity, no
  hover, per `ds-btn`).
- Results are a plain list of rows with buttons (no `role="listbox"`: the rows hold two buttons each,
  which a listbox option cannot contain). Each button has an `aria-label` with the student's name.

### Motion

One: the confirmation card appears with a 120ms opacity + 4px translate, because it answers the click;
`prefers-reduced-motion` drops it (the global rule already does). Nothing else animates.

### UI copy (every new string)

| Where | Text |
| ----- | ---- |
| Tab | `Registrar` |
| Mode selector name / options | `Forma de registrar` / `Buscar estudiante`, `Lista del curso` |
| Preference loading | `Cargando…` |
| Preference save error | `No se pudo recordar tu elección. Se usará solo en esta visita.` |
| Date pill (`aria-label` "Fecha") | `Hoy, martes 8 de diciembre` / `Lunes 7 de diciembre` |
| Help line | `Escribe el nombre de cualquier estudiante del colegio y anota su falta o atraso. Se guarda al instante.` |
| Search field | `aria-label` `Nombre del estudiante`, placeholder `Nombre o apellido` |
| Count | `1 coincidencia` / `N coincidencias` |
| Over the limit | `Mostrando 8 de N. Escribe más para afinar.` |
| No match | `Ningún estudiante coincide con "<q>". Revisa la escritura o prueba con el apellido.` |
| No year | `Elige un año lectivo arriba para buscar estudiantes.` |
| Loading students | `Cargando estudiantes…` |
| Load error / button | `No se pudo cargar la lista de estudiantes.` / `Reintentar` |
| Day absences error | backend `error` or `No se pudieron cargar las faltas del día` |
| Buttons / `aria-label` | `Falta`, `Atraso` / `Anotar falta a <nombre>`, `Anotar atraso a <nombre>` |
| Anotada | `Falta anotada hoy`, `Atraso anotado hoy`, `Falta anotada el 7 de diciembre`, `Atraso anotado el 7 de diciembre` |
| Already had it | `<nombre> ya tenía una falta anotada ese día.` / `<nombre> ya tenía un atraso anotado ese día.` |
| Save error | backend `error` or `No se pudo guardar` |
| Card | `Falta anotada a <nombre>, <curso>` / `Atraso anotado a <nombre>, <curso>`; `Deshacer`; close `aria-label` `Cerrar aviso` |
| Undo done | `Se quitó la falta de <nombre>.` / `Se quitó el atraso de <nombre>.` |
| Undo error | backend `error` or `No se pudo deshacer. Revisa en Listado.` |
| Lista: label / empty | `Curso` / `Elige un curso para ver su lista.` |
| Lista: count | `N estudiantes` / `N de M` |
| Lista: filter | placeholder `Buscar en la lista`, `aria-label` `Buscar en la lista del curso` |
| Lista: no match | `Ningún estudiante coincide con "<q>"` |
| Lista: buttons / marks | `Falta`, `Atraso` / `Falta hoy`, `Atraso hoy` |
| Photo not-found toast | `Busca "<nombre>" en la pestaña Registrar` |

## Test approach

- `tests/absence_register_search.test.mjs` (`node --test tests/*.test.mjs`): table-driven over the pure
  helpers.
- `e2e/mocked/absences-register.spec.ts` (`pnpm e2e`, projects `mocked` and `mocked-tablet`): every
  `/api` call mocked (`api.on`), behavior asserted through roles/text and `api.calls` (method, path,
  body). R9 colors are compared with `getComputedStyle(document.documentElement).getPropertyValue(
  '--color-f-soft')` resolved in the same page, in light and dark (`localStorage.darkMode`, as
  `app-shell.spec.ts` `forceTheme` does). Mobile cases set the viewport to 390×844. Dates are pinned with
  `page.clock.setFixedTime('2026-12-08T10:00:00')`.
- No test reads the text of `src/`, `package.json` or a lockfile.
