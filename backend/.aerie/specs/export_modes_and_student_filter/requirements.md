# Requirements — Export modes, student filter and clean excel-service errors

## Request (verbatim)
si, que se arregle en una tarea del backend, no hay problema

Feature description (labelled as such, from the harness record):
Contraparte backend de excel-service feature 10 (report_student_filter_and_full_year). export.service.ts
debe mandar a excel-service el parámetro obligatorio mode (quarter | full_year | custom), enrollment_ids
cuando se filtra por estudiante, y solo los parámetros que cada modo admite (quarter:
quarter_sequence/quarter_name; custom: date_from/date_to; full_year: ninguno de los dos). Debe propagar el
mensaje de error de excel-service (p.ej. 422 'El curso X no tiene estudiantes para exportar') sin el prefijo
'Error en excel-service:'. Debe aceptar respuestas .zip (Content-Type application/zip) además de .xlsx.
Registrar mode y enrollment_ids en los filters del evento ExcelExported. Se despliega junto con
excel-service 10 porque mode pasa a ser obligatorio allá.

Acceptance (verbatim):
- Envía mode y solo los parámetros válidos para ese modo
- Envía enrollment_ids cuando se filtra por estudiante
- El mensaje de error de excel-service llega al cliente sin prefijo, con su status
- Las respuestas .zip se reenvían con su Content-Type y nombre de archivo

Contract source: excel-service feature 10 spec
(`../excel-service/specs/report_student_filter_and_full_year/`, revised 2026-12-12), its
requirements.md S4/S8/S10/S13, R2, R4 and design.md "HTTP contract", "Final message list" and
"Cross-project note: backend feature 85". If that spec changes again before approval, this one must be
re-aligned.

## Assumptions
- S1: **Public API of `GET /api/export/excel`** gains `mode` (`quarter` | `full_year` | `custom`) and
  `enrollment_ids` (comma-separated positive integers). The quarter keeps being chosen by the existing
  `quarter_id` (the backend resolves it to `quarter_sequence` + `quarter_name`, as today); the client never
  sends `quarter_sequence`/`quarter_name`. (the description says "mandar a excel-service el parámetro
  obligatorio mode")
- S2: **`mode` is required on the backend API** (decided by Ricardo, 2026-12-12; reverses the earlier
  "inferred when absent" draft). A missing or empty `mode` answers 400 `mode debe ser quarter, full_year o custom` (S9), without
  calling excel-service and without an event. Reason: the redesign ships in one coordinated deploy
  (backend F85 + excel-service F10 + frontend F85 `redesign_student_report`), so no backwards
  compatibility with today's export dialog is needed, and the contract mirrors excel-service F10.
  Accepted consequence: on staging, today's export dialog (which sends no `mode`) gets that 400 between
  the backend merge and the frontend merge. (the description says mode is "obligatorio")
- S3: **The backend validates the mode/param combination itself** (400, Spanish, like the controller's
  current messages) instead of relying on excel-service's 400, because it must decide what to forward
  anyway; texts follow S9. Date **format** (`YYYY-MM-DD`, `from <= to`) is not re-validated: excel-service
  checks it and its 400 is forwarded (R4). (the request is silent)
- S4: **`enrollment_ids` is validated for format only** (400 when empty or not all positive integers).
  Membership (enrollment of this institution/year/course, not deleted) is excel-service's check (its 404
  `Matrícula <id> no encontrada`, forwarded by R4). No extra backend scope check: the existing course scope
  check on `course_ids` plus excel-service's "enrollment must be in `course_ids`" rule already confine a
  teacher. (F10 design: "no extra enrollment scope check is required")
- S5: **Errors with a 4xx status from excel-service are forwarded verbatim**: same status, `{ "error":
  "<body text, trimmed>" }` (the backend's usual JSON error shape via `errorMiddleware`), no prefix.
  **5xx errors keep their status but answer `{ "error": "No se pudo generar el Excel" }`** and log the
  original body: excel-service's 500 body is a raw Go `err.Error()` (SQL/template errors) that
  must not reach end users. An empty 4xx body also answers `No se pudo generar el Excel`. Confirmed by
  Ricardo, 2026-12-12. (the acceptance
  says "llega al cliente sin prefijo, con su status"; the example is a 422)
- S6: **`ExcelExported.payload.filters` records what was forwarded**: `mode`, `enrollmentIds` (sorted,
  deduplicated, `null` when absent), `dateFrom`/`dateTo` only in `custom` (else `null`), `quarterId` only
  in `quarter` (else `null`). Today a quarter export recorded the request's dates; it no longer does,
  since they are not sent. The frontend does not render these fields (only the event type label).
- S7: **Zip pass-through needs no new parsing**: the controller already copies `Content-Type` and
  `Content-Disposition` and sends the body as a buffer; this feature pins that behavior with a test for
  `application/zip` and keeps the `asistencia.xlsx`/xlsx fallbacks only for missing headers.
  Honouring `Content-Disposition` (a `.zip` name) on download is the frontend's job (design.md
  "Cross-project notes"), out of scope here.
- S8: Out of scope: frontend changes, excel-service changes, validating `academic_year_id` (today
  `+academic_year_id` unchecked; unchanged), any migration (none needed).
- S9: **Backend 400 texts match excel-service F10's "Final message list" where the situation is the
  same** (F10's cross-project note asks for it): `enrollment_ids` format → `enrollment_ids debe ser una
  lista de enteros positivos`; missing, empty, unknown or repeated `mode` → `mode debe ser quarter,
  full_year o custom` (replaces the earlier `mode es requerido`); dates with `mode=quarter` → `date_from y
  date_to no se pueden usar con mode=quarter` (already equal). Backend-only situations keep their own
  texts (`quarter_id` messages, `date_from y date_to son requeridos con mode=custom`, the combined
  full_year message, `course_ids` messages), since F10 has no `quarter_id` and splits some checks
  differently. (F10 design.md: "Any backend-side validation message for the same situation should match
  that list")
- S10: **A repeated `mode` param** (`mode=quarter&mode=custom`, which Express parses as an array) is
  invalid: 400 `mode debe ser quarter, full_year o custom`, no excel-service call, no event. (Ricardo
  asked for this case explicitly, 2026-12-12)

## R1 — Mode and the params each mode accepts
WHEN a request reaches `GET /api/export/excel`, the system SHALL require `mode` (S2) and SHALL reject
with 400, without calling excel-service and without recording an event, any request whose mode or
params are invalid. A param counts as sent when its value is non-empty.

| Case | Query (besides valid `course_ids`, `academic_year_id`) | Expected |
|---|---|---|
| a | `mode=bogus` or `mode=trimester` | 400 `mode debe ser quarter, full_year o custom` |
| b | `mode=quarter`, no `quarter_id` | 400 `quarter_id es requerido con mode=quarter` |
| c | `mode=quarter&quarter_id=<id>` with `date_from` or `date_to` | 400 `date_from y date_to no se pueden usar con mode=quarter` |
| d | `mode=full_year` with `quarter_id`, `date_from` or `date_to` | 400 `quarter_id, date_from y date_to no se pueden usar con mode=full_year` |
| e | `mode=custom` with `date_from` or `date_to` missing | 400 `date_from y date_to son requeridos con mode=custom` |
| f | `mode=custom` with `quarter_id` | 400 `quarter_id no se puede usar con mode=custom` |
| g | `mode=quarter&quarter_id=0` (or `abc`) | 400 `quarter_id debe ser un entero positivo` (today's message) |
| h | no `course_ids` or no `academic_year_id` | 400 `course_ids y academic_year_id son requeridos` |
| i | no `mode`, or `mode=` (present, empty), with any other params | 400 `mode debe ser quarter, full_year o custom` (S9) |
| j | repeated `mode` (`mode=quarter&mode=custom`, array value), otherwise valid params | 400 `mode debe ser quarter, full_year o custom` (S10) |
| k | any case above | excel-service stub received no request; no `ExcelExported` event |

## R2 — Params forwarded to excel-service
WHEN the request is valid, the system SHALL call excel-service `GET /export/excel` with
`institution_id`, `course_ids`, `academic_year_id`, `signers` (when there are signers, as today), `mode`,
and only the params of that mode.

| Case | Mode | excel-service query contains | and does NOT contain |
|---|---|---|---|
| a | quarter (`quarter_id` of sequence 2, name `Segundo Trimestre`) | `mode=quarter`, `quarter_sequence=2`, `quarter_name=Segundo Trimestre` | `date_from`, `date_to` |
| b | full_year | `mode=full_year` | `date_from`, `date_to`, `quarter_sequence`, `quarter_name` |
| c | custom (`2026-10-15`..`2027-01-20`) | `mode=custom`, `date_from=2026-10-15`, `date_to=2027-01-20` | `quarter_sequence`, `quarter_name` |
| d | any, no `enrollment_ids` | — | `enrollment_ids` |
| e | quarter with a `quarter_id` of another academic year / not found | 404 `Trimestre no encontrado` (today), excel-service not called |

## R3 — Student filter
WHERE `enrollment_ids` is sent, the system SHALL validate its format and forward it to excel-service
unchanged in meaning, in every mode.

| Case | `enrollment_ids` | Expected |
|---|---|---|
| a | `42` | excel-service query has `enrollment_ids=42` |
| b | `42,7,42` | excel-service query has `enrollment_ids` whose values are 42, 7, 42 in that order (as sent; excel-service dedups) |
| c | `abc`, `1,x`, `0`, `-3`, `1.5`, `1,,2` | 400 `enrollment_ids debe ser una lista de enteros positivos` (S9); excel-service not called |
| d | present and empty (`enrollment_ids=`) | 400, same message as c |
| e | with `mode=quarter`, `mode=full_year`, `mode=custom` | forwarded in each mode |

## R4 — excel-service errors reach the client without prefix
IF excel-service answers a non-2xx status THEN the system SHALL answer that same status, SHALL NOT record
an `ExcelExported` event, and SHALL answer the body per S5.

| Case | excel-service answers | Client receives |
|---|---|---|
| a | 422 `El curso 10MO A no tiene estudiantes para exportar\n` | 422 `{ "error": "El curso 10MO A no tiene estudiantes para exportar" }` |
| b | 404 `Matrícula 99 no encontrada` | 404 `{ "error": "Matrícula 99 no encontrada" }` |
| c | 400 `Formato de fecha inválido. Use AAAA-MM-DD` | 400 `{ "error": "Formato de fecha inválido. Use AAAA-MM-DD" }` |
| d | 500 `pq: relation ... does not exist` | 500 `{ "error": "No se pudo generar el Excel" }`; the original text appears in neither the body nor any header |
| e | 422 with an empty body | 422 `{ "error": "No se pudo generar el Excel" }` |
| f | 422 `Los cursos 10MO A, 10MO B no tienen estudiantes para exportar` | 422 `{ "error": "Los cursos 10MO A, 10MO B no tienen estudiantes para exportar" }` |
| g | any case above | the body never contains `Error en excel-service` |
| h | any case above | no new `ExcelExported` event |

## R5 — File pass-through (.xlsx and .zip)
WHEN excel-service answers 2xx, the system SHALL answer 200 with excel-service's `Content-Type` and
`Content-Disposition` and its body byte for byte.

| Case | excel-service answers | Client receives |
|---|---|---|
| a | `application/zip`, `attachment; filename="asistencias_2026-10-15_2027-01-20.zip"`, zip bytes | same two headers, identical bytes |
| b | xlsx Content-Type, `attachment; filename="absences_10MO_A_full_year_2026-09-01_2027-06-30.xlsx"` | same two headers, identical bytes |
| c | no `Content-Type` / no `Content-Disposition` | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` / `attachment; filename="asistencia.xlsx"` (today's fallbacks) |

## R6 — Mode and student filter in the audit event
WHEN an export succeeds, the system SHALL record one `ExcelExported` event whose `payload.filters` is
exactly `{ courseIds, academicYearId, mode, dateFrom, dateTo, quarterId, enrollmentIds }` (S6).

| Case | Request | `filters` |
|---|---|---|
| a | `mode=custom`, dates, no filter | `mode: 'custom'`, `dateFrom`/`dateTo` = request dates, `quarterId: null`, `enrollmentIds: null` |
| b | `mode=quarter&quarter_id=Q` | `mode: 'quarter'`, `quarterId: Q`, `dateFrom: null`, `dateTo: null` |
| c | `mode=full_year&enrollment_ids=9,3,9` | `mode: 'full_year'`, `enrollmentIds: [3, 9]`, dates and `quarterId` null |
| d | any | `courseIds` sorted and deduplicated, no `signers` key (today) |

## P1 — Existing export behavior still holds
The existing export test (`tests/access-events.test.ts`, "R5: an export records the filters it used, and
a rejected one records nothing") keeps every one of its assertions. Its export requests send no `mode`,
so they are minimally edited (Ricardo, 2026-12-12) to send a valid one: requests with `quarter_id` send
`mode=quarter` and drop `date_from`/`date_to`; every other request sends `mode=custom`. No assertion,
fixture or expected value changes. After that edit: the success cases still answer 200 and record the
filters it asserts (`dateFrom`/`dateTo` for the custom export, `quarterId` for the quarter one), the
course scope check still answers 404 `Course not found` for a course outside the plain user's scope, a
quarter of another academic year still answers 404, a bad `quarter_id` still 400, missing
`course_ids`/bad `course_ids` still 400, and no rejected or failed export records an event (its stub's
500 now yields `No se pudo generar el Excel`, which that test does not assert on).
