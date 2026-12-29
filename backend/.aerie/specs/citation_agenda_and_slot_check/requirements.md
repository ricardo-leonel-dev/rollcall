# Requirements — Citation agenda and slot check

One weekly agenda across every course the caller can access, a check that keeps two citations out of the
same slot (of the caller, of the other inspectors of the course or of the guardian), and a slot length each institution can configure.

## Request (verbatim)
quiero agregar es que mi agenda de citaciones me deberia permitir ver todas las citaciones a traves de los diferentes cursos a los que tengo acceso para poder seleccionar algun espacio libre sin importar el curso (verificar esto) / un inspector cita al representante de un estudiante de octavo A el lunes 7 de la manana y otro inspector quuere citar a primero BG a las 7 de la manana de otro representante, deberia porque cada uno tiene su agenda con los cursos a los que tiene acceso. ahora bien, tambien hay que tener en cuenta que un representante puede abarcar dos estudiantes y la idea es que si dos o mas estudiantes del mismo curso o diferentes cursos tienen el mismo representante que no choque la citacion entre cursos asi sea que no tenga acceso a otro curso (solo para eatos casos) / si, crea la tarea y la card y lanza spec_author pero la parte de los 30 minutos crees que se pueda configurar?

## Settled with the user (not assumptions)

- The agenda covers all the courses the caller can access, so a free slot is chosen regardless of course.
- Each user has their own agenda. Two inspectors with no course in common can cite different guardians at the same hour.
- One guardian never gets two clashing pending citations, even when the other one is in a course the caller cannot access.
- A pending citation in **any** of the caller's courses blocks the slot. For whoever sees every course (rector, admin, superadmin) only the pending ones they created block their own agenda; the rest are shown.
- Citing in a course also checks the agendas of the other inspectors assigned to that course (chosen on 2026-12-23, S6).
- The agendas consider only the active academic year; the guardian check covers any year (chosen on 2026-12-23, S13).
- The same check applies to creating, moving and, later, rescheduling. The guardian's busy hours can be marked "Ocupado" without revealing a student or course outside the caller's access.
- The slot length is configurable, 30 minutes by default.

## Assumptions

### New, waiting for the user's review

- S23: **Who counts as another inspector of the course**: a user of the institution with an active, not deleted account, assigned to the course in the active year, whose role has the `citaciones` **create** permission. Why: create is what lets someone cite; today that leaves teachers out. Alternative: also count roles that can only read or edit citations.
- S24: **When several agendas are busy, one reason is given, in this order: guardian, caller, another inspector.** Why: no change of inspector frees the guardian, and the caller can look at their own agenda. Alternative: list every reason, which the current dialog cannot show.
- S25: **Citing or moving for an enrollment of a non-active year checks only the guardian.** Why: that citation is not in any agenda and blocks none, so none blocks it. Alternative: check it against the active year's agendas too, or refuse it.
- S26: **Without an active year, the agenda is empty and only the guardian is checked.** Why: there are no assignments nor active-year citations to compare. Alternative: refuse to cite until a year is active.
- S27: **The other inspectors' busy hours show only date and time, never which inspector.** They arrive in the agenda request once the student is chosen, in `inspectorBusy`; the refusal does not name the inspector either. Alternative: show the name, so the caller can arrange it with them.
- S28: **A guardian's hour can appear as busy without a matching entry in the agenda**, when that citation is from another year. Why: the guardian check covers any year and the agenda only the active one. Alternative: show that citation in the agenda as an exception.

### Reviewed by the user on 2026-12-23

All accepted as written, except S6 and S13, which now state the option the user chose. S7, S15, S16 and S21 only gained what those two changes and the new feature 109 require.

- S1: **The slot length belongs to the institution and is changed by whoever manages citation reasons** (`citation-reasons` update permission: today admin, rector and superadmin). Anyone who can read citations can read it. Why: the guardian check crosses users, so everyone must measure with the same slot, and those roles already configure citations. Alternatives: per user (two people would disagree on whether the guardian is free); let the inspectors change it too; a new permission of its own. (the request says "crees que se pueda configurar?", without saying by whom)
- S2: **Allowed lengths: 10, 15, 20, 30, 45 or 60 minutes.** Why: they fit a simple selector and a readable grid. Alternative: any number of minutes.
- S3: **Two citations clash when they start on the same date less than one slot apart.** With 30 minutes, 07:00 blocks 07:29 and leaves 07:30 free. Start times need not sit on the grid (07:10 is accepted). Alternatives: only exact equality, or forcing times onto the grid, which would refuse times accepted today.
- S4: **Existing citations are never changed or cancelled**, neither at release nor when the length changes; the new length applies to the next citation created or moved. Two that already clash stay as they are and both keep blocking. Alternative: report or cancel them.
- S5: **An edit is checked only when it really changes the date or the time.** Editing reasons or observations always works, even on a citation that already clashes; resending the same date and time is not a change. Today every edit is checked. Alternative: keep checking every edit, which would freeze citations that already overlap.
- S6: **In a shared course, the agendas of everyone who has that course are checked**, not only the caller's (option chosen by the user). A citation in B is refused when another inspector assigned to B is busy at that time in any of their courses. Whoever sees every course is not counted as another inspector, because they would block the whole institution; when they are the one citing, S16 applies and the inspectors of the course are checked too. Agendas are not chained: only those assigned to the course being cited count. Consequence: if one inspector has A and B, a citation in A also takes that hour in B for everyone. Discarded: looking only at the agenda of whoever cites.
- S7: **A refused citation says which agenda is busy**: `conflict.type` is `guardian`, `agenda` (the caller's) or `inspector` (another inspector of the course, added with S6), each with its own message. When the guardian is busy too, `guardian` is answered, because changing who cites would not solve it. Alternative: different HTTP codes, which the current dialog does not handle.
- S8: **Detail in the refusal depends on access to the other citation's course.** With access: student, guardian, phone and course. Without: only type, id, date and time, as today. A course-scoped user now also gets the detail for their own courses, which today is hidden from them. Alternative: keep hiding it.
- S9: **Two simultaneous requests are put in line per institution and date**, so only one of them gets the slot. Alternative: a database exclusion constraint, which cannot express "the courses of the caller" nor a configurable length (design.md).
- S10: **Closed citations are shown in the agenda and never block.** Changing the date or time of a closed one is not checked. Alternative: closed ones keep their slot.
- S11: **Citations of a withdrawn student never block.** They cannot be moved or closed, so they would hold the slot forever. They appear in the agenda only within the existing visibility window. Today they do block the guardian. If the withdrawal is reverted they block again. Alternative: block while visible.
- S12: **The agenda accepts at most 31 days per request.** That covers a week, the next week's count ("La semana siguiente tiene 1 citación", by asking for both weeks) and a month. Alternative: exactly one week plus a separate count.
- S13: **Only the active academic year counts** (option chosen by the user). The agenda lists, and the agenda checks (the caller's and the other inspectors') consider, only citations whose enrollment belongs to the institution's active year. The guardian check still covers any year. Discarded: going by date alone, whatever the year.
- S14: **The agenda requires the existing `citaciones` read permission**; creating and moving keep theirs. Alternative: a new permission.
- S15: **The guardian's busy hours are asked for by enrollment**, in the same agenda request, and only for an enrollment the caller can access. Each returns date, time and the citation id only when the caller can see that citation. Alternative: ask by guardian id, which would let anyone probe any guardian.
- S16: **For whoever sees every course, a citation with no recorded creator blocks no agenda**, nor does one created by a deactivated or removed user, because it is not theirs. It still blocks its guardian, and the inspectors assigned to its course (S6). Alternative: treat them as everyone's.
- S17: **Losing access to a course takes its citations out of the agenda**, including those the user created there: not shown and not blocking. Alternative: keep them by creator, which would reveal students of a course no longer accessible.
- S18: **A user with no assigned courses counts as one who sees every course**, whatever the role. That is how access works today (it also applies when the institution has no active year). Alternative: decide by role.
- S19: **A superadmin's citations in another institution do not block here.** Alternative: check across institutions.
- S20: **Changing the slot length leaves no audit event.** Institution events belong to feature 104, still pending. Alternative: add the event here.
- S21: **The guardian is the one recorded on the citation when it was made**, as today. When the enrollment's guardian changes later, old citations keep the previous one. A guardian registered twice counts as two people (known limitation, out of scope: feature 109 `guardian_duplicate_detection_and_merge`).
- S22: **Deploy order: migration 43, backend, frontend.** The current backend works with the migration applied; the new backend without it fails on the agenda and when creating or moving. The current frontend works with the new backend and shows the new message in its existing banner. Feature 80 must take migration 44.

Out of scope: rescheduling, outcome on closing, the WhatsApp notice log and statistics (feature 80); any frontend change; detecting and merging duplicate guardians (feature 109 `guardian_duplicate_detection_and_merge`).

## R1 — Slot length stored per institution
The system SHALL ship `../postgres/43_citation_agenda_slot.sql`, which stores a slot length for each institution.

| Case | Situation | Expected |
|---|---|---|
| a | institution existing before the migration | 30 |
| b | institution created afterwards without naming a length | 30 |
| c | writing 25, 0 or NULL directly in the database | rejected by the database |
| d | applying the file a second time after an institution was set to 45 | no error; that institution keeps 45 |

## R2 — Read the slot length
WHEN a caller with `citaciones` read sends `GET /api/citations/settings`, the system SHALL answer 200 with `{ "slotMinutes": <n> }` of the selected institution.

| Case | Situation | Expected |
|---|---|---|
| a | never changed | 30 |
| b | institution A set to 45, B untouched | A answers 45 and B answers 30 |
| c | role without `citaciones` read | 403 |
| d | superadmin with an institution that does not exist | 404 `Institución no encontrada` |

## R3 — Change the slot length
WHEN a caller with `citation-reasons` update sends `PUT /api/citations/settings` with `{ "slotMinutes": <n> }`, the system SHALL store it for the selected institution and answer 200 with `{ "slotMinutes": <n> }`.

| Case | Situation | Expected |
|---|---|---|
| a | each of 10, 15, 20, 30, 45, 60 | 200; the next read returns it |
| b | 25, 0, -30, 30.5, `"30"`, null or missing | 400 `slotMinutes debe ser uno de: 10, 15, 20, 30, 45, 60`; the stored value does not change |
| c | `inspector general` (`citaciones` update, no `citation-reasons` permission) | 403, unchanged |
| d | the institution has citations, two of them closer than the new length | 200; no citation row changes |
| e | superadmin with an institution that does not exist | 404 `Institución no encontrada` |

## R4 — When two citations clash
The system SHALL treat two citations as clashing when they have the same date and their start times differ by less than the institution's slot length.

| Case | Slot | Existing | Requested | Expected |
|---|---|---|---|---|
| a | 30 | 07:00 | 07:00 | clash |
| b | 30 | 07:00 | 07:29 | clash |
| c | 30 | 07:30 | 07:01 | clash |
| d | 30 | 07:00 | 07:30 | free |
| e | 30 | 07:00 | 07:00 on another date | free |
| f | 15 | 07:00 | 07:15 | free |
| g | 60 | 07:00 | 07:59 | clash |

## R5 — The caller's own agenda
IF a citation is created or moved to a time that clashes with a pending citation of the caller's agenda THEN the system SHALL answer 409 and write nothing.

The caller's agenda holds pending citations of the active academic year: those of their courses or, for whoever
sees every course, those they created. Every row uses different guardians, the same date and time, enrollments of
the active year unless stated, and no other user assigned to the course being cited (R13 covers that).

| Case | Caller | Existing pending citation | Expected |
|---|---|---|---|
| a | scoped to courses A and B, citing in B | in A, created by the caller | 409 |
| b | scoped to courses A and B, citing in B | in A, created by someone else | 409 |
| c | scoped to B, citing in B | in A, created by someone else | 201 |
| d | sees every course | created by the caller, any course | 409 |
| e | sees every course | created by someone else | 201 |
| f | sees every course | no recorded creator | 201 |
| g | scoped to B | in A, created by the caller before losing A | 201 |
| h | scoped to A and B | in A, no recorded creator or no recorded guardian | 409 |
| i | superadmin | created by the caller in another institution | 201 |
| j | scoped to A and B | in A, closed or deleted | 201 |
| k | scoped to A and B | in A, of a withdrawn student | 201 |
| l | scoped to A and B | in A, enrollment of a non-active year | 201 |
| m | scoped to A and B, citing for an enrollment of a non-active year | in A | 201 |
| n | institution without an active year | created by the caller | 201 |

## R6 — The guardian's agenda
IF a citation is created or moved to a time that clashes with another pending citation of the same guardian in the institution THEN the system SHALL answer 409 and write nothing.

| Case | Existing pending citation of the guardian | Expected |
|---|---|---|
| a | another student of the same course | 409 |
| b | another student, in a course the caller cannot access | 409 |
| c | caller sees every course; citation created by someone else | 409 |
| d | closed or deleted | 201 |
| e | of a withdrawn student | 201 |
| f | case e, after the withdrawal is reverted | 409 |
| g | enrollment of a non-active year | 409 |
| h | any, while citing for an enrollment of a non-active year | 409 |
| i | any, in an institution without an active year | 409 |

## R7 — Which edits are checked
WHEN `PUT /api/citations/:id` changes the stored date or time of a pending citation, the system SHALL apply R5, R6 and R13 against the resulting date and time, leaving the citation itself out; any other edit SHALL NOT be checked.

| Case | Edit | Expected |
|---|---|---|
| a | moved to a slot busy in the caller's agenda | 409; row, reasons and events unchanged |
| b | moved to a slot busy for the guardian | 409; row, reasons and events unchanged |
| c | moved 10 minutes, with nothing else nearby | 200 (it does not clash with itself) |
| d | already clashes; only observations or reasons sent | 200, saved |
| e | already clashes; same date and time resent (`07:00` over a stored `07:00:00`) with new observations | 200, saved |
| f | already clashes; moved to a free slot | 200 |
| g | closed citation moved to a busy slot | 200 |
| h | only `time` sent | checked with the stored date |
| i | moved to a slot busy only for another inspector of the course | 409; row, reasons and events unchanged |
| j | citation of a non-active year moved to a slot busy in the agendas, guardian free | 200 |

## R8 — What the refusal says
WHEN R5, R6 or R13 refuses a request, the system SHALL answer 409 with `{ error, conflict }`, where `conflict` describes the earliest clashing citation of the type reported.

| Case | Situation | Expected |
|---|---|---|
| a | guardian busy | `conflict.type` `guardian`; `Ya existe una citación pendiente para este representante en un horario cercano` |
| b | caller's agenda busy | `conflict.type` `agenda`; `Tu agenda ya tiene una citación pendiente en un horario cercano` |
| c | guardian and any agenda busy | as a |
| d | the caller can access the clashing citation's course | `type`, `id`, `date`, `time`, `studentName`, `guardianName`, `guardianPhone`, `courseName` |
| e | the caller cannot access it | exactly `type`, `id`, `date`, `time` |
| f | only another inspector of the course busy | `conflict.type` `inspector`; `Otro inspector de este curso ya tiene una citación pendiente en un horario cercano` |
| g | caller's agenda and another inspector's busy | as b |
| h | case f, caller sees every course | the fields of d |
| i | case f, scoped caller | the fields of e |

## R9 — Simultaneous requests
WHILE a request that takes a slot has not finished, the system SHALL make any other create or move on the same institution and date wait for it before checking.

| Case | Two simultaneous requests | Expected |
|---|---|---|
| a | same caller, two students with different guardians, same time | one 201 and one 409 `agenda` |
| b | two callers with no course in common, same guardian, same time | one 201 and one 409 `guardian` |
| c | one creates and the other moves a citation to the same slot of the same guardian | one succeeds and the other gets 409 |
| d | two callers with no course in common, different guardians, same time, and nobody assigned to both courses | both 201 |
| e | as d, but a third inspector is assigned to both courses | one 201 and one 409 `inspector` |

## R10 — Agenda of a date range
WHEN a caller with `citaciones` read sends `GET /api/citations/agenda?date_from=&date_to=`, the system SHALL answer 200 with `{ slotMinutes, citations, guardianBusy, inspectorBusy }`, where `citations` holds the active academic year's citations of all the courses the caller can access, both ends included, ordered by date, time and id.

| Case | Situation | Expected |
|---|---|---|
| a | caller scoped to A and B; citations in A, B and C | those of A and B, whoever created them |
| b | caller sees every course | those of the whole institution, none of another one |
| c | fields of each entry | `id`, `date`, `time`, `status`, `enrollmentId`, `studentName`, `courseId`, `courseName`, `academicYearId`, `academicYearName`, `guardianId`, `guardianName`, `guardianPhone`, `whatsappLink`, `severity`, `reasons`, `observations`, `attachments`, `createdByUserId`, `createdAt`, `closedAt`, `closedByUserId`, `blocks` |
| d | `reasons` | `{ id, name, severity }`, most severe first and then by name, including reasons deleted later |
| e | `severity` | the highest among its reasons; null without reasons |
| f | `attachments` | the fields of the existing listing, with `url` |
| g | pending and closed | both, with their `status`; deleted ones never |
| h | withdrawn student | listed only within the existing visibility window, with `blocks: false` |
| i | `blocks` | true exactly when that citation would refuse the caller under R5 when citing for an enrollment of the active year: a pending one of a scoped caller, or one created by a caller who sees every course; false otherwise |
| j | enrollment of a non-active year in an accessible course | not listed |
| k | caller created it in a course no longer accessible | not listed |
| l | guardian of the enrollment changed after citing | the guardian recorded on the citation |
| m | nothing in the range | 200 with `citations: []` |
| n | institution without an active year | 200 with `citations: []` |

## R11 — Busy hours of the chosen student's guardian
WHERE `enrollment_id` is sent to the agenda, the system SHALL return in `guardianBusy` the pending citations that would refuse that enrollment's guardian under R6 within the range, each exactly `{ date, time, citationId }`, ordered by date and time.

| Case | Situation | Expected |
|---|---|---|
| a | the guardian has one citation in an accessible course and one in another course | both; `citationId` set on the first and null on the second |
| b | case a, whole response | the other course's student, course, reasons and observations appear nowhere |
| c | closed, deleted or withdrawn student's citation | not included |
| d | enrollment without a guardian, or guardian with nothing pending | `[]` |
| e | `enrollment_id` not sent | `guardianBusy` is null |
| f | enrollment outside the caller's courses, of another institution, or nonexistent | 404 `Matrícula no encontrada` |
| g | the guardian's citation is of a non-active year, in an accessible course | included, with its `citationId`, although `citations` does not list it |

## R12 — Valid agenda request
IF the agenda request is not valid or not permitted THEN the system SHALL refuse it with the matching error.

| Case | Request | Expected |
|---|---|---|
| a | `date_from` or `date_to` missing or empty | 400 `date_from es obligatorio` / `date_to es obligatorio` |
| b | `2026-02-30` or `02/03/2026` | 400 `date_from debe tener formato YYYY-MM-DD` (or `date_to`) |
| c | `date_from` after `date_to` | 400 `date_from debe ser anterior o igual a date_to` |
| d | 32 days, both ends included | 400 `El rango de consulta no puede superar 31 días` |
| e | 31 days, or a single day | 200 |
| f | `enrollment_id` 0 or `abc` | 400 `enrollment_id debe ser un entero positivo` |
| g | role without `citaciones` read | 403 |
| h | superadmin without a selected institution | 400 `Selecciona una institución` |

## R13 — The agendas of the other inspectors of the course
IF a citation is created or moved, for an enrollment of the active year, to a time that clashes with a pending citation of the agenda of another inspector of that course THEN the system SHALL answer 409 and write nothing.

Another inspector of the course is a user of the institution other than the caller, active and not deleted, assigned
to the course in the active year and whose role has `citaciones` create. Their agenda holds the pending citations of
the active year in any of their assigned courses, whoever created them.

The caller cites in B. X is another inspector assigned to A and B, and the caller has no citation of their own
at that time. Every row uses different guardians and the same date and time.

| Case | Situation | Existing pending citation | Expected |
|---|---|---|---|
| a | caller scoped to B | in A | 409 |
| b | caller sees every course | in A, created by someone else | 409 |
| c | caller sees every course | in B, created by someone else | 409 |
| d | X is assigned only to A (no course in common) | in A | 201 |
| e | X has A and B, and Y has A and C | in C | 201 (agendas are not chained) |
| f | X's role has no `citaciones` create | in A | 201 |
| g | X is deactivated or deleted | in A | 201 |
| h | X's assignments are of a non-active year | in A | 201 |
| i | X has no assignments (sees every course) | in A, created by X | 201 |
| j | X has A and B | in C, created by X | 201 |
| k | X has A and B | in A, closed, deleted or of a withdrawn student | 201 |
| l | X has A and B | in A, enrollment of a non-active year | 201 |
| m | the enrollment being cited is of a non-active year | in A | 201 |

## R14 — Busy hours of the other inspectors of the chosen student's course
WHERE `enrollment_id` is sent to the agenda, the system SHALL return in `inspectorBusy` the pending citations that would refuse that enrollment under R13 within the range, each exactly `{ date, time, citationId }`, ordered by date and time.

| Case | Situation | Expected |
|---|---|---|
| a | another inspector has one citation in a course of the caller and one in another course | both; `citationId` set on the first and null on the second |
| b | case a, whole response | the other course's student, guardian, course, reasons and observations, and the inspector's name, appear nowhere |
| c | two other inspectors share the same citation | it appears once |
| d | no other inspector in the course, or none busy | `[]` |
| e | enrollment of a non-active year, or institution without an active year | `[]` |
| f | `enrollment_id` not sent | `inspectorBusy` is null |

## P1 — Existing listings stay the same
`GET /api/citations` by course and year, and by enrollment, keeps its filters, fields and order.

## P2 — Closing, deleting and audit events stay the same
A citation that clashes with another can still be closed and deleted. Creating, editing, closing and deleting record the same events with the same content.

## P3 — Institution responses stay the same
`GET`, `POST` and `PUT /api/institutions` neither return nor accept the slot length.
