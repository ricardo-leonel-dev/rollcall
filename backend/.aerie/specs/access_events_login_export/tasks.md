# Tasks — access_events_login_export

Test file for every task unless stated: `tests/access-events.test.ts`. Run the suite with
`timeout 580 bash tests/run.sh` from `backend/`.

- [x] T1 (R1–R8, P1–P4) Create `tests/access-events.test.ts` with fixtures (test institutions A and B, an
      admin of A with `export:read` and `import:create`, a plain user of A, a user of B, a superadmin, the
      excel-service stub, `accessEvents()` / `purge()` helpers and a `withClientIpHeader(value, fn)` env
      helper per design "Test approach"), running migrations
      28, 38 and 39 in `before`; add it to both lists in `tests/run.sh`.
- [x] T2 (R4) Add the R4 test (cases b–d: CHECK rejects `NULL` institution for a non-login type, rejects
      `NULL` entity outside tenantless `LoginFailed`, migration re-run is a no-op); then write
      `../postgres/39_domain_events_platform_access.sql` and widen `DomainEventType`, `entityType`,
      `institutionId` and `entityId` in `src/services/domain-event.service.ts`.
- [x] T3 (R8) Add a test for `clientInfo()` through a small route in the test app (cases b–h of R8: header
      case-insensitivity, missing header, env unset, invalid or list value, `X-Forwarded-For` ignored, user
      agent cut to 256, missing user agent); then write `src/middleware/client-info.ts` (`ClientInfo`,
      `NO_CLIENT`, `clientInfo`).
- [x] T4 (R1, R3, R8) Add the `LoginSucceeded` test (cases a–c, with the R3 checks incl. the exact key set of
      R3 c, and R8 a for the event's `ip`/`userAgent`); then the `client` parameter and the event in `login()`
      of `src/services/auth.service.ts` before `jwt.sign`, and pass `clientInfo(req)` from
      `src/controllers/auth.controller.ts`.
- [x] T5 (R2, R3, R8) Add the `LoginFailed` test (cases a–g, with the R3 checks incl. R3 c on each event, and
      R8 a); then the single unfiltered username lookup, the three `reason` branches, the 100-character cut
      and `ip`/`userAgent` in `login()`.
- [x] T6 (R5, R4, R8) Add the `ExcelExported` test (cases a–e, plus R4 a for a superadmin with
      `X-Institution-Id`, plus R8 a for `ip`/`userAgent`); then the `actorUserId` and `client` parameters and
      the event in `exportExcel()` (`src/services/export.service.ts`) and pass `req.user!.id` and
      `clientInfo(req)` from `src/controllers/export.controller.ts`.
- [x] T7 (R6, R4, R8, P4) Add the `RosterImported` test (cases a–e, plus R4 a for a superadmin, plus R8 a,
      plus the P4 check that the response body keys and per-row enrollment events are unchanged); then the
      `fileName` and `client` parameters and the summary event in `importRoster()`
      (`src/services/import.service.ts`) and pass `req.file.originalname` and `clientInfo(req)` from
      `src/controllers/import.controller.ts`.
- [x] T8 (R7) Add the platform-view test through `GET /api/audit-events?scope=platform` (cases a–j, per design
      "Test approach" for a shared database); then `institutionId: number | null` in `buildAuditEventSql`
      (tenant predicate, `before_id` anchor, `enrollment_id` 400), `findPlatform()` and
      `AuditEventItem.entityId: number | null` in `src/services/domain-event.service.ts`, and the
      `platformScope` + `requireSuperadmin` route split in `src/controllers/audit-event.controller.ts`
      (`requireInstitution` moves onto the institution route).
- [x] T9 (P1) Add a test that a successful login returns the same body keys as before and that unknown,
      wrong-password and inactive logins all return 401 `Credenciales inválidas`; missing field returns 400
      with the same message.
- [x] T10 (P2) Add a test through `GET /api/audit-events` (no `scope`): a superadmin with `X-Institution-Id: A`
      gets no `institution_id NULL` login event, the admin of A gets no login event of the user of B, and a
      superadmin without `X-Institution-Id` still gets 400 `Selecciona una institución`.
- [x] T11 (P3) Add a test that `GET /api/auth/me`, `POST /api/auth/logout` and `GET /api/audit-events`
      leave the `domain_events` row count unchanged.
- [x] T12 (P4) Update `tests/roster-import-transaction.test.ts`, `tests/drop-roster-number.test.ts`,
      `tests/drop-enrollment-is-enrolled.test.ts`, `tests/delete-only-empty-enrollments.test.ts`,
      `tests/user-domain-events.test.ts`, `tests/jwt-secret-required.test.ts` and `tests/domain-events.test.ts`
      only where needed: run migration 39 in `before`, exclude
      `RosterImported` / `access` events from full event-list comparisons, and purge the new rows in cleanup.
      No behavior assertion changes; run the full suite green.
- [x] T13 (R8) Document `CLIENT_IP_HEADER` in `../.env.example` (block in design), pass it to the backend in
      `../docker-compose.yml` and `../docker-compose.prod.yml`, add the one-sentence note to
      `docs/architecture.md`, and list the Cloudflare-only origin firewall (S14) as a manual deploy step in the
      `--closure` text. No test (configuration and docs).
