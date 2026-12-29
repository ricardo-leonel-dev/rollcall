# Design — academic_year_course_delete_superadmin_only

Controller/service split, thrown-error shape, soft-delete pair and test layout follow
`docs/architecture.md` and `docs/conventions.md`; only the choices made inside them are explained here.

## Context

- `DELETE /api/academic-years/:id` and `DELETE /api/courses/:id` are guarded by
  `requirePermission(R,'delete')`; the seed grants it to admin and rector.
- Today both deletes cascade: `removeEmptyEnrollmentsOf` (`src/services/enrollment.service.ts`, feature 54)
  locks the owner `FOR UPDATE`, locks its live enrollments, rejects with 409 if any has records, and
  soft-deletes the empty ones with one `EnrollmentDeleted` event each. The year delete also calls
  `cascadeSoftDeleteQuarters` (`src/services/quarter.service.ts`).
- Feature 55 made every enrollment writer (`enrollment.service.ts::create`, `import.service.ts`) lock its
  owners `FOR SHARE` through `lockOwner`, so a creation either lands before the delete's lock or waits and
  then sees the owner gone (404).
- `POST /api/academic-years` seeds three quarters (`seedQuarters`) with `start_date`, `end_date` and
  `description` all null. By the human decision S7 those **untouched** quarters are not related data: the
  year delete soft-deletes them instead of being blocked by them.
- `quarters` columns (`../postgres/17_quarters.sql`, widened by `18_quarters_relax_constraints.sql`;
  `src/entities/Quarter.ts`): `name` (seeded `Primer/Segundo/Tercer Trimestre`, editable), `sequence_number`,
  `start_date DATE NULL`, `end_date DATE NULL`, `description TEXT NULL`, `is_active`, `deleted_at`. Only the
  three nullable ones decide touched/untouched. `quarter.service.ts::update`/`remove` run outside any
  transaction and take no lock on the year.
- Feature 63 added `requireSuperadmin(message)` to `src/middleware/role.middleware.ts`, written to be reused
  here.

### Related-data inventory (from `../postgres/*.sql` and `src/services/`)

| Table | Points at | Live means | Counts for |
|---|---|---|---|
| `enrollments` | `course_id`, `academic_year_id` | `deleted_at IS NULL` | year, course |
| `quarters` | `academic_year_id` | `deleted_at IS NULL` **and touched**: `start_date IS NOT NULL OR end_date IS NOT NULL OR btrim(coalesce(description, '')) <> ''` | year (untouched live ones are soft-deleted with it, R4) |
| `course_academic_years` | `course_id`, `academic_year_id` | `deleted_at IS NULL` | year, course |
| `user_courses` (no `deleted_at`, hard-deleted by `setCourses`) | `course_id`, `academic_year_id` | its user has `deleted_at IS NULL` | year, course |
| `absences`, `justifications`, `citations`, `student_withdrawals` | `enrollment_id` only | — | covered through `enrollments`: none can exist without a live enrollment (feature 55 rejects records on deleted enrollments; feature 54 refuses to delete an enrollment with records) |
| `voice_absence_logs`, `photo_absence_logs`, `photo_logs`, `domain_events` | ids or payloads | — | never (audit, S6) |

## Changes

### 1. `src/services/owner-related-data.ts` — new helper module

Same kind of module as `enrollment-withdrawal.ts` / `enrollment-scope.ts`: plain functions, no route.

```ts
export type DeletableOwner = 'academicYear' | 'course';

// Rejects (409) the delete of an academic year or a course that still has
// related data. The caller holds the owner FOR UPDATE (lockOwner): every
// writer of those rows locks the owner FOR SHARE first, so nothing can be
// added between this check and the delete.
export async function assertOwnerHasNoRelatedData(em: EntityManager, owner: DeletableOwner, id: number): Promise<void>
```

- One query with one `EXISTS` per kind, returning booleans, e.g. for the year:

  ```sql
  SELECT EXISTS (SELECT 1 FROM enrollments WHERE academic_year_id = $1 AND deleted_at IS NULL) AS enrollments,
         EXISTS (SELECT 1 FROM quarters WHERE academic_year_id = $1 AND deleted_at IS NULL
                   AND (start_date IS NOT NULL OR end_date IS NOT NULL
                        OR btrim(coalesce(description, '')) <> '')) AS quarters,
         EXISTS (SELECT 1 FROM course_academic_years WHERE academic_year_id = $1 AND deleted_at IS NULL) AS links,
         EXISTS (SELECT 1 FROM user_courses uc JOIN users u ON u.id = uc.user_id
                  WHERE uc.academic_year_id = $1 AND u.deleted_at IS NULL) AS assignments
  ```

  The course variant uses `course_id` and has no `quarters` column. No `institution_id` filter: ids are
  global serials, and a row of any institution pointing at the owner must block the delete.
- Labels, in fixed order: `matrículas`, `trimestres`, `asignaciones curso-año`, `asignaciones de usuarios`.
  Messages (exported constants so tests import them):
  - `El año lectivo tiene datos relacionados (${kinds}): no se puede borrar`
  - `El curso tiene datos relacionados (${kinds}): no se puede borrar`
- Throws `Object.assign(new Error(msg), { status: 409 })`.
- **It must run as a statement after `lockOwner(..., 'UPDATE')` returns**: under READ COMMITTED each
  statement takes a fresh snapshot, so a writer that held `FOR SHARE` and committed is visible to it.
- For the year it must also run **after** `lockYearQuarters` (change 1b): a quarter edit committed while
  the delete waited on that lock is then visible to the touched check (R7 a).
- Export the touched predicate once (`QUARTER_TOUCHED_SQL`) so the check and change 1b cannot drift.

### 1b. `src/services/quarter.service.ts` — two new helpers for the year delete

```ts
// Locks every live quarter of the year FOR UPDATE, one statement in id order.
export async function lockYearQuarters(em: EntityManager, academicYearId: number): Promise<void>
// Soft-deletes the live quarters of the year (all untouched once the check passed).
export async function softDeleteUntouchedQuarters(em: EntityManager, academicYearId: number): Promise<void>
```

- `lockYearQuarters`: `SELECT id FROM quarters WHERE academic_year_id = $1 AND deleted_at IS NULL ORDER BY id
  FOR UPDATE`. `quarter.service.ts::update` writes with a plain `UPDATE ... WHERE id` (TypeORM `save`), which
  takes the same row lock: an edit in flight makes the delete wait and, once it commits, the check sees
  the new values (R7 a); an edit arriving after the lock waits for the delete and then writes onto the
  already soft-deleted row, so no live quarter is left (R7 c). No new quarter can appear in between:
  `create` locks the year `FOR SHARE` (change 4, R6 e/f).
- `softDeleteUntouchedQuarters`: `UPDATE quarters SET deleted_at = now(), is_active = false
  WHERE academic_year_id = $1 AND deleted_at IS NULL AND NOT (<QUARTER_TOUCHED_SQL>)`. The extra `NOT`
  is a guard only: after the check passed every locked live quarter is untouched.

### 2. `src/services/academic-year.service.ts::remove`

```ts
export async function remove(institutionId: number, id: number): Promise<void> {
  await findById(institutionId, id);                                     // 404, unchanged (P3)
  await AppDataSource.transaction(async (em) => {
    await lockOwner(em, 'academicYear', id, institutionId, 'UPDATE');  // 404 if deleted meanwhile
    await lockYearQuarters(em, id);                                     // R7
    await assertOwnerHasNoRelatedData(em, 'academicYear', id);          // 409 (R2)
    await softDeleteUntouchedQuarters(em, id);                          // R4 i-l (S7)
    await em.update(AcademicYear, { id }, { deletedAt: new Date(), isActive: false });  // R4
  });
}
```

- Drops the `actorUserId` parameter (it only fed the `EnrollmentDeleted` events of the cascade) and the
  imports of `removeEmptyEnrollmentsOf` and `cascadeSoftDeleteQuarters`.
- Order is fixed: year lock, quarter locks, check, quarter update, year update. The quarter update runs
  before the year update so R4 l (a failure on the year update) proves both roll back together.

### 3. `src/services/course.service.ts::remove`

Same shape with `'course'`, without the two quarter steps; keeps the `courseIds` parameter (superadmin
passes `null`); drops `actorUserId`.

### 4. `src/services/quarter.service.ts`

- Delete `cascadeSoftDeleteQuarters` (replaced by the narrower `softDeleteUntouchedQuarters`, change 1b).
- `create`: right after the active year is found inside the transaction,
  `await lockOwner(em, 'academicYear', ay.id, institutionId, 'SHARE')` (R6 e, f).

### 5. `src/services/course-academic-year.service.ts::create`

Wrap the body in `AppDataSource.transaction`. Keep the current `courseIds` scope check, then
`lockOwner(em, 'academicYear', data.academicYearId, ...)` and `lockOwner(em, 'course', data.courseId, ...)`
in **that order** (same order as `enrollment.service.ts::create`), both `'SHARE'`, and save with `em`. They
replace the two current `findOne` checks, which ignore `deleted_at` (R6 a, b, g).

### 6. `src/services/user.service.ts::setCourses`

Inside the existing transaction, before `em.delete(UserCourse, ...)`:
`lockOwner(em, 'academicYear', academicYearId, institutionId, 'SHARE')` (404 `Academic year not found`),
then, when `courseIds` is not empty, one statement
`SELECT id FROM courses WHERE id = ANY($1) AND institution_id = $2 AND deleted_at IS NULL ORDER BY id FOR SHARE`
over the deduplicated ids; fewer rows than ids rejects with `404 One or more courses not found`, the same
message as today's pre-check (R6 c, d, h). One statement in id order instead of one `lockOwner` per course
keeps the endpoint's single error for "a course in the list is invalid" and a deterministic lock order. The
pre-checks outside the transaction may stay as a fast path; the locked reads are the ones that decide.

### 7. Controllers

```ts
// academic-year.controller.ts
const DELETE_SUPERADMIN_ONLY = requireSuperadmin('Solo un superadmin puede borrar años lectivos');
router.delete('/:id', DELETE_SUPERADMIN_ONLY, async (req, res) => { await svc.remove(req.institutionId!, +req.params.id); res.status(204).send(); });

// course.controller.ts
const DELETE_SUPERADMIN_ONLY = requireSuperadmin('Solo un superadmin puede borrar cursos');
router.delete('/:id', DELETE_SUPERADMIN_ONLY, async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, +req.params.id); res.status(204).send(); });
```

- `requirePermission(R,'delete')` is **replaced**, not stacked (same reasoning as feature 63: it is a
  no-op for a superadmin). `router.use(requireInstitution)` still runs first, so a superadmin without
  `X-Institution-Id` keeps getting 400.
- The guard runs before the handler, so a non-superadmin gets 403 for unknown ids too (R1 c, d).

### 8. What stays

- `removeEmptyEnrollmentsOf` and `ENROLLMENTS_HAVE_RECORDS_MESSAGE` stay for the student delete (P1). Its
  owner union keeps the `courseId`/`academicYearId` variants; narrowing it is not needed for this change.
- No migration: `role_permissions` is untouched (S10).

## Concurrency

Lock order is unchanged: writers take `FOR SHARE` on year, then course, then student; a course delete
takes `FOR UPDATE` on that one row only; a year delete takes `FOR UPDATE` on the year, then on its live
quarters. Neither locks enrollments. The only other writer of quarter rows, `quarter.service.ts::update`/
`remove`, locks a single quarter row and nothing after it, so it cannot close a cycle with the year delete;
`create` locks the year `FOR SHARE` before inserting and never holds a quarter row lock. The student delete still locks student then enrollments. A course delete racing a student delete
that share an enrollment no longer contend on enrollment rows: the course delete either sees the
enrollment live (409) or already deleted by the committed student delete (204).

## Error paths

| Situation | Status | Message |
|---|---|---|
| Not a superadmin | 403 | `Solo un superadmin puede borrar años lectivos` / `Solo un superadmin puede borrar cursos` |
| Superadmin without `X-Institution-Id` | 400 | `Selecciona una institución` (unchanged) |
| Unknown or deleted id (also deleted while waiting for the lock) | 404 | `Academic year not found` / `Course not found` |
| Related data | 409 | messages in change 1 |

## Tests

- New `tests/academic-year-course-delete.test.ts` (added to **both** lists in `tests/run.sh`): R1–R4, R6,
  R7, P2, P3. Fixtures by SQL like `delete-only-empty-enrollments.test.ts`, except R2 e, R2 j and R4 i,
  which create the year through `POST /api/academic-years` to get the seeded quarters. R4 l adds a
  `BEFORE UPDATE` trigger on `academic_years` that raises for the fixture's id and drops it in `finally`.
  R7 a/b hold the quarter row in a test transaction (`UPDATE quarters SET ...`) and wait for the delete
  with `waitForLockWaits`; R7 c uses the `inOrder` helper with the holder on the quarter row, the delete as
  `first` and the `PUT /api/quarters/:id` as `second` (copy both helpers or move them to
  `tests/helpers/`). Actors from `tests/helpers/test-users.ts`
  (`roleName: 'superadmin', institutionId: null` plus `X-Institution-Id`, and an admin whose role grants
  the flags).
- `tests/delete-only-empty-enrollments.test.ts` rewrites the course/year rows that assume the cascade:
  - "a student, a course or an academic year whose enrollments are empty is deleted with one event per
    enrollment" → keeps the student row (P1); course/year rows move to R2/R3 (409, nothing deleted).
  - "an enrollment created while its ... owner is deleted": the "creation first" branch for course/year
    now expects 409 and a live enrollment (R5 b).
  - "a roster import racing the delete ...": the "import first" branch now expects 409 (R5 d).
  - "two deletes sharing enrollments wait for each other without a deadlock": becomes a student delete vs a
    course delete with the outcomes in "Concurrency" above (no deadlock, never a live enrollment under a
    deleted owner).
  - "a student, a course or an academic year with an enrollment with records cannot be deleted": course/year
    rows now assert the new 409 message.
- `tests/withdrawn-enrollment-hiding.test.ts` ("... with a withdrawn enrollment cannot be deleted") only
  asserts 409 and nothing deleted: it still holds; no change expected.

Coverage grouping (docs/specs.md "Coverage granularity"): R2 and R3 can share one table-driven test with a
row per case and owner; R1 cases a–e share one test.

## Discarded alternatives

- **Untouched quarters stay live under the deleted year (only skip them in the check).** Rejected by the
  human decision S7: it leaves live quarters pointing at a deleted year, which `findActiveAcademicYear`
  and the quarter list would never reach again.
- **Decide "untouched" by comparing `name` to the seeded names.** Rejected: the name is auto-generated and
  editable, and the human decision names dates and description only; a renamed quarter without dates or
  description is still untouched (R4 j).
- **Make `quarter.service.ts::update` lock the year `FOR SHARE` too.** Not needed: locking the quarter rows
  in the delete already gives R7's guarantee, and changing the quarter update is outside this request.

- **Keep the cascade for "empty" enrollments, block only on records.** That is today's behavior; the
  request explicitly asks to refuse a year "si ya tiene algún dato relacionado", and the feature
  description lists empty enrollments as blocking. (Quarters are cascaded only when untouched, S7.)
- **Clear `can_delete` on `academic_years`/`courses` for every non-superadmin role with a migration, and
  keep `requirePermission`.** Rejected: `DELETE /api/quarters/:id` uses the `academic_years` delete flag,
  so admins would lose quarter deletion; and a grant could later re-open the door, which is what
  `requireSuperadmin` exists to prevent.
- **Rely on foreign keys (hard delete, let `violates foreign key` → 409).** Rejected: the project never
  hard-deletes (`docs/architecture.md`), soft-deleted children would still block, and the generic
  `Referencia inválida` message does not say what is in the way.
- **Count soft-deleted rows as related data.** Rejected (S5): nothing in the API purges or restores them, so
  a year that ever had an enrollment deleted could never be deleted.
