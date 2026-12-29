# Design — Request validation with zod (reports and jobs)

Layers, error handling, `validate()` and the 400 format are defined by `docs/architecture.md` and
`docs/conventions.md` ("Request Validation", feature 77). This feature reuses the shared builders of
`src/schemas/common.schema.ts` (features 87/88), `requireFile` from `src/middleware/upload.middleware.ts`
(feature 88) and the test shape of `tests/academic-catalog-request-validation.test.ts`. No new dependency, no
migration, no frontend change. Estimated production diff: ~300 lines (schemas ~170, controllers ~60, services
net ~−30).

## Files

| File | Change |
|---|---|
| `src/schemas/common.schema.ts` | add `requiredQueryId(name, message?)`, `requiredQueryDate(name, missingMessage)`, `idListParam(message)`, `digitsId(message)` (below) |
| `src/schemas/export.schema.ts` | **new** — `exportQuery` (output = `ExportRequest`), `ExportRequest`, `ExportMode` |
| `src/schemas/reports.schema.ts` | **new** — `studentSummaryQuery` + type |
| `src/schemas/dashboard.schema.ts` | **new** — `dashboardSummaryQuery` + type |
| `src/schemas/audit-event.schema.ts` | **new** — `INVALID_QUERY`, `auditEventQuery`, `platformAuditEventQuery`, `AuditEventQuery` (output type) |
| `src/schemas/jobs.schema.ts` | **new** — `voiceLogsQuery`, `jobIdParams`, `jobConfirmParams`, `jobConfirmBody` + types |
| `src/schemas/ai.schema.ts` | **new** — `voiceAbsenceBody`, `photoAbsenceBody` + types |
| `src/controllers/export.controller.ts` | `validate({ query: exportQuery })` after `requirePermission`; the handler reads `req.query as unknown as ExportRequest` |
| `src/services/export.service.ts` | remove `parseExportQuery`, `sent`, `badRequest`, `MODES`, `POSITIVE_INTEGER`; import `ExportRequest`/`ExportMode` from the schema (re-export them) |
| `src/controllers/reports.controller.ts` | `validate({ query })`; remove the three inline checks |
| `src/controllers/dashboard.controller.ts` | `validate({ query })`; remove the `+req.query` parsing |
| `src/controllers/audit-event.controller.ts` | `platformScope` raises `RequestValidationError` (S6); `validate({ query: platformAuditEventQuery })` after `PLATFORM_ONLY`; `validate({ query: auditEventQuery })` after `requireInstitutionWide` |
| `src/services/domain-event.service.ts` | remove `parseLimit`/`parsePositiveInt`/`parseDate`/`parseText`/`parseSearch`/`single`/`DATE_RE`; `AuditEventQuery` becomes the schema's output type (re-exported); `buildAuditEventSql` reads the parsed fields, `limit = filters.limit ?? 50`; keep `invalidQuery` and the `institutionId === null && enrollment_id` guard (dead over HTTP, kept for direct callers) |
| `src/controllers/jobs.controller.ts` | `validate({ query })` on `/voice-logs`, `{ params }` on `/:id`, `{ params, body }` on `/:jobId/confirm` (after `requirePermission`); the handlers read the parsed values; the SQL stays where it is (S12) |
| `src/controllers/import.controller.ts` | `requireFile('file', 'Archivo requerido')` after `upload.single('file')`; drop the inline check |
| `src/controllers/ai.controller.ts` | per route: `upload.single(...)` → `requireFile(field, message)` → `validate({ body })` → handler; drop the inline checks |
| `tests/reports-jobs-request-validation.test.ts` | **new** — R3–R11, P3 rows except export (real app + DB) |
| `tests/export-modes.test.ts` | edit the invalid-row loop (S14) and add the R1/R2 rows |
| `tests/audit-events-text-filters.test.ts` | rewrite "a search term that is not a string is rejected" against the schemas (S14) |
| `tests/domain-events.test.ts` | `buildAuditEventSql(..., { enrollment_id: fx.enrollment.id })` (number) |
| `tests/run.sh` | register the new file in both lists |

## Shared builders (`common.schema.ts`)

```ts
// A required query id: missing/empty/repeated-first as optionalQueryId, but missing gives `missingMessage`.
export const requiredQueryId = (name: string, missingMessage?: string) =>
  z.preprocess(emptyAsMissing, idParam(`${name} debe ser un entero positivo`) /* missing → missingMessage */);

// A required YYYY-MM-DD query date; missing/empty gives `missingMessage`, malformed `${name} debe tener formato YYYY-MM-DD`.
export const requiredQueryDate = (name: string, missingMessage: string) => …;

// A comma-separated list of ids ≥ 1, items trimmed, duplicates kept, order kept. Output number[].
export const idListParam = (message: string) => …;   // '1,,2', '12abc', '0', '-1', '1.5' fail with `message`

// An id written as digits (/^[1-9]\d*$/) kept as a string: BullMQ ids and multipart fields.
export const digitsId = (message: string) => z.string({ error: message }).regex(/^[1-9]\d*$/, { error: message });
```

The missing-vs-invalid message split uses zod 4's `error: (iss) => iss.input === undefined ? missing : invalid`
(the pattern of `quarterDate` in feature 88's follow-up). Message texts per parameter are chosen at each call
site; where today's text is one message for "missing or malformed" (reports `course_ids`), both arguments
are the same string.

## Schemas

Field order in each `z.object` is the order of `issues` (S3). Unknown keys are stripped (S11).

`export.schema.ts` — `exportQuery`
- Fields, in order: `course_ids` (`emptyAsMissing` + `idListParam('course_ids debe ser una lista de enteros
  separados por coma')`, missing → `'course_ids y academic_year_id son requeridos'`), `academic_year_id`
  (`requiredQueryId('academic_year_id', 'course_ids y academic_year_id son requeridos')`), `mode` (**no**
  `firstValue`: anything but the single string `quarter`/`full_year`/`custom` → `'mode debe ser quarter,
  full_year o custom'`, which keeps the repeated-`mode` row), `quarter_id` (`optionalQueryId` with
  `'quarter_id debe ser un entero positivo'`), `date_from`/`date_to` (`optionalQueryDate`), `enrollment_ids`
  (only `firstValue`, **no** `emptyAsMissing`: `''` fails; `idListParam('enrollment_ids debe ser una lista
  de enteros positivos')`).
- Mode rules (R2) in a `superRefine` that runs only when every field parsed (zod 4 `when`, or a
  `.pipe()` into a second object schema): same checks and texts, same order as today's `parseExportQuery`;
  each issue's `path` is the offending parameter (`quarter_id` for R2a/c/e, `date_from` or `date_to` for
  R2b/d — the first one present / missing).
- `.transform()` to `ExportRequest`: `{ courseIds, academicYearId, mode, dateFrom, dateTo, quarterId,
  enrollmentIds }` with `null` for the parameters the mode does not use — the exact object the service
  receives today, so `exportExcel` does not change.

`reports.schema.ts` — `studentSummaryQuery`: `REQUIRED = 'Se requieren course_ids, academic_year_id, date_from
y date_to'`; `course_ids` (`emptyAsMissing`, missing → `REQUIRED`, else `idListParam('course_ids
inválidos')`), `academic_year_id` (`requiredQueryId` with `REQUIRED` / `'academic_year_id inválido'`; note this
text differs from the shared `'… debe ser un entero positivo'`, so the builder takes the invalid message too),
`date_from`, `date_to` (`requiredQueryDate(name, REQUIRED)`).

`dashboard.schema.ts` — `dashboardSummaryQuery`: `course_id`, `academic_year_id` (`optionalQueryId`),
`date_from`, `date_to` (`optionalQueryDate`).

`audit-event.schema.ts`
- `INVALID_QUERY = 'Parámetros de consulta inválidos'`; every field uses only this message and only
  `firstValue` (never `emptyAsMissing`, S5).
- `limit`: string `/^\d+$/`, number 1–200, optional (the default stays in the service). `entity_type`,
  `event_type`: string 1–64. `entity_id`, `actor_user_id`, `before_id`, `enrollment_id`:
  `idParam(INVALID_QUERY)`. `username`, `ip`: string, `.trim()`, 1–255 after trim. `date_from`, `date_to`:
  `calendarDate(INVALID_QUERY)`.
- `platformAuditEventQuery = auditEventQuery.extend({ enrollment_id: <any value present → INVALID_QUERY> })`.
- `AuditEventQuery = z.output<typeof auditEventQuery>`.

`jobs.schema.ts`
- `voiceLogsQuery`: `limit` (`emptyAsMissing`, `/^[1-9]\d*$/` → number, `.transform(v => Math.min(v, 100))`,
  default 20; `'limit debe ser un entero positivo'`), `offset` (`/^\d+$/`, default 0; `'offset debe ser un
  entero mayor o igual a 0'`), `course_id`, `academic_year_id` (`optionalQueryId`), `date_from`, `date_to`
  (`optionalQueryDate`). The cap is today's rule moved, not a new rewrite (S8).
- `JOB_ID_INVALID = 'El id del proceso debe ser un entero positivo'`; `jobIdParams = { id: digitsId(...) }`,
  `jobConfirmParams = { jobId: digitsId(...) }` (strings, S9).
- `jobConfirmBody` (root `BODY_NOT_OBJECT`): `confirmed: z.boolean({ error: 'El campo confirmed debe ser
  booleano' })`, `absenceId: positiveId('absenceId debe ser un entero positivo').nullable().optional()`.

`ai.schema.ts` — multipart text fields are strings (S10); the root keeps `BODY_NOT_OBJECT`.
- `VOICE_COURSE_REQUIRED = 'Debes seleccionar un curso antes de registrar una inasistencia por voz'`,
  `PHOTO_COURSE_REQUIRED = 'Debes seleccionar un curso antes de procesar una foto'`.
- `voiceAbsenceBody`: `course_id`, `academic_year_id`: `digitsId(VOICE_COURSE_REQUIRED).transform(Number)`.
- `photoAbsenceBody`: same with `PHOTO_COURSE_REQUIRED`, plus `date: z.preprocess(emptyAsMissing,
  calendarDate('date debe tener formato YYYY-MM-DD').optional())`.
- Multer's `req.body` is a null-prototype object; the valid R10f rows prove zod accepts it.

## Routes

| Route | Chain |
|---|---|
| `GET /export/excel` | `requireInstitution` → `requirePermission('export','read')` → `validate({ query: exportQuery })` → handler (keeps the scope 404 and `'Institución requerida'`) |
| `GET /reports/student-summary` | … → `requirePermission` → `validate({ query: studentSummaryQuery })` → handler |
| `POST /import/roster` | … → `requirePermission` → `upload.single('file')` → `requireFile('file', 'Archivo requerido')` → handler |
| `GET /dashboard/summary` | … → `requirePermission` → `validate({ query: dashboardSummaryQuery })` → handler |
| `GET /audit-events` (platform) | `platformScope` → `PLATFORM_ONLY` → `validate({ query: platformAuditEventQuery })` → handler |
| `GET /audit-events` (institution) | `requireInstitution` → `requirePermission` → `requireInstitutionWide` → `validate({ query: auditEventQuery })` → handler |
| `GET /jobs/voice-logs` | … → `requirePermission` → `validate({ query: voiceLogsQuery })` → handler |
| `GET /jobs/:id` | `requireInstitution` → `validate({ params: jobIdParams })` → handler (no permission today, S12) |
| `PATCH /jobs/:jobId/confirm` | … → `requirePermission` → `validate({ params: jobConfirmParams, body: jobConfirmBody })` → handler |
| `POST /ai/voice-absence` | … → `requirePermission` → `upload.single('audio')` → `requireFile('audio', 'Audio requerido')` → `validate({ body: voiceAbsenceBody })` → handler |
| `POST /ai/photo-absence` | same with `image` / `'Imagen requerida'` / `photoAbsenceBody` |

`platformScope` keeps `next('route')` when `scope` is absent; on a bad value it calls
`next(new RequestValidationError([{ location: 'query', path: 'scope', message: INVALID_QUERY }]))`.
`requireInstitutionWide` keeps reading the raw `req.query.enrollment_id !== undefined` (it runs before
`validate()`).

## Services

- `export.service.ts`: `exportExcel` unchanged; it imports `ExportRequest` from the schema. The service keeps
  no copy of the rules (conventions).
- `domain-event.service.ts`: `findAll`/`findPlatform`/`buildAuditEventSql` take `AuditEventQuery` (parsed);
  the SQL text and parameter order are unchanged, so the index-plan tests keep passing.
- `dashboard.service.ts`, `reports.service.ts`, `import.service.ts`: unchanged.

## Testing

`tests/reports-jobs-request-validation.test.ts` boots the reports, dashboard, audit-event, jobs, ai and import
routers behind `authMiddleware` + `institutionMiddleware` + `errorMiddleware` (shape of
`tests/academic-catalog-request-validation.test.ts`). Fixture: two temporary institutions, an active year, two
courses with enrollments, a superadmin (with `X-Institution-Id`), an admin, a course-scoped user, a role
without `absences:create`, seeded `voice_absence_logs` rows and domain events; cleanup in `after`.

The default suite has no Redis (`tests/login-rate-limit-redis.test.ts`): the test replaces `add` and `getJob`
on the exported `voiceAbsenceQueue`/`photoAbsenceQueue` instances with recorders (restored and the queues
closed in `after`, as `tests/upload-limit-errors.test.ts` closes them). R8c/d answer from the recorder; R10f
asserts the recorded job data; R10g asserts nothing was recorded.

One `test()` per rule, rows as `t.test`. Every invalid row asserts status 400, `error`, `issues[0].location`
and `path`, and the side effect that must not happen (no job recorded, no log row changed, no import event, no
excel-service request). R1/R2 rows live in `tests/export-modes.test.ts`, which already stubs excel-service and
counts its requests. P1 is `tests/upload-limit-errors.test.ts` unedited; P2 is both suites; P3 rows assert
status, today's `error`, `issues` absent.

The rewritten "not a string" test calls `auditEventQuery.safeParse` / `platformAuditEventQuery.safeParse`
with the same four objects and asserts failure with `INVALID_QUERY`: those values cannot arrive over HTTP
(Express 5's query parser builds no objects), so the schema is the only place to check them.

No test reads the text of `package.json`, the lockfile or any `src/` file.

## Discarded alternatives

- **Keep the audit parsing in the service and add a pass-through schema.** Rejected: two copies of the rules
  (conventions: the service keeps none), and the 400 would never gain `issues`.
- **Give each audit filter its own message.** Rejected: three suites assert the single text, and the frontend
  shows a fixed text by status; `issues[].path` already names the parameter.
- **Accept the repeated `mode` as its first value, like every other parameter.** Rejected: today's contract
  (export-modes row j) rejects it, and a repeated mode is ambiguous about which export the user meant.
- **Leave the export dates to excel-service.** Rejected: every other date parameter of the API is checked at
  the edge, and today a malformed date only fails after the request crosses services.
- **Move the voice-log SQL into a service while here.** Rejected: a refactor outside validation; the diff stays
  reviewable and the behavior provably unchanged (S12).
- **Convert job ids to numbers.** Rejected: BullMQ's `getJob` takes the string id; converting it to a number and
  back adds nothing.
- **Validate the AI text fields before multer.** Rejected: the multipart body only exists after multer; the
  file stays in memory (no disk write), so the order costs nothing, and it keeps today's message precedence.
