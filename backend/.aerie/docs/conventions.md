# Code Conventions

> Extreme homogeneity. Agents predict better when the codebase looks like
> itself throughout.

## Language/Style

- **Language & version:** TypeScript, `strict: true`, target `ES2022`,
  `module: commonjs`, `experimentalDecorators` + `emitDecoratorMetadata`
  enabled (required by TypeORM). Node 22.
- **Formatter/linter:** none configured (no ESLint/Prettier config or
  dependency in this project as of this writing). No automated format
  check — match the surrounding file's style by hand (2-space indent,
  single quotes). If a linter/formatter is added later, update this section
  and `docs/verification.md` with the exact command.
- **Line length / formatting rules:** no enforced limit; controllers often
  align route tables in columns for scanability (see `student.controller.ts`)
  — keep that alignment when adding a route to an existing table.

## Names

| Construct | Convention | Example |
|---|---|---|
| Entity class/file | `PascalCase.ts`, singular, matches DB table via `@Entity('table_name')` | `Student.ts` → `@Entity('students')` |
| Entity column | DB is `snake_case` via `@Column({ name: '...' })`, TS property is `camelCase` | `@Column({ name: 'id_number' })` → `idNumber` |
| Controller file | `kebab-case.controller.ts`, default-exports an Express `Router` | `student.controller.ts` (exception: `controllers/bull-board.ts` — no `.controller` suffix, exports named functions + `serverAdapter`, not a default `Router`, because it wires up the Bull Board dashboard rather than a resource) |
| Service file | `kebab-case.service.ts`, exports plain `async function`s (no class) | `student.service.ts` |
| Middleware file | `kebab-case.middleware.ts`, exports named function(s) | `institution.middleware.ts` |
| Queue/Worker pair | `<domain>.queue.ts` defines `Queue` + job data type; `<domain>.worker.ts` defines the matching `Worker` | `voice-absence.queue.ts` / `voice-absence.worker.ts` |
| Permission resource const | Single-letter `const R = '<resource>'` at the top of a controller, reused in every `requirePermission(R, action)` call — used in 12/20 controllers, typically ones with 2+ checks against the same resource | `const R = 'students'` |
| Thrown HTTP error | `Object.assign(new Error('<message>'), { status: <code> })` | `throw Object.assign(new Error('Estudiante no encontrado'), { status: 404 })` |
| Schema file | `src/schemas/<resource>.schema.ts`, exports the zod schemas and the types inferred from them | `withdrawal-reason.schema.ts` → `withdrawalReasonCreate`, `WithdrawalReasonCreate` |

## File Structure

No license header or file-level docstring convention. Controllers follow a
fixed shape: imports, `const router = Router()`, optional `const R = '...'`,
`router.use(requireInstitution)` if the resource is institution-scoped, one
route per permission-checked line, `export default router`. Services are a
flat list of exported functions in rough CRUD order
(`findAll`/`findById`/`create`/`update`/`remove`), private helpers above
their first use.

## Tests

- **Test file location/naming:** `tests/<behavior>.test.ts` — one file per
  behavior, named after the behavior it checks. No `*.spec.ts`.
- **Test framework:** Node's built-in `node:test` runner — no third-party
  framework and no dependency. `package.json` has no `test` script: run the
  whole suite with `node tests/fast-suite.js` from `backend/` (about 2.5
  minutes). It is part of the `verify_command` of `.aerie/config.json`, after
  `tsc --noEmit`, so `aerie verify` runs the whole suite.
- **How the suite runs:** `tests/fast-suite.js` compiles `src/app.ts` and every
  `tests/*.test.ts` to a temporary directory and runs them on throwaway
  databases, never on the development one. It uses `pg` and the server of
  `DATABASE_URL`, and refuses to run when the host `pg` connects to is not
  local. It builds a template database from `postgres/schema.sql`, the numbered
  migrations in order (the `_supabase` variant when there is one) and
  `tests/seed.sql` (fictitious data only; never `postgres/init.sql`), makes 4
  copies with `synchronous_commit=off` and spreads the files over them. The
  files that share `uploads/` run one after another on one copy, and
  `roster-import-size-limit.test.ts` runs alone at the end, because it asserts
  how long a refusal takes. It drops its databases when it ends, also when a
  file fails. A file that reports no test counts as failed.
- **New test files:** `tests/*.test.ts` is picked up without any list; files in
  `tests/fixtures/` are not part of the suite. A new test that writes to
  `uploads/` goes in `UPLOADS_SHARED` in `tests/fast-suite.js`.
- **Targeted runs:** `bash tests/run-files.sh <test file> [...]` compiles
  `src/app.ts` and the given files, and runs them against the database of
  `DATABASE_URL`, not a throwaway one.
- **Fixture/isolation convention:** shared helpers live in `tests/helpers/`
  (`test-app.ts`, `test-users.ts`, `test-templates.ts`,
  `test-template-actions.ts`). Tests are integration-style: they boot the
  **real** Express app and the **real** `AppDataSource` against the
  **real** Postgres (`DATABASE_URL`/`DB_SCHEMA` from `.env`);
  `AppDataSource` is never mocked and each test cleans up its own rows.

## Error Handling

- Services **throw**, they never call `res.*` themselves — a service
  function that needs to signal a client-facing failure does
  `throw Object.assign(new Error('<message>'), { status: <code> })`.
- `middleware/error.middleware.ts` is the only place that turns an error
  into an HTTP response. It already recognizes raw Postgres errors by
  message (`duplicate key`/`unique` → 409 "Registro duplicado",
  `violates foreign key` → 409 "Referencia inválida") — don't catch and
  re-wrap those in a service, let them propagate unchanged.
- An `Error` with no `status` becomes a 500 with the raw `err.message` — so
  don't put sensitive internals in a plain `throw new Error(...)` message
  destined for an unexpected-error path; give it a `status` if it's an
  expected, user-facing condition.

## Request Validation

Every new endpoint validates its request with zod before the handler runs.
`validate(schemas)` (`middleware/validate.middleware.ts`) parses the parts it is
given, in the fixed order `params`, `query`, `body`, and writes the parsed output back
onto the request; a part it is not given is left untouched.

- Declare it on the route, after the permission check:
  `router.post('/', requirePermission(R, 'create'), validate({ body: reasonCreate }), handler)`.
- The schemas live in `src/schemas/<resource>.schema.ts` and export the types inferred
  from them (`z.infer`); the service takes those types, and the handler casts
  `req.body` to them. The service keeps no copy of the rules.
- Every field sets its own Spanish message with `{ error: '...' }` — no zod default
  (English) message reaches a user. The root object of a body schema uses
  `BODY_NOT_OBJECT` (`'El cuerpo de la solicitud debe ser un objeto JSON'`).
  Shared builders live in `src/schemas/common.schema.ts`.
- Unknown keys are stripped; transforms (`.trim()`, `z.coerce`) are applied to
  what the handler reads.

A request that fails validation answers 400 with `{ error, issues }`, built by
`errorMiddleware` (the middleware itself never touches `res`):

```json
{
  "error": "El nombre del motivo no puede estar vacío",
  "issues": [
    { "location": "body", "path": "name", "message": "El nombre del motivo no puede estar vacío" },
    { "location": "body", "path": "severity", "message": "severity debe ser uno de: low, medium, high" }
  ]
}
```

- `error` is the first issue's message — the string every frontend screen shows
  (`err.error.error`).
- `issues` lists every failure: `location` is `params`, `query` or
  `body`, `path` is the zod path joined with `.` (`''` when the whole
  part is wrong).
- A 400 thrown by a service still answers `{ error }` only; it gains `issues` when
  its controller migrates.

## Transactions and Locking

- A mutation that reads a row before changing it locks that row inside the
  transaction (`em.findOne(..., { lock: { mode: 'pessimistic_write' } })`)
  and works on the locked copy, not on one read before the transaction.
- Every check that depends on state another request can change (the
  enrollment being withdrawn, the record's status, guardian conflicts,
  ownership) runs **inside the transaction, after the lock, through `em`**
  — e.g. `assertEnrollmentNotWithdrawn(id, em)`. A check run before the lock
  can pass and then be invalidated before the write lands.
- Don't keep checks outside the transaction "so a rejected operation leaves
  no trace": throwing inside the transaction rolls everything back,
  including the `domain_events` row. Only pure input validation (missing or
  malformed fields) belongs before the transaction.
- The withdrawal check serializes with a withdrawal **only through the
  `enrollments` row lock**. A withdrawal just inserts into
  `student_withdrawals`; its foreign key to `enrollments` takes `FOR KEY
  SHARE` on the enrollment row, which conflicts only with `FOR UPDATE` (not
  with `FOR SHARE` nor `FOR NO KEY UPDATE`). Locking the record being
  changed (the citation, the absence, the justification) is not enough: the
  withdrawal never touches it, so it can commit between the check and the
  write.
- `assertEnrollmentNotWithdrawn(enrollmentId, em)` takes that lock itself
  (`SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE`) before reading
  `student_withdrawals`, and `em` is required. Every mutation of an
  enrollment's data calls it inside the same transaction as its write —
  creations and attachment uploads included. A withdrawal started after the
  check waits until that transaction ends; one committed before it is seen.
- **Lock order: the enrollment first, then its records** (absences,
  citations, justifications, their links and attachments). A mutation of a
  record uses
  `lockRecordOfEnrollment(em, Entity, where, checkScope)`: it reads the record
  without a lock to learn its `enrollmentId` (it never changes), runs the
  caller's course-scope check on it (a 404 comes before the 409 of a
  withdrawn enrollment, and no lock is taken on an enrollment outside the
  caller's courses), runs the withdrawal
  check (which locks the enrollment), then locks the record and reads it
  again — `null` (a 404) when it is gone by then. Locking the record first
  and the enrollment second deadlocks against a concurrent enrollment
  delete. The absence edit (`absence.service` `update()`) keeps its
  optimistic conditioned write instead of the record lock, but reads the
  absence again after the withdrawal check, so it follows the same order.
- **Deleting an enrollment never deletes its records.** An enrollment is
  deleted only while it is empty: no absence or tardy, justification or
  citation not deleted, and no withdrawal (active or reverted); otherwise
  the delete answers 409 and the user withdraws the student instead. The
  check runs under the enrollment lock, and every record creation locks its
  enrollment first through `lockEnrollmentForNewRecord(id, em)`, which also
  rejects (404) an enrollment deleted meanwhile — so a record and the delete
  of its enrollment never both land. The student delete goes through
  `removeEmptyEnrollmentsOf(em, ...)`: it locks all its live enrollments with
  **one** `SELECT ... ORDER BY id FOR UPDATE` (several enrollments are always
  locked in id order, so two deletes sharing enrollments wait instead of
  deadlocking), rejects the whole delete when any has records, and records
  one `EnrollmentDeleted` per enrollment. The course and academic-year
  deletes never touch their enrollments: an enrollment is related data of
  them, so their delete is refused (409) and the enrollments stay live.
- **Full lock order: owner -> enrollment -> records.** The owners of an
  enrollment are its academic year, course and student. The student delete
  locks its own row `FOR UPDATE` first (inside `removeEmptyEnrollmentsOf`,
  which answers the owner's 404 when it is gone meanwhile) and only then its
  enrollments. The course and academic-year deletes lock their own row
  `FOR UPDATE` and refuse the delete (409) when a live enrollment, a
  course-year link, a course assignment or a touched quarter points at them;
  the academic year also locks its live quarters before that check. Every
  writer of those rows locks the owner (or the quarter) `FOR SHARE` first,
  so the answer cannot go stale between the check and the delete.
  `enrollment.service` `create()` locks the owners `FOR SHARE`
  inside its transaction, always in the order academic year, course,
  student, and answers the same 404 the owner check gives ('Año lectivo
  no encontrado', 'Curso no encontrado', 'Estudiante no encontrado') when
  one is deleted;
  a delete of the owner started after that waits for the new enrollment and
  then refuses the delete (the enrollment is related data). `FOR SHARE` keeps
  concurrent creations from waiting on each other while still blocking the
  delete.
  The roster import (`import.service` `importRoster()`, one transaction per
  sheet of the workbook) follows the same rule: it locks the active academic
  year `FOR SHARE` at the start of each sheet, each sheet's existing course
  `FOR SHARE` before that sheet's rows, and each matched student `FOR SHARE`
  before writing it or its enrollment; a deleted year or course fails the
  sheet that finds it gone, a deleted student fails only its row. A sheet
  that fails is rolled back with its events and reported in `errors`, and
  the sheets already committed stay; the report only counts the work that
  was committed. The rule every enrollment writer must keep: lock the
  enrollment's owners before writing any enrollment of that owner. An
  enrollment `INSERT` also takes `KEY SHARE` on its owners through the
  foreign keys, so a transaction that holds enrollment rows and then
  inserts another one without having locked that owner first can deadlock
  with the student delete (which holds the student and waits for its
  enrollments).
- A withdrawal (`student-withdrawal.service` `withdraw()`) locks its
  enrollment `FOR UPDATE` inside its transaction, answers 404 'Matrícula
  no encontrada' when it is deleted by then, and looks up the active
  withdrawal under that lock (409); the partial unique index on active withdrawals
  stays as the backstop. Without the lock its insert would wait for a
  concurrent enrollment delete through the foreign key and then land on the
  soft-deleted row.
- **The slot lock of the citations.** Two citations that compete for one
  slot can belong to different enrollments, users and guardians — and, through
  a third inspector assigned to both courses, to callers with no course in
  common — so no row lock covers them. `assertSlotFree`
  (`src/services/citation-slot.ts`) takes
  `pg_advisory_xact_lock(<institution>, <date> - DATE '2000-01-01')` **before**
  its lookups, inside the caller's transaction: in READ COMMITTED the request
  that waited sees the citation the winner committed. One lock per institution
  and date covers the guardian, the caller's agenda and the other inspectors',
  because every check compares citations of one institution and one date. It
  is taken after the enrollment and citation locks and nothing is locked after
  it, so it cannot deadlock with withdrawals or deletes; a move locks only the
  new date, and a transaction that ever needs two dates takes them in ascending
  order. It is transaction-scoped, so it is released on commit or rollback and
  works with a transaction pooler. No other code uses advisory locks: a future
  use must choose keys that do not collide.
- The domain event is written with `recordEvents(em, ...)` on the same
  transaction as the mutation. Reference implementations: `citation.service`
  `update()`/`close()`/`remove()`, `absence.service` `createRange()`/`remove()`
  and `enrollment.service` `update()`/`remove()`.

## Comments

By default, comments are **not** written. They are only allowed when they
explain a non-obvious *why* (a documented workaround, a subtle invariant).
Well-named identifiers should do the rest. This codebase already follows
that — see the `search_path` rationale in `data-source.ts` and the
institution/course-scoping rationale in `institution.middleware.ts` as the
bar for when a comment earns its place.
