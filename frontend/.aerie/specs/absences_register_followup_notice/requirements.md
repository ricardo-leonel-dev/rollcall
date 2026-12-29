# Requirements — Registrar faltas: motivo, WhatsApp and "Avisado" after marking

Part 2 of 3 of the former feature 82 `redesign_absences_register` (split approved by Ricardo on
2026-12-21). It extends the confirmation card of Buscar (feature 122, `absences_register_search_mode`)
with an optional motivo, the WhatsApp notice to the guardian and the "Avisado" state, and adds the
"Anotadas hoy" list of the mockup's right column, where Avisado is seen, sent later ("Avisar") and
unmarked. Part 3 (`absences_register_roster_batch`: batch save of Lista del curso and its post-save
notices) and the audit label of `AbsenceNotifiedChanged` (feature 125) are out of scope.

Backend contract: `absence_register_prefs_and_notified` (backend #78, merged): `PUT
/api/absences/:id/notified` with `{ "notified": true | false }` answering `{ id, notified, notifiedAt,
notifiedByUserId, notifiedByName }`; `GET /api/absences` rows carry `notifiedAt`, `notifiedByUserId`,
`notifiedByName`; the `absences` catalog action lists the placeholder `{ key: "motivo", label: "Motivo" }`
(its default template is unchanged). The motivo is saved with the existing `PUT /api/absences/:id`
(`{ notes }`, partial; `null` clears it).

## Request (verbatim)

Rediseño pantalla por pantalla aprobado en el canvas (Faltas opción C); división de la 82 en 3 partes: "si"

Recorded description (the request above does not describe this part by itself): "Tarjeta tras anotar
en Buscar: motivo opcional con chips, Enviar WhatsApp con la plantilla de faltas, estado Avisado por
inasistencia (helper reutilizable para la parte 3)."

Recorded acceptance: "Motivo opcional con chips se guarda en la inasistencia" / "Enviar WhatsApp abre
el chat con la plantilla" / "Avisado se guarda por inasistencia".

Ricardo's decisions (2026-12-21, binding): tapping "Enviar WhatsApp" (or "Avisar") marks the absence
"Avisado" right away, and it can be unmarked from the row menu; the absences template gains
`{{motivo}}`, filled from the absence's `notes`, empty → "sin motivo indicado", not added to the default
template, with its sample/preview in Perfil → Mensajes belonging to this part; chips are Cita médica,
Enfermedad, Calamidad doméstica, Transporte; one date, no Desde–Hasta.

## Assumptions

- S1: "Anotadas hoy" is built here, not as its own follow-up: the unmark decision ("se puede desmarcar desde el menú de la fila") and "Avisar" for a student whose card was dismissed with "Ahora no" have no other home until Registros (feature 83). With it the part has 8 rules and an estimated ~400 production lines, at the review budget, so no split is proposed.
- S2: "Anotadas hoy" lists every absence of the selected date the user can see (the same `GET /api/absences?academic_year_id=&date_from=&date_to=` Buscar already loads), not only the ones this user marked. For a past date its title reads `Anotadas el 7 de diciembre`. Ricardo confirmed (2026-12-21): a user who registers absences has access to a course and so to its students; any other user with access to that course also sees those absences, whoever registered them, and a user without access to a course does not. Roles with all courses (rector, admin, general inspector) see every course. The filter is the backend's existing course scope on `GET /api/absences`; the frontend adds none.
- S3: The mockup's "Llegó 07:25" on atrasos is not shown: absences store no arrival time. Ricardo confirmed it is out of scope (2026-12-21): "Llegó HH:MM" would need a backend arrival-time field plus a time input when marking an atraso; noted as a backlog idea.
- S4: Motivo: one text field `Motivo (opcional)` plus the 4 chips. A chip puts its label in the field and saves at once; clicking the chip already selected clears the field and saves `notes: null`. Typed text is saved 800 ms after the last keystroke, and at once when the card closes, is replaced, or "Enviar WhatsApp" is clicked. Text is trimmed; empty saves `null`. At most 120 characters. The motivo exists only on the card: a student marked and left alone keeps no motivo ("Si buscas a otro estudiante, la falta queda sin motivo" refers to not choosing one, not to losing a typed one).
- S5: When the card has no absence id (122's id read failed), the motivo field is not shown, "Enviar WhatsApp" still opens the chat (motivo "sin motivo indicado") and nothing is marked Avisado; the row in "Anotadas hoy" shows "Avisar" after the day reloads.
- S6: The guardian line is gender-neutral: `Se abrirá WhatsApp con tu mensaje para <nombre>, su representante. Lo puedes revisar antes de enviarlo.` (`para su representante` without a name). The mockup's "la representante" assumes a gender the data does not have.
- S7: A student without a WhatsApp link (`whatsappLink` null) gets `Sin número de representante.` on the card and no WhatsApp button. The mockup's "Agregar" link belongs to the Lista del curso post-save block (feature 124); it is not built here.
- S8: "Ahora no" closes the card (as 122's close did), keeping the absence and its motivo. While the card offers WhatsApp, "Ahora no" replaces the ✕ button; when it does not (no number, or already Avisado), the ✕ `Cerrar aviso` of 122 stays.
- S9: After "Enviar WhatsApp" the card stays, with `Avisado` in place of "Enviar WhatsApp" / "Ahora no", so Deshacer remains reachable.
- S10: Avisado is saved optimistically: the row/card shows it at once, and on a failed PUT it reverts and an error toast shows the backend `error` or `No se pudo marcar como avisado.` / `No se pudo quitar el aviso.`. The chat opens even when the PUT fails (it was opened in the click).
- S11: The row menu has one item: `Marcar como avisado` (by hand, no WhatsApp, e.g. after a phone call) when not notified, `Quitar avisado` when notified.
- S12: `{{motivo}}` is filled in every absences WhatsApp message the screen opens (card, "Avisar", the Listado row button, the toast after the Lista del curso range save, the conflict dialog), from that absence's notes, so an institution that inserts it never sees a literal `{{motivo}}`. The other four variables keep today's values, including `{{fecha}}` as `YYYY-MM-DD`; improving that format is not part of this request.
- S13: Only sends from the card and from "Avisar" mark Avisado. The existing Listado row button and the toast/dialog buttons keep opening the chat without marking, because Ricardo's decision names "Enviar WhatsApp (o Avisar)" of this screen and the Listado redesign is feature 83.
- S14: The Perfil → Mensajes sample for `{{motivo}}` is `Cita médica`. `FALLBACK_TEMPLATES.absences` is not changed (the catalog default does not include `{{motivo}}`).
- S15: A justified absence opens the chat with no text, as the Listado does today, and is still marked Avisado when sent from this screen.
- S16: No new permission gating. A role without `absences:update` gets the backend 403 on Avisado and on the motivo, shown as the error toast.

## R1 — Optional motivo on the card

WHEN the confirmation card shows an absence with a known id, the system SHALL offer `Motivo (opcional)`
with the chips Cita médica, Enfermedad, Calamidad doméstica and Transporte, and SHALL save the motivo as
that absence's notes with `PUT /api/absences/<id>` (S4).

| Case | Action | Expected |
| ---- | ------ | -------- |
| a | card for absence 41 | field `Motivo (opcional)`, the 4 chips in that order, help `El motivo se guarda solo al escribirlo o elegirlo. Si buscas a otro estudiante, la falta queda sin motivo.` |
| b | click "Enfermedad" | exactly one `PUT /api/absences/41` with body exactly `{ "notes": "Enfermedad" }`; field reads `Enfermedad`; that chip `aria-pressed="true"`, others `"false"` |
| c | click "Enfermedad" again | one PUT `{ "notes": null }`; field empty; no chip pressed |
| d | type `Fiebre alta`, wait 800 ms | exactly one PUT `{ "notes": "Fiebre alta" }` (none per keystroke) |
| e | type `  Gripe ` then click "Ahora no" before 800 ms | one PUT `{ "notes": "Gripe" }`, card gone |
| f | type `Gripe`, then mark another student before 800 ms | one PUT `{ "notes": "Gripe" }` for absence 41; new card has an empty field |
| g | PUT fails | error toast with the backend `error` or `No se pudo guardar el motivo.`; field keeps the text |
| h | card without absence id (S5) | no motivo field, no chips |
| i | 121 characters typed | field holds 120 |

## R2 — Notice to the guardian on the card

WHEN the confirmation card is shown, the system SHALL say whom WhatsApp will open for and offer "Enviar
WhatsApp" and "Ahora no", or SHALL say the student has no number (S6–S9).

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | enrollment with `whatsappLink` and `guardianName` "Rosa Pinos" | `Se abrirá WhatsApp con tu mensaje para Rosa Pinos, su representante. Lo puedes revisar antes de enviarlo.`; buttons "Enviar WhatsApp", "Ahora no", "Deshacer"; no "Cerrar aviso" |
| b | link present, `guardianName` null | `Se abrirá WhatsApp con tu mensaje para su representante. Lo puedes revisar antes de enviarlo.` |
| c | `whatsappLink` null | `Sin número de representante.`; no "Enviar WhatsApp", no "Ahora no"; "Cerrar aviso" and "Deshacer" shown |
| d | click "Ahora no" | card gone; no DELETE, no `PUT …/notified` |
| e | click "Enviar WhatsApp" on absence 41 | chat opens (R3); exactly one `PUT /api/absences/41/notified` with body exactly `{ "notified": true }`; card shows `Avisado` instead of "Enviar WhatsApp"/"Ahora no", plus "Cerrar aviso" and "Deshacer" |
| f | card without absence id (S5), click "Enviar WhatsApp" | chat opens; no `PUT …/notified`; card closes |
| g | PUT notified fails after case e | card shows "Enviar WhatsApp" and "Ahora no" again; error toast with backend `error` or `No se pudo marcar como avisado.` |

## R3 — Absences message with `{{motivo}}`

WHEN the screen opens WhatsApp for an absence, the system SHALL open `<whatsappLink>?text=<encoded
message>` in a new tab, where the message is the `absences` template with `nombre`, `fecha`, `tipo`,
`curso` filled as today and `motivo` filled with the absence's trimmed notes, or `sin motivo indicado`
when they are empty (S12, S15).

Template used in the cases: `{{nombre}} {{tipo}} {{fecha}} {{curso}} ({{motivo}})`.

| Case | Where / notes | Expected decoded `text` |
| ---- | ------------- | ----------------------- |
| a | card, motivo `Cita médica`, falta of "Morales Pinos Ana Lucía", 10mo B, 2026-12-08 | `Morales Pinos Ana Lucía una falta 2026-12-08 10mo B (Cita médica)` |
| b | card, no motivo | `… (sin motivo indicado)` |
| c | card, motivo typed `Gripe` 200 ms before clicking "Enviar WhatsApp" | `… (Gripe)`; one PUT `{ "notes": "Gripe" }` |
| d | "Avisar" in Anotadas hoy, row notes `"  "` | `… (sin motivo indicado)` |
| e | Listado row WhatsApp button, notes `Transporte`, atraso | `… un atraso … (Transporte)`; no `PUT …/notified` (S13) |
| f | template without `{{motivo}}` (the catalog default) | message equals today's text for the same four variables |
| g | justified absence, from "Avisar" | the link opened without `?text=`; `PUT …/notified` `{ "notified": true }` sent |
| h | catalog not loaded at click time | a tab is opened in the click and navigated to the URL once the catalog retry settles (fallback text if it still fails) |
| i | Lista del curso range save toast "Enviar WhatsApp", notes `Enfermedad` | `… (Enfermedad)` |

## R4 — Avisado saved per absence

WHEN the user marks or unmarks an absence as notified from this screen, the system SHALL send `PUT
/api/absences/<id>/notified` with `{ "notified": <bool> }`, show the new state at once and keep the
state the server answers, and IF the request fails THEN SHALL restore the previous state (S10).

| Case | Action | Expected |
| ---- | ------ | -------- |
| a | mark absence 41 | one PUT, body exactly `{ "notified": true }`; row shows `Avisado` before the answer |
| b | unmark absence 41 | one PUT, body exactly `{ "notified": false }`; row shows "Avisar" (or `Sin número`) |
| c | answer `notifiedByName: "Ana Pérez"` | the row's Avisado has the accessible name `Avisado por Ana Pérez` |
| d | 403 / 409 `La matrícula está retirada` | previous state shown again; error toast with that `error` |
| e | 500 without `error`, marking / unmarking | toast `No se pudo marcar como avisado.` / `No se pudo quitar el aviso.` |
| f | double click on "Avisar" | one PUT; the row's notice controls disabled until it answers |
| g | mark from the card, then look at Anotadas hoy | the same row shows `Avisado` (one shared state) |

## R5 — "Anotadas hoy" list

WHILE Buscar is shown, the system SHALL list the absences of the selected date grouped by course, with a
count line, and SHALL keep it current with the marks, Deshacer and motivos of this screen (S1–S3).

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | date today, day GET answers 5 F and 2 AT in 8vo A, 10mo B, 9no A | title `Anotadas hoy`; `5 faltas y 2 atrasos`; course headings `8vo A`, `9no A`, `10mo B` in that order (numeric-aware), rows by student name |
| b | each row | student name, motivo when notes are not blank, `ds-type-mark` "Falta"/"Atraso", notice state (R6) |
| c | counts 1 F 0 AT / 0 F 1 AT / 1 F 1 AT | `1 falta` / `1 atraso` / `1 falta y 1 atraso` |
| d | no absences that date | `Todavía no hay faltas ni atrasos anotados hoy. Busca un estudiante para anotar el primero.` (`…anotados el 7 de diciembre.` for a past date) |
| e | date 2026-12-07 picked (today 2026-12-08) | title `Anotadas el 7 de diciembre`; rows of that date only |
| f | a Buscar mark creates absence 41 | its row appears in its course without another day GET, with the server row's data (whatsappLink, notes) |
| g | Deshacer on 41 | its row disappears; counts updated |
| h | motivo `Enfermedad` saved on the card | the row shows `Enfermedad` |
| i | day GET fails | the list shows `No se pudieron cargar las faltas del día.` with "Reintentar", which repeats the GET |

## R6 — Notice state per row

WHEN a row of "Anotadas hoy" is shown, the system SHALL show `Avisado` when notified, otherwise "Avisar"
when the absence has a WhatsApp link, otherwise `Sin número`, and SHALL offer a row menu to mark or
unmark it by hand (S11, S13).

| Case | Row | Expected |
| ---- | --- | -------- |
| a | `notifiedAt` set | `Avisado` (icon `done_all`), no "Avisar" |
| b | not notified, `whatsappLink` set | button "Avisar" with accessible name `Avisar a la representación de <nombre>`; click opens the chat (R3) and sends `{ "notified": true }` |
| c | not notified, `whatsappLink` null | `Sin número`, no "Avisar" |
| d | menu button | accessible name `Más acciones para <nombre>` |
| e | menu of a not-notified row | one item `Marcar como avisado`; picking it sends `{ "notified": true }` and opens no chat |
| f | menu of a notified row | one item `Quitar avisado`; picking it sends `{ "notified": false }` |

## R7 — `{{motivo}}` sample in Perfil → Mensajes

WHEN the Mensajes tab of Perfil previews an absences template containing `{{motivo}}`, the system SHALL
replace it with `Cita médica`.

| Case | Situation | Expected |
| ---- | --------- | -------- |
| a | catalog `absences` item with the `motivo` placeholder, template `Motivo: {{motivo}}` | preview reads `Motivo: Cita médica` |
| b | same item | placeholder chip `Motivo` listed after Nombre, Fecha, Tipo, Curso (catalog order) |
| c | a placeholder without a sample (e.g. `{ key: "otro", label: "Otro" }`) | preview shows `[Otro]` (existing behavior) |

## R8 — Tokens, themes and mobile

The system SHALL draw the card additions and "Anotadas hoy" only with design-system tokens and `ds-*`
classes, in light, dark and mobile.

| Case | Check | Expected |
| ---- | ----- | -------- |
| a | pressed chip background / text, light and dark | `--color-acc-soft` / `--color-acc-ink` of that theme |
| b | "Enviar WhatsApp" background / text, light and dark | `--color-acc` / `--color-on-acc` |
| c | `Avisado` text, light and dark | `--color-good` |
| d | Anotadas hoy surface, light and dark | `--color-card` |
| e | viewport 1440px | Anotadas hoy is a column to the right of the search column |
| f | viewport 390px | Anotadas hoy below the results; chips wrap; every button, chip and menu button at least 44px tall; no horizontal scroll; the fixed card does not cover the last row |
| g | keyboard: Tab to a chip, "Avisar" and the menu button | visible focus ring (3px `--color-acc`) |

## P1 — Card and Deshacer of Buscar unchanged

Deshacer still deletes only the absence the mark created (one `DELETE /api/absences/<id>`), and the card
still disappears on date change, mode change or another tab without deleting anything. Existing
behavior (feature 122 R7), test only: the existing `e2e/mocked/absences-register.spec.ts` R7 cases keep
passing.

## P2 — Listado WhatsApp button keeps its behavior

The Listado row button still opens the chat with the template for an unjustified absence and the bare
link for a justified one, and sends no `PUT …/notified`. Existing behavior, test only.
