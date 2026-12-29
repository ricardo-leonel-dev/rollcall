# Design — dashboard_period_comparison (feature 109)

Conventions: `docs/architecture.md` (signals, `firstValueFrom`, no cross-feature imports), `docs/conventions.md`
(inline template/styles, import order), `docs/design-system.md` (tokens, `ds-*`, 44px targets). Builds on features
107 and 108 (`specs/redesign_dashboard_layout/`, `specs/dashboard_today_band/`): same two files, same split between
pure functions in `dashboard-view.ts` and wiring in the component.

## Files

| File | Change |
| ---- | ------ |
| `src/app/core/models/index.ts` | Add `NonSchoolDay` (`{ id; date; reason; createdBy; createdByName; createdAt }`), type only. |
| `src/app/features/dashboard/dashboard-view.ts` | Pure functions below. **Type-only imports** (`import type`): node tests import this file directly and cannot resolve value imports between `src` `.ts` files without extensions (lesson from feature 114). |
| `src/app/features/dashboard/dashboard.component.ts` | Comparison and old-unjustified signals, `loadComparison()`, `loadOldUnjustified()`, template additions, `seeCourse()`, `absencesReadable` from the permissions load. |
| `tests/dashboard_view.test.mjs` | Unit tests of the new functions (pass `today` explicitly). |
| `e2e/mocked/dashboard.spec.ts` | New tests; `mockApi` gains `/api/non-school-days` (`[]`) and `/api/absences` (`[]`) because the fixture fails on any unmocked `/api` call; the summary mock answers the previous-period query separately; update the two feature-107 assertions that the comparison is absent (lines asserting `vs. .* anteriores` and `Faltas vs. período anterior` have count 0). |

No backend change (backend #98 is merged; `GET /api/absences` and `GET /api/dashboard/summary` already take the needed
params), no new design-system token, no change in `src/app/features/justifications/` (it already reads `course` and
`enrollmentId`; opening the Justificar flow instead of Historial is feature 84's note).

## `dashboard-view.ts` signatures

```ts
export interface PreviousPeriod { from: string; to: string; schoolDays: number }

// S1. null when the range cannot be compared (Año completo, incomplete/inverted custom, starts after today).
// Otherwise { from: end − 365, to: end }, end = min(range.to, today).                         R2 a, d
export function comparisonLookup(range: DashboardRange, today: string): { from: string; to: string } | null;

// R1 a–l. nonSchool = dates from /api/non-school-days; lookupFrom = comparisonLookup().from;
// yearStart = selected academic year startDate (null = no check).
export function previousPeriod(
  range: DashboardRange, today: string, nonSchool: readonly string[],
  lookupFrom: string, yearStart: string | null,
): PreviousPeriod | null;

export interface ComparisonWords { kpi: string; current: string; previous: string }
// R3 a–e (S4 table). schoolDays = PreviousPeriod.schoolDays.
export function comparisonWords(range: DashboardRange, schoolDays: number, mobile: boolean): ComparisonWords;

export interface Delta { direction: 'up' | 'down' | 'equal'; text: string } // '+9' | '−4' (U+2212) | 'Sin cambio'
export function delta(current: unknown, previous: unknown): Delta;            // R4 a–d, R5 a–c (count() coercion)

// R5: CourseRow gains `delta: Delta | null`; null when previous is null (no comparison).
export function courseRows(byCourse, previousByCourse: DashboardSummary['byCourse'] | null): CourseRow[];

export interface DoubledItem { course: string; type: 'F' | 'AT'; current: number; previous: number; title: string; detail: string }
// R6 a–i, R3 f–g. Empty when previous total (F + AT) is 0 (S8).
export function doubledItems(current: DashboardSummary, previous: DashboardSummary, words: ComparisonWords): DoubledItem[];

// S10/S15. Id of the single course with exactly that name, else null.
export function courseIdByName(courses: readonly Course[], name: string): number | null;

export interface PendingStudent { enrollmentId: number; studentName: string; course: string; count: number; oldest: string; detail: string }
export interface OldUnjustified { total: number; oldest: string | null; title: string; detail: string; students: PendingStudent[] }
// R8 c–f, R9 a–e. absences = /api/absences rows (already filtered by the backend).
export function oldUnjustified(absences: readonly Absence[], today: string): OldUnjustified;

// R8 a. today − 4 calendar days.
export function oldUnjustifiedCutoff(today: string): string;

// "26 de noviembre", "26 de noviembre de 2025" when the year differs from today's.            R8 e
export function longDate(date: string, today: string): string;
```

`courseRows` keeps its current single-argument behavior when called with `null` (feature 107 tests still pass with
one argument: make the second parameter optional, default `null`).

## Component wiring

- Signals: `nonSchoolDays`, `previous` (`PreviousPeriod | null`), `previousSummary`, `comparisonLoading`,
  `comparisonError`; `oldAbsences`, `oldLoading`, `oldError`; `absencesReadable`; `reviewOpen`.
- `loadComparison()`: own `comparisonRequestId` guard. Clears previous state; `comparisonLookup()`; if null stop.
  GET non-school-days → `previousPeriod()`; if null stop; GET summary with `academic_year_id`, `course_id`,
  `date_from`/`date_to` of the previous period → `normalizeSummary`. Any failure → `comparisonError`, no toast.
  Called from `ngOnInit`, `pickRange`, `applyCustomRange`, `pickCourse` (next to each `loadSummary()` call), and
  after `clearSummary()` it is cleared too (incomplete custom).
- `loadOldUnjustified()`: own guard; skipped while `absencesReadable()` is false. Called after `loadPermissions()`
  resolves and from `pickCourse`. Superadmin: `absencesReadable` true without the permissions request.
- `loadPermissions()` sets `absencesReadable = canReadResource(rows, 'absences', isSuperAdmin)` from the response it
  already fetches (still one `/api/permissions/me` request).
- `seeCourse(id)`: `pickCourse(id)` then focus the course pill (template ref `coursePill`, `focus()` after the
  signal update).
- `justifyParams(student)`: `{ course, enrollmentId }` using `courseIdByName`; link shown when non-null and
  `auth.canAccessModule('justifications')`.
- `isMobile()` (exists) selects the mobile KPI wording.

## Error paths

| Failure | Result |
| ------- | ------ |
| non-school-days or previous summary 500 | comparison error line + "Reintentar" (period card); rest renders |
| `/api/absences` 500 | old-unjustified error line + "Reintentar" (Para atender) |
| permissions request fails | no old-unjustified request (existing `catch(() => null)`) |
| late answer after range/course change | discarded by its request id |
| main summary 500 | unchanged (error card); comparison and old-unjustified results are not shown because the cards are not rendered |

## Discarded alternatives

- **Previous period = same number of calendar days.** Rejected by Ricardo (Q11): weekends and holidays would make
  the two windows uneven.
- **One non-school-days call per window (current, then previous).** Rejected: the previous window's start depends on
  the non-school days themselves, so it would need repeated calls; one 366-day call (the backend maximum) covers
  every preset and quarter.
- **Fetch the per-student list from the dashboard summary (backend change).** Rejected: `GET /api/absences` already
  filters by type, justification and date, and is scoped by course on the backend; no backend feature needed.
- **Old unjustified faltas follow the date range.** Not chosen (S11): with "Hoy" or "Ayer" nothing could ever be
  older than 3 days, so the alert would vanish for the most used presets. Open for Ricardo.
- **Show a "Sin comparación" text when there is no previous period.** Rejected: new content not in the canvas; the
  KPIs simply show no delta, as for "Año completo".

## Visual direction

Written with the `frontend-design` skill loaded, constrained by the approved boards (`RClaro`, `ROscuro`, `RMovil`)
and `docs/design-system.md`: no new tokens, no new motion beyond the "Revisar" expand.

### Palette (tokens only)

| Element | Token / class |
| ------- | ------------- |
| Delta up (worse) | text + icon `var(--color-bad)` |
| Delta down (better) | `var(--color-good)` |
| Equal ("Sin cambio", "igual") | `var(--color-muted)` |
| "vs. …" line under the KPI | `var(--color-muted)`, 13px |
| Item icon tile ("Revisar" and "duplicó" items) | background `var(--color-acc-soft)`, icon `var(--color-acc)` (as the boards) |
| 5+ alert icon tile | unchanged (`F_soft` / `F_ink`) |
| Item title | `var(--color-ink)`, 16px/600 |
| Item detail, list row meta | `var(--color-muted)`, 14px, line-height 1.45 |
| Item divider | `border-top: 1px solid var(--color-line)` (existing `.row-line`) |
| Error line | `var(--color-err-ink)` text, 14px, inline (no filled box, the card stays) |
| Buttons | "Ver curso", "Revisar"/"Ocultar", "Justificar", "Reintentar": `ds-btn ds-btn--soft` |

### Type

Inherits the dashboard's family and scale (design-system §1). KPI delta number 14px/500 with `tabular-nums`;
Cursos delta 15px like the other cells, `tabular-nums`, right-aligned.

### Layout per breakpoint

- **KPI (all widths):** under the value, one row: icon 18px + number (gap 4px); next line the "vs. …" text. The
  value and delta sit on the same line on desktop (`flex items-baseline gap-2.5`), as the board; on < 768px the
  delta wraps under the value. Justificadas has no delta.
- **Cursos table:** new last column header "Faltas vs. período anterior" (13px/600 muted, right-aligned, wraps to
  two lines on narrow screens); cell `inline-flex items-center gap-0.5`, icon 16px.
- **Para atender item:** `li` = `flex items-center gap-3.5 py-4 row-line`; icon tile 40×40 radius 12px; text column
  `flex-1 min-w-0`; button `flex-none`. Below 400px the row wraps (`flex-wrap`) and the button goes under the text,
  left-aligned with it (`ml-[54px]`).
- **"Revisar" list:** directly under its item, inside the same `li`'s following block, indented to the text column
  (`pl-[54px]` desktop, `pl-0` < 400px). Rows like the 5+ alert rows: `min-h-[44px] py-2.5 row-line`, name 15px/500
  ink, meta 14px muted, "Justificar" right.
- **Comparison error:** a line under the KPI row of the period card: text + "Reintentar" in one flex row, wrapping.

### Interaction states

- Buttons: `ds-btn` hover/focus/disabled as the design system; focus ring `3px solid var(--color-acc)`, offset 2px.
- "Revisar": `aria-expanded`, `aria-controls` pointing to the list id; label switches to "Ocultar". While closed the
  list is not rendered.
- Loading (comparison or old unjustified): nothing rendered for that part (no spinner, no placeholder), so no layout
  jump beyond the part appearing.

### Motion

Only the "Revisar" expand: the list fades in (opacity 0 → 1, 150ms ease-out); none under
`prefers-reduced-motion: reduce`.

### UI copy (every new string)

- KPI: `+9` / `−4` / `Sin cambio`, then the S4 "vs. …" text.
- Cursos header: `Faltas vs. período anterior`; equal cell `igual`.
- `<curso> duplicó sus faltas` / `<curso> duplicó sus atrasos`; from 0: `<curso> subió sus faltas|atrasos`.
- Detail: `<N> faltas|atrasos <current>; <M> <previous>` (`1 falta`, `1 atraso`; `ninguno` for 0).
- `Ver curso`.
- `<N> faltas sin justificar de hace más de 3 días` / `1 falta sin justificar de hace más de 3 días`.
- `La más antigua es del <d> de <mes>[ de <año>]` / `Es del <d> de <mes>[ de <año>]`.
- `Revisar` / `Ocultar`.
- Row meta: `<curso> · <N> faltas · desde el <d> de <mes>[ de <año>]` (`1 falta`).
- `Justificar`.
- `No se pudo comparar con el período anterior.` + `Reintentar`.
- `No se pudieron cargar las faltas sin justificar.` + `Reintentar`.
