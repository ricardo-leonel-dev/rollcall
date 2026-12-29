# Requirements — dashboard_period_comparison (feature 109)

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas; división de F81 aceptada por Ricardo: "Si"

Description (recorded with the feature): Parte 3 de la división de F81 redesign_dashboard. Mockup aprobado: canvas
https://claude.ai/artifact/8ECqjNtxJVsgNawaJiQUrH, página Dashboard de Inspectoría (fila Rediseño); boards en
progress/explore_dashboard_mockup/. Reglas y diferencias: progress/redesign_dashboard/split.md (copiado a
progress/explore_dashboard_split.md). Sigue docs/design-system.md. Alcance: reglas 16-19 (período anterior, deltas en
KPIs, columna de tendencia en Cursos, alertas duplicó y faltas sin justificar de más de 3 días).

Out of scope (recorded): contenido, campos o acciones que no estén en la opción aprobada del canvas.

Binding decisions (Ricardo, recorded in `progress/explore_dashboard_split.md`, "Answers"):

- D1 (Q11) Previous period = the same number of **school days** immediately before the selected range. A school day is
  Monday–Friday and not a non-school day of the institution (`GET /api/non-school-days`, backend feature 98, done). No
  comparison for "Año completo".
- D2 (Q14) Deltas on the Faltas and Atrasos KPIs ("+9 vs. 15 días anteriores") and in the Cursos column "Faltas vs.
  período anterior": up = `bad`, down = `good`, equal = `muted`; always arrow + number + text, never color alone
  (https://claude.ai/artifact/RmjePEEJTu1ajZZgzJ8xXV).
- D3 (Q9) "Para atender" item "<curso> duplicó sus <faltas|atrasos>" when, for that course, current ≥ 2 × previous;
  no minimum; faltas and atrasos separately; no cap on the number of items (Ricardo saw 6 and accepted; the example
  included 0 → 2) (https://claude.ai/artifact/QRfVmCnuLLY3ufp9PHJJ4m).
- D4 (Q7d) "Ver curso" sets the dashboard's course filter to that course and stays on the dashboard
  (https://claude.ai/artifact/8RibMbGq9sSfwevw6Nmd1y). `byCourse` has no course id: map by name to the filter list.
- D5 (Q7e, option D) "Para atender" item "N faltas sin justificar de hace más de 3 días / La más antigua es del
  <fecha>" with "Revisar"; "Revisar" expands, inside "Para atender", a list grouped by student (name · course · N
  faltas · desde <fecha>), each with "Justificar" linking to Justificaciones with course + enrollmentId
  (https://claude.ai/artifact/MjBHNR2MNRnauvaPE5wSkf). Ricardo accepted this list as new content beyond the canvas,
  an explicit exception to the recorded out-of-scope line. Today that link opens the Historial tab of
  Justificaciones; making it open the Justificar flow is a note on feature 84, not part of this feature.

## Assumptions

- S1: Data for the comparison, checked against the backend: one `GET /api/non-school-days?date_from=<end − 365>&date_to=<end>`
  (366 days, the backend maximum, R4 g), where `end` = the range's last day clamped to today; then one
  `GET /api/dashboard/summary` for the previous period with the same `academic_year_id` and `course_id` as the main
  summary. The previous period's request spans calendar days from its first school day to the day before the range
  starts (weekend or non-school-day records inside it count, as they do in the main summary). (D1 says "the same number
  of school days"; it does not say how to fetch them.)
- S2: No comparison (no deltas, no column, no "duplicó" items, no comparison requests) when: the range is "Año
  completo"; "Personalizado" is incomplete or inverted; the range starts after today; the range (up to today) has 0
  school days (for example "Hoy" on a Saturday, "Ayer" on a Monday); the previous period would start before the
  selected academic year's `startDate` (when the year has one); or the range plus the previous period do not fit in
  the 366 days fetched in S1. (D1 only excludes "Año completo".) Consequence for Ricardo: with the default range
  "Primer trimestre" the previous period falls before the year starts, so the first quarter shows no comparison.
- S3: A range that ends after today (a quarter in progress, a custom range into the future) counts its school days only
  up to today, so "the same number" is measured on days that can have records.
- S4: Wording per preset (the mockup only shows "Últimos 15 días"). KPI line on desktop / mobile; "duplicó" detail as
  "<N> <faltas|atrasos> <current>; <M> <previous>":

  | Preset | KPI desktop | KPI mobile | current | previous |
  | --- | --- | --- | --- | --- |
  | Últimos 7/15/30 días (n) | `vs. n días anteriores` | `vs. n días antes` | `estos n días` | `en los n anteriores` |
  | Hoy | `vs. el día hábil anterior` | same | `hoy` | `el día hábil anterior` |
  | Ayer | `vs. el día hábil anterior` | same | `ayer` | `el día hábil anterior` |
  | Trimestre (k school days) | `vs. los k días hábiles anteriores` | `vs. k días hábiles antes` | `en este trimestre` | `en los k días hábiles anteriores` |
  | Personalizado (k) | `vs. los k días hábiles anteriores` | `vs. k días hábiles antes` | `en este período` | `en los k días hábiles anteriores` |

  With k = 1 the trimestre/personalizado texts use the "día hábil anterior" forms of Hoy. For the day presets the text
  keeps the preset's number (as the mockup: "15 días anteriores") although the comparison counts school days (about 11
  for 15 calendar days); D1 decides the math, the mockup the words.
- S5: Equal KPI: `trending_flat` + "Sin cambio" + the KPI text ("Sin cambio vs. 15 días anteriores"). Equal in the
  Cursos column: "igual" with no arrow (as the mockup). Negative numbers use the minus sign "−" (U+2212), as the mockup.
- S6: Cursos column: each row is matched to the previous period's `byCourse` by course name; a course absent from the
  previous period counts 0 there. Courses only in the previous period get no row (the table lists the current
  period's courses, as today). The column is kept on mobile (Q6 option B kept the Cursos table).
- S7: "Duplicó" when the previous count is 0 (D3 includes rising from 0; "duplicó" is not literally true): title
  "<curso> subió sus <faltas|atrasos>", detail "<N> <faltas|atrasos> <current>; ninguno <previous>" — for example
  "2 atrasos estos 15 días; ninguno en los 15 anteriores". **Ricardo to review this wording.** A count that stays 0
  never produces an item.
- S8: When the whole previous period has 0 faltas and 0 atrasos (no records were taken, or the data starts in the
  current range), no "duplicó" item is shown, because every course with a record would "duplicate". The KPI deltas and
  the Cursos column still show (they are exact numbers).
- S9: "Duplicó" items are ordered by current count descending, then course name, faltas before atrasos on a tie; a
  course that doubled both shows two items. With a course selected they are computed for that course only.
- S10: "Ver curso" is shown only when exactly one course of the course filter list has that exact name and it is not
  already the selected course; otherwise the item shows without the button. After "Ver curso" focus moves to the
  course filter pill (the item's button disappears with the reload).
- S11: Old unjustified faltas, checked against the backend: `GET /api/absences?type=F&is_justified=false&academic_year_id=<year>&date_to=<today − 4>`
  plus `course_id` when a course is selected. It requires `absences:read` (`requirePermission('absences','read')`) and
  is scoped to the user's courses by the backend. "Más de 3 días" = calendar days: a falta of today − 4 or earlier.
  It ignores the date range (like the "Hoy" band, it is pending work, not a period figure) and follows the course
  filter. **Ricardo to review**: the mockup's oldest date (26 nov) equals the range start, which could also mean
  "within the range".
- S12: Users without `absences:read` (per the `/api/permissions/me` response the dashboard already loads; superadmin
  always has it; a failed permissions request counts as no) see no old-unjustified item and the dashboard sends no
  `/api/absences` request.
- S13: Title "N faltas sin justificar de hace más de 3 días" / "1 falta sin justificar de hace más de 3 días"; detail
  "La más antigua es del 26 de noviembre" / with one falta "Es del 26 de noviembre". A date of another year adds it:
  "del 26 de noviembre de 2025". No item when there are 0.
- S14: The "Revisar" list shows every student (no cap), ordered by oldest falta ascending, then count descending, then
  name. Row: name; "<curso> · N faltas · desde el <d> de <mes>". "Revisar" toggles to "Ocultar".
- S15: "Justificar" opens `/inspectors/justifications?course=<id>&enrollmentId=<id>`. `GET /api/absences` returns the
  course name, not its id: the id comes from the course filter list by exact name (as S10). The button is shown only
  when that id is found and the user can open the Justificaciones module (`canAccessModule('justifications')`).
- S16: Loading and errors stay independent of the main summary and of the "Hoy" band, with no toast (the main summary
  already toasts when the API is down): while the comparison loads, deltas and the column are absent; on error the
  period card shows "No se pudo comparar con el período anterior." with "Reintentar". The old-unjustified request
  likewise: absent while loading; on error "No se pudieron cargar las faltas sin justificar." with "Reintentar" inside
  "Para atender".
- S17: "Para atender" order: the existing 5+ faltas alert (with "Citar"), then the old-unjustified item, then the
  "duplicó" items. The existing empty text shows only when none of them is shown.
- S18: Triggers: comparison requests on open, range change and course change; old-unjustified requests on open and
  course change only. A newer request discards an older response (same guard as the main summary).

## R1 — Previous period

The system SHALL compute the previous period as the same number of school days immediately before the range (D1,
S2, S3). Today = 2026-12-15 (Tuesday) unless stated; "nsd" = non-school days returned by the backend; "fetched" =
the S1 window.

| Case | Range / setup | Expected |
| ---- | ------------- | -------- |
| a | Últimos 15 días (2026-12-01..2026-12-15), nsd none | 11 school days; previous 2026-11-16..2026-11-30 |
| b | same, nsd 2026-11-20 | previous 2026-11-13..2026-11-30 (11 school days, skipping 11-20) |
| c | same, nsd 2026-12-08 | 10 school days; previous 2026-11-17..2026-11-30 |
| d | Hoy, today 2026-12-15 | previous 2026-12-14..2026-12-14 |
| e | Hoy, today 2026-12-14 (Monday) | previous 2026-12-11..2026-12-13 |
| f | Hoy, today 2026-12-19 (Saturday); Ayer, today 2026-12-14 | no previous period |
| g | Año completo; Personalizado with one date or inverted | no previous period |
| h | quarter 2026-12-01..2027-02-26 | counted up to today: same as a |
| i | range starting 2027-03-01 | no previous period |
| j | case a with academic year `startDate` 2026-11-20 | no previous period; with `startDate` null, same as a |
| k | Personalizado 2025-09-01..2026-12-15 (start before the fetched window) | no previous period |
| l | every school day of the range is a nsd | no previous period |

## R2 — Comparison requests

WHEN a previous period can exist, the system SHALL request the non-school days and then the previous summary as S1
says, and SHALL keep their loading and errors apart from the main summary and the "Hoy" band (S16, S18).

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | open on Segundo trimestre (2026-12-01..2026-12-15) | `/api/non-school-days?date_from=2025-12-15&date_to=2026-12-15`, then `/api/dashboard/summary` with `date_from=2026-11-16&date_to=2026-11-30` and the same `academic_year_id` |
| b | course 7 selected | the previous summary request carries `course_id=7` |
| c | Año completo, or any S2 "no comparison" case after the non-school days | no previous summary request; no deltas, column or "duplicó" item |
| d | Año completo or incomplete Personalizado | no `/api/non-school-days` request either |
| e | previous summary or non-school days answer 500 | "No se pudo comparar con el período anterior." and "Reintentar" in the period card; KPIs, chart and tables render; no toast |
| f | "Reintentar" | repeats only the comparison requests; on success the deltas appear |
| g | range changed while the previous answer is pending | the late answer is discarded |
| h | comparison pending | no delta, no column, no comparison error text |

## R3 — Comparison wording

The system SHALL word the comparison per preset and screen width as the S4 table, with Spanish singular/plural.

| Case | Input | Expected |
| ---- | ----- | -------- |
| a | 15d, desktop / mobile | `vs. 15 días anteriores` / `vs. 15 días antes`; current `estos 15 días`, previous `en los 15 anteriores` |
| b | 7d and 30d | the same forms with 7 and 30 |
| c | Hoy / Ayer | `vs. el día hábil anterior`; current `hoy` / `ayer`; previous `el día hábil anterior` |
| d | quarter with 48 school days, desktop / mobile | `vs. los 48 días hábiles anteriores` / `vs. 48 días hábiles antes`; current `en este trimestre` |
| e | Personalizado with 1 school day | `vs. el día hábil anterior`; current `en este período`; previous `el día hábil anterior` |
| f | "duplicó" detail 6 vs 3 atrasos, 15d | `6 atrasos estos 15 días; 3 en los 15 anteriores` |
| g | detail 1 vs 0 faltas, 15d | `1 falta estos 15 días; ninguno en los 15 anteriores` |

## R4 — KPI deltas

WHILE the comparison is loaded, the system SHALL show under the Faltas and Atrasos KPIs the difference current −
previous with its arrow, number and text (D2, S5); the Justificadas KPI gets none.

| Case | Current / previous | Expected (15d, desktop) |
| ---- | ------------------ | ----------------------- |
| a | Faltas 74 / 65 | `trending_up` icon, `+9` in `bad`, `vs. 15 días anteriores` in `muted` |
| b | Atrasos 31 / 35 | `trending_down`, `−4` in `good` |
| c | 20 / 20 | `trending_flat`, `Sin cambio` in `muted` |
| d | counts sent as strings ("74", "65") | same as a |
| e | mobile | `vs. 15 días antes` |
| f | no comparison (S2) | no delta line under any KPI |

## R5 — Cursos column "Faltas vs. período anterior"

WHILE the comparison is loaded, the system SHALL add the column "Faltas vs. período anterior" to the Cursos table
with each course's faltas difference (D2, S5, S6).

| Case | Row | Expected |
| ---- | --- | -------- |
| a | 10mo A 13 now, 8 before | `arrow_upward` + `+5` in `bad` |
| b | 2do BGU A 10 now, 12 before | `arrow_downward` + `−2` in `good` |
| c | 1ro BGU A 8 / 8 | `igual` in `muted` |
| d | course absent from the previous period, 4 now | `+4` |
| e | course only in the previous period | no row |
| f | no comparison | no column header and no cell |
| g | row order | unchanged (faltas descending, as feature 107) |

## R6 — "Duplicó" items

WHILE the comparison is loaded, the system SHALL add to "Para atender" one item per course and type where current
> 0 and current ≥ 2 × previous (D3, S7, S8, S9).

| Case | Data (15d) | Expected |
| ---- | ---------- | -------- |
| a | 10mo A atrasos 6 / 3 | `trending_up` item "10mo A duplicó sus atrasos", detail "6 atrasos estos 15 días; 3 en los 15 anteriores", "Ver curso" |
| b | 8vo A faltas 5 / 3 | no item (5 < 6) |
| c | 9no A faltas 2 / 1 | item (no minimum) |
| d | 3ro BGU B atrasos 2 / 0 | "3ro BGU B subió sus atrasos", "2 atrasos estos 15 días; ninguno en los 15 anteriores" |
| e | 0 / 0 | no item |
| f | 10mo A doubled faltas and atrasos | two items |
| g | 9no A faltas 4/2, 10mo A atrasos 6/3, 8vo B faltas 6/2, 10mo A faltas 6/3 | order: 10mo A faltas, 10mo A atrasos, 8vo B faltas, 9no A faltas (current desc; then name as plain string compare, "10mo A" < "8vo B"; then faltas before atrasos) |
| h | previous period total 0 faltas and 0 atrasos | no "duplicó" item; deltas and column still shown |
| i | 7 qualifying courses | 7 items (no cap) |

## R7 — "Ver curso"

WHEN the user activates "Ver curso" on a "duplicó" item, the system SHALL select that course in the dashboard's
course filter, reload as a course change does, and stay on the dashboard (D4, S10).

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | "10mo A" matches course id 7 | course pill reads "10mo A"; main, band and comparison requests carry `course_id=7`; URL stays the dashboard |
| b | no course with that name, or two with it | the item shows without "Ver curso" |
| c | that course already selected | the item shows without "Ver curso" |
| d | after the click | focus is on the course filter pill |

## R8 — Old unjustified faltas item

WHERE the user can read absences (S12), the system SHALL request the unjustified faltas older than 3 days (S11) and,
when there is at least one, SHALL show the item "N faltas sin justificar de hace más de 3 días" with the oldest date
and "Revisar" (D5, S13).

| Case | Situation (today 2026-12-15, year 1) | Expected |
| ---- | ------------------------------------ | -------- |
| a | open, all courses | `GET /api/absences?type=F&is_justified=false&academic_year_id=1&date_to=2026-12-11` |
| b | course 7 selected | the request adds `course_id=7` |
| c | 9 faltas, oldest 2026-11-26 | `pending_actions` item "9 faltas sin justificar de hace más de 3 días", "La más antigua es del 26 de noviembre", "Revisar" |
| d | 1 falta of 2026-12-02 | "1 falta sin justificar de hace más de 3 días", "Es del 2 de diciembre" |
| e | oldest 2025-11-26 | "La más antigua es del 26 de noviembre de 2025" |
| f | 0 faltas | no item |
| g | range change | no new `/api/absences` request |
| h | no `absences:read`, or permissions request fails | no item and no `/api/absences` request; superadmin gets the request without asking for permissions |
| i | `/api/absences` answers 500 | "No se pudieron cargar las faltas sin justificar." and "Reintentar" in "Para atender"; no toast; "Reintentar" repeats only that request |

## R9 — "Revisar" list

WHEN the user activates "Revisar", the system SHALL expand inside "Para atender" the list of those faltas grouped by
student, and SHALL collapse it on "Ocultar" (D5, S14).

| Case | Data / action | Expected |
| ---- | ------------- | -------- |
| a | Kevin (10mo A) faltas 11-26, 11-27, 12-01; Ana (8vo A) 12-02 | rows: "Kevin …" with "10mo A · 3 faltas · desde el 26 de noviembre", then "Ana …" with "8vo A · 1 falta · desde el 2 de diciembre" |
| b | two students with the same oldest date | more faltas first, then name |
| c | "Revisar" | button reads "Ocultar", `aria-expanded="true"`, list visible; again → "Revisar", `aria-expanded="false"`, list hidden |
| d | 40 students | 40 rows |
| e | grouping key | `enrollmentId` (two students with the same name stay apart) |

## R10 — "Justificar"

The system SHALL give each "Revisar" row a "Justificar" link to Justificaciones with the student's course and
enrollment (D5, S15).

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | row of enrollment 101 in "10mo A" (course id 7) | link to `/inspectors/justifications?course=7&enrollmentId=101`; the Justificaciones screen opens on that course |
| b | course name not found exactly once | row without "Justificar" |
| c | user without the `justifications` module | rows without "Justificar" |

## R11 — "Para atender" order and empty state

The system SHALL list "Para atender" in the S17 order and SHALL show the existing empty text only when no item is shown.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | 5+ alert, old unjustified item and two "duplicó" items | that order, top to bottom |
| b | only "duplicó" items | no empty text |
| c | nothing to show | "Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar en este período." |

## R12 — Look, layout and accessibility

The system SHALL follow design.md "Visual direction" with tokens only, in light and dark, on desktop and mobile.

| Case | Check | Expected |
| ---- | ----- | -------- |
| a | up / down / equal colors, light and dark | resolve to `--color-bad` / `--color-good` / `--color-muted`; text contrast ≥ 4.5:1 on `--color-card` |
| b | arrows and item icons | `aria-hidden="true"`; the number and text carry the meaning |
| c | "Ver curso", "Revisar", "Ocultar", "Reintentar", "Justificar" | ≥ 44px high, visible focus ring |
| d | 390×844 with the comparison, 8 courses and an open "Revisar" list of 10 rows | no horizontal scroll; item buttons stay inside the card |
| e | toggle theme | delta colors change without reload |

## P1 — The "Hoy" band is unchanged

The band keeps its requests (open and course change, always today), texts and states; the comparison and the
old-unjustified requests never change it (existing behavior, test only).

## P2 — The period summary is unchanged

The main summary keeps its params, stale-response guard, "Personalizado" handling, 5+ faltas alert with "Citar", and
the absence of photo/voice controls; a comparison or old-unjustified failure never replaces the cards with the
summary error (existing behavior, test only; the feature 107 tests that asserted no "vs. … anteriores" and no
"Faltas vs. período anterior" are updated to this feature's rules).
