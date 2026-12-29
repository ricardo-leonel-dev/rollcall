# Requirements — withdrawal_stats_panel

> Feature 52, part 4 of 4 of the superseded feature 46 `student_withdrawal_ui`. The approved split and decisions live in
> `progress/explore_student_withdrawal_ui_context.md`, section "52 — withdrawal_stats_panel", D1 and D2 (the
> `progress/student_withdrawal_ui/split.md` path named in the feature description no longer exists).
> Backend surface: `GET /api/student-withdrawals/stats`, `requirePermission('student-withdrawals', 'read')`, `getStats`
> in `../backend/src/services/student-withdrawal.service.ts`, extended by the backend dependency below.
> Host screen: `WithdrawnStudentsComponent` (`/students/withdrawn`, feature 51, done).
> Out of scope: charts, export, per-course or per-month breakdowns, reverted (reinstated) withdrawals in the counts,
> any change to the list, its filters or its actions.
> Amended 2026-11-21 with the user's answers to the five open questions of the first draft.
> **Amended 2026-11-23** (user decisions): the caption lists only the active filters (S1, S13, R1c table); the bar fill
> is a neutral ink tone and two-column rows fill row by row (design.md "Visual direction"); the backend dependency has
> shipped (section below); a deleted reason in the caption reads like the Motivo filter, `withdrawalReasonLabel`
> (feature 55).

## Cross-project dependency (shipped)

The backend feature `withdrawal_stats_date_and_reason_filters` (backend feature 38) is `done` and merged to `staging`
(PR #159, 2026-11-23). The leader checked `getStats` in `../backend/src/services/student-withdrawal.service.ts`
against the contract below on 2026-11-23 and it matches; T0 stays as a quick re-check before coding.

Contract of that feature (as shipped):
- `GET /api/student-withdrawals/stats` additionally accepts optional `date_from`, `date_to` (`YYYY-MM-DD`, on
  `withdrawal_date`, inclusive) and `reason_id` (positive integer), validated like `GET /api/student-withdrawals`
  (400 `{ error }` on a malformed value).
- Without those keys the response is unchanged from today.
- With `reason_id`, `byReason` holds only that reason and `total` equals its count.
If a later backend change makes it differ, the shipped code wins and this spec is amended before implementation.

## Request (verbatim)

Quiero agregar una forma de eliminar un estudiante y quiero que tenga la forma de retirarlo de la institucion. La idea es que creo que debe de existir un campo extra en el estudiante que me permita marcarlo como retirado. Cuando eso pase toda la informacion relacionada al estudiante debe quedar oculta en los procesos normales (es decir: faltas, justificaciones, citaciones, etc) y esta info se podra consultar dentro de una nueva opcion de estudiantes retirados en donde podre ver toda esta informacion.

Approved split item for this part (from the split, not the user's words): "Stats panel in the withdrawn-students view,
backed by `GET /api/student-withdrawals/stats` (read permission; filters such as `academic_year_id` and `course_id`;
counts per reason)." The user added this part on 2026-11-18 ("The stats panel is IN scope (feature 52)").

## Assumptions

- S1: (User decision 2026-11-21.) The panel follows the view's **year** (`AcademicYearContextService.selectedId()`),
  **Curso**, **Motivo**, **Desde** and **Hasta** filters, sent as `academic_year_id`, `course_id`, `reason_id`,
  `date_from`, `date_to` with the same values and date formatting the list already sends (`dateToDateString`). The
  **Estado** filter and the name/cédula **search** do not change the stats request (R3). The caption says which
  filters apply: (User decision 2026-11-23.) it names **only the active ones**, with their display names, and is
  absent when none is active (S13, R1c).
- S2: (User decision 2026-11-21.) Only **active** (not reverted) withdrawals are counted; reinstated students leave this
  view's counts and return to the normal listings. The panel is titled "Retiros vigentes por motivo" and its counts do
  not change with the Estado filter (including "Reincorporados").
- S3: (User decision 2026-11-21.) `stats_visibility` does **not** affect the counts: every active withdrawal counts
  once, whatever its visibility. The frontend shows the counts exactly as returned (R1g). "Cambiar visibilidad"
  therefore does not reload the panel (R5d).
- S4: The response is `{ total, byReason: { reasonId, reasonName, count }[] }`. Without `reason_id`, `byReason` includes
  active reasons with `count: 0`; with it, only that reason. The panel renders the rows in the returned order and uses
  `total` as returned (no client re-sum, no re-sort, no client-side reason filtering).
- S5: (User decision 2026-11-21.) Each reason row shows its count and its share of the total as a whole percent
  (`Math.round(count * 100 / total)`), plus a bar of that width. Percents may not add up to 100 because of rounding;
  that is accepted.
- S6: A reinstatement (feature 51 "Reincorporar") changes the counts, so the panel reloads after the same outcomes that
  reload the list (200, 404, 409). Nothing else outside the filters reloads it.
- S7: No new permission gate on the panel: a user who can open the view already has `student-withdrawals` read for the
  list; a 403 on stats shows the panel error state, like the list's (R4). The panel is never hidden by permission.
- S8: (User decision 2026-11-21: collapsible on mobile.) The panel has a disclosure toggle at every width (one code
  path; on desktop collapsing is harmless). Its **initial** state comes from the viewport when the view opens:
  **collapsed below 768px** (Tailwind `md`, so 375px starts collapsed), **expanded at 768px and up**. Later resizes do
  not change it; only the user's toggle does. The state is not persisted: reopening the view starts again from the
  viewport rule. Collapsed still shows the heading and a one-line summary (the total), because the total is the
  number a phone user most needs and it costs one line.
- S9: The stats keep loading while collapsed (filter changes and reinstatements still reload them), so the summary is
  always current and expanding never waits for a request.
- S10: A failed stats request never blocks or hides the list, and a failed list never hides the panel; each has its own
  state and its own "Reintentar".
- S11: Desde later than Hasta is sent as is, as the list already does; whatever the backend answers (empty or 400) is
  shown through R4. No client-side range validation is added.
- S12: UI copy is Spanish, sentence case, in the voice of feature 51.
- S13: (User decision 2026-11-23; copy rules chosen by the spec author.) The caption is built from the same stats
  filters the request uses (never from Estado or search), in the query's order, parts joined with " · " (the separator
  the list's mobile rows already use), no prefix:
  - year: the academic year's `name` as the context service holds it (e.g. "Año Lectivo 2026");
  - course: the `name` the Curso select shows (e.g. "5° A");
  - reason: `withdrawalReasonLabel(reason)`, the same text the Motivo select shows, so a deleted reason reads
    "Traslado (inactivo)" (feature 55);
  - dates (`formatWithdrawalDate`, dd/mm/yyyy): both → "Del 01/03/2026 al 30/06/2026"; only Desde → "Desde
    01/03/2026"; only Hasta → "Hasta 30/06/2026".
  An id whose name is not in the host's loaded list (list still loading or failed) is left out of the caption rather
  than shown as a number; the request is unaffected. With no active filter at all (only possible when no academic
  year is selected) the caption is not rendered: the heading and total already say "all active withdrawals".
  The host passes the names it already loaded (years from `AcademicYearContextService`, `courses()`, `reasons()`);
  the caption is not part of the stats URL and never triggers a request.
- S14: The reason rows show `reasonName` exactly as the stats response returns it; the response carries no active flag,
  so a deleted reason with withdrawals is not suffixed "(inactivo)" in the rows (only in the caption, which reads the
  host's reasons). Out of scope for this amendment.

---

## R1 — Panel content per reason

The system SHALL show, inside the withdrawn-students view, a panel with the total of active withdrawals and one row per
item of `byReason`, in the returned order.

| Case | Input | Expected |
|---|---|---|
| a | `{ total: 5, byReason: [{1,'Cambio de domicilio',3},{2,'Motivos económicos',2},{3,'Salud',0}] }` | heading "Retiros vigentes por motivo"; total line "5 retiros vigentes"; rows in that order with counts 3, 2, 0 |
| b | same | shares "60 %", "40 %", "0 %"; each bar's width equals its share |
| c | caption | the active stats filters by name, per the "R1c — caption" table below (S13) |
| d | `total: 1` | total line "1 retiro vigente" |
| e | row with `count: 0` | rendered in the muted style, bar empty |
| f | `{ total: 3, byReason: [{…,1},{…,1},{…,1}] }` | shares "33 %" each (whole-percent rounding) |
| g | Motivo 2 selected, response `{ total: 2, byReason: [{2,'Motivos económicos',2}] }` | exactly one row, "Motivos económicos", "2", "100 %"; total line "2 retiros vigentes" |

### R1c — caption

Fixtures: years `[{1,'Año Lectivo 2026'}]`, courses `[{3,'5° A'}]`, reasons `[{5,'Cambio de domicilio',active},
{9,'Traslado',inactive}]`. Expected text is exact; the caption sits in the expanded body (R6a).

| Case | Stats filters | Expected caption |
|---|---|---|
| c1 | year 1 only | "Año Lectivo 2026" |
| c2 | year 1, Curso 3 | "Año Lectivo 2026 · 5° A" |
| c3 | year 1, Motivo 5 | "Año Lectivo 2026 · Cambio de domicilio" |
| c4 | year 1, Motivo 9 (deleted reason) | "Año Lectivo 2026 · Traslado (inactivo)" |
| c5 | year 1, Desde 2026-03-01 | "Año Lectivo 2026 · Desde 01/03/2026" |
| c6 | year 1, Hasta 2026-06-30 | "Año Lectivo 2026 · Hasta 30/06/2026" |
| c7 | year 1, Desde 2026-03-01, Hasta 2026-06-30 | "Año Lectivo 2026 · Del 01/03/2026 al 30/06/2026" |
| c8 | year 1, Curso 3, Motivo 5, both dates | "Año Lectivo 2026 · 5° A · Cambio de domicilio · Del 01/03/2026 al 30/06/2026" |
| c9 | no year, Curso 3 | "5° A" |
| c10 | no year, no other filter | no caption rendered |
| c11 | Curso 4 not in the loaded courses (e.g. `/api/courses` failed) with year 1 | "Año Lectivo 2026" (the unknown course is left out) |
| c12 | Estado changed or search typed | caption unchanged |

## R2 — Stats query built from year, course, reason and dates

WHEN the view loads, or the selected academic year, the Curso, the Motivo, the Desde or the Hasta filter changes, the
system SHALL request `GET /api/student-withdrawals/stats` with the query built from those five values in the order
`academic_year_id`, `course_id`, `reason_id`, `date_from`, `date_to`, omitting every empty one.

| Case | Input | Expected request |
|---|---|---|
| a | first load, selected year 7, every other filter empty | `/api/student-withdrawals/stats?academic_year_id=7` |
| b | Curso 3 | `?academic_year_id=7&course_id=3` |
| c | no selected year, every other filter empty | `/api/student-withdrawals/stats` (no query string) |
| d | topbar year switches to 8 | new request with `academic_year_id=8` |
| e | a response arrives after a newer stats request was sent | the older response is discarded |
| f | Motivo 5 | new request `?academic_year_id=7&reason_id=5` |
| g | Desde 2026-03-01, then Hasta 2026-06-30 | `?academic_year_id=7&date_from=2026-03-01`, then `?academic_year_id=7&date_from=2026-03-01&date_to=2026-06-30` |
| h | Desde cleared after g | new request `?academic_year_id=7&date_to=2026-06-30` |
| i | Curso 3, Motivo 5, Desde, Hasta all set | `?academic_year_id=7&course_id=3&reason_id=5&date_from=2026-03-01&date_to=2026-06-30` |
| j | same filter values as the list request sent for the same change | `reason_id`, `date_from`, `date_to` values identical to the list's |

## R3 — Filters that do not drive the stats

WHEN the Estado filter or the search text changes, the system SHALL NOT send a new stats request and SHALL keep the panel
content unchanged.

| Case | Input | Expected |
|---|---|---|
| a | Estado → "Reincorporados" / "Todos" / "Vigentes" | list reloads; no stats request; panel unchanged |
| b | search text typed | no request of either kind; panel unchanged |
| c | any stats request | its query has no `status`, search or visibility key |

## R4 — Loading, empty and error states of the panel

The system SHALL show exactly one state inside the panel, independent of the list state.

| Case | Input | Expected |
|---|---|---|
| a | stats request in flight | "Cargando estadísticas..." inside the panel |
| b | 200 with `total: 0` (with or without zero-count rows) | "Sin retiros vigentes con estos filtros"; no reason rows |
| c | 400 / 403 with `{ error }` | the backend text and a "Reintentar" button |
| d | any other failure | "No se pudieron cargar las estadísticas." and "Reintentar" |
| e | "Reintentar" | re-sends the same stats URL |
| f | stats fails, list succeeds | list renders normally |
| g | list fails, stats succeeds | panel renders its counts |

## R5 — Reload after a reinstatement

WHEN a "Reincorporar" request of the view ends with 200, 404 or 409, the system SHALL request the stats again with the
current filters of R2.

| Case | Input | Expected |
|---|---|---|
| a | revert 200 | one new stats request with the same query; the counts shown are the new response's |
| b | revert 409 / 404 | one new stats request |
| c | revert 403 / other failure | no new stats request |
| d | "Cambiar visibilidad" saved (`'updated'` or `'stale'`) | no new stats request (S3) |

## R6 — Collapsible panel

The system SHALL let the user collapse and expand the panel body with a toggle in its heading, starting collapsed when the
viewport is narrower than 768px and expanded otherwise.

| Case | Input | Expected |
|---|---|---|
| a | view opened at 375px, stats 200 `total: 5` | collapsed: heading and "5 retiros vigentes" visible; caption and reason rows not visible; toggle `aria-expanded="false"` |
| b | view opened at 1280px | expanded: caption and reason rows visible; toggle `aria-expanded="true"` |
| c | toggle activated by click, Enter or Space while collapsed | rows visible; `aria-expanded="true"`; activating again collapses and sets `"false"` |
| d | toggle | a native `<button>` whose accessible name is the heading text "Retiros vigentes por motivo", with `aria-controls` pointing at the body's id; reachable with Tab |
| e | collapsed, then Curso / Motivo / dates change or a reinstatement 200 | the stats request is sent; panel stays collapsed; the summary shows the new total |
| f | collapsed while loading / on error | summary line "Cargando estadísticas..." / "No se pudieron cargar las estadísticas"; expanding shows the full R4 state with "Reintentar" |
| g | collapsed, `total: 0` | summary line "0 retiros vigentes" |
| h | 375px view resized to 1280px (or the reverse) without toggling | state unchanged |

## P1 — The list keeps its query and behavior

The list request of feature 51 keeps the exact query of its R3 (status, academic_year_id, course_id, reason_id,
date_from, date_to) for the same filter changes, and the list states, actions and copy are unchanged (existing behavior,
test only: `tests/withdrawn_students_view.test.mjs` passes unchanged).
