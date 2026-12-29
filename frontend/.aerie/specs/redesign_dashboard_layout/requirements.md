# Requirements — redesign_dashboard_layout (feature 107)

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas; división de F81 aceptada por Ricardo: "Si"

Description (recorded with the feature): Parte 1 de la división de F81 redesign_dashboard. Mockup aprobado:
canvas https://claude.ai/artifact/8ECqjNtxJVsgNawaJiQUrH, página Dashboard de Inspectoría (fila Rediseño); boards en
progress/explore_dashboard_mockup/. Reglas y diferencias: progress/redesign_dashboard/split.md (copiado a
progress/explore_dashboard_split.md). Sigue docs/design-system.md. Alcance: reglas 1-12 (layout nuevo con los datos
que la API ya devuelve; sin banda Hoy ni comparación con período anterior).

Out of scope (recorded): contenido, campos o acciones que no estén en la opción aprobada del canvas; Banda Hoy y
Registrar inasistencias (dashboard_today_band); Comparación con período anterior, tendencias y alertas nuevas
(dashboard_period_comparison).

Binding decisions: "Answers (Ricardo, 2026-12-15)" in `progress/explore_dashboard_split.md` (Q2–Q8, Q7c revised).
Rule 9 of the split ("Exportar a Excel") is dropped: it belongs to feature 110 `dashboard_excel_export_dialog`.

## Assumptions

- S1: Default range stays today's behavior: the default quarter of `QuarterContextService` when it has both dates,
  otherwise "Año completo". The mockup's "Últimos 15 días" is sample data; its own subtitle says "Primer trimestre",
  and every other list screen opens on the default quarter (the description says "con el contenido actual").
- S2: Greeting by local time: 05:00–11:59 "Buenos días", 12:00–18:59 "Buenas tardes", otherwise "Buenas noches";
  first name = first word of `fullName`, else of `username` (same rule as Inicio); no name → greeting alone.
- S3: The subtitle is "<context> · <range phrase>". Context = name of the quarter (with both dates) that contains the
  range's last day, else the academic year name. For a chosen quarter the context is that quarter. Range phrase uses
  Spanish dates ("del 1 al 15 de diciembre"); "Año completo" uses "año completo" (the request says "el subtítulo dice
  el contexto actual").
- S4: The "Para atender" item copy is "N estudiantes tienen 5 o más faltas sin justificar" (singular: "1 estudiante
  tiene …") instead of the mockup's "llegaron a 5 faltas", because the list includes students above 5. Each student
  is its own row with name, course and "Citar"; all qualifying students are listed (at most 10, the existing top-10
  limit of the API), not "3 y más". Copy approved by Ricardo (2026-12-15).
- S5: "Citar" is shown only when the user may both read and create `citaciones` (`GET /api/permissions/me`;
  superadmin always). The citations screen itself gates only by module; the backend requires `citaciones:read` for
  the roster call that feeds the dialog and `citaciones:create` to save, so both flags are needed.
- S6: The dialog's `studentName`, `whatsappLink` and `pendingCitations` come from the existing
  `GET /api/citations?course_id=<courseId>&academic_year_id=<year>` roster (same call the citations screen uses),
  picking the row with the student's `enrollmentId`. No backend change.
- S7: `CitationDialogComponent` moves to `src/app/shared/components/citation-dialog/` because two features now open
  it (`docs/architecture.md`: features never import each other). Its behavior does not change.
- S8: 10-day strip = the last 10 school days (Mon–Fri) of the range, ending at the range's last day or today,
  whichever is earlier. Each day shows one state, chosen by this precedence (Ricardo, 2026-12-15): any unjustified
  record wins over justified ones, and within the same justification state falta wins over atraso. So: unjustified
  falta → "Falta" (filled); else unjustified atraso → "Atraso" (filled); else justified falta → "Falta justificada"
  (outlined in the falta color); else justified atraso → "Atraso justificado" (outlined in the atraso color); else
  empty. The legend has 4 items: Falta, Falta justificada, Atraso, Atraso justificado.
- S9: Student totals F/AT keep today's meaning (unjustified only, Q5); the strip's accessible label counts what the
  strip shows, one count per state, zero parts omitted ("En los últimos 10 días hábiles: 3 faltas, 1 falta
  justificada, 2 atrasos, 1 atraso justificado").
- S10: Daily chart days = school days from the range's first day to its last day capped at today; "Año completo" uses
  the academic year's dates (else the first/last day with records). A Saturday or Sunday appears only if it has
  records. With more than 15 bars, only Mondays get an x-axis label.
- S11: A student row navigates on every width (the per-row tooltip and the mobile "tap twice" behavior go away; the
  strip replaces the "Detalle" tooltip).
- S12: Mobile "Ver todo" with "Año completo" sends the academic year's dates; if the year has no dates it sends the
  first and last day with records in `absencesByDay` (the same fallback S10 uses for the chart), so Administración de
  faltas opens on what the dashboard showed (Ricardo, 2026-12-15). With no records at all it sends only `tab` and
  `course`.
- S13: Two columns ("Para atender" | period card) from 1024px up; one column below, mobile order per R10.
- S14: The backend returns `topStudents` counts as strings (PostgreSQL `COUNT`); the frontend converts every count
  to a number before using it.
- S15: Quarter choice in the range menu does not change `QuarterContextService` (same independence as today).

## R1 — Greeting header

The system SHALL show, instead of `app-chapter-header` and the "Dashboard" title, an h1 greeting and a subtitle with
the current context.

| Case | Input                                                                   | Expected                                                        |
| ---- | ----------------------------------------------------------------------- | --------------------------------------------------------------- |
| a    | 08:30, fullName "María Rodas"                                           | h1 "Buenos días, María"                                         |
| b    | 15:00                                                                   | "Buenas tardes, …"                                              |
| c    | 21:00                                                                   | "Buenas noches, …"                                              |
| d    | fullName null, username "mrodas"                                        | "Buenos días, mrodas"                                           |
| e    | Last 15 days, 1–15 Dec, today inside "Segundo trimestre"                | subtitle "Segundo trimestre · del 1 al 15 de diciembre"         |
| f    | Quarter "Primer trimestre" (2026-09-01..2026-11-28) chosen              | "Primer trimestre · del 1 de septiembre al 28 de noviembre"     |
| g    | "Hoy" on 2026-12-15                                                     | "Segundo trimestre · 15 de diciembre"                           |
| h    | "Año completo", year "2026-2027"                                        | "2026-2027 · año completo"                                      |
| i    | Range whose last day is in no dated quarter                             | context = academic year name                                    |
| j    | Range across years (2026-12-28..2027-01-05)                             | "… · del 28 de diciembre de 2026 al 5 de enero de 2027"         |
| k    | Any                                                                     | no "Inspectoría · Resumen del período" eyebrow on the screen    |

## R2 — Range menu

The system SHALL offer the date range as one pill menu whose sections are Días (Hoy, Ayer, Últimos 7 días, Últimos
15 días, Últimos 30 días), Trimestres, Año completo and Personalizado, and SHALL reload the summary with the chosen
range.

| Case | Input                                                    | Expected                                                                      |
| ---- | -------------------------------------------------------- | ----------------------------------------------------------------------------- |
| a    | Open the menu                                            | the 4 sections in that order; the current option marked checked              |
| b    | Default quarter with both dates                          | initial range = that quarter, pill label = quarter name                       |
| c    | No default quarter / quarter without dates               | initial range = Año completo (no date params)                                 |
| d    | Pick "Últimos 7 días" on 2026-12-15                      | request `date_from=2026-12-09&date_to=2026-12-15`; pill "Últimos 7 días"      |
| e    | Pick "Ayer"                                              | `date_from` = `date_to` = yesterday                                           |
| f    | Pick a quarter                                           | its `startDate`/`endDate` sent; pill = quarter name                           |
| g    | Quarter without both dates                               | not listed; with no dated quarter the Trimestres section is hidden            |
| h    | Pick "Año completo"                                      | no `date_from`/`date_to`; pill "Año completo"                                 |
| i    | Pick "Personalizado"                                     | Desde/Hasta fields appear; no request until both are set                      |
| j    | Personalizado 2026-12-01..2026-12-10 set                 | request with those dates; pill "Del 1 al 10 de diciembre"                     |
| k    | Personalizado with Desde later than Hasta                | no request; message "La fecha Desde debe ser anterior o igual a Hasta."       |
| l    | Any request                                              | `academic_year_id` and `course_id` sent as today (P2)                         |

## R3 — Course menu

The system SHALL offer the course filter as one pill menu with "Todos los cursos" plus the courses from
`GET /api/courses`, and SHALL reload the summary on change.

| Case | Input                | Expected                                              |
| ---- | -------------------- | ----------------------------------------------------- |
| a    | Initial              | pill "Todos los cursos", no `course_id`               |
| b    | Pick "10mo A" (id 7) | request with `course_id=7`; pill "10mo A"             |
| c    | Back to Todos        | `course_id` dropped                                   |

## R4 — Period card KPIs

The system SHALL show a period card titled with the pill label of the range, holding Faltas, Atrasos and
Justificadas, where Justificadas = sum of `byCourse[].justifiedAbsences` / `totalAbsences` (faltas only).

| Case | Input                                                      | Expected                                                        |
| ---- | ---------------------------------------------------------- | --------------------------------------------------------------- |
| a    | totalAbsences 74, totalTardies 31, justified faltas 27     | "74", "31", "36 %" and "27 de 74 faltas"                        |
| b    | totalAbsences 0                                            | Justificadas "—" and "Sin faltas en este período"               |
| c    | 1 de 3 faltas                                              | "33 %" (rounded to nearest integer)                             |
| d    | Any                                                        | each KPI label carries its type mark (Falta / Atraso) and text  |
| e    | Any                                                        | no "% Justificado" card and no Faltas vs Atrasos donut          |

## R5 — Daily chart

The system SHALL draw, inside the period card, one stacked bar per school day (Faltas from `absencesByDay[].absences`
at the bottom, Atrasos from `tardies` on top), with one Y axis, weekday initial plus day number, a dashed separator
between weeks and a legend.

| Case | Input                                              | Expected                                                                 |
| ---- | -------------------------------------------------- | ------------------------------------------------------------------------ |
| a    | Range Wed 26 Nov – Tue 9 Dec                       | 10 bars (Mi 26 … Ma 9), separators before L 1 and L 8                    |
| b    | School day without records                         | present with zero height                                                 |
| c    | Saturday with records                              | present with its own label; Sunday without records absent                |
| d    | Range end after today                              | no bars after today                                                      |
| e    | More than 15 bars                                  | only Mondays labelled; every bar still drawn                             |
| f    | Bar hovered or focused                             | text "Ma 9: 6 faltas, 2 atrasos"                                         |
| g    | Any                                                | chart has an accessible name and a text summary "N faltas y M atrasos en K días hábiles" |
| h    | All days zero                                      | chart replaced by "Sin faltas ni atrasos en este período. Prueba con otro rango de fechas." |

## R6 — "Para atender"

The system SHALL show a "Para atender" card listing the students of `topStudents` with 5 or more unjustified faltas,
one row each (name, course, "N faltas sin justificar"), headed by the count.

| Case | Input                          | Expected                                                                     |
| ---- | ------------------------------ | ---------------------------------------------------------------------------- |
| a    | 3 students with ≥ 5            | "3 estudiantes tienen 5 o más faltas sin justificar", 3 rows                 |
| b    | 1 student                      | "1 estudiante tiene 5 o más faltas sin justificar"                           |
| c    | Student with 4                 | not listed                                                                   |
| d    | None                           | "Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar en este período." |
| e    | Any                            | no "faltas de hace más de 3 días" nor "duplicó" items (feature 109)          |

## R7 — Citar from the dashboard

WHERE the user may read and create `citaciones`, the system SHALL show "Citar" on each "Para atender" row and SHALL
open the citation dialog for that student on the dashboard.

| Case | Input                                                              | Expected                                                                                     |
| ---- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| a    | Role with `citaciones` read + create                               | "Citar" on every row                                                                         |
| b    | Role without create, or without read                               | no "Citar"                                                                                   |
| c    | `/api/permissions/me` fails                                        | no "Citar", no error toast                                                                    |
| d    | Superadmin                                                         | "Citar" shown, permissions not requested                                                     |
| e    | Click "Citar" for enrollment 41, course 7                          | `GET /api/citations?course_id=7&academic_year_id=<year>`; dialog opens with enrollmentId 41, the row's studentName, whatsappLink and only its pending citations |
| f    | While that request runs                                            | that "Citar" disabled; a second click opens nothing                                          |
| g    | Roster has no row for enrollment 41                                | no dialog; error "Este estudiante ya no figura en la nómina del curso."                       |
| h    | Roster request fails                                               | no dialog; error with the backend message, else "No se pudo abrir la citación."              |
| i    | Dialog saved or cancelled                                          | dashboard stays on screen with its filters; summary not reloaded                             |
| j    | No academic year selected                                          | no "Citar"                                                                                   |

## R8 — Students with most absences

The system SHALL list `topStudents` (up to 10) as rows with name, course, the 10-day strip (S8), and totals of
unjustified Faltas and Atrasos, plus the legend Falta / Falta justificada / Atraso / Atraso justificado; a row navigates to
`/absences` with `course=<courseId>` and `student=<studentName>`.

| Case | Input                                                    | Expected                                                         |
| ---- | -------------------------------------------------------- | ---------------------------------------------------------------- |
| a    | Student with 7 F and 2 AT unjustified                    | totals "7" Falta and "2" Atraso                                  |
| b    | Day with an unjustified falta                            | that cell "Falta"                                                |
| c    | Day with only a justified falta                          | cell "Falta justificada" (outlined, falta color)                 |
| d    | Day with an unjustified atraso only                      | cell "Atraso" (filled)                                           |
| e    | Day without records                                      | empty cell                                                       |
| f    | Any row                                                  | strip has an accessible label (S9); header shows the 10 day numbers (desktop) |
| g    | Click / Enter on a row                                   | navigates to `/absences?course=<id>&student=<name>`              |
| h    | Empty `topStudents`                                      | "Ningún estudiante tiene faltas o atrasos sin justificar en este período." |
| i    | Any                                                      | no "#", "Justificadas" or "Detalle" columns                      |
| j    | Day with only a justified atraso                         | cell "Atraso justificado" (outlined, atraso color)               |
| k    | Day with an unjustified atraso and a justified falta     | cell "Atraso" (filled)                                           |
| l    | Day with an unjustified falta and an unjustified atraso  | cell "Falta"                                                     |
| m    | Day with a justified falta and a justified atraso        | cell "Falta justificada"                                         |
| n    | Any                                                      | legend shows Falta, Falta justificada, Atraso, Atraso justificado; totals count unjustified only |

## R9 — Cursos table

The system SHALL show a "Cursos" table with Curso, Faltas (number plus a bar relative to the course with most
faltas), Atrasos and Justificadas (justifiedAbsences / totalAbsences of that course), sorted by Faltas descending
then name.

| Case | Input                                         | Expected                                                     |
| ---- | --------------------------------------------- | ------------------------------------------------------------ |
| a    | 10mo A 13 F, 8vo A 11 F                       | 10mo A first; bar widths 100 % and 85 %                      |
| b    | Same faltas                                   | alphabetical by course                                       |
| c    | 5 justified of 13 faltas                      | "38 %"                                                       |
| d    | Course with 0 faltas                          | Justificadas "—", empty bar                                  |
| e    | Empty `byCourse`                              | "Sin registros en este período. Prueba con otro rango de fechas." |
| f    | Any                                           | no "Faltas vs. período anterior" column, no "Exportar a Excel" |

## R10 — Mobile layout (< 768px)

WHILE the viewport is narrower than 768px, the system SHALL stack: greeting, filters (full width), "Para atender",
period card (with Justificadas), students (first 5 and "Ver todo"), Cursos.

| Case | Input                                                | Expected                                                                                     |
| ---- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| a    | 390px, 10 students                                   | 5 rows, title "Más inasistencias", link "Ver todo"                                           |
| b    | "Ver todo", range 2026-12-01..15, course 7           | navigates to `/absences?tab=listado&dateFrom=2026-12-01&dateTo=2026-12-15&course=7`; Administración de faltas opens on Listado with those filters |
| c    | "Ver todo" with Todos los cursos                     | no `course` param                                                                            |
| d    | "Ver todo" with Año completo, year 2026-09-01..2027-06-30 | `dateFrom=2026-09-01&dateTo=2027-06-30` (S12)                                           |
| g    | "Ver todo" with Año completo, year without dates, records on 2026-09-03..2026-12-12 | `dateFrom=2026-09-03&dateTo=2026-12-12` (first/last day in `absencesByDay`) |
| h    | "Ver todo" with Año completo, year without dates, no records | only `tab=listado` and `course` (if any); no `dateFrom`/`dateTo`                     |
| e    | ≥ 768px                                              | all 10 students, no "Ver todo"                                                               |
| f    | 390px                                                | no horizontal page scroll; every control ≥ 44px high                                         |

## R11 — Tokens and themes

The system SHALL style the screen only with design-system tokens and `ds-*` classes, legible in light and dark.

| Case | Input        | Expected                                                                                 |
| ---- | ------------ | ---------------------------------------------------------------------------------------- |
| a    | Light theme  | Falta marks resolve to `--color-f`, Atraso to `--color-at`, cards to `--color-card`      |
| b    | Dark theme   | same marks resolve to the dark token values                                              |
| c    | Theme toggled with the screen open | chart and strips change color without reload                               |
| d    | Any          | no Chart.js canvas on the screen                                                         |

## R12 — Loading and error states

The system SHALL show a loading state while the summary loads and an actionable error state when it fails.

| Case | Input                     | Expected                                                                                           |
| ---- | ------------------------- | -------------------------------------------------------------------------------------------------- |
| a    | Request pending           | "Cargando el resumen…" with `aria-busy`; filters stay usable                                       |
| b    | Request fails             | error toast; card "No se pudo cargar el resumen." with "Reintentar"                                |
| c    | "Reintentar"              | repeats the request with the same filters                                                          |
| d    | Filter changed twice fast | only the last response is shown                                                                    |

## R13 — Areas of later features stay empty

The system SHALL show nothing (no placeholder, no disabled control) where the mockup puts content of features 108,
109 and 110.

| Case | Expected                                                                         |
| ---- | -------------------------------------------------------------------------------- |
| a    | no "Hoy, …" band and no "Registrar inasistencias" button                         |
| b    | no "vs. … anteriores" deltas or trend arrows on KPIs                             |
| c    | no "Exportar a Excel" on the screen                                              |

## P1 — Photo and voice stay off the dashboard

No "Desde una foto", photo or voice control appears on the dashboard for any role, superadmin included (existing
behavior, test only).

## P2 — Summary request contract

`GET /api/dashboard/summary` is still called with `academic_year_id` (selected year), optional `course_id`,
`date_from`, `date_to`, with the same meaning as today (existing behavior, test only).
