# Tasks — domain_events_actor_snapshot

Test file for every task unless noted: `tests/domain-events-actor-snapshot.test.ts` (new). Run the
suite as `timeout 580 bash tests/run.sh` from `backend/`.

- [x] T1 (R2, R3) Write `../postgres/38_domain_events_actor_snapshot.sql` as in design.md "Migration 38",
  and apply it once to the test database with `psql` (needed before the whole suite runs).
- [x] T2 (R2) Create the new test file (express harness, `before()` applying migrations 28 and 38,
  `after()` purge) and add it to both lists of `tests/run.sh`. Add the table-driven test for the
  backfill: cases a–e, using raw INSERTs without the new columns to simulate pre-migration rows, then
  re-applying the migration; plus the column definitions from `information_schema.columns`.
- [x] T3 (R3) Add the table-driven test for idempotency and append-only state: cases a–e (second run
  identical, UPDATE/DELETE rejected, `tgenabled = 'O'` on both triggers, rename between runs keeps the
  old snapshot, gap row filled by the second run).
- [x] T4 (R1) Add the table-driven test for the snapshot on insert: cases a–f calling `recordEvents`
  directly, case g through `POST /api/absences` with an authenticated user. Then change the INSERT in
  `recordEvents` (`src/services/domain-event.service.ts`) to take the snapshot with scalar subqueries.
- [x] T5 (R4) Add the table-driven test for the audit listing: cases a–f (rename via `PUT /api/users/:id`,
  username changed directly in `users`, removal via `DELETE /api/users/:id`, null/unknown actor, exact
  key set). Then change `buildAuditEventSql`/`findAll`/`AuditEventItem` to read `actor_username` and
  `actor_name` from `domain_events` and drop the `users` join.
- [x] T6 (P1, P2) In `tests/domain-events.test.ts`, apply migration 38 in `before()` and add `actorName`
  to the key-set assertion; run the full suite and confirm every existing audit and event test passes
  with no other change.
- [x] T7 (R1–R4) `pnpm run build` and `timeout 580 bash tests/run.sh` green; record the traceability map
  in `progress/domain_events_actor_snapshot/impl.md`.
