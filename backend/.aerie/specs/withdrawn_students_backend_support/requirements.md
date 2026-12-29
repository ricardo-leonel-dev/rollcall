# Requirements — Withdrawn students backend support

Backend side of the frontend "Retirados" view (frontend #51 `withdrawn_students_view`). Builds on #22
`student_withdrawal_records` (withdraw / revert / list), #23 `withdrawn_enrollment_hiding` (`stats_visibility`,
PATCH) and #10 `citations_crud_and_attachments`.

## Request (verbatim)
Backend support for the frontend Retirados view (frontend feature 51 withdrawn_students_view). (1) Citations in student history: GET /api/student-history/:enrollmentId/summary and /timeline include the enrollment's citations (today citations: not_implemented), also for withdrawn enrollments. (2) Reinstate only in the current academic year: POST /api/student-withdrawals/:id/revert returns 409 with a Spanish message when the enrollment's academic year is not the institution's is_active year. (3) Separate permission flags on resource student-withdrawals: create = withdraw, update = change visibility (PATCH), delete = reinstate (revert, which uses update today); migration sets delete defaults. (4) Default stats_visibility for new withdrawals becomes whole_year (column DEFAULT and the service fallback when the body omits it); existing rows untouched. Sdd: yes.

Acceptance recorded on the feature: "migration is re-runnable and seeds delete defaults; full test suite green".

## Assumptions
- S1: "Delete defaults" means: every role whose `student-withdrawals` row has `can_update = TRUE` today gets `can_delete = TRUE`, so whoever can reinstate today still can after the route moves to `delete` (today `can_update` mirrors `students.can_delete`, migration 29). Rows with `can_update = FALSE` are not touched. No role loses or gains the right to change visibility.
- S2: "Re-runnable" means the migration runs twice without error and the second run changes nothing on unchanged data. A role whose admin later clears `can_delete` while keeping `can_update` would get `can_delete` back if the migration were re-run by hand; this is accepted (same idempotency bar as migrations 29/30).
- S3: Migration 29 is not edited: it still seeds new `student-withdrawals` rows with `can_delete = FALSE`. A role created after this feature gets its `delete` flag from the roles admin UI, not from a migration.
- S4: The history endpoints keep their single guard `students:read`; citations shown there do not additionally require `citations:read` (absences and justifications are not separately gated either).
- S5: History citations ignore withdrawal and `stats_visibility` entirely (the history is the place where a withdrawn enrollment's data stays readable, #23 P2) and exclude only soft-deleted citations (`deleted_at IS NOT NULL`).
- S6: The `date_from`/`date_to` range filters citations by their scheduled `date` (the same way absences are filtered by their `date`), in both summary and timeline.
- S7: The summary citation item is `{ id, date, time, status, reasons, createdAt }` with `time` as `HH:MM` and `reasons` the citation reason names; items are ordered `date DESC, time DESC, id DESC` (the order `GET /api/citations?enrollment_id=` already uses), limited to the same 5 items as the other summary sections, `total` counting all.
- S8: The timeline adds one event per citation (type `citation`), not a second event when it is closed. Title "Citación"; description "Citación al representante el <d de mes de aaaa> a las HH:MM" plus ". Motivos: A, B" when it has reasons; `occurredAt` is the citation date; `recordedAt` its `created_at`; creator fields like the other events.
- S9: The "current academic year" is the institution's non-deleted academic year with `is_active = TRUE`. When the institution has none, every revert answers the new 409. The new check runs after the existing 404s and after "El retiro ya fue revertido", so those keep their current status and message.
- S10: The 409 message is `Solo se puede reincorporar en el año lectivo actual`.
- S11: Only the default changes for new rows. A withdrawal created with an explicit `statsVisibility` stores that value; existing rows keep theirs (the migration runs no `UPDATE` on `student_withdrawals`).

## R1 — Citations in the history summary
WHEN `GET /api/student-history/:enrollmentId/summary` is called, the system SHALL return `citations` as
`{ total, items }` with the enrollment's non-deleted citations, regardless of whether the enrollment is withdrawn.

| Case | Setup | Expected |
|---|---|---|
| a | enrollment with 2 citations (one `pending`, one `closed`) | `citations.total = 2`; each item has exactly the keys `id, date, time, status, reasons, createdAt`; `time` matches `^\d{2}:\d{2}$`; `reasons` is the array of reason names |
| b | 7 citations | `total = 7`, `items.length = 5`, ordered `date DESC, time DESC, id DESC` |
| c | one citation soft-deleted | it is neither counted nor listed |
| d | `date_from`/`date_to` given | only citations whose `date` is inside the range are counted and listed |
| e | enrollment withdrawn with `stats_visibility = 'whole_year'` (active withdrawal) | the citations still appear exactly as in case a |
| f | enrollment with no citations | `citations = { total: 0, items: [] }` |
| g | any case | the response no longer contains `status: 'not_implemented'` |

## R2 — Citations in the history timeline
WHEN `GET /api/student-history/:enrollmentId/timeline` is called, the system SHALL include one event of type
`citation` per non-deleted citation of the enrollment, regardless of whether the enrollment is withdrawn.

| Case | Setup | Expected |
|---|---|---|
| a | one citation on 2026-06-10 at 08:30 with reasons "Conducta", "Faltas" | one event `{ type: 'citation', title: 'Citación', occurredAt: '2026-06-10', recordedAt: <created_at>, description: 'Citación al representante el 10 de junio de 2026 a las 08:30. Motivos: Conducta, Faltas' }` plus `createdByName`/`origin` built like the other events |
| b | citation without reasons | description ends at the time, with no ". Motivos" suffix |
| c | soft-deleted citation | no event |
| d | `date_from`/`date_to` given | only citations whose `date` is in the range produce events |
| e | enrollment withdrawn with `stats_visibility = 'whole_year'` | the citation events still appear |
| f | events of several types | the list stays ordered by `recordedAt` ascending, citations interleaved |

## R3 — Reinstate only in the current academic year
IF `POST /api/student-withdrawals/:id/revert` targets a withdrawal whose enrollment's academic year is not the
institution's active academic year THEN the system SHALL answer 409 `{ error: 'Solo se puede reincorporar en el año lectivo actual' }`
and change nothing.

| Case | Setup | Expected |
|---|---|---|
| a | enrollment in the active year | 200, withdrawal reverted (existing behavior) |
| b | enrollment in a non-active year of the institution | 409 with the message above; `reverted_at` stays NULL; no `StudentReinstated` event |
| c | institution has no active year | 409 with the message above |
| d | withdrawal already reverted, enrollment in a non-active year | 409 `El retiro ya fue revertido` (existing check runs first) |
| e | unknown id, or a course-scoped caller outside the course, enrollment in a non-active year | 404 `Retiro no encontrado` (existing checks run first) |

## R4 — Separate permission per withdrawal action
The system SHALL guard the writing routes of `/api/student-withdrawals` with one flag each on resource
`student-withdrawals`: `POST /` with `create`, `PATCH /:id` with `update`, `POST /:id/revert` with `delete`.

| Case | Role flags on `student-withdrawals` | Expected |
|---|---|---|
| a | `read, update` (no `delete`) | revert → 403; PATCH → not 403 |
| b | `read, delete` (no `update`) | revert → not 403; PATCH → 403 |
| c | `read, create` only | POST → not 403; PATCH → 403; revert → 403 |
| d | `read` only | POST, PATCH and revert → 403 |
| e | no row | every route (GETs included) → 403 |

## R5 — Migration seeds the delete defaults and is re-runnable
WHEN migration `33_student_withdrawals_reinstate_permission.sql` runs, the system SHALL set `can_delete = TRUE` on
every `student-withdrawals` row with `can_update = TRUE`, leave every other permission flag and row as it was, and
set the column default of `student_withdrawals.stats_visibility` to `'whole_year'`.

| Case | Before | After |
|---|---|---|
| a | `student-withdrawals` row `read, create, update` (no delete) | `read, create, update, delete` |
| b | `student-withdrawals` row `read` only | unchanged (`delete` stays FALSE) |
| c | row for another resource with `can_update = TRUE, can_delete = FALSE` | unchanged |
| d | migration run a second time | no error; every row and the column default are identical to after the first run |
| e | any | `information_schema.columns.column_default` for `stats_visibility` contains `whole_year` |

## R6 — New withdrawals default to `whole_year`
WHEN a withdrawal is created without a stats visibility, the system SHALL store `whole_year`.

| Case | Input | Expected |
|---|---|---|
| a | `POST /api/student-withdrawals` body without `statsVisibility` | 201, `body.statsVisibility = 'whole_year'`, stored row `whole_year`, `StudentWithdrawn` event payload `after.statsVisibility = 'whole_year'` |
| b | raw `INSERT INTO student_withdrawals` without the column | row gets `whole_year` |
| c | body with `statsVisibility: 'until_withdrawal'` | stored and returned as `until_withdrawal` |

## P1 — Existing withdrawals keep their visibility
Running the migration leaves the `stats_visibility` of every existing `student_withdrawals` row unchanged
(test: rows with each of the three values before the migration keep them after it).

## P2 — The rest of the history response is unchanged
`enrollment`, `absences`, `tardies` and `justifications` of the summary, and the `enrollment`/`absence`/`tardy`/
`justification` timeline events, keep their shape and content, including for withdrawn enrollments (the existing
#23 history test keeps passing, extended to also assert `citations`).

## P3 — Withdraw and visibility checks keep their behavior
Withdraw validation (404/400/409 messages) and the PATCH checks (404, then "El retiro ya fue revertido", then
"statsVisibility inválido") keep their status codes and messages (existing tests in `tests/student-withdrawals.test.ts`
and `tests/withdrawn-enrollment-hiding.test.ts` keep passing, updated only where they pin the old default or the old
revert permission).
