# Architecture

Multi-tenant REST API for school attendance: Express 5, TypeORM 0.3 on Postgres, BullMQ on Redis, Node 22.

## Parts

- `src/app.ts`: entry point. Global middleware, static uploads, the queue dashboard, the `/api` router and
  `errorMiddleware`; then `bootstrap()` checks `JWT_SECRET`, connects the database, seeds the superadmin, starts
  the workers and listens.
- `src/routes/index.ts`: mounts every resource router under `/api/<resource>`. `authMiddleware`, then
  `institutionMiddleware`, run before every route except `/auth` and `/health`.
- The Bull Board dashboard (`GET /api/admin/queues`, `POST /api/admin/queues-session`) is mounted in `app.ts`, with
  its own cookie auth for superadmins (`bullBoardCookieAuth`).
- An `/auth` route that needs the caller adds `authMiddleware` itself, and `institutionMiddleware` when it needs the
  tenant.
- `src/controllers/`: one Express `Router` per resource. A route checks the permission and validates the request
  before its handler.
- A handler only reads the validated request, calls services, adds or reads a queue job, and sends the result; one line
  when it fits.
- `requirePermission(resource, action)` guards a resource; `requireAnyPermission(checks)` accepts any of several
  grants.
- `requireSuperadmin(message)` guards what no role may be granted through `role_permissions`: role and permission
  writes, deleting an academic year or a course, and the platform view of the audit trail
  (`GET /api/audit-events?scope=platform`, `GET /api/audit-events/summary?scope=platform`).
- `src/services/*.service.ts`: all business logic and queries, as modules of exported `async function`s over a lazy
  repository (`const repo = () => AppDataSource.getRepository(X)`), a `QueryBuilder` or `AppDataSource.query()`.
- `src/services/*.ts` without the `.service` suffix: rules and SQL fragments that several services share
  (`enrollment-withdrawal.ts`, `citation-slot.ts`, `roster-number.ts`).
- `src/entities/`: TypeORM entities.
- One entity per table, except `domain_events`, which is append-only: only `recordEvents()` writes it, with raw SQL.
- `src/schemas/`: zod schemas and the types inferred from them, used by controllers and services.
- `src/middleware/`: auth, institution scope, permissions, validation, uploads, request log, error mapping.
- `src/queues/` and `src/workers/`: BullMQ background jobs.
- `src/data-source.ts`: the single `AppDataSource`. Its `search_path` option is what makes raw queries reach
  `DB_SCHEMA`.
- `src/jwt-secret.ts` validates `JWT_SECRET` and is its only reader, apart from the startup check in `app.ts`.
- `src/middleware/client-info.ts`: the single reader of `CLIENT_IP_HEADER`; gives the client address and user agent
  that the audit trail stores.
- `src/services/login-rate-limit.service.ts`: the single reader of `LOGIN_RATE_LIMIT_*`; counts failed logins in
  Redis through its own client, not BullMQ's.
- `src/logger.ts`: the `pino` logger, JSON in production and `pino-pretty` outside it. `pino-http` writes one line
  per request with its id.

## Dependencies

- Controllers depend on services, schemas, middleware and queues; services on entities, schemas, `data-source` and
  other services. A service never imports a controller, a route or a queue, and from `middleware/` only
  `client-info`. Any layer may import `logger` and `jwt-secret`.
- `jsonwebtoken` and `bcrypt` do auth, `multer` uploads, `zod` request validation, `ioredis` and BullMQ background
  jobs.
- `exceljs` only reads uploaded rosters, in `import.service.ts`.
- Use what the project has first, then Node's standard library. A new package, dev dependencies included, needs the
  owner's yes before it is added.

## Data flow

- Request: `requestLogger` -> body parser -> `authMiddleware` (`req.user`) -> `institutionMiddleware`
  (`req.institutionId`, `req.courseIds`) -> controller -> service -> TypeORM or `AppDataSource.query()` -> Postgres;
  `errorMiddleware` answers whatever is thrown.
- Voice and photo absences: the controller enqueues a job (`queues/*.queue.ts`); a worker (`workers/*.worker.ts`),
  started once per process in `bootstrap()`, processes it and writes the result. Every cluster process runs its
  own workers.
- A job carries its `institutionId` and `courseId`, and reading it from outside that scope is a 404.
- Excel reports: `export.service.ts` calls `excel-service` over HTTP (`EXCEL_SERVICE_URL`, default
  `http://excel-service:8002`) and the answer goes back to the client.

## Errors

- Only `errorMiddleware`, the auth, permission and institution middleware, and the queue dashboard answer an error;
  everything else throws. A failed queue job is a result, not an error.
- Services throw an `Error` with a `status`; `errorMiddleware` turns it into the response.
- `errorMiddleware` maps raw Postgres errors by message: `duplicate key` or `unique` -> 409, `violates foreign key`
  -> 409. Let them propagate, except to give a known constraint its own message.
- `errorMiddleware` also answers the 400 of a failed validation, a malformed JSON body, an interrupted upload and
  every multer error.
- A thrown error may carry `conflict` (sent in the body) or `retryAfter` (sent as `Retry-After`).
- The login rate limiter fails open: when Redis is down the login goes on and a warning is logged.
- A refused write deletes the files its upload left on disk.

## Invariants

- Middleware sets the tenant context (`req.user`, `req.institutionId`, `req.courseIds`).
- Every service function that touches tenant data takes `institutionId`, and `courseIds` when the data belongs to a
  course, as explicit parameters and applies them; it never re-derives them nor trusts a value sent by the client.
- A superadmin chooses the institution with `X-Institution-Id`; every other user is pinned to their own.
- `courseIds === null` means every course of the institution; an array limits the caller to those courses.
- A row outside the caller's institution or courses is a 404, the same as a missing one.
- A deleted row has `deletedAt` and `isActive: false` set together.
- Never hard-delete a row, except link rows (user courses, user modules, justification absences, citation reasons)
  and custom message templates. A deleted attachment keeps its row and its file, with `deletedAt` and `isActive: false`.
- Every read filters `deletedAt IS NULL`, except a listing asked to include deleted rows, the login, the scope check of
  an enrollment, the name of a referenced row, and a check that a later read under a lock repeats.
- `/api/uploads` is public: only avatars and logos belong there.
- An institution has at most one active academic year: activating one deactivates the other in the same transaction.
- Database triggers keep `domain_events` append-only.
- A withdrawn enrollment leaves every listing, and its records show only inside the window of its withdrawal:
  listings filter with `notWithdrawnSql` and `visibleRecordSql`.
- The roster number is computed from the class list (`roster-number.ts`), never stored.
- A school day is a day in `America/Guayaquil`: use `localDay()` and `LOCAL_TIME_ZONE`, never the server's or the
  database's zone.

## Running

- Development: `docker compose up --build` from the repository root runs the whole stack. The override sets
  `NODE_ENV=development`, which logs the TypeORM queries, and mounts `src/` read-only.
- The backend container always runs the compiled `dist/app.js` under `pm2-runtime -i max`, one process per core; the `dev` script
  (`ts-node-dev`) is only for running outside Docker.
- Production runs on one VPS with `docker-compose.prod.yml` alone: the database is in Supabase, and the backend listens
  only on `127.0.0.1:3000`, behind Cloudflare and the host's nginx, which also serves the frontend as a static build.
- `GET /api/health` is the container's healthcheck.
- Containers reach each other by service name.

## Never

- Business logic or a query in a controller.
- A new top-level folder in `src/` that this document does not describe.
- A service that writes the HTTP response.
- A class-based service.
- Generating `.xlsx` files: that is `excel-service`'s job.
- State kept in process memory that must hold across requests: production runs several processes.
