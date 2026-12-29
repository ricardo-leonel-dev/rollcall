# Requirements — Citation outcome and notices

Part 1 of 4 of feature 80. It stores how a citation ended, lets the user correct it, and records each
WhatsApp notice. Rescheduling (feature 111), statistics (112) and rankings (113) are out of scope.

## Request (verbatim)
"el reprogramar no debe ser una etiqueta sino la idea de que yo cito a un representante, luego este me dice que el dia que lo cite no puede sino, digamos, dos dias despues. El sistema me deberia permitir mover o "reprogramar" la cita verificando que el dia que se pide no este ocupado." (2026-12-23) / "Decisiones: 1) aprobado, 2) de acuerdo, 3) de acuerdo. Los supuestos que me mostraste los apruebo" (2026-12-24, división de la feature 80)

Recorded description (the quotes above cover the split, not the detail of this part): "Al cerrar una citación se guarda si el representante asistió o no asistió, se puede corregir después, y cada aviso por WhatsApp queda registrado con quién y cuándo. Visible en los listados y en la agenda. Parte 1 de 4 de la feature 80. Migración 44."

Recorded acceptance:
- Cerrar una citación guarda el resultado, y se puede corregir
- Cada aviso por WhatsApp de una citación pendiente queda registrado
- Resultado y avisos salen en los listados y en la agenda
- Migración 44 en postgres/

## Assumptions

Approved by the user on 2026-12-24:

- S1: **A citation cannot be closed as "se reprogramó"** (decision 2: without a new date it stays pending). Closing with that value answers 400; only the action of feature 111 will set it. Confirmed on 2026-12-25.

Approved by the user on 2026-12-25:

- S2: **A correction cannot set "se reprogramó" either** (it follows from S1).
- S3: **The outcome is mandatory when closing.** Without one the citation stays pending. Everything ships in one large deploy, so the current frontend does not need to keep working: it closes without an outcome, so **it cannot close citations against this backend until frontend feature 86 ships**.
- S4: **Citations closed before the migration stay without outcome** (`null`), and it can be filled in later (R3).
- S5: **An outcome can be corrected any number of times, but not removed**, with no time limit.
- S6: **An outcome cannot be stored before the day of the citation.** The day itself is accepted at any hour; "today" is the date in `America/Guayaquil`.
- S7: **A notice stores who and when, and is never edited or deleted.** It records the click, not that WhatsApp delivered the message.
- S8: **Every click is its own notice**, even two in a row by the same user; the frontend must avoid double clicks.
- S9: **Only pending citations accept notices.**
- S10: **Existing `citaciones` permissions**: `read` to see, `update` to close, correct and notify. Teachers and inspectors only reach the citations of their courses.
- S11: **The agenda and both lists return every notice of each citation, newest first, with no limit.**
- S12: **Names in the API**: `outcome` (`attended` = asistió, `no_show` = no asistió, `rescheduled` = se reprogramó) and `notices` (`id`, `notifiedAt`, `notifiedByUserId`, `notifiedByName`). The name is the full name, or the username when empty. **The name of a user deleted afterwards is kept**, unlike "Avisado" of absences, which does not change.
- S13: **Audit**: a correction writes the new event `CitationOutcomeChanged` with the whole citation before and after, and does not ask for a reason. A notice writes the new event `CitationNoticeRecorded`. The existing citation events gain `outcome`.
- S14: **The student history shows the outcome of each citation, not the notices.** Backend only; showing it on screen is frontend work.
- S15: **A closed citation that has an outcome cannot be moved to a date after today** with `PUT /api/citations/:id`: the whole edit is refused. It can still move to today or to a past date, and its reasons, observations and time can be edited. Pending citations and those closed without outcome (S4) are edited as today.
- S16: **The outcome goes in both parts of the student history**: the summary, which lists only the five newest citations, and the timeline, which lists them all.

## R1 — Migration 44
The system SHALL ship `../postgres/44_citation_outcome_and_notices.sql`, which adds the nullable column
`citations.outcome` and the table `citation_notices`, and restricts the outcome to a closed citation.

| Case | Situation | Expected |
|---|---|---|
| a | write each outcome straight to the table | closed citation: `attended`, `no_show` and `rescheduled` accepted, `other` rejected; pending citation: `attended` rejected |
| b | apply the file again over a citation closed without outcome, one closed as `attended` and a stored notice | succeeds; the first still reads NULL and the other two are unchanged |

## R2 — Close with an outcome
WHEN a user closes a pending citation with `PUT /api/citations/:id/close`, the system SHALL require an
outcome, store it together with the closing, and answer 200 with the citation and its `outcome`.

| Case | Body | Expected |
|---|---|---|
| a | `{ "outcome": "attended" }` / `{ "outcome": "no_show" }` | 200, `status: "closed"` and that outcome; the row stores it with `closed_at` and `closed_by_user_id` |
| b | no body | 400 `El cuerpo de la solicitud debe ser un objeto JSON`; still pending |
| c | `{}`, or outcome `"rescheduled"`, `"other"` or `null` | 400 `outcome debe ser uno de: attended, no_show`; still pending |
| d | `{ "outcome": "no_show" }` on a citation closed as `attended` | 409 `La citación ya está cerrada`; still `attended` |

## R3 — Correct the outcome
WHEN a user calls `PUT /api/citations/:id/outcome` with an outcome on a closed citation, the system SHALL
replace its outcome, keep who closed it and when, and answer 200 with the citation.

| Case | Situation | Expected |
|---|---|---|
| a | closed as `attended` / closed without outcome, body `no_show`, by another user | 200 `outcome: "no_show"`; the row stores it, `closed_at` and `closed_by_user_id` unchanged |
| b | body with the outcome it already has | 200; `updated_at` unchanged and no audit event |
| c | pending citation | 409 `La citación todavía no está cerrada`; unchanged |
| d | `{}`, or outcome `"rescheduled"`, `"other"` or `null` | 400 `outcome debe ser uno de: attended, no_show`; unchanged |

## R4 — Record a notice
WHEN a user calls `POST /api/citations/:id/notices` on a pending citation, the system SHALL store one
notice with the current time and the caller, and answer 201 with
`{ id, notifiedAt, notifiedByUserId, notifiedByName }`.

| Case | Situation | Expected |
|---|---|---|
| a | first notice | 201; time within the request, id and full name of the caller; one row stored |
| b | the same user again, then a user with an empty full name | three rows, the first unchanged; the last `notifiedByName` is the username |
| c | closed citation | 409 `La citación ya está cerrada`; no row stored |

## R5 — Access
IF the caller may not change the citation THEN closing with an outcome, correcting it and recording a
notice SHALL be refused and change nothing.

| Case | Situation (each of the three routes) | Expected |
|---|---|---|
| a | role with `citaciones:read` but not `update` | 403 |
| b | caller limited to some courses | citation of another course: 404 `Matrícula no encontrada`; of their course: accepted |
| c | citation of another institution / deleted | 404 `Citación no encontrada` |
| d | withdrawn enrollment | 409 `La matrícula está retirada` |
| e | id `abc` | 400 `El id debe ser un entero positivo` |

## R6 — Outcome and notices in the lists and the agenda
WHEN `GET /api/citations` (by course or by enrollment) or `GET /api/citations/agenda` returns a citation,
the system SHALL include its `outcome` and its `notices`, newest first, each with the fields of R4.

| Case | Citation (in the three answers) | Expected |
|---|---|---|
| a | two notices by different users, then closed as `attended` | `outcome: "attended"`; both notices, newest first |
| b | pending, never notified | `outcome: null`, `notices: []` |
| c | notified by a user deleted (soft) afterwards | `notifiedByUserId` and `notifiedByName` kept |

## R7 — Audit events
WHEN a citation is closed, corrected or notified, the system SHALL write one audit event for the citation,
with the caller as actor, in the same transaction as the change.

| Case | Action | Expected |
|---|---|---|
| a | close with `attended` | `CitationClosed`, `before.outcome: null`, `after.outcome: "attended"` |
| b | correct `attended` to `no_show` | `CitationOutcomeChanged`, whole citation in `before` and `after`, with the old and the new outcome |
| c | record a notice | `CitationNoticeRecorded`, `before: null`, `after: { id, enrollmentId, date, noticeId, notifiedAt, notifiedByUserId }`, where `id` is the citation |
| d | the event insert fails, for b and for c | the outcome is unchanged / no notice is stored |

## R8 — No outcome before the day of the citation
IF the date of the citation is after today in `America/Guayaquil` THEN the system SHALL refuse to close it
or correct its outcome with 409 `No se puede registrar el resultado antes de la fecha de la citación`, and
change nothing. IF an edit (`PUT /api/citations/:id`) moves a closed citation that has an outcome to a date
after that same today THEN the system SHALL refuse the whole edit with 409
`No se puede mover a una fecha futura una citación que ya tiene resultado`.

| Case | Situation | Expected |
|---|---|---|
| a | pending, dated tomorrow, closed with `attended` | 409 with the first message; still pending, no event |
| b | pending, dated today, closed with `attended` | 200 |
| c | closed without outcome, dated tomorrow: corrected to `attended` / closed again | 409 with the first message / 409 `La citación ya está cerrada`; still without outcome, no event |
| d | the local day at `2026-07-11T04:59:59Z` and at `2026-07-11T05:00:00Z` | `2026-07-10` and `2026-07-11` |
| e | closed as `attended`, dated in the past, edited with tomorrow's date, other reasons and other observations | 409 with the second message; date, reasons, observations and outcome unchanged, no event |
| f | the same citation: moved to another past date / moved to today / its own date resent with another time, reasons and observations / those three without `date` | 200 each, with the change stored; still `attended` |
| g | closed without outcome, moved to tomorrow | 200, date stored; still without outcome |

## R9 — Outcome in the student history
WHEN `GET /api/student-history/:enrollmentId/summary` or `/timeline` returns a citation, the system SHALL
include its `outcome`, and not its notices.

| Case | Answer, with a citation closed as `attended`, one closed without outcome and one pending | Expected |
|---|---|---|
| a | summary, `citations.items` | `outcome` is `"attended"`, `null` and `null`; no `notices` |
| b | timeline | the same in the three `citation` events, their description unchanged; other events have no `outcome` |

## P1 — Editing and deleting stay as they are
An accepted edit of a closed citation (`PUT /api/citations/:id`; R8 e is the only new refusal) keeps its outcome
and its notices; deleting a citation that has notices still answers 204 (existing behavior, test only).
