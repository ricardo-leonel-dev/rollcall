# Requirements — job_and_ai_tenant_scope_check

## Request (verbatim)
Yes, I approve spec and create separate feature as you propose

Feature description (recorded with the request, carries its substance):
GET /api/jobs/:id solo exige institución: no valida permiso ni que el job pertenezca a la institución (y cursos) del usuario, así que cualquier usuario autenticado puede leer el resultado de voz/foto de otra institución adivinando el id de BullMQ. Además /api/ai/* no valida que course_id esté dentro del alcance del usuario (req.courseIds). Encontrado al escribir la spec de request_validation_zod_reports_jobs.

Acceptance:
- GET /api/jobs/:id devuelve 404 para un job de otra institución o de un curso fuera del alcance del usuario
- GET /api/jobs/:id exige permiso de lectura de inasistencias
- POST /api/ai/voice-absence y /api/ai/photo-absence rechazan un course_id fuera de req.courseIds

Out of scope: Migrar validación a zod (es de request_validation_zod_reports_jobs).

## Assumptions
- S1: The owner of a job is read from the data BullMQ already stores: both `VoiceAbsenceJobData` and `PhotoAbsenceJobData` carry `institutionId` and `courseId`, set by `POST /api/ai/*` from `req.institutionId` and the body's `course_id`. No new job field and no DB lookup is needed (the request says "que el job pertenezca a la institución (y cursos) del usuario").
- S2: A job is in scope when `job.data.institutionId === req.institutionId` and, when `req.courseIds` is a list, `job.data.courseId` is in it. `req.courseIds === null` (rector, admin, general inspector, superadmin) sees every course of the institution.
- S3: A superadmin is treated like any other caller, with `req.institutionId` taken from `X-Institution-Id`: they see a job only while the header names the job's institution. Superadmin skips the permission check, as `requirePermission` already does.
- S4: An out-of-scope job answers exactly what a missing job answers today (404 `{ "error": "Job no encontrado" }`), so a caller cannot tell a foreign job from a nonexistent id (the request says "devuelve 404").
- S5: A job whose data has no numeric `institutionId` (not expected; every enqueue sets it) is treated as out of scope.
- S6: The voice and photo queues number their jobs independently, so the same id can exist in both. Today the voice job always wins. With this feature the voice job is returned when it is in scope; otherwise the photo job with that id is returned when it is in scope; otherwise 404. Returning the in-scope job instead of a 404 is a decision the request is silent on.
- S7: "Lectura de inasistencias" is `requirePermission('absences', 'read')`, checked before the id is validated or any queue is read, like `GET /api/jobs/voice-logs`. A role with `absences:create` but no `absences:read` can upload but cannot poll; the request asks for read explicitly.
- S8: "course_id fuera de req.courseIds" on `POST /api/ai/*` is extended to the course scope the rest of the API uses (`course.service.findById`): a course of another institution, or a deleted one, is also rejected, even for a caller with `req.courseIds === null`. The answer is 404 `{ "error": "Course not found" }`, the message `GET /api/export/excel` and the course services already return for an out-of-scope course.
- S9: `academic_year_id` of `POST /api/ai/*` is not checked against the institution in this feature (the request names only `course_id`); the roster query already filters by institution.
- S10: `PATCH /api/jobs/:jobId/confirm` and `GET /api/jobs/voice-logs` are not changed: both already filter by `req.institutionId` and check a permission.

## R1 — Job result only within the caller's scope
WHEN a caller requests `GET /api/jobs/:id`, the system SHALL answer the job's state only if the job is in the caller's scope (S2), and SHALL otherwise answer 404 `{ "error": "Job no encontrado" }`.

| Case | Caller | Job(s) with that id | Expected |
|---|---|---|---|
| a | admin of institution A (`courseIds` null) | voice job of A, course A1, completed | 200 `{ status: 'completed', result }` |
| b | admin of institution A | voice job of institution B | 404 `Job no encontrado` |
| c | user scoped to course A1 | photo job of A, course A2 | 404 `Job no encontrado` |
| d | user scoped to course A1 | photo job of A, course A1, active | 200 `{ status: 'active' }` |
| e | admin of institution A | failed job of institution B | 404 `Job no encontrado` (not 422, no `failedReason` in the body) |
| f | superadmin, `X-Institution-Id: A` | voice job of A | 200 with its state |
| g | superadmin, `X-Institution-Id: B` | voice job of A | 404 `Job no encontrado` |
| h | admin of institution A | job of A whose data has no `institutionId` | 404 `Job no encontrado` |
| i | admin of institution A | voice job N of B and photo job N of A | 200 with the photo job's state |
| j | admin of institution A | voice job N of A and photo job N of A | 200 with the voice job's state |
| k | any of the 404 cases above | — | body is identical to the body for an id no queue holds |

## R2 — Job polling requires absences read
WHEN a caller requests `GET /api/jobs/:id`, the system SHALL require read permission on `absences` before validating the id or reading any queue.

| Case | Caller | Expected |
|---|---|---|
| a | role with no `absences` row in `role_permissions` | 403 `Sin permisos para este recurso`, no queue read |
| b | role with `absences` row and `can_read = false` (even with `can_create = true`) | 403 `Sin permiso de read en absences`, no queue read |
| c | role with `absences:read`, in-scope job | 200 with the job's state |
| d | superadmin (with `X-Institution-Id`), in-scope job | 200 with the job's state |
| e | case a with a malformed id (`abc`) | 403 (permission answered before the id issue), no queue read |

## R3 — AI uploads accept only a course in the caller's scope
WHEN a caller posts to `POST /api/ai/voice-absence` or `POST /api/ai/photo-absence` with a well-formed body, the system SHALL enqueue the job only if `course_id` is a non-deleted course of `req.institutionId` and, when `req.courseIds` is a list, is in it; otherwise it SHALL answer 404 `{ "error": "Course not found" }` and enqueue nothing. Each case applies to both endpoints.

| Case | Caller | `course_id` | Expected |
|---|---|---|---|
| a | user scoped to course A1 | A2 (same institution, outside scope) | 404 `Course not found`, no job added |
| b | user scoped to course A1 | A1 | 202 `{ jobId }`, job data has `institutionId` A and `courseId` A1 |
| c | admin of A (`courseIds` null) | course of institution B | 404 `Course not found`, no job added |
| d | admin of A | soft-deleted course of A | 404 `Course not found`, no job added |
| e | admin of A | A2 | 202 `{ jobId }` |
| f | superadmin, `X-Institution-Id: A` | course of B | 404 `Course not found`, no job added |

## P1 — Job state mapping and id validation stay as they are
For an in-scope job, `GET /api/jobs/:id` still answers `completed` → 200 `{ status, result }`, `failed` → 422 `{ status: 'failed', error }`, any other state → 200 `{ status }`; an id no queue holds → 404 `Job no encontrado`; a malformed id from a caller with permission → 400 issue `El id del proceso debe ser un entero positivo` with no queue read (existing tests in `tests/reports-jobs-request-validation.test.ts`, kept passing).

## P2 — Upload validation and institution requirement stay as they are
`POST /api/ai/*` still answers the file and body issues of feature 89 (`Audio requerido`, `Imagen requerida`, the course/year/date messages) before the course scope is checked, and a superadmin without `X-Institution-Id` still gets 400 `Selecciona una institución` on `/api/jobs/:id` and `/api/ai/*` (existing tests kept passing, plus one assertion for the 400 if none exists).
