# Design — Student withdrawal

Conventions: layers, error throwing and soft-delete rules from `docs/architecture.md`; naming and file
shape from `docs/conventions.md`. This document only records the choices made inside them.

## Model

Withdrawal lives on `students` (S1, S2). A student is withdrawn iff `students.withdrawn_at IS NOT NULL`.
Nothing else is modified on withdraw or reinstate — hiding is done by filtering reads, which is what
makes reinstatement lossless (R2a).

## Migration — `postgres/26_student_withdrawal.sql`

Latest existing migration is `25_citation_template_hora.sql`. The file starts with
`SET search_path TO attendance, public;` like 22–25, so it runs unchanged on Supabase; no `_supabase`
variant is needed (no schema-qualified DDL).

```sql
SET search_path TO attendance, public;

ALTER TABLE students ADD COLUMN IF NOT EXISTS withdrawn_at         TIMESTAMPTZ;
ALTER TABLE students ADD COLUMN IF NOT EXISTS withdrawal_date      DATE;
ALTER TABLE students ADD COLUMN IF NOT EXISTS withdrawal_reason    VARCHAR(500);
ALTER TABLE students ADD COLUMN IF NOT EXISTS withdrawn_by_user_id INTEGER REFERENCES users(id);

-- all four NULL (active) or withdrawn_at/date/reason all set
ALTER TABLE students DROP CONSTRAINT IF EXISTS chk_students_withdrawal;
ALTER TABLE students ADD CONSTRAINT chk_students_withdrawal CHECK (
  (withdrawn_at IS NULL AND withdrawal_date IS NULL AND withdrawal_reason IS NULL AND withdrawn_by_user_id IS NULL)
  OR (withdrawn_at IS NOT NULL AND withdrawal_date IS NOT NULL AND withdrawal_reason IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_students_withdrawn
  ON students(institution_id) WHERE withdrawn_at IS NOT NULL;

-- v_enrollments_detail: same column list as 03_multi_tenant.sql, one extra WHERE clause
CREATE OR REPLACE VIEW v_enrollments_detail AS
  ... (copy the SELECT/FROM/JOIN of 03_multi_tenant.sql verbatim) ...
WHERE m.deleted_at IS NULL
  AND e.deleted_at IS NULL
  AND e.withdrawn_at IS NULL
  AND c.deleted_at IS NULL;

INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
SELECT role_id, 'student_withdrawals', can_read, can_delete, FALSE, can_delete
FROM role_permissions
WHERE resource = 'students' AND can_read
ON CONFLICT (role_id, resource) DO NOTHING;
```

Existing rows get NULL in all four columns, i.e. "not withdrawn" (acceptance criterion: no breakage).
`CREATE OR REPLACE VIEW` is allowed because the column list is unchanged; only the WHERE grows.
`withdrawn_by_user_id` may be NULL on a withdrawn row only if the user is later removed by hand —
the CHECK deliberately does not require it.

## Entity — `src/entities/Student.ts`

Add `withdrawnAt: Date | null` (`withdrawn_at`, timestamptz), `withdrawalDate: string | null`
(`withdrawal_date`, date, same pass-through transformer as `birthDate`), `withdrawalReason: string |
null` (`withdrawal_reason`, varchar), `withdrawnByUserId: number | null` (`withdrawn_by_user_id`,
integer). All `nullable: true`.

`student.service.update` must not let a client set these through `PUT /api/students/:id`: its data
type already whitelists fields at compile time only, so `update` SHALL pick only
`name, idNumber, gender, birthDate, isActive` from the body before `Object.assign`.

## API contract (consumed by frontend #46)

New controller `src/controllers/student-withdrawal.controller.ts`, mounted in `routes/index.ts` as
`router.use('/student-withdrawals', studentWithdrawalRouter)`; `const R = 'student_withdrawals'`;
`router.use(requireInstitution)`. All errors use the existing body `{ "error": "<message>" }`.

### `POST /api/student-withdrawals` — withdraw (permission `create`)

Request:
```json
{ "studentId": 123, "reason": "Cambio de domicilio", "withdrawalDate": "2026-11-10" }
```
`withdrawalDate` optional (defaults to `CURRENT_DATE`).

201 response (`WithdrawalRecord`):
```json
{
  "studentId": 123,
  "studentName": "PEREZ LOPEZ JUAN",
  "idNumber": "0912345678",
  "withdrawalDate": "2026-11-10",
  "withdrawalReason": "Cambio de domicilio",
  "withdrawnAt": "2026-11-15T19:44:50.000Z",
  "withdrawnBy": { "id": 7, "fullName": "Maria Inspectora" }
}
```
`withdrawnBy` is `null` if the user row no longer exists.

Errors (checked in this order): 404 `Student not found` (missing / deleted / other institution / out
of course scope; `studentId` not a positive integer also 404) → 409 `El estudiante ya está retirado`
→ 400 `El motivo del retiro es obligatorio` → 400 `El motivo del retiro no puede superar 500
caracteres` → 400 `withdrawalDate debe tener formato YYYY-MM-DD` → 400 `La fecha de retiro no puede
ser futura`. The "future" check and the default date both use Postgres `CURRENT_DATE` (one
`SELECT CURRENT_DATE::text`), so Node and DB timezones cannot disagree. The UPDATE includes
`AND withdrawn_at IS NULL`; if it affects 0 rows (concurrent withdraw) the service throws the 409.

### `DELETE /api/student-withdrawals/:studentId` — reinstate (permission `delete`)

204, empty body. Errors: 404 `Student not found`, 409 `El estudiante no está retirado`.

### `GET /api/student-withdrawals?search=<text>` — list (permission `read`)

200: `Array<WithdrawalRecord & { lastEnrollment: LastEnrollment | null }>` ordered by `withdrawnAt`
DESC, then `studentName` ASC.
```json
"lastEnrollment": {
  "enrollmentId": 55, "courseId": 4, "courseName": "8vo EGB A",
  "academicYearId": 3, "academicYear": "2026-2027"
}
```
`lastEnrollment` = the student's non-deleted enrollment with the highest `academic_year_id` (ties:
highest enrollment id); for course-scoped callers only among in-scope enrollments.

### `GET /api/student-withdrawals/:studentId` — history (permission `read`)

200:
```json
{
  "student": { "id": 123, "name": "PEREZ LOPEZ JUAN", "idNumber": "0912345678", "gender": "M", "birthDate": "2012-03-04" },
  "withdrawal": { "...": "WithdrawalRecord without studentId/studentName/idNumber" },
  "enrollments": [
    {
      "enrollmentId": 55, "courseId": 4, "courseName": "8vo EGB A",
      "academicYearId": 3, "academicYear": "2026-2027", "rosterNumber": 12,
      "guardian": { "id": 9, "name": "PEREZ ANA", "phone": "0991234567" },
      "absences": [ { "id": 1, "date": "2026-10-01", "type": "F", "notes": null, "isJustified": true } ],
      "justifications": [
        { "id": 2, "reason": "Cita médica", "notifiedBy": "Madre", "createdAt": "...",
          "absenceIds": [1],
          "attachments": [ { "id": 3, "fileName": "...", "originalName": "...", "mimeType": "application/pdf", "createdAt": "...", "url": "/api/uploads/justifications/..." } ] }
      ],
      "citations": [
        { "id": 4, "date": "2026-10-05", "time": "08:00:00", "status": "pending", "observations": null,
          "closedAt": null, "reasonIds": [1], "guardianId": 9,
          "attachments": [ { "...": "same shape", "url": "/api/uploads/citaciones/..." } ] }
      ]
    }
  ]
}
```
`withdrawal` keys: `withdrawalDate`, `withdrawalReason`, `withdrawnAt`, `withdrawnBy`.
`guardian` is `null` when the enrollment has none. Enrollments ordered by `academicYearId` DESC,
`enrollmentId` DESC; absences by `date` DESC; justifications by `createdAt` DESC; citations by
`date` DESC. Only rows with `deleted_at IS NULL`. Errors: 404 `Student not found` (not withdrawn,
missing, deleted, other institution, or no in-scope enrollment for a course-scoped caller).

### 409 on writes to withdrawn data (R10)

Every write in R10 returns `409 { "error": "El estudiante está retirado" }`. Frontend #46 can rely on
that exact message for a toast; it should not normally be reachable from the UI because the data is
hidden.

## New service — `src/services/student-withdrawal.service.ts`

Function module, no class.

```ts
export const WITHDRAWN_MESSAGE = 'El estudiante está retirado';

// SQL fragment for queries that join enrollments but not students
export function notWithdrawnSql(enrollmentAlias: string): string;
//   `NOT EXISTS (SELECT 1 FROM students ws WHERE ws.id = ${alias}.student_id AND ws.withdrawn_at IS NOT NULL)`

export async function isStudentWithdrawn(studentId: number): Promise<boolean>;
export async function assertStudentWritable(studentId: number): Promise<void>;       // 409
export async function assertEnrollmentWritable(enrollmentId: number): Promise<void>; // 409
export async function assertEnrollmentVisible(enrollmentId: number): Promise<void>;  // 404 'Enrollment not found'

export async function withdraw(institutionId: number, courseIds: number[] | null, userId: number | null,
  data: { studentId: unknown; reason: unknown; withdrawalDate?: unknown }): Promise<WithdrawalRecord>;
export async function reinstate(institutionId: number, courseIds: number[] | null, studentId: number): Promise<void>;
export async function findAll(institutionId: number, courseIds: number[] | null, search?: string): Promise<WithdrawnListItem[]>;
export async function findHistory(institutionId: number, courseIds: number[] | null, studentId: number): Promise<WithdrawnHistory>;
```

It imports nothing from the other services, so `absence`, `justification`, `citation`,
`enrollment`, `student`, `student-history`, `dashboard`, `reports`, `ai`, `import` and
`institution` services can import it without cycles. The course-scope check reuses the same
predicate as `student.service.assertStudentInScope` (an enrollment with `deleted_at IS NULL` and
`course_id = ANY($courseIds)`); it is duplicated locally (one query) rather than exported from
`student.service`, which would create a `student.service` ↔ `student-withdrawal.service` cycle once
`student.service` imports `assertStudentWritable`.

History: one query for the enrollments (raw tables, **not** `v_enrollments_detail`, which now hides
withdrawn students), then one query each for absences, justifications (with the same correlated
`json_agg` subqueries as `justification.service.findAll`) and citations (same `CITATION_FIELDS_SQL`
shape as `citation.service`) filtered by `enrollment_id = ANY($ids)`, grouped in TS by enrollment.
Attachment URLs are built with the same `/api/uploads/justifications/` and `/api/uploads/citaciones/`
prefixes as the existing services.

## Changes to existing services (hiding and read-only)

| File | Function | Change | Req |
|---|---|---|---|
| `student.service.ts` | `findAll` | `.andWhere('s.withdrawn_at IS NULL')` | R4a |
| `student.service.ts` | `update`, `remove` | after `findById`, `assertStudentWritable(id)`; `update` whitelists fields | R10i |
| `institution.service.ts` | `attachStats` students query | `AND withdrawn_at IS NULL` | R4c |
| (view) `v_enrollments_detail` | migration | `AND e.withdrawn_at IS NULL` — covers `enrollment.findAll`, `citation.findRoster`, `assertNoGuardianConflict`, `student-history.getEnrollmentDetail` | R4b, R7a, R7c |
| `absence.service.ts` | `findAll` | add `'e.withdrawn_at IS NULL'` to `conditions` | R5a |
| `absence.service.ts` | `createRange` | `assertEnrollmentWritable(data.enrollmentId)` after scope check | R10a |
| `absence.service.ts` | `findById` (used by `update`/`remove`) | `assertEnrollmentWritable(a.enrollmentId)` | R10b |
| `dashboard.service.ts` | `getSummary` | push `notWithdrawnSql('m')` into `filters` (shared by all 4 queries) | R5b |
| `reports.service.ts` | `getStudentSummary` | `AND e.withdrawn_at IS NULL` | R5c |
| `justification.service.ts` | `findAll` | `AND s.withdrawn_at IS NULL` | R6 |
| `justification.service.ts` | `create`; `findById` (update/remove/attachments) | `assertEnrollmentWritable` | R10c, R10d |
| `citation.service.ts` | `findByEnrollment` | `assertEnrollmentVisible(enrollmentId)` after scope check | R7b |
| `citation.service.ts` | `create`; `findOwned` (update/close/remove/attachments) | `assertEnrollmentWritable` | R10e, R10f |
| `enrollment.service.ts` | `create` | `assertStudentWritable(data.studentId)` after `assertOwnership` | R10g |
| `enrollment.service.ts` | `findById` (update/remove) | `assertEnrollmentWritable(e.id)` | R10h |
| `student-history.service.ts` | `assertEnrollmentInScope` | then `assertEnrollmentVisible(enrollmentId)` | R8 |
| `ai.service.ts` | `fetchEnrollments` | `AND s.withdrawn_at IS NULL`; **export** it so the test can call it directly | R9 |
| `import.service.ts` | per-row loop, after the student lookup | if found and `withdrawnAt !== null`, `throw new Error(WITHDRAWN_MESSAGE)` before any save (the existing `catch` turns it into `Row <n>: ...`) | R10j |

Placing the write guard inside `findById`/`findOwned` is safe because none of those functions back a
`GET` route today (checked: absence, justification, citation and enrollment controllers have no
`GET /:id`). The guard runs after the existing 404 checks, so a missing row is still 404.

`v_absences_detail` is not used by `src/` or `excel-service`; it is left unchanged.

## Testing

No framework beyond the existing `node:test` integration suite (`tests/run.sh`, real Postgres from
`.env`). New file `tests/student-withdrawal.test.ts`, added to both the `tsc` list and the `node --test`
list in `tests/run.sh`. It mounts the real `routes/index.ts` router plus `errorMiddleware` on an
ephemeral port (same shape as `tests/helpers/test-app.ts`), and builds its own fixture in a fresh
institution named `__test_withdrawal_<pid>` (academic year, two courses, guardian shared by two
students, three students, enrollments, absences F/AT, one justification with an attachment row, one
pending citation with a reason) via a helper `tests/helpers/test-withdrawal-fixtures.ts`; everything
is removed in `after`. Users: superadmin token with `X-Institution-Id`, an `inspector` (full grant
after migration), a `teacher` scoped to one course through `user_courses`, and a role with no
`student_withdrawals` row for the 403 cases. Requires migration 26 applied to the test DB.

One `test()` per requirement, table-driven over its case rows (`for (const c of cases)` with
`t.test(c.name, ...)`). P1 is a single baseline: snapshot the R4–R9 endpoint responses for the
never-withdrawn student before withdrawing the other one, and compare after.

## Discarded alternatives

- **Withdraw the enrollment (`enrollments.is_enrolled = false` or a new enrollment column).** Rejected:
  the request asks for a field on the student; withdrawal is from the institution, not from one
  course-year; and `is_enrolled` is rewritten by every nómina import (`import.service.ts`), so a
  withdrawal would be silently undone.
- **Reuse `students.deleted_at` / `is_active`.** Rejected: `remove()` cascades soft-deletes absences
  and drops `justification_absences` links, so the data could not be shown later nor restored; and
  every existing `deleted_at IS NULL` filter would make withdrawn students indistinguishable from
  deleted ones, so no "withdrawn students" listing would be possible.
- **A `student_withdrawals` history table (one row per withdraw/reinstate).** Rejected for now: the
  request never mentions re-admission history; a table adds a join to every hiding filter. Columns on
  `students` keep each filter a single predicate. Can be added later without changing the API.
- **Filter only in the view and leave raw queries alone.** Rejected: absences, dashboard, reports,
  justifications, AI roster and institution stats query base tables directly, so the view alone would
  leave most of S6 visible.
- **Withdraw routes under `/api/students/:id/withdraw`.** Rejected: those routes would be guarded by
  the `students` resource or mix two resources in one controller; a dedicated
  `/api/student-withdrawals` router maps 1:1 to the new `student_withdrawals` permission and the
  controller/service pairing.

## Out of scope / follow-ups for the leader

- `excel-service` feature: exclude `withdrawn_at IS NOT NULL` students in `export.go` (roster query
  around line 1061 and absence query around line 1033), depends on migration 26.
- Frontend #46: the `admin:permissions` screen may hard-code resource names; `student_withdrawals`
  must be added there to be editable.
