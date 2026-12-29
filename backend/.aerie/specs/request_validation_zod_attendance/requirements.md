# Requirements — Request validation with zod (attendance)

## Request (verbatim)
creo que ee una buena idea pasar todo a zod. Sí, crea las 5 con esa división, en este orden de números: Asistencia, Catálogo académico, Reportes y procesos, Usuarios y acceso, Estudiantes. Todas dependen de request_validation_zod_foundation. En cada spec, revisar qué mensajes de 400 lee el frontend.

Recorded description of the feature (verbatim, for context):

> Migrar la validación de params, query y body de estos controllers al middleware validate() con schemas
> zod en src/schemas/, siguiendo el patrón de request_validation_zod_foundation (feature 77). La spec debe
> revisar qué mensajes de 400 lee hoy el frontend en estos endpoints, porque el error pasa a ser
> { error, issues } con textos de zod, y preservar o coordinar los que se muestran al usuario.
> Controllers: absence, justification, citation (incluye uploads multipart).

Out of scope (recorded): migrating controllers of the other groups of the zod migration (features 88–91).

Scope decision after the first review (Ricardo, 2026-12-15): `citation-reason.controller.ts` and
`withdrawal-reason.controller.ts` join this feature for the parts feature 77 left unvalidated (S1).

## Assumptions
- S1: The controllers are `absence.controller.ts`, `justification.controller.ts` and
  `citation.controller.ts` (17 routes, every input), plus — by Ricardo's decision after the first
  review — the inputs feature 77 left unvalidated in `citation-reason.controller.ts` and
  `withdrawal-reason.controller.ts`: the `:id` of `PUT /:id` and `DELETE /:id` on both (R1, today
  `+req.params.id`) and the `include_inactive` query of `GET /api/withdrawal-reasons` (R12). Their
  bodies and `GET /api/citation-reasons/usage` already go through `validate()` and do not change.
- S1b: `GET /api/citation-reasons` reads no query parameter today (`findAll` ignores
  `include_inactive`, and the frontend sends none), so it gets no query schema: any query keeps being
  ignored, as on every route without one. Only `GET /api/withdrawal-reasons` reads `include_inactive`.
- S2: The migration **rejects, never rewrites**: a value that passes validation reaches the service
  exactly as it is sent today (no trimming of `reason`, `notes`, `observations`, `notifiedBy`; no
  case change), except the absence list `type` query, which the service already upper-cases.
- S3: Pure input checks move out of the services into the schemas; checks that need the database
  (enrollment in scope, withdrawn enrollment, absence of another enrollment, guardian missing, guardian
  conflict, reasons that do not exist, "the range has no business days") stay in the services and keep
  answering `{ error }` without `issues` (conventions "Request Validation").
- S4: The validation messages that are Spanish today are kept **verbatim** (`'date_from debe tener formato
  YYYY-MM-DD'`, `'date_to debe tener formato YYYY-MM-DD'`, `'date_from debe ser menor o igual a
  date_to'`, `"status debe ser 'pending' o 'closed'"`, `'academic_year_id es requerido junto con
  course_id'`, `'Debe especificar course_id y academic_year_id, o enrollment_id'`, `'El campo time es
  obligatorio'`, `'El campo date es obligatorio'`, `'El campo time no puede estar vacío'`, `'Debe
  seleccionar al menos un motivo'`, `'Debe adjuntar al menos un archivo'`).
- S5: The four English messages become Spanish, because the convention forbids English text reaching a
  user and the frontend shows `err.error.error` verbatim: `'Invalid type. Only F or AT'`, `'dateFrom must
  be on or before dateTo'`, `'Invalid date. Use YYYY-MM-DD'`, `'At least one absence is required'`. The
  two existing assertions of the old English text in `tests/absence-update.test.ts` are updated to the
  new text (edits to existing tests are only these and the ones of S15).
- S6: Validation runs after the permission check and before the service, so an invalid request on an
  unknown, foreign or withdrawn record now answers 400 instead of 404/409 (same trade-off as feature 77
  S6). A valid request keeps today's 404/409.
- S7: Inputs that today reach the database unvalidated (a non-numeric `:id`, `course_id=abc`, a
  malformed date in a query, a missing `enrollmentId`, a malformed citation `time`, a non-array
  `reasonIds`) become 400s. A query parameter sent empty (`course_id=`) is treated as not sent, as today.
  A repeated query parameter uses its first value (same as `GET /api/citation-reasons/usage`); for
  `include_inactive` this is a change (today a repeated value arrives as an array and is read as "no").
- S8: Ids in JSON bodies (`enrollmentId`, `absenceIds[]`, `reasonIds[]`) must be JSON integers ≥ 1;
  numeric strings (`"12"`) are rejected. Rationale: every frontend caller already sends JSON numbers, so
  a 400 here surfaces a client bug instead of hiding it; `z.coerce.number()` is discarded because it also
  accepts `true` as 1 (design "Discarded alternatives"). Duplicated ids inside an array keep today's
  behavior (not validated here).
- S9: Citation `time` accepts `HH:MM` and `HH:MM:SS` (the edit dialog re-sends the stored `'07:55:00'`).
- S10: `PUT /api/justifications/:id` with `absenceIds: []` becomes a 400 with the create message.
  Today it silently leaves a justification with no absences, which the absence-delete cascade treats as
  meaningless and deletes; the frontend never sends it.
- S11: `PUT /api/justifications/:id` with `reason: ''` keeps today's behavior (the reason is left
  unchanged), because the history screen's inline edit sends the field even when it is empty.
- S12: In `GET /api/citations`, `status` is validated whenever it is sent, also together with
  `course_id` (today it is ignored there). No frontend caller sends `status`.
- S13: Multer's own refusals (size, count, unexpected field, interrupted upload) and the file-type
  refusal keep their current `{ error, detail? }` answers (feature 92); only the "no file attached" check
  moves to the validation format. Rationale: those errors are raised by multer while it reads the upload,
  before any `validate()` step can run on them; the frontend reads only `err.error.error`, which both
  formats carry, so the user sees no difference; and unifying every upload error format is a separate
  future feature, not part of this one.
- S14: Frontend audit result (table below): no frontend change is required. Every message the UI can
  show today either keeps its text or changes from English to Spanish, and the frontend keeps reading
  `err.error.error`.
- S15: Two existing assertions in `tests/withdrawal-reasons.test.ts` contradict R1/R12 and are the only
  edits allowed in that file: the id `'no-es-un-id'` is removed from the two "unknown, already deleted or
  foreign id gets 404" loops (PUT and DELETE; it now answers 400, covered by R1f), and the value `'no'` is
  removed from the "any other value keeps the deleted reasons hidden" loop (it now answers 400, covered by
  R12d). Every other value in those loops keeps its assertion. The other reason suites
  (`reason-body-validation`, `reason-usage-counts`, `student-withdrawals`, `withdrawn-enrollment-hiding`,
  `user-modules`) pass unedited.
- S16: `include_inactive` accepts `1`, `true`, `0`, `false` in any letter case (today `1`/`true` in any
  case mean "include the deleted reasons" and the rest mean "no"; the frontend only ever sends `1`), and
  an empty value counts as not sent. Anything else (`yes`, `no`, `2`) becomes a 400.

## Frontend 400 audit

Checked in `frontend/src/app` (every caller of these endpoints). The global `errorInterceptor` only
reacts to 401. "Reachable" means the UI can actually send a request that fails that check.

| Endpoint | Frontend caller(s) | What it shows on a 400 | 400 messages today → after | Reachable from UI | Frontend change |
|---|---|---|---|---|---|
| `GET /api/absences` | `absences.component` (list, today badges), `calendar.component`, `justifications.component` (pending students, unjustified list), `absence-edit.component`, `absence-save-result-dialog` | nothing from the body (no catch, or a fixed text / "not found" state) | none today → R2 messages | no (ids from selectors, dates from `dateToDateString`, `type` F/AT or omitted, `is_justified=false`) | none |
| `POST /api/absences` | `absences.component` (confirm list, range dialog, voice confirm) | `err.error.error ?? 'No se pudo guardar'` | `'Invalid type. Only F or AT'` → `'El tipo debe ser F (falta) o AT (atraso)'`; `'dateFrom must be on or before dateTo'` → `'La fecha de inicio debe ser anterior o igual a la fecha de fin'`; a cleared date (`''`) today ends in `'El rango no contiene días hábiles'` or the English range text → date message of R3; `'El rango no contiene días hábiles'` unchanged | yes: inverted or cleared range in the range dialog | none (text becomes Spanish) |
| `PUT /api/absences/:id` | `absence-dialog`, `absence-edit.component` | `err.error.error ?? 'No se pudo guardar'` | `'Invalid type. Only F or AT'`, `'Invalid date. Use YYYY-MM-DD'` → R4 Spanish texts | no (type from a select, date from a date picker; the save button needs a date) | none |
| `DELETE /api/absences/:id` | `absences.component` (no catch), `absence-edit.component` | `err.error.error ?? 'No se pudo eliminar'` | only R1 (bad id) | no | none |
| `GET /api/justifications` | `justifications.component` history | nothing (no catch) | three `date_from`/`date_to` texts, kept verbatim | no | none |
| `POST /api/justifications` | `justification-create-dialog` | collects `err.error.error` but shows only the count (`'N creada(s), M con error'`) | `'At least one absence is required'` → `'Debe seleccionar al menos una falta'`; service 400s unchanged | no (each step has its absences; next is disabled without a reason) | none |
| `PUT /api/justifications/:id` | `justifications.component` inline edit | nothing (no catch) | none today → R7 messages | no | none |
| `DELETE /api/justifications/:id` | `justifications.component` | nothing (no catch) | only R1 | no | none |
| `POST /api/justifications/:id/attachments` | `justifications.component` (`err.error.error ?? 'Error al subir archivo'`), `justification-create-dialog` (count only) | the message | `'Debe adjuntar al menos un archivo'` kept; multer and file-type texts unchanged | no for the empty case (guarded by `files.length`); yes for size/count/type (unchanged) | none |
| `DELETE /api/justifications/:id/attachments/:attachmentId` | `justifications.component` | nothing (no catch) | only R1 | no | none |
| `GET /api/citations` | `citations.component` roster | `err.error.error ?? err.message ?? 'No se pudieron cargar las citaciones'` | `'academic_year_id es requerido junto con course_id'`, `'Debe especificar course_id y academic_year_id, o enrollment_id'` kept | no (loads only with course and year) | none |
| `POST /api/citations`, `PUT /api/citations/:id` | `citation-dialog` | `err.error.error ?? 'No se pudo guardar la citación'`; the 409 conflict banner reads `err.error.conflict` (not a 400) | `'El campo time es obligatorio'`, `'El campo date es obligatorio'`, `'El campo time no puede estar vacío'`, `'Debe seleccionar al menos un motivo'` kept; service 400s unchanged | no (save disabled without date, time and a reason) | none |
| `PUT /api/citations/:id/close` | `citation-dialog` | `err.error.error ?? 'No se pudo cerrar la citación'` | only R1 | no | none |
| `DELETE /api/citations/:id` | `citations.component` | `err.error.error ?? … ?? 'No se pudo eliminar la citación'` | only R1 | no | none |
| `POST /api/citations/:id/attachments` | `citation-dialog` | fixed warning `'La citación se guardó, pero la evidencia no se pudo subir'` | `'Debe adjuntar al menos un archivo'` kept | no | none |
| `DELETE /api/citations/:id/attachments/:attachmentId` | `citation-dialog` | `err.error.error ?? 'No se pudo eliminar la evidencia'` | only R1 | no | none |
| `GET /api/citation-reasons` | `admin.component` (tab), `citation-dialog` | nothing (`.catch(() => [])` / load error state) | none today, none after (no query schema, S1b) | no | none |
| `PUT /api/citation-reasons/:id` | `citation-reason-dialog` | `err.error.error ?? 'Error al guardar'` | body texts of feature 77 unchanged; only R1 added (bad id) | no (id from the loaded row) | none |
| `DELETE /api/citation-reasons/:id` | `admin.component` | `err.error.error ?? 'Error al eliminar'` | only R1 | no | none |
| `GET /api/withdrawal-reasons` | `admin.component` (tab, no param), `student-withdraw-dialog` (no param), `withdrawn-students.component` (`include_inactive=1`, via `withdrawalReasonsUrl`) | nothing from the body (`.catch(() => [])`, error state, or `reasons = null`) | none today → R12 message | no (only `1` or nothing is sent) | none |
| `PUT /api/withdrawal-reasons/:id` | `withdrawal-reason-dialog` | `err.error.error ?? 'Error al guardar'` | body texts unchanged; only R1 added | no | none |
| `DELETE /api/withdrawal-reasons/:id` | `admin.component` | `err.error.error ?? 'Error al eliminar'` | only R1 (today a bad id answers 404 `'Motivo de retiro no encontrado'`) | no | none |

## R1 — Record ids in the path
WHEN a route of these three controllers, or `PUT`/`DELETE /:id` of `/api/citation-reasons` and
`/api/withdrawal-reasons`, has `:id` (and `:attachmentId`), the system SHALL validate them
with `validate({ params })` before the service (and, on upload routes, before any file is written), and
IF one is not an integer ≥ 1 THEN SHALL answer 400 in the validation format (`{ error, issues }`,
`location: 'params'`).

| Case | Input | Expected |
|---|---|---|
| a | `PUT`/`DELETE /api/absences/abc`, `/0`, `/-3`, `/1.5` | 400, `error` `'El id debe ser un entero positivo'`, `issues[0]` `{ location: 'params', path: 'id' }`; no row changed |
| b | same for `PUT`/`DELETE /api/justifications/:id` and `PUT`/`PUT …/close`/`DELETE /api/citations/:id` | same as a |
| c | `DELETE /api/justifications/1/attachments/x`, `DELETE /api/citations/1/attachments/0` | 400, `error` `'El id del adjunto debe ser un entero positivo'`, `path` `'attachmentId'` |
| d | `POST /api/citations/abc/attachments` and `POST /api/justifications/abc/attachments` with a valid file | 400 R1a message; no file is left in the uploads folder |
| e | a valid id that does not exist (`99999999`) with a valid body | today's 404 and message, unchanged |
| f | `PUT` (valid body) and `DELETE` on `/api/citation-reasons/abc`, `/0`, `/1.5` and `/api/withdrawal-reasons/no-es-un-id`, `/0`, `/-3` | 400, R1a message and `issues[0]`; the reason rows are unchanged (not renamed, not soft-deleted) |
| g | `PUT`/`DELETE` on a valid id that does not exist, on each reason resource | today's 404, `'Motivo de citación no encontrado'` / `'Motivo de retiro no encontrado'` |

## R2 — Absence list filters
WHEN `GET /api/absences` receives query parameters, the system SHALL validate them with
`validate({ query })` and IF one is invalid THEN SHALL answer 400 in the validation format
(`location: 'query'`).

| Case | Query | Expected |
|---|---|---|
| a | `enrollment_id`, `course_id` or `academic_year_id` = `abc`, `0` or `1.5` | 400, `error` `'<name> debe ser un entero positivo'` (e.g. `'course_id debe ser un entero positivo'`), `path` the parameter name |
| b | `date_from` or `date_to` = `2026/03/02`, `2026-02-30` | 400, `error` `'<name> debe tener formato YYYY-MM-DD'`, `path` the parameter name |
| c | `type=X` | 400, `error` `"type debe ser 'F' o 'AT'"` |
| d | `is_justified=yes` | 400, `error` `"is_justified debe ser 'true' o 'false'"` |
| e | `type=f` | 200, filters by `F` (today's case-insensitive filter) |
| f | any parameter sent empty (`course_id=&date_from=`) | 200, the parameter is ignored (as today) |
| g | `course_id` repeated (`course_id=1&course_id=2`) | 200, filters by the first value |

## R3 — Absence creation body
WHEN `POST /api/absences` receives a body, the system SHALL validate it with `validate({ body })` and
IF it is invalid THEN SHALL answer 400 in the validation format and write nothing.

| Case | Body | Expected |
|---|---|---|
| a | missing body | 400, `error` `'El cuerpo de la solicitud debe ser un objeto JSON'`, `path` `''` |
| b | `enrollmentId` missing, `null`, `"12"`, `0`, `1.5` | 400, `error` `'La matrícula es obligatoria'`, `path` `'enrollmentId'` |
| c | `type` missing or `'X'` | 400, `error` `'El tipo debe ser F (falta) o AT (atraso)'`, `path` `'type'` |
| d | `dateFrom` missing, `''`, `'2026/03/02'`, `'2026-02-30'` | 400, `error` `'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)'`, `path` `'dateFrom'` |
| e | `dateTo` as in d | 400, `error` `'La fecha de fin debe ser una fecha válida (YYYY-MM-DD)'`, `path` `'dateTo'` |
| f | `dateFrom` `'2026-03-05'`, `dateTo` `'2026-03-02'` | 400, `error` `'La fecha de inicio debe ser anterior o igual a la fecha de fin'`, `path` `'dateTo'` |
| g | `notes: 42` | 400, `error` `'Las notas deben ser texto'`, `path` `'notes'` |
| h | any of a–g | no absence and no `domain_events` row created |

## R4 — Absence edit body
WHEN `PUT /api/absences/:id` receives a body, the system SHALL validate it with `validate({ body })` and
IF it is invalid THEN SHALL answer 400 in the validation format and change nothing.

| Case | Body | Expected |
|---|---|---|
| a | `{ type: 'X' }` or `{ type: '' }` | 400, `error` `'El tipo debe ser F (falta) o AT (atraso)'`, `path` `'type'` |
| b | `date` = `'2026/03/03'`, `'03-03-2026'`, `'2026-3-3'`, `'mañana'`, `''`, `'2026-02-30'`, `'2027-02-29'` | 400, `error` `'La fecha debe ser una fecha válida (YYYY-MM-DD)'`, `path` `'date'` |
| c | `notes: 42` or `photoSource: 42` | 400, `error` `'Las notas deben ser texto'` / `'photoSource debe ser texto'` |
| d | `{ type: 'X' }` on an unknown id | 400 (S6) |
| e | any of a–d | the row, its `notes` and the `domain_events` count are unchanged |

## R5 — Justification list filters
WHEN `GET /api/justifications` receives query parameters, the system SHALL validate them with
`validate({ query })` and IF one is invalid THEN SHALL answer 400 in the validation format.

| Case | Query | Expected |
|---|---|---|
| a | `enrollment_id`, `course_id` or `academic_year_id` = `abc` or `0` | 400, `'<name> debe ser un entero positivo'` |
| b | `date_from=2026/03/01` | 400, `error` `'date_from debe tener formato YYYY-MM-DD'` (today's text) |
| c | `date_to=03-31-2026` | 400, `error` `'date_to debe tener formato YYYY-MM-DD'` (today's text) |
| d | `date_from=2026-04-01&date_to=2026-03-01` | 400, `error` `'date_from debe ser menor o igual a date_to'` (today's text) |
| e | empty or repeated parameters | as R2 f–g |

## R6 — Justification creation body
WHEN `POST /api/justifications` receives a body, the system SHALL validate it with `validate({ body })`
and IF it is invalid THEN SHALL answer 400 in the validation format and write nothing.

| Case | Body | Expected |
|---|---|---|
| a | missing body | 400, R3a message |
| b | `enrollmentId` as in R3b | 400, `'La matrícula es obligatoria'` |
| c | `reason` missing, `null`, `42`, `''`, `'   '` | 400, `error` `'El motivo de la justificación es obligatorio'`, `path` `'reason'` |
| d | `notifiedBy: 42` | 400, `error` `'notifiedBy debe ser texto'` |
| e | `absenceIds` missing, not an array, or `[]` | 400, `error` `'Debe seleccionar al menos una falta'`, `path` `'absenceIds'` |
| f | `absenceIds: [0]` or `["5"]` | 400, `error` `'absenceIds debe contener ids enteros positivos'`, `path` `'absenceIds.0'` |
| g | any of a–f | no justification, link or `domain_events` row created |

## R7 — Justification edit body
WHEN `PUT /api/justifications/:id` receives a body, the system SHALL validate it with `validate({ body })`
and IF it is invalid THEN SHALL answer 400 in the validation format and change nothing.

| Case | Body | Expected |
|---|---|---|
| a | `reason: 42` or `reason: null` | 400, `error` `'El motivo debe ser texto'` |
| b | `notifiedBy: 42` | 400, `'notifiedBy debe ser texto'` |
| c | `absenceIds: []` (S10) | 400, `'Debe seleccionar al menos una falta'` |
| d | `absenceIds: [0]` | 400, R6f message |
| e | any of a–d | reason, notifiedBy, links and `domain_events` count unchanged |

## R8 — Citation list filters
WHEN `GET /api/citations` receives query parameters, the system SHALL validate them with
`validate({ query })` and IF they are invalid THEN SHALL answer 400 in the validation format.

| Case | Query | Expected |
|---|---|---|
| a | `course_id`, `academic_year_id` or `enrollment_id` = `abc` or `0` | 400, `'<name> debe ser un entero positivo'` |
| b | `course_id=1` without `academic_year_id` | 400, `error` `'academic_year_id es requerido junto con course_id'` (today's text), `path` `'academic_year_id'` |
| c | no `course_id` and no `enrollment_id` | 400, `error` `'Debe especificar course_id y academic_year_id, o enrollment_id'` (today's text), `path` `''` |
| d | `status=open` (with `enrollment_id` or with `course_id`, S12) | 400, `error` `"status debe ser 'pending' o 'closed'"` (today's text) |
| e | `course_id` + `academic_year_id` + `enrollment_id` | 200, the course roster (today's precedence) |

## R9 — Citation creation body
WHEN `POST /api/citations` receives a body, the system SHALL validate it with `validate({ body })` and
IF it is invalid THEN SHALL answer 400 in the validation format and write nothing.

| Case | Body | Expected |
|---|---|---|
| a | missing body | 400, R3a message |
| b | `time` missing, `null` or `''` | 400, `error` `'El campo time es obligatorio'` (today's text), `path` `'time'` |
| c | `time` = `'9am'`, `'25:00'`, `'09:60'` | 400, `error` `'El campo time debe tener formato HH:MM'` |
| d | `date` missing, `null` or `''` | 400, `error` `'El campo date es obligatorio'` (today's text), `path` `'date'` |
| e | `date` = `'2026/03/02'` or `'2026-02-30'` | 400, `error` `'El campo date debe tener formato YYYY-MM-DD'` |
| f | `enrollmentId` as in R3b | 400, `'La matrícula es obligatoria'` |
| g | `reasonIds` missing, not an array, or `[]` | 400, `error` `'Debe seleccionar al menos un motivo'` (today's text), `path` `'reasonIds'` |
| h | `reasonIds: [0]` or `["3"]` | 400, `error` `'reasonIds debe contener ids enteros positivos'` |
| i | `observations: 42` | 400, `error` `'Las observaciones deben ser texto'` |
| j | `time` and `date` both missing | `error` is the time message (today's order), `issues` has both |
| k | any of a–j | no citation, reason link or `domain_events` row created |

## R10 — Citation edit body
WHEN `PUT /api/citations/:id` receives a body, the system SHALL validate it with `validate({ body })` and
IF it is invalid THEN SHALL answer 400 in the validation format and change nothing.

| Case | Body | Expected |
|---|---|---|
| a | `time: ''` or `time: null` | 400, `error` `'El campo time no puede estar vacío'` (today's text) |
| b | `time: '9am'` | 400, R9c message |
| c | `date: ''`, `null` or `'2026-02-30'` | 400, R9e message |
| d | `reasonIds: []` | 400, `'Debe seleccionar al menos un motivo'` |
| e | `reasonIds: [0]` | 400, R9h message |
| f | `observations: 42` | 400, R9i message |
| g | `{ time: '07:55:00' }` (stored format re-sent by the edit dialog) | 200 |
| h | any of a–f | the citation, its reasons and the `domain_events` count are unchanged |

## R11 — Attachment upload needs a file
WHEN `POST /api/justifications/:id/attachments` or `POST /api/citations/:id/attachments` arrives with no
file in `files`, the system SHALL answer 400 in the validation format with `error` `'Debe adjuntar al
menos un archivo'` (today's text), `issues[0]` `{ location: 'body', path: 'files' }`, and write no
attachment row.

| Case | Request | Expected |
|---|---|---|
| a | multipart with no `files` part, justification | 400 as above |
| b | same, citation | 400 as above |
| c | multipart with one valid PDF on an existing record | 201, today's answer (attachment with `url`) |

## R12 — Withdrawal reason list filter
WHEN `GET /api/withdrawal-reasons` receives `include_inactive`, the system SHALL validate it with
`validate({ query })` and IF it is not one of the values of S16 THEN SHALL answer 400 in the validation
format (`location: 'query'`, `path` `'include_inactive'`).

| Case | Query | Expected |
|---|---|---|
| a | `include_inactive=1`, `true`, `TRUE`, `True` | 200, active and deleted reasons of the institution, by name (today's answer) |
| b | `include_inactive=0`, `false`, `FALSE` | 200, active reasons only |
| c | no parameter, or `include_inactive=` | 200, active reasons only |
| d | `include_inactive=yes`, `no`, `2` | 400, `error` `"include_inactive debe ser 'true', 'false', '1' o '0'"` |
| e | `include_inactive=1&include_inactive=0` | 200, as a (first value, S7) |
| f | `GET /api/citation-reasons?include_inactive=yes` | 200, today's list (S1b) |

## P1 — Upload refusals keep their answers
Size, file-count, unexpected-field and file-type refusals on both attachment endpoints answer exactly as
today (`tests/upload-limit-errors.test.ts` passes unedited).

## P2 — Valid requests keep their behavior
Every existing suite that exercises these endpoints passes; the only edits allowed are the two English
messages of S5 in `tests/absence-update.test.ts` and the three values of S15 in
`tests/withdrawal-reasons.test.ts`. `tests/reason-body-validation.test.ts`,
`tests/reason-usage-counts.test.ts`, `tests/student-withdrawals.test.ts`,
`tests/withdrawn-enrollment-hiding.test.ts` and `tests/user-modules.test.ts` pass unedited. This covers valid create/edit/delete/close, list
filtering, attachments, 404/409 answers on valid input, audit events and the locking suites.

## P3 — Database-dependent 400s keep `{ error }`
The 400s decided in the services keep their text and gain no `issues`: `'El rango no contiene días
hábiles'` (absence range of a weekend), `'Absence <id> does not belong to this enrollment'`
(justification), `'La matrícula no tiene representante asignado'` (citation create).
