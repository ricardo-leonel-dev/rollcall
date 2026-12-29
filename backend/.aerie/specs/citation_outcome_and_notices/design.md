# Design — Citation outcome and notices

Follows `docs/architecture.md` and `docs/conventions.md` (zod in `src/schemas/`, enrollment lock before the
record, event in the same transaction). No UI, so there is no "Visual direction" section.

## Files to touch

| File | Change |
|---|---|
| `../postgres/44_citation_outcome_and_notices.sql` | New migration |
| `src/entities/Citation.ts` | Export `CitationOutcome`; add `outcome` (varchar, nullable) |
| `src/entities/CitationNotice.ts` | New entity |
| `src/data-source.ts` | Register `CitationNotice` |
| `src/schemas/citation.schema.ts` | `citationOutcomeBody` and its type |
| `src/services/citation.service.ts` | Outcome in `close`, snapshot and lists; date check in `update` (R8 e); `setOutcome`, `addNotice`, `CITATION_NOTICES_SQL` |
| `src/services/citation-agenda.service.ts` | `outcome` and `notices` in `findCitations` and `AgendaCitation` |
| `src/services/student-history.service.ts` | `outcome` in the summary items and in the citation events of the timeline |
| `src/services/domain-event.service.ts` | `'CitationOutcomeChanged'`, `'CitationNoticeRecorded'` in the event types; `localDay` next to `LOCAL_TIME_ZONE` |
| `src/controllers/citation.controller.ts` | Body validation on `/close`; two new routes |
| `tests/citation-outcome-and-notices.test.ts` | New, all cases |
| `tests/citation-domain-events.test.ts` | `closeCitation` sends an outcome; pinned snapshot and the three pinned response key lists gain `outcome` |
| `tests/mutation-checks-under-lock.test.ts`, `tests/citation-slot-check.test.ts`, `tests/withdrawn-enrollment-hiding.test.ts`, `tests/attendance-request-validation.test.ts` | Their closings send an outcome ("Existing tests that close") |
| `tests/withdrawn-students-support.test.ts` | `CITATION_ITEM_KEYS` gains `outcome` |
| `tests/citation-agenda.test.ts` | `LISTING_FIELDS` and the pinned agenda keys gain `outcome` and `notices` |
| `tests/run.sh` | New file in both lists |

Estimated production code: ~220 lines. `log-out` rejects `../postgres/...` in `--changes`: name the
migration in `--closure`, and list only files under `backend/`.

## Migration 44

```sql
SET search_path TO attendance, public;
BEGIN;

ALTER TABLE citations ADD COLUMN IF NOT EXISTS outcome VARCHAR(20)
    CONSTRAINT chk_citations_outcome CHECK (
        outcome IS NULL
        OR (status = 'closed' AND outcome IN ('attended', 'no_show', 'rescheduled'))
    );

CREATE TABLE IF NOT EXISTS citation_notices (
    id                   SERIAL PRIMARY KEY,
    citation_id          INTEGER NOT NULL REFERENCES citations(id) ON DELETE CASCADE,
    notified_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    notified_by_user_id  INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_citation_notices_citation ON citation_notices(citation_id);

COMMIT;
```

- Header comment in Spanish, like migration 43. No view uses `citations`, so none is recreated.
- When the column exists, `IF NOT EXISTS` skips the whole clause with its CHECK, so the file can run twice.
- The CHECK accepts `rescheduled` for feature 111, which then needs no change here.
- `CASCADE` and `SET NULL` only matter for hard deletes, which the app does not do but test cleanups do.

## Schemas and routes

```ts
const OUTCOME_INVALID = 'outcome debe ser uno de: attended, no_show';

// Closing and correcting take the same body.
export const citationOutcomeBody = z.object(
  { outcome: z.enum(['attended', 'no_show'], { error: OUTCOME_INVALID }) },
  { error: BODY_NOT_OBJECT },
);
```

A request without a body arrives as `undefined` and gets the existing `BODY_NOT_OBJECT` message.

| Route | After `requirePermission(R, 'update')` | Answer |
|---|---|---|
| `PUT /:id/close` | `validate({ params: idParams, body: citationOutcomeBody })` | 200 `svc.close(...)` |
| `PUT /:id/outcome` | `validate({ params: idParams, body: citationOutcomeBody })` | 200 `svc.setOutcome(...)` |
| `POST /:id/notices` | `validate({ params: idParams })`; any body is ignored | 201 `svc.addNotice(...)` |

## Service

```ts
// src/entities/Citation.ts
export type CitationOutcome = 'attended' | 'no_show' | 'rescheduled';
// src/schemas/citation.schema.ts
export type ManualOutcome = z.infer<typeof citationOutcomeBody>['outcome'];
// src/services/domain-event.service.ts: the calendar day of an instant in LOCAL_TIME_ZONE
export function localDay(at: Date = new Date()): string
// src/services/citation.service.ts
export async function close(institutionId, courseIds, id, closedByUserId: number | null, outcome: ManualOutcome)
export async function setOutcome(institutionId, courseIds, id, outcome: ManualOutcome, actorUserId): Promise<Citation>
export async function addNotice(institutionId, courseIds, id, actorUserId): Promise<CitationNoticeItem>
```

- `setOutcome` and `addNotice` start exactly like `close`: one transaction and `lockRecordOfEnrollment` with
  the scope check, then 404 on `null`. That gives the R5 answers in the existing order, and a notice and a
  closing sent together run one after the other.
- **Day rule (R8).** `localDay` formats with `Intl.DateTimeFormat('en-CA', { timeZone: LOCAL_TIME_ZONE, ... })`,
  so neither the server's nor the database's zone matters. `close` and `setOutcome` share one assertion:
  409 when `current.date > localDay()`. It is a 409, like the other refusals caused by the state of the
  citation, because the body is valid.
- **Moving a closed citation (R8 e–g, S15).** In `update`, right after the check for a missing guardian and before
  the slot check, the reasons and any write: 409 when `current.outcome !== null`, `nextDate !== current.date` and
  `nextDate > localDay()`. Only closed citations have an outcome (CHECK of migration 44), so the status needs no
  test. The date is read under the existing lock, so a closing or correction sent at the same time cannot slip past.
- **Why corrections keep the day rule.** With that check, a citation with an outcome never gets a future date
  through the API; one closed without outcome can have it (R8 c, g), and `setOutcome` must refuse it until that day.
- **Order of the checks**, closing and correcting: 403, 400 (id, body), 404, 409 withdrawn, 409 already closed (closing) or
  still pending (correcting), and last the day rule.
- `setOutcome`: after those checks, the same outcome returns the row before any write; otherwise save and record
  `CitationOutcomeChanged` with `citationState` before and after.
- `addNotice`: 409 when closed; save the `CitationNotice` (`notified_at` as `@CreateDateColumn`, so the
  database sets it), read the name of the caller, record `CitationNoticeRecorded` with
  `entityType: 'citation'` and the citation as `entityId`. `enrollmentId` in the payload is what makes the
  student's audit filter find it.
- `CitationSnapshot`, `citationState` and `citationChanged` gain `outcome`, so every citation event carries it.
- **Name of the notifier (S12).** One shared SQL expression over the alias `nu`, used by `addNotice` and by the
  lists, without filtering `deleted_at`: users are soft-deleted, so the row still has the name. Do not reuse
  `notifiedByNameOf` of `absence.service.ts`, which hides deleted users, and do not change it.
- Feature 111 will set `rescheduled` in its own action. Until then no citation has it, so `setOutcome` needs
  no rule for it; 111 adds its own.

`CITATION_NOTICES_SQL` is one exported subquery over the alias `c`, used in `CITATION_FIELDS_SQL`,
`findRoster` and the agenda's `findCitations`, so the three answers cannot differ:

```sql
COALESCE((
  SELECT json_agg(json_build_object(
           'id', n.id, 'notifiedAt', n.notified_at, 'notifiedByUserId', n.notified_by_user_id,
           'notifiedByName', COALESCE(NULLIF(nu.full_name, ''), nu.username)
         ) ORDER BY n.notified_at DESC, n.id DESC)
    FROM citation_notices n
    LEFT JOIN users nu ON nu.id = n.notified_by_user_id
   WHERE n.citation_id = c.id
), '[]')
```

`notifiedAt` comes out of this JSON as `+00:00` text and out of the POST as `Z` text, like `createdAt` of
attachments today: tests compare the instant, not the text.

**Student history.** `fetchCitationSummary` gains `outcome` in its query and in `CitationSummaryItem`. The second
citations query feeds the timeline; it needs the field too, because the summary lists only the five newest.
`TimelineEvent` gains an optional `outcome`, set (also when `null`) only in `citation` events. The description
stays as it is: it tells when the citation was made, and the frontend decides how to show the outcome.

## Errors

| Status | Message | When |
|---|---|---|
| 400 | `outcome debe ser uno de: attended, no_show` | closing or correcting without an outcome or with another value |
| 400 | `El cuerpo de la solicitud debe ser un objeto JSON` | closing or correcting without a body |
| 409 | `La citación ya está cerrada` | closing or notifying a closed citation |
| 409 | `La citación todavía no está cerrada` | correcting a pending one |
| 409 | `No se puede registrar el resultado antes de la fecha de la citación` | closing or correcting before the day |
| 409 | `No se puede mover a una fecha futura una citación que ya tiene resultado` | editing a closed citation with an outcome to a date after today |

## Tests

Real app and local Postgres, own prefixes and own cleanup, as in `tests/citation-slot-check.test.ts` (it has
the migration path helper). Reuse the failing-trigger pattern of `tests/citation-domain-events.test.ts` for
R7 d and drop the trigger in `finally`.

- **Shared local database.** `before()` applies migration 44, which only adds. No test may drop a column or
  table, or change rows it did not create, outside a transaction that is rolled back. R1 a and b need
  neither: they write only their own rows.
- **Dates.** Cases that are not about the day use a fixed past date (`2026-03-10`). R8 reads today from the
  database, as `todayInGuayaquil()` of `tests/student-withdrawals.test.ts` does, and tomorrow as that day + 1.
  A citation dated today stays valid if midnight passes during the case; the cases with tomorrow read today
  again after the answer and repeat once if it changed. R8 d calls `localDay` with fixed instants, so the zone
  is checked at any hour.
- The entity reads the new column, so run the new file (it applies the migration) before any other test.
- Tests check HTTP answers and rows, never the text of source files.

### Existing tests that close

All send no outcome today. All their citations are dated 2026-03-05 to 2026-07-10, in the past, so **none needs a
date change** for R8. No test calls the service directly. The only test that moves a closed citation
(`citation-slot-check`, R7 g) inserts it without outcome, so the new check in `update` does not affect it.

| File | Closing | Change |
|---|---|---|
| `citation-domain-events` | helper `closeCitation` (record, already closed, not found, failing event, shape) | send `attended`; the pinned `after` of the closing has that outcome, every other snapshot `null` |
| `mutation-checks-under-lock` | helper `closeCitation`, and the closing entries of `mutations` and `scopedCases` | send `attended` in the three places |
| `citation-slot-check` | P2, body `{}` | send `attended` |
| `withdrawn-enrollment-hiding` | closing on a withdrawn enrollment, no body, expects 409 | send `attended`, or it gets 400 |
| `attendance-request-validation` | closing of `99999999`, no body, expects 404 | send `attended`, or it gets 400 |
| `attendance-request-validation` | closing with invalid ids, no body | still passes (the id issue comes first); send `attended` so that only the id is wrong |

## Deploy

Everything goes in one deploy: migration 44, then backend, then frontend with feature 86. The current backend
works with the migration applied, but the new backend without it fails on every citation. **The current frontend
sends `{}` when closing, so it cannot close citations against this backend until feature 86 ships.** To go back,
redeploy the previous backend and frontend and leave the migration in place.

## Discarded alternatives

- **Notice as two columns on `citations`** (as `absences.notified_at`): keeps only the last notice (S7).
- **Read the notices from `domain_events`**: the audit trail is for review; every list would search in JSON.
- **Outcome as new `status` values**: the slot check, the list filter and the frontend rely on
  `pending`/`closed`, and closed citations without outcome would still need a value.
- **Outcome through `PUT /:id`**: that route edits pending and closed citations alike and would mix two
  audit events in one request.
- **Optional outcome when closing**: only helps the current frontend, which ships together, and leaves closed
  citations without outcome.
- **Day rule as a database CHECK**: it would depend on the current time, and could not answer with a clear message.
- **Let a closed citation with an outcome move to a future date** (S15 as first proposed): it would show
  "asistió" for a day that has not come, and could not be corrected until then.
- **Clear the outcome when it moves to a future date**: an outcome cannot be removed (S5).
