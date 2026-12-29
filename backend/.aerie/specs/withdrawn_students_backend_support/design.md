# Design — Withdrawn students backend support

Conventions: controller/service split, thrown `Object.assign(new Error(msg), { status })` errors and raw
`AppDataSource.query()` per `docs/conventions.md` and `docs/architecture.md`. Nothing here changes those.

## Files

| File | Change | Covers |
|---|---|---|
| `../postgres/33_student_withdrawals_reinstate_permission.sql` | new migration | R5, R6b, P1 |
| `src/controllers/student-withdrawal.controller.ts` | revert route guard `update` → `delete` | R4 |
| `src/services/student-withdrawal.service.ts` | `withdraw` fallback `'until_withdrawal'` → `'whole_year'`; `revert` active-year check | R3, R6a |
| `src/services/student-history.service.ts` | `fetchCitationSummary`, citation timeline events, `TimelineEvent.type` adds `'citation'` | R1, R2 |
| `tests/withdrawn-students-support.test.ts` | new test file | R1–R6, P1 |
| `tests/run.sh` | add the new file to both the `tsc` list and the `node --test` list | — |
| `tests/student-withdrawals.test.ts`, `tests/withdrawn-enrollment-hiding.test.ts`, `tests/withdrawal-reasons.test.ts`, `tests/domain-events.test.ts` | update only what pins the old default or the old revert permission (see "Existing tests") | P2, P3 |

No entity change: `Citation` already maps every column used, and `stats_visibility` is not on an entity.

## Migration 33

```sql
-- ================================================================
-- Migración 33 — Permiso propio para reincorporar y visibilidad por defecto
-- ================================================================
SET search_path TO attendance, public;

BEGIN;

-- Reincorporar pasa de "update" a "delete". Quien hoy puede reincorporar
-- (can_update) conserva ese derecho.
UPDATE role_permissions
   SET can_delete = TRUE
 WHERE resource = 'student-withdrawals' AND can_update AND NOT can_delete;

-- Los retiros nuevos ocultan todo el año lectivo por defecto. Las filas
-- existentes conservan su valor.
ALTER TABLE student_withdrawals ALTER COLUMN stats_visibility SET DEFAULT 'whole_year';

COMMIT;
```

Both statements are naturally idempotent: the `UPDATE` matches nothing the second time; `SET DEFAULT` to the same
value is a no-op. No `UPDATE` touches `student_withdrawals` rows (P1). Comments in Spanish to match migrations 29/30.
No `_supabase` variant is needed (no unsupported DDL).

## Permissions (R4)

```ts
router.post('/:id/revert', requirePermission(R,'delete'), ...)
```

The PATCH and POST guards are already `update` and `create`. `requirePermission` reads the flag straight from
`role_permissions`, so no middleware change. The frontend #51 spec currently gates "Reincorporar" on `canUpdate`;
it must switch to `canDelete` (flag for the leader, not this feature's code).

## Reinstate in the current year (R3)

In `revert`, after the existing "not found", scope and "already reverted" checks, before the transaction:

```ts
const active = await AppDataSource.query(
  `SELECT 1 FROM academic_years
    WHERE id = $1 AND institution_id = $2 AND is_active AND deleted_at IS NULL`,
  [row.academic_year_id, institutionId],
);
if (!active.length) throw conflict('Solo se puede reincorporar en el año lectivo actual');
```

`row.academic_year_id` is already selected by the existing query. The check lives in the service (business rule),
not the controller. It is outside the transaction: an admin switching the active year between the check and the
`UPDATE` is not a case worth a lock.

## Default visibility (R6)

`withdraw`: `let statsVisibility: StatsVisibility = 'whole_year';`. Column default from migration 33.
`updateStatsVisibility` is untouched.

## History citations (R1, R2)

```ts
async function fetchCitationSummary(institutionId: number, enrollmentId: number, range: DateRange)
  : Promise<{ total: number; items: CitationSummaryItem[] }>

interface CitationSummaryItem {
  id: number; date: string; time: string; status: 'pending' | 'closed'; reasons: string[]; createdAt: string;
}
```

Query (same shape as `fetchAbsenceSummary`, conditions `c.enrollment_id = $1`, `c.institution_id = $2`,
`c.deleted_at IS NULL`, optional `c.date >= / <=`):

```sql
SELECT c.id, c.date::text AS date, to_char(c.time, 'HH24:MI') AS time, c.status, c.created_at AS "createdAt",
       COALESCE((SELECT json_agg(cr.name ORDER BY cr.name)
                   FROM citation_citation_reasons ccr
                   JOIN citation_reasons cr ON cr.id = ccr.citation_reason_id
                  WHERE ccr.citation_id = c.id), '[]') AS reasons
  FROM citations c
 WHERE ...
 ORDER BY c.date DESC, c.time DESC, c.id DESC
```

Reason names include soft-deleted reasons (a citation keeps the reason it was created with). No
`visibleRecordSql`/`notWithdrawnSql`: the history deliberately shows everything (S5). `getSummary` adds it to its
`Promise.all` and returns `citations` in place of `{ status: 'not_implemented' }`.

Timeline: one more query in `getTimeline` with the same conditions plus `LEFT JOIN users u ON u.id =
c.created_by_user_id LEFT JOIN roles r ON r.id = u.role_id` and `${CREATOR_SELECT}`, ordered `c.created_at ASC`.
Each row becomes:

```ts
{ type: 'citation', recordedAt: row.createdAt, occurredAt: row.date, title: 'Citación',
  description: `Citación al representante el ${monthLabel(row.date)} a las ${row.time}` +
               (row.reasons.length ? `. Motivos: ${row.reasons.join(', ')}` : ''),
  ...creatorFields(row) }
```

The existing final sort by `recordedAt` interleaves them.

## Errors

| Path | Status | Message |
|---|---|---|
| revert, enrollment year not active / no active year | 409 | `Solo se puede reincorporar en el año lectivo actual` |
| revert without `delete` flag | 403 | existing `requirePermission` message |
| everything else | unchanged | unchanged |

## Existing tests that encode the old behavior

These change because the request changes the behavior, not to make tests pass:

- Revert calls by roles built with `canUpdate` but no `canDelete` (`tests/student-withdrawals.test.ts` R5/R6
  roles at ~1275–1557, and any revert in `withdrawn-enrollment-hiding.test.ts` / `domain-events.test.ts`) must add
  `canDelete: true`. Fixtures using built-in roles get it from migration 33, so those test files must run
  migration 33 in `before()` after 29/30.
- `withdrawn-enrollment-hiding.test.ts` cases "the default is until_withdrawal" (~866), "a row inserted without the
  column gets until_withdrawal" (~880), "a withdrawal without a visibility defaults to until_withdrawal" (~897):
  move them to `whole_year` (they are superseded by R5e/R6) or delete them in favour of the new tests.
- `tests/student-withdrawals.test.ts` ~1197 event payload `statsVisibility: 'until_withdrawal'` for a body without
  the field: becomes `whole_year`.
- Any `withdrawn-enrollment-hiding` case that withdraws **without** `statsVisibility` and then expects records
  after the withdrawal date to be visible was relying on the old default: pass `statsVisibility:
  'until_withdrawal'` explicitly so the case keeps testing what its name says. The implementer audits every
  `withdraw(` call there without the field.
- Test determinism: migration 30 uses `ADD COLUMN IF NOT EXISTS`, so re-running it never resets the default;
  any file that asserts the default must run migration 33 itself.

## Discarded alternatives

- **Gate revert on `update` AND a new `delete` check only in the service.** Rejected: the request asks for
  separate flags, and `requirePermission` per route is the project's single place for that check.
- **Seed `can_delete` from `students.can_delete` (the source migration 29 used).** Rejected: an admin may have
  edited `student-withdrawals` flags since migration 29; copying `can_update` keeps exactly who can reinstate
  today, which is what "separate flags" must not take away.
- **Edit migration 29 so new rows get `can_delete`.** Rejected: migrations already applied in production are not
  edited; a new numbered file is the convention.
- **Reuse `citation.service.findByEnrollment` for the history.** Rejected: it applies `visibleRecordSql`, which
  hides a withdrawn enrollment's citations — the opposite of R1e/R2e — and returns attachments the history does
  not need.
- **Backfill existing rows to `whole_year`.** Rejected by the request ("existing rows untouched").
