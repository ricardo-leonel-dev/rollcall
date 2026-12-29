# Requirements — Domain events audit trail (transactional outbox)

First slice of the audit layer: an append-only `domain_events` table, one helper that writes events
inside the caller's transaction, four events emitted by the absence and justification services, and a
read endpoint. The BullMQ consumer of the events, retention/purge, a frontend audit screen and the
`StudentWithdrawn` event are follow-ups (see Assumptions).

## Request (verbatim)
Explica lo de eventos de dominio. Porque lo que quiero es que la performance de la aplicacion no se vea afectada por agregar una capa de auditoria (logs) [...] Registrala aunque la f21 ya la comence con spec_author

## Assumptions
- S1: Performance budget per audited action = exactly one extra `INSERT` statement, sent on the connection that already holds the caller's transaction. No extra connection, no Redis/BullMQ call, no extra `SELECT` in the request path (the request says "que la performance de la aplicacion no se vea afectada"). A multi-row action (an absence range) writes all its events with that one statement.
- S2: The BullMQ worker that consumes events is **not** part of this feature. There is no heavy reaction to run yet (no notification or recalculation depends on these events), so a worker now would be untestable dead code. The table is designed so a later worker can read it without a schema change to existing columns (design.md "Future worker").
- S3: Initial event set (4 events, 2 services), chosen because they are the most frequent writes and the ones a rector disputes ("who marked / removed this absence?"):
  - `AbsenceRecorded` — `absence.service.createRange`, one event per absence row created or restored.
  - `AbsenceDeleted` — `absence.service.remove`.
  - `JustificationCreated` — `justification.service.create`.
  - `JustificationDeleted` — `justification.service.remove`.
  The description's `JustificationApproved` does not exist in this codebase (justifications have no approval step). Absence/justification **updates**, citations, enrollments and students are follow-ups, one event at a time, through the same helper.
- S4: `StudentWithdrawn` is **not** emitted here: it depends on #22 `student_withdrawal_records`, which is still pending. #22 (or a follow-up after it) emits it with this helper; this feature does not declare a `depends_on`.
- S5: Payload shape is the same for every event: `{ "before": <snapshot> | null, "after": <snapshot> | null }`, plus event-specific extra keys when listed in a requirement. Create events have `before: null`; delete events have `after: null`. Snapshots carry business fields only (no `createdAt`/`updatedAt`/`isActive`/`deletedAt`): absence `{ id, enrollmentId, date, type, notes }`; justification `{ id, enrollmentId, reason, notifiedBy, absenceIds }`.
- S6: Cascades are not evented separately. Deleting an absence that soft-deletes its now-empty justification records only `AbsenceDeleted`; deleting an enrollment (which cascades to its absences) records nothing in this slice.
- S7: Retention = keep forever in this slice. The table is append-only at the database level (trigger); the only escape hatch is a session setting a future purge job (or test cleanup) must set explicitly. A retention policy (e.g. "purge after N years") is a follow-up decision.
- S8: `domain_events` has **no foreign keys** to `institutions`/`users`: an audit row must outlive the row it describes, and must never block a cleanup or add FK-check work to the write path.
- S9: Read endpoint `GET /api/audit-events`, new permission resource `audit-events` (read only) seeded for `admin`, `rector` and `superadmin`; no other role gets a row. Course-scoped callers (`req.courseIds !== null`) get 403 even if their role has the permission, because events are institution-wide and are not filtered by course.
- S10: Actor = `req.user.id` passed from the controller (nullable for future system/worker writes). `remove` in both services gains an `actorUserId` parameter, since their controllers pass none today.
- S11: No module key (`user_modules`) and no frontend screen in this feature; the frontend audit view is a separate frontend feature.
- S12: Next free migration number is `28` (`../postgres/` tops out at `27_admin_citation_reasons_module_key.sql`).

## R1 — Events table
The system SHALL provide migration `../postgres/28_domain_events.sql` that creates `domain_events` and can be applied any number of times without error.

| Case | Check | Expected |
|---|---|---|
| a | columns after migration | `id` bigserial PK; `institution_id` integer NOT NULL; `event_type` varchar(64) NOT NULL; `entity_type` varchar(64) NOT NULL; `entity_id` integer NOT NULL; `actor_user_id` integer NULL; `payload` jsonb NOT NULL default `'{}'`; `occurred_at` timestamptz NOT NULL default now() |
| b | indexes after migration | one index on `(institution_id, occurred_at DESC, id DESC)` and one on `(entity_type, entity_id, occurred_at DESC)` |
| c | foreign keys on `domain_events` | none |
| d | apply the migration file twice in a row | no error on the second run; still exactly one row per role from R9e |

## R2 — Append-only table
The system SHALL reject any `UPDATE`, `DELETE` or `TRUNCATE` on `domain_events`, except a `DELETE` issued in a transaction where `app.domain_events_purge` is set to `on`.

| Case | Statement | Expected |
|---|---|---|
| a | `UPDATE domain_events SET payload = '{}' WHERE id = <x>` | error containing `domain_events is append-only`; row unchanged |
| b | `DELETE FROM domain_events WHERE id = <x>` | same error; row still present |
| c | `TRUNCATE domain_events` | same error; rows still present |
| d | `BEGIN; SET LOCAL app.domain_events_purge = 'on'; DELETE ... WHERE id = <x>; COMMIT` | row deleted |
| e | `UPDATE` inside a transaction with the purge setting on | still rejected (case a error) |

## R3 — Record events in the caller's transaction
WHEN a service calls `recordEvents(em, events)` with the `EntityManager` of its open transaction, the system SHALL write all given events with a single SQL statement on that `EntityManager`, so they commit or roll back with the caller's change.

| Case | Input | Expected |
|---|---|---|
| a | 3 events, transaction commits | 3 rows in `domain_events` with the given fields; `em.query` called exactly once |
| b | 2 events, then the transaction callback throws | the throw propagates; 0 rows from this call in `domain_events` |
| c | empty array | no SQL statement issued; nothing written |
| d | all events of one call | same `occurred_at` (the transaction timestamp) |

## R4 — AbsenceRecorded
WHEN `POST /api/absences` creates or restores absence rows, the system SHALL record one `AbsenceRecorded` event per row in the same transaction, with `entity_type = 'absence'`, `entity_id` = the absence id, `actor_user_id` = the caller's user id, and payload `{ before: null, after: <absence snapshot>, restored: <bool> }`.

| Case | Input | Expected |
|---|---|---|
| a | 3-business-day range, no existing rows | 201 as before; 3 events, one per created absence id; `restored: false`; `after` = `{ id, enrollmentId, date, type, notes }` of each row |
| b | range covering a soft-deleted absence and one new day | 2 events; the restored one has `restored: true` and the restored row's id |
| c | range where every day already has an absence (all skipped) | 201 with `created: 0`; 0 events |
| d | rejected request (invalid type, `dateFrom > dateTo`, no business days, enrollment out of scope) | same 4xx as before; 0 events |

## R5 — AbsenceDeleted
WHEN `DELETE /api/absences/:id` soft-deletes an absence, the system SHALL record one `AbsenceDeleted` event in the same transaction, with `entity_type = 'absence'`, `entity_id` = the id, the caller as actor and payload `{ before: <absence snapshot before delete>, after: null }`.

| Case | Input | Expected |
|---|---|---|
| a | existing absence of the caller's institution | 204 as before; 1 event with `before` = the absence's `{ id, enrollmentId, date, type, notes }` |
| b | absence linked to a justification whose only absence it is | 204; exactly 1 event (`AbsenceDeleted`); no `JustificationDeleted` event (S6) |
| c | id missing, deleted, or of another institution | 404 as before; 0 events |

## R6 — JustificationCreated
WHEN `POST /api/justifications` creates a justification, the system SHALL record one `JustificationCreated` event in the same transaction, with `entity_type = 'justification'`, `entity_id` = the new id, the caller as actor and payload `{ before: null, after: <justification snapshot> }`.

| Case | Input | Expected |
|---|---|---|
| a | valid body with 2 absence ids | 201 as before; 1 event; `after` = `{ id, enrollmentId, reason, notifiedBy, absenceIds }` with both ids |
| b | rejected request (no absence ids, absence not found, absence already justified) | same 4xx as before; 0 events |

## R7 — JustificationDeleted
WHEN `DELETE /api/justifications/:id` soft-deletes a justification, the system SHALL record one `JustificationDeleted` event in the same transaction, with `entity_type = 'justification'`, `entity_id` = the id, the caller as actor and payload `{ before: <justification snapshot before delete>, after: null }`.

| Case | Input | Expected |
|---|---|---|
| a | existing justification linked to 2 absences | 204 as before; 1 event; `before.absenceIds` = the 2 previously linked absence ids |
| b | id missing, deleted, or of another institution | 404 as before; 0 events |

## R8 — List audit events
WHEN a permitted caller sends `GET /api/audit-events`, the system SHALL respond 200 with `{ items, nextBeforeId }`: the caller institution's events, newest first (`occurred_at DESC, id DESC`), filtered by the given query parameters.

| Case | Input | Expected |
|---|---|---|
| a | no query | at most 50 items of the caller's institution only; each item has `id`, `eventType`, `entityType`, `entityId`, `actorUserId`, `actorUsername` (null if no actor or user missing), `payload`, `occurredAt` |
| b | `entity_type=absence&entity_id=<id>` | only that entity's events |
| c | `event_type=AbsenceDeleted` | only that type |
| d | `actor_user_id=<u>` | only events by that user |
| e | `date_from=YYYY-MM-DD&date_to=YYYY-MM-DD` | only events with `occurred_at` on those dates, inclusive |
| f | `limit=2` with 3 matching events | 2 items; `nextBeforeId` = last item's id; repeating with `before_id=<nextBeforeId>` returns the 3rd item and `nextBeforeId: null` |
| g | `limit` not an integer in 1–200, `entity_id`/`actor_user_id`/`before_id` not a positive integer, or a date not `YYYY-MM-DD` | 400 `Parámetros de consulta inválidos`; nothing read |
| h | another institution has events | none of them returned |
| i | superadmin with `X-Institution-Id: <A>` | institution A's events |
| j | superadmin without `X-Institution-Id` | 400 `Selecciona una institución` (existing `requireInstitution`) |

## R9 — Audit read permission
The system SHALL guard `GET /api/audit-events` with `requirePermission('audit-events', 'read')` plus a course-scope check, and migration 28 SHALL seed `audit-events` read access only for `admin`, `rector` and `superadmin`.

| Case | Input | Expected |
|---|---|---|
| a | no token | 401 |
| b | role with no `audit-events` row, or `can_read = false` | 403 |
| c | role with `audit-events:read` but the caller is course-scoped (has `user_courses`) | 403 `El historial de auditoría requiere acceso a toda la institución` |
| d | role with `audit-events:read`, not course-scoped | 200 |
| e | after migration | `admin`, `rector`, `superadmin` each have one `audit-events` row with `can_read = true` and the other three flags false; no other role has one |

## P1 — Absence and justification endpoints keep their responses
`POST`/`DELETE /api/absences` and `POST`/`DELETE /api/justifications` keep their status codes and response bodies (`{ created, skipped, skippedDetails }`, the saved justification, 204), and the stored absence/justification rows are the same as before this feature (test only).
