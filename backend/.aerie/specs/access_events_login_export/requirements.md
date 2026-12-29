# Requirements — access_events_login_export

## Request (verbatim)
créalas como pendientes con spec y card (2026-12-04): registrar ingresos, intentos fallidos y exportaciones/importaciones

Description recorded with the feature (labelled as such, not the user's own words):
> Registrar en domain_events eventos de acceso que hoy no quedan: LoginSucceeded, LoginFailed, ExcelExported
> (con filtros usados) y RosterImported (resumen del reporte). La spec debe resolver: institution_id es NOT NULL
> y un superadmin no tiene institución, y un login fallido puede no corresponder a un usuario existente (actor
> nulo, username intentado en payload, nunca la contraseña). Sin registrar cada petición.

## Assumptions
- S1 (tenant of an access event): export and import already pass through `requireInstitution`, so a
  superadmin always has a selected institution there (`X-Institution-Id`) and their `ExcelExported` /
  `RosterImported` events are filed under it, like every other superadmin write today. Login is the only
  action without a tenant: a superadmin has no institution and an unknown username has no user. Those login
  events are stored with `institution_id NULL` (migration 39 drops the `NOT NULL`). A database CHECK allows
  `NULL` only for `LoginSucceeded` / `LoginFailed`, so every other event type keeps the old guarantee. The
  `X-Institution-Id` alternative does not work for login: the header is chosen after login, and the login
  route runs before `authMiddleware`/`institutionMiddleware`. (The description says "un superadmin no tiene
  institución".)
- S2 (who reads tenantless events): events with `institution_id NULL` (superadmin logins and attempts with
  an unknown username) are readable **only by a superadmin**, through `GET /api/audit-events?scope=platform`
  (R7). They never appear in the institution listing (P2), whatever `X-Institution-Id` says. A superadmin's
  exports and imports are filed under the selected institution (S1), so they show in that institution's
  listing, not in the platform view. The frontend screen for the platform view is a separate card and out of
  scope. (The owner asked for this view during spec review.)
- S3: login events use `entity_type 'access'` with `entity_id` = the user the attempt targeted, not
  `entity_type 'user'`. Otherwise every daily login would flood the per-user trail of feature 64
  (`entity_type=user&entity_id=<id>`), and the listing cannot exclude an event type. A user's logins are
  `entity_type=access&entity_id=<id>`. An unknown username has no user, so `entity_id` is `NULL` (migration
  39 drops that `NOT NULL` too; the CHECK allows it only for `LoginFailed` with `institution_id NULL`).
- S4: `ExcelExported` and `RosterImported` use `entity_type 'academic_year'`, `entity_id` = the export's
  `academic_year_id` / the import's active academic year. The actor is the caller (`actor_user_id`, with the
  existing `actor_username`/`actor_name` snapshot); the actor column already answers "who".
- S5: `LoginFailed` never has an actor (`actor_user_id NULL`): nobody authenticated. The targeted user, if
  any, is the entity. The payload carries `username` (the attempted text, cut to 100 characters, the size
  of `users.username`) and `reason`: `unknown_user`, `wrong_password` or `inactive_user` (inactive or
  soft-deleted account; login rejects those without checking the password today).
- S6 (accepted risk: a password in the username field): the attempted username is stored even when it
  matches no user, as the description asks. If a person types their password into the username field by
  mistake, it ends up in the trail. This is an **accepted risk**, not something the code can prevent: there
  is no way to tell a mistyped password from an unknown username, every authentication log has the same
  exposure, and the trail is readable only by roles with the `audit-events` read permission (and the
  platform view only by a superadmin, R7). The value is cut to 100 characters. The submitted `password`
  field itself is never stored (R3).
- S7: a login request missing `username` or `password` (400) is not a login attempt and records nothing.
- S8: only a **successful** export (excel-service answered OK) records `ExcelExported`, and only an import
  that got past the whole-file checks (file present, active academic year found) records `RosterImported`,
  also when every sheet failed (the summary then shows the errors). A rejected request (400/403/404, or an
  excel-service error) records nothing.
- S9: `ExcelExported` payload: `filters = { courseIds (sorted ascending, no duplicates), academicYearId,
  dateFrom, dateTo, quarterId (null when absent) }`. Signers are not a filter and are left out.
- S10: `RosterImported` payload: `fileName` (the uploaded file's original name, cut to 255 characters) and
  `summary = { coursesProcessed, studentsCreated, studentsUpdated, enrollmentsCreated, enrollmentsUpdated,
  guardiansUpdated, errorCount, errors }`, where `errors` holds at most the first 50 messages of the report
  (`errorCount` is the full count). This bounds the row size of a workbook with thousands of bad rows.
- S11 (flooding): the owner wants as much audit as possible, so **every** failed login is recorded, with no
  sampling or throttling of the events. The real control against brute force and against the table growing
  from a flood of attempts is rate limiting `POST /api/auth/login`; that is out of scope here and will be a
  separate feature (no rate limiter exists today). Old events are trimmed by `domain_events_retention`
  (feature 30). "Sin registrar cada petición" in the description means not recording every `GET` or other
  ordinary request (P3); it does not mean limiting which logins are recorded. A failed login writes one row
  whose client-controlled content is bounded: the username (100 characters), the client IP (R8, a validated
  address) and the user agent (R8, 256 characters).
- S12 (client IP and user agent, replaces the earlier "not recorded" decision): the four access events
  carry `ip` and `userAgent` (R8). Production runs Client -> Cloudflare -> nginx on the VPS host -> the
  frontend container's nginx (`frontend/nginx.conf`, sets `X-Real-IP` / `X-Forwarded-For` to the previous
  hop) -> backend, so `req.ip` and `X-Forwarded-For` hop counting cannot be trusted to name the client.
  Instead a new env var `CLIENT_IP_HEADER` names the one header that carries the client address (prod:
  `cf-connecting-ip`, set by Cloudflare). When it is set and the request carries that header with a valid IP
  address, that value is stored; otherwise `req.ip`. `trust proxy` stays unset. The user agent is cut to 256
  characters; a missing header stores `null`.
- S13: an access event is written before the response is sent. If that write fails, the request fails
  with 500 and, for a successful login, no token is issued. For an import, the sheets already committed stay
  committed (each sheet is its own transaction, feature 51); only the summary event is missing and the
  caller gets 500.
- S14 (deployment precondition, not verified by the code): the header named by `CLIENT_IP_HEADER` is only
  trustworthy if the VPS accepts HTTP/HTTPS **only from Cloudflare's IP ranges** (host firewall or nginx
  `allow`/`deny`). Otherwise anyone can reach the origin directly and send a forged `CF-Connecting-IP`. This
  is server configuration owned by whoever deploys; no requirement here checks it, and the code cannot tell a
  forged header from a real one. Until it is in place, `CLIENT_IP_HEADER` should stay unset (then `ip` is the
  proxy address, which is misleading but not forgeable).

## R1 — LoginSucceeded
WHEN `POST /api/auth/login` succeeds, the system SHALL record one `LoginSucceeded` event with
`entity_type 'access'`, `entity_id` = the user's id, `actor_user_id` = the user's id,
`institution_id` = the user's institution (`NULL` for a superadmin) and
`payload = { before: null, after: null, ip, userAgent }` (R8).

| Case | Input | Expected |
|---|---|---|
| a | user of institution A logs in | 200; one `LoginSucceeded`, `institution_id = A`, actor and entity = the user, `actor_username` = the username |
| b | superadmin logs in | 200; one `LoginSucceeded`, `institution_id NULL`, actor and entity = the superadmin |
| c | the event insert fails (failing trigger in the test) | 500, no token in the body |

## R2 — LoginFailed
WHEN `POST /api/auth/login` is rejected with 401, the system SHALL record one `LoginFailed` event with
`entity_type 'access'`, `actor_user_id NULL`, and `payload = { before: null, after: null, username, reason, ip, userAgent }` (R8).

| Case | Input | Expected |
|---|---|---|
| a | live active user of A, wrong password | `entity_id` = user, `institution_id = A`, `reason 'wrong_password'`, `username` = sent username |
| b | username matches no user | `entity_id NULL`, `institution_id NULL`, `reason 'unknown_user'`, `username` = sent username |
| c | user with `is_active = false`, any password | `entity_id` = user, `institution_id` = the user's, `reason 'inactive_user'` |
| d | soft-deleted user, correct password | `entity_id` = user, `institution_id` = the user's, `reason 'inactive_user'` |
| e | superadmin, wrong password | `entity_id` = superadmin, `institution_id NULL`, `reason 'wrong_password'` |
| f | unknown username of 500 characters | `payload.username` is its first 100 characters |
| g | body without `username` or without `password` | 400, no event (S7) |

## R3 — No password in access events
The system SHALL never include the submitted password, a password hash, or a key named `password`,
`passwordHash` or `password_hash` in the payload of a `LoginSucceeded` or `LoginFailed` event, including
the `ip` and `userAgent` fields added by R8.

| Case | Input | Expected |
|---|---|---|
| a | every login of R1 a–b and R2 a–f, each with a distinct random password and a `User-Agent` header | the serialized payload does not contain that password string |
| b | same events | no key `password`, `passwordHash` or `password_hash` at any depth; the serialized payload does not contain the user's stored hash |
| c | same events | the payload's top-level keys are exactly `before, after, ip, userAgent` (`LoginSucceeded`) or `before, after, username, reason, ip, userAgent` (`LoginFailed`) |

## R4 — Tenant of access events
The system SHALL store `institution_id NULL` only for login events without a tenant, and SHALL file every
other event under an institution.

| Case | Input | Expected |
|---|---|---|
| a | superadmin exports or imports with `X-Institution-Id: A` | the `ExcelExported` / `RosterImported` event has `institution_id = A` |
| b | `recordEvents` called with `institutionId: null` for any type other than `LoginSucceeded` / `LoginFailed` | the insert fails (CHECK violation); no row |
| c | `recordEvents` called with `entityId: null` for any event other than `LoginFailed` with `institutionId: null` | the insert fails (CHECK violation); no row |
| d | migration 39 applied twice | the second run succeeds and changes nothing |

## R5 — ExcelExported
WHEN `GET /api/export/excel` returns the file, the system SHALL record one `ExcelExported` event with
`entity_type 'academic_year'`, `entity_id` = `academic_year_id`, `actor_user_id` = the caller,
`institution_id` = `req.institutionId` and
`payload = { before: null, after: null, filters: { courseIds, academicYearId, dateFrom, dateTo, quarterId }, ip, userAgent }` (S9, R8).

| Case | Input | Expected |
|---|---|---|
| a | `course_ids=3,1,3`, year, date range, no quarter | 200 with the file; one event, `filters.courseIds = [1, 3]`, `quarterId: null`, dates as sent |
| b | same with `quarter_id` | `filters.quarterId` = that id |
| c | excel-service answers an error status | the error status, no event |
| d | 400 (missing filter, bad `course_ids`, bad `quarter_id`) or 404 (course out of scope, quarter of another year) | no event |
| e | `signers` are sent to excel-service | no `signers` key in the payload |

## R6 — RosterImported
WHEN `POST /api/import/roster` returns its report, the system SHALL record one `RosterImported` event with
`entity_type 'academic_year'`, `entity_id` = the institution's active academic year, `actor_user_id` = the
caller, `institution_id` = `req.institutionId` and
`payload = { before: null, after: null, fileName, summary, ip, userAgent }` (S10, R8).

| Case | Input | Expected |
|---|---|---|
| a | workbook with two valid sheets | 200; one event; `summary` counters equal the response's counters; `errorCount 0`, `errors []`; `fileName` = the upload's name |
| b | workbook with one failing sheet and one valid sheet | one event; `errorCount` and `errors` equal the response's |
| c | workbook producing 60 error messages | `errorCount 60`, `errors` = the first 50 response errors in order |
| d | no file (400) or no active academic year (400) | no `RosterImported` event |
| e | file name of 300 characters | `fileName` is its first 255 characters |

## R7 — Platform view of tenantless events
WHEN a request to `GET /api/audit-events` carries `scope=platform`, the system SHALL answer only to a
superadmin (403 for any other role, whatever its permissions) and SHALL return only events with
`institution_id NULL`, ignoring `X-Institution-Id`, with the same item shape, order (newest first) and
`nextBeforeId` paging as the institution listing; `entityId` may be `null`. The filters `limit`,
`entity_type`, `event_type`, `entity_id`, `actor_user_id`, `date_from`, `date_to` and `before_id` SHALL apply
with the same validation as today; `enrollment_id` SHALL be rejected with 400; any `scope` value other than
`platform` SHALL be rejected with 400.

| Case | Input | Expected |
|---|---|---|
| a | superadmin, no `X-Institution-Id`, after a superadmin login, an unknown-username attempt and a login of a user of A | 200; items include the superadmin's `LoginSucceeded` and the unknown-username `LoginFailed` (with `entityId: null`) in newest-first order; the user of A's `LoginSucceeded` is absent; every returned item has `institution_id NULL` |
| b | superadmin with `X-Institution-Id: A`, `scope=platform` | same items as a; no event of A |
| c | admin of A with `audit-events` read, `scope=platform` | 403, `Solo un superadmin puede ver los eventos de plataforma` |
| d | superadmin, `scope=platform&event_type=LoginFailed` | only tenantless `LoginFailed` events |
| e | superadmin, `scope=platform&entity_type=access&entity_id=<superadmin id>` | only the superadmin's tenantless events |
| f | superadmin, `scope=platform&limit=1`, then `before_id=<nextBeforeId>` | first page one item and `nextBeforeId` set; second page starts at the next older tenantless event, no overlap |
| g | superadmin, `scope=platform&before_id=<id of an event of A>` | 200, empty `items` (an institution event is never a paging anchor) |
| h | superadmin, `scope=platform&enrollment_id=1` | 400 |
| i | superadmin, `scope=all` | 400 |
| j | superadmin, `scope=platform&limit=0` | 400 (same validation as the institution listing) |

## R8 — Client IP and user agent
WHEN the system records a `LoginSucceeded`, `LoginFailed`, `ExcelExported` or `RosterImported` event, it
SHALL add `ip` and `userAgent` to the payload, where `ip` is the value of the request header named by
`CLIENT_IP_HEADER` (case-insensitive) when that variable is set and the header holds a single valid IPv4 or
IPv6 address, and `req.ip` otherwise; and `userAgent` is the `User-Agent` header cut to 256 characters, or
`null` when absent (S12).

| Case | Input | Expected |
|---|---|---|
| a | `CLIENT_IP_HEADER=cf-connecting-ip`, request with `CF-Connecting-IP: 203.0.113.7`, for each of a successful login, a failed login, an export and an import | each event's `payload.ip` is `203.0.113.7` |
| b | `CLIENT_IP_HEADER=CF-Connecting-IP` (upper case), same header | `payload.ip` is `203.0.113.7` |
| c | `CLIENT_IP_HEADER=cf-connecting-ip`, no such header | `payload.ip` equals the `req.ip` the server saw (the loopback address in tests) |
| d | `CLIENT_IP_HEADER` unset, request with `CF-Connecting-IP: 203.0.113.7` | `payload.ip` is `req.ip`, not `203.0.113.7` |
| e | `CLIENT_IP_HEADER=cf-connecting-ip`, header `not-an-ip` or `203.0.113.7, 198.51.100.1` | `payload.ip` is `req.ip` |
| f | `CLIENT_IP_HEADER` unset, `X-Forwarded-For: 198.51.100.9` | `payload.ip` is `req.ip`, not `198.51.100.9` (`trust proxy` unset) |
| g | `User-Agent` of 600 characters | `payload.userAgent` is its first 256 characters |
| h | no `User-Agent` header | `payload.userAgent` is `null` |

## P1 — Login responses unchanged
A successful login still returns the same body (`token`, `user` with the same fields); every rejected login
still returns 401 with `Credenciales inválidas`, the same for unknown, wrong-password and inactive users;
a missing field still returns 400 with the same message (test only).

## P2 — Institution audit listing unchanged
`GET /api/audit-events` for institution A still returns only events with `institution_id = A`: a superadmin
with `X-Institution-Id: A` does not see `institution_id NULL` login events, and a user of A does not see the
login events of institution B; without `scope`, a superadmin without `X-Institution-Id` still gets 400
`Selecciona una institución` (test only).

## P3 — No per-request recording
Authenticated requests other than login, export and import record no access event: `GET /api/auth/me`,
`POST /api/auth/logout` and `GET /api/audit-events` leave the `domain_events` count unchanged (test only).

## P4 — Import report and per-row events unchanged
The roster import still returns the same report body, and still records the same per-row enrollment events
inside each sheet's transaction (test only; covered by the existing `tests/roster-import-transaction.test.ts`
staying green plus one assertion in the new test).
