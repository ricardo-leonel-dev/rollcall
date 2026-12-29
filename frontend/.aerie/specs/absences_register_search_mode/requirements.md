# Requirements — Registrar faltas: mode selector and "Buscar estudiante"

Part 1 of 3 of the former feature 82 `redesign_absences_register` (split approved by Ricardo on
2026-12-21). It redesigns the tab the screen used to call "Manual": a selector between two ways to
register, **Buscar estudiante** (search anyone in the institution and mark a Falta or Atraso
instantly, with Deshacer) and **Lista del curso** (today's roster of one course, restyled), and the
selector remembers the choice per user. Parts 2 (`absences_register_followup_notice`: motivo, WhatsApp,
Avisado, "Anotadas hoy") and 3 (`absences_register_roster_batch`: batch save of the roster, remembered
course) are out of scope.

Backend contract: `absence_register_prefs_and_notified` (backend #78), only `GET`/`PUT
/api/auth/me/preferences` (`absenceRegisterMode`). Its `absenceRegisterCourseId`, the notified endpoint
and the `{{motivo}}` placeholder are not used here.

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas (Faltas opción C); división de la 82 en 3 partes: "si"

Recorded description (the request above does not describe this part by itself): "Selector de modo
Buscar estudiante / Lista del curso guardado por usuario; Buscar en todo el colegio con guardado al
instante y Deshacer; Lista del curso actual con estilo nuevo; foto/voz solo superadmin con 'En
desarrollo'; enlaces viejos siguen funcionando."

Recorded acceptance: "El modo elegido se recuerda por usuario" / "Buscar anota al instante y Deshacer
borra solo lo creado" / "Claro, oscuro y móvil con tokens y componentes ds-\*".

## Assumptions

- S1: Only the tab with key `manual` is redesigned. Its label becomes "Registrar" (Ricardo, from the mockup); the key, the URL value `?tab=manual` and the old numeric positions stay. The "Listado" tab keeps its label and content: the mockup's "Registros" belongs to feature 83 (the request says "Registros/Listado tab unchanged").
- S2: The tab bar stays the existing `mat-tab-group`; restyling it with `app-segmented` tabs is left to feature 83.
- S3: API values are `search` (Buscar estudiante) and `roster` (Lista del curso), per the backend contract. When the GET fails, Buscar opens and no toast is shown (it is a preference, not data). When the PUT fails, an error toast says so and the chosen mode stays for the rest of the visit.
- S4: The preference is read once per page visit; the Registrar panel shows a loading line until that read settles, so it never flashes Buscar before switching to Lista.
- S5: "Todo el colegio" = `GET /api/enrollments?academic_year_id=<selected year>` (no `course_id`), loaded once per year and filtered in the browser. The backend already limits it to the caller's courses and excludes withdrawn enrollments, so a course-scoped teacher searches only their courses.
- S6: Search matching: at least 2 letters, case- and accent-insensitive, every word typed must appear in the full name in any order ("ana morales" finds "Morales Pinos Ana Lucía"). At most 8 results are shown, sorted by name; the count shows the total.
- S7: ONE date selector (Ricardo: no Desde–Hasta), default today, kept for the visit only (not stored, not in the URL). Only today or an earlier date can be chosen: the picker disables every day after today (Ricardo, 2026-12-21). A past non-school day is refused by the backend and its message is shown.
- S8: The date selector is shown only in Buscar in this part. Lista del curso keeps today's per-student dialog (Desde, Hasta, Motivo), because its one-date batch flow is part 3. Confirmed by Ricardo (2026-12-21).
- S9: A result whose student already has a Falta or Atraso on the selected date shows "Falta anotada …"/"Atraso anotado …" instead of the two buttons, as the mockup does, so this screen cannot create a conflict on purpose. The day's absences come from `GET /api/absences?academic_year_id=<year>&date_from=<d>&date_to=<d>`.
- S10: Buscar saves without notes (the motivo is part 2). After saving, the screen shows only a confirmation card with Deshacer; the mockup's "Enviar WhatsApp" / "Ahora no" and the representative line are part 2.
- S11: `POST /api/absences` returns no id, so right after a creation the screen reads that student's absence for that date (`GET /api/absences?enrollment_id=<e>&date_from=<d>&date_to=<d>`) and keeps the id of the row of the marked type. Deshacer deletes exactly that id. If that read fails, the card is shown without Deshacer.
- S12: The card lasts until Deshacer, its close button, the next mark, a date change, a mode change or leaving the tab. Only one card exists at a time.
- S13: A mark that conflicts (the student got the other type on that date in the meantime) opens the existing save-result dialog with its "Editar la existente" link and Listado highlight, exactly as the Manual tab does today; no card is shown.
- S14: "Anotadas hoy" (the mockup's right column) is NOT built here: every row of it exists to show Avisado or offer "Avisar" and the row menu that unmarks Avisado, which are part 2's; a read-only copy would be rebuilt there and costs ~80 lines this part cannot afford. Feedback in this part is the result row's "Falta anotada hoy" plus the card. Part 2 adds the list. Confirmed by Ricardo (2026-12-21).
- S15: The quarter + Curso filter bar above the tabs is hidden (kept mounted) while Registrar is selected and shows on every other tab, because the mockup has none on Registrar and Lista del curso has its own Curso selector inside the panel (Ricardo). That in-panel selector and the bar's Curso are the same selection, so a course chosen in one is the course of the other and of `?course=`. Confirmed by Ricardo (2026-12-21).
- S16: Lista del curso keeps its content: number, name, "Falta hoy"/"Atraso hoy" for today, a filter box, and Falta/Atraso per student opening the existing dialog. The button text "Atrasado" becomes "Atraso", as in the mockup and in Buscar.
- S17: No new permission gating: who sees the tab and its buttons is unchanged.
- S18: The Buscar query, results and card are not put in the URL; returning from the conflict dialog's edit link reopens Registrar in the stored mode with an empty search.
- S19: The photo tab's "not found" toast now says `Busca "<nombre>" en la pestaña Registrar` (the tab no longer reads "Manual").
- S20: On mobile the mockup omits the date selector; it is kept, full width under the mode selector, because without it a mobile user could only mark today. Confirmed by Ricardo (2026-12-21).

## R1 — Registrar tab

The system SHALL show the tab with key `manual` as "Registrar", with the quarter + Curso filter bar
hidden while it is selected.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | non-superadmin opens `/inspectors/absences` | tabs read "Registrar", "Listado"; "Registrar" selected |
| b | superadmin opens it | tabs read "Desde foto · En desarrollo", "Registrar", "Voz · En desarrollo", "Listado", "Historial · En desarrollo" |
| c | Registrar selected | quarter selector and the bar's Curso field not visible |
| d | Listado (or Foto) selected | quarter selector and the bar's Curso field visible |
| e | photo preview lists a not-found name, user clicks its "Buscar manual" | toast `Busca "<nombre>" en la pestaña Registrar` |

## R2 — Register mode remembered per user

WHEN the Registrar tab is shown, the system SHALL open the mode stored in the user's preferences and,
WHEN the user picks the other mode, SHALL switch to it at once and store it with `PUT
/api/auth/me/preferences`.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | GET answers `absenceRegisterMode: "search"` | "Buscar estudiante" selected, Buscar panel shown |
| b | GET answers `"roster"` | "Lista del curso" selected, roster panel shown |
| c | GET fails (500) | Buscar shown, no error toast |
| d | GET still pending | neither panel shown; "Cargando…" line shown |
| e | user picks "Lista del curso" | roster panel shown; one PUT with body exactly `{ "absenceRegisterMode": "roster" }` |
| f | user picks the option already selected | no PUT |
| g | PUT fails | roster panel stays; error toast `No se pudo recordar tu elección. Se usará solo en esta visita.` |
| h | user switches to Listado and back to Registrar | no second GET; last chosen mode shown |
| i | the selector | `role="radiogroup"` named "Forma de registrar", options "Buscar estudiante" and "Lista del curso", arrow keys move the selection |

## R3 — Search a student in the whole institution

WHILE Buscar is shown, the system SHALL list the enrollments of the selected academic year whose
full name matches the query (S6), each with its course.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | Buscar first shown, year Y | one `GET /api/enrollments?academic_year_id=Y`, no `course_id` |
| b | query `m` (1 letter) | no results list, no count |
| c | query `MORÁLES` | finds "Morales Pinos Ana Lucía" |
| d | query `ana morales` | finds "Morales Pinos Ana Lucía" |
| e | each result | full name and course name (e.g. "10mo B") |
| f | 11 matches | 8 shown, sorted by name; `11 coincidencias` and `Mostrando 8 de 11. Escribe más para afinar.` |
| g | 1 match / 3 matches | `1 coincidencia` / `3 coincidencias` |
| h | no match for `xyz` | `Ningún estudiante coincide con "xyz". Revisa la escritura o prueba con el apellido.` |
| i | enrollments GET fails | `No se pudo cargar la lista de estudiantes.` with "Reintentar"; Reintentar repeats the GET |
| j | selected year changes to Y2 | a new GET with `academic_year_id=Y2`; results recomputed |
| k | typing more letters, switching modes and back | no further enrollments GET for the same year |

## R4 — One date for Buscar

WHILE Buscar is shown, the system SHALL show one date selector, today by default, that accepts only
today or an earlier date, whose date is the one every Falta/Atraso of Buscar is saved for.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | page opened on Tuesday 2026-12-08 | pill reads `Hoy, martes 8 de diciembre` |
| b | user picks 2026-12-07 | pill reads `Lunes 7 de diciembre`; one `GET /api/absences?academic_year_id=Y&date_from=2026-12-07&date_to=2026-12-07` |
| c | user switches to Lista del curso and back | date still 2026-12-07 |
| d | page reloaded | date is today again |
| e | calendar opened on 2026-12-08 | day 9 and every later day disabled (`aria-disabled="true"`); clicking 2026-12-09 leaves the pill on `Hoy, martes 8 de diciembre` and sends no `GET /api/absences` for that date |

## R5 — Already marked on the selected date

WHEN a result's student already has an absence on the selected date, the system SHALL show its type
instead of the Falta/Atraso buttons.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | student has an `F` today | `Falta anotada hoy`, no Falta/Atraso buttons in that row |
| b | student has an `AT` today | `Atraso anotado hoy` |
| c | date 2026-12-07 selected (today 2026-12-08), `F` that day | `Falta anotada el 7 de diciembre` |
| d | student has none that date | buttons "Falta" and "Atraso" |
| e | the day's absences GET fails | buttons shown for every result; error toast with the backend message or `No se pudieron cargar las faltas del día` |

## R6 — Falta/Atraso saves instantly

WHEN the user clicks Falta or Atraso on a result, the system SHALL send at once, with no dialog, `POST
/api/absences` with `{ enrollmentId, type, dateFrom: <date>, dateTo: <date> }` (no `notes`) and SHALL
show the outcome below.

| Case | Answer | Expected |
| ---- | ------ | -------- |
| a | `created: 1` | row shows `Falta anotada hoy` (R5); confirmation card (R7) |
| b | `created: 0`, skipped same type | row shows the anotada text; info toast `<nombre> ya tenía una falta anotada ese día.` (`un atraso anotado` for AT); no card |
| c | `created: 0`, conflict (other type) | the existing save-result dialog opens with that conflict; no card |
| d | 400/409 with `error` | error toast with that message; row keeps its buttons; no card |
| e | double click on Falta | exactly one POST; both buttons of that row disabled until it answers |
| f | Atraso clicked | POST with `type: "AT"`; card reads `Atraso anotado a …` |

## R7 — Confirmation card and Deshacer

WHEN a Buscar mark creates an absence, the system SHALL show one card `Falta anotada a <nombre>,
<curso>` (or `Atraso anotado a …`) with Deshacer, and Deshacer SHALL delete only the absence that mark
created.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | after case R6 a | exactly one `GET /api/absences?enrollment_id=<e>&date_from=<d>&date_to=<d>`; card with "Deshacer" and a close button "Cerrar aviso"; card has `role="status"` |
| b | Deshacer clicked, created row id 41 | exactly one `DELETE /api/absences/41` and no other DELETE; card gone; toast `Se quitó la falta de <nombre>.`; row shows Falta/Atraso buttons again |
| c | the student also has absences on other dates | none of them is deleted (only id 41) |
| d | DELETE fails | error toast with the backend message or `No se pudo deshacer. Revisa en Listado.`; card stays |
| e | id read in case a fails | card shown without Deshacer |
| f | another student marked | the first card is replaced by the new one; first mark stays saved |
| g | close button, date change, mode change, or another tab | card gone, nothing deleted |
| h | mobile (< 768px) | card fixed at the bottom of the viewport, full width minus 12px margins |

## R8 — Lista del curso restyled

WHILE Lista del curso is shown, the system SHALL show the roster of the selected course with the
existing per-student flow, in the new style, with its own Curso selector.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | no course selected | Curso selector and `Elige un curso para ver su lista.` |
| b | course 5 picked in the panel | `GET /api/enrollments?course_id=5&academic_year_id=Y`; roster shown; Listado's course is 5 too |
| c | roster of 14 | `14 estudiantes`; with filter `mo` matching 2: `2 de 14` |
| d | student with an `F` today | `Falta hoy` on the row |
| e | Falta clicked | the existing dialog (Desde, Hasta, Motivo) opens; confirming sends the same POST as before (Desde–Hasta, notes) |
| f | filter `xyz` | `Ningún estudiante coincide con "xyz"` |
| g | the row buttons | read "Falta" and "Atraso" |

## R9 — Tokens, themes and mobile

The system SHALL draw the Registrar panel only with design-system tokens and `ds-*` / `app-segmented`
components, in light, dark and mobile.

| Case | Check | Expected |
| ---- | ----- | -------- |
| a | Falta button background / text, light and dark | computed colors equal `--color-f-soft` / `--color-f-ink` of that theme |
| b | Atraso button, light and dark | `--color-at-soft` / `--color-at-ink` |
| c | Buscar panel card and results surface, light and dark | background equals `--color-card` |
| d | viewport 390px | mode selector, date pill and search field full width; every button and option at least 44px tall; no horizontal scroll |
| e | keyboard: Tab to a Falta button | visible focus ring (`outline` 3px in `--color-acc`) |

## P1 — Old links keep working

`?tab=manual`, the old numeric positions (`?tab=1` for superadmin, every fallback to Manual for
others) and `?course=<id>` keep opening the same tab, now labelled "Registrar", with the course
preselected (shown in Lista del curso and in Listado). Existing behavior, test only.

## P2 — Functions in development stay superadmin-only

Foto, Voz and Historial are shown only to the superadmin, each with the chip "En desarrollo"; others
never request the voice history. Existing behavior, test only.

## P3 — Listado unchanged

The Listado tab keeps its filters, quarter selector, Curso field, list, edit/delete actions and the
conflict highlight. Existing behavior, test only.
