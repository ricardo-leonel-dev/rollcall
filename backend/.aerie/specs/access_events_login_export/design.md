# Design — access_events_login_export

Conventions: layers, error throwing and raw-query style follow `docs/architecture.md` and
`docs/conventions.md`. Events go through the existing `recordEvents` (`src/services/domain-event.service.ts`),
which already fills `actor_username`/`actor_name` (migration 38). Controllers stay thin: every event is
written in a service.

## Files to touch

| File | Change |
|---|---|
| `../postgres/39_domain_events_platform_access.sql` (new; outside `backend/`, so name it in the `--closure` text, not in `--changes`) | Drop `NOT NULL` on `institution_id` and `entity_id`; add two CHECK constraints (below). Idempotent. No Supabase variant needed (plain `ALTER TABLE`). |
| `src/services/domain-event.service.ts` | Widen `DomainEventType` (+4 types), `entityType` (+`'access'`, `'academic_year'`), `institutionId: number \| null`, `entityId: number \| null`. |
| `src/services/domain-event.service.ts` (listing) | `buildAuditEventSql`/`findAll` accept `institutionId: number \| null` (`null` = platform view, R7); new `findPlatform(query)`; `AuditEventItem.entityId: number \| null`. |
| `src/middleware/client-info.ts` (new) | `clientInfo(req)`: the single reader of `CLIENT_IP_HEADER` (R8). Cross-cutting request reader, same place as the other request helpers; not a middleware in the chain. |
| `src/services/auth.service.ts` | `login()` takes the `ClientInfo` and records `LoginSucceeded` / `LoginFailed`. |
| `src/controllers/auth.controller.ts` | Pass `clientInfo(req)` to `login()`. |
| `src/services/export.service.ts` | `exportExcel()` takes the actor and the `ClientInfo` and records `ExcelExported` after excel-service answers OK. |
| `src/controllers/export.controller.ts` | Pass `req.user!.id` and `clientInfo(req)` to `exportExcel()`. Arguments only, no logic. |
| `src/services/import.service.ts` | `importRoster()` takes the file name and the `ClientInfo` and records `RosterImported` after the sheet loop. |
| `src/controllers/import.controller.ts` | Pass `req.file.originalname` and `clientInfo(req)` to `importRoster()`. |
| `src/controllers/audit-event.controller.ts` | Split `GET /` into a platform route (`scope=platform`, `requireSuperadmin`) and the existing institution route; `requireInstitution` moves from `router.use` to the institution route (R7). |
| `docs/architecture.md` | One sentence: `requireSuperadmin` also guards the platform audit read; `middleware/client-info.ts` is the single reader of `CLIENT_IP_HEADER`. |
| `../.env.example`, `../docker-compose.yml`, `../docker-compose.prod.yml` (outside `backend/`; name them in the `--closure` text, not in `--changes`) | Document `CLIENT_IP_HEADER` (block below) and pass it to the backend container (`- CLIENT_IP_HEADER=${CLIENT_IP_HEADER:-}`); compose lists backend variables one by one, so an unlisted variable never reaches the process. |
| `tests/access-events.test.ts` (new) + `tests/run.sh` (both lists) | All R/P tests. |
| `tests/roster-import-transaction.test.ts`, `tests/drop-roster-number.test.ts`, `tests/drop-enrollment-is-enrolled.test.ts`, `tests/delete-only-empty-enrollments.test.ts`, `tests/user-domain-events.test.ts`, `tests/jwt-secret-required.test.ts`, `tests/domain-events.test.ts` | Only where needed: run migration 39 in `before`, exclude `RosterImported` / login events from assertions that compare a full event list, and purge the new rows in cleanup (`jwt-secret-required` calls `login()` directly, so it now writes `LoginSucceeded` rows, tenantless when the test user has no institution). No behavior assertion changes. |

## Migration 39

```sql
BEGIN;
ALTER TABLE domain_events ALTER COLUMN institution_id DROP NOT NULL;
ALTER TABLE domain_events ALTER COLUMN entity_id      DROP NOT NULL;

ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_institution;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_institution
  CHECK (institution_id IS NOT NULL OR event_type IN ('LoginSucceeded', 'LoginFailed'));

ALTER TABLE domain_events DROP CONSTRAINT IF EXISTS chk_domain_events_entity;
ALTER TABLE domain_events ADD  CONSTRAINT chk_domain_events_entity
  CHECK (entity_id IS NOT NULL OR (event_type = 'LoginFailed' AND institution_id IS NULL));
COMMIT;
```

`ALTER TABLE ... ADD CONSTRAINT` does not fire the append-only row trigger (it validates existing rows, it does
not update them), so the trigger stays enabled. Both existing indexes keep working: the
`(institution_id, occurred_at DESC, id DESC)` index stores `NULL`s and the listing always filters by one
institution. Comments in the file follow the Spanish style of migrations 28 and 38.

## New / changed signatures

```ts
// domain-event.service.ts
export type DomainEventType = ... | 'LoginSucceeded' | 'LoginFailed' | 'ExcelExported' | 'RosterImported';
export interface DomainEventInput {
  institutionId: number | null;          // NULL only for login events (CHECK)
  eventType: DomainEventType;
  entityType: ... | 'access' | 'academic_year';
  entityId: number | null;               // NULL only for LoginFailed without a tenant (CHECK)
  actorUserId: number | null;
  payload: ...;                          // unchanged
}

// middleware/client-info.ts
export interface ClientInfo { ip: string | null; userAgent: string | null }
export const NO_CLIENT: ClientInfo = { ip: null, userAgent: null };
export function clientInfo(req: Request): ClientInfo

// auth.service.ts
export async function login(username: string, password: string, client: ClientInfo = NO_CLIENT)

// export.service.ts
export async function exportExcel(institutionId, courseIds, academicYearId, dateFrom, dateTo,
  signers = [], quarterId?: number, actorUserId: number | null = null,
  client: ClientInfo = NO_CLIENT): Promise<Response>

// import.service.ts
export async function importRoster(institutionId: number, buffer: Buffer,
  createdByUserId: number | null = null, fileName: string | null = null, client: ClientInfo = NO_CLIENT)

// domain-event.service.ts (listing)
export async function buildAuditEventSql(institutionId: number | null, courseIds: number[] | null,
  query: AuditEventQuery)                       // null = tenantless rows only
export async function findPlatform(query: AuditEventQuery)   // = findAll(null, null, query) shape
export interface AuditEventItem { ...; entityId: number | null; ... }
```

New parameters are trailing and optional so the existing direct calls in
`tests/roster-import-transaction.test.ts` and `tests/jwt-secret-required.test.ts` compile unchanged (they
record events with `actor_user_id NULL` / `fileName: null` / `ip: null, userAgent: null`). The `ip` and
`userAgent` keys are always present in the four payloads, `null` when unknown, so R3 c can assert the exact
key set.

`AuditEventItem.entityId` becomes `number | null`: the institution listing still never returns `null` (the
CHECK guarantees `entity_id` is set whenever `institution_id` is), but the platform view returns the
unknown-username `LoginFailed` rows.

## Per-action flow

### Login (`auth.service.ts`)
1. Look up the user by `username` **without** the `isActive`/`deletedAt` filters (`username` is `UNIQUE`
   across all rows, migration 02), so one query decides the case.
2. No row → record `LoginFailed` (`institutionId null`, `entityId null`, `reason 'unknown_user'`), throw 401.
3. Row inactive (`isActive false`) or soft-deleted → record `LoginFailed` (`institutionId` = row's,
   `entityId` = row id, `reason 'inactive_user'`), throw 401. The password is not compared, as today.
4. `bcrypt.compare` false → `LoginFailed`, `reason 'wrong_password'`, throw 401.
5. Success → record `LoginSucceeded` (actor = entity = user, `institutionId` = user's, possibly null), then
   sign the token and build the response exactly as today.

Every login payload gets `ip: client.ip, userAgent: client.userAgent`; nothing else from the request.

Writes use `recordEvents(AppDataSource.manager, [...])`: login writes nothing else, so no transaction is
needed. The 401 thrown after a recorded `LoginFailed` keeps the same message for every case (P1). The
attempted username is `String(username).slice(0, 100)`. A helper `loginEvent(...)` builds the input so the
payload shape (`before: null, after: null, username, reason`) lives in one place; `LoginSucceeded` carries
only `before`/`after`.

### Export (`export.service.ts`)
After `resp.ok` is confirmed and before returning `resp`, record `ExcelExported` with
`filters = { courseIds: [...new Set(courseIds)].sort((a, b) => a - b), academicYearId, dateFrom, dateTo,
quarterId: quarterId ?? null }`, `ip` and `userAgent` from `client`. Every 400/404 is thrown earlier (controller or quarter lookup), and an
excel-service error throws before the event, so a rejected export never records one.

### Import (`import.service.ts`)
After the sheet loop, before `return stats`, record `RosterImported` with
`entityId = activeYear.id`, `fileName = fileName?.slice(0, 255) ?? null`, and
`summary = { ...counters, errorCount: stats.errors.length, errors: stats.errors.slice(0, 50) }`, `ip` and
`userAgent` from `client`. The
whole-file 400 (no active year) is thrown before the loop, and the missing-file 400 never reaches the service,
so neither records. The response body is the unchanged `stats` (P4).

### Client IP and user agent (`middleware/client-info.ts`, R8)

```ts
export function clientInfo(req: Request): ClientInfo {
  const headerName = process.env.CLIENT_IP_HEADER?.trim();      // read per call: tests flip it
  const fromHeader = headerName ? req.get(headerName)?.trim() : undefined;   // req.get is case-insensitive
  const ip = fromHeader && isIP(fromHeader) !== 0 ? fromHeader : (req.ip ?? null);   // isIP from 'node:net'
  const ua = req.get('user-agent');
  return { ip, userAgent: ua ? ua.slice(0, 256) : null };
}
```

- Only the one configured header is read; `X-Forwarded-For` and `X-Real-IP` are never parsed and
  `app.set('trust proxy', ...)` stays unset, so `req.ip` is the socket peer (in prod, the frontend container).
- A header value that is not a single valid address (a list, a name, garbage) falls back to `req.ip`; the
  stored `ip` is therefore always an address (at most 45 characters) or `null`.
- 256 characters for the user agent: real browser strings are 100–200 characters; 256 keeps them whole and
  bounds what a client can push into each row.
- Both nginx layers forward client request headers unchanged by default (`proxy_pass_request_headers on`),
  so `CF-Connecting-IP` set by Cloudflare reaches the backend without touching `frontend/nginx.conf`.

`.env.example` block (added under "Backend"):

```
# CLIENT_IP_HEADER: cabecera con la IP real del cliente para la auditoría de accesos.
# En producción detrás de Cloudflare: cf-connecting-ip. Vacía = se usa la IP del socket (el proxy).
# Solo es confiable si el VPS acepta HTTP/HTTPS únicamente desde los rangos de IP de Cloudflare;
# si no, cualquiera puede llamar al origen directo y falsificar la cabecera.
CLIENT_IP_HEADER=
```

### Deployment precondition (S14, not code)
Before setting `CLIENT_IP_HEADER=cf-connecting-ip` in production, the VPS must accept ports 80/443 only from
Cloudflare's published ranges (`https://www.cloudflare.com/ips/`), through the host firewall or `allow` /
`deny` in the host nginx. Without it a direct request to the origin can carry any `CF-Connecting-IP`. No test
or startup check verifies this; the deploy notes in the closure text must list it as a manual step.

### Platform view (`audit-event.controller.ts`, R7)

```ts
const PLATFORM_ONLY = requireSuperadmin('Solo un superadmin puede ver los eventos de plataforma');

// scope absent -> next('route') to the institution listing; 'platform' -> continue; anything else -> 400
function platformScope(req, _res, next) { ... }

router.get('/', platformScope, PLATFORM_ONLY, async (req, res) => {
  res.json(await svc.findPlatform(req.query));
});
router.get('/', requireInstitution, requirePermission(R,'read'), requireInstitutionWide, async (req, res) => {
  res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, req.query));
});
```

`requireInstitution` leaves `router.use` and moves onto the institution route, because a superadmin asking
for the platform view need not have chosen an institution. The institution route is otherwise unchanged
(P2). `platformScope` reads the query through the existing `single()` helper; a repeated or non-string
`scope` is 400 like any other bad query value.

In `buildAuditEventSql`, `institutionId === null` switches the tenant predicate: `e.institution_id IS NULL`
instead of `e.institution_id = $1` (no `$1` is pushed), the `before_id` anchor subquery uses
`institution_id IS NULL` too (so an anchor from an institution matches nothing and the page is empty, R7 g),
and `enrollment_id` throws `invalidQuery()` before `assertEnrollmentInScope` (an enrollment always belongs to
an institution). Every other filter is unchanged. The existing `(institution_id, occurred_at DESC, id DESC)`
index serves `institution_id IS NULL` the same way it serves equality.

## Error paths

| Situation | Result |
|---|---|
| Event insert fails on login | 500 through `errorMiddleware`; on success path no token is signed (event is written before `jwt.sign`) |
| Event insert fails on export | 500; the file is not sent |
| Event insert fails on import | 500; sheets already committed stay committed (S13); per-sheet events unaffected |
| A future caller passes `institutionId: null` for a non-login event | Postgres CHECK violation; the caller's transaction rolls back |
| Non-superadmin asks for `scope=platform` | 403 from `requireSuperadmin`, before any query |
| `scope` other than `platform`, or `enrollment_id` with `scope=platform` | 400 `Parámetros de consulta inválidos` |

## Flooding (S11)
Every login attempt writes one row, by the owner's choice: the goal is the fullest trail. Each row is
bounded (two short strings, a validated IP, a 256-character user agent, two nulls); no request echo, no
other headers, no body other than the username. No other route records anything (P3). The control against
brute force and against table growth from an attack is rate limiting `POST /api/auth/login`, planned as a
separate feature; retention (feature 30) trims old rows.

## Discarded alternatives

- **File superadmin login under the `X-Institution-Id` institution.** Rejected: login runs before
  `authMiddleware`/`institutionMiddleware`, and the header is chosen in the UI after login, so at login time
  there is no selected institution. It would also not solve the unknown-username case.
- **File tenantless login events under a sentinel institution (`institution_id = 0`) to keep `NOT NULL`.**
  Rejected: `0` is not a real institution, would need a fake row or break any future foreign key, and hides
  the "no tenant" fact behind a magic number. `NULL` plus a CHECK states the rule in the schema.
- **A separate `access_logs` table.** Rejected: features 24/62/64 established `domain_events` as the single
  trail (actor snapshot, append-only trigger, retention plan); a second table would duplicate all of it.
- **`entity_type 'user'` for login events.** Rejected (S3): it floods the per-user change trail of feature 64
  and the listing has no event-type exclusion.
- **Record the import summary inside the last sheet's transaction.** Rejected: the summary is only known after
  every sheet, and a failing last sheet would roll the summary back with it.
- **`app.set('trust proxy', <hops>)` and read `req.ip` / `X-Forwarded-For`.** Rejected: the chain has three
  proxies (Cloudflare, host nginx, container nginx), the hop count changes if any layer is added or removed,
  and a wrong count silently records a proxy or a client-forged `X-Forwarded-For` entry. One named header set
  by the edge (`CF-Connecting-IP`) plus an origin locked to Cloudflare is simpler and fails visibly (falls
  back to the socket address).
- **Validate the source of `CF-Connecting-IP` in code (check `req.ip` against Cloudflare ranges).**
  Rejected: behind two nginx layers `req.ip` is the container proxy, never a Cloudflare address, so the code
  cannot see who set the header. The check belongs to the host firewall (S14).
- **A separate path `GET /api/audit-events/platform` or `/api/platform/audit-events`.** Workable, but
  rejected in favor of `?scope=platform`: the owner proposed it, it keeps one listing contract (same filters,
  same item shape, same paging) that the frontend can reuse with one extra parameter, and the route split in
  the controller is the same size either way.
- **Superadmin without `X-Institution-Id` implicitly gets the platform view.** Rejected: a forgotten header
  would silently switch what the listing means; today it is a clear 400 `Selecciona una institución`.
- **Record every authenticated request in middleware.** Rejected by the request ("sin registrar cada
  petición") and by volume.

## Test approach

`tests/access-events.test.ts` mounts `auth.controller`, `export.controller`, `import.controller` and
`audit-event.controller` behind `authMiddleware` + `institutionMiddleware` + `errorMiddleware`, as
`tests/domain-events-actor-snapshot.test.ts` does, and runs migrations 28, 38 and 39 in `before`. Mount it
the same way the real router does: `authMiddleware` + `institutionMiddleware` before audit/export/import, none
before `/auth/login`.

- Excel-service: start a local `http` stub in `before` and set `process.env.EXCEL_SERVICE_URL` to it (the URL
  is read per call); the stub answers 200 with a few bytes, or 500 when a flag is set (R5 c).
- Workbooks: reuse the `buildWorkbook` shape from `tests/roster-import-transaction.test.ts` (copy the helper;
  do not import across test files).
- Event failure (R1 c): a test-only `BEFORE INSERT` trigger on `domain_events` that raises for
  `event_type = 'LoginSucceeded'` and `entity_id` = the test user, dropped in `finally`.
- Passwords (R3): set each test user's `password_hash` to the bcrypt of a per-case random string, and assert
  `JSON.stringify(payload)` contains neither that string nor the stored hash.
- Cleanup: tenantless rows cannot be purged by institution. Purge with `app.domain_events_purge = 'on'` by
  `entity_type = 'access' AND (entity_id = ANY(<test user ids>) OR payload->>'username' LIKE '<test prefix>%')`
  plus the test institutions' rows. Unknown usernames in tests always start with the test prefix.
- R8: set and restore `process.env.CLIENT_IP_HEADER` per case (`try`/`finally`), since `clientInfo` reads it
  per call. Requests go through a real HTTP listener on `127.0.0.1`, so the fallback `req.ip` is the loopback
  address; assert it with `/^(::ffff:)?127\.0\.0\.1$|^::1$/` rather than a literal.
- R7: tenantless rows from other test files or real logins may exist in the shared database. Assert on the
  ids this test created (membership and relative order), plus "no item has an institution" via a direct
  `SELECT institution_id FROM domain_events WHERE id = ANY(<returned ids>)`; for paging (R7 f) filter by
  `entity_type=access&entity_id=<test superadmin>` after two superadmin logins so the pages are deterministic.
- R4 d: run migration 39 a second time and assert it does not throw and both constraints exist once
  (`pg_constraint`).

Acceptance evidence may group R3 with R1/R2 in one table-driven test when that test asserts the R3 checks on
every login event it produces; the mapping in `impl.md` names R3 explicitly.
