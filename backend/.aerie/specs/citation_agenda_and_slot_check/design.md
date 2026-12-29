# Design — Citation agenda and slot check

Follows `docs/architecture.md` (thin controller, function services) and `docs/conventions.md` "Request
Validation" and "Transactions and Locking". Estimated production code: about 350 lines.

## Files

| File | Change |
|---|---|
| `../postgres/43_citation_agenda_slot.sql` | New migration (R1) |
| `src/services/citation-slot.ts` | New: slot length, blocker SQL, lock and `assertSlotFree` (R2–R9, R13) |
| `src/services/citation-agenda.service.ts` | New: agenda and busy hours (R10, R11, R14) |
| `src/services/citation.service.ts` | `create`/`update` call `assertSlotFree`; `assertNoGuardianConflict` goes away; `attachmentUrl` is exported |
| `src/schemas/citation.schema.ts` | `citationAgendaQuery`, `citationSettingsUpdate` and their types |
| `src/controllers/citation.controller.ts` | Three routes |
| `docs/conventions.md` | The slot lock in "Transactions and Locking" |
| `tests/citation-slot-check.test.ts`, `tests/citation-agenda.test.ts` | New; both go in the two lists of `tests/run.sh` |
| `tests/mutation-checks-under-lock.test.ts` | Two tests adapted, see "Existing tests" |

`src/entities/Institution.ts` does not change: mapping the column would add it to every
`/api/institutions` response (P3). It is read and written with raw SQL in `citation-slot.ts` only.

## Migration 43

```sql
SET search_path TO attendance, public;
BEGIN;
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS citation_slot_minutes SMALLINT NOT NULL DEFAULT 30
  CONSTRAINT chk_institutions_citation_slot_minutes
  CHECK (citation_slot_minutes IN (10, 15, 20, 30, 45, 60));
CREATE INDEX IF NOT EXISTS idx_citations_institution_date
  ON citations(institution_id, date) WHERE deleted_at IS NULL;
COMMIT;
```

Header comment in Spanish, like migrations 36–42. `idx_citations_guardian_date` already serves the
guardian lookup. The file lives outside `backend/`: `log-out --changes` lists only files of `backend/`
and the migration is named in `--closure`, as in feature 78.

## `src/services/citation-slot.ts`

```ts
export const SLOT_MINUTES = [10, 15, 20, 30, 45, 60] as const;

export async function getSlotMinutes(institutionId: number, em?: EntityManager): Promise<number>;
export async function updateSlotMinutes(institutionId: number, slotMinutes: number): Promise<number>;

export interface SlotRequest {
  institutionId: number;
  courseIds: number[] | null;   // the caller's scope
  callerId: number | null;
  enrollmentId: number;         // gives the course and the year being cited
  guardianId: number;
  date: string;
  time: string;
  excludeId?: number;           // the citation being moved
}

// Locks the date for the institution and throws the 409 when the slot is busy.
export async function assertSlotFree(em: EntityManager, slot: SlotRequest): Promise<void>;
```

- `getSlotMinutes` and `updateSlotMinutes` answer 404 `Institución no encontrada` when no row matches.
  The update also sets `updated_at`.
- **Blocker** (one SQL fragment, shared with the agenda so that `blocks`, `guardianBusy`,
  `inspectorBusy` and the check cannot drift apart): `c.deleted_at IS NULL AND c.status = 'pending'` plus
  `notWithdrawnSql('c', 'enrollment_id')`.
- **Active year** (shared fragment): `(SELECT ay.id FROM academic_years ay WHERE ay.institution_id =
  c.institution_id AND ay.is_active AND ay.deleted_at IS NULL)`. `uq_one_active_year_per_institution`
  guarantees at most one; without one it is NULL and every comparison with it matches nothing (S26).
- **Caller's agenda** (shared fragment): `v.academic_year_id = <active year>` and, when `courseIds` is an
  array, `v.course_id = ANY($n)`;
  `c.created_by_user_id = $n` when it is null. A null creator never matches; a null `callerId` with null
  `courseIds` matches nothing.
- **Another inspector's agenda** (shared fragment; `$course` is the course being cited):

  ```sql
  v.academic_year_id = <active year>
  AND EXISTS (
    SELECT 1
    FROM   user_courses cited
    JOIN   users u             ON u.id = cited.user_id AND u.institution_id = c.institution_id
                              AND u.is_active AND u.deleted_at IS NULL
    JOIN   role_permissions rp ON rp.role_id = u.role_id AND rp.resource = 'citaciones' AND rp.can_create
    JOIN   user_courses busy   ON busy.user_id = cited.user_id
                              AND busy.academic_year_id = cited.academic_year_id
    WHERE  cited.course_id = $course AND cited.academic_year_id = v.academic_year_id
      AND  busy.course_id = v.course_id
      AND  u.id IS DISTINCT FROM $callerId)
  ```

  It starts from the cited course, so it never chains to users who only share some other course. Users
  without assignments have no `user_courses` rows and superadmins have no institution, so neither counts.
  `EXISTS` keeps a citation shared by two inspectors from appearing twice.
- **Clash**: `c.date = $d AND ABS(EXTRACT(EPOCH FROM (c.time - $t::time))) < $slot * 60`. Date and time
  have no time zone. Citations on two dates never clash, so 23:50 and 00:05 are free.

`assertSlotFree` steps:

1. `SELECT pg_advisory_xact_lock($1::int, $2::date - DATE '2000-01-01')` with institution and date.
2. `getSlotMinutes(institutionId, em)`.
3. Guardian lookup, institution-wide: `c.guardian_id = $g`, no course filter.
4. Read the enrollment's course and year with `em`. When the year is not the active one, stop here (S25).
5. Caller's agenda lookup.
6. Other inspectors' lookup.

The order of steps 3, 5 and 6 is the precedence of R8. A citation that is in both the caller's agenda and
another inspector's is reported as `agenda`; so for a scoped caller an `inspector` conflict is always in a
course they cannot access and never carries detail.

The three lookups filter by `c.institution_id`, leave out `excludeId`, join `v_enrollments_detail` for student
and course and `guardians` on `c.guardian_id` for name and phone, order by time and id, and take one row.
The first that finds a row throws through one helper, which builds `conflict` (R8) with
`courseIds === null || courseIds.includes(row.courseId)` deciding the detail. `guardians` is a LEFT JOIN:
a historical citation without guardian still blocks an agenda.

`errorMiddleware` already forwards `conflict`, so the discriminator goes inside it and the middleware does
not change. The current dialog reads `error` as the banner title and only shows the fields that arrive.

## Concurrency

The two citations that compete can belong to different enrollments, users and guardians, so no existing
row lock covers them. With the other inspectors' agendas, two callers without a course in common can also
compete, through a third inspector assigned to both courses (R9 e). Every check compares citations of one
institution and one date, so one lock per institution and date covers all three;
creating a citation takes milliseconds, so the wait does not matter.

- The lock is taken **before** the three lookups. In READ COMMITTED each statement sees what was committed
  before it started, so the one that waited sees the winner's citation. The active year, the assignments
  and the permissions are read after the lock too, without locking their rows.
- **Order: enrollment, then citation, then the date lock**, and no enrollment or citation is locked after
  it. This extends the order in `docs/conventions.md` and avoids deadlocks with withdrawals and deletes.
- A move locks only the new date: leaving a slot can only free it. A transaction that ever needs two dates
  takes them in ascending order.
- It is transaction-scoped: it is released on commit or rollback and works with a transaction pooler.
- No other code uses advisory locks. A future use must choose keys that do not collide.
- It does not cover changing the course of an enrollment, reverting a withdrawal, assigning courses to a
  user, changing a role's permissions or activating another year. Those can leave an
  overlap, which then behaves as an existing one (S4).

## `create` and `update`

- `create`: replaces `assertNoGuardianConflict` with `assertSlotFree`, in the same place (after the
  enrollment lock and the missing-guardian 400). `callerId` is `createdByUserId`; `enrollmentId` is
  the one being cited.
- `update`: after locking the row, compute `nextDate`/`nextTime`. Call `assertSlotFree` only when the
  citation is pending and either value differs from the locked row. Compare times padded to `HH:MM:SS`.
  `callerId` is `actorUserId`; `excludeId` is the citation and `enrollmentId` its enrollment.
- The frontend always sends date and time when editing, so checking for the presence of the fields is not
  enough (R7 e).

Feature 80 will call `assertSlotFree(em, ...)` inside its own transaction, after its enrollment and
citation locks. It must take migration 44.

## Agenda

```ts
export async function findAgenda(
  institutionId: number, courseIds: number[] | null, callerId: number | null, query: CitationAgendaQuery,
): Promise<{ slotMinutes: number; citations: AgendaCitation[]; guardianBusy: BusyHour[] | null; inspectorBusy: BusyHour[] | null }>;
```

- With `enrollment_id`, `assertEnrollmentInScope` from `src/services/enrollment-scope.ts` runs first. The
  guardian is the enrollment's current one, the same `create` would use.
- `citations`: one query over `citations` joined to `v_enrollments_detail`, LEFT JOIN `guardians` on
  `c.guardian_id`, filtered by institution, range, active year, `deleted_at IS NULL`, `visibleRecordSql('c.enrollment_id',
  'c.date')` and, for a scoped caller, `v.course_id = ANY(...)`. `date` and `time` are cast to text.
- `blocks` is `COALESCE(<blocker> AND <caller's agenda>, FALSE)`.
- `reasons` is a `json_agg` ordered by severity (high, medium, low) and name; `severity` is that of the
  first one. Attachments use the fields and order of `CITATION_FIELDS_SQL`, with the exported `attachmentUrl`.
- `guardianBusy`: the blocker fragment with `c.guardian_id`. The query returns the course only to decide
  `citationId`; the course does not leave the service. It is not limited to the active year (S28).
- `inspectorBusy`: the blocker fragment with the other-inspectors fragment for the enrollment's course, and
  the same `citationId` rule; `[]` when the enrollment is not of the active year. It includes the citations
  that `blocks` or `guardianBusy` already mark: the client marks an hour as "Ocupado" when any of the three
  does, less than `slotMinutes` apart.

A citation being edited can appear in `guardianBusy` and `inspectorBusy` with its own id, so the client can leave it out.

## Routes

```ts
router.get('/agenda',   requirePermission(R,'read'), validate({ query: citationAgendaQuery }), ...);
router.get('/settings', requirePermission(R,'read'), ...);
router.put('/settings', requirePermission('citation-reasons','update'), validate({ body: citationSettingsUpdate }), ...);
```

`PUT /settings` is declared **before** `PUT /:id`; otherwise it would answer 400 for an invalid id.

`citationAgendaQuery` uses `requiredQueryDate` and `optionalQueryId`, with the order and span rules of
`nonSchoolDayListQuery`. Its `daysBetween` moves to `common.schema.ts` and is imported by both schemas.
`slotMinutes` is a JSON number; `"30"` is refused.

## Errors

| Status | Message | When |
|---|---|---|
| 409 | `Ya existe una citación pendiente para este representante en un horario cercano` | guardian busy (text unchanged) |
| 409 | `Tu agenda ya tiene una citación pendiente en un horario cercano` | caller's agenda busy |
| 409 | `Otro inspector de este curso ya tiene una citación pendiente en un horario cercano` | another inspector of the course busy |
| 404 | `Institución no encontrada`, `Matrícula no encontrada` | settings and agenda |
| 400 | texts in R3 and R12 | validation |

## Tests

Real app and Postgres, own prefixes and own cleanup, as in `tests/citation-domain-events.test.ts`. Tests
check HTTP answers and database rows; none reads source files as text. Both new files apply migration 43
in `before()`, as `tests/absence-notified.test.ts` does with 42.

- **File A**, `tests/citation-slot-check.test.ts`: R1–R9, R13 and P3. R4, R5, R6 and R13 are tables with one
  institution per row. Scoped callers are `inspector general` users with rows in `user_courses` for the
  active year; the same role without rows sees every course.
  R13 f uses a role of its own without `citaciones` create, not a changed permission of a shared role.
- **File B**, `tests/citation-agenda.test.ts`: R10–R12, R14 and P1.
- R1 d and any test that runs the migration restore the value they change.
- R9 must be deterministic, not two loose requests: hold `LOCK TABLE domain_events IN SHARE MODE` from
  another session, send the first request until it waits at its event, send the second until it waits too,
  release, and compare both answers. Without the lock both would reach their event and succeed. The holder
  is released in `finally`. The pattern is in `tests/mutation-checks-under-lock.test.ts`.
- R10 i compares `blocks` with a real attempt to cite another guardian at that time.
- R10 i cites in a course with no other inspector, so that R13 does not interfere.
- R11 b and R14 b search the serialized response for the names that must not appear.
- R14 compares `inspectorBusy` with a real attempt to cite in that course at those times.

### Existing tests

Two tests of `tests/mutation-checks-under-lock.test.ts` expect a 409 on an edit that sends only
observations. R7 replaces that behavior, so they change and keep what they prove (the check runs after
the lock and with the locked row):

- "an edit is rejected when the guardian conflict appears while it waits for the row lock": the edit moves
  the citation to `OTHER_DATE`/`OTHER_TIME`, and the conflict is created there.
- "the guardian conflict of an edit is looked up with the date and hour of the locked row": the other
  session changes only the date to `OTHER_DATE`, and the edit sends only `time: OTHER_TIME`.

P2 is covered by `tests/citation-domain-events.test.ts` unchanged, plus a case in File A that closes and
deletes a clashing citation. Also run `tests/withdrawn-enrollment-hiding.test.ts`,
`tests/attendance-request-validation.test.ts` and `tests/non-school-days.test.ts` (it uses `daysBetween`).

## Deploy

Migration 43, then backend, then frontend. To go back, redeploy the previous backend and leave the
migration: it only adds.

## Discarded alternatives

- **Database exclusion constraint** (`EXCLUDE USING gist` over guardian and time range). Rejected: it
  covers the guardian but not the agendas, which depend on `user_courses`, roles and the active year; the range would have to
  store the slot length on every row; and it could not be created over citations that already clash.
- **Locks per guardian and per user.** Rejected: a request would have to lock the guardian, the caller and
  every inspector whose agenda holds the course, a list that can change between reading and locking it, and
  in a fixed order to avoid deadlocks.
- **Locks per course.** Rejected: two different courses compete when one inspector has both (R9 e).
- **Checking only the agenda of whoever cites.** Rejected by the user (S6): an inspector who shares a course
  could be left with two citations at the same hour.
- **Counting users who see every course as inspectors of each course.** Rejected: their agenda would be the
  whole institution, so one citation would take that hour for everyone.
- **Folding the inspectors' hours into `guardianBusy`.** Rejected: the client could not say who is busy, and
  that field means the guardian's hours.
- **SERIALIZABLE transactions.** Rejected: the loser gets a serialization error that must be retried, and
  no service in the project retries.
- **Slot length in `user_preferences`.** Rejected: two users would measure the same guardian differently (S1).
- **An `institution_settings` table.** Rejected for a single value; a column gives the default and the
  allowed values without creating a row per institution.
- **Agenda as another filter of `GET /api/citations`.** Rejected: that route already answers two different
  shapes depending on its filters.
