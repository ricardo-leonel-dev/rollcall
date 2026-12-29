# Design — job_and_ai_tenant_scope_check

Conventions: `docs/architecture.md` (controller/service split, middleware order) and `docs/conventions.md`
(thrown HTTP errors, tests). Only the choices made inside them are explained here.

## Files to touch

| File | Change |
|---|---|
| `src/controllers/jobs.controller.ts` | `GET /:id`: add `requirePermission('absences', 'read')` before `validate`; look up both queues and keep the first job in scope (R1, R2) |
| `src/controllers/ai.controller.ts` | both `POST` routes: after `validate`, call `courseService.findById(req.institutionId!, req.courseIds ?? null, body.course_id)` before `queue.add` (R3) |
| `tests/job-ai-tenant-scope.test.ts` | new: R1, R2, R3 over HTTP |
| `tests/reports-jobs-request-validation.test.ts` | fake jobs get a `data` with the fixture's institution and course, so the existing state-mapping tests stay in scope (P1) |
| `tests/run.sh` | add the new file to both lists |

No migration, no new service, no change to queue data shapes or to the workers.

## R1 — job scope (`jobs.controller.ts`)

A pure helper, local to the controller (no DB access, so it does not belong in a service):

```ts
function jobInScope(
  data: { institutionId?: unknown; courseId?: unknown } | undefined,
  institutionId: number,
  courseIds: number[] | null,
): boolean
```

True only when `typeof data?.institutionId === 'number'`, it equals `institutionId`, and either
`courseIds === null` or `courseIds.includes(data.courseId as number)` (S2, S5).

Route:

```ts
router.get('/:id', requirePermission('absences', 'read'), validate({ params: jobIdParams }), async (req, res) => {
  const { id } = req.params as unknown as JobIdParams;
  const scope = (job: { data?: ... } | undefined | null) =>
    job && jobInScope(job.data, req.institutionId!, req.courseIds ?? null) ? job : undefined;
  const job = scope(await voiceAbsenceQueue.getJob(id)) ?? scope(await photoAbsenceQueue.getJob(id));
  if (!job) { res.status(404).json({ error: 'Job no encontrado' }); return; }
  // state mapping unchanged (P1)
});
```

- Voice is read first, photo second, as today; the photo queue is now also read when the voice job exists
  but is out of scope (S6, R1 i/j).
- The out-of-scope answer is the same line as the missing-job answer, so the bodies match (R1 k, S4).
- The scope is decided before `job.getState()` and before `failedReason`/`returnvalue` are read, so
  nothing of a foreign job reaches the response (R1 e).
- `requirePermission` runs before `validate`, the same order as `GET /voice-logs` (R2 e).

## R3 — course scope on upload (`ai.controller.ts`)

Reuse `src/services/course.service.ts::findById(institutionId, courseIds, id)`: it already throws
`Object.assign(new Error('Course not found'), { status: 404 })` for a course outside `courseIds`, of another
institution, or soft-deleted (S8). The handler awaits it before `queue.add`; the thrown error goes to
`error.middleware.ts` (Express 5 forwards rejected async handlers), so no `try/catch` in the controller.

Order on each route stays: `requirePermission('absences','create')` → `upload.single` → `requireFile` →
`validate` → handler (course check, then enqueue). The file and body issues are therefore answered before
the course scope (P2), and an out-of-scope course never reaches the queue.

## Error paths

| Condition | Status | Body |
|---|---|---|
| No `absences:read` on `GET /api/jobs/:id` | 403 | existing `requirePermission` messages |
| Job missing or out of scope | 404 | `{ "error": "Job no encontrado" }` |
| `course_id` out of scope on `/api/ai/*` | 404 | `{ "error": "Course not found" }` |
| Superadmin without `X-Institution-Id` | 400 | `{ "error": "Selecciona una institución" }` (unchanged) |

## Tests

`tests/job-ai-tenant-scope.test.ts`, integration style against the real app and Postgres, with the queue
`add`/`getJob` methods replaced by recorders exactly as `tests/reports-jobs-request-validation.test.ts`
does (fake jobs here carry `data: { institutionId, courseId }`). Fixture: institution A with courses A1, A2
and a soft-deleted A3, an active academic year; institution B with course B1; users: admin of A (no
`user_courses`), user scoped to A1 with `absences` read+create, a role with `absences` create but not read,
a role with no `absences` row, a superadmin. Tests assert status, body and the recorder arrays (no job
added, no queue read); none read source text.

## Discarded alternatives

- **Store an owner record per job in Postgres and check it there.** Rejected: the job data already carries
  `institutionId`/`courseId` (S1), jobs expire from Redis after 1 h / 24 h, and a table would add a
  migration and a write per upload for no extra guarantee.
- **Answer 403 for an out-of-scope job or course.** Rejected: it confirms the id exists in another
  institution; the API's convention (`enrollment-scope.ts`, `course.service.ts`, `export.controller.ts`)
  is 404 for anything outside the caller's reach.
- **Return 404 when the voice job with the id is out of scope, without reading the photo queue.**
  Rejected: the two queues number jobs independently, so a caller's own photo job would become unreadable
  whenever another institution has a voice job with the same id (S6).
- **Check only `req.courseIds` on `/api/ai/*` (the literal acceptance).** Rejected in favour of
  `course.service.findById`: the same one-line call also rejects a course of another institution for
  unscoped callers, which is the same rule seen from the admin side (S8). Flagged as an assumption so the
  human can narrow it.
