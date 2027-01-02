# Conventions

## Language and style

- TypeScript on Node 22: `strict`, target `ES2022`, `module: commonjs`, `experimentalDecorators` and
  `emitDecoratorMetadata`.
- No formatter or linter: match the surrounding file by hand, with 2-space indent and single quotes.
- No line length limit. Keep the aligned columns of a route table when adding a route to it.
- Names, comments and tests are in English, SQL migrations included.
- Every message a user can see is in Spanish. Technical details (an unexpected error, the raw answer of an AI service)
  go to the log, never to the user.

## Names

| Construct | Convention | Example |
|---|---|---|
| Entity class and file | `PascalCase.ts`, singular, `@Entity('table_name')` | `Student.ts` -> `@Entity('students')` |
| Entity column | `snake_case` in the database, `camelCase` property | `@Column({ name: 'id_number' })` -> `idNumber` |
| Controller file | `kebab-case.controller.ts`, default-exports a `Router` | `student.controller.ts` (exception: `bull-board.ts`) |
| Service file | `kebab-case.service.ts`, exports `async function`s | `student.service.ts` |
| Middleware file | `kebab-case.middleware.ts`, exports named functions | `institution.middleware.ts` |
| Queue and worker | `<domain>.queue.ts` (`Queue` and job data type), `<domain>.worker.ts` | `voice-absence.queue.ts` |
| Permission resource | `const R = '<resource>'` at the top of the controller, used in every `requirePermission(R, action)` | `const R = 'students'` |
| Schema file | `src/schemas/<resource>.schema.ts`, exports the schemas and their inferred types | `withdrawalReasonCreate`, `WithdrawalReasonCreate` |

- A module shared by several services, or a value several schemas use, is `kebab-case.ts` with no suffix:
  `roster-number.ts`, `password-policy.ts`.

## File structure

- No license header and no file docstring.
- Controller: imports, `const router = Router()`, optional `const R`, `router.use(requireInstitution)` when the whole
  resource is institution-scoped, one route per permission, `export default router`.
- When only some routes need an institution, `requireInstitution` goes on each of them, before the permission check.
- Service: exported functions in CRUD order (`findAll`, `findById`, `create`, `update`, `remove`), private helpers
  above their first use.

## Errors and logs

- A client-facing failure is thrown as
  `throw Object.assign(new Error('Estudiante no encontrado'), { status: 404 })`.
- A file that throws many of them may wrap it in small helpers (`notFound(message)`, `conflict(message)`).
- Give a `status` to every expected failure: an `Error` without one is a 500.
- Log with `logger`, never `console`: `logger.error({ err }, '[area] message')`, with the data in the object and the
  area in brackets.
- A new secret field is added to `SENSITIVE_KEYS` of `src/logger.ts`.

## Request validation

- Every new endpoint validates its request with zod before the handler, with
  `validate({ params, query, body })` (`middleware/validate.middleware.ts`). It parses the parts it is given in that
  order, writes the parsed output back onto the request and leaves the others untouched.
- Declare it on the route, after the permission check:
  `router.post('/', requirePermission(R, 'create'), validate({ body: reasonCreate }), handler)`.
- The service takes the inferred types (`z.infer`) and keeps no copy of the rules; the handler casts the parsed part
  to them.
- Every field sets its own Spanish message with `{ error: '...' }`: no English zod default reaches a user. The root of
  a body schema uses `BODY_NOT_OBJECT`. Shared builders live in `src/schemas/common.schema.ts`.
- Unknown keys are stripped, and transforms (`.trim()`, `z.coerce`) apply to what the handler reads.
- A failed validation answers 400 with `{ error, issues }`:

```json
{
  "error": "El nombre del motivo no puede estar vacío",
  "issues": [
    { "location": "body", "path": "name", "message": "El nombre del motivo no puede estar vacío" },
    { "location": "body", "path": "severity", "message": "severity debe ser uno de: low, medium, high" }
  ]
}
```

- `error` is the first issue's message, the text the frontend shows. `issues` has every failure: `location` is
  `params`, `query` or `body`; `path` is the zod path joined with `.`, `''` for the whole part.
- Only a failed request validation answers `issues`; any other 400 carries its message in `error`, without `issues`.
- Uploads use `createUpload` with its limits and, when the file is required, `requireFile` or `requireFiles`. `params`
  are validated before the upload, `body` after it.

## SQL

- Values travel as parameters (`$1`). Only constants and the shared SQL fragments are interpolated.
- A raw query returns a date column as text (`date::text` or `to_char`).

## Schema changes

- `synchronize` is off: the schema changes only through SQL files in `../postgres/`.
- Order: the SQL file, then the entity, then the entity in the `entities` list of `data-source.ts`.
- The SQL starts with `SET search_path TO attendance, public;`, runs in a transaction and can be applied twice with
  the same result.
- A migration is applied by hand before the code that needs it is deployed, and the running backend and excel-service
  keep working with it. A column or table is dropped only once no deployed code uses it. A change that breaks the running
  version, such as a rename, is applied with both stopped.

## Transactions and locking

### Events

- `recordEvents(em, ...)` writes the domain event in the transaction of its mutation. Examples: `citation.service`
  `update()`, `close()` and `remove()`; `absence.service` `createRange()` and `remove()`; `enrollment.service`
  `update()` and `remove()`.
- An edit that changes nothing records no event.
- An event with no mutation of its own (a login, an export, the summary of an import) is written on
  `AppDataSource.manager`, once the work is done.

### Lock order

- A mutation locks the row it changes inside its transaction and works on the locked copy. Every check on state another
  request can change runs inside the transaction, after the lock, through `em`.
- Only input validation runs before the transaction. Throwing inside it rolls everything back, the event included.
- Full order: owners, then enrollment, then its records (absences, citations, justifications, their links and
  attachments).
- The owners of an enrollment are locked in this order: academic year, course, student.
- Several enrollments are locked with one `SELECT ... ORDER BY id FOR UPDATE`.
- An absence delete locks the linked justifications after the absence, in id order.
- A change of a user's courses locks the user, then the academic year, then the courses in id order.

### Enrollment and records

- Every mutation of an enrollment's data, creations and attachment uploads included, calls
  `assertEnrollmentNotWithdrawn` in the transaction of its write.
- Only `FOR UPDATE` on the `enrollments` row keeps a withdrawal out: `FOR SHARE`, `FOR NO KEY UPDATE` and the lock of
  the record do not. `assertEnrollmentNotWithdrawn(enrollmentId, em)` takes that lock and then reads
  `student_withdrawals`; `em` is required.
- A new record calls `lockEnrollmentForNewRecord(id, em)` first: it locks the enrollment and rejects a deleted one
  (404) or a withdrawn one (409).
- A change of a record uses `lockRecordOfEnrollment(em, Entity, where, checkScope)`: it reads the record without a
  lock for its `enrollmentId`, checks the course scope (404), checks the withdrawal under the enrollment lock (409),
  then locks the record and reads it again (`null` is a 404).
- An attachment upload or delete locks the enrollment first, with `assertEnrollmentNotWithdrawn`.
- `student-withdrawal.service` `withdraw()` locks the enrollment `FOR UPDATE`, answers 404 when it is deleted, and
  looks up the active withdrawal under that lock (409). The partial unique index is the backstop.

### Deletes

- An enrollment is deleted only while it is empty: no live absence, tardy, justification or citation, and no
  withdrawal, active or reverted. Otherwise 409. The check runs under the enrollment lock.
- The student delete uses `removeEmptyEnrollmentsOf(em, ...)`: it locks the student `FOR UPDATE` (404 when gone), then
  all its live enrollments; it rejects the whole delete when any has records, and records one `EnrollmentDeleted` per
  enrollment.
- The course and academic-year deletes never touch enrollments. They lock their own row `FOR UPDATE` and answer 409
  when a live enrollment, a course-year link, a course assignment or a touched quarter points at it. The academic year
  also locks its live quarters before that check.

### Owners

- Every enrollment writer locks the owners `FOR SHARE` before it writes any enrollment of them, and answers the
  owner's 404 when one is deleted.
- A new course-year link or a change of a user's courses locks its owners `FOR SHARE` before its checks. Every writer of
  a quarter locks the academic year `FOR UPDATE` before its checks.
- The roster import (`import.service` `importRoster()`) runs one transaction per sheet. It locks the active academic
  year `FOR SHARE` at the start, the existing course `FOR SHARE` before the rows, and each matched student `FOR UPDATE`
  before writing it or its enrollment.
- In the roster import, a deleted year or course fails its sheet; a deleted student fails only its row. A failed sheet
  rolls back with its events and goes to `errors`; the committed sheets stay, and the report counts only committed
  work.
- The creation of non-school days locks the institution's live quarters `FOR SHARE` in id order before it reads the
  school period.

### The citation slot

- `assertSlotFree(em, slot)` (`src/services/citation-slot.ts`) takes
  `pg_advisory_xact_lock(<institution>, <date> - DATE '2000-01-01')` before its lookups, inside the caller's
  transaction.
- It is taken after the enrollment and citation locks, and nothing is locked after it.
- A move locks only the new date; a transaction that needs two dates takes them in ascending order.
- It is the only advisory lock: a new one must use keys that do not collide with it.

## Comments

- No comments by default: only for a non-obvious why, such as a workaround or a subtle invariant.

## Tests

- See testing.md.
