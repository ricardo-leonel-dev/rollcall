# Requirements — Reschedule a citation in one step

Part 2 of 4 of feature 80. It moves a pending citation to a new date and time: the original is closed as
`rescheduled` and a linked, pending replacement is created. Statistics (112) and rankings (113) are out of scope.

## Request (verbatim)
"el reprogramar no debe ser una etiqueta sino la idea de que yo cito a un representante, luego este me dice que el dia que lo cite no puede sino, digamos, dos dias despues. El sistema me deberia permitir mover o "reprogramar" la cita verificando que el dia que se pide no este ocupado." (2026-12-23) / "Decisiones: 1) aprobado, 2) de acuerdo, 3) de acuerdo. Los supuestos que me mostraste los apruebo" (2026-12-24, división de la feature 80)

Recorded description: "Se elige nueva fecha y hora; si el espacio está libre, la citación original se cierra como reprogramada y se crea la nueva, vinculada, con representante, motivos, observaciones y adjuntos. Si está ocupado, no cambia nada. Parte 2 de 4 de la feature 80. Migración 45."

Recorded acceptance:
- Reprogramar cierra la original y crea la nueva vinculada en un solo paso
- Si la hora está ocupada responde 409 y no cambia nada
- Los adjuntos quedan en ambas citaciones y los avisos no se copian
- Migración 45 en postgres/

## Assumptions

Already decided by the user (2026-12-24):

- S1: **Rescheduling closes the original and creates a linked new citation**; a busy slot answers 409 and changes nothing.
- S2: **A citation cannot be closed as "se reprogramó" without a new date.** Feature 110 already refuses it by hand.
- S3: **The replacement copies guardian, reasons, observations and attachments, not the notices.** The attachments stay on both.
- S4: **Deleting the replacement does not reopen the original, but then its outcome can be corrected.** Before that, correcting it answers 409.
- S5: **Editing the date of a pending citation is not a reschedule**: no link and no `rescheduled`.

Reviewed and approved by the user (2026-12-26), each with its alternative:

- S6: **Both citations share one stored file per attachment**, erased when the last citation that uses it drops it. A deleted citation does not count as using it. Alternative: duplicate the files on disk, which the transaction cannot undo.
- S7: **A replacement can be rescheduled again, with no limit**; each citation links only to the previous and the next one. Deleting one in the middle leaves its two neighbours without that link. Alternative: a maximum number of times.
- S8: **Past dates are accepted**, also earlier than the original, as when creating a citation today. Alternative: only today onwards.
- S9: **The creator of the replacement is whoever reschedules**, as when creating a citation. For someone who sees every
  course (rector, admin), it takes a slot in their own agenda, and it is refused if they are busy at that time. It also
  takes one in the agenda of the inspectors of the course, which holds every citation of their courses, whoever created
  it. Alternative: keep the original creator.
- S10: **The guardian is the one of the original citation**, even if the student has another guardian since. Alternative: the student's current guardian.
- S11: **Rescheduling needs only the `citaciones` `update` permission**, like closing, even though it creates a citation. Alternative: also require `create`.
- S12: **A citation can be rescheduled before its day**: the rule of feature 110 (no outcome before the day) applies only to outcomes set by hand. So, if the replacement is deleted, the original's outcome can be corrected only from its own day on. Alternative: also lift that rule for a rescheduled original.
- S13: **After deleting the replacement, the original cannot be rescheduled again**, because it stays closed (S4): the guardian is cited again with a new, unlinked citation. Alternative: allow rescheduling it again.
- S14: **The same date and time as the original answers 409**, so nothing is recorded as moved when it was not. Alternative: accept it.
- S15: **From then on the two citations are independent**: editing one, or adding an attachment to it, does not change the other. Alternative: keep them in step.
- S16: **The link is not shown when the other citation is deleted, or hidden because the student was withdrawn.** Alternative: show its date anyway.
- S17: **Audit uses the existing events**: `CitationClosed` for the original and `CitationCreated` for the replacement, which also carries `rescheduledFromId`. No reason is asked. Alternative: a new event `CitationRescheduled`.
- S18: **The student history and the usage count of reasons do not change**: they show and count both citations, and the history shows the original as `rescheduled`, without the link. Alternative: count the meeting once, in a separate feature.

## R1 — Migration 45
The system SHALL ship `../postgres/45_citation_reschedule.sql`, which adds the nullable column
`citations.rescheduled_from_id` and allows at most one replacement per original.

| Case | Situation | Expected |
|---|---|---|
| a | apply the file again over an unlinked citation and a linked pair, then insert a second citation with the same original | the stored rows are unchanged; the insert is rejected as a duplicate |

## R2 — Reschedule in one step
WHEN a user calls `POST /api/citations/:id/reschedule` with `{ date, time }` on a pending citation and the slot
is free, the system SHALL close the original as `rescheduled`, create its linked pending replacement, and
answer 201 with the replacement, including `status` and `rescheduledFromId`.

| Case | Situation | Expected |
|---|---|---|
| a | original dated in the past, by another creator, with observations, two attachments, a notice, two reasons (one since removed from the catalog) and an enrollment that now has another guardian; moved to another past date | original: `closed`, `rescheduled`, with `closed_at` and the caller in `closed_by_user_id`; its date, notice and attachments unchanged. Replacement: pending, new date and time, no outcome, created by the caller, linked; same guardian, observations, reasons and attachments (file, name, type, upload date); no notices |
| b | original dated two days ahead, moved 10 minutes later on the same day, with nothing else nearby | 201: neither its future date nor its own slot refuses it |

## R3 — When it cannot be rescheduled
IF the request is not valid, or the state of the citation does not allow it, THEN the system SHALL refuse with
the status and message below, and change nothing.

| Case | Situation | Expected |
|---|---|---|
| a | no body / `{}` / date `2026-02-30` and time `25:00` / id `abc` with a valid body | 400: `El cuerpo de la solicitud debe ser un objeto JSON` / `El campo date es obligatorio` and `El campo time es obligatorio` / `El campo date debe tener formato YYYY-MM-DD` and `El campo time debe tener formato HH:MM` / `El id debe ser un entero positivo` |
| b | the date and time it already has, sent as `HH:MM` | 409 `La nueva fecha y hora son las mismas que ya tiene la citación` |
| c | closed as `attended` | 409 `La citación ya está cerrada` |
| d | without a guardian | 400 `Esta citación no tiene representante asignado y no puede reprogramarse` |

## R4 — Busy slot
IF the new date and time are busy for the guardian, for the caller's agenda or for another inspector of the
course, THEN the system SHALL answer 409 with the message and the `conflict` object that creating a citation
gives, and change nothing.

| Case | Situation | Expected |
|---|---|---|
| a | busy only for each of the three | `conflict.type` is `guardian`, `agenda` and `inspector`, each with the id of the citation in the way; the original stays pending, no citation and no event are added |

## R5 — Access
IF the caller may not change the citation THEN the system SHALL refuse to reschedule it, and change nothing.

| Case | Situation | Expected |
|---|---|---|
| a | role with `citaciones` `read` and `create` but not `update` | 403 |
| b | citation of a course outside the caller's / of another institution / deleted | 404 `Matrícula no encontrada` / `Citación no encontrada` / `Citación no encontrada` |
| c | withdrawn enrollment | 409 `La matrícula está retirada` |

## R6 — The link in the lists and the agenda
WHEN `GET /api/citations` (by course or by enrollment) or `GET /api/citations/agenda` returns a citation, the
system SHALL include `rescheduledFrom` and `rescheduledTo`, each `{ id, date, time }` or `null`.

| Case | Situation | Expected |
|---|---|---|
| a | A rescheduled to B, B rescheduled to C, and D, pending, whose date was edited with `PUT /api/citations/:id` (in the three answers) | A: `null` and B; B: A and C; C: B and `null`; D: both `null`, still pending |
| b | the other citation of the pair was deleted (the original / the replacement) or is dated after the withdrawal that hides it (by enrollment and agenda) | the one still shown has `null` in that field |

## R7 — Outcome of a rescheduled original
WHILE its replacement is not deleted, the system SHALL refuse to correct the outcome of a rescheduled original
(`PUT /api/citations/:id/outcome`). Deleting the replacement SHALL leave the original closed as `rescheduled`,
and from then on its outcome is corrected under the rules of feature 110.

| Case | Situation | Expected |
|---|---|---|
| a | the replacement exists | 409 `La citación se reprogramó: elimine la nueva citación para corregir su resultado`; still `rescheduled`, no event |
| b | the replacement was deleted: original dated in the past / two days ahead | still closed as `rescheduled` after the deletion; then 200 with the new outcome / 409 `No se puede registrar el resultado antes de la fecha de la citación` |

## R8 — Files shared by both citations
WHEN an attachment is deleted from a citation, the system SHALL erase its stored file only if no other citation
that is not deleted uses it.

| Case | Situation | Expected |
|---|---|---|
| a | deleted from the replacement, then from the original | after the first, the original still lists it and the file is on disk; after the second, the file is gone |
| b | the original was deleted, then the attachment is deleted from the replacement | the file is gone |

## R9 — All or nothing, with its audit trail
WHEN a citation is rescheduled, the system SHALL write both citations and their two audit events, with the caller
as actor, in one transaction, and SHALL reschedule each citation at most once.

| Case | Situation | Expected |
|---|---|---|
| a | an accepted reschedule | exactly two events: `CitationClosed` of the original (`after.outcome: "rescheduled"`) and `CitationCreated` of the replacement (`before: null`, `after` with the replacement and `rescheduledFromId`) |
| b | the insert of the `CitationCreated` event fails | the original stays pending without outcome; no replacement, no event |
| c | two simultaneous reschedules of one citation to two free dates | one 201 and one 409 `La citación ya está cerrada`; one replacement |
