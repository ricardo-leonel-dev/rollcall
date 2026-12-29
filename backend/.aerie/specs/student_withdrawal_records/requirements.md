# Requirements — Student withdrawal records

Part 2 of 3 of the split of feature #20 `student_withdrawal`: #21 `withdrawal_reasons_catalog` (done) →
#22 `student_withdrawal_records` (this spec) → #23 `withdrawn_enrollment_hiding`. This part records
and reverts withdrawals of an **enrollment** (matrícula), lists them, shows a student's withdrawal
history and the statistics by reason, and emits the matching domain events (#24). Hiding withdrawn
enrollments from lists, dashboards, rosters, reports and the export, and making their data read-only,
is #23 and out of scope here.

## Request (verbatim)
Retiro de matrícula (por año lectivo) con tabla student_withdrawals y catálogo withdrawal_reasons para estadística de motivos; observaciones opcionales; "apruebo la división pero quisiera que se contemple que GET /api/students se filtre considerando institucion y ano lectivo"

Feature title (no description recorded): "Withdraw/reinstate an enrollment, withdrawn list + history, stats by reason".
Leader note (2026-11-15, Ricardo Aguilar): the withdrawal must be recorded as a `StudentWithdrawn` event in
`domain_events` via #24's helper, in the same transaction.

## Assumptions
- S1: Withdrawal is per **enrollment** (the request says "Retiro de matrícula (por año lectivo)"). An enrollment is withdrawn iff it has a `student_withdrawals` row with `reverted_at IS NULL`. Nothing is written to `enrollments` or `students`; #23 builds its hiding filter on that predicate.
- S2: `student_withdrawals` holds one row per withdrawal: `enrollment_id`, `withdrawal_date`, `reason_id` (FK to `withdrawal_reasons`), `notes` (optional, the request's "observaciones opcionales"), the recording user and server timestamp, and `reverted_at` + `reverted_by_user_id` for reinstatement. A reinstated enrollment can be withdrawn again, which creates a new row; at most one non-reverted row per enrollment (partial unique index).
- S3: Rows are never deleted: the app has no DELETE path for withdrawals, and the FKs to `enrollments`/`withdrawal_reasons` are `ON DELETE RESTRICT`. No database trigger enforces it (unlike `domain_events`): the audit guarantee already lives in `domain_events`, and a trigger would need a purge escape hatch only for tests.
- S4: The leader's note said "instead of a separate withdrawal log table"; the request and the leader's later brief both ask for the `student_withdrawals` table. Both exist with different jobs: `student_withdrawals` is the current state plus the data for lists and statistics; `domain_events` is the audit trail of who did what and when.
- S5: Reinstating is `POST /api/student-withdrawals/:id/revert`, guarded by `student-withdrawals:update` (it updates the row; nothing is deleted). Withdraw is `POST /api/student-withdrawals` with `create`. No route uses `delete`.
- S6: Withdrawal date: optional, defaults to today in Ecuador local time (`America/Guayaquil`, the same zone `domain-event.service.ts` uses since c08ee16); never in the future; and within the enrollment's academic year `start_date`..`end_date` (each bound only checked when it is not NULL).
- S7: The reason must be a non-deleted, active reason of the caller's institution. A reason deleted after a withdrawal still shows its name on that withdrawal and still counts in the statistics.
- S8: `notes` is trimmed; empty or whitespace-only becomes `null`; at most 1000 characters after trimming.
- S9: Permission seed in the migration, derived from each role's existing `students` row: `can_read` = `students.can_read`; `can_create` and `can_update` = `students.can_delete` (by default admin, rector, inspector withdraw and reinstate; teacher and readonly only read); `can_delete` = false. Superadmin bypasses as usual. With these rows, #21's `GET /api/withdrawal-reasons` starts answering 200 for every role that can read withdrawals (its R9).
- S10: Course-scoped callers (`req.courseIds` is an array) can only withdraw, revert, list, see history and statistics of enrollments in their courses; anything else answers 404 (writes) or is filtered out (reads), like the other services.
- S11: Lists, history and statistics leave out withdrawals whose enrollment or student is soft-deleted (`deleted_at` set): a deleted record was a mistake and must not inflate statistics. Those rows stay in the table.
- S12: "History" = all withdrawal rows of one student across academic years, reverted ones included, newest first. The student's absences, justifications and citations of a withdrawn enrollment are **not** part of this feature: they stay readable through the existing `GET /api/student-history/:enrollmentId/*`, and #23 must keep that endpoint working for withdrawn enrollments when it hides them elsewhere.
- S13: Statistics count only current (non-reverted) withdrawals, optionally filtered by academic year and course, and list every active reason of the institution even with count 0 (so a chart has stable categories), plus any deleted/inactive reason that still has withdrawals.
- S14: Domain events: `StudentWithdrawn` and `StudentReinstated`, `entity_type = 'student_withdrawal'`, `entity_id` = the withdrawal row id (the entity whose row changed, as #24 does for absences), payload `{ before, after }` with a withdrawal snapshot that carries `enrollmentId` and `studentId`, so a per-student audit search is possible from the payload.
- S15: The request's "`GET /api/students` se filtre considerando institución y año lectivo" is assigned to #23, not here: a per-year student list only differs from today's once withdrawn enrollments are hidden, which is #23's job. If the user wants it in this feature, this is the line to change.
- S16: No new `user_modules` key: the frontend's withdrawals view lives under the existing `students` module and is gated by the `student-withdrawals` read permission.
- S17: Next free migration number is `29` (`../postgres/` tops out at `28_domain_events.sql`).
- S18: `enrollments.is_enrolled` (the legacy Excel SI/NO flag, written only by `src/services/import.service.ts` and exposed by `enrollment.service.ts`) is legacy: this feature neither reads nor writes it, and withdrawn state is ONLY the S1 predicate. Dropping the column, converting existing `is_enrolled = FALSE` enrollments into `student_withdrawals` rows with reason "Otro", and changing the import belong to the separate feature `drop_enrollment_is_enrolled` (depends on #22 and #23), out of scope here.

## R1 — Withdrawals table
The system SHALL provide migration `../postgres/29_student_withdrawals.sql` that creates `student_withdrawals` and can be applied any number of times without error.

| Case | Check | Expected |
|---|---|---|
| a | columns after migration | `id` serial PK; `institution_id` integer NOT NULL → `institutions(id)`; `enrollment_id` integer NOT NULL → `enrollments(id)`; `reason_id` integer NOT NULL → `withdrawal_reasons(id)`; `withdrawal_date` date NOT NULL; `notes` varchar(1000) NULL; `withdrawn_by_user_id` integer NULL → `users(id)`; `created_at` timestamptz NOT NULL default now(); `reverted_at` timestamptz NULL; `reverted_by_user_id` integer NULL → `users(id)` |
| b | insert a second row with `reverted_at IS NULL` for an enrollment that already has one | unique violation |
| c | insert a new non-reverted row for an enrollment whose only row is reverted | succeeds |
| d | `DELETE FROM enrollments` (hard delete) of an enrollment that has a withdrawal row | foreign key violation; both rows remain |
| e | set `reverted_by_user_id` while `reverted_at` stays NULL | check violation |
| f | apply the migration file twice in a row | no error on the second run; still exactly one `student-withdrawals` row per role from R2 |

## R2 — Withdrawal permissions
The system SHALL guard `POST /` with `requirePermission('student-withdrawals','create')`, `POST /:id/revert` with `'update'` and every `GET` with `'read'`, and migration 29 SHALL seed `student-withdrawals` from each role's `students` row (S9).

| Case | Input | Expected |
|---|---|---|
| a | any `/api/student-withdrawals` request without a token | 401 |
| b | role with no `student-withdrawals` row, or the matching flag false, calls each route | 403; nothing written |
| c | superadmin without `X-Institution-Id` | 400 `Selecciona una institución` (existing `requireInstitution`) |
| d | after migration, a role with `students.can_delete = true` | `student-withdrawals` row with `can_read`, `can_create`, `can_update` true and `can_delete` false |
| e | after migration, a role with `students.can_read = true`, `students.can_delete = false` | `student-withdrawals` row with only `can_read` true |
| f | after migration, a `teacher` user (role seeded by `02_auth_schema.sql`, no `withdrawal-reasons` row) calls `GET /api/withdrawal-reasons` | 200 (#21 R9 now reachable) |

## R3 — Withdraw an enrollment
WHEN a caller with `student-withdrawals:create` sends `POST /api/student-withdrawals` with `{ enrollmentId, reasonId, withdrawalDate?, notes? }`, the system SHALL insert a non-reverted withdrawal row for that enrollment and respond 201 with the withdrawal (design.md "API contract").

| Case | Input | Expected |
|---|---|---|
| a | valid body, `withdrawalDate` today or earlier inside the academic year | 201; body has the R3 response shape; `withdrawnBy.id` = caller; one row in the table with `reverted_at` NULL |
| b | `withdrawalDate` omitted | 201; `withdrawalDate` = today in `America/Guayaquil` |
| c | `notes` `"  Se muda  "` / omitted / `""` / `"   "` | stored `Se muda` / `null` / `null` / `null` |
| d | `notes` over 1000 characters after trimming, or not a string | 400 `Las observaciones no pueden superar 1000 caracteres`; nothing written |
| e | `withdrawalDate` not a real `YYYY-MM-DD` date | 400 `withdrawalDate debe tener formato YYYY-MM-DD`; nothing written |
| f | `withdrawalDate` after today (Ecuador) | 400 `La fecha de retiro no puede ser futura`; nothing written |
| g | `withdrawalDate` before the academic year's `start_date` or after its `end_date` | 400 `La fecha de retiro debe estar dentro del año lectivo`; nothing written |
| h | `reasonId` missing or not a positive integer | 400 `El motivo del retiro es obligatorio`; nothing written |
| i | `reasonId` of another institution, soft-deleted, or `is_active = false` | 400 `Motivo de retiro inválido`; nothing written |
| j | enrollment already has a non-reverted withdrawal (including two concurrent requests) | 409 `La matrícula ya está retirada`; still exactly one non-reverted row |
| k | `enrollmentId` missing, not a positive integer, soft-deleted, or of another institution | 404 `Enrollment not found`; nothing written |
| l | course-scoped caller, enrollment in a course outside `req.courseIds` | 404 `Enrollment not found`; nothing written |

## R4 — StudentWithdrawn event
WHEN a withdrawal row is inserted (R3), the system SHALL record one `StudentWithdrawn` domain event through `recordEvents` in the same transaction, with `entity_type = 'student_withdrawal'`, `entity_id` = the withdrawal id, `actor_user_id` = the caller and payload `{ before: null, after: <withdrawal snapshot> }`.

| Case | Input | Expected |
|---|---|---|
| a | successful withdraw (R3a) | exactly 1 event; `institution_id` = caller institution; `after` = `{ id, enrollmentId, studentId, academicYearId, courseId, reasonId, withdrawalDate, notes, revertedAt: null }` |
| b | any rejected withdraw (R3d–l) | 0 events |
| c | the event INSERT fails (test forces it with a temporary `CHECK` on `domain_events`) | request fails with 500; no `student_withdrawals` row written |

## R5 — Reinstate an enrollment
WHEN a caller with `student-withdrawals:update` sends `POST /api/student-withdrawals/:id/revert`, the system SHALL set `reverted_at` = now and `reverted_by_user_id` = caller on that withdrawal and respond 200 with the updated withdrawal.

| Case | Input | Expected |
|---|---|---|
| a | non-reverted withdrawal in scope | 200; `revertedAt` set, `revertedBy.id` = caller; other fields unchanged; the row still exists |
| b | after case a, `POST /api/student-withdrawals` for the same enrollment | 201 (a new row; the old one stays reverted) |
| c | withdrawal already reverted (including two concurrent reverts) | 409 `El retiro ya fue revertido`; `reverted_at`/`reverted_by_user_id` unchanged |
| d | `id` missing, not a positive integer, of another institution, or its enrollment soft-deleted | 404 `Retiro no encontrado` |
| e | course-scoped caller, the withdrawal's enrollment outside `req.courseIds` | 404 `Retiro no encontrado`; row unchanged |

## R6 — StudentReinstated event
WHEN a withdrawal is reverted (R5), the system SHALL record one `StudentReinstated` domain event in the same transaction, with `entity_type = 'student_withdrawal'`, `entity_id` = the withdrawal id, the caller as actor and payload `{ before: <snapshot with revertedAt null>, after: <snapshot with revertedAt set> }`.

| Case | Input | Expected |
|---|---|---|
| a | successful revert (R5a) | exactly 1 event; `before.revertedAt` null; `after.revertedAt` = the stored `reverted_at` |
| b | rejected revert (R5c–e) | 0 events |
| c | the event INSERT fails (forced as in R4c) | request fails with 500; the row keeps `reverted_at` NULL |

## R7 — List withdrawals
WHEN a caller with `student-withdrawals:read` sends `GET /api/student-withdrawals`, the system SHALL respond 200 with the institution's withdrawals matching the filters, ordered by `withdrawalDate` DESC then `id` DESC, leaving out those whose enrollment or student is soft-deleted (S11).

| Case | Input | Expected |
|---|---|---|
| a | no query | only non-reverted withdrawals of the caller's institution; each item has the R3 response shape |
| b | `status=reverted` / `status=all` | only reverted / both |
| c | `academic_year_id`, `course_id`, `reason_id` (each alone and combined) | only matching withdrawals |
| d | `date_from=YYYY-MM-DD&date_to=YYYY-MM-DD` | only withdrawals with `withdrawalDate` in that range, inclusive |
| e | withdrawal whose reason was soft-deleted afterwards | still listed with `reason.name` = the deleted reason's name |
| f | course-scoped caller | only withdrawals of enrollments in their courses |
| g | another institution has withdrawals | none of them returned |
| h | `status` not `active`/`reverted`/`all`, any of `academic_year_id`/`course_id`/`reason_id`/`student_id` not a positive integer, or a date not `YYYY-MM-DD` | 400 `Parámetros de consulta inválidos` |
| i | `student_id=<s>` (alone and combined with `status`/`course_id`) | only withdrawals of student `<s>`'s enrollments that also match the other filters; `[]` when the student has none |

## R8 — Student withdrawal history
WHEN a caller with `student-withdrawals:read` sends `GET /api/student-withdrawals/students/:studentId/history`, the system SHALL respond 200 with every withdrawal of that student's non-deleted enrollments, reverted ones included, ordered by `withdrawnAt` DESC then `id` DESC.

| Case | Input | Expected |
|---|---|---|
| a | student withdrawn from the year-1 enrollment, reinstated, then withdrawn from the year-2 enrollment | 2 items: the year-2 row (active) first, then the year-1 row (reverted); each with the R3 shape |
| b | student never withdrawn | 200 `[]` |
| c | student missing, soft-deleted, or of another institution | 404 `Student not found` |
| d | course-scoped caller, student has withdrawals in and out of their courses | only the in-scope ones |
| e | course-scoped caller, student has no non-deleted enrollment in their courses | 404 `Student not found` |

## R9 — Statistics by reason
WHEN a caller with `student-withdrawals:read` sends `GET /api/student-withdrawals/stats`, the system SHALL respond 200 with `{ total, byReason: [{ reasonId, reasonName, count }] }` counting the non-reverted withdrawals of the institution (S11, S13), ordered by `count` DESC then `reasonName` ASC.

| Case | Input | Expected |
|---|---|---|
| a | 2 withdrawals with reason A, 1 with B, 1 reverted with A | `total` 3; A → 2, B → 1; every other active reason of the institution present with 0 |
| b | `academic_year_id=<y>` and/or `course_id=<c>` | counts only withdrawals of enrollments in that year / course |
| c | a reason soft-deleted after being used | still present with its count and name; a deleted reason with 0 withdrawals is absent |
| d | course-scoped caller | counts only enrollments in their courses |
| e | institution with no withdrawals | `total` 0; every active reason with 0 |
| f | another institution's withdrawals and reasons | never counted nor listed |
| g | an id not a positive integer | 400 `Parámetros de consulta inválidos` |

## P1 — Student delete keeps its behavior
`DELETE /api/students/:id` still soft-deletes the student, their enrollments and absences exactly as before; the student's `student_withdrawals` rows remain in the table unchanged and no longer appear in R7/R8/R9 (test only).
