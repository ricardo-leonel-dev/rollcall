# Design — Drop `enrollments.is_enrolled`

Conventions: `docs/architecture.md`, `docs/conventions.md`. Withdrawal semantics ("current
withdrawal") come from `specs/student_withdrawal_records/` (#22) and
`specs/withdrawn_enrollment_hiding/` (#23); this design only removes a column and adds no new endpoint.

## Inventory (grep `is_enrolled|isEnrolled`, 2026-11-16)

| Where | Use | Action |
|---|---|---|
| `src/entities/Enrollment.ts:27` | `@Column({ name: 'is_enrolled' })` | remove the property (R2 d) |
| `src/services/enrollment.service.ts:69` | `is_enrolled AS "isEnrolled"` in `findAll` | remove the line (R2 a) |
| `src/services/enrollment.service.ts:96,114` | `isEnrolled` in `create`/`update` data types | remove; whitelist fields (R2 b, c) |
| `src/services/import.service.ts:66,171,181,190` | `MATRICULADO` column -> `isEnrolled` | remove all four (R3) |
| `../postgres/03_multi_tenant.sql:211` (and `02_auth_schema.sql`) | `m.is_enrolled` in `v_enrollments_detail` | recreated without it by migration 31 (R1 b) |
| `tests/justification-update.test.ts:80`, `tests/domain-events.test.ts:237`, `tests/student-withdrawals.test.ts:348`, `tests/withdrawn-enrollment-hiding.test.ts:338` | fixtures insert/pass `is_enrolled`/`isEnrolled` | drop the field from fixtures (otherwise they break once 31 runs on the test DB) |
| `../excel-service` (Go) | none | nothing (S5) |
| `../frontend/src/app/core/models/index.ts:87` | `isEnrolled: boolean` on the enrollment model | frontend feature #47, out of scope |
| `../postgres/init.sql`, `schema.sql`, `backups/` | DDL/seed data | untouched (S6) |

## Files to touch

- `../postgres/31_drop_enrollment_is_enrolled.sql` (new).
- `src/entities/Enrollment.ts`, `src/services/enrollment.service.ts`, `src/services/import.service.ts`.
- `tests/drop-enrollment-is-enrolled.test.ts` (new) + its entries in `tests/run.sh` (both the `tsc`
  list and the `node --test` list).
- The four test fixtures listed above.

**Surface gate:** `prepare-close --changes` cannot list `../postgres/...` (paths outside `backend/` are
refused). List only the `backend/` files in `--changes` and name
`../postgres/31_drop_enrollment_is_enrolled.sql` in `--closure`.

## Migration 31

```sql
-- Migración 31 — Eliminar enrollments.is_enrolled
SET search_path TO attendance, public;
BEGIN;
DROP VIEW IF EXISTS v_enrollments_detail;
CREATE VIEW v_enrollments_detail AS ...;   -- 03_multi_tenant.sql definition minus m.is_enrolled
ALTER TABLE enrollments DROP COLUMN IF EXISTS is_enrolled;
COMMIT;
```

Details:

- **No data changes (R1 c):** no `INSERT`/`UPDATE`/`DELETE`; the values of `is_enrolled` are discarded (S1).
- **Re-runnability (R1 d):** `DROP VIEW IF EXISTS`, `CREATE VIEW` right after it, and `DROP COLUMN IF EXISTS`
  are naturally re-runnable. No `DO` block or `EXECUTE` is needed since nothing references the column.
- **Atomicity (R1 e):** one `BEGIN`/`COMMIT` around everything, same as 29/30.
- **View (R1 b):** copy the `03_multi_tenant.sql` definition verbatim minus `m.is_enrolled`. Before writing it,
  check with `pg_get_viewdef('v_enrollments_detail')` on the dev DB that no later migration changed the view
  (grep shows only 02/03 define it). `DROP VIEW` without `CASCADE`: no other view depends on it today; if one
  ever does, the migration should fail loudly rather than silently drop it.

## Application code

- `Enrollment.ts`: delete the `isEnrolled` property and its decorator.
- `enrollment.service.ts`:
  - `findAll`: drop `is_enrolled AS "isEnrolled"`.
  - `create(...)`/`update(...)`: remove `isEnrolled` from the data types **and** copy only the known keys
    (`studentId, courseId, academicYearId, guardianId, rosterNumber, studentPhone, studentEmail` for create;
    `guardianId, rosterNumber, studentPhone, studentEmail, isActive` for update) instead of spreading the raw
    `req.body`. Today `Object.assign(e, data)` copies any body key onto the entity, and `repo().save(e)`
    returns that object, so an `isEnrolled: false` in the body would be echoed back in the response even
    without the column (R2 b, c). Signatures stay the same.
- `import.service.ts`: delete `colEnroll`, `enrolled`, `isEnrolled: enrolled` and the `existing.isEnrolled`
  comparison. Nothing else changes; `enrollmentChanged` keeps its other triggers (P1).

No new exceptions, routes, permissions or env vars.

Observed, out of scope: the import still updates roster/phone/guardian of an enrollment that has a current
withdrawal (it does not call `assertEnrollmentNotWithdrawn`). #23 S6 left the import untouched; this feature
keeps that, and only removes the flag. Worth a separate small feature if the user wants it.

## Deploy order (S7)

1. Deploy the backend build (entity without `isEnrolled`). It works on the old schema: no query names the
   column, and new inserts get the column's `DEFAULT TRUE`.
2. Apply `psql $DATABASE_URL -f postgres/31_drop_enrollment_is_enrolled.sql`.

The reverse order breaks the old build: its entity selects `is_enrolled` and every enrollment query would
fail until the new code ships. Put this order in `--closure`.

## Tests

`tests/drop-enrollment-is-enrolled.test.ts`, `node:test` against the test DB like `withdrawn-enrollment-hiding.test.ts`:

- Setup re-creates the legacy state the migration needs: `ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS
  is_enrolled BOOLEAN DEFAULT TRUE` and recreates `v_enrollments_detail` with the column (copy of 03's), then
  inserts fixtures (`is_enrolled` FALSE, TRUE and NULL), then runs migration 31 via
  `fs.readFileSync(migrationPath(...))` (a local `migrationPath` function, as each withdrawal test file
  defines its own; apply 26, 28, 29, 30 first, as those files do, so `student_withdrawals` exists for the
  "no withdrawal created" checks).
- R1 c: snapshot the four tables before and after (excluding the column) and compare. R1 d: run 31 twice.
  R1 e: run the file text with `SELECT 1/0` inserted before `COMMIT` (or an equivalent forced failure) and
  assert the column and view column are still there; it must exercise the real file text.
- R2/R3/P1 through the HTTP app (`tests/helpers/test-app.ts`); R3/P1 build a small workbook in memory
  with `xlsx` (header in row 6, as `importRoster` expects) and post it to `/api/import/roster`.
- If the HTTP calls emit domain events, teardown cleanup needs `SET LOCAL app.domain_events_purge = 'on'`
  (#24 trigger).
- The test DB keeps the column dropped after the run; the suite must pass in any order, so the setup step
  that re-adds the column is required, and the other four fixture files must not use the column at all.

## Cross-project

- **Frontend (`../frontend`)**: feature #47 `drop_enrollment_is_enrolled_model` (already created) removes
  `isEnrolled` from the enrollment model in `src/app/core/models/index.ts:87` and any template/form that
  sends or reads it. Not blocking in either order: the backend ignores the field in bodies (S3) and absent
  keys read as `undefined`.
- **excel-service (Go)**: no dependency (S5). Export not filtering withdrawn enrollments: out of scope,
  covered by another task (S5).

## Discarded alternatives

- **Convert `is_enrolled = FALSE` enrollments into withdrawals with reason "Otro"** (the original request,
  previously R1/R2). Rejected by the human's later decision: in production data the field is not relevant,
  and if it means anything it means "not yet enrolled", not "withdrawn". Converting would invent withdrawals
  (with a made-up date, reason and audit events) and hide those students from rosters.
- **Import auto-withdraws NO rows with reason "Otro".** Rejected for the same reason (NO is not withdrawn),
  and because the import is a bulk roster sync rerun every year: it would create withdrawals with no chosen
  date, reason or `stats_visibility`, and a repeated import after a manual revert would re-withdraw the
  student. Withdrawals stay a deliberate per-enrollment action (#22).
- **Keep the column but stop using it.** Rejected: the human asked to remove the field from every app; a dead
  column invites someone to read it again as a second source of truth next to `student_withdrawals`.
- **Return 400 when `isEnrolled` is sent.** Rejected: the current frontend still sends it until #47 ships (S3).
