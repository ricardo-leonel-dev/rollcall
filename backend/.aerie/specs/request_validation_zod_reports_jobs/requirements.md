# Requirements — Request validation with zod (reports and jobs)

## Request (verbatim)
creo que ee una buena idea pasar todo a zod. Sí, crea las 5 con esa división, en este orden de números: Asistencia, Catálogo académico, Reportes y procesos, Usuarios y acceso, Estudiantes. Todas dependen de request_validation_zod_foundation. En cada spec, revisar qué mensajes de 400 lee el frontend.

Recorded description of the feature (verbatim, for context):

> Migrar la validación de params, query y body de estos controllers al middleware validate() con schemas
> zod en src/schemas/, siguiendo el patrón de request_validation_zod_foundation (feature 77). La spec debe
> revisar qué mensajes de 400 lee hoy el frontend en estos endpoints, porque el error pasa a ser
> { error, issues } con textos de zod, y preservar o coordinar los que se muestran al usuario.
> Controllers: export, reports, import, dashboard, audit-event, jobs, ai.

Out of scope (recorded): migrating controllers of the other groups of the zod migration; `bull-board.ts`
(the queue dashboard integration).

Decisions carried over from features 87 and 88 (`request_validation_zod_attendance`,
`request_validation_zod_academic_catalog`), applied here unless an assumption below says otherwise:
validation rejects and never rewrites; ids in JSON bodies are strict JSON integers ≥ 1 (no `z.coerce`); an
empty query parameter is "not sent" and a repeated one uses its first value; multer refusals keep
`{ error, detail? }`; database-dependent checks stay in the services and keep `{ error }` without `issues`;
Spanish messages are kept verbatim; validation runs after the permission check and before the service.

## Assumptions
- S1: Scope is every route of the seven controllers that reads params, query or body (11 routes):
  `GET /api/export/excel`; `GET /api/reports/student-summary`; `POST /api/import/roster`;
  `GET /api/dashboard/summary`; `GET /api/audit-events` (institution and platform listings);
  `GET /api/jobs/voice-logs`, `GET /api/jobs/:id`, `PATCH /api/jobs/:jobId/confirm`;
  `POST /api/ai/voice-absence`, `POST /api/ai/photo-absence`. `bull-board.ts` is not touched.
- S2: **Every Spanish 400 text of these controllers is kept verbatim** and only gains `issues`. New texts
  appear only where today there is no check (the value reaches Postgres or excel-service, or is silently
  ignored). No English validation text exists in these controllers.
- S3: **Precedence.** `error` is the first issue; issues follow the field order listed in design.md. Where a
  request fails a single check (every existing test row), the text is today's. Where it fails two different
  checks, the first may differ from today's (e.g. reports with `course_ids=abc` and no `date_to` now answers
  `'course_ids inválidos'` instead of the "Se requieren …" text). No frontend caller can send such a request.
- S4: **Export keeps its rules and texts** (R1, R2), including the empty `enrollment_ids` rejection and the
  repeated-`mode` rejection that `tests/export-modes.test.ts` asserts. The other export parameters follow the
  shared rule: empty = not sent, repeated = first value (today a repeated `course_ids` answers "son
  requeridos"). New checks: `academic_year_id` must be an integer ≥ 1 (today `abc` reaches excel-service as
  `NaN`), each `course_ids` item must be an integer ≥ 1 (today `12abc` is read as 12 and `0`/`-1` pass), and
  in `mode=custom` both dates must be real `YYYY-MM-DD` days (today excel-service answers them). Duplicate
  course ids stay accepted; spaces around list items stay accepted (today's `trim`).
- S5: **Audit listing keeps one message for every bad filter**, `'Parámetros de consulta inválidos'`
  (asserted by `domain-events`, `access-events`, `audit-events-text-filters`), now with `issues` naming the
  parameter. Its rules are unchanged: empty values are rejected (not "not sent"), a repeated one uses its
  first value, search terms are trimmed, the limit defaults to 50 and stays within 1–200. One tightening:
  ids with leading zeros (`entity_id=007`) are rejected, as every other id parameter of the API.
- S6: The audit `scope` dispatch (no `scope` → institution listing; `scope=platform` → platform listing;
  anything else → 400) stays a routing step before the permission checks, as today; only its 400 gains
  `issues` (`path` `'scope'`). The 403 of a course-scoped caller without `enrollment_id` is still answered
  before validation.
- S7: Dashboard, reports and voice-log filters that today reach Postgres and answer 500 (`date_from=abc`,
  `course_id=1.5` in reports, `limit=-5`) become 400. Dashboard `course_id=abc` / `academic_year_id=0`,
  silently ignored today, become 400.
- S8: Voice-log `limit`: an integer ≥ 1; above 100 it is still capped to 100 (today's rule, kept); missing
  or empty means 20. `offset`: an integer ≥ 0; missing or empty means 0. `limit=0` and `limit=abc`, read as
  20 today, become 400.
- S9: Job ids (`GET /api/jobs/:id`, `PATCH /api/jobs/:jobId/confirm`) must be integers ≥ 1 written as
  digits (BullMQ's generated ids; the queues set no custom id). The handler still receives the string. A
  well-formed id that does not exist keeps today's answer (404 `'Job no encontrado'` / 200 `{ ok: true }`).
- S10: Multipart text fields of `/api/ai/*` arrive as strings and are validated after multer and after the
  file check, so the file message keeps its precedence (today's order) and multer's size refusal comes first
  (P1). `course_id`/`academic_year_id` must be integers ≥ 1 written as digits; anything else (missing, empty,
  `abc`, `0`, `1.5`) answers today's "Debes seleccionar un curso …" text. The photo `date` is optional (empty
  = not sent, today) and, when sent, must be a real `YYYY-MM-DD` day (today any text reaches the worker).
- S11: Unknown query and body fields are stripped (conventions). No handler of this group reads an
  undeclared field, so this changes no answer.
- S12: **Not changed here (pre-existing, outside validation):** `GET /api/jobs/:id` has no permission or
  institution check; `/api/ai/*` does not check that `course_id` is inside the caller's course scope; the
  voice-log SQL lives in the controller; the excel export dialog of the frontend does not send `mode`
  (pending on the frontend side). Candidate follow-ups.
- S13: The import row rules (workbook content, per-row errors, savepoint counters) and the dashboard/report
  year-visibility filters (`visibleRecordSql`) are service logic and are not touched.
- S14: **Existing tests edited (only these, only their assertion shape or their call into the audit
  builder):** `tests/export-modes.test.ts` (the invalid-row loop asserts `error` and `issues` instead of a
  deep-equal to `{ error }`; new rows added), `tests/audit-events-text-filters.test.ts` (the "not a string"
  test, which hands objects straight to the SQL builder, now hands them to the audit query schema; the
  builder takes parsed filters), `tests/domain-events.test.ts` line ~1794 (`enrollment_id` passed as a
  number). Every other suite passes unedited (P2).

## Frontend 400 audit

Checked in `frontend/src/app` at the staging commit of this worktree (every caller of these endpoints). The
global `errorInterceptor` only reacts to 401.

| Endpoint | Frontend caller | What it shows on a 400 | 400 texts today → after | Reachable from UI | Frontend change |
|---|---|---|---|---|---|
| `GET /api/export/excel` | `excel-export-dialog` `downloadExcel` (`responseType: 'blob'`) | fixed `'Error al exportar'` (the blob body is not read) | all kept (R1/R2) + new id/date texts | yes today: the dialog sends no `mode` (S12), answered `'mode debe ser …'` before and after | none |
| `GET /api/reports/student-summary` | `export-config-dialog` `generatePdf` | `err.error.error ?? 'Error al generar el informe'` | all three kept + date text new | no: the dialog requires courses and dates and sends `dateToDateString` values | none |
| `POST /api/import/roster` | `admin.component` `onRosterFile` | `err.error.error ?? 'Error al importar'` | `'Archivo requerido'` kept | no: guarded by `files?.[0]` | none |
| `GET /api/dashboard/summary` | `dashboard.component` `loadSummary` (no `catch`) | nothing | none → R4 texts | no: numbers and `dateToDateString` values | none |
| `GET /api/audit-events` | `audit-events-list` via `student-history-dialog`, `user-audit-events-panel`, `platform-audit-events` | fixed texts chosen by status (`platformEventsErrorMessage`, `userEventsErrorMessage`, `'No se pudo cargar la auditoría …'`) | `'Parámetros de consulta inválidos'` kept | text filters are trimmed client-side; a 400 shows the fixed text before and after | none |
| `GET /api/jobs/voice-logs` | `absences.component` `loadVoiceLogs` (no params; error swallowed) | nothing | none → R7 texts | no | none |
| `GET /api/jobs/:id` | `absences.component` `pollJob` (id from the POST answer) | rejects into the voice/photo toast | none → R8 text | no | none |
| `PATCH /api/jobs/:jobId/confirm` | `absences.component` `confirmVoiceAbsence`/`cancelVoice` (`{ confirmed: true/false }`, no handler) | nothing | `'El campo confirmed debe ser booleano'` kept | no | none |
| `POST /api/ai/voice-absence` | `absences.component` `sendVoice` | `err.error.error ?? err.message ?? 'No se pudo interpretar el audio'` | `'Audio requerido'`, `'Debes seleccionar un curso antes de registrar una inasistencia por voz'` kept | **yes**: with no course or year selected the fields are not appended → same text after | none |
| `POST /api/ai/photo-absence` | `absences.component` `processPhoto` | `err.error.error ?? … 'No se pudo procesar la foto'` | `'Imagen requerida'`, `'Debes seleccionar un curso antes de procesar una foto'` kept; date text new | no: guarded client-side; `date` from a date picker | none |

Result: **no frontend change is required**; the only user-reachable 400 (voice without course) keeps its text.

## R1 — Export query fields
WHEN `GET /api/export/excel` receives its query, the system SHALL validate each parameter with
`validate({ query })` and IF one is invalid THEN SHALL answer 400 in the validation format
(`location: 'query'`) without calling excel-service or recording an event.

| Case | Query (otherwise valid) | Expected `error` / `path` |
|---|---|---|
| a | no `course_ids`; no `academic_year_id`; `course_ids=` | `'course_ids y academic_year_id son requeridos'` (today) / the missing parameter |
| b | `course_ids` = `abc`, `1,x`, `1,,2`, `12abc`, `0`, `-1`, `1.5` | `'course_ids debe ser una lista de enteros separados por coma'` (today's text) / `course_ids` |
| c | `academic_year_id` = `abc`, `0`, `1.5` | `'academic_year_id debe ser un entero positivo'` / `academic_year_id` |
| d | `mode` missing, empty, `bogus`, repeated | `'mode debe ser quarter, full_year o custom'` (today) / `mode` |
| e | `mode=quarter&quarter_id=` `0`, `abc`, `12abc` | `'quarter_id debe ser un entero positivo'` (today's text) / `quarter_id` |
| f | `mode=custom` with `date_from` or `date_to` = `2026/10/15`, `2026-02-30`, `abc` | `'<param> debe tener formato YYYY-MM-DD'` / the parameter |
| g | `enrollment_ids` = `abc`, `1,x`, `0`, `-3`, `1.5`, `1,,2`, empty | `'enrollment_ids debe ser una lista de enteros positivos'` (today) / `enrollment_ids` |
| h | `course_ids=<A>&course_ids=abc` (repeated) with a valid rest | 200, the export of course A only (first value) |
| i | `course_ids=<B>,<A>,<B>`; `enrollment_ids= 42 , 7` | 200, forwarded as today (`B,A,B`; `42,7`) |
| j | any of a–g | excel-service received no request; no `ExcelExported` event |

## R2 — Export mode combinations
WHEN the export query fields are valid, the system SHALL apply today's mode rules and IF a combination is
not allowed THEN SHALL answer 400 in the validation format with today's text.

| Case | Query | Expected `error` |
|---|---|---|
| a | `mode=quarter` without `quarter_id` | `'quarter_id es requerido con mode=quarter'` |
| b | `mode=quarter` with `date_from` or `date_to` | `'date_from y date_to no se pueden usar con mode=quarter'` |
| c | `mode=full_year` with `quarter_id`, `date_from` or `date_to` | `'quarter_id, date_from y date_to no se pueden usar con mode=full_year'` |
| d | `mode=custom` without one or both dates | `'date_from y date_to son requeridos con mode=custom'` |
| e | `mode=custom` with `quarter_id` | `'quarter_id no se puede usar con mode=custom'` |
| f | every case above | `issues[0].location` `'query'`; nothing sent to excel-service; no event |
| g | each mode with its valid params | 200, the same parameters forwarded to excel-service as today |

## R3 — Student summary report query
WHEN `GET /api/reports/student-summary` receives its query, the system SHALL validate it with
`validate({ query })` and IF it is invalid THEN SHALL answer 400 in the validation format.

| Case | Query (otherwise valid) | Expected `error` / `path` |
|---|---|---|
| a | any of `course_ids`, `academic_year_id`, `date_from`, `date_to` missing or empty | `'Se requieren course_ids, academic_year_id, date_from y date_to'` (today) / the parameter |
| b | `course_ids` = `abc`, `1,x`, `1,,2`, `0`, `1.5` | `'course_ids inválidos'` (today's text) / `course_ids` |
| c | `academic_year_id` = `abc`, `0`, `1.5` | `'academic_year_id inválido'` (today's text) / `academic_year_id` |
| d | `date_from` or `date_to` = `2026/03/01`, `2026-02-30`, `abc` | `'<param> debe tener formato YYYY-MM-DD'` / the parameter |
| e | valid query, repeated `course_ids=<A>&course_ids=<B>` | 200, the report of course A only |
| f | valid query by a course-scoped user asking for a course outside its scope | 200 `[]` (today) |

## R4 — Dashboard summary filters
WHEN `GET /api/dashboard/summary` receives query parameters, the system SHALL validate them with
`validate({ query })` and IF one is invalid THEN SHALL answer 400 in the validation format.

| Case | Query | Expected |
|---|---|---|
| a | `course_id` or `academic_year_id` = `abc`, `0`, `-1`, `1.5` | 400, `'<param> debe ser un entero positivo'`, `path` the parameter |
| b | `date_from` or `date_to` = `2026/03/01`, `2026-02-30`, `abc` | 400, `'<param> debe tener formato YYYY-MM-DD'` |
| c | `course_id=&academic_year_id=&date_from=&date_to=` | 200, same body as with no query (today) |
| d | `course_id=<A>&course_id=<B>` | 200, same body as `course_id=<A>` |

## R5 — Audit listing filters
WHEN `GET /api/audit-events` (institution or platform listing) receives filters, the system SHALL validate
them with `validate({ query })` after the permission checks and IF one is invalid THEN SHALL answer 400 with
`error` `'Parámetros de consulta inválidos'` and `issues[0]` `{ location: 'query', path: <param> }`.

| Case | Query | Expected |
|---|---|---|
| a | `limit` = `0`, `201`, `abc`, `-1`, `1.5`, empty | 400, `path` `limit` |
| b | `entity_id`, `actor_user_id`, `before_id`, `enrollment_id` = `0`, `-1`, `abc`, `1.5`, empty, `007` | 400, `path` the parameter |
| c | `date_from`/`date_to` = `not-a-date`, `2026-13-01`, `2026-02-30`, empty | 400 |
| d | `entity_type`/`event_type` empty or 65 characters | 400 |
| e | `username`/`ip` empty, `'   '`, 256 characters | 400 |
| f | `ip` of 255 characters; `username` of 255 characters padded with spaces | 200 (today) |
| g | `username=<a>&username=<b>` | 200, only the events matching `<a>` (today) |
| h | no `limit` and more than 50 events | 200, 50 items and a `nextBeforeId` (today's default) |
| i | `scope=platform&enrollment_id=1` (superadmin) | 400, `path` `enrollment_id` |
| j | a course-scoped caller with an invalid filter and no `enrollment_id` | 403 `'El historial de auditoría requiere acceso a toda la institución'` (permission first, S6) |
| k | `scope=platform&limit=0` by a non-superadmin | 403 `'Solo un superadmin puede ver los eventos de plataforma'` |

## R6 — Audit listing scope
WHEN `GET /api/audit-events` carries `scope`, the system SHALL route `scope=platform` to the platform listing
and IF `scope` is any other value or repeated THEN SHALL answer 400 `'Parámetros de consulta inválidos'` with
`issues[0]` `{ location: 'query', path: 'scope' }`, before any permission check (S6).

| Case | Query | Expected |
|---|---|---|
| a | `scope=all`, `scope=`, `scope=platform&scope=platform` by any role | 400 as above |
| b | `scope=platform` by a superadmin | 200, the platform listing (today) |
| c | no `scope`, superadmin without `X-Institution-Id` | 400 `'Selecciona una institución'` (today, no `issues`) |

## R7 — Voice-log listing filters
WHEN `GET /api/jobs/voice-logs` receives query parameters, the system SHALL validate them with
`validate({ query })` and IF one is invalid THEN SHALL answer 400 in the validation format.

| Case | Query | Expected |
|---|---|---|
| a | `limit` = `0`, `-5`, `abc`, `1.5` | 400, `'limit debe ser un entero positivo'`, `path` `limit` |
| b | `offset` = `-1`, `abc`, `1.5` | 400, `'offset debe ser un entero mayor o igual a 0'` |
| c | `course_id`/`academic_year_id` = `abc`, `0`, `1.5` | 400, `'<param> debe ser un entero positivo'` |
| d | `date_from`/`date_to` = `2026/03/01`, `abc` | 400, `'<param> debe tener formato YYYY-MM-DD'` |
| e | `limit=500` with 101 seeded logs | 200, 100 rows (cap kept) |
| f | no query, or every parameter empty, with 25 seeded logs | 200, 20 rows, `total` 25 (today's defaults) |
| g | `course_id=<A>&limit=2&offset=1` | 200, rows of course A only, the 2nd and 3rd newest |

## R8 — Job ids in the path
WHEN `GET /api/jobs/:id` or `PATCH /api/jobs/:jobId/confirm` arrives, the system SHALL validate the id with
`validate({ params })` and IF it is not an integer ≥ 1 written as digits THEN SHALL answer 400
`'El id del proceso debe ser un entero positivo'` (`location: 'params'`, `path` `id` / `jobId`) without
reading any queue.

| Case | Request | Expected |
|---|---|---|
| a | `GET /api/jobs/abc`, `/0`, `/-1`, `/1.5` | 400 as above; no queue lookup |
| b | `PATCH /api/jobs/abc/confirm` `{ confirmed: true }` | 400 as above; no log row changed |
| c | `GET /api/jobs/<id>` of an existing job | today's answer (`completed` / `failed` 422 / state) |
| d | `GET /api/jobs/999999` not in either queue | 404 `'Job no encontrado'` (today) |
| e | `PATCH` without `absences:create` with a bad id | 403 (permission first) |

## R9 — Job confirmation body
WHEN `PATCH /api/jobs/:jobId/confirm` receives a body, the system SHALL validate it with `validate({ body })`
and IF it is invalid THEN SHALL answer 400 in the validation format and update no log row.

| Case | Body | Expected |
|---|---|---|
| a | no body | 400, `'El cuerpo de la solicitud debe ser un objeto JSON'` (today a 500) |
| b | `confirmed` missing, `'true'`, `1`, `null` | 400, `'El campo confirmed debe ser booleano'` (today), `path` `confirmed` |
| c | `absenceId` = `'5'`, `0`, `1.5` | 400, `'absenceId debe ser un entero positivo'`, `path` `absenceId` |
| d | `{ confirmed: true, absenceId: <id> }`, `{ confirmed: false }`, `{ confirmed: true, absenceId: null }` | 200 `{ ok: true }`; the log row of that job in the caller's institution stores them (today) |
| e | a valid body for a job of another institution | 200 `{ ok: true }`, that row unchanged (today) |

## R10 — Voice and photo absence uploads
WHEN `POST /api/ai/voice-absence` or `POST /api/ai/photo-absence` arrives, the system SHALL require the file,
then validate the text fields with `validate({ body })`, and IF either is invalid THEN SHALL answer 400 in the
validation format and enqueue no job.

| Case | Request | Expected |
|---|---|---|
| a | voice with no `audio` part; photo with no `image` part | 400, `'Audio requerido'` / `'Imagen requerida'` (today), `issues[0]` `{ location: 'body', path: 'audio' / 'image' }` |
| b | voice with `course_id` or `academic_year_id` missing, empty, `abc`, `0`, `1.5` | 400, `'Debes seleccionar un curso antes de registrar una inasistencia por voz'` (today), `path` the field |
| c | photo with the same values | 400, `'Debes seleccionar un curso antes de procesar una foto'` (today) |
| d | photo with `date` = `2026/03/01`, `2026-02-30`, `abc` | 400, `'date debe tener formato YYYY-MM-DD'`, `path` `date` |
| e | no file and no course | the file message (today's order) |
| f | valid voice; valid photo with `date=2026-03-02`; valid photo with `date=` | 202 `{ jobId }`; the job data has numeric `courseId`/`academicYearId`, the caller's `institutionId`, and `date` `'2026-03-02'` / `undefined` |
| g | any of a–e | no job added to either queue |

## R11 — Roster import file
WHEN `POST /api/import/roster` arrives without a `file` part, the system SHALL answer 400
`'Archivo requerido'` (today's text) with `issues[0]` `{ location: 'body', path: 'file' }` and import nothing.

| Case | Request | Expected |
|---|---|---|
| a | multipart without `file`; a JSON request | 400 as above; no `RosterImported` event, no student created |
| b | a valid workbook | 200, today's result |

## P1 — Upload refusals keep their answers
The size refusals of the roster workbook and the voice audio, and every other upload case of
`tests/upload-limit-errors.test.ts`, answer exactly as today (that file passes unedited).

## P2 — Valid requests keep their behavior
`timeout 580 bash tests/run.sh` and `timeout 580 bash tests/run-institutions.sh` pass, with only the edits of
S14. This covers export modes and forwarding, report and dashboard figures (including the year-visibility
filters), roster import results and savepoint counters, audit listings, paging, text filters and index
plans, and access events.

## P3 — Database- and service-dependent answers keep `{ error }`
These answers keep their status and text and gain no `issues`: export of a course outside the caller's scope
(404 `'Course not found'`), a quarter of another year (404 `'Trimestre no encontrado'`), excel-service errors
forwarded (e.g. 422 with its text), an audit `enrollment_id` of another institution (404 `'Enrollment not found'`), a
roster workbook that is not `.xlsx` (400 `'Archivo inválido: se espera un libro de Excel .xlsx'`), and an
import with no active academic year (400 `'No active academic year found'`).
