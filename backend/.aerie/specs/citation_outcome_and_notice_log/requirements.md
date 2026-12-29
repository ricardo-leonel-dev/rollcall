# Requirements — Citation outcome, notice log and quarter statistics

Backend part of the "Estadísticas de citaciones" tab (frontend `citations_stats_tab`). It stores how a
citation ended, records each WhatsApp notice sent for it, and answers the course x reason statistics
of a quarter.

## Request (verbatim)
Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Recorded description (the request above does not describe this feature by itself): "Para Estadísticas de citaciones (frontend citations_stats_tab): resultado al cerrar una citación (asistió / no asistió / se reprogramó), registro del aviso por WhatsApp y endpoint de estadísticas por trimestre (curso × motivo). Valida con zod."

Recorded acceptance:
- Cerrar citación guarda el resultado
- El aviso por WhatsApp queda registrado
- Endpoint de estadísticas por trimestre
- Migración SQL numerada en postgres/

## Assumptions

None of these was answered by the user. S1–S9 are the ones most worth reviewing.

- S1: **The outcome is optional in the API when closing.** `PUT /api/citations/:id/close` accepts `{ "outcome": ... }`; without it the citation closes with no outcome, as today. Why: the current frontend closes with `{}`, so a mandatory outcome would break closing until frontend 87 is deployed. The new screen is expected to always ask for it. Alternative: mandatory (400 without it), which forces backend and frontend to be deployed together.
- S2: **Citations already closed keep no outcome** (`outcome: null`); the migration does not guess one. The statistics count them apart as `withoutOutcome`. Alternative: backfill them as "asistió", which would invent data.
- S3: **The outcome of a closed citation can be corrected, not cleared**, with `PUT /api/citations/:id/outcome` (R3). It also fills in citations closed without one. Why: closing cannot be undone today, so a wrong click would stay in the statistics for good. The description does not ask for this; dropping R3 leaves the rest intact. Reopening a citation does not exist today and is not added. Alternative: the outcome is final.
- S4: **"Se reprogramó" is only a label.** It closes the citation; the new appointment is created as a normal new citation, with no link between the two. Why: the description only names it as an outcome, and a closed citation no longer counts for the guardian schedule conflict, so the new one can be created right away. Alternatives: ask for the new date and create the next citation in the same step, or store a link to it.
- S5: **The notice is a log: one row per notice** (who and when), never edited or deleted. Why: the feature is named "registro" and a guardian may be notified several times. It records that the user pressed "notificar", **not** that WhatsApp delivered the message. Alternative: a single on/off mark like "Avisado" on absences (feature 78), which keeps only the latest and can be unmarked.
- S6: **Only a pending citation takes notices** (409 when closed). Why: today the screen sends the citation message only for pending ones; for a closed one it just opens the chat. Alternative: accept them always.
- S7: **The citation's own date places it in a quarter** (`citations.date` between the quarter's start and end, both included, enrollment of the quarter's academic year), not the creation or closing date. It is how the current screen filters by quarter. Moving a citation to another date can move it to another quarter.
- S8: **A citation with several reasons counts once in each of its reasons, and once in every total.** So the cells of a course can add up to more than the course's total. Alternative: count only one "main" reason, which does not exist in the data.
- S9: **Pending and closed citations both count**; the totals split them into pending, attended, no-show, rescheduled and without outcome. Deleted citations never count. Alternative: count only closed ones.
- S10: Withdrawn students follow the rule already used by lists, reports and `/citation-reasons/usage` (`visibleRecordSql`): their citations count only inside the window chosen at withdrawal. Citations whose enrollment, student or course is deleted do not count, as in the course list. (`/citation-reasons/usage` does count those old rows, so the two can differ on legacy data.)
- S11: The statistics need `citaciones:read`; closing, correcting and recording a notice need `citaciones:update`. No new permission is created. A course-scoped user sees and counts only their courses (`req.courseIds`, which are the courses of the active year, as in every other list).
- S12: **A second read endpoint lists the citations of one cell** (R11). The backend description does not name it, but frontend 87 has a "panel con las citaciones de la casilla", and the existing course list leaves withdrawn students out, so a panel built from it could show fewer citations than the cell says. Dropping R11 leaves the rest intact.
- S13: The statistics return only courses and reasons with at least one citation in the quarter, and only non-zero cells. The frontend already has the full lists if it wants to draw empty rows. The response shape comes from the written description; the canvas mockup was not opened.
- S14: The quarter is chosen by `quarter_id`, required, from any academic year of the institution (not only the active one).
- S15: Values stored and sent by the API: `attended` (asistió), `no_show` (no asistió), `rescheduled` (se reprogramó). The API does not check the outcome against the date (a future citation can be closed as attended, just as it can be closed today).
- S16: Audit: `CitationClosed` now carries the outcome; a correction writes `CitationOutcomeChanged` and a notice writes `CitationNoticeRecorded`, both new and both visible in the student's audit tab. The other citation events gain an `outcome` key. Until the frontend adds labels for the two new types, it shows them as "Evento de auditoría".
- S17: The student history (summary and timeline) does not show the outcome or the notices; it is not asked for.
- S18: **Deploy order: migration 43, then backend, then frontend 87.** The migration only adds, so the current backend keeps working with it; the new backend without it fails on every citation request. The current frontend works with the new backend.

## R1 — Migration 43
The system SHALL ship `../postgres/43_citation_outcome_and_notice_log.sql`, which adds the outcome to
`citations` and creates the table `citation_notices`.

| Case | Check | Expected |
|---|---|---|
| a | column `citations.outcome` | nullable varchar; a citation closed without it reads NULL |
| b | write `outcome = 'other'` on a closed citation | rejected by a CHECK |
| c | write `outcome = 'attended'` on a pending citation | rejected by a CHECK |
| d | table `citation_notices` | `id`, `citation_id` (NOT NULL), `notified_at` (NOT NULL), `notified_by_user_id` (nullable) |
| e | hard delete of a citation with notices / of the user who notified | the notices go with the citation / the notice stays with `notified_by_user_id` NULL |
| f | apply the file a second time | succeeds; stored outcomes and notices unchanged |

## R2 — Close with an outcome
WHEN a user closes a pending citation with `PUT /api/citations/:id/close`, the system SHALL store the
outcome sent together with the closing, and answer 200 with the citation including `outcome`; IF the
body is invalid THEN it SHALL answer 400 and leave the citation pending.

| Case | Body | Expected |
|---|---|---|
| a | `{ "outcome": "attended" }` | 200, `status: "closed"`, `outcome: "attended"`; row stores the same, `closedAt` and `closedByUserId` set |
| b | `{ "outcome": "no_show" }` | as a, with `no_show` |
| c | `{ "outcome": "rescheduled" }` | as a, with `rescheduled`; no other citation is created and its date does not change |
| d | `{}` | 200, closed, `outcome: null` |
| e | no body | 200, closed, `outcome: null` |
| f | `{ "outcome": "other" }`, `{ "outcome": null }` or `{ "outcome": "" }` | 400 `outcome debe ser uno de: attended, no_show, rescheduled` |
| g | `[]` | 400 `El cuerpo de la solicitud debe ser un objeto JSON` |
| h | valid outcome, citation already closed | 409 `La citación ya está cerrada`, stored outcome unchanged |

## R3 — Correct the outcome
WHEN a user calls `PUT /api/citations/:id/outcome` with a valid outcome on a closed citation, the
system SHALL replace its outcome, keep `closedAt` and `closedByUserId`, and answer 200 with the citation.

| Case | Situation | Expected |
|---|---|---|
| a | closed as `attended`, body `no_show` | 200 `outcome: "no_show"`; row stores the same |
| b | closed with no outcome, body `attended` | 200 `outcome: "attended"` |
| c | same outcome it already has | 200, nothing written |
| d | pending citation | 409 `La citación todavía no está cerrada`, unchanged |
| e | body `{}`, `{ "outcome": null }` or `{ "outcome": "other" }` | 400 `outcome debe ser uno de: attended, no_show, rescheduled`, unchanged |

## R4 — Record a notice
WHEN a user calls `POST /api/citations/:id/notices` on a pending citation, the system SHALL add one
notice with the current time and the caller, and answer 201 with
`{ id, notifiedAt, notifiedByUserId, notifiedByName }`.

| Case | Situation | Expected |
|---|---|---|
| a | first notice | 201; `notifiedAt` within the request, `notifiedByUserId` = caller, `notifiedByName` = caller's `full_name` |
| b | second notice, by another user | 201; both notices stored, the first unchanged |
| c | caller with empty `full_name` | `notifiedByName` = `username` |
| d | closed citation | 409 `La citación ya está cerrada`, no notice stored |

## R5 — Access to the outcome and notice actions
IF the caller may not change the citation THEN closing, correcting the outcome and recording a notice
SHALL be refused and change nothing.

| Case | Situation (each of the three routes) | Expected |
|---|---|---|
| a | role without `citaciones:update` | 403 |
| b | course-scoped caller, citation of another course | 404 `Matrícula no encontrada` |
| c | citation of another institution, or deleted | 404 `Citación no encontrada` |
| d | withdrawn enrollment | 409 `La matrícula está retirada` |
| e | id `abc` | 400 `El id debe ser un entero positivo` |
| f | course-scoped caller, citation of their course | accepted |

## R6 — Lists show the outcome and the notices
WHEN `GET /api/citations` returns a citation, by course or by enrollment, the system SHALL include
`outcome` and `notices` (newest first), each notice shaped as in R4.

| Case | Citation | Expected (both list forms) |
|---|---|---|
| a | closed as `attended`, with two notices | `outcome: "attended"`, two notices, newest first |
| b | pending, never notified | `outcome: null`, `notices: []` |
| c | notified by a user deleted (soft) afterwards | `notifiedByUserId` kept, `notifiedByName: null` |

## R7 — Audit events
WHEN the outcome or the notices of a citation change, the system SHALL write one audit event for the
citation in the same transaction, with the caller as actor.

| Case | Action | Expected |
|---|---|---|
| a | close with `attended` | `CitationClosed`, `before.outcome: null`, `after.outcome: "attended"` |
| b | correct `attended` to `no_show` | `CitationOutcomeChanged`, `before.outcome: "attended"`, `after.outcome: "no_show"` |
| c | correct to the same outcome | no event |
| d | record a notice | `CitationNoticeRecorded`, `before: null`, `after: { id, enrollmentId, date, noticeId, notifiedAt, notifiedByUserId }` |
| e | `GET /api/audit-events?enrollment_id=` of that student | includes the events of b and d |
| f | the event insert fails (forced), for b and for d | the outcome is unchanged / no notice is stored |

## R8 — Citations that count in a quarter
WHEN a user calls `GET /api/citations/stats?quarter_id=<id>`, the system SHALL count exactly the
citations that belong to that quarter and are visible to the caller.

| Case | Citation | Counts |
|---|---|---|
| a | dated on the first day / on the last day of the quarter | yes / yes |
| b | dated the day before the start / the day after the end | no / no |
| c | dated inside the quarter, created and closed outside it | yes |
| d | dated inside, but the enrollment is of another academic year | no |
| e | pending / closed | yes / yes |
| f | deleted | no |
| g | withdrawn enrollment, dated inside its visible window / after it | yes / no |
| h | enrollment, student or course deleted | no |
| i | another institution | no |
| j | course outside / inside the scope of a course-scoped caller | no / yes |

## R9 — Statistics content
The answer of `GET /api/citations/stats` SHALL be
`{ quarter: { id, name, startDate, endDate }, totals, courses, reasons, cells }`, computed over the
citations of R8.

| Case | Check | Expected |
|---|---|---|
| a | `totals` | `{ citations, pending, attended, noShow, rescheduled, withoutOutcome, notified }`; `citations` = `pending + attended + noShow + rescheduled + withoutOutcome` |
| b | `withoutOutcome` | closed citations with no outcome; a pending one is only in `pending` |
| c | `notified` | citations with at least one notice; one with two notices adds 1 |
| d | citation of course C with reasons X and Y | 1 in cell (C, X), 1 in cell (C, Y), 1 in C's total, 1 in each reason's total, 1 in `totals.citations` |
| e | `courses` | `{ courseId, courseName, citations }`, only courses with citations, by name |
| f | `reasons` | `{ reasonId, reasonName, severity, citations }`, only reasons used, by name; a reason deleted later still appears |
| g | `cells` | `{ courseId, reasonId, count }`, only non-zero |
| h | citation with no reason linked | in `totals` and its course's total, in no cell |
| i | quarter with no citations | 200, all totals 0, the three lists empty |

## R10 — Statistics parameters and access
IF the statistics request is invalid or not allowed THEN the system SHALL refuse it as follows.

| Case | Situation | Expected |
|---|---|---|
| a | no `quarter_id` | 400 `El trimestre es obligatorio` |
| b | `quarter_id=abc` or `0` | 400 `quarter_id debe ser un entero positivo` |
| c | quarter missing, deleted or of another institution | 404 `Trimestre no encontrado` |
| d | quarter without start or end date | 400 `El trimestre no tiene fecha de inicio y fin` |
| e | role without `citaciones:read` | 403 |
| f | quarter of a non-active academic year of the institution | 200 with its counts |

## R11 — Citations of one cell
WHEN a user calls `GET /api/citations/stats/citations?quarter_id=&course_id=&reason_id=`, the system
SHALL answer the citations counted in that cell, newest date first, each as
`{ id, enrollmentId, studentName, date, time, status, outcome, noticeCount, lastNotifiedAt }`
(`time` as `HH:MM`).

| Case | Situation | Expected |
|---|---|---|
| a | any cell of R9 | as many items as the cell's `count`, all of that course and reason |
| b | cell including a withdrawn student inside the visible window | the student's citation is listed |
| c | citation with two notices / with none | `noticeCount: 2` and `lastNotifiedAt` of the newest / `0` and `null` |
| d | course and reason valid, no citations | 200 `[]` |
| e | no `course_id` / no `reason_id` | 400 `El curso es obligatorio` / `El motivo es obligatorio` |
| f | course missing, deleted, of another institution or outside the caller's scope | 404 `Curso no encontrado` |
| g | reason missing or of another institution | 404 `Motivo de citación no encontrado` |
| h | reason deleted but used in the quarter | 200 with its citations |
| i | `quarter_id` cases a–d of R10; role without `citaciones:read` | same answers as R10 |

## P1 — Editing and deleting stay as they are
Editing a closed citation (`PUT /api/citations/:id`) keeps its outcome and notices; deleting a citation
still answers 204 and leaves its notices stored (existing behavior, test only).
