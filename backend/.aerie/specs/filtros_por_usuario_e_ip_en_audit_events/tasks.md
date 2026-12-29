# Tasks — filtros_por_usuario_e_ip_en_audit_events

Test file for all tasks: `tests/audit-events-text-filters.test.ts` (migrations 28, 38, 39, like
`tests/access-events.test.ts`). Use unique usernames/IPs per run (other suites share the database). Run with
`timeout 580 tests/run.sh` (or only the new file through the same compile flags).

- [x] T1 Create `tests/audit-events-text-filters.test.ts` (fixture: two institutions, a superadmin, an institution admin with `audit-events:read`, a course-scoped user with an enrollment in scope; events inserted with `recordEvents` with controlled `payload.username`, `payload.ip`, `actor_user_id`) and register it in `tests/run.sh`.
- [x] T2 (R4, P2) Table-driven test for R4 a–f on both views and the three P2 cases; then add `username`/`ip` to `AuditEventQuery` and `parseSearch` in `src/services/domain-event.service.ts`, called next to the other parsers in `buildAuditEventSql`.
- [x] T3 (R1) Table-driven test for R1 a–f (a–c on `scope=platform`, d on the institution list, e/f on both); then the `username` condition.
- [x] T4 (R2) Table-driven test for R2 a–d (a/c on platform, b/d on the institution list); then the `ip` condition.
- [x] T5 (R3) Table-driven test for R3 a–d; then `likeContains` (escape `\` first, `%`, `_`) with `ESCAPE '\'` in both conditions.
- [x] T6 (R5) Table-driven test for R5 a–f, including the `limit`/`before_id` page walks (c, d) and the tenant isolation (f); no production change expected beyond T2–T5.
- [x] T7 (R6) Plan test: seed 20k institution events in a rolled-back transaction, `ANALYZE`, `EXPLAIN` the statement from `buildAuditEventSql` for R6 a–b; assert `idx_domain_events_institution_time` and no `Sort` node. If it fails, stop and report (no index without approval).
- [x] T8 (P1) Run the full `timeout 580 tests/run.sh`: `domain-events.test.ts` and `access-events.test.ts` pass unmodified.
