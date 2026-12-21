# Verification — How to prove a feature works

> Golden rule: the agent doesn't say "it works," it proves it. Every feature
> ends with executable evidence, not just claims.

## Current state (read this first)

This project **has an automated test suite**: the `*.test.ts` files under
`tests/`, run by Node's built-in `node:test` runner. There is **no `test`
script in `package.json`** — the suite is run with `bash tests/run.sh` from
`backend/` (not from the `ai-personal/` repo root). One file,
`tests/institutions-stats.test.ts`, is not in `run.sh` and runs on its own
with `bash tests/run-institutions.sh` (see Level 2). `.harness.json`'s `verify_command` is deliberately left
**empty** (the suite needs a live Postgres): `init.sh` skips verification
with a `[WARN]`, not a failure. "Verified" means Level 1 (build) + Level 2
(automated suite) + Level 4 (manual smoke test) below.

## Verification Levels

### Level 1 — Build check (mandatory)

```bash
pnpm run build
```

This runs `tsc` with `strict: true` — it catches type errors across the
whole `src/` tree. It does **not** verify runtime behavior (no DB
connection, no route is actually invoked). Run it after every change before
calling a feature done. Level 2 below is the automated pass; the build
check stays required because it is much faster than the suite.

### Level 2 — Automated test suite (against the real DB)

```bash
cd backend
timeout 900 bash tests/run.sh
bash tests/run-institutions.sh   # institutions-stats.test.ts, not in run.sh
```

#### Before running the full suite

The full suite takes about 10 minutes and its log is large. Run it **once**, at the end, after these checks:

1. **Find the existing tests that pin what you are changing.** Before editing an entity, a response shape, a
   seeded catalog or a migration, search the tests for what asserts it, for example:
   ```bash
   /bin/grep -rln "Object.keys(res.body)\|deepEqual(Object.keys" tests/   # exact response key lists
   /bin/grep -rln "message_template_actions\|placeholders" tests/          # message template catalog
   /bin/grep -rln "<table_or_column_you_touch>" tests/
   ```
   Adapt those tests in the same change (stricter, never looser), then run them on their own first.
2. **Run the files you touched on their own** before the full suite (see the targeted command, when configured).
3. **Never print the suite's output into your context.** Send it to a file and read only the summary and
   the failing lines:
   ```bash
   timeout 900 bash tests/run.sh > progress/test_last.log 2>&1; echo "rc=$?"
   /bin/grep -E "^# (tests|pass|fail)" progress/test_last.log
   /bin/grep -n "not ok" progress/test_last.log | head -20
   ```
   Read a failure with `sed -n '<from>,<to>p'` around its line, not with wide `tail`/`-A` dumps.

Always wrap the suite in `timeout`: a failing `after` hook can leave
`node --test` hanging indefinitely instead of exiting red.

`tests/run.sh` compiles the tests to `/tmp/test-build` with `tsc`, then
runs the compiled `.js` with Node's built-in `node --test` runner
(`--test-concurrency=1`).

To run only some test files, use the targeted command instead of the full
suite — it compiles `src/app.ts` plus only those files with the same `tsc`
flags, to its own `/tmp/test-build-files`, so it never clobbers a full-suite
run:

```bash
bash tests/run-files.sh tests/absence-update.test.ts tests/user-preferences.test.ts
scripts/harness.sh test tests/absence-update.test.ts tests/user-preferences.test.ts  # same, output in progress/test_last.log
```

It exits with node's exit code (non-zero when a test fails) and prints usage
with exit code 2 when called with no arguments. A file still has to be listed
in `tests/run.sh` to be part of the full suite.

Unlike `tests/run.sh`, it sets `NODE_ENV=production` for the run, to silence
TypeORM's SQL log. Pass paths relative to `backend/`, not absolute ones.

The tests boot the **real** Express app (`tests/helpers/test-app.ts`) and
the **real** `AppDataSource` against the **real** Postgres — `DATABASE_URL`
and `DB_SCHEMA` come from `.env`; `AppDataSource` is never mocked. When
reporting a run, quote the pass/fail count you observed.

Both scripts write to a fixed path (`/tmp/test-build`,
`/tmp/test-build-inst`), so two worktrees must not run the suite at the
same time — they overwrite each other's build.

### Level 3 — Integration check (against the real API + DB)

From the repo root (`ai-personal/`), bring up the full stack:

```bash
docker compose up --build
```

This runs Postgres (schema loaded from `postgres/*.sql` via
`docker-entrypoint-initdb.d`), Redis, `excel-service`, `backend`, and
`frontend` together. Then exercise the changed endpoint for real, e.g.:

```bash
curl http://localhost:3000/api/health
# {"status":"ok"}

curl -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"<seeded-user>","password":"<seeded-password>"}'
```

`seedSuperAdmin()` runs automatically on boot (see `app.ts`) so a superadmin
account always exists after a fresh `docker compose up`. Use the returned
JWT (`Authorization: Bearer <token>`) to hit a protected route and confirm
the response shape matches the relevant `entities/`/service return type —
not a mock.

### Level 4 — Manual Smoke Test (recommended before closing a session)

1. `docker compose up --build`.
2. Log in via the API (above) or through the frontend at `http://localhost`.
3. Exercise the changed resource end-to-end: for a CRUD change, create →
   list (confirm it appears, correctly scoped by `institutionId`/
   `courseIds`) → update → soft-delete (confirm `deletedAt` is set and the
   row drops out of subsequent list calls, not that the row disappears from
   the table). For a background-job change (voice/photo absence), enqueue a
   job and confirm the corresponding row lands in its log table
   (`voice_absence_logs`/equivalent) with `status: 'completed'`.

### Level 5 — Collation check before applying the student roster ordering

The student roster is ordered with the `es-EC-x-icu` collation, so that
database has to provide it before the migration that assigns it is
applied. Check it first — the migration refuses to run when the collation
is missing:

```bash
psql "$DATABASE_URL" -c "SELECT collname FROM pg_collation WHERE collname = 'es-EC-x-icu';"
```

The query must return exactly one row (`es-EC-x-icu`). If it returns
nothing, the database has no ICU collation available and the migration
must not be applied.

To see which collation the column is using right now:

```bash
psql "$DATABASE_URL" -c "
SELECT a.attname, c.collname
  FROM pg_attribute a
  JOIN pg_class t ON t.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  LEFT JOIN pg_collation c ON c.oid = a.attcollation
 WHERE n.nspname = 'attendance'
   AND t.relname = 'students'
   AND a.attname = 'name';"
```

And to apply the migration:

```bash
psql "$DATABASE_URL" -f postgres/34_students_name_es_ec_collation.sql
```

These commands are documented here only. They are run by hand against
Supabase; no test, script or automated job applies them.

## Anti-patterns (do not do)

- "I added the feature, it should work." → missing executable proof (at
  minimum, a passing `pnpm run build` plus a described manual/API smoke
  test).
- Claiming "tests pass" without running `bash tests/run.sh` — the suite
  exists; run it and quote the count you observed.
- Testing a service function by calling it directly with a mocked
  `AppDataSource` instead of hitting the real endpoint against Postgres.
- Marking a feature `done` when `pnpm run build` fails, or when a soft
  delete leaves the row visible in `findAll`.

## Final Check Before Closing

```bash
./init.sh   # must end with [OK] Environment ready
```

`init.sh`'s verification step will `[WARN]` (not fail) because
`verify_command` is deliberately empty — that WARN is by design, not a
signal to skip the build check or the suite. Run `pnpm run build` and
`bash tests/run.sh` (plus `tests/run-institutions.sh`) manually and confirm they are clean before logging
out. If either is red, do not close the session as `done` — record the
blocker and set the feature's status to `blocked` instead.
