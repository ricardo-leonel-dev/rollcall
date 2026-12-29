# Design — domain_events_actor_snapshot

Conventions: `docs/architecture.md` (services own SQL, errors via `errorMiddleware`), `docs/conventions.md`,
manual SQL migrations in `../postgres/` (CLAUDE.md "Database Schema"). Nothing here changes a controller,
a route, a permission or a call site of `recordEvents`.

## Files to touch

| File | Change |
|---|---|
| `../postgres/38_domain_events_actor_snapshot.sql` | new migration (R2, R3) |
| `src/services/domain-event.service.ts` | `recordEvents` INSERT takes the snapshot (R1); `buildAuditEventSql`/`findAll` read the columns and drop the `users` join (R4); `AuditEventItem` gains `actorName` |
| `tests/domain-events-actor-snapshot.test.ts` | new test file (R1–R4) |
| `tests/domain-events.test.ts` | key-set assertion gains `actorName`; `before()` also applies migration 38 (P1, P2) |
| `tests/run.sh` | compile and run the new test file |

## Migration 38

```sql
SET search_path TO attendance, public;
BEGIN;

ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_username VARCHAR(100) NULL;
ALTER TABLE domain_events ADD COLUMN IF NOT EXISTS actor_name     VARCHAR(200) NULL;

-- The backfill is the only write this table ever accepts outside an INSERT.
-- The trigger is disabled and re-enabled inside this transaction: if any
-- statement fails, the rollback restores it enabled.
ALTER TABLE domain_events DISABLE TRIGGER trg_domain_events_append_only;

UPDATE domain_events e
   SET actor_username = u.username,
       actor_name     = u.full_name
  FROM users u
 WHERE u.id = e.actor_user_id
   AND e.actor_user_id IS NOT NULL
   AND e.actor_username IS NULL;

ALTER TABLE domain_events ENABLE TRIGGER trg_domain_events_append_only;

COMMIT;
```

- **Idempotency (R3):** `ADD COLUMN IF NOT EXISTS`; the `actor_username IS NULL` guard means a re-run never
  overwrites a snapshot (R3 d) and fills rows the old code inserted in between (R3 e). `users.username` is
  `NOT NULL`, so `actor_username IS NULL` reliably means "never snapshotted" for a row whose actor exists.
- **Lock:** `ALTER TABLE ... DISABLE TRIGGER` takes an `ACCESS EXCLUSIVE` lock on `domain_events` for the
  transaction; concurrent actions that record events wait until it commits. The backfill touches one row
  per existing event with an actor; check `SELECT count(*) FROM domain_events` before applying in production and pick a low-traffic window if it is large.
- **Only the row trigger is disabled.** `trg_domain_events_no_truncate` is never touched.
- **Soft-deleted users** are reached because the `UPDATE ... FROM users` has no `deleted_at` filter (S5).
- **Deploy order:** apply migration → deploy the new code. With the backend stopped during the migration
  (no writer in between) one apply is enough; if the old backend keeps running between the apply and the
  deploy, apply the migration again after the deploy (fills the gap rows, S6).
  The old code keeps working against the new columns (it does not name them; they default to NULL). The
  new code needs the columns, so it must not be deployed before the first apply.

## `recordEvents` (R1)

Keep the single batched INSERT; each tuple's two new values are scalar subqueries on the actor parameter
already bound for `actor_user_id`:

```ts
`($${at}, $${at + 1}, $${at + 2}, $${at + 3}, $${at + 4},
  (SELECT username  FROM users WHERE id = $${at + 4}::int),
  (SELECT full_name FROM users WHERE id = $${at + 4}::int),
  $${at + 5}::jsonb)`
```

with the column list `(institution_id, event_type, entity_type, entity_id, actor_user_id, actor_username,
actor_name, payload)`. A NULL or unknown id makes the subquery NULL (R1 c, d). The `::int` cast keeps the
parameter type unambiguous when the same placeholder appears three times. The subquery runs on the
caller's `EntityManager`, so it reads `users` inside the same transaction as the action. `DomainEventInput`
and every call site stay unchanged.

## Audit listing (R4)

`buildAuditEventSql` selects `e.actor_username, e.actor_name` and removes `LEFT JOIN users u`. `findAll`
maps `actorName: r.actor_name ?? null` next to the existing `actorUsername`. The `actor_user_id` filter is
unchanged (P1). Dropping the join also removes a lookup per page row; the plan stays on
`idx_domain_events_institution_time` (the local-day filter keeps comparing the bare `occurred_at`).

`AuditEventItem`:

```ts
export interface AuditEventItem {
  id: number; eventType: string; entityType: string; entityId: number;
  actorUserId: number | null; actorUsername: string | null; actorName: string | null;
  payload: Record<string, unknown>; occurredAt: Date;
}
```

## Error paths

- Unknown actor id: no error, NULL snapshot (same as today's `LEFT JOIN` result).
- Migration on a database where `trg_domain_events_append_only` does not exist (migration 28 not applied):
  the `DISABLE TRIGGER` statement fails and the transaction rolls back. That is correct: 38 requires 28.
- Migration under a role that does not own `domain_events`: fails and rolls back whole (S9).

## Tests

New file `tests/domain-events-actor-snapshot.test.ts`, same harness as `tests/domain-events.test.ts`
(express app with `authRouter`, `absenceRouter`, `auditEventRouter`, `userRouter`; `before()` applies
migrations 28 and 38; `after()` purges its events with `SET LOCAL app.domain_events_purge = 'on'`).

- **Simulating pre-migration rows (R2, R3 e):** once the columns exist, a raw
  `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id, actor_user_id, payload)`
  that does not name the new columns produces exactly the row the old code writes (snapshot NULL). Apply
  the migration file again and assert the result.
- **Renames (R3 d, R4 b–c):** `users` is not append-only, so the test may `UPDATE users` directly for the
  username case (there is no API to change a username) and use `PUT /api/users/:id` for `full_name`.
- **Trigger state (R3 b–c):** query `pg_trigger` for `tgenabled` and attempt an UPDATE/DELETE expecting
  `domain_events is append-only`.
- **Column definitions (R2, R3 a):** `information_schema.columns` for `data_type`,
  `character_maximum_length`, `is_nullable`.

The shared test database must have migration 38 applied before the whole suite runs (files earlier in
`tests/run.sh`, such as `student-withdrawals.test.ts`, write events through `recordEvents` and would fail
on the missing columns). The implementer applies it once with `psql` to the test database, and both
`domain-events.test.ts` and the new file re-apply it in `before()` (idempotent).

## Discarded alternatives

1. **Pass the names from the call sites** (add `actorUsername`/`actorName` to `DomainEventInput`).
   Rejected: every caller would need the full name, which the JWT (`req.user`) does not carry, so each
   call site would add its own `users` lookup; the description explicitly says "sin tocar los call sites".
2. **A `BEFORE INSERT` trigger that fills the names.** Rejected: it hides the snapshot inside the database
   of this project, while the stated goal is to make the audit a shared service across projects, where the
   writer, not the audit store, knows who the actor is. Keeping it in `recordEvents` keeps the contract in
   application code that moves with the extraction.
3. **Keep the `LEFT JOIN` and fall back to the snapshot only when the user is missing.** Rejected: it
   shows the current name, not the name at the time of the event, which is exactly what acceptance 4
   forbids.
4. **Allow UPDATE in `domain_events_append_only()` under a session flag (like the purge flag) instead of
   disabling the trigger.** Rejected: it would permanently widen the append-only guarantee for a one-off
   backfill; disabling the trigger inside the migration's transaction leaves the guarantee untouched once
   it commits (and the description asks for exactly that).
