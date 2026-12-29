# Requirements — Registrar faltas: Lista del curso with Presente/Falta/Atraso marks

## Request (verbatim)

sí, crea las tres features y reemplaza la 124

Feature description (recorded with the request): Modo Lista del curso: selector de curso propio del panel
recordado en las preferencias del usuario (último curso), una sola fecha (hoy por defecto), filas
Presente/Falta/Atraso por estudiante con buscador, barra "N sin guardar" con Descartar, y confirmación al
salir de curso o modo con marcas sin guardar.

Out of scope (recorded): Guardar por lotes (absences_register_roster_batch_save); WhatsApp y Avisado tras
guardar (absences_register_roster_post_save_notice).

## Assumptions

- S1: The bar shows no Guardar button at all in this feature; the batch-save feature adds it (the request
  leaves "Guardar puede existir deshabilitado o no existir" to the spec). A disabled button that never
  enables would read as broken.
- S2: Until the batch-save feature ships, Lista del curso cannot save anything: the old per-row Falta/Atraso
  buttons that saved through the range dialog are replaced by the marks. This feature is merged together
  with the batch-save one in a single PR (confirmed by Ricardo, 2026-12-26).
- S3: The remembered course is `absenceRegisterCourseId` of `GET/PUT /api/auth/me/preferences` (backend
  #78), written with a PUT that carries only that key. It is used only if the course is in the user's
  `GET /api/courses` list; otherwise no course is selected.
- S4: The roster course is its own value: it neither reads nor writes the Listado course filter nor the
  `?course=` URL parameter (P1).
- S5: Changing the date with unsaved marks asks the same confirmation as changing course or mode, because
  marks belong to one date (the request names only "curso o modo"; confirmed by Ricardo, 2026-12-26).
- S6: Leaving the Registrar tab, the screen, or changing the academic year with unsaved marks is not
  guarded in this feature (the request says "al salir de curso o modo"); marks may be lost there. That
  guard belongs to feature 134 `absences_register_roster_leave_guard`.
- S7: A student who already has an absence on the chosen date shows the existing `markedLabel` text
  ("Falta anotada hoy") instead of the three options and cannot be marked; "Falta guardada" + Editar
  belongs to the batch-save feature.
- S8: The row shows the `rosterNumber` of `GET /api/enrollments` and the list keeps the order of that
  response, with no client-side sort or renumbering, so a student has the same number here as in student
  management and student history; the number does not change while searching. Where the database places
  accents and Ñ is a backend matter, out of this feature (decided by Ricardo, 2026-12-26).
- S9: Descartar on the bar asks for confirmation with the same dialog as R6 ("¿Descartar las marcas sin
  guardar?", the count and the course, "Seguir marcando" / "Descartar") before clearing every mark; it
  discards only local marks, no request is sent (decided by Ricardo, 2026-12-26).
- S10: The roster search uses the same name matching as Buscar (`normalizeName`: case-, accent- and
  spacing-insensitive, every word in any order), with no minimum length.

## R1 — Remembered roster course

WHEN Lista del curso is shown, the system SHALL preselect the remembered course and, WHEN the user picks a
course in the panel's own Curso selector, SHALL remember it in the user's preferences.

| Case | Situation                                                       | Expected                                                                                          |
| ---- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| a    | preferences hold `absenceRegisterCourseId` present in the list   | that course is selected and its students are requested (`GET /api/enrollments?course_id=…`)        |
| b    | no remembered course, or one not in `GET /api/courses`           | no course selected; text "Elige un curso para ver su lista."; no enrollments request              |
| c    | user picks a course                                             | one `PUT /api/auth/me/preferences` with body exactly `{ "absenceRegisterCourseId": <id> }`; list loads |
| d    | that PUT fails                                                  | error toast "No se pudo recordar el curso. Se usará solo en esta visita."; the course stays chosen |

## R2 — One date, today by default

The system SHALL register marks for a single date, today by default.

| Case | Situation                     | Expected                                                                                              |
| ---- | ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| a    | course selected, first render | date control reads `registerDateLabel(today)` ("Hoy, martes 8 de diciembre")                            |
| b    | opening the date picker       | days after today cannot be chosen                                                                      |
| c    | user picks another past date  | `GET /api/absences?course_id=<id>&date_from=<d>&date_to=<d>` is requested and rows reflect that date (R3 c) |

## R3 — Presente/Falta/Atraso per student

WHILE a course is selected, the system SHALL show one row per student with a Presente/Falta/Atraso choice,
Presente by default.

| Case | Situation                                    | Expected                                                                                                                        |
| ---- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| a    | list loaded (14 students)                    | header "14 estudiantes. Todos cuentan como presentes hasta que marques otra cosa."; rows in the order of the response, each with its `rosterNumber` (empty number cell when `null`) and Presente `aria-pressed="true"`. The fixture's response order differs from `localeCompare('es')`: its names include ALVAREZ, NARANJO, ZAMBRANO, ÁLVAREZ, ÑAUTA, in that order |
| b    | user clicks Falta, then Atraso, then Presente | exactly one option pressed per row at each step; the final state is Presente                                                    |
| c    | student already has an F/AT on the date      | row shows `markedLabel` ("Falta anotada hoy" / "Atraso anotado el 7 de diciembre") and no Presente/Falta/Atraso buttons         |
| d    | the day's `GET /api/absences` is pending, after a course change or a date change | the Presente/Falta/Atraso buttons of every row are disabled until it answers; a late answer for a previous course or date changes nothing |
| e    | that request fails                           | error toast with the server's `error` text, or "No se pudieron cargar las faltas del día" when there is none; every row can be marked |

## R4 — Search inside the list

WHEN the user types in the list's search box, the system SHALL show only the rows whose name matches,
keeping every mark.

| Case | Situation                                                     | Expected                                                                       |
| ---- | ------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| a    | "mor tac" typed with a mark on a hidden row, then text cleared | only matching rows shown and count reads "1 de 14"; after clearing, all 14 rows and the hidden row's mark is still pressed |
| b    | no row matches "zzz"                                          | text `Ningún estudiante coincide con "zzz"`                                    |

## R5 — Unsaved marks bar

WHILE at least one row is marked Falta or Atraso, the system SHALL show a bar with the count of unsaved
marks and a Descartar action.

| Case | Situation                                   | Expected                                                                                                           |
| ---- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| a    | 0 / 1 F / 2 F + 1 AT / 1 AT                  | no bar / "1 falta sin guardar" / "2 faltas y 1 atraso sin guardar" / "1 atraso sin guardar" (table-driven unit test plus one e2e) |
| b    | user clicks Descartar, then "Seguir marcando" | the R6 a dialog opens; after "Seguir marcando" every mark and the bar are kept                                    |
| c    | user clicks Descartar, then "Descartar"     | every row back to Presente, bar hidden, no HTTP request sent                                                       |

## R6 — Confirm before leaving unsaved marks

IF the user changes the course, the mode or the date WHILE unsaved marks exist, THEN the system SHALL ask
for confirmation before discarding them.

| Case | Situation                                              | Expected                                                                                                                           |
| ---- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| a    | course change with marks                               | dialog "¿Descartar las marcas sin guardar?" with "Tienes 2 faltas y 1 atraso sin guardar en 8vo A." and buttons "Seguir marcando" / "Descartar" |
| b    | a, then "Seguir marcando"                              | selector shows the previous course, marks kept, no preferences PUT, no enrollments request                                         |
| c    | a, then "Descartar"                                    | new course selected and remembered (R1 c), its list loaded with no marks                                                           |
| d    | mode change to Buscar estudiante with marks            | same dialog; "Seguir marcando" keeps Lista del curso selected with marks and sends no mode PUT; "Descartar" switches and sends it    |
| e    | date change with marks (S5); and any change without marks | dialog shown for the date; without marks course, mode and date change with no dialog                                             |

## P1 — Listado course filter stays independent

Choosing a course in Lista del curso does not change the Listado filter bar course nor the `?course=` URL
parameter, and opening `?tab=listado&course=<id>` still filters Listado by that course (test only).

## P2 — Buscar estudiante unchanged

The existing Buscar estudiante e2e tests in `e2e/mocked/absences-register.spec.ts` (search, single date,
follow-up card, "Anotadas hoy") pass unchanged (test only).
