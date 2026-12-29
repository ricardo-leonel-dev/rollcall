# Design — Citation outcome, notice log and quarter statistics

Follows `docs/architecture.md` and `docs/conventions.md` (thin controllers, function-module services,
zod in `src/schemas/`, enrollment lock before the record, event in the same transaction). No UI here,
so there is no "Visual direction" section.

## Files to touch

| File | Change |
|---|---|
| `../postgres/43_citation_outcome_and_notice_log.sql` | New migration (R1) |
| `src/entities/Citation.ts` | `outcome: CitationOutcome \| null` (varchar, nullable) |
| `src/entities/CitationNotice.ts` | New entity `citation_notices` |
| `src/data-source.ts` | Register `CitationNotice` |
| `src/schemas/citation.schema.ts` | `CITATION_OUTCOMES`, `citationClose`, `citationOutcomeBody`, `citationStatsQuery`, `citationCellQuery` and their types |
| `src/services/citation.service.ts` | `close` takes the outcome; new `setOutcome`, `addNotice`; lists and snapshot carry the new data |
| `src/services/citation-stats.service.ts` | New: `getStats`, `getCellCitations` |
| `src/services/domain-event.service.ts` | Add `'CitationOutcomeChanged'`, `'CitationNoticeRecorded'` to `DomainEventType` |
| `src/controllers/citation.controller.ts` | Four new routes; body validation on `/close` |
| `tests/citation-outcome-and-notices.test.ts` | New (R1–R7, P1) |
| `tests/citation-stats.test.ts` | New (R8–R11) |
| `tests/citation-domain-events.test.ts` | Expected snapshot and response key lists gain `outcome` |
| `tests/run.sh` | Both new files, in the `tsc` list and in the `node --test` list |

Estimated production code: ~350 lines (budget 400).

`log-out` rejects `../postgres/...` in `--changes`: surfaces and `--changes` list only files under
`backend/`, and the migration is named in `--closure`, as in feature 78.

## Migration 43

```sql
SET search_path TO attendance, public;
BEGIN;

ALTER TABLE citations ADD COLUMN IF NOT EXISTS outcome VARCHAR(20);
ALTER TABLE citations DROP CONSTRAINT IF EXISTS chk_citations_outcome;
ALTER TABLE citations ADD CONSTRAINT chk_citations_outcome CHECK (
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

- Header comment in Spanish, like migrations 36–42.
- `CASCADE` and `SET NULL` matter only for hard deletes; the app soft-deletes. Without them, the
  cleanup of existing test files could fail on the new foreign keys.
- No view uses the new column, so no view is recreated. No `_supabase` variant is needed.
- `event_type` is `VARCHAR(64)` without a list of values, so the new events need no migration.

## Schemas

```ts
export const CITATION_OUTCOMES = ['attended', 'no_show', 'rescheduled'] as const;
const OUTCOME_INVALID = 'outcome debe ser uno de: attended, no_show, rescheduled';
const outcome = () => z.enum(CITATION_OUTCOMES, { error: OUTCOME_INVALID });

// A client that closes without a body arrives as undefined on Express 5.
export const citationClose = z.preprocess(
  (body) => (body === undefined ? {} : body),
  z.object({ outcome: outcome().optional() }, { error: BODY_NOT_OBJECT }),
);
export const citationOutcomeBody = z.object({ outcome: outcome() }, { error: BODY_NOT_OBJECT });

export const citationStatsQuery = z.object({
  quarter_id: requiredQueryId('quarter_id', 'El trimestre es obligatorio'),
});
export const citationCellQuery = citationStatsQuery.extend({
  course_id: requiredQueryId('course_id', 'El curso es obligatorio'),
  reason_id: requiredQueryId('reason_id', 'El motivo es obligatorio'),
});
```

## Routes

| Route | Permission | Handler |
|---|---|---|
| `PUT /:id/close` | `update` | `validate({ params: idParams, body: citationClose })`, `svc.close(..., outcome ?? null)` |
| `PUT /:id/outcome` | `update` | `svc.setOutcome` |
| `POST /:id/notices` | `update` | `validate({ params: idParams })`, 201, `svc.addNotice`; the body is ignored |
| `GET /stats` | `read` | `stats.getStats` |
| `GET /stats/citations` | `read` | `stats.getCellCitations` |

The router has no `GET /:id`, so the `/stats` paths collide with nothing.

## Citation service

```ts
export async function close(institutionId: number, courseIds: number[] | null, id: number,
  closedByUserId: number | null, outcome: CitationOutcome | null = null);
export async function setOutcome(institutionId: number, courseIds: number[] | null, id: number,
  outcome: CitationOutcome, actorUserId: number | null): Promise<Citation>;
export async function addNotice(institutionId: number, courseIds: number[] | null, id: number,
  actorUserId: number | null): Promise<CitationNoticeItem>;
```

- `setOutcome` and `addNotice` start exactly like `close`: a transaction,
  `lockRecordOfEnrollment(em, Citation, { id, institutionId, deletedAt: IsNull() }, scope check)`, then
  404 `Citación no encontrada` on `null`. That gives every case of R5 with the existing order (scope
  404, then withdrawn 409) and serializes a notice against a concurrent closing.
- `setOutcome`: 409 when pending; same outcome returns the row with no write and no event; otherwise
  save and record `CitationOutcomeChanged` with `citationState` before and after.
- `addNotice`: 409 when closed; insert, read the display name, record `CitationNoticeRecorded`
  (`entityType: 'citation'`, `entityId`: the citation).
- `CitationSnapshot`, `citationState` and `citationChanged` gain `outcome`, so `CitationCreated`,
  `CitationUpdated`, `CitationClosed` and `CitationDeleted` carry it too. A delete event then keeps the
  outcome the citation had.
- `enrollmentId` in every payload is what makes `/api/audit-events?enrollment_id=` find the event; that
  filter does not change.
- Lists: `CITATION_FIELDS_SQL` and the `json_build_object` of `findRoster` add `outcome` and a
  `notices` subquery, `ORDER BY n.notified_at DESC, n.id DESC`. One shared SQL constant for the
  subquery, used by both. The name is `COALESCE(NULLIF(u.full_name, ''), u.username)` with
  `LEFT JOIN users u ON u.id = n.notified_by_user_id AND u.deleted_at IS NULL`, the same rule as
  `notifiedByName` on absences.

## Statistics service

1. Load the quarter by `id`, `institutionId` and `deletedAt IS NULL`: 404 when missing, 400 when a date
   is null. `findByIdForActiveYear` is not reused because it rejects quarters of other years (R10 f).
2. One private builder returns the `scoped` CTE and its parameters, used by both functions, so a cell
   and its list can never disagree (R11 a):

```sql
WITH scoped AS (
  SELECT c.id, c.date, c.time, c.status, c.outcome, c.enrollment_id, e.course_id, s.name AS student_name
    FROM citations c
    JOIN enrollments e ON e.id = c.enrollment_id AND e.deleted_at IS NULL
    JOIN students s    ON s.id = e.student_id    AND s.deleted_at IS NULL
    JOIN courses co    ON co.id = e.course_id    AND co.deleted_at IS NULL
   WHERE c.institution_id = $1 AND c.deleted_at IS NULL
     AND e.academic_year_id = $2 AND c.date BETWEEN $3 AND $4
     -- AND e.course_id = ANY($n)   when courseIds is not null
     AND <visibleRecordSql('c.enrollment_id', 'c.date')>
)
```

3. `getStats` runs four grouped reads over it: totals (`COUNT(*) FILTER (...)`, `notified` with
   `EXISTS` on `citation_notices`), by course, by reason, and by course and reason. The last two join
   `citation_citation_reasons`, whose `UNIQUE (citation_id, citation_reason_id)` keeps a citation from
   counting twice in a cell. Reasons are joined without the soft-delete filter (R9 f). They run in one
   `REPEATABLE READ` transaction, so totals and cells describe the same moment.
4. `getCellCitations` checks the course with `course.service.findById` (scope, institution and deleted,
   404 `Curso no encontrado`) and the reason by `id` and `institution_id` only (R11 h), then lists
   `scoped` filtered by both, `ORDER BY date DESC, time DESC, id DESC`.
5. Counts are cast with `::int`; ids and counts go through `Number(...)` as in `getUsage`.

`v_enrollments_detail` is not used: its join to `course_academic_years` can repeat an enrollment, which
would inflate counts. No new index: the reads are limited to one institution's year, served by the
existing `idx_citations_institution` and `idx_citations_enrollment`.

## Errors

| Status | Message | When |
|---|---|---|
| 409 | `La citación ya está cerrada` | close or notice on a closed citation |
| 409 | `La citación todavía no está cerrada` | outcome correction on a pending one |
| 400 | `El trimestre no tiene fecha de inicio y fin` | statistics of a quarter without dates |
| 404 | `Trimestre no encontrado`, `Curso no encontrado`, `Motivo de citación no encontrado` | statistics |

## Tests

Same style as `tests/absence-notified.test.ts` and `tests/reason-usage-counts.test.ts`: real app and
Postgres, own prefixes, own cleanup. Both new files apply migration 43 in `before()`. Apply it to the
local database before running any other citation test, because the entity now reads the new column.

- R5 runs as a table over the three routes.
- R8 builds one fixture per case and compares `totals.citations`; R11 a loops over every cell returned
  and compares its `count` with the length of its list.
- R7 f reuses the failing-trigger helper pattern of `tests/citation-domain-events.test.ts`, dropped in
  `finally`.
- Existing tests to adapt first: `tests/citation-domain-events.test.ts` pins the snapshot and the
  response keys. Also run `tests/attendance-request-validation.test.ts`,
  `tests/mutation-checks-under-lock.test.ts`, `tests/withdrawn-enrollment-hiding.test.ts` and
  `tests/reason-usage-counts.test.ts`, which close or insert citations and must pass unchanged.
- Tests check HTTP answers and database rows; none reads source files as text.

## Deploy

Migration 43, then backend, then frontend 87. To go back, redeploy the previous backend and leave the
migration in place: it only adds.

## Discarded alternatives

- **Notice as two columns on `citations`** (as `absences.notified_at`). Rejected: it keeps only the last
  notice, and the feature asks for a record (S5).
- **Read the notices from `domain_events`** instead of a table. Rejected: the audit trail is history for
  review, not a source for screens, and every count would have to search inside JSON.
- **Outcome as new values of `status`** (`attended`, `no_show`...). Rejected: the conflict check, the list
  filter and the frontend all rely on `pending`/`closed`, and closed citations without an outcome would
  still need a value.
- **Outcome only in the `CitationClosed` payload**, leaving the other events as they are. Rejected: a
  delete event would lose the outcome, and a correction would need a second snapshot shape.
- **Statistics under `/citation-reasons/usage`** with a quarter filter. Rejected: it answers one count per
  reason for the reasons screen, with different permissions and no course axis.
