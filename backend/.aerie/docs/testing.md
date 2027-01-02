# Testing

## Discovery

- Tests run only through `tests/fast-suite.js`, never on the development database.
- `tests/fast-suite.js` runs every `tests/*.test.ts`: a new file there runs with no list to update. It does not look
  into subfolders, so `tests/fixtures/` stays out.
- It also accepts a list of test files and runs only those, on the same throwaway databases.
- While working, run only the test files the change touches; run the full suite once, at the end.
- A file that reports no test counts as failed.
- A test that writes, counts or deletes files in `uploads/` is added to `UPLOADS_SHARED` in `tests/fast-suite.js`: those
  files run one after another on one database.
- `roster-import-size-limit.test.ts` runs alone at the end.

## Writing a test

### Files

- `tests/<behavior>.test.ts`, one file per behavior and named after it; never `*.spec.ts`.
- Node's `node:test` with `node:assert/strict`; no test framework as a dependency.
- Shared helpers live in `tests/helpers/`.
- A test name is a sentence that says the behavior: `'a failing event insert rolls the edit back'`.
- Tests and their helpers are in git.
- Test files are long, some over 2,000 lines: search for the test you need and read only its lines, never the whole
  file.

### Environment

- Tests go through HTTP: they mount the real routers and middleware, in the order of `app.ts` and `routes/index.ts`, on
  an ephemeral port. Pure functions and migrations are tested directly.
- Each run builds a template database from `postgres/schema.sql`, the numbered migrations in order (the `_supabase`
  variant when there is one) and `tests/seed.sql`, makes 4 copies, spreads the files over them and drops them all when
  it ends, also after a failure.
- It uses the server of `DATABASE_URL`, and refuses to run when the host `pg` connects to is not local.
- `tests/seed.sql` has fictitious data only. Never use `postgres/init.sql`.
- The suite has no Redis. A test that imports a queue swallows its `error` event and closes the queue at the end.
- A case that needs Redis reads `TEST_REDIS_URL` and is skipped without it; the login limiter is tested with an
  in-memory store.
- A test never calls a real external service: `excel-service` and the LLM are replaced by a local HTTP server.

### Isolation

- `AppDataSource` and Postgres are real and never mocked.
- Each file deletes its own rows.
- The rows of a file carry a prefix of its own (`__test_<short>_inst_`, `testuser_<short>_`), and the cleanup deletes
  by that prefix.
- `domain_events` is append-only: its rows are deleted only in a transaction with
  `SET LOCAL app.domain_events_purge = 'on'`.
- A trigger a test creates to force a failure is dropped by the same test.
- A test that uploads removes the files it left in `uploads/`.

### What to assert

- Besides the answer, assert the stored rows and the domain event the mutation records, or that a rejected request
  leaves none.
- A change of locking or of a check under a lock has a test with two sessions: one holds the lock, the test waits
  until the other is blocked (`pg_stat_activity`), then releases it. Never a fixed wait.
- A tenant route is also tested from another institution and, when its data belongs to a course, from a user limited to
  other courses.
- A new validation rule is tested with its exact Spanish message and its `issues`.

### Never

- A mock of the code under test.
- A test that depends on the order of the files or on rows another file left.
- A test against production data or real credentials.

## Checks only a person runs

Run the ones of the part the change touches.

- Voice absence: record a command in the app; the preview shows the right student, date and type.
- Photo absence: upload a photo of a list; the preview shows the matched students and the ones not found.
- Excel export: download the report of one course; it opens and its totals match the screen.
- Login limit: with the whole stack running, fail the login 5 times with one user; the next attempt answers 429 with
  `Retry-After`, even with the right password.
- Client address: after a deploy, log in; the login event in the audit trail shows your public address, not the
  proxy's.
- Queue dashboard: open it from the app as a superadmin; the voice and photo queues show their jobs.
- Migration: apply it first on a copy of the production database, outside the project; after applying it in
  production, open the screens that use the changed tables.
