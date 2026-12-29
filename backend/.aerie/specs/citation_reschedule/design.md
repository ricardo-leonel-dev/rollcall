# Design — Reschedule a citation in one step

Follows `docs/architecture.md` and `docs/conventions.md` (zod in `src/schemas/`, enrollment lock before the record,
slot lock last, events in the same transaction). No UI, so there is no "Visual direction" section.

## Files to touch

| File | Change |
|---|---|
| `../postgres/45_citation_reschedule.sql` | New migration |
| `src/entities/Citation.ts` | `rescheduledFromId` (integer, nullable) |
| `src/schemas/citation.schema.ts` | `citationReschedule` and its type |
| `src/services/citation.service.ts` | `reschedule`; the link SQL in both lists; the new refusal in `setOutcome`; the file rule in `removeAttachment` |
| `src/services/citation-agenda.service.ts` | Both link fields in `findCitations` and `AgendaCitation` |
| `src/controllers/citation.controller.ts` | One route |
| `tests/citation-reschedule.test.ts` | New, all cases |
| `tests/citation-domain-events.test.ts` | The three pinned response key lists (POST, PUT, close) gain `rescheduledFromId` |
| `tests/citation-agenda.test.ts` | `LISTING_FIELDS` and the pinned agenda keys gain `rescheduledFrom` and `rescheduledTo` |
| `tests/run.sh` | New file in both lists |

Estimated production code: ~150 lines. `log-out` rejects `../postgres/...` in `--changes`: name the migration in
`--closure`, and list only files under `backend/`.

## Migration 45

```sql
SET search_path TO attendance, public;
BEGIN;

ALTER TABLE citations ADD COLUMN IF NOT EXISTS rescheduled_from_id INTEGER
    REFERENCES citations(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_citations_rescheduled_from
    ON citations(rescheduled_from_id);

COMMIT;
```

- Header comment in Spanish, like migration 44, whose CHECK already accepts `rescheduled`.
- NULLs do not collide in a unique index, so it needs no `WHERE`. It also serves the lookup of the replacement.
- It covers deleted replacements too. That refuses nothing valid: an original stays closed (S13), so it is never
  rescheduled twice.
- `SET NULL` only matters for hard deletes, which the app does not do but test cleanups do.

## Schema and route

```ts
export const citationReschedule = z.object(
  { date: citationCreate.shape.date, time: citationCreate.shape.time },
  { error: BODY_NOT_OBJECT },
);
export type CitationReschedule = z.infer<typeof citationReschedule>;
```

`POST /:id/reschedule`: `requirePermission(R, 'update')`,
`validate({ params: idParams, body: citationReschedule })`, 201 with `svc.reschedule(...)`.

## Service

```ts
export async function reschedule(institutionId, courseIds, id, data: CitationReschedule, actorUserId: number | null): Promise<Citation>
```

One transaction, in this order:

1. `lockRecordOfEnrollment` with the scope check, exactly like `close` (404, 409 withdrawn), then 404 on `null`.
2. 409 when closed, 400 without a guardian, 409 when `momentChanged` is false (it already treats `07:00` and
   `07:00:00` as equal).
3. `assertSlotFree` with the citation's own `guardianId` and `enrollmentId`, `callerId: actorUserId` and
   `excludeId: current.id`. Nothing is locked after it, and only the new date is, as `docs/conventions.md` asks.
4. Read `citationState` (before), set `closed`, `rescheduled`, `closedAt` and `closedByUserId`, and save. Do not
   call `assertOutcomeDay`: rescheduling before the day is the normal case (S12).
5. Save the replacement with `status: 'pending'` and `outcome: null` set explicitly, so the answer carries them,
   `createdByUserId: actorUserId` and `rescheduledFromId: id`.
6. Copy the reasons and the attachments with one `INSERT ... SELECT` each. Do not use `assertReasonIds`: it refuses
   the reasons removed from the catalog. Copy `created_at` of the attachments: the lists sort by it, and `NOW()` is
   the same for every row of a transaction.
7. One `recordEvents` with both events. The `after` of `CitationCreated` is
   `{ ...citationState(replacement), rescheduledFromId: id }`.

`CitationSnapshot` does not change: the link is set once and never edited, so it only belongs in that creation.

**Link.** One exported expression per direction, over the alias `c` and next to `CITATION_NOTICES_SQL`, used in
`CITATION_FIELDS_SQL`, `findRoster` and the agenda's `findCitations`, so the three answers cannot differ:

```sql
(SELECT json_build_object('id', lk.id, 'date', lk.date::text, 'time', lk.time::text)
   FROM citations lk
  WHERE lk.id = c.rescheduled_from_id      -- rescheduledTo: lk.rescheduled_from_id = c.id
    AND lk.deleted_at IS NULL AND <visibleRecordSql('lk.enrollment_id', 'lk.date')>)
```

Both citations share the enrollment, so the caller's course scope already covers the linked one.

**`setOutcome`.** After "still pending" and before the day rule: 409 when `current.outcome === 'rescheduled'` and a
replacement with `deleted_at IS NULL` exists. The order matters: with a future original, the user learns first
that the replacement is in the way. `remove` takes the same enrollment lock, so the answer cannot go stale.
The day rule of feature 110 stays as it is. Its design says that a citation with an outcome never has a future
date; that stops being true here, and `setOutcome` is what still protects it (R7 b).

**`removeAttachment`.** Inside the transaction, after removing the row, check whether another row with the same
`file_name` belongs to a citation with `deleted_at IS NULL`; after the commit, erase the file only if none does.
Sharing only happens within one enrollment, and copying, deleting a citation and removing an attachment all take
its lock, so two simultaneous removals cannot both keep the file or erase it too early. Wait for the `unlink`
before answering, still ignoring its error, so the file is gone when the 204 arrives.

## Errors

| Status | Message | When |
|---|---|---|
| 400 | messages of `citationCreate` for `date` and `time`, `BODY_NOT_OBJECT`, `ID_PARAM_INVALID` | invalid request |
| 400 | `Esta citación no tiene representante asignado y no puede reprogramarse` | no guardian (400 like creating and editing) |
| 409 | `La citación ya está cerrada` | already closed or rescheduled |
| 409 | `La nueva fecha y hora son las mismas que ya tiene la citación` | nothing to move |
| 409 | messages of `assertSlotFree`, with `conflict` | busy slot |
| 409 | `La citación se reprogramó: elimine la nueva citación para corregir su resultado` | correcting while the replacement exists |

## Tests

Real app and local Postgres, own prefixes and own cleanup, reusing the `World` shape of
`tests/citation-outcome-and-notices.test.ts`, the failing-trigger pattern of `tests/citation-domain-events.test.ts`
(R9 b, drop the trigger in `finally`) and the simultaneous-request pattern of `tests/citation-slot-check.test.ts`
(R9 c).

- **Shared local database.** `before()` applies migration 45, which only adds. No test drops a column or changes
  rows it did not create outside a transaction that is rolled back. The entity reads the new column, so run the
  new file before any other.
- **Dates.** Fixed past dates in March 2026, within one 31-day agenda range. R2 b and R7 b use today in
  `America/Guayaquil` plus two days, so midnight passing during the case changes nothing.
- **Files.** R8 uploads through the API and checks the file under `uploads/citaciones`; cleanup erases what is left.
- **"Changes nothing"** (R3–R5) is one shared check: the row of the original, the number of citations of the
  institution and the number of events are the same as before.
- Two citations competing for one slot at the same time are already covered by R9 of feature 108, which tests
  `assertSlotFree` itself. It is not repeated here.
- Tests check HTTP answers, rows and stored files, never the text of source files or SQL.

## Deploy

Migrations 44 and 45, then backend, then frontend. The current backend works with 45 applied, but the new
backend without it fails on every citation. To go back, redeploy the previous backend and leave the migration in
place; until then, deleting an attachment with the old backend erases the file for both citations.

## Discarded alternatives

- **Change the date of the same citation**: loses the record that it was moved, which is the request (S1).
- **Close and create as two requests from the frontend**: a busy slot or a lost connection between them would leave
  the citation closed with no replacement.
- **Store the link on the original (`rescheduled_to_id`)**: needs a third write, after the replacement exists.
- **Duplicate the files on disk**: a rollback would leave the copies behind, and a failed copy would half-finish the
  reschedule (S6).
- **A separate table for files with a usage counter**: another table and a data migration for one check.
- **Add `rescheduledFromId` to every citation snapshot**: repeats a value that never changes in every event.
