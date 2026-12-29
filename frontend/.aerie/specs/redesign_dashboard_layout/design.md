# Design — redesign_dashboard_layout (feature 107)

Conventions: `docs/architecture.md` (layers, signals, `firstValueFrom`, no cross-feature imports),
`docs/conventions.md` (inline template/styles, import order), `docs/design-system.md` (tokens, `ds-*`, sizes). When
the mockup and the design system disagree on sizes (44px targets, radii), the design system wins, as in features
79/80.

## Files

| File | Change |
| ---- | ------ |
| `src/app/core/models/index.ts` | `DashboardSummary`: add `absencesByDay[].absences/tardies`, `byCourse[].justifiedAbsences/justifiedTardies`, `topStudents[].enrollmentId` (backend 96). |
| `src/app/features/dashboard/dashboard-view.ts` | **New.** Pure functions, type-only imports, no Angular (so `node --test` can import the `.ts`, like `home-modules.ts`). |
| `src/app/features/dashboard/dashboard.component.ts` | Rewritten template/styles; Chart.js, `app-chapter-header`, `app-quarter-selector`, `mat-select`, tooltip and donut removed. |
| `src/app/shared/components/citation-dialog/citation-dialog.component.ts` | **Moved** from `features/citations/` (`git mv`), only import paths change. |
| `src/app/features/citations/citations.component.ts` | Import path of the dialog only. |
| `tests/dashboard_view.test.mjs` | **New.** Unit tests of `dashboard-view.ts`. |
| `e2e/mocked/dashboard.spec.ts` | **New.** Mocked Playwright spec, desktop 1440×900 and `@responsive`; mobile via `page.setViewportSize({ width: 390, height: 844 })`. |

`chart.js` stays in `package.json` (no other consumer; removing a dependency is outside this feature).

## `dashboard-view.ts` signatures

```ts
export type RangePreset = 'today' | 'yesterday' | '7d' | '15d' | '30d' | 'full' | 'custom' | 'quarter';
export interface DashboardRange { preset: RangePreset; from: string | null; to: string | null; quarterId: number | null }

export function greeting(now: Date, fullName: string | null, username: string | null): string;          // R1 a-d
export function resolvePresetRange(preset: RangePreset, today: string): { from: string | null; to: string | null }; // R2 d,e,h
export function initialRange(quarters: Quarter[], defaultQuarterId: number | null): DashboardRange;     // R2 b,c
export function rangeMenuSections(quarters: Quarter[]): RangeMenuSection[];                              // R2 a,g
export function rangeLabel(range: DashboardRange, quarters: Quarter[]): string;                          // pill + card title
export function formatRangePhrase(from: string, to: string): string;                                      // R1 e-j, R2 j
export function contextSubtitle(range: DashboardRange, quarters: Quarter[], year: AcademicYear | null, today: string): string; // R1 e-i
export function validateCustomRange(from: string | null, to: string | null): 'incomplete' | 'inverted' | 'ok'; // R2 i,k
export function normalizeSummary(raw: DashboardSummary): DashboardSummary;                                // S14: Number() on every count
export function periodKpis(s: DashboardSummary): { faltas: number; atrasos: number; justifiedPercent: number | null; justifiedFaltas: number }; // R4
export function chartDays(range: DashboardRange, year: AcademicYear | null, byDay: DashboardSummary['absencesByDay'], today: string): ChartDay[]; // R5
// ChartDay = { date, weekday: 'L'|'Ma'|'Mi'|'J'|'V'|'S'|'D', day: number, absences, tardies, weekStart: boolean, labelled: boolean }
export function alertStudents(s: DashboardSummary): DashboardSummary['topStudents'];                       // R6 (>= 5 unjustified)
export function alertTitle(n: number): string;                                                            // R6 a,b
export function stripDays(range: DashboardRange, year: AcademicYear | null, today: string): string[];     // S8: last 10 school days
export function studentStrip(days: string[], breakdown: Breakdown[]): StripCell[];                         // R8 b-e, j-m; 'F' | 'AT' | 'FJ' | 'ATJ' | null, precedence F > AT > FJ > ATJ (S8)
export function stripLabel(cells: StripCell[]): string;                                                    // S9
export function courseRows(byCourse: DashboardSummary['byCourse']): CourseRow[];                           // R9: sorted, barPercent, justifiedPercent|null
export function seeAllQueryParams(range: DashboardRange, courseId: number | null, year: AcademicYear | null, byDay: DashboardSummary['absencesByDay']): Record<string, string>; // R10 b-d, g-h (S12: year dates, else first/last day of byDay, else none)
```

Dates are `YYYY-MM-DD` strings throughout (lexicographic compare, as `computeDefaultQuarter` does); weekday is
computed with `new Date(y, m-1, d).getDay()` (local, never `Date.parse` of an ISO string, which is UTC). Month names:
a constant `MONTHS_ES` array — no `toLocaleDateString` (output differs between ICU builds, which would make tests
host-dependent).

Percent rounding: `Math.round(x * 100 / total)`; `null` when total is 0, rendered "—".

## Component data flow

- Signals: `range`, `courseId`, `summary`, `loading`, `loadError`, `courses`, `citeFlags`, `citingId`.
  `computed()`: `kpis`, `days`, `alerts`, `strips`, `rows`, `subtitle`, `isMobile` (from a `matchMedia('(max-width:
  767px)')` listener stored in a signal, removed on destroy).
- `ngOnInit`: `range.set(initialRange(...))`, load courses, then `loadSummary()`; in parallel resolve the cite gate:
  superadmin → allowed; else one `GET /api/permissions/me` (`OWN_PERMISSIONS_URL`), then
  `canReadResource(rows,'citaciones') && resolveResourcePermissions(rows,'citaciones').canCreate`; failure → hidden.
  (`loadOwnResourceFlags`/`loadOwnReadPermission` each issue a request; call the URL once and use the two pure
  resolvers.)
- `loadSummary()`: builds the same query string as today (P2); a request counter discards stale responses (R12 d);
  `try/catch` → `NotificationService.error('No se pudo cargar el resumen.')` + `loadError.set(true)`.
- `cite(s)`: `citingId.set(s.enrollmentId)`; `GET /api/citations?course_id=${s.courseId}&academic_year_id=${year}`;
  find `row.enrollmentId === s.enrollmentId`; open `CitationDialogComponent` with `{ width: '560px', data:
  { enrollmentId, studentName: row.studentName, whatsappLink: row.whatsappLink, pendingCitations:
  row.citations.filter(c => c.status === 'pending') } }` — same data shape as `citations.component.ts`. Errors per R7
  g/h. `finally` clears `citingId`. `afterClosed()` is not used (R7 i).
- Row navigation: `router.navigate(['/absences'], { queryParams: { course, student } })` (unchanged). "Ver todo":
  `router.navigate(['/absences'], { queryParams: seeAllQueryParams(range, courseId, year, summary.absencesByDay) })`; `tab=listado` is the existing key
  (`absences-tabs.util.ts`); `absences.component.ts` already restores `tab`, `course`, `dateFrom`, `dateTo`.

## Error paths

| Path | Behavior |
| ---- | -------- |
| Summary fails | toast + error card + "Reintentar" (R12) |
| `/api/courses` fails | toast "No se pudieron cargar los cursos."; course menu shows only "Todos los cursos" |
| Permissions fail | "Citar" hidden, silent (R7 c) |
| Roster fails / row missing | toast, no dialog (R7 g,h) |
| Custom range inverted | inline `ds-field-error`, no request (R2 k) |

## Discarded alternatives

1. **Keep Chart.js for the daily chart.** Rejected: canvas colors are read once from computed styles, so a theme
   toggle needs a manual re-render hook; the current code already hardcodes `#f1ece0` and `#6366f1` fallbacks. A
   stacked bar of ≤ ~100 days is plain HTML/CSS (flex columns, heights in %) that follows tokens on its own (R11 c)
   and is testable from `chartDays()`.
2. **Import `CitationDialogComponent` from `features/citations` directly.** Rejected: `docs/architecture.md` forbids
   cross-feature imports; a dialog used by two features belongs in `shared/components/`.
3. **`GET /api/citations?enrollment_id=…&status=pending` for pending citations.** Rejected: it does not return
   `whatsappLink` or `studentName`; the roster call returns all three in one request and is what the citations
   screen already passes to the dialog.
4. **Keep the separate `app-quarter-selector`.** Rejected by Ricardo (Q8 option A).
5. **Default to "Últimos 15 días" as in the mockup.** Rejected (S1).

## Coverage granularity

Unit tests cover the rule math (R1–R10 cases that are pure functions). The mocked e2e spec covers what the user sees
and does; one e2e test may assert several requirements when it exercises each (listed by id in `impl.md`). P1 and
R13 share one absence test per role (admin, superadmin).

## Visual direction

Written with the `frontend-design` skill loaded. The direction is already fixed by the approved mockup and
`docs/design-system.md`; this section translates it to tokens. Restraint: the one memorable element is the 10-day
strip; everything else is quiet cards.

### Palette (component styles, `var(--color-*)` only)

| Element | Token |
| ------- | ----- |
| Page | `--color-bg` (shell) |
| Cards | `ds-card` (`--color-card`, radius 22px, shadow token) |
| Text / secondary | `--color-ink` / `--color-muted` |
| Pills, empty strip cell, bar track, soft buttons | `--color-fill` |
| Dividers, grid lines, week separators | `--color-line` (separators `border-left: 1px dashed`) |
| Falta (bar, strip cell, mark) | `--color-f`; outlined "Falta justificada" = `box-shadow: inset 0 0 0 2px var(--color-f)` |
| Atraso | `--color-at`; outlined "Atraso justificado" = `box-shadow: inset 0 0 0 2px var(--color-at)` |
| "Para atender" icon tile | bg `--color-f-soft`, icon `--color-f-ink` |
| Links ("Ver todo") | `--color-acc-ink`, weight 600 |
| Chart tooltip | bg `--color-ink`, text `--color-bg` |
| Error card text | `--color-err-ink` on `--color-err-bg` |

No hex, `rgba()` or Tailwind palette colors in the component. Counts and labels never use `--color-f`/`--color-at` as
text color (design-system rule); color always comes with a mark + text.

### Type

IBM Plex Sans (global). h1 30px/600, `letter-spacing: -0.02em` (26px under 768px); subtitle 16px `muted` (14px
mobile); card h2 18px/600 (17px mobile); KPI value 32px/600 `-0.02em`, KPI label 14px `muted`; table header 13px/600
`muted`; body 15px; axis labels 12px `muted`; tabular numbers (`font-variant-numeric: tabular-nums`) on counts.

### Layout

```
≥1024px  padding 32px, gap 24px
┌ h1 Buenos días, María ─────────────────── [date_range Rango ▾] [class Curso ▾] ┐
│ subtitle                                                                         │
├──────────────── Para atender ──────────┬──────────── <range label> ─────────────┤
│ person_alert  N estudiantes tienen …   │ Faltas 74 | Atrasos 31 | Justif. 36 %  │
│  Kevin Naula · 10mo A · 7 faltas [Citar]│ [stacked bars, 200px high]            │
├──────────────────── Estudiantes con más inasistencias ── legend ───────────────┤
│ Estudiante | Curso 140px | strip 10×20px gap 4 | Total F AT | chevron            │
├──────────────────── Cursos ────────────────────────────────────────────────────┤
│ Curso | Faltas [bar 120px] n | Atrasos | Justificadas                            │
└──────────────────────────────────────────────────────────────────────────────────┘
768–1023px: same blocks, one column; filters stay right of the greeting if they fit, else wrap below.
<768px: padding 16px, gap 16px; greeting; filters stacked full width; Para atender; period card (KPIs 3 columns,
  Justificadas included); "Más inasistencias" + "Ver todo" (name and course on line 1, strip and totals on line 2);
  Cursos table (Curso | Faltas | Atrasos | Justif.; bar hidden under 400px, number kept).
```

Grid `grid-template-columns: 1fr 1fr; align-items: start` only at ≥ 1024px. Card padding 24px 28px (18px mobile).
Students and Cursos rows: 10–11px vertical padding, `border-top: 1px solid var(--color-line)`, min height 44px.

### Components

- Range and course pills: `ds-context-pill` + `mat-menu` (pattern of `shared/layout/context-pills.component.ts`:
  `role="menuitemradio"`, `aria-checked`, `check` icon on the current item). Range menu section headings are
  non-interactive 13px/600 `muted` items ("Días", "Trimestres"), separated by `mat-divider`. Icons `date_range`,
  `class`, `expand_more` (`aria-hidden`).
- Personalizado: two `ds-field` datepickers labelled with `ds-label` "Desde" / "Hasta", inline under the filters.
- "Citar": `ds-btn ds-btn--soft` (44px); disabled while loading with `aria-busy="true"`.
- Student row: a `<a>`/`<button>` covering the row (keyboard focusable, Enter navigates), `chevron_right` at the end
  (desktop only).
- Strip cell 20×20px, radius 5px; filled cells use the type token as background; outlined cells keep `--color-fill`
  as background with the inset ring of the type token; empty cell `--color-fill`. Each cell also carries its state in
  text for assistive tech via the row's strip label (S9). Legend marks 12px radius 5px, same filled/outlined styles.
- Chart: each bar a focusable `<li>` with `aria-label` "Ma 9: 6 faltas, 2 atrasos"; Atraso segment on top with
  radius 4px on its top corners; 4 horizontal grid lines with Y ticks (0 and 3 rounded steps of the max).
- Loading: text "Cargando el resumen…" inside the cards area (`aria-busy` on the container). No skeleton shimmer.

### States

Hover on rows: background `--color-fill`. Focus: global `:focus-visible` ring (3px `acc`, offset 2px). Selected menu
item: check icon + `aria-checked`. Disabled "Citar": 50 % opacity (`ds-btn` rule).

### Motion

None added. Only the existing 120ms `ds-*` transitions; `prefers-reduced-motion` already handled globally.

### Copy (every new string)

| Where | Text |
| ----- | ---- |
| Greeting | "Buenos días" / "Buenas tardes" / "Buenas noches" + ", <nombre>" |
| Range pill aria-label | "Rango de fechas, <label>" |
| Course pill aria-label | "Curso, <label>" |
| Menu sections | "Días", "Trimestres" |
| Menu items | "Hoy", "Ayer", "Últimos 7 días", "Últimos 15 días", "Últimos 30 días", <quarter names>, "Año completo", "Personalizado" |
| Custom fields | "Desde", "Hasta"; error "La fecha Desde debe ser anterior o igual a Hasta." |
| KPIs | "Faltas", "Atrasos", "Justificadas", "X de Y faltas", "Sin faltas en este período" |
| Chart | aria "Faltas y atrasos por día"; summary "N faltas y M atrasos en K días hábiles"; empty "Sin faltas ni atrasos en este período. Prueba con otro rango de fechas." |
| Para atender | "Para atender"; "N estudiantes tienen 5 o más faltas sin justificar" / "1 estudiante tiene 5 o más faltas sin justificar"; row "N faltas sin justificar"; "Citar"; empty "Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar en este período." |
| Citar errors | "Este estudiante ya no figura en la nómina del curso."; "No se pudo abrir la citación." |
| Students | "Estudiantes con más inasistencias" (mobile "Más inasistencias"); legend "Falta", "Falta justificada", "Atraso", "Atraso justificado"; headers "Estudiante", "Curso", "Total"; "Ver todo"; empty "Ningún estudiante tiene faltas o atrasos sin justificar en este período."; strip label "En los últimos 10 días hábiles: N faltas, N faltas justificadas, N atrasos, N atrasos justificados" (zero parts omitted, singular for 1; all zero → "Sin registros en los últimos 10 días hábiles") |
| Cursos | "Cursos"; "Curso", "Faltas", "Atrasos", "Justificadas"; empty "Sin registros en este período. Prueba con otro rango de fechas." |
| Loading / error | "Cargando el resumen…"; "No se pudo cargar el resumen."; "Reintentar"; "No se pudieron cargar los cursos." |
