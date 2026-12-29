# Design — withdrawal_stats_panel

Conventions: `docs/architecture.md` / `docs/conventions.md` (standalone components, signals, `OnPush`, inline
templates, `firstValueFrom` over `HttpClient`). This design only records the choices made inside those boundaries and
follows the patterns feature 51 already shipped in the same folder.

## Backend contract (shipped)

Source: `../backend/src/controllers/student-withdrawal.controller.ts` line 12,
`../backend/src/services/student-withdrawal.service.ts` `getStats` (lines ~548–620). The backend feature
`withdrawal_stats_date_and_reason_filters` shipped in PR #159 (merged to `staging`); the leader verified the shipped
`getStats` against this table on 2026-11-23.

| Item | Value |
|---|---|
| Route | `GET /api/student-withdrawals/stats`, registered before `/:id`; `requireInstitution`, `requirePermission('student-withdrawals','read')` |
| Query | `academic_year_id`, `course_id` (positive integers via `parseQueryInt`) |
| Query (added by `withdrawal_stats_date_and_reason_filters`, shipped) | `reason_id` (`parseQueryInt`), `date_from`, `date_to` (`parseQueryDate`, `YYYY-MM-DD`, on `withdrawal_date`, inclusive), validated like the list endpoint. Absent keys leave the response unchanged; with `reason_id`, `byReason` holds only that reason |
| Scope | institution of the request; `req.courseIds` (course-scoped users only count their courses) — server side, nothing to do here |
| Counted | `student_withdrawals` with `reverted_at IS NULL`, joined to non-deleted enrollments and students. `stats_visibility` is not read |
| Response | `{ total: number; byReason: { reasonId: number; reasonName: string; count: number }[] }` |
| `byReason` rows | without `reason_id`: every reason of the institution that is (not deleted and active) **or** has a count > 0; `count` 0 for active reasons without withdrawals. With `reason_id`: that reason only, even at count 0. `reasonName` is the raw name (no active flag in the response, S14) |
| Order | `count DESC, reasonName ASC` |
| `total` | sum of `byReason[].count` |
| Errors (`{ error }`) | 400 "Parámetros de consulta inválidos" (bad integer or date), 403 (no read / no institution) |

The dependency is done (requirements.md "Cross-project dependency"). T0 is still a quick re-check: the implementer
re-reads `getStats` first; if it differs from the table above, stop and ask for a spec amendment.

## Files

| File | Change |
|---|---|
| `src/app/core/models/index.ts` | add `WithdrawalReasonCount`, `WithdrawalStats` |
| `src/app/shared/utils/withdrawal.util.ts` | add pure helpers below (R1, R1c, R2, R4, R6) |
| `src/app/features/students/withdrawal-stats-panel.component.ts` | **new** — the panel (fetch + render + collapse, R1–R4, R6) |
| `src/app/features/students/withdrawn-students.component.ts` | place `<app-withdrawal-stats-panel>` between `.filter-bar` and the list; pass a `statsFilters` computed, a `statsCaption` computed and a refresh token; bump the token on reinstate outcomes (R5) |
| `tests/withdrawal_stats_panel.test.mjs` | **new** — `node --test`, same style as `tests/withdrawn_students_view.test.mjs` |
| `scripts/visual-smoke.mjs` | `withdrawal_stats_panel` capture and a `/api/student-withdrawals/stats` mock |

Estimated production diff: ~240–290 lines (panel ~170, util ~70, models ~10, host ~35). Within the 400-line budget.

## Signatures

`core/models/index.ts`:

```ts
export interface WithdrawalReasonCount {
  reasonId: number;
  reasonName: string;
  count: number;
}

export interface WithdrawalStats {
  total: number;
  byReason: WithdrawalReasonCount[];
}
```

`withdrawal.util.ts` (additions, pure, importable by the test with type stripping):

```ts
// The list filters minus `status`: Estado never reaches the stats (R3).
export type WithdrawalStatsFilters = Omit<WithdrawalListFilters, 'status'>;

// Query string without '?', key order academic_year_id, course_id, reason_id, date_from, date_to;
// null / '' values omitted; '' when all are empty. Same value formatting as buildWithdrawalListQuery (R2j).
export function buildWithdrawalStatsQuery(f: WithdrawalStatsFilters): string;

// Full URL: '/api/student-withdrawals/stats' plus '?<query>' only when the query is not empty (R2c).
export function withdrawalStatsUrl(f: WithdrawalStatsFilters): string;

// Whole percent, Math.round(count * 100 / total); 0 when total <= 0.
export function withdrawalReasonShare(count: number, total: number): number;

// "1 retiro vigente" / "N retiros vigentes" (R1a/d).
export function withdrawalStatsTotalLabel(total: number): string;

// 400/403 with backend `error` text -> that text; else 'No se pudieron cargar las estadísticas.' (R4c/d).
export function withdrawalStatsErrorMessage(err: unknown): string;

// Caption of the active stats filters (R1c, S13). Parts in query order, joined with ' · ':
//   year name, course name, withdrawalReasonLabel(reason), then the dates through formatWithdrawalDate:
//   both -> 'Del <from> al <to>', only from -> 'Desde <from>', only to -> 'Hasta <to>'.
// An id not found in its source list is skipped; reasons null (failed load) skips the reason part.
// Returns null when no part is left (R1c c10): the panel then renders no caption element.
// (adds `Course` to the existing `import type { … } from '../../core/models/index'`)
export interface WithdrawalStatsCaptionSources {
  years: readonly Pick<AcademicYear, 'id' | 'name'>[];
  courses: readonly Pick<Course, 'id' | 'name'>[];
  reasons: readonly Pick<WithdrawalReason, 'id' | 'name' | 'isActive'>[] | null;
}
export function withdrawalStatsCaption(
  f: WithdrawalStatsFilters,
  sources: WithdrawalStatsCaptionSources,
): string | null;

// Initial disclosure state (R6a/b): true when the viewport is at least 768px wide.
export const WITHDRAWAL_STATS_EXPANDED_MIN_WIDTH = 768;
export function withdrawalStatsInitiallyExpanded(viewportWidth: number): boolean;
```

`withdrawal-stats-panel.component.ts` (selector `app-withdrawal-stats-panel`, standalone, `OnPush`):

```ts
readonly filters = input.required<WithdrawalStatsFilters>();
readonly refreshToken = input(0);           // host increments it to force a reload (R5)
readonly caption = input<string | null>(null); // display text only; never read by the effect (R1c, S13)

// A string, so a new-but-equal filters object (e.g. after an Estado change recomputes the host's filters)
// does not re-trigger the effect: computed() only notifies when the URL text changes (R3a).
readonly url = computed(() => withdrawalStatsUrl(this.filters()));

readonly stats = signal<WithdrawalStats | null>(null);
readonly loading = signal(false);
readonly loadError = signal<string | null>(null);
readonly expanded = signal(withdrawalStatsInitiallyExpanded(window.innerWidth)); // read once (R6a/b/h)
readonly bodyId = `withdrawal-stats-body-${nextId++}`;                           // aria-controls target (R6d)
private loadSeq = 0;

constructor() {
  effect(() => {
    const url = this.url();
    this.refreshToken();
    untracked(() => this.load(url));
  });
}

async load(url = this.url()): Promise<void>; // seq guard like feature 51 (R2e); runs whether expanded or not (R6e)
share(row: WithdrawalReasonCount): number;   // withdrawalReasonShare(row.count, stats.total)
toggle(): void;                              // expanded.update(v => !v); no reload
```

The effect reads only `url()` and `refreshToken()`, and `url` never includes Estado or search, so those can never
reach it (R3). `caption()` is read only by the template (`@if (caption(); as text)` inside the expanded body), so a
caption change (e.g. the courses arriving after the first stats load) never sends a request. "Reintentar" calls `load()` with the current URL (R4e). `expanded` only gates the body in the template
(`@if (expanded())`); it is never read by the effect, so collapsing neither loads nor cancels a load.

Host `withdrawn-students.component.ts`:

```ts
readonly statsRefresh = signal(0);
// Derived from the same `filters()` the list uses, so the values match the list's (R2j).
readonly statsFilters = computed<WithdrawalStatsFilters>(() => {
  const { status, ...rest } = this.filters();
  return rest;
});
// Names the host already loaded for its own selects; same reason label as the Motivo select (feature 55).
readonly statsCaption = computed(() => withdrawalStatsCaption(this.statsFilters(), {
  years: this.academicYearContext.years(),
  courses: this.courses(),
  reasons: this.reasons(),
}));
// template, between .filter-bar and the list states:
// <app-withdrawal-stats-panel [filters]="statsFilters()" [caption]="statsCaption()" [refreshToken]="statsRefresh()" />
```

In `reinstate`: after the 200 branch, and in the error branch when `outcome.closeAndReload` is true, call
`this.statsRefresh.update(n => n + 1)`. `changeVisibility` is untouched (R5d).

## Flow

1. View opens → host effect loads the list; panel effect loads the stats with the context year and empty filters;
   both requests run in parallel, neither waits for the other (R4f/g). `expanded` is set from the viewport (R6a/b).
2. Topbar year, Curso, Motivo, Desde or Hasta changes → host reloads the list (existing); `statsFilters` changes →
   panel `url` changes → stats reload (R2), collapsed or not (R6e).
3. Estado → host reloads the list; `statsFilters` recomputes to an equal object, `url` text is unchanged → no stats
   request (R3a). Search → client-side filter only, nothing reaches the panel (R3b).
4. Reincorporar 200/404/409 → host bumps `statsRefresh` → stats reload (R5).
5. Toggle → `expanded` flips; nothing is requested (R6c).
6. Courses / reasons / years finish loading → `statsCaption` recomputes → only the caption text changes; no request.

## Error paths

| Where | Status | Behavior |
|---|---|---|
| stats | 400 / 403 | panel error state with backend text; "Reintentar" (400 also covers a backend that rejects a reversed date range, S11) |
| stats | other / network | "No se pudieron cargar las estadísticas."; "Reintentar" |
| stats | 401 | existing `errorInterceptor` logs out (unchanged) |
| stats | stale response | discarded by the sequence guard |
| list | any | unchanged feature 51 behavior; panel unaffected |

## Discarded alternatives

1. **Count reasons client-side from the list response** (no stats request). Rejected: the list follows Estado,
   Motivo, dates and search, so the counts would mean something different on every filter; it would never show
   zero-count active reasons; and it would duplicate the backend's definition of "counted" (active, non-deleted
   enrollment and student), which is what the shipped endpoint exists for.
2. **Inline the panel in `withdrawn-students.component.ts`.** Rejected: that file is already ~470 lines; a child
   component with its own signals keeps the stats load and its states isolated, and its effect structurally cannot
   react to filters the endpoint ignores.
3. **Send `status` to `/stats` too**, so Estado "Reincorporados" shows reverted counts. Rejected by the user
   (2026-11-21): reverted withdrawals are out of scope; the panel only counts active ones, and the endpoint does not
   read `status`, so sending it would make the request look filtered while the counts are not (R3c).
3b. **Client-side reason filter** (fetch all reasons, show only the selected one). Rejected: the backend dependency
   already returns only that reason with a matching `total`; filtering twice would hide a backend mismatch instead of
   showing it, and it would not help with the date range, which the client cannot compute from counts.
4. **Hide the panel when Estado is "Reincorporados".** Rejected: the panel is always about active withdrawals and says
   so in its title; toggling it by a filter it does not use would make it appear and disappear without a reason the
   user can see.
5. **A chart library (donut / bar chart).** Rejected: a handful of reasons reads better as a ranked list with counts,
   it adds no dependency, and it stays legible at 375px.
6. **Toggle only below `md`, always expanded on desktop.** Rejected: two code paths and a toggle that appears and
   disappears with the window width; a toggle at every width with a viewport-based default gives the requested mobile
   behavior with one template.
7. **Live `BreakpointObserver` that re-collapses / re-expands on resize.** Rejected: it would override the user's own
   choice when a tablet rotates; the viewport only decides the initial state (R6h).
8. **Persist the collapsed state in `localStorage`.** Rejected: not asked for, and a stale "collapsed" from a phone
   session would hide the panel on desktop; the default rule is predictable on every visit.
9. **Fixed caption sentence** ("Según el año, el curso, el motivo y las fechas seleccionados", the 2026-11-21 text).
   Rejected by the user (2026-11-23): it names every filter whether it is set or not, so it never tells which ones
   apply.
10. **The panel looks up the names itself** (inputs for the years / courses / reasons lists, or its own requests).
   Rejected: the host already holds those lists for its selects; passing one computed string keeps the panel's inputs
   small, keeps the lookup in a pure tested helper, and avoids a second `/api/withdrawal-reasons` request that could
   disagree with the Motivo select.

## Verification

- Level 1: `pnpm run build`.
- `node --test tests/withdrawal_stats_panel.test.mjs`: table-driven rows for `buildWithdrawalStatsQuery` /
  `withdrawalStatsUrl` (R2a–c, f–i, R3c: no `status`/search/visibility key), a parity row per filter combination
  asserting `reason_id`/`date_from`/`date_to` equal `buildWithdrawalListQuery`'s for the same input (R2j),
  `withdrawalReasonShare` (R1b/f/g, total 0), `withdrawalStatsCaption` (R1c c1–c11, one row each),
  `withdrawalStatsTotalLabel` (R1a/d, R6g), `withdrawalStatsErrorMessage`
  (R4c/d), `withdrawalStatsInitiallyExpanded` (375 → false, 767 → false, 768 → true, 1280 → true). Static source
  assertions (read as text) for: the panel effect reading only `url()` and `refreshToken()` and not `expanded`, the seq
  guard (R2e), the state copy (R1a, R4a/b, R6f), the `caption` input rendered inside the expanded body under
  `@if` and not read by the effect, the absence of the old fixed sentence, the toggle being a `<button>` with `[attr.aria-expanded]` and
  `[attr.aria-controls]`, the host binding of `statsFilters()` / `statsCaption()` / `statsRefresh()`, `statsCaption`
  calling `withdrawalStatsCaption` with `statsFilters()`, the context `years()`, `courses()` and `reasons()`, `statsFilters` derived from
  `filters()` without `status`, the host's `statsRefresh` bumps in `reinstate` and its absence in `changeVisibility` (R5).
- `node --test tests/withdrawn_students_view.test.mjs` unchanged and passing (P1).
- **Level 3 — functional smoke against a mocked API** (known env gap: the backend container is stale and the DB has
  no academic years; and the stats filters need the backend dependency). One-off Playwright script
  `progress/withdrawal_stats_panel/smoke.mjs` against the production build, `context.route('**/api/**', …)` with
  fixtures (auth/me, academic-years with two years, courses, reasons including one with `isActive:false`, permissions with `canDelete`, list, stats keyed by
  query, revert). It records every request URL. Assertions are **acceptance behavior** (visible text, request URLs,
  visibility, ARIA state), never DOM structure or class names:
  - at 1280: the panel text contains "5 retiros vigentes" and, per reason, its name with "3" / "60 %", "2" / "40 %",
    "0" / "0 %", in the fixture order;
  - caption: on open it reads exactly the active year's name; after Curso 3 "<year> · <course>"; after Motivo
    "… · <reason>"; after Desde and Hasta "… · Del dd/mm/yyyy al dd/mm/yyyy"; clearing Desde leaves "… · Hasta
    dd/mm/yyyy"; picking the inactive reason shows "<name> (inactivo)"; changing Estado or typing a search leaves it
    unchanged; the text "Según el año" never appears;
  - first stats URL is `/api/student-withdrawals/stats?academic_year_id=<active>`; after Curso 3 the next is
    `...&course_id=3`; after Motivo 5 it adds `reason_id=5` and the panel shows the single-reason fixture with
    "100 %"; after Desde / Hasta it adds `date_from` / `date_to` with the same values the list URL got; clearing Desde
    drops `date_from`; switching the topbar year sends the new id;
  - after changing Estado through all three options and typing in the search, the count of stats requests is unchanged
    and the panel text is unchanged, while list requests were sent; no stats URL ever contains `status`;
  - a stats fixture with `total: 0` shows "Sin retiros vigentes con estos filtros";
  - a stats 403 `{ error: 'Acceso denegado' }` shows that text; "Reintentar" re-sends the same URL; the list still
    renders its rows; and a list 500 with stats 200 still shows the counts;
  - confirming "Reincorporar" with a 200 sends one more stats request and the panel shows the new fixture's total;
    a 403 on revert sends none; saving "Cambiar visibilidad" sends none;
  - a delayed first stats response arriving after a second one does not replace the second's numbers;
  - at 375: on open, "5 retiros vigentes" is visible, no reason name is visible, the button named "Retiros vigentes por
    motivo" has `aria-expanded="false"`; clicking it shows the reason names and sets `"true"`; focusing it and pressing
    Enter collapses again; with it collapsed, picking Curso 3 sends a stats request, the panel stays collapsed and the
    summary shows the new fixture's total; a stats 500 while collapsed shows "No se pudieron cargar las estadísticas"
    in the summary and expanding shows "Reintentar";
  - at 1280: on open the reason names are visible and `aria-expanded="true"`.
  Record the real-backend check as pending until the stack is refreshed and the backend dependency ships (not Level 2).
- Level 4: `VISUAL_FEATURE=withdrawal_stats_panel node scripts/visual-smoke.mjs` at 1280 and 375: panel with counts
  (5+ reasons, so two columns filling row by row at 1280) and a caption with several filters, above the list (expanded at 1280, collapsed at 375, plus 375 expanded), panel empty state, panel error state.

## Visual direction

The `frontend-design` skill was loaded for the first draft; the 2026-11-21 amendment (toggle, collapsed summary) and
the 2026-11-23 amendment (neutral bar fill, row-wise two-column order, filter caption) were written by hand inside the
same rules. The panel lives inside the existing Cuaderno system and adds no new tokens.
Its one deliberate element is the **tally strip**: each reason is a line of the notebook with a thin ink bar that
fills to its share, like a column of tallies in the margin of an attendance book. No big-number KPI tiles, no chart:
the total sits in the heading line as a sentence, and everything else stays as quiet as the list below it.

- **Container:** one `.card` (`padding:16px 20px`, `margin-bottom:20px`), between `.filter-bar` and the list states.
- **Palette (existing tokens only):**
  - heading `var(--ink)`; total line `var(--ink-soft)`; caption `var(--muted)`;
  - reason name `var(--ink-soft)`; count `var(--ink)`; share `var(--muted-strong)`;
  - bar track `var(--border-soft)`; bar fill `var(--ink-soft)` at `opacity:.6` (user decision 2026-11-23: a neutral
    pencil-ink tone instead of the red `var(--stripe)`; it contrasts with the track in both themes: light `#44403c`
    over `#f1ece0`, dark `#d8cfc2` over `#2c2419`). No red anywhere in the panel except the error state;
  - zero-count row: name, count and share all `var(--muted)`, empty fill;
  - error icon `#b91c1c`, as feature 51.
- **Type:** heading `font-family:'Nunito',sans-serif; font-weight:700; font-size:16px`; total line `font-size:14px;
  font-weight:600`; caption `font-size:12px`; reason row `font-size:13px`; count `font-weight:600;
  font-variant-numeric:tabular-nums`; share `font-size:12px; tabular-nums`.
- **Layout:**
  - Header row: left the heading (the toggle button, see below) with the summary/total line under it; right (1280) or
    under it (375) the caption of the active filters (R1c, e.g. "Año Lectivo 2026 · 5° A · Del 01/03/2026 al
    30/06/2026"), 12px `var(--muted)`, wrapping freely (no ellipsis: every filter it names must stay readable). The
    caption belongs to the collapsible body, so it hides when collapsed, and it is not rendered at all when
    `caption()` is null. Left-aligned throughout.
  - Toggle: the `<h2>` contains one native `<button type="button">` spanning the heading text plus a trailing
    `expand_more` Material icon (20px, `var(--muted-strong)`), rotated 180° when expanded (`transform` only, no
    transition). Button resets: no background, no border, `padding:4px 6px; margin:-4px -6px; border-radius:6px`,
    inherits the heading font and color, `cursor:pointer`. Hit area at least 44px tall at 375 (`min-height:44px`).
    `[attr.aria-expanded]="expanded()"`, `[attr.aria-controls]="bodyId"`; the icon is `aria-hidden="true"`. The body
    wrapper carries `id="{{bodyId}}"` and is removed with `@if` when collapsed.
  - Collapsed (any width): the card keeps its padding; only the heading row and the summary line remain. The summary
    line is the total label ("5 retiros vigentes", "0 retiros vigentes"), or "Cargando estadísticas..." while loading,
    or "No se pudieron cargar las estadísticas" on error (13px, `var(--muted)`, error text `#b91c1c`).
  - Rows: a vertical list, `gap:10px`, separated by nothing but space. Each row is a grid
    `grid-template-columns: minmax(0,1fr) auto auto` — name (ellipsis on overflow), count (min-width 28px,
    right-aligned), share (min-width 44px, right-aligned) — and under it a 6px-high bar, `border-radius:3px`, full
    width, fill width `<share>%`.
  - 1280 (`md` and up): rows in two columns (`display:grid; grid-template-columns:1fr 1fr; column-gap:32px;
    row-gap:10px`, default `grid-auto-flow: row`) when there are more than 4 reasons; one column otherwise. Order
    fills **row by row** (user decision 2026-11-23): 1st reason left, 2nd right, 3rd left on the next line, and so on,
    so the two largest counts sit side by side on the first line. No `grid-auto-flow: column` and no CSS columns.
  - 375 (below `md`): always one column; the caption wraps under the total line; the card keeps `padding:14px 16px`.
  - Loading / empty / error replace the rows only; the heading stays. Loading: the 16px `.spinner` + "Cargando
    estadísticas..." in 13px muted. Empty: one line "Sin retiros vigentes con estos filtros", 13px `var(--muted)`.
    Error: `error_outline` 20px `#b91c1c` + the message 13px `var(--ink-soft)` + `mat-stroked-button` "Reintentar"
    with `refresh` icon, inline on 1280, wrapped on 375.
- **States:** the only interactive elements are the toggle and "Reintentar". Toggle: hover `background:var(--border-soft)`;
  focus-visible `outline:2px solid var(--ink); outline-offset:2px`; no disabled state (it works during loading and
  error). "Reintentar" keeps the Material focus ring. Rows have no hover and no pointer (they do not filter the list).
- **Accessibility:** the toggle per "Toggle" above; each bar has `role="img"` and `aria-label="<reason>: <count> (<share> %)"`; the panel is a
  `<section aria-labelledby>` pointing at the heading.
- **Motion:** none. Bars render at their width without transition; the body appears and disappears without animation;
  the chevron flips instantly.
- **Copy (Spanish, sentence case):**
  - Heading "Retiros vigentes por motivo"
  - Total "1 retiro vigente" / "N retiros vigentes"
  - Caption: active filters only, per requirements.md S13 / R1c ("<year> · <course> · <reason> · Del <dd/mm/yyyy> al
    <dd/mm/yyyy>", "Desde <date>", "Hasta <date>", deleted reason "<name> (inactivo)"); none when no filter is active
  - Share "<n> %"
  - Loading "Cargando estadísticas..."
  - Empty "Sin retiros vigentes con estos filtros"
  - Error "No se pudieron cargar las estadísticas." (or backend 400/403 text); button "Reintentar"
  - Collapsed summary on error "No se pudieron cargar las estadísticas"; toggle accessible name = heading text
