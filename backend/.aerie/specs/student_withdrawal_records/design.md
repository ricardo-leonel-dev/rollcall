# Design — Student withdrawal records

Conventions: layers, thrown-error shape (`Object.assign(new Error(msg), { status })`), permission
middleware and multi-tenancy from `docs/architecture.md`; naming and file shape from
`docs/conventions.md`. Migration header/idempotency style follows `../postgres/26_withdrawal_reasons.sql`
and `../postgres/28_domain_events.sql`. Event recording follows `specs/domain_events_audit/design.md`
("Emitting services"). This document only records the choices made inside those boundaries.

## Model

- An enrollment is **withdrawn** iff `EXISTS (SELECT 1 FROM student_withdrawals w WHERE w.enrollment_id
  = e.id AND w.reverted_at IS NULL)`. The partial unique index below makes that lookup an index probe;
  #23 reuses exactly this predicate for hiding.
- Withdraw = INSERT a row. Reinstate = UPDATE `reverted_at`/`reverted_by_user_id` on that row. Nothing
  else changes; no row is ever deleted (S3).
- `institution_id` is denormalized on the row (copied from the enrollment) so every read filters by
  tenant without joining first, like `absences`/`justifications`.

## Files to touch

### New
- `../postgres/29_student_withdrawals.sql` — table, indexes, permission seed (R1, R2).
- `src/services/student-withdrawal.service.ts` — `withdraw`, `revert`, `findAll`, `findStudentHistory`,
  `getStats` (R3–R9).
- `src/controllers/student-withdrawal.controller.ts` — routes and guards (R2).
- `tests/student-withdrawals.test.ts` — integration tests for R1–R9 and P1.

### Edited
- `src/services/domain-event.service.ts` — add `'StudentWithdrawn' | 'StudentReinstated'` to
  `DomainEventType`, `'student_withdrawal'` to `entityType`, and `export` the existing
  `LOCAL_TIME_ZONE` constant (reused for "today", S6). No behavior change.
- `src/routes/index.ts` — `import studentWithdrawalRouter from '../controllers/student-withdrawal.controller';`
  and `router.use('/student-withdrawals', studentWithdrawalRouter);` after `/withdrawal-reasons`, keeping
  the column alignment.
- `tests/run.sh` — add `tests/student-withdrawals.test.ts` to both the `tsc` list and the `node --test` list.

No TypeORM entity: the table is written and read with raw SQL only (same choice as `domain_events`), so
`data-source.ts` is untouched. `student.service.ts`, `enrollment.service.ts` and every other existing
service are untouched (hiding is #23).

## Migration — `../postgres/29_student_withdrawals.sql`

Header comment in the style of 26/28 (Spanish, "Migración 29 — Retiros de matrícula"), then
`SET search_path TO attendance, public;` and `BEGIN; ... COMMIT;`.

```sql
CREATE TABLE IF NOT EXISTS student_withdrawals (
    id                   SERIAL PRIMARY KEY,
    institution_id       INTEGER      NOT NULL REFERENCES institutions(id),
    enrollment_id        INTEGER      NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT,
    reason_id            INTEGER      NOT NULL REFERENCES withdrawal_reasons(id) ON DELETE RESTRICT,
    withdrawal_date      DATE         NOT NULL,
    notes                VARCHAR(1000),
    withdrawn_by_user_id INTEGER      REFERENCES users(id) ON DELETE SET NULL,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    reverted_at          TIMESTAMPTZ,
    reverted_by_user_id  INTEGER      REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT chk_student_withdrawals_revert
        CHECK (reverted_at IS NOT NULL OR reverted_by_user_id IS NULL)
);

-- At most one current (non-reverted) withdrawal per enrollment; also the
-- index #23's "is withdrawn" filter probes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_student_withdrawals_active_enrollment
    ON student_withdrawals (enrollment_id) WHERE reverted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_student_withdrawals_institution_date
    ON student_withdrawals (institution_id, withdrawal_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_student_withdrawals_reason
    ON student_withdrawals (reason_id);

-- Read follows students:read; withdraw and reinstate follow students:delete.
INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
SELECT role_id, 'student-withdrawals', can_read, can_delete, can_delete, FALSE
FROM role_permissions
WHERE resource = 'students' AND can_read
ON CONFLICT (role_id, resource) DO NOTHING;
```

Notes:
- User FKs are `ON DELETE SET NULL`: a removed user must not block anything, and the response then shows
  `withdrawnBy`/`revertedBy` as `null`. The CHECK still allows `reverted_by_user_id` NULL with
  `reverted_at` set for that reason; it only forbids an actor without a revert (R1e).
  `withdrawn_by_user_id` being nullable is also what lets the later `drop_enrollment_is_enrolled`
  migration insert rows for legacy `is_enrolled = FALSE` enrollments without a user (S18).
- `ON DELETE RESTRICT` on `enrollment_id`/`reason_id` is what keeps rows from disappearing through a
  hard delete (R1d, S3). The app only soft-deletes enrollments and reasons, so this never fires in
  normal use.
- A violation of `uq_student_withdrawals_active_enrollment` is mapped by the service itself (see
  "Withdraw" below) to the R3j message, so `errorMiddleware`'s generic `Registro duplicado` never shows.
- Supabase: nothing unsupported (partial indexes are standard), no `_supabase` variant needed.
- Applied after 26 (`withdrawal_reasons`) and 28 (`domain_events`); it does not depend on 27.

## Domain events

`domain-event.service.ts` changes only its types:

```ts
export type DomainEventType =
  | 'AbsenceRecorded' | 'AbsenceDeleted'
  | 'JustificationCreated' | 'JustificationDeleted'
  | 'StudentWithdrawn' | 'StudentReinstated';
// entityType: 'absence' | 'justification' | 'student_withdrawal'
export const LOCAL_TIME_ZONE = 'America/Guayaquil';   // was a non-exported const
```

Snapshot builder, private in `student-withdrawal.service.ts`:

```ts
function withdrawalSnapshot(w: WithdrawalRow): Record<string, unknown>
// → { id, enrollmentId, studentId, academicYearId, courseId, reasonId,
//     withdrawalDate /* 'YYYY-MM-DD' */, notes, revertedAt /* ISO string | null */ }
```

`studentId`, `academicYearId` and `courseId` come from the enrollment row the service already loaded for
the scope check, so the event costs no extra `SELECT` (#24 S1).

## Service — `src/services/student-withdrawal.service.ts`

Function module, no class. Signatures:

```ts
export async function withdraw(institutionId: number, courseIds: number[] | null,
  actorUserId: number | null, body: unknown): Promise<WithdrawalItem>;
export async function revert(institutionId: number, courseIds: number[] | null,
  actorUserId: number | null, id: number): Promise<WithdrawalItem>;
export async function findAll(institutionId: number, courseIds: number[] | null,
  query: WithdrawalQuery): Promise<WithdrawalItem[]>;
export async function findStudentHistory(institutionId: number, courseIds: number[] | null,
  studentId: number): Promise<WithdrawalItem[]>;
export async function getStats(institutionId: number, courseIds: number[] | null,
  query: WithdrawalStatsQuery): Promise<{ total: number; byReason: ReasonCount[] }>;
```

### Shared item query

One private `SELECT_ITEM_SQL` (FROM `student_withdrawals w` JOIN `enrollments e` JOIN `students s`
JOIN `courses c` JOIN `academic_years ay` JOIN `withdrawal_reasons r` (no `deleted_at` filter on `r`,
R7e) LEFT JOIN `users wu`/`ru`), always with `w.institution_id = $1 AND e.deleted_at IS NULL AND
s.deleted_at IS NULL` (S11) plus `e.course_id = ANY($n)` when `courseIds !== null`. `withdrawal_date` is
selected as `to_char(w.withdrawal_date, 'YYYY-MM-DD')` so `pg` never shifts it through a JS `Date`.
`withdraw`/`revert` reuse it with `AND w.id = $k` to build their response after commit; `findAll`,
`findStudentHistory` add their filters and ORDER BY.

### Withdraw (R3, R4)

Checks, in this order (first failure wins, nothing written before step 6):

1. `enrollmentId` positive integer → else 404 `Enrollment not found`.
2. Load `e.id, e.student_id, e.course_id, e.academic_year_id, ay.start_date::text, ay.end_date::text`
   from `enrollments e JOIN academic_years ay` with `e.id = $1 AND e.institution_id = $2 AND
   e.deleted_at IS NULL`; missing, or `courseIds !== null && !courseIds.includes(course_id)` → 404
   `Enrollment not found` (same message and rule as `enrollment.service.findById`).
3. `notes`: `undefined`/`null` → null; non-string → 400; trim; `''` → null; length > 1000 → 400
   `Las observaciones no pueden superar 1000 caracteres`.
4. `withdrawalDate`: one `SELECT (now() AT TIME ZONE '${LOCAL_TIME_ZONE}')::date::text AS today`.
   Omitted → `today`. Otherwise `/^\d{4}-\d{2}-\d{2}$/` plus a real calendar date (same check as
   `domain-event.service` `parseDate`) → else 400 `withdrawalDate debe tener formato YYYY-MM-DD`;
   `> today` (string compare of ISO dates) → 400 `La fecha de retiro no puede ser futura`;
   `< start_date` or `> end_date` (each only when not null) → 400 `La fecha de retiro debe estar dentro
   del año lectivo`.
5. `reasonId`: not a positive integer → 400 `El motivo del retiro es obligatorio`; then `SELECT 1 FROM
   withdrawal_reasons WHERE id = $1 AND institution_id = $2 AND deleted_at IS NULL AND is_active` →
   none → 400 `Motivo de retiro inválido`.
6. `SELECT 1 FROM student_withdrawals WHERE enrollment_id = $1 AND reverted_at IS NULL` → found → 409
   `La matrícula ya está retirada`.
7. `AppDataSource.transaction(async (em) => { INSERT ... RETURNING id, ...; await recordEvents(em,
   [StudentWithdrawn]) })`. If the transaction rejects with Postgres code `23505` on
   `uq_student_withdrawals_active_enrollment` (read `err.driverError?.code ?? err.code` and the
   constraint name), rethrow as 409 `La matrícula ya está retirada` — this is the concurrent case of
   R3j that slipped past step 6. Any other error propagates (R4c → 500).
8. After commit, return the item via `SELECT_ITEM_SQL ... AND w.id = $k`.

### Revert (R5, R6)

1. `id` positive integer → else 404 `Retiro no encontrado`.
2. Load the row joined with its enrollment (`w.institution_id = $2 AND e.deleted_at IS NULL`, scope check
   on `e.course_id`) → missing/out of scope → 404 `Retiro no encontrado`.
3. `reverted_at` not null → 409 `El retiro ya fue revertido`.
4. Transaction: `UPDATE student_withdrawals SET reverted_at = now(), reverted_by_user_id = $2 WHERE id =
   $1 AND reverted_at IS NULL RETURNING reverted_at`. TypeORM 0.3's Postgres `em.query` returns
   `[rows, affectedCount]` for an `UPDATE ... RETURNING` (same note as #24 design): read `rows` from
   element 0. Zero rows → throw 409 `El retiro ya fue revertido` (concurrent revert; the transaction
   rolls back and writes no event). Then `recordEvents(em, [StudentReinstated])` with `before` = the
   snapshot from step 2 and `after` = the same with `revertedAt` from `RETURNING`.
5. Return the item via `SELECT_ITEM_SQL`.

### List (R7)

Query params: `status` (`active` default | `reverted` | `all`), `academic_year_id`, `course_id`,
`reason_id`, `student_id` (positive integers), `date_from`, `date_to` (`YYYY-MM-DD`, real date). Any
invalid value → 400 `Parámetros de consulta inválidos` (same message as `GET /api/audit-events`; the
parsing helpers are local copies of the ones in `domain-event.service.ts` — they are private there and
two call sites do not justify a shared module yet). `status=active` → `w.reverted_at IS NULL`;
`reverted` → `IS NOT NULL`. Order `w.withdrawal_date DESC, w.id DESC`. No pagination: a school's
withdrawals per year are in the tens to low hundreds.

### Student history (R8)

`studentId` positive integer and `SELECT 1 FROM students WHERE id = $1 AND institution_id = $2 AND
deleted_at IS NULL` → else 404 `Student not found`. For course-scoped callers, also require a
non-deleted enrollment in `courseIds` (the predicate of `student.service.assertStudentInScope`,
duplicated as one local query to avoid importing `student.service` into this module) → else 404.
Then `SELECT_ITEM_SQL ... AND e.student_id = $k` with no status filter, ordered `w.created_at DESC,
w.id DESC`.

### Statistics (R9)

```sql
WITH counts AS (
  SELECT w.reason_id, COUNT(*)::int AS count
    FROM student_withdrawals w
    JOIN enrollments e ON e.id = w.enrollment_id AND e.deleted_at IS NULL
    JOIN students    s ON s.id = e.student_id    AND s.deleted_at IS NULL
   WHERE w.institution_id = $1 AND w.reverted_at IS NULL
         [AND e.academic_year_id = $n] [AND e.course_id = $n] [AND e.course_id = ANY($n)]
   GROUP BY w.reason_id
)
SELECT r.id AS "reasonId", r.name AS "reasonName", COALESCE(c.count, 0) AS count
  FROM withdrawal_reasons r
  LEFT JOIN counts c ON c.reason_id = r.id
 WHERE r.institution_id = $1
   AND ((r.deleted_at IS NULL AND r.is_active) OR c.count IS NOT NULL)
 ORDER BY count DESC, r.name ASC;
```

`total` = sum of `count` in TS. Query params `academic_year_id`, `course_id` validated as in List.

## Controller — `src/controllers/student-withdrawal.controller.ts`

```ts
const R = 'student-withdrawals';
router.use(requireInstitution);
router.get('/',                             requirePermission(R, 'read'),   ... svc.findAll(req.institutionId!, req.courseIds ?? null, req.query));
router.get('/stats',                        requirePermission(R, 'read'),   ... svc.getStats(...));
router.get('/students/:studentId/history',  requirePermission(R, 'read'),   ... svc.findStudentHistory(..., +req.params.studentId));
router.post('/',                            requirePermission(R, 'create'), ... res.status(201).json(await svc.withdraw(..., req.user?.id ?? null, req.body)));
router.post('/:id/revert',                  requirePermission(R, 'update'), ... res.json(await svc.revert(..., req.user?.id ?? null, +req.params.id)));
```

`+req.params.x` of a non-numeric value is `NaN`, which the service's positive-integer check turns into
the 404 of R5d/R8c.

## API contract (consumed by the frontend)

All errors use the existing body `{ "error": "<message>" }`.

`WithdrawalItem` (R3 response, list/history items, revert response):
```json
{
  "id": 12,
  "enrollmentId": 55,
  "studentId": 123,
  "studentName": "PEREZ LOPEZ JUAN",
  "idNumber": "0912345678",
  "courseId": 4,
  "courseName": "OCTAVO \"A\" BASICA SUPERIOR",
  "academicYearId": 3,
  "academicYear": "2026-2027",
  "withdrawalDate": "2026-11-10",
  "reason": { "id": 2, "name": "Cambio de domicilio" },
  "notes": null,
  "withdrawnAt": "2026-11-15T19:44:50.000Z",
  "withdrawnBy": { "id": 7, "fullName": "Maria Inspectora" },
  "revertedAt": null,
  "revertedBy": null
}
```
`courseName` = `courses.name` (same column `v_enrollments_detail` exposes as `course`);
`academicYear` = `academic_years.name`; `withdrawnAt` = `created_at`.

| Method | Path | Body / query | Success |
|---|---|---|---|
| POST | `/api/student-withdrawals` | `{ enrollmentId, reasonId, withdrawalDate?, notes? }` | 201 `WithdrawalItem` |
| POST | `/api/student-withdrawals/:id/revert` | — | 200 `WithdrawalItem` |
| GET | `/api/student-withdrawals` | `status, academic_year_id, course_id, reason_id, student_id, date_from, date_to` | 200 `WithdrawalItem[]` |
| GET | `/api/student-withdrawals/students/:studentId/history` | — | 200 `WithdrawalItem[]` |
| GET | `/api/student-withdrawals/stats` | `academic_year_id, course_id` | 200 `{ total, byReason: [{ reasonId, reasonName, count }] }` |

## Error paths

| Situation | Result |
|---|---|
| Validation (R3d–i) | 400 with the messages above, nothing written |
| Enrollment / withdrawal / student not visible to the caller | 404 (`Enrollment not found` / `Retiro no encontrado` / `Student not found`) |
| Already withdrawn / already reverted, including races | 409 (`La matrícula ya está retirada` / `El retiro ya fue revertido`) |
| Event INSERT fails | transaction rolls back, 500 from `errorMiddleware`; no withdrawal written or reverted (#24: never an action without its event) |
| Invalid list/stats query | 400 `Parámetros de consulta inválidos` |

## Testing

`node:test` integration suite (`tests/run.sh`, real Postgres from `.env`), same shape as
`tests/withdrawal-reasons.test.ts` and `tests/domain-events.test.ts`:

- The test app mounts `auth`, `student`, `withdrawal-reason` and `student-withdrawal` controllers plus
  `errorMiddleware` behind `authMiddleware` + `institutionMiddleware`, on an ephemeral port.
- `before`: apply `29_student_withdrawals.sql` from `../postgres/` (R1f applies it a second time and
  counts permission rows). Requires 26 and 28 already applied to the test DB.
- Fixture in fresh institutions `__test_sw_inst_<pid>_...` (A and B): two academic years with
  `start_date`/`end_date`, two courses, three students with enrollments, active reasons, one reason to
  soft-delete, one inactive reason. Users via `tests/helpers/test-users.ts`: superadmin with
  `X-Institution-Id`, `inspector`, `teacher` scoped to one course via `user_courses`, and a throwaway
  role (`__test_sw_role_...`) with no `student-withdrawals` row for 403 cases.
- Cleanup (`after`): `domain_events` rows of the test institutions inside a transaction with
  `SET LOCAL app.domain_events_purge = 'on'` (as `domain-events.test.ts` does), then
  `student_withdrawals`, then the rest of the fixture, then test roles/users.
- R4c/R6c: inside the test, `ALTER TABLE domain_events ADD CONSTRAINT tmp_sw_force_fail CHECK
  (event_type <> 'StudentWithdrawn') NOT VALID` (resp. `'StudentReinstated'`), call the endpoint, then
  drop the constraint in a `finally`. The constraint name must not contain "unique"/"duplicate" or
  `errorMiddleware` would turn the error into 409.
- R3j/R5c concurrency: two requests with `Promise.all`; assert one success, one 409, one row/one event.
- One `test()` per requirement, table-driven over its case rows (`for (const c of cases)` with
  `t.test(c.name, ...)`).

## Discarded alternatives

- **Withdrawal columns on `enrollments` (`withdrawn_at`, `withdrawal_reason_id`, ...).** Rejected: the
  request names a `student_withdrawals` table; columns lose the previous withdrawal once an enrollment
  is reinstated and withdrawn again, so neither the history (R8) nor reverted-row statistics would be
  possible; and `enrollments` is rewritten by the nómina import, which would risk clobbering them.
- **Reinstate as `DELETE /api/student-withdrawals/:id`.** Rejected: rows are never deleted (S3); a DELETE
  verb and the `delete` permission would promise the opposite of what happens. `POST /:id/revert` with
  `update` says what it does.
- **`entity_type = 'enrollment'` for the events.** Rejected: #24 keys every event by the row that changed
  (the absence, the justification); the withdrawal row is that row here. The enrollment and student ids
  travel in the payload.
- **Database trigger forbidding DELETE on `student_withdrawals`.** Rejected for now (S3): `domain_events`
  is already the tamper-proof trail; a trigger would add a purge flag only tests need.
- **History endpoint returning the student's absences, justifications and citations.** Rejected here
  (S12): that data is already served per enrollment by `GET /api/student-history/:enrollmentId/*`;
  duplicating it would be a second copy to keep in sync. #23 must keep that endpoint reachable for
  withdrawn enrollments.

## Out of scope / follow-ups for the leader

- #23 `withdrawn_enrollment_hiding`: hiding, read-only 409s, and the `GET /api/students` per-academic-year
  filter (S15). It should use the "Model" predicate above.
- `drop_enrollment_is_enrolled` (depends on #22 and #23): drops `enrollments.is_enrolled`, converts
  existing `is_enrolled = FALSE` enrollments into `student_withdrawals` rows with reason "Otro", and
  changes the import (S18). This feature never touches that column.
- `excel-service`: exclude withdrawn enrollments from the export (separate card).
- Frontend: withdraw dialog (reasons from `GET /api/withdrawal-reasons`), withdrawals view with history
  and stats; the `admin:permissions` screen may need `student-withdrawals` added to its resource list.
