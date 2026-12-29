# Design — Domain events audit trail (transactional outbox)

Conventions: layers, thrown-error shape and permission middleware from `docs/architecture.md`; naming
and file shape from `docs/conventions.md`. Migration header/idempotency style and the permission seed
follow `../postgres/26_withdrawal_reasons.sql`. This document only records the choices made inside
those boundaries.

## Why this does not hurt request performance

The cost of auditing an action is one `INSERT` statement sent on the connection that already holds
the action's transaction (`AppDataSource.transaction(async (em) => ...)`), before `COMMIT`:

- No new connection from the pool, no Redis/BullMQ call, no HTTP call, no extra `SELECT`.
- A multi-row action (an absence range) writes all its events in the same single statement.
- Writes touch the PK plus two b-tree indexes and no foreign keys (no FK lookup per insert).
- The read endpoint is the only reader; it uses the two indexes and keyset pagination (no `OFFSET`).

Heavy reactions (notifications, recalculations) will later be consumed asynchronously from this table
by a BullMQ worker (see "Future worker"); none exist yet, so none ship now.

## Files to touch

### New
- `../postgres/28_domain_events.sql` — table, indexes, append-only trigger, permission seed (R1, R2, R9e).
- `src/services/domain-event.service.ts` — `DomainEventInput`, `recordEvents`, `findAll` (R3, R8).
- `src/controllers/audit-event.controller.ts` — `GET /` (R8, R9).
- `tests/domain-events.test.ts` — integration tests for R1–R9 and P1.

### Edited
- `src/services/absence.service.ts` — `createRange` and `remove` record events inside their existing transactions (R4, R5).
- `src/services/justification.service.ts` — `create` and `remove` record events inside their existing transactions (R6, R7).
- `src/controllers/absence.controller.ts`, `src/controllers/justification.controller.ts` — pass `req.user?.id ?? null` to `remove` (S10).
- `src/routes/index.ts` — `import auditEventRouter from '../controllers/audit-event.controller';` and `router.use('/audit-events', auditEventRouter);` after `/withdrawal-reasons`, keeping the column alignment.
- `tests/run.sh` — add `tests/domain-events.test.ts` to both the `tsc` list and the `node --test` list.

No TypeORM entity: the table is written and read only with raw SQL (`em.query` / `AppDataSource.query`),
so `data-source.ts` is untouched.

## Migration — `../postgres/28_domain_events.sql`

Header comment in the style of migration 26/27; `SET search_path TO attendance, public;` then
`BEGIN; ... COMMIT;`.

```sql
CREATE TABLE IF NOT EXISTS domain_events (
  id             BIGSERIAL PRIMARY KEY,
  institution_id INTEGER     NOT NULL,
  event_type     VARCHAR(64) NOT NULL,
  entity_type    VARCHAR(64) NOT NULL,
  entity_id      INTEGER     NOT NULL,
  actor_user_id  INTEGER     NULL,
  payload        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  occurred_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_domain_events_institution_time
  ON domain_events (institution_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_domain_events_entity
  ON domain_events (entity_type, entity_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION domain_events_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.domain_events_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'domain_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_domain_events_append_only ON domain_events;
CREATE TRIGGER trg_domain_events_append_only
  BEFORE UPDATE OR DELETE ON domain_events
  FOR EACH ROW EXECUTE FUNCTION domain_events_append_only();

DROP TRIGGER IF EXISTS trg_domain_events_no_truncate ON domain_events;
CREATE TRIGGER trg_domain_events_no_truncate
  BEFORE TRUNCATE ON domain_events
  FOR EACH STATEMENT EXECUTE FUNCTION domain_events_append_only();

INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
SELECT id, 'audit-events', TRUE, FALSE, FALSE, FALSE
FROM roles
WHERE name IN ('admin', 'rector', 'superadmin')
ON CONFLICT (role_id, resource) DO NOTHING;
```

Notes:
- The `TRUNCATE` trigger reuses the function: `TG_OP = 'TRUNCATE'` falls through to the exception.
- `current_setting(..., true)` returns `NULL` when the setting was never set, so the default is "reject".
- `occurred_at` defaults to `now()`, which is the transaction start time: all events of one
  transaction share it (R3d). Order ties are broken by `id`.
- Supabase: nothing here is unsupported (plpgsql triggers and jsonb are available), so no `_supabase`
  variant is needed.

## Helper — `src/services/domain-event.service.ts`

```ts
export type DomainEventType =
  | 'AbsenceRecorded' | 'AbsenceDeleted'
  | 'JustificationCreated' | 'JustificationDeleted';

export interface DomainEventInput {
  institutionId: number;
  eventType: DomainEventType;
  entityType: 'absence' | 'justification';
  entityId: number;
  actorUserId: number | null;
  payload: { before: Record<string, unknown> | null; after: Record<string, unknown> | null } & Record<string, unknown>;
}

export async function recordEvents(em: EntityManager, events: DomainEventInput[]): Promise<void>
```

- Returns immediately when `events.length === 0` (R3c).
- Otherwise builds one `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id,
  actor_user_id, payload) VALUES ($1,$2,$3,$4,$5,$6::jsonb), ($7,...)` with 6 parameters per event and
  `JSON.stringify(payload)`, and calls `em.query(sql, params)` once (R3a). An absence range is bounded
  by business days, far below Postgres' 65 535-parameter limit.
- Takes an `EntityManager`, never `AppDataSource`: the type makes it impossible to call it outside a
  transaction by accident. It does not catch errors: a failed event INSERT fails and rolls back the
  action (the description: "never an action without its event").
- The union types are the registry of known events; adding an event means extending them.

Snapshot builders live next to their service (private helpers above first use):
- `absence.service.ts`: `absenceSnapshot(a: { id; enrollmentId; date; type; notes })` →
  `{ id, enrollmentId, date, type, notes }`.
- `justification.service.ts`: `justificationSnapshot(j, absenceIds: number[])` →
  `{ id, enrollmentId, reason, notifiedBy, absenceIds }`.

## Emitting services

All four write inside the transaction that already exists today; none opens a new one.

- **`absence.createRange(..., createdByUserId)`** — inside the existing `AppDataSource.transaction`:
  collect one `AbsenceRecorded` per restored id (`restored: true`; snapshot from `data` + the restored
  id and date) and per inserted row (`restored: false`; id from `em.save`'s result), then one
  `recordEvents(em, events)` call at the end of the callback. The actor is the existing
  `createdByUserId` argument. When nothing is created the transaction is not opened, so no event
  (R4c). Validation errors throw before the transaction (R4d).
- **`absence.remove(institutionId, courseIds, id, actorUserId: number | null = null)`** — keeps the
  existing `findById` (its result is the `before` snapshot, no extra query), then
  `AppDataSource.transaction(async (em) => { await cascadeSoftDeleteAbsence(em, id); await
  recordEvents(em, [...]); })`. `cascadeSoftDeleteAbsence` is unchanged, so enrollment cascades emit
  nothing (S6).
- **`justification.create(..., createdByUserId)`** — after the `JustificationAbsence` saves, one
  `recordEvents` with `after = justificationSnapshot(saved, data.absenceIds)`.
- **`justification.remove(institutionId, courseIds, id, actorUserId: number | null = null)`** —
  replace `em.delete(JustificationAbsence, { justificationId: id })` with
  `em.query('DELETE FROM justification_absences WHERE justification_id = $1 RETURNING absence_id', [id])`
  so the previously linked ids come back from the statement that already runs (no extra `SELECT`);
  then save the soft delete and `recordEvents` with `before = justificationSnapshot(j, returnedIds)`.
  (table `justification_absences`, confirmed in `src/entities/JustificationAbsence.ts`). Note: for a
  `DELETE ... RETURNING`, TypeORM 0.3's Postgres `query()` returns `[rows, affectedCount]`, not `rows`;
  read the ids from element 0.

## Read endpoint — `GET /api/audit-events`

Controller (`audit-event.controller.ts`), `const R = 'audit-events'`:

```ts
router.use(requireInstitution);
router.get('/', requirePermission(R, 'read'), requireInstitutionWide, async (req, res) =>
  res.json(await svc.findAll(req.institutionId!, req.query)));
```

`requireInstitutionWide` is a small middleware local to this controller file: `req.courseIds !== null`
→ `res.status(403).json({ error: 'El historial de auditoría requiere acceso a toda la institución' })`.
It stays in the controller file (not `middleware/`) until a second resource needs it.

Service `findAll(institutionId, query)`:
- Parses and validates `limit` (default 50, integer 1–200), `entity_type`, `event_type` (free strings,
  max 64 chars), `entity_id`, `actor_user_id`, `before_id` (positive integers), `date_from`, `date_to`
  (`/^\d{4}-\d{2}-\d{2}$/` and a real date). Any invalid value →
  `throw Object.assign(new Error('Parámetros de consulta inválidos'), { status: 400 })`.
- SQL: `SELECT e.id, e.event_type, e.entity_type, e.entity_id, e.actor_user_id, u.username AS
  actor_username, e.payload, e.occurred_at FROM domain_events e LEFT JOIN users u ON u.id =
  e.actor_user_id WHERE e.institution_id = $1 [AND ...] ORDER BY e.occurred_at DESC, e.id DESC LIMIT
  $n`. Dates: `e.occurred_at >= $from::date` and `e.occurred_at < ($to::date + 1)` (server time zone,
  same as the rest of the app). `before_id`: `AND (e.occurred_at, e.id) < (SELECT occurred_at, id FROM
  domain_events WHERE id = $k AND institution_id = $1)`.
- Maps rows to camelCase; `id` (bigint, returned as string by `pg`) → `Number(id)`.
- `nextBeforeId` = last item's id when `items.length === limit`, else `null`. (When exactly `limit`
  rows remain, the next page is empty with `nextBeforeId: null`; acceptable for an audit view.)

## Error paths

| Situation | Result |
|---|---|
| Event INSERT fails (e.g. DB error) | The caller's transaction rolls back; the action fails with the existing `errorMiddleware` 500. Intended: no action without its event. |
| App code attempts UPDATE/DELETE on `domain_events` | Trigger exception → 500. No such path exists in the app. |
| Invalid query parameter on the list | 400 `Parámetros de consulta inválidos` |
| Course-scoped caller | 403 (R9c) |
| No permission | 403 from `requirePermission` (existing messages) |

## Future worker (out of scope, recorded so the table does not need reshaping)

A later feature can add `queues/domain-events.queue.ts` + `workers/domain-events.worker.ts`. Because
the table is append-only, the worker must not mark rows as processed; it keeps its own cursor (e.g. a
`domain_event_consumers(consumer, last_event_id)` table) and reads `WHERE id > last_event_id`. Since
`bigserial` ids are assigned before commit, a consumer must read with a small lag or re-check gaps;
that design belongs to the worker feature. Candidates for the producer side: a repeatable BullMQ job
that polls, or `pg_notify` from the same trigger family.

## Discarded alternatives

1. **Enqueue a BullMQ job per event from the request (Redis as the log).** Rejected: adds a network
   round-trip to Redis on every write, and the job is not part of the DB transaction, so a rolled-back
   change could still emit an event (or a Redis failure could lose one). The transactional outbox
   gives atomicity for one local INSERT.
2. **A Postgres trigger on `absences`/`justifications` that writes the audit row.** Rejected: the
   trigger cannot see the actor (the app connects with one DB user) without setting a session variable
   per request, and it records row changes, not business events (a range of absences, a restore vs. a
   new insert, the absence ids unlinked from a justification are invisible to a row trigger).
3. **TypeORM subscribers (`afterInsert`/`afterRemove`).** Rejected: most writes here are raw
   `em.query`/`em.update`, which do not fire entity subscribers, and soft deletes are updates, so the
   coverage would be silently partial.
4. **Shipping the worker now.** Rejected for this slice (S2): no consumer reaction exists yet, so it
   would be untested scaffolding and would force a cursor/locking design before there is a real need.
5. **A `processed_at` column for the outbox.** Rejected: it requires UPDATEs on an append-only audit
   table; a separate consumer cursor keeps the audit rows immutable.

## Testing — `tests/domain-events.test.ts`

`node:test` integration suite against the real Postgres from `.env`, same shape as
`tests/withdrawal-reasons.test.ts`: its own Express app with `authRouter`, `authMiddleware`,
`institutionMiddleware`, `/api/absences`, `/api/justifications`, `/api/audit-events`, then
`errorMiddleware`.

- `before`: initialize, apply `../postgres/28_domain_events.sql` (idempotent) via the same
  `migrationPath()` helper.
- Fixtures: test institutions `__test_de_inst_<pid>_<tag>`, a course, academic year, student and
  enrollment per institution (inserted through repos, like the withdrawal-reasons suite builds its
  fixtures); temporary roles `__test_de_role_<pid>_<tag>`; users via `createTestUser`.
- Reading events in assertions: `SELECT ... FROM domain_events WHERE institution_id = $1` (test
  institutions are unique, so no other test's rows leak in).
- `after`: in one transaction, `SET LOCAL app.domain_events_purge = 'on'` and delete the test
  institutions' events (this also exercises R2d); then the usual hard cleanup of fixtures.
- R3 calls `recordEvents` directly inside `AppDataSource.transaction`, wrapping `em.query` with a
  counting spy (the real method still runs against Postgres) to assert one call / zero calls.
- R2 runs the raw statements and asserts the error message with `assert.rejects`.
- One `test()` per requirement, table-driven over its rows (`for (const c of cases)` + `t.test`).
- P1 asserts the HTTP status and body of the four endpoints and the stored `absences`/`justifications`
  rows (`deleted_at`, `is_active`, links) for one create + one delete each.

Run only this file: compile it the way `tests/run.sh` does and `node --test` the compiled `.js`; full
suite `bash tests/run.sh`; build check `pnpm run build`.
