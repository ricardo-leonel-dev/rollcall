# Design — Reschedule a citation in one step

Follows `.aerie/docs/architecture.md` and `.aerie/docs/conventions.md` (zod in `src/schemas/`, enrollment lock before the record,
slot lock last, events in the same transaction). No UI, so there is no "Visual direction" section.

## Files to touch

| File | Change |
|---|---|
| `../postgres/45_citation_reschedule.sql` | New migration |
| `src/entities/Citation.ts` | `rescheduledFromId` (integer, nullable) |
| `src/schemas/citation.schema.ts` | `citationReschedule` and its type |
| `src/services/citation.service.ts` | `reschedule`; the link SQL in both lists; the new refusal in `setOutcome`; `removeAttachment` stops erasing the file |
| `src/services/citation-slot.ts` | `creator` in `SlotRequest`, the creator's agenda and the `creator` conflict |
| `src/services/citation-agenda.service.ts` | Both link fields in `findCitations` and `AgendaCitation` |
| `src/controllers/citation.controller.ts` | One route |
| `tests/citation-reschedule.test.ts` | New, all cases |
| `tests/citation-domain-events.test.ts` | The three pinned response key lists (POST, PUT, close) gain `rescheduledFromId` |
| `tests/citation-agenda.test.ts` | `LISTING_FIELDS` and the pinned agenda keys gain `rescheduledFrom` and `rescheduledTo` |
| `tests/fast-suite.js` | New file in `UPLOADS_SHARED`, and the count in its comment (seven becomes eight) |

Estimated production code: ~180 lines.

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

- Header comment in English. The CHECK of migration 44 already accepts `rescheduled`.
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
3. Read the active creator (below), then `assertSlotFree` with the citation's own `guardianId` and `enrollmentId`,
   `callerId: actorUserId`, `creator` only when there is an active one who is not `actorUserId`, and
   `excludeId: current.id`. Nothing is locked after it, and only the new date is, as `.aerie/docs/conventions.md` asks.
4. Read `citationState` (before), set `closed`, `rescheduled`, `closedAt` and `closedByUserId`, and save. Do not
   call `assertOutcomeDay`: rescheduling before the day is the normal case (S12).
5. Save the replacement with `status: 'pending'` and `outcome: null` set explicitly, so the answer carries them,
   `createdByUserId`, the active creator or else `actorUserId` (S9, S20), and `rescheduledFromId: id`. The
   `createdByUserId` of the original is not written.
6. Copy the reasons and the attachments with one `INSERT ... SELECT` each. Do not use `assertReasonIds`: it refuses
   the reasons removed from the catalog. Copy `created_at` of the attachments: the lists sort by it, and `NOW()` is
   the same for every row of a transaction.
7. One `recordEvents` with both events. The `after` of `CitationCreated` is
   `{ ...citationState(replacement), rescheduledFromId: id }`.

`CitationSnapshot` does not change: the link is set once and never edited, so it only belongs in that creation.

**Active creator.** `reschedule` reads it through `em`, before the slot lock; no row means S20 applies:

```sql
SELECT nu.id, <NOTIFIER_NAME_SQL> AS name FROM users nu
 WHERE nu.id = $1 AND nu.is_active AND nu.deleted_at IS NULL   -- $1: current.createdByUserId
```

**Creator's agenda.** `SlotRequest` gains `creator?: { id: number; name: string }`, an active creator other than the
caller. `create` and `update` do not send it, and without it `assertSlotFree` works exactly as today: that also covers
S20, where whoever reschedules is checked as when they create. With it, the lookups run in this order, the first busy
one answering:

1. Guardian, as today.
2. The caller's agenda, as today, except that it is skipped when `courseIds` is `null`.
3. The creator's agenda, type `creator`.
4. Another inspector, as today, still with `callerId`.

The third one is `callerAgendaSql({ courseIdsParam: null, callerIdParam: '$6' })`, which gives the citations they created
in the active year, plus one condition on the creator:

```sql
AND NOT EXISTS (SELECT 1 FROM user_courses uc WHERE uc.user_id = $6 AND uc.academic_year_id = v.academic_year_id)
```

It is the rule of `resolveCourseIds` (`institution.middleware.ts`): no courses in the active year means every
course. The slot check needs no condition on active users: `reschedule` already applied it. `refuse` only gains the
message with `creator.name`: it already leaves out the detail of a course the caller cannot access. The name comes in
`SlotRequest` because `citation.service.ts` imports `citation-slot.ts`, not the other way round. The frontend
does not read `conflict.type`; it shows the message, so the new type breaks nothing.

`callerAgendaSql` and `otherInspectorSql` do not change, so neither do the busy hours of the agenda: they describe whoever
asks, and someone else's busy agenda as creator is only known from the 409.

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

**`removeAttachment`.** Drop the `fs.unlink` after the transaction, for every citation and without checking whether
another one uses the file; `ATTACHMENTS_DIR` and the `path` import go with it. The row is still deleted as today:
feature 118 (attachments_soft_delete) changes that. `addAttachments` still erases the files of a refused upload, and
justifications are not touched.

## Errors

| Status | Message | When |
|---|---|---|
| 400 | messages of `citationCreate` for `date` and `time`, `BODY_NOT_OBJECT`, `ID_PARAM_INVALID` | invalid request |
| 400 | `Esta citación no tiene representante asignado y no puede reprogramarse` | no guardian (400 like creating and editing) |
| 409 | `La citación ya está cerrada` | already closed or rescheduled |
| 409 | `La nueva fecha y hora son las mismas que ya tiene la citación` | nothing to move |
| 409 | messages of `assertSlotFree`, with `conflict` | busy slot |
| 409 | `<nombre>, que creó esta citación, ya tiene otra pendiente en un horario cercano`, with `conflict.type` `creator` | the creator's agenda is busy and someone else reschedules (S19) |
| 409 | `La citación se reprogramó: elimine la nueva citación para corregir su resultado` | correcting while the replacement exists |

## Tests

Real app and Postgres as `.aerie/docs/testing.md` asks, own prefixes and own cleanup, reusing the `World` shape of
`tests/citation-outcome-and-notices.test.ts`, the failing-trigger pattern of `tests/citation-domain-events.test.ts`
(R9 b, drop the trigger in `finally`) and the simultaneous-request pattern of `tests/citation-slot-check.test.ts`
(R9 c).

- **Running them.** Only with `aerie test`, which runs `tests/fast-suite.js`. It applies migration 45 when it builds
  the test databases; only R1 a applies the file again.
- **Dates.** Fixed past dates in March 2026, within one 31-day agenda range. R2 b and R7 b use today in
  `America/Guayaquil` plus two days, so midnight passing during the case changes nothing.
- **Files.** R2 c uploads through the API and checks the file under `uploads/citaciones`; cleanup erases what is left.
  That is why the new file goes in `UPLOADS_SHARED`.
- **"Changes nothing"** (R3–R5) is one shared check: the row of the original, the number of citations of the
  institution and the number of events are the same as before.
- Two citations competing for one slot at the same time are already covered by R9 of feature 108, which tests
  `assertSlotFree` itself. It is not repeated here.
- Tests check HTTP answers, rows and stored files, never the text of source files or SQL.

## Deploy

In the same deployment as features 117 (private_attachments_access) and 118 (attachments_soft_delete): until they
arrive, the file of a deleted attachment stays on disk, reachable at its public URL, with no row that names it.

Migrations 44 and 45, then backend, then frontend. The current backend works with 45 applied, but the new
backend without it fails on every citation. To go back, redeploy the previous backend and leave the migration in
place; until then, deleting an attachment with the old backend erases the file for both citations.

## Discarded alternatives

- **Change the date of the same citation**: loses the record that it was moved, which is the request (S1).
- **Close and create as two requests from the frontend**: a busy slot or a lost connection between them would leave
  the citation closed with no replacement.
- **Make whoever reschedules the creator, also when the original has an active one**: a rector who moves another
  person's citation would take it into their own agenda (S9).
- **Send the creator as `callerId`**: the message would say "Tu agenda" about another person's, and when whoever
  reschedules is limited to some courses, the creator's agenda would not be checked at all.
- **Store the link on the original (`rescheduled_to_id`)**: needs a third write, after the replacement exists.
- **Duplicate the files on disk**: a rollback would leave the copies behind, and a failed copy would half-finish the
  reschedule (S6).
- **Erase the file when the last citation that uses it drops it**: the owner decided that files are never erased (S6).
- **Add `rescheduledFromId` to every citation snapshot**: repeats a value that never changes in every event.
