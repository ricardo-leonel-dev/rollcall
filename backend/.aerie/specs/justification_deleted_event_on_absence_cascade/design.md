# Design — justification_deleted_event_on_absence_cascade

Conventions: `docs/architecture.md` (controller/service split), `docs/conventions.md` ("Transactions
and Locking", "Tests"). Event shape and the one-INSERT budget come from `specs/domain_events_audit`
(S1, S5); actor snapshot from `specs/domain_events_actor_snapshot` (handled inside `recordEvents`, nothing
to add here).

## Files to touch

| File | Change |
|---|---|
| `src/services/justification.service.ts` | `export` the existing `justificationSnapshot` (no body change). |
| `src/services/absence.service.ts` | `cascadeSoftDeleteAbsence` builds the justification events and returns them; `remove` records them in the same `recordEvents` call as `AbsenceDeleted`. |
| `tests/justification-cascade-events.test.ts` | New file: R1, R2, R3, P1 (P2 asserted inside R1/R2). |
| `tests/domain-events.test.ts` | Rewrite the case "deleting an absence whose only justification it was records no justification event" (it asserts the behavior this feature replaces, S2) so it no longer contradicts R1 — keep it as a short R1 smoke or delete it in favor of the new file; do not leave it asserting zero `JustificationDeleted`. |
| `tests/run.sh` | Add the new test file to both lists (source and compiled). |

No controller, entity, migration or response change.

## Signatures

```ts
// absence.service.ts
export async function cascadeSoftDeleteAbsence(
  em: EntityManager,
  absenceId: number,
  institutionId: number,
  actorUserId: number | null,
): Promise<DomainEventInput[]>;
```

`remove` becomes:

```ts
const before = absenceSnapshot(a);
const justificationEvents = await cascadeSoftDeleteAbsence(em, id, institutionId, actorUserId);
await recordEvents(em, [
  { institutionId, eventType: 'AbsenceDeleted', entityType: 'absence', entityId: id, actorUserId, payload: { before, after: null } },
  ...justificationEvents,
]);
```

## Cascade algorithm (inside the caller's transaction `em`)

1. `links = em.find(JustificationAbsence, { where: { absenceId } })`. No links: soft-delete the absence,
   return `[]` (P1 — identical to today).
2. For each distinct `justificationId` (sorted ascending, so lock order is deterministic):
   - Lock the justification: `em.findOne(Justification, { where: { id, institutionId, deletedAt: IsNull() }, lock: { mode: 'pessimistic_write' } })`.
     Order is enrollment (already locked by `lockRecordOfEnrollment` in `remove`) -> absence -> justification,
     compatible with `justification.service.update` (enrollment -> justification). If not found (not live), skip
     its event but still delete the link (today's behavior).
   - Read its links: `em.find(JustificationAbsence, { where: { justificationId } })`, map to `absenceId`, sort
     ascending → `beforeIds`. `before = justificationSnapshot(j, beforeIds)`.
3. `em.delete(JustificationAbsence, { absenceId })` (unchanged).
4. For each locked justification: `afterIds = beforeIds.filter(x => x !== absenceId)`.
   - `afterIds.length === 0`: `em.update(Justification, { id }, { deletedAt: new Date(), isActive: false })`
     (unchanged) and push `{ eventType: 'JustificationDeleted', entityType: 'justification', entityId: id,
     institutionId, actorUserId, payload: { before, after: null } }` (R1).
   - otherwise push `{ eventType: 'JustificationUpdated', ..., payload: { before, after: justificationSnapshot(j, afterIds) } }` (R2).
     `remaining` is now derived from `afterIds` instead of a second `count` query — same result, one query less.
5. Soft-delete the absence (unchanged) and return the events.

The cascade never calls `recordEvents` itself: the caller owns the single INSERT (S5), and the events
roll back with the transaction because `recordEvents` writes on `em` (R3). No new helper is introduced.

## Error paths

- Event insert fails (trigger, constraint): `recordEvents` throws inside `AppDataSource.transaction`, the
  transaction rolls back every write of steps 3–5, `error.middleware` answers 500 (R3).
- Absence not found / out of scope / withdrawn enrollment: unchanged, raised before the cascade runs.

## Import cycle check

`justification.service.ts` imports no service that imports `absence.service.ts` (it imports entities,
`domain-event.service`, `enrollment-withdrawal`), so `absence.service` -> `justification.service` adds no cycle.

## Testing approach

Integration tests in the style of `tests/absence-update.test.ts`: real Express app with `absenceRouter`
+ `justificationRouter`, real Postgres. Build fixtures through the API (create absences, then
`POST /api/justifications`) so links and snapshots are real. R3 uses the same "failing trigger on
`domain_events` for one institution" helper pattern as `installFailingEventTrigger` in
`tests/absence-update.test.ts` (copy it with its own trigger/function names; drop it in `finally`).
Clean up with the append-only escape hatch the existing event tests use.

## Discarded alternatives

- **Record the justification events inside `cascadeSoftDeleteAbsence` with its own `recordEvents` call.**
  Rejected: a second INSERT per action breaks the one-extra-statement budget of `domain_events_audit` S1,
  and it hides an audit write inside a helper whose caller already owns the event batch.
- **Record only `JustificationDeleted` and leave the unlink of a surviving justification un-evented.**
  Rejected (S1): `justification.service.update` already treats a links-only change as `JustificationUpdated`,
  so skipping it here would leave a justification whose last event shows an `absenceIds` list that no longer
  matches the row, and its history could not be replayed from its own events.
- **Move the cascade into `justification.service` (e.g. `unlinkAbsence(em, ...)`).** Rejected for this
  slice: it relocates working code with no behavior gain and widens the diff; exporting the snapshot
  function is enough to keep one snapshot shape.
