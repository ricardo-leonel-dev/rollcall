# Requirements — domain_events_actor_snapshot

## Request (verbatim)
sí, crear la tarea 4 (nombre del actor) con spec — 2026-12-04

Feature description (recorded with the request): Migración 37: domain_events gana actor_username
VARCHAR(100) NULL y actor_name VARCHAR(255) NULL, copiados de users en el mismo INSERT de recordEvents
(subconsulta por actor_user_id, sin tocar los call sites). Backfill de los eventos existentes desde users
dentro de la migración, deshabilitando y rehabilitando el trigger append-only en la misma transacción.
GET /api/audit-events lee las columnas en vez de hacer JOIN con users. Primer paso para que la auditoría
pueda volverse un servicio compartido entre proyectos (el nombre del actor es lo único que no se puede
derivar después).

Acceptance (recorded with the request):
- Cada evento nuevo guarda actor_username y actor_name tal como estaban al momento del evento
- Los eventos existentes quedan rellenados desde users por la migración
- La migración es idempotente y el trigger append-only queda activo al terminar
- La consulta de auditoría devuelve el nombre guardado aunque el usuario cambie de nombre o se dé de baja después
- Suite verde con tests nuevos

## Assumptions
- S1: the migration is `../postgres/38_domain_events_actor_snapshot.sql`, not 37 (the description says
  "Migración 37", but `37_roles_write_superadmin_only.sql` already exists).
- S2: `actor_name` is a copy of `users.full_name` (the description says "actor_name ... copiados de
  users"; `users` has no other name column). `full_name` is nullable, so a user without one yields
  `actor_name = NULL` with `actor_username` set.
- S3: column sizes match the source columns in `users` (`username VARCHAR(100)`, `full_name
  VARCHAR(200)`), so `actor_name` is `VARCHAR(200)`, not the `VARCHAR(255)` of the description (human
  decision, 2026-12-05). If `users` columns are ever widened, these must be widened with them.
- S4: the backfill copies the **current** `users` values: for events recorded before this migration the
  name "at the time of the event" is not recoverable, so the current one is the best available. This is
  stated so nobody reads the backfilled names as historical truth.
- S5: the backfill includes soft-deleted users (`deleted_at IS NOT NULL`), as the current `LEFT JOIN`
  already does; an `actor_user_id` with no `users` row at all stays `NULL`/`NULL`.
- S6: the backfill only fills rows whose `actor_user_id` is set and whose `actor_username` is still
  `NULL`. A re-run therefore never overwrites a snapshot, and it fills rows the old code inserted between
  applying the migration and deploying the new code. Deploy order: apply migration, then deploy the new
  code. If the backend is stopped while the migration runs (no writer in between), one apply is enough;
  if the old backend keeps running between the apply and the deploy, re-apply the migration after the
  deploy to fill the rows written in that window.
- S7: the response of `GET /api/audit-events` gains one field, `actorName` (string or null), next to the
  existing `actorUsername` (the description says the query "devuelve el nombre guardado"; frontend 63
  `user_activity_view` needs the readable name, not only the username). No field is removed or renamed.
- S8: the snapshot is taken by user id only, with no institution filter: a superadmin actor
  (`institution_id IS NULL`) gets its username and name stored like any other actor.
- S9: no `_supabase` variant is needed: the migration uses only `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`,
  `ALTER TABLE ... DISABLE/ENABLE TRIGGER` and `UPDATE`, all available to the table owner on Supabase. If
  the Supabase role is not the owner of `domain_events`, the migration fails and rolls back whole. The
  human deferred this check to the deploy: run `SELECT tableowner, current_user FROM pg_tables WHERE
  tablename = 'domain_events';` after migration 28 and before 38; both values must match.
- S10: features 64 (`user_domain_events`) and 65 (`access_events_login_export`) are not dependencies of
  this one, nor is this one a hard dependency of them; they only inherit the snapshot through
  `recordEvents` once both ship.

## R1 — Each new event stores the actor's name as it was
WHEN `recordEvents` inserts events, the system SHALL store in each row `actor_username` and `actor_name`
copied from the `users` row with id `actor_user_id` at the moment of the insert, in the same statement,
without any change to the callers of `recordEvents`.

| Case | Input | Expected |
|---|---|---|
| a | actor exists with `username` and `full_name` | row has `actor_username = username`, `actor_name = full_name` |
| b | actor exists with `full_name` NULL | `actor_username = username`, `actor_name` NULL |
| c | `actorUserId: null` | both NULL |
| d | `actorUserId` with no `users` row | both NULL; the insert succeeds |
| e | one batch with actors A, B and null | each row carries its own actor's values (A, B, NULL) |
| f | actor is a superadmin (`institution_id` NULL) | both columns filled from that user |
| g | an event recorded through a real action (`POST /api/absences` by an authenticated user) | the `AbsenceRecorded` row carries the requester's `username` and `full_name` |

## R2 — Migration adds and backfills the snapshot columns
WHEN `38_domain_events_actor_snapshot.sql` is applied, the system SHALL add `actor_username VARCHAR(100)
NULL` and `actor_name VARCHAR(200) NULL` to `domain_events` and SHALL fill them for existing events from
the current `users` row of `actor_user_id`.

| Case | Existing event | Expected after the migration |
|---|---|---|
| a | actor exists | `actor_username`/`actor_name` equal the user's current `username`/`full_name` |
| b | actor is soft-deleted (`deleted_at` set) | filled the same as case a |
| c | `actor_user_id` NULL | both NULL |
| d | `actor_user_id` with no `users` row | both NULL |
| e | any event | `id`, `event_type`, `entity_type`, `entity_id`, `actor_user_id`, `payload`, `occurred_at`, `institution_id` unchanged |

## R3 — Migration is idempotent and leaves the table append-only
WHEN the migration runs (once or again), the system SHALL finish with the append-only triggers enabled,
and a second run SHALL succeed without changing any snapshot already stored.

| Case | Situation | Expected |
|---|---|---|
| a | migration applied twice in a row | second run succeeds; column definitions and every row identical to after the first run |
| b | after any run | `UPDATE` on a `domain_events` row raises `domain_events is append-only`; `DELETE` without the purge flag raises the same |
| c | after any run | `trg_domain_events_append_only` and `trg_domain_events_no_truncate` are enabled (`pg_trigger.tgenabled = 'O'`) |
| d | user renamed between the first and second run | rows filled by the first run keep the old name |
| e | row inserted with NULL snapshot (old code) between runs, actor exists | the second run fills it |

## R4 — The audit listing returns the stored name
WHEN `GET /api/audit-events` returns an event, the system SHALL take `actorUsername` and `actorName` from
the event's own `actor_username`/`actor_name` columns, not from the current `users` row.

| Case | Situation after the event was recorded | Expected in the item |
|---|---|---|
| a | nothing changed | `actorUsername` = stored username, `actorName` = stored full name |
| b | the actor's `full_name` changed via `PUT /api/users/:id` | `actorName` is the old name |
| c | the actor's `username` changed directly in `users` | `actorUsername` is the old username |
| d | the actor was removed via `DELETE /api/users/:id` | both still the stored values |
| e | event without actor, or with an actor id that never existed | both `null` |
| f | any item | keys are exactly `actorName, actorUserId, actorUsername, entityId, entityType, eventType, id, occurredAt, payload` |

## P1 — Audit listing filters, pagination and scope keep working
The existing behavior of `GET /api/audit-events` — filters (`entity_type`, `event_type`, `entity_id`,
`actor_user_id`, `date_from`/`date_to` as local days, `enrollment_id`), keyset pagination with
`before_id`, the 50/200 limit, institution isolation and 400 on invalid parameters — is unchanged (the
existing `tests/domain-events.test.ts` audit cases keep passing; only the key-set assertion gains
`actorName`).

## P2 — Event rows written by existing actions keep their content
Events recorded by existing actions keep the same `event_type`, `entity_type`, `entity_id`,
`actor_user_id` and `payload` as before (the existing event tests keep passing unchanged).
