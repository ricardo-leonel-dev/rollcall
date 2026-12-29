# Requirements — dashboard_today_band (feature 108)

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas; división de F81 aceptada por Ricardo: "Si"

Description (recorded with the feature): Parte 2 de la división de F81 redesign_dashboard. Mockup aprobado: canvas
https://claude.ai/artifact/8ECqjNtxJVsgNawaJiQUrH, página Dashboard de Inspectoría (fila Rediseño); boards en
progress/explore_dashboard_mockup/. Reglas y diferencias: progress/redesign_dashboard/split.md (copiado a
progress/explore_dashboard_split.md). Sigue docs/design-system.md. Alcance: reglas 13-15 (banda Hoy, botón Registrar
inasistencias solo al registro manual, tokens brand-panel fuera del login + contraste AA de las pastillas).

Out of scope (recorded): contenido, campos o acciones que no estén en la opción aprobada del canvas; registro por
foto o voz desde el dashboard.

Binding decisions (Ricardo, recorded in `progress/explore_dashboard_split.md`):

- D1 Band colors, option B "acento suave" (https://claude.ai/artifact/8PD11i5g1hnX2PCknG3Waq): background
  `acc_soft`, main text `ink`, secondary text (date, per-course counts) `acc_ink`, course chips a light translucent
  tint of the band, "Registrar inasistencias" as the primary button (`acc`/`on_acc`). No brand-panel tokens and no
  new design-system rule. Split rule 15 becomes "the band uses existing accent tokens and meets AA". Measured
  (WCAG 2.1): light ink/band 13.1, acc_ink/band 6.8, acc_ink/chip ≈6.0, button 5.8; dark 10.5, 7.7, ≈6.0, 6.1.
- D2 The band follows the dashboard's course filter (option A, https://claude.ai/artifact/AvbQ5UbpgS4rdphoFbipfp)
  and ignores the date range: always today.
- D3 "Registrar inasistencias" only navigates to the manual entry; never photo or voice.
- D4 Today's data comes from a second call to the existing `GET /api/dashboard/summary` with
  `date_from` = `date_to` = today (plus the course filter); no backend change. Checked against
  `backend/src/services/dashboard.service.ts`: `totalAbsences`/`totalTardies` count every F/AT of the range
  (justified or not) and `byCourse[]` has one row per course with at least one record, with `course` (name),
  `totalAbsences` and `totalTardies`. That is all the band needs; no open data question.

## Assumptions

- S1: "Today" is the browser's local date when the dashboard opens (the same `today` the screen already uses); the
  band does not roll over at midnight while the screen stays open.
- S2: The band counts every falta and atraso of today, justified or not (what the summary totals and `byCourse`
  count), not only the unjustified ones (the mockup says "12 faltas y 5 atrasos", a day count, not a to-do list).
- S3: A day without records (weekend, holiday or simply none yet) shows "Sin faltas ni atrasos registrados hoy." and
  no chips; there is no special weekend or holiday text, because the app has no holiday source the dashboard reads.
  The button is still shown. Records on a Saturday or Sunday display like any other day.
- S4: Zero parts are left out of the headline and chips: "3 faltas en 2 cursos", "2 atrasos en 1 curso"; chip
  "2 F", "1 F, 1 AT", "1 AT". Singular: "1 falta", "1 atraso", "1 curso".
- S5: With a course selected the headline names the course instead of the count of courses: "2 faltas y 1 atraso
  en 10mo A" (one chip, per D2); with no records: "Sin faltas ni atrasos registrados hoy en 10mo A."
- S6: Chips are ordered by faltas descending, then atrasos descending, then course name (same "most first" idea as
  the Cursos table). All chips are shown and wrap to new lines; there is no "+N más" cut (an institution's courses
  with records on one day fit in a few lines). The chips are not links (`byCourse` has no course id).
- S7: The band loads and fails on its own: while loading it shows the date line and "Cargando el día…"; on error it
  shows "No se pudo cargar el día de hoy." with "Reintentar" and no toast (the period summary already toasts when
  the API is down, two toasts would repeat it). The period summary's loading/error never hides the band and vice
  versa.
- S8: The band is requested on open and when the course filter changes; changing the date range does not request
  it again. When the range is "Hoy" the two requests are identical; they stay two independent requests (simpler
  than sharing state for one case).
- S9: "Registrar inasistencias" is shown only to a user who may open Administración de faltas (module `absences`)
  and has `absences:create` in `GET /api/permissions/me` (the backend requires it for `POST /api/absences`);
  the superadmin always sees it without asking. A failed permissions request hides it. The dashboard reuses the one
  `/api/permissions/me` response it already fetches for "Citar".
- S10: The button opens `/inspectors/absences?tab=manual`, adding `course=<id>` when the dashboard has a course
  selected, so the manual tab opens with that course's roster (the manual tab asks for a course first).
- S11: Placement: the band goes right under the greeting and filters, above the "Para atender"/period cards, on every
  width. On mobile (< 768px) that means after the filters (feature 107 kept the filters under the greeting; the
  RMovil board had none), with the button full width under the headline.

## R1 — Band heading and headline

The system SHALL show, in a region named "Hoy", the line "Hoy, <weekday> <d> de <month>" and a headline with today's
faltas, atrasos and courses (S2, S4, S5).

| Case | Input (today = Tue 2026-12-09)                          | Expected                                                    |
| ---- | ------------------------------------------------------- | ----------------------------------------------------------- |
| a    | Any                                                     | "Hoy, miércoles 9 de diciembre"                                |
| b    | 12 F, 5 AT, 7 courses, Todos los cursos                 | "12 faltas y 5 atrasos en 7 cursos"                         |
| c    | 1 F, 1 AT, 1 course                                     | "1 falta y 1 atraso en 1 curso"                             |
| d    | 3 F, 0 AT, 2 courses                                    | "3 faltas en 2 cursos"                                      |
| e    | 0 F, 2 AT, 1 course                                     | "2 atrasos en 1 curso"                                      |
| f    | 0 F, 0 AT                                               | "Sin faltas ni atrasos registrados hoy." and no chip list   |
| g    | Course "10mo A" selected, 2 F, 1 AT                     | "2 faltas y 1 atraso en 10mo A"                             |
| h    | Course "10mo A" selected, no records                    | "Sin faltas ni atrasos registrados hoy en 10mo A."          |
| i    | Today Sat 2026-12-12 (S3)                                | "Hoy, sábado 12 de diciembre"; no records → case f text     |
| j    | Counts as strings ("12") from the API                   | same text as with numbers                                   |

## R2 — Course chips

The system SHALL list one chip per course in today's `byCourse`, with the course name and its counts, in the S6
order, each with a full spoken text.

| Case | Input                                        | Expected                                                         |
| ---- | -------------------------------------------- | ---------------------------------------------------------------- |
| a    | 8vo A 2 F                                    | chip "8vo A" + "2 F"                                             |
| b    | 8vo B 1 F, 1 AT                              | "8vo B" + "1 F, 1 AT"                                            |
| c    | 9no A 0 F, 2 AT                              | "9no A" + "2 AT"                                                 |
| d    | 10mo A 3 F; 8vo A 2 F 2 AT; 8vo B 2 F 1 AT   | order 10mo A, 8vo A, 8vo B                                       |
| e    | Same F and AT                                | alphabetical by course name                                      |
| f    | Chip 8vo B 1 F, 1 AT                         | accessible text "8vo B: 1 falta, 1 atraso"                       |
| g    | 25 courses                                   | 25 chips, wrapped; no horizontal page scroll                     |
| h    | Course selected                              | exactly one chip (that course) when it has records               |

## R3 — Today request

The system SHALL request `GET /api/dashboard/summary` for the band with `date_from` = `date_to` = today, the
selected `academic_year_id` and the dashboard's `course_id` (if any), independently of the period request (S8).

| Case | Input                                  | Expected                                                                          |
| ---- | -------------------------------------- | --------------------------------------------------------------------------------- |
| a    | Open the dashboard on 2026-12-09       | one band request `date_from=2026-12-09&date_to=2026-12-09&academic_year_id=<y>`   |
| b    | Pick course 7                          | a new band request with `course_id=7`; band shows the course-7 response           |
| c    | Back to Todos los cursos               | band request without `course_id`                                                  |
| d    | Change the range (any option)          | no new band request; band unchanged                                               |
| e    | Course changed twice fast              | band shows only the last response                                                 |
| f    | Range "Personalizado" incomplete       | band still shows today's data                                                     |

## R4 — Band loading and error states

The system SHALL show the band's own loading and error states, independent of the period summary (S7).

| Case | Input                              | Expected                                                                                  |
| ---- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| a    | Band request pending               | date line, "Cargando el día…", region `aria-busy="true"`; button visible (if allowed)     |
| b    | Band request fails                 | "No se pudo cargar el día de hoy." and "Reintentar"; no toast from the band               |
| c    | "Reintentar"                       | repeats only the band request with the same course; period request not repeated          |
| d    | Period request fails, band OK      | band shows today's data; period error card shown as today                                 |
| e    | Band fails, period OK              | period cards shown normally                                                               |

## R5 — "Registrar inasistencias"

WHERE the user may open module `absences` and create `absences` (S9), the system SHALL show the primary action
"Registrar inasistencias" in the band, opening the manual entry tab (S10).

| Case | Input                                                    | Expected                                                                   |
| ---- | -------------------------------------------------------- | -------------------------------------------------------------------------- |
| a    | Role with module `absences` and `absences:create`        | link "Registrar inasistencias" visible                                     |
| b    | Without `absences:create`                                | not shown                                                                  |
| c    | Without module `absences`                                | not shown                                                                  |
| d    | `/api/permissions/me` fails                              | not shown; no error toast                                                  |
| e    | Superadmin                                               | shown; `/api/permissions/me` not requested                                 |
| f    | Click, Todos los cursos                                  | URL `/inspectors/absences?tab=manual`; the "Manual" tab is the selected one |
| g    | Click, course 7 selected                                 | URL `/inspectors/absences?tab=manual&course=7`; Manual tab with course 7   |
| h    | Superadmin click                                         | Manual tab selected (not Foto, the superadmin's first tab)                 |
| i    | Any                                                      | `/api/permissions/me` requested at most once on open                       |

## R6 — Band colors and contrast

The system SHALL paint the band with the existing accent tokens (D1) and every text in it SHALL reach WCAG AA
(4.5:1) in light and dark.

| Case | Input        | Expected                                                                                              |
| ---- | ------------ | ----------------------------------------------------------------------------------------------------- |
| a    | Light theme  | band background = `--color-acc-soft`; headline and chip names `--color-ink`; date and chip counts `--color-acc-ink`; button `--color-acc` with `--color-on-acc` text |
| b    | Dark theme   | same roles resolve to the dark values                                                                 |
| c    | Both themes  | measured contrast ≥ 4.5:1 for headline/band, date/band, chip name/chip, chip count/chip, button text/button |
| d    | Theme toggled with the screen open | band colors change without reload                                                |
| e    | Any          | no `--color-brand-panel*` value used in the band                                                      |

## R7 — Placement and mobile

The system SHALL place the band under the greeting and filters and above the cards (S11), stacked on mobile.

| Case | Input            | Expected                                                                                      |
| ---- | ---------------- | --------------------------------------------------------------------------------------------- |
| a    | 1440px           | band between the filters and "Para atender"; button to the right of the headline              |
| b    | 390px            | band after the filters; button full width under the headline; no horizontal page scroll       |
| c    | 390px            | button ≥ 44px high                                                                            |

## P1 — Photo and voice stay off the dashboard

No "Desde una foto", photo or voice control appears on the dashboard, in the band included, for any role,
superadmin included (existing behavior, test only).

## P2 — Period summary contract

The period request keeps the parameters and behavior of feature 107 (range, course, year; stale-response guard);
the band's request does not replace it nor change what the period cards show (existing behavior, test only).
