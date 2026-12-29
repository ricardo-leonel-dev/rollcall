# Design — Hide withdrawn enrollments and make them read-only

Conventions: layers, thrown-error shape (`Object.assign(new Error(msg), { status })`), explicit
`institutionId`/`courseIds` parameters, raw `AppDataSource.query` from `docs/architecture.md`; naming from
`docs/conventions.md`. The predicate and index come from `specs/student_withdrawal_records/design.md`
("Model"): an enrollment is withdrawn iff `EXISTS (SELECT 1 FROM student_withdrawals w WHERE
w.enrollment_id = e.id AND w.reverted_at IS NULL)`, probed through
`uq_student_withdrawals_active_enrollment`.

## Migration (R9a)

New `../postgres/30_student_withdrawals_stats_visibility.sql` (next free number after `29_student_withdrawals.sql`),
same header/`SET search_path TO attendance, public;`/`BEGIN … COMMIT` shape as 29:

```sql
ALTER TABLE student_withdrawals
    ADD COLUMN IF NOT EXISTS stats_visibility VARCHAR(20) NOT NULL DEFAULT 'until_withdrawal';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_student_withdrawals_stats_visibility') THEN
    ALTER TABLE student_withdrawals ADD CONSTRAINT chk_student_withdrawals_stats_visibility
      CHECK (stats_visibility IN ('until_withdrawal', 'until_quarter_start', 'whole_year'));
  END IF;
END $$;
```

`ADD COLUMN … NOT NULL DEFAULT` fills every existing #22 row with `until_withdrawal` (the backfill); the
guarded `ADD CONSTRAINT` keeps the script re-runnable (precedent: `03_multi_tenant.sql`). No index: the column
is read only inside the per-enrollment probe that already uses `uq_student_withdrawals_active_enrollment`.
Plain DDL, so no `_supabase` variant. The file is outside `backend/`; per the known harness gap with
`../postgres` in `--changes`, the implementer names it in `--closure`.

## Shared helper

New `src/services/enrollment-withdrawal.ts` (a plain helper module, no controller pair — same shape as
`domain-event.service.ts`'s helpers; it imports only `data-source`, so no import cycle):

```ts
export const STATS_VISIBILITY_VALUES = ['until_withdrawal', 'until_quarter_start', 'whole_year'] as const;
export type StatsVisibility = typeof STATS_VISIBILITY_VALUES[number];
export function isStatsVisibility(v: unknown): v is StatsVisibility;

// Whole enrollment excluded (rosters R1, R4, R7, read-only R5): "NOT withdrawn".
export function notWithdrawnSql(alias: string, idColumn = 'id'): string;
//  -> `NOT EXISTS (SELECT 1 FROM student_withdrawals w_ WHERE w_.enrollment_id = ${alias}.${idColumn} AND w_.reverted_at IS NULL)`

// Record-level window (R2, R3, R8): true when the enrollment is not withdrawn, or the record date is inside the window.
export function visibleRecordSql(enrollmentIdExpr: string, dateExpr: string): string;

export const ENROLLMENT_WITHDRAWN_MESSAGE = 'La matrícula está retirada';
export async function assertEnrollmentNotWithdrawn(enrollmentId: number, em?: EntityManager): Promise<void>;
```

`visibleRecordSql` expands to (the only place the R8 rule is written):

```sql
NOT EXISTS (
  SELECT 1 FROM student_withdrawals w_
  JOIN enrollments e_ ON e_.id = w_.enrollment_id
  WHERE w_.enrollment_id = ${enrollmentIdExpr} AND w_.reverted_at IS NULL
    AND (w_.stats_visibility = 'whole_year'
         OR COALESCE(${dateExpr} > CASE w_.stats_visibility
              WHEN 'until_quarter_start' THEN COALESCE((
                SELECT q_.start_date - 1 FROM quarters q_
                 WHERE q_.academic_year_id = e_.academic_year_id AND q_.deleted_at IS NULL
                   AND q_.start_date <= w_.withdrawal_date AND q_.end_date >= w_.withdrawal_date
                 ORDER BY q_.start_date ASC LIMIT 1), w_.withdrawal_date)
              ELSE w_.withdrawal_date END, TRUE)))
```

- `COALESCE(..., TRUE)` makes a NULL record date count as "outside" (defensive; no caller passes a nullable
  date after the S17 rework).
- The inner `COALESCE(quarter_start - 1, withdrawal_date)` is the S16 fallback; `ORDER BY start_date ASC` is S15.
- Computed per request, never stored (S14).
- Justifications have no `dateExpr` of their own: they are filtered link by link (next section).

Parameters stay positional in each caller; the fragments take only aliases/column expressions, never user input.

## Justifications: link-level filtering (R2b–b4, R3a2, S17, S22, S23)

All of it lives in `justification.service.ts` `findAll`, the only justification read, and reuses
`visibleRecordSql` with the justification's enrollment and the linked absence's date — no new rule is written:

```sql
-- the justification's enrollment is the one whose withdrawal decides (j.enrollment_id), the date is the link's
${visibleRecordSql('j.enrollment_id', 'a.date')}
```

1. **Row filter** (hides S17's "all after the cutoff / none" case), added to `WHERE`:
   ```sql
   AND EXISTS (SELECT 1 FROM justification_absences jv
               JOIN absences av ON av.id = jv.absence_id
               WHERE jv.justification_id = j.id AND av.deleted_at IS NULL
                 AND ${visibleRecordSql('j.enrollment_id', 'av.date')})
   ```
   Guarded so non-withdrawn enrollments keep today's rows: the condition is
   `(${notWithdrawnSql('j', 'enrollment_id')} OR EXISTS (...))` — a non-withdrawn justification with only a
   soft-deleted link is still listed as today (R2d2).
2. **`absenceIds`**: its subquery now joins `absences a ON a.id = ja.absence_id` and adds
   `AND ${visibleRecordSql('j.enrollment_id', 'a.date')}`; no `deleted_at` filter (S22, same as today).
3. **`absenceDates`**: same predicate added to its existing `WHERE`.
4. **`date_from`/`date_to` `EXISTS`** (`dateFilter`): adds the same predicate on its `a`, so the range test only
   sees visible links (S22, R2b4).

For a non-withdrawn enrollment `visibleRecordSql` is always true, so (2)–(4) are no-ops and the response is
byte-for-byte today's. Attachments, `reason` and the other columns are not filtered. Writes are untouched
(R5: still 409 through `assertEnrollmentNotWithdrawn`).

**Figures (S23).** No change beyond what R3 already adds: dashboard and report count absences filtered by
`visibleRecordSql('a.enrollment_id','a.date')`, and "justified" is `EXISTS justification_absences` on that
visible absence. A visible justified absence makes its justification pass filter (1) and appear in its
arrays (2)/(3), so the counts and the lists agree without touching the `justified` expressions.

## Files to touch

All under `src/`, plus `tests/` and the migration above:

| File | Change | Req |
|---|---|---|
| `services/enrollment-withdrawal.ts` | new, above | R1–R8 |
| `services/enrollment.service.ts` | `findAll`: add `AND ${notWithdrawnSql('v_enrollments_detail','enrollment_id')}`; replace `ROW_NUMBER() OVER (...)` with `roster_number AS "rosterNumber"`; `ORDER BY academic_year_id DESC, course, roster_number NULLS LAST, full_name`. `update`/`remove`: `assertEnrollmentNotWithdrawn(id)` after `findById` | R1, R5g |
| `services/citation.service.ts` | `findRoster`: `notWithdrawnSql('v','enrollment_id')` (unchanged `ORDER BY v.roster_number`); `findByEnrollment`: add `visibleRecordSql('c.enrollment_id','c.date')`; `create`, `update`, `close`, `remove`, `addAttachments`, `removeAttachment`: assert on `c.enrollmentId` / `data.enrollmentId` right after scope check | R1b, R2c, R5e–f |
| `services/absence.service.ts` | `findAll`: add `visibleRecordSql('a.enrollment_id','a.date')`; `createRange`: assert after `assertEnrollmentInScope`; `update`/`remove`: assert on `a.enrollmentId` after `findById` | R2a, R5a–b |
| `services/justification.service.ts` | `findAll`: row filter, `absenceIds`/`absenceDates` link filter and visible-only `dateFilter` (section "Justifications: link-level filtering"); `create`: assert after scope check; `update`/`remove`/`addAttachments`/`removeAttachment`: assert on `j.enrollmentId` | R2b–b4, R5c–d |
| `services/dashboard.service.ts` | `getSummary`: push `visibleRecordSql('a.enrollment_id','a.date')` to the shared `filters` array (all four queries) and add `AND ${visibleRecordSql('a2.enrollment_id','a2.date')}` to the `topStudents.breakdown` subquery | R3a |
| `services/reports.service.ts` | `getStudentSummary`: add `AND ${visibleRecordSql('a.enrollment_id','a.date')}` to the `LEFT JOIN absences` condition (counts); add to `WHERE` an exclusion of the enrollment when it is withdrawn and either `whole_year` or `$4 > last visible day` — written as `visibleRecordSql('m.id', '$4::date')` (the report's `date_from` as the record date) | R3b–c |
| `services/ai.service.ts` | `fetchEnrollments`: add `AND notWithdrawnSql('e','id')` | R4 |
| `services/student.service.ts` | `findAll(institutionId, courseIds, search?, academicYearId?)` (below) | R7 |
| `controllers/student.controller.ts` | parse `academic_year_id`, validate, pass through | R7 |
| `services/student-withdrawal.service.ts` | `WithdrawalItem.statsVisibility`; `fetchItems` selects `w.stats_visibility`; `WithdrawalSnapshot.statsVisibility` + `snapshotOf`; `withdraw` validates/stores `data.statsVisibility`; new `updateStatsVisibility` (below) | R9, R10 |
| `controllers/student-withdrawal.controller.ts` | `router.patch('/:id', requirePermission(R,'update'), …)` | R10 |
| `services/domain-event.service.ts` | add `'WithdrawalVisibilityChanged'` to `DomainEventType` | R10a |

Not touched: `student-history.service.ts` (P2), `import.service.ts`, `export.service.ts`, `institution.service.ts`,
cascade functions in `enrollment.service.ts` (`cascadeSoftDeleteEnrollment`, P3), the view
`v_enrollments_detail`, the stored `enrollments.roster_number` values and `nextRosterNumber`-style allocation.

## Roster number (R1c–d)

`v_enrollments_detail` already exposes `roster_number`; `findAll` returns it as is. The withdrawn filter goes
in the `WHERE`, so a withdrawn number simply disappears (gap, S12). NULLs are returned as `null` and sorted
after numbered rows by `full_name` (S13), matching `reports.service.ts`. The response shape (`rosterNumber`)
is unchanged; only its value source changes, so the frontend needs no change to display it.

## `statsVisibility` on #22's endpoints (R9, R10)

`withdraw`: after the existing `notes` validation, `data.statsVisibility === undefined` → `'until_withdrawal'`;
otherwise `isStatsVisibility(...)` or throw 400 `statsVisibility inválido` (before any insert, so no row and no
event). The `INSERT` gains the column.

```ts
export async function updateStatsVisibility(
  institutionId: number, courseIds: number[] | null, actorUserId: number | null,
  id: number, data: { statsVisibility?: unknown },
): Promise<WithdrawalItem>
```

Same lookup as `revert` (selects `w.stats_visibility` too): non-positive id / missing / other tenant / out of
course scope → 404 `Retiro no encontrado`; `reverted_at` set → 409 `El retiro ya fue revertido`; invalid or
missing value → 400 `statsVisibility inválido` (order R10h). Equal to the current value → return the item, no
transaction, no event. Otherwise one transaction: `UPDATE student_withdrawals SET stats_visibility = $2 WHERE id
= $1 AND reverted_at IS NULL RETURNING id` (no row → 409, covering a concurrent revert) and
`recordEvents(em, [{ eventType: 'WithdrawalVisibilityChanged', entityType: 'student_withdrawal', entityId: id,
actorUserId, payload: { before, after: { ...before, statsVisibility } } }])`. Response via `fetchItems` like
`revert`. Other body fields are never read (S20).

## Guard placement and error order (R5)

Every write already resolves its enrollment through `assertEnrollmentInScope` / `findById` / `findOwned`,
which throw 404 for foreign-institution or out-of-scope rows. The assert is added **after** that call so the
order is 404 → 409 → payload validation (S4, R5h). Where a service resolves the enrollment only through
the record (`absence.update`, `justification.update`, `citation.close`, ...), the assert reads
`record.enrollmentId`; no extra join is needed. The assert ignores `stats_visibility` and the record date: a
record still visible inside the window is read-only too. Writes that open a transaction (`absence.remove`,
`justification.create/remove`) assert *before* `AppDataSource.transaction`, so nothing is written and no
domain event is emitted (R5i); file-upload routes run multer before the service, so the 409 path must also
remove the already-stored upload: `addAttachments` for justifications and citations deletes
`files[].path` with `fs.unlink` before rethrowing (the existing pattern in `removeAttachment` ignores unlink errors).

The check is a plain read, not `SELECT ... FOR SHARE`: a withdrawal landing between the check and the
write leaves the write visible once and consistent (it's not a financial invariant), and #22's own
withdraw/revert transactions don't lock the enrollment either.

## `GET /api/students` (R7)

```ts
export async function findAll(institutionId: number, courseIds: number[] | null,
                              search?: string, academicYearId?: number): Promise<Student[]>
```

- Controller: `academic_year_id` absent/empty → `undefined`; otherwise `Number(raw)`; non-integer or `<= 0` →
  throw `Object.assign(new Error('academic_year_id inválido'), { status: 400 })`.
- Service: when `academicYearId` is given, first `SELECT 1 FROM academic_years WHERE id=$1 AND institution_id=$2
  AND deleted_at IS NULL` → none → 404 `Academic year not found` (matches `enrollment.service` wording).
- Both filters are one `EXISTS` subquery on `enrollments` built from the active conditions:
  `e.student_id = s.id AND e.deleted_at IS NULL AND notWithdrawn(e)` plus, as applicable,
  `e.academic_year_id = :ay` and `e.course_id = ANY(:courseIds)`. With neither a year nor a course scope the
  subquery is omitted, which keeps case (a) (students with no enrollments or only withdrawn ones stay listed).
- Query-builder style stays as today (`createQueryBuilder('s')`); the fragment is passed as raw SQL with named params.

`GET /:id`-style paths (`findById`, `assertStudentInScope`, `update`, `remove`) are unchanged (S8, P3).

## Error paths

| Condition | Status / message |
|---|---|
| write on a withdrawn enrollment | 409 `La matrícula está retirada` |
| enrollment/record out of scope or other tenant | 404 (unchanged, runs first) |
| `academic_year_id` not a positive integer | 400 `academic_year_id inválido` |
| `academic_year_id` not found in the institution | 404 `Academic year not found` |
| `statsVisibility` invalid on `POST`/`PATCH`, or missing on `PATCH` | 400 `statsVisibility inválido` |
| `PATCH` on missing/foreign/out-of-scope withdrawal | 404 `Retiro no encontrado` |
| `PATCH` on reverted withdrawal | 409 `El retiro ya fue revertido` |

## Tests

New `tests/withdrawn-enrollment-hiding.test.ts` in the style of `tests/student-withdrawals.test.ts`
(same Express harness, `createTestUser`, prefixes `__test_weh_*`), added to both lists in `tests/run.sh`. One
table-driven test per rule (R1–R10) plus one test each for P1–P3. Seeds are created through the
repositories/`POST /api/student-withdrawals` so the withdrawn state comes from #22's own path, not a
hand-written row; the fixture academic year has three dated quarters (inserted directly into `quarters`) and
absences/justifications/citations on both sides of each cutoff (the day of, the day after, the day before a
quarter start). The R10 and R9 cases on #22's endpoints may extend `tests/student-withdrawals.test.ts` instead
when they reuse its fixtures; R9a (migration) is checked by a `information_schema.columns` / `pg_constraint`
query plus the default on an insert without the column.

Acceptance evidence grouping (docs/specs.md "Coverage granularity"): R1+R6a share the roster fixture,
R2+R3+R8 share the absences/justifications/citations fixture; each id is still asserted explicitly in its own
`it`/subtest.

## Discarded alternatives

- **Show a justification whole, dated by its earliest linked absence** (the previous S17). Rejected by Ricardo:
  a justification spanning the cutoff would list absences that `GET /api/absences` and the figures hide, so
  the justification screen and the counts would disagree about the same enrollment.
- **Hide a justification if any of its linked absences is after the cutoff.** Rejected: it would also hide
  the absences before the cutoff that the justification legitimately covers, so those would show as
  justified in `GET /api/absences`/`isJustified` and in `justifiedCount` with no visible justification behind them.
- **Boolean `include_in_stats` (or `hide_all`) instead of `stats_visibility`.** Rejected: the user needs three
  states (until withdrawal, until the withdrawal quarter's start, whole year); two booleans would allow
  meaningless combinations, and a VARCHAR + CHECK keeps the value readable in SQL and in the audit payloads
  (same choice as `citations.status`). A Postgres `ENUM` was not used because adding a value later needs
  `ALTER TYPE`, which the project has no precedent for.
- **Store the computed cutoff date on the withdrawal row.** Rejected: quarter dates are editable after the
  withdrawal, and a stored date would silently diverge from the quarter it was derived from (S14); the
  computation is a cheap correlated lookup on the already-probed withdrawal row.
- **A SQL view/function (`v_active_withdrawal_cutoffs`) for the window.** Rejected for now: a TS fragment keeps
  the rule (and the S16 fallback) in one reviewable place without a second DDL object to keep in sync; it can
  move to SQL if the excel-service follow-up needs the same rule.
- **Keep the computed `ROW_NUMBER()` in `GET /api/enrollments`.** Rejected: the citations roster and the student
  report already show the stored `roster_number`, so the same student would have two different numbers across
  screens, and hiding a withdrawn enrollment would renumber everyone after it.
- **Add `NOT withdrawn` to `v_enrollments_detail`.** Rejected: the view feeds `student-history.service`
  (`getEnrollmentDetail`), which must keep answering for withdrawn enrollments (P2, #22 S12), and a
  `DROP VIEW`/`CREATE VIEW` migration (precedent: `03_multi_tenant.sql`) would add deployment risk to every
  reader. Filtering at each reader keeps the exemptions explicit.
- **Denormalize `enrollments.is_withdrawn` (flag or `withdrawn_at`).** Rejected: #22 S1 chose a single
  source of truth with an index; a flag would need to be kept in sync with revert and with the import,
  and `drop_enrollment_is_enrolled` (#27) exists precisely to remove a legacy flag of this kind.
- **Express middleware that blocks writes by route and `enrollmentId` param.** Rejected: the enrollment is
  in the body for creates and behind the record id for updates/deletes, so each service would be
  re-queried anyway; the check belongs where the enrollment is already loaded and keeps the 404 → 409 order.
- **404 instead of 409 for writes**, hiding withdrawn data completely. Rejected: the user's brief is
  "read-only (409)", and a 404 would be misleading for a record that still exists and is readable
  through student history.
- **Hide in `GET /api/students` by default (current year).** Rejected: the request asks the filter
  "considerando institución y año lectivo", i.e. an explicit year; defaulting to the active year would
  silently change every existing caller of the list (e.g. the enrollment dialogs that need all students).
