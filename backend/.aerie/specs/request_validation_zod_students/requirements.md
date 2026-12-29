# Requirements — Request validation with zod (students)

## Request (verbatim)
creo que ee una buena idea pasar todo a zod. Sí, crea las 5 con esa división, en este orden de números: Asistencia, Catálogo académico, Reportes y procesos, Usuarios y acceso, Estudiantes. Todas dependen de request_validation_zod_foundation. En cada spec, revisar qué mensajes de 400 lee el frontend.

Recorded description of the feature (verbatim, for context):

> Migrar la validación de params, query y body de estos controllers al middleware validate() con schemas
> zod en src/schemas/, siguiendo el patrón de request_validation_zod_foundation (feature 77). La spec debe
> revisar qué mensajes de 400 lee hoy el frontend en estos endpoints, porque el error pasa a ser
> { error, issues } con textos de zod, y preservar o coordinar los que se muestran al usuario.
> Controllers: student, enrollment, guardian, student-withdrawal, student-history.

Out of scope (recorded): migrating controllers of the other groups of the zod migration.

Decisions carried over from features 87–90 (`request_validation_zod_attendance`,
`request_validation_zod_academic_catalog`, `request_validation_zod_reports_jobs`,
`request_validation_zod_users_access`), applied here unless an assumption below says otherwise: validation
rejects and never rewrites (except the transforms a service already applies, moved to the schema); ids in
JSON bodies are strict JSON integers ≥ 1 (no `z.coerce`); path ids are digits ≥ 1; an empty query parameter
is "not sent" and a repeated one uses its first value; database-dependent checks stay in the services and
keep `{ error }` without `issues`; Spanish messages are kept verbatim; validation runs after
`requireInstitution` and the permission check and before the service; a `POST`/`PUT`/`PATCH` with no JSON
body answers `BODY_NOT_OBJECT`; unknown body fields are stripped; a malformed JSON body already answers
`MALFORMED_JSON` app-wide (feature 90 R15, nothing to do here).

## Assumptions
- S1: **Scope** is every route of the five controllers named in the description, 20 routes, all of which
  read params, query or body today: `GET`/`POST /api/students`, `PUT`/`DELETE /api/students/:id`;
  `GET`/`POST /api/guardians`, `PUT`/`DELETE /api/guardians/:id`; `GET`/`POST /api/enrollments`,
  `PUT`/`DELETE /api/enrollments/:id`; `GET /api/student-withdrawals`, `GET /api/student-withdrawals/stats`,
  `GET /api/student-withdrawals/students/:studentId/history`, `POST /api/student-withdrawals`,
  `PATCH /api/student-withdrawals/:id`, `POST /api/student-withdrawals/:id/revert`;
  `GET /api/student-history/:enrollmentId/summary` and `/timeline`. Checked `src/controllers/`: these five
  are the only controllers with no `validate()` that still read input, apart from `import.controller.ts`
  (already uses `requireFile`, reads no params/query/body: not touched). Controllers of other groups that
  read `req.params` after their `validate()` are out of scope.
- S2: **Mass-assignment holes closed by stripping (R8).** By reading the code: `student.service` `create`
  spreads the body into `repo().create({ ...data, institutionId, ... })` and `update` does
  `Object.assign(s, data)`; `guardian.service` does the same. TypeORM `save()` upserts by primary key, so
  today a caller with `students:create`/`update` (or `guardians:*`) can send `id` of **another institution's**
  student or guardian and overwrite that row (moving it into the caller's institution on create), send
  `institutionId` on edit to move a record to another institution, send `deletedAt`/`isActive` to delete or
  deactivate it, and set a guardian's `whatsappLink` to any URL (it is only re-derived when `phone` is sent).
  After this feature only the declared fields reach the services. `enrollment.service` already copies
  declared fields one by one (no hole; stripping changes no answer there).
- S3: **Column limits become 400s with Spanish texts** where the UI reaches them today as a 500 with the
  Postgres English text (`value too long for type character varying(20)` / `character(1)`): student `name`
  ≤ 200, `idNumber` ≤ 20, `gender` 1 character; guardian `name` ≤ 200, `idNumber` ≤ 20, `phone` ≤ 20,
  `email` ≤ 150; enrollment `studentPhone` ≤ 20, `studentEmail` ≤ 150; withdrawal `notes` ≤ 1000 (today's
  check). Limits read from the live schema (`information_schema.columns`), not from the entities (which
  declare no length). The student and guardian `name` limit is checked on the **upper-cased** value, the
  one the service stores. **No schema change, no migration** (altering a `students` column used by
  `v_enrollments_detail`/`v_absences_detail` fails; nothing here needs it).
- S4: **Student fields.** `name` is required on create and optional on edit; when present it must be a
  non-blank string (missing on create, `null`, non-string, `''`, `'   '` all answer the required text). It is
  not trimmed (today) and the service keeps upper-casing it. `idNumber`, `gender` accept a string (`''`
  included) or `null`; `birthDate` a real `YYYY-MM-DD` day or `null`; `isActive` (edit only) a JSON boolean.
  Today a missing `name` on create is a 500 (TypeError), `''`/`'   '` create a blank-named student, `null`
  on edit is a 500 (NOT NULL), a malformed `birthDate` a 500 (Postgres date error). No format for the
  cédula (Q3) and no whitelist for `gender` (Q2): local data holds `'H'`, `'M'`, `'F'` and `'1'`, the roster
  import stores the first letter of whatever the sheet says, and the dialog resends the stored value on
  edit. `isActive` on create is stripped (the student is created active, today the body could set it).
- S5: **Guardian fields.** `name` as the student's (required on create, non-blank when present on edit, not
  trimmed, upper-cased by the service). `idNumber`, `phone`, `email` accept a string (`''` included — the
  dialog sends `''` for every empty guardian field) or `null`. No email or phone format check (Q4): the
  dialog resends the stored values on every student edit, and stored guardian data comes from roster
  imports. `whatsappLink` is not an input (stripped; derived from `phone` as today). `isActive` (edit only)
  a JSON boolean.
- S6: **Enrollment fields.** Create requires `studentId`, `courseId`, `academicYearId` (JSON integers ≥ 1);
  today a missing one is skipped by the ownership check and the insert stores `NULL` (the three columns are
  nullable), creating an enrollment of no student, course or year. `guardianId` is a JSON integer ≥ 1 or
  `null`, optional, on create and edit (`null` clears the guardian on edit, today); `0` today reaches the
  insert as a foreign-key 409. `studentPhone`/`studentEmail` a string or `null`, optional, no format.
  `isActive` (edit only) a JSON boolean. An edit with `{}` stays a 200 no-op with no event (today).
- S7: **Query rules.**
  - `GET /api/students`: `academic_year_id` keeps today's text `'academic_year_id inválido'` (asserted by
    `withdrawn-enrollment-hiding`); empty = not sent, repeated = first value (both today). Values that
    `Number()` accepted (`1e3`, `0x10`, ` 5`) become 400. `search` is a string (first value when repeated).
  - `GET /api/guardians`: `search` as above.
  - `GET /api/enrollments`: `course_id`, `academic_year_id`, `student_id` follow the shared rule with
    `'<name> debe ser un entero positivo'`; `course_ids` uses `idListParam` with `'course_ids inválidos'`
    (the reports text). Today `abc`, `0` and `-1` are **silently ignored** (the list widens to the whole
    institution, within the caller's course scope) and `course_ids=1,abc` keeps `[1]`; they become 400.
  - `GET /api/student-withdrawals` and `/stats`: **every failure keeps today's single text `'Parámetros de
    consulta inválidos'`** (the list and stats panels show it), and an **empty value stays invalid**
    (`status=`, `reason_id=`, `date_to=`: today's rule, asserted), unlike the shared rule (Q6). Repeated =
    first value (today). The stats route reads no `status`/`student_id` (stripped, ignored today).
  - `GET /api/student-history/:enrollmentId/*`: `date_from`/`date_to` use the shared optional date rule
    (`'date_from debe tener formato YYYY-MM-DD'`); today a malformed date is a 500. No `date_from ≤
    date_to` check is added (Q5): an inverted range returns empty sections today.
- S8: **Withdrawal create texts kept verbatim**: `'El motivo del retiro es obligatorio'` (reasonId missing,
  `null`, `0`, `-1`, `'abc'`, `1.5`), `'withdrawalDate debe tener formato YYYY-MM-DD'` (including a number),
  `'Las observaciones no pueden superar 1000 caracteres'` (also for a non-string note, today's text),
  `'statsVisibility inválido'` (also for `null` and `''`). Notes are trimmed and `''` after trim is stored
  `NULL` (today's service transform, moved to the schema). Future date, date outside the year, unknown
  reason (`'Motivo de retiro inválido'`), unknown/foreign enrollment (404) and active withdrawal (409) stay in
  the service (they read the database or the database's "today").
- S9: **Malformed ids answer 400, not 404** (Q1, precedent feature 88 S15). Today the withdrawal service
  answers 404 for a malformed id (`'Enrollment not found'` for a body `enrollmentId` of `undefined`,
  `null`, `0`, `-1`, `'abc'`; `'Retiro no encontrado'` for path `abc`, `0`, `-1`; `'Student not found'` for
  path `abc`, `0`). After this feature they are 400 (`'La matrícula es obligatoria'` for the body,
  `'El id debe ser un entero positivo'` for the path). The other three resources answer 500 or 404 today
  for `abc`/`1.5`. A well-formed id that does not exist keeps today's 404.
- S10: **Precedence:** shape checks now run before database checks, so an invalid body on an unknown,
  foreign, reverted or withdrawn record answers 400 instead of 404/409 (e.g. a withdrawal with a 1001-char
  note on an unknown enrollment; a `PATCH` with `statsVisibility: 'foo'` on a reverted withdrawal). A request
  that fails one check keeps today's text. `error` is the first issue, in the field order of design.md.
- S11: **Existing tests: these edits are allowed and required**, all because a malformed id is now 400
  (S9); nothing else in those tests changes:
  - `tests/student-withdrawals.test.ts`, "an unknown, deleted or foreign enrollment answers 404": remove
    `undefined, null, 0, -1, 'abc'` from the `enrollmentId` loop (keep `99999999`, deleted, foreign).
  - same file, "an unknown, foreign or hidden withdrawal answers 404": remove `'abc', '0', '-1'` from the
    revert loop.
  - same file, "an unknown, deleted or foreign student answers 404": remove `'abc', '0'` from the loop.
  - `tests/withdrawn-enrollment-hiding.test.ts`, "a withdrawal of another institution or nonexistent is not
    found": the `notANumber` request (`PATCH /api/student-withdrawals/abc`) expects 400
    `'El id debe ser un entero positivo'` instead of 404.
  The removed values are covered by R1 and R9 rows. The implementer lists each edit (file, test name,
  before, after) in `impl.md` and stops and reports any other suite that fails instead of loosening a schema.
- S12: **Not changed here (pre-existing, outside validation):** `student-dialog` saves in sequence
  (student, then guardian, then enrollment) with no rollback, so a guardian refused with 400 (R4) leaves the
  student edit saved and shows the guardian's text; the cédula, sex and phone inputs have no `maxlength`
  and sex is a free-text field. Frontend follow-ups, not this spec.

## Frontend 400 audit

Checked in `frontend/src/app` (every caller of these endpoints, read only). The global `errorInterceptor`
only reacts to 401. "Reachable" means the UI can send a request that fails that check.

| Endpoint | Frontend caller | What it shows on a 400 | 400 texts today → after | Reachable from UI | Frontend change |
|---|---|---|---|---|---|
| `GET /api/students` | none (no caller in `src/app`) | — | `'academic_year_id inválido'` kept | — | none |
| `POST /api/students`, `PUT /api/students/:id` | `student-dialog` `save` (`{ name, idNumber \|\| null, gender \|\| null, birthDate \| null }`) | `err.error.error ?? 'Error al guardar'` toast | none (blank name stored; long cédula or sex a 500 with Postgres English text) → R3 texts | yes: `'   '` name (button only checks `!name`), sex `'Hombre'`, cédula > 20 | none required; follow-up: `maxlength`, H/M select (S12) |
| `DELETE /api/students/:id` | `student-management` via `deleteThenReload` | 409 text via `delete-conflict.util` | none → R1 text | no (id from the row) | none |
| `GET /api/guardians` | none | — | none → R2 text | — | none |
| `POST /api/guardians`, `PUT /api/guardians/:id` | `student-dialog` `save` (`{ name, idNumber, phone, email }`, `''` when empty) | same toast | none (long phone/cédula/email a 500 with Postgres text; `'   '` name stored) → R4 texts | yes: phone/cédula > 20, email > 150, `'   '` name | none; partial save noted (S12) |
| `DELETE /api/guardians/:id` | none | — | none → R1 text | — | none |
| `GET /api/enrollments` | `absences`, `student-history`, `student-management` (`course_id` or `course_ids`, `academic_year_id`), `student-detail-dialog` (`student_id`) | nothing specific | none (silently ignored) → R5 texts | no: numbers from selects and rows | none |
| `POST /api/enrollments` | `student-dialog` create (`{ studentId, courseId, academicYearId, guardianId }`, `guardianId` omitted when none) | same toast | none → R6 texts | no | none |
| `PUT /api/enrollments/:id` | `student-dialog` edit (`{ guardianId }`) | same toast | none → R7 texts | no | none |
| `DELETE /api/enrollments/:id` | `student-management` via `deleteThenReload` | 409 text | none → R1 text | no | none |
| `GET /api/student-withdrawals`, `/stats` | `withdrawn-students` (`buildWithdrawalListQuery`), `withdrawal-stats-panel` (`buildWithdrawalStatsQuery`) | `withdrawalListErrorMessage` / `withdrawalStatsErrorMessage`: the 400 `error` | `'Parámetros de consulta inválidos'` kept (S7) | no: values from selects, only set when present | none |
| `GET /api/student-withdrawals/students/:studentId/history` | `student-withdrawals-dialog` | `WITHDRAWAL_RECORD_ERROR` (fixed text) | 404 for `abc` → 400 R1 text | no | none |
| `POST /api/student-withdrawals` | `student-withdraw-dialog` (`buildWithdrawalPayload`: number ids, `YYYY-MM-DD`, trimmed notes or `null`, an option value) | `withdrawalErrorOutcome`: a 400 shows `error`, a 404 a fixed text and closes | every text kept (S8); malformed `enrollmentId` 404 → 400 `'La matrícula es obligatoria'` (S9) | notes > 1000 only if the textarea allows it; the rest no | none |
| `PATCH /api/student-withdrawals/:id` | `withdrawal-visibility-dialog` (`{ statsVisibility }` from the options) | `withdrawalMutationErrorOutcome`: a 400 shows `error` | `'statsVisibility inválido'` kept | no | none |
| `POST /api/student-withdrawals/:id/revert` | `withdrawn-students` (`null` body) | same outcome | 404 for `abc` → 400 R1 text | no | none |
| `GET /api/student-history/:enrollmentId/summary`, `/timeline` | `student-history-dialog` (`date_from`/`date_to` from the history screen) | nothing (`catch {}`) | none (malformed date a 500) → R12 texts | no | none |

Result: every 400 text the UI shows today is kept verbatim; the reachable new 400s replace a blank save or a
raw Postgres English text with a Spanish one shown by the existing toast. **No frontend change is required.**
Follow-ups (not this spec): `maxlength` on the student/guardian inputs, an H/M select for sex, and a
transactional or ordered save in `student-dialog` (S12).

## R1 — Record ids in the path
WHEN a route of the five controllers has `:id`, `:studentId` or `:enrollmentId`, the system SHALL validate it
with `validate({ params })` after the permission check and IF it is not digits forming an integer ≥ 1 THEN
SHALL answer 400 `'El id debe ser un entero positivo'` (`location: 'params'`, `path` the param name) and
change nothing.

| Case | Request | Expected |
|---|---|---|
| a | `PUT` (valid body) and `DELETE` on `/api/students/`, `/api/guardians/`, `/api/enrollments/` + `abc`, `0`, `-1`, `1.5` | 400 as above, `path` `id`; no row changed, no event |
| b | `PATCH /api/student-withdrawals/abc` (valid body), `POST /api/student-withdrawals/0/revert`, `/-1/revert` | 400, `path` `id`; no withdrawal changed, no event (today 404) |
| c | `GET /api/student-withdrawals/students/abc/history`, `/0/history` | 400, `path` `studentId` (today 404) |
| d | `GET /api/student-history/abc/summary`, `/1.5/timeline` | 400, `path` `enrollmentId` |
| e | a caller without the route's permission, bad id | 403 (permission first) |
| f | a valid id that does not exist (`99999999`) on each route, valid body | today's 404 and text (`'Student not found'`, `'Guardian not found'`, `'Enrollment not found'`, `'Retiro no encontrado'`) |

## R2 — Student and guardian list filters
WHEN `GET /api/students` or `GET /api/guardians` receives a query, the system SHALL validate it with
`validate({ query })` and IF `academic_year_id` (students) is not an integer ≥ 1 THEN SHALL answer 400
`'academic_year_id inválido'` (`location: 'query'`).

| Case | Request | Expected |
|---|---|---|
| a | students `academic_year_id=` `abc`, `0`, `-3`, `1.5`, `12abc`, `1e3` | 400 `'academic_year_id inválido'`, `path` `academic_year_id` |
| b | students `academic_year_id=`; no query | 200, every live student of the institution (today) |
| c | students `academic_year_id=<Y>&academic_year_id=abc` | 200, the students of year Y |
| d | students `academic_year_id=987654` | 404 `'Academic year not found'` (today) |
| e | students and guardians `search=ana`; `search=ana&search=x` | 200, filtered by `ana` |

## R3 — Student body
WHEN `POST /api/students` or `PUT /api/students/:id` receives a body, the system SHALL validate it with
`validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation format and create or change
no student.

| Case | Body (otherwise valid) | Expected `error` / `path` |
|---|---|---|
| a | create: `name` missing, `null`, `5`, `''`, `'   '`; edit: `name` `null`, `5`, `''`, `'   '` | `'El nombre del estudiante es obligatorio'` / `name` |
| b | `name` of 201 characters | `'El nombre del estudiante no puede superar 200 caracteres'` |
| c | `idNumber` = `5`; of 21 characters | `'La cédula debe ser texto'` / `'La cédula no puede superar 20 caracteres'` |
| d | `gender` = `5`; `'Hombre'` | `'El sexo debe ser texto'` / `'El sexo debe tener un solo carácter'` |
| e | `birthDate` = `'2026-02-30'`, `'16/11/2010'`, `20101116` | `'La fecha de nacimiento debe tener formato YYYY-MM-DD'` |
| f | edit `isActive` = `'false'`, `1`, `null` | `'isActive debe ser true o false'` |
| g | no JSON body | `'El cuerpo de la solicitud debe ser un objeto JSON'`, `path` `''` |
| h | the dialog's body `{ name: 'ana pérez', idNumber: null, gender: 'M', birthDate: '2012-03-04' }` | 201 / 200, stored `'ANA PÉREZ'` (today) |
| i | `{ name: 'x', idNumber: '', gender: null, birthDate: null }`; `name` of 200 characters | 201; `id_number` `''`, `gender` and `birth_date` `NULL`, name upper-cased |
| j | edit `{ idNumber: '0912345678' }` (no `name`) | 200, only `idNumber` changed, name kept (today) |

## R4 — Guardian body
WHEN `POST /api/guardians` or `PUT /api/guardians/:id` receives a body, the system SHALL validate it with
`validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation format and create or change
no guardian.

| Case | Body (otherwise valid) | Expected `error` / `path` |
|---|---|---|
| a | create: `name` missing, `null`, `5`, `''`, `'   '`; edit: `name` `null`, `''`, `'   '` | `'El nombre del representante es obligatorio'` / `name` |
| b | `name` of 201 characters | `'El nombre del representante no puede superar 200 caracteres'` |
| c | `idNumber` = `5`; of 21 characters | `'La cédula debe ser texto'` / `'La cédula no puede superar 20 caracteres'` |
| d | `phone` = `991234567` (number); of 21 characters | `'El teléfono debe ser texto'` / `'El teléfono no puede superar 20 caracteres'` |
| e | `email` = `5`; of 151 characters | `'El correo debe ser texto'` / `'El correo no puede superar 150 caracteres'` |
| f | edit `isActive` = `'true'` | `'isActive debe ser true o false'` |
| g | no JSON body | `BODY_NOT_OBJECT` |
| h | the dialog's body `{ name: 'luis', idNumber: '', phone: '0991234567', email: '' }` | 201 / 200, name `'LUIS'`, `whatsappLink` `'https://wa.me/593991234567'` (today) |
| i | edit `{ phone: null }` | 200, `phone` and `whatsappLink` `NULL` (today) |

## R5 — Enrollment list filters
WHEN `GET /api/enrollments` receives a query, the system SHALL validate it with `validate({ query })` and IF
a filter is malformed THEN SHALL answer 400 (`location: 'query'`) instead of ignoring it.

| Case | Request | Expected |
|---|---|---|
| a | `course_id=` `abc`, `0`, `-1`, `1.5` | 400 `'course_id debe ser un entero positivo'` (today ignored) |
| b | `academic_year_id=abc`; `student_id=0` | 400 `'academic_year_id debe ser un entero positivo'` / `'student_id debe ser un entero positivo'` |
| c | `course_ids=` `1,abc`, `abc`, `1,,2`, `0` | 400 `'course_ids inválidos'` |
| d | `course_id=<C>&academic_year_id=<Y>`; `course_ids=<C1>,<C2>&academic_year_id=<Y>`; `student_id=<S>` | 200, today's rows and roster numbers |
| e | `course_id=&course_ids=` (empty); no query | 200, every enrollment in the caller's scope (today) |

## R6 — Enrollment creation body
WHEN `POST /api/enrollments` receives a body, the system SHALL validate it with `validate({ body })` and IF it
is invalid THEN SHALL answer 400 in the validation format, create no enrollment and record no
`EnrollmentCreated` event.

| Case | Body (otherwise valid) | Expected `error` / `path` |
|---|---|---|
| a | `studentId` / `courseId` / `academicYearId` missing, `null`, `'5'`, `0`, `1.5` | `'studentId debe ser un entero positivo'` / `'courseId …'` / `'academicYearId …'` (same shape), `path` the field |
| b | `guardianId` = `'5'`, `0` | `'guardianId debe ser un entero positivo'` |
| c | `studentPhone` = `5`; of 21 characters | `'El teléfono del estudiante debe ser texto'` / `'El teléfono del estudiante no puede superar 20 caracteres'` |
| d | `studentEmail` = `5`; of 151 characters | `'El correo del estudiante debe ser texto'` / `'El correo del estudiante no puede superar 150 caracteres'` |
| e | no JSON body | `BODY_NOT_OBJECT` |
| f | the dialog's body `{ studentId, courseId, academicYearId }` (no `guardianId`); with `guardianId: <G>`; with `guardianId: null` | 201, today's row, one `EnrollmentCreated` event |
| g | `studentId: 99999999` (valid shape) | 404 `'Student not found'` (today) |

## R7 — Enrollment edit body
WHEN `PUT /api/enrollments/:id` receives a body, the system SHALL validate it with `validate({ body })` and IF
it is invalid THEN SHALL answer 400 in the validation format, change nothing and record no
`EnrollmentUpdated` event.

| Case | Body | Expected `error` / `path` |
|---|---|---|
| a | `guardianId` = `'5'`, `0`, `1.5` | `'guardianId debe ser un entero positivo'` |
| b | `studentPhone`/`studentEmail` as R6 c–d | R6's texts |
| c | `isActive` = `'false'`, `1`, `null` | `'isActive debe ser true o false'` |
| d | no JSON body | `BODY_NOT_OBJECT` |
| e | `{ guardianId: <G> }` (the dialog); `{ guardianId: null }`; `{}` | 200; guardian set / cleared (today); `{}` changes nothing and records no event (today) |
| f | invalid body (row a) on a withdrawn enrollment | 400 (shape first, S10) |

## R8 — Only declared fields reach the record
WHEN a student, guardian or enrollment body carries fields the schema does not declare, the system SHALL
strip them, so they never change the stored row nor any other row.

| Case | Request | Expected |
|---|---|---|
| a | `POST /api/students` `{ name: 'nuevo', id: <foreign student F>, institutionId: <other>, deletedAt: '2026-01-01', isActive: false }` | 201 with a **new** id in the caller's institution, active, not deleted; row F unchanged (name, institution, `deleted_at`) |
| b | `PUT /api/students/<S>` `{ name: 'x', id: <foreign student F>, institutionId: <other>, deletedAt: '2026-01-01' }` | 200; S renamed `'X'`, still in the caller's institution, not deleted; F unchanged |
| c | `POST /api/guardians` `{ name: 'g', id: <foreign guardian F>, institutionId: <other> }` | 201 new id in the caller's institution; F unchanged |
| d | `PUT /api/guardians/<G>` `{ whatsappLink: 'https://evil.test' }`; `{ institutionId: <other>, deletedAt: '2026-01-01' }` | 200; `whatsapp_link` unchanged; institution and `deleted_at` unchanged |
| e | `POST /api/enrollments` with `institutionId: <other>`, `createdByUserId: <other user>`, `id: <existing>` | 201 new row, caller's institution, `created_by_user_id` the caller (today) |

## R9 — Withdrawal creation body
WHEN `POST /api/student-withdrawals` receives a body, the system SHALL validate it with `validate({ body })`
and IF it is invalid THEN SHALL answer 400 in the validation format, write no withdrawal and record no event.

| Case | Body (otherwise valid) | Expected `error` / `path` |
|---|---|---|
| a | `enrollmentId` missing, `null`, `0`, `-1`, `'abc'`, `1.5` | `'La matrícula es obligatoria'` / `enrollmentId` (today 404, S9) |
| b | `reasonId` missing, `null`, `0`, `-1`, `'abc'`, `1.5` | `'El motivo del retiro es obligatorio'` (today) / `reasonId` |
| c | `withdrawalDate` = `'16-11-2026'`, `'2026/11/16'`, `'2026-13-01'`, `'2026-02-30'`, `'hoy'`, `20261116` | `'withdrawalDate debe tener formato YYYY-MM-DD'` (today) |
| d | `notes` of 1001 characters after trim, `42`, `{ a: 1 }` | `'Las observaciones no pueden superar 1000 caracteres'` (today) |
| e | `statsVisibility` = `'foo'`, `''`, `null`, `1` | `'statsVisibility inválido'` (today) |
| f | no JSON body | `BODY_NOT_OBJECT` |
| g | `notes: '  hola  '`; `notes: '   '`; `withdrawalDate` omitted or `null` | 201; notes `'hola'` / `NULL`; date = today (today's behavior) |
| h | `notes` of 1001 characters on enrollment `99999999` | 400 (shape first, S10) |

## R10 — Withdrawal visibility body
WHEN `PATCH /api/student-withdrawals/:id` receives a body, the system SHALL validate it with
`validate({ body })` and IF `statsVisibility` is missing or not one of `until_withdrawal`,
`until_quarter_start`, `whole_year` THEN SHALL answer 400 `'statsVisibility inválido'` (`path`
`statsVisibility`), change nothing and record no event.

| Case | Body | Expected |
|---|---|---|
| a | `{}`, `{ statsVisibility: 'foo' }`, `''`, `null` | 400 as above; stored value unchanged (today's text) |
| b | no JSON body | 400 `BODY_NOT_OBJECT` |
| c | `{ statsVisibility: 'foo' }` on a reverted withdrawal | 400 (shape first, S10; a valid body there keeps 409) |
| d | `{ statsVisibility: 'whole_year', reasonId: 999999, notes: 'x' }` | 200, only the visibility changed (today) |

## R11 — Withdrawal list and statistics filters
WHEN `GET /api/student-withdrawals` or `GET /api/student-withdrawals/stats` receives a query, the system SHALL
validate it with `validate({ query })` and IF any filter is malformed or sent empty THEN SHALL answer 400
`'Parámetros de consulta inválidos'` (today's text, `location: 'query'`, `path` the filter).

| Case | Request | Expected |
|---|---|---|
| a | list: `status=todo`, `status=`, `academic_year_id=0`/`abc`/`-1`, `course_id=0`/`abc`, `reason_id=0`/`abc`, `student_id=0`/`abc`, `date_from=not-a-date`/`2026-13-01`/`2026-02-30`, `date_to=2026-99-99` | 400 as above |
| b | stats: `academic_year_id=0`/`abc`, `course_id=-1`/`abc`, `reason_id=0`/`abc`/`-1`/`` (empty), `date_from=…` as a, `date_to=not-a-date`/`2026-99-99`/`` (empty) | 400 as above; the list answers the same for each |
| c | list with no query; `status=all`; `status=reverted&status=x` | 200, active by default / all / reverted (today) |
| d | stats `status=todo&student_id=abc` | 200 (not read by stats, today) |

## R12 — Student history range
WHEN `GET /api/student-history/:enrollmentId/summary` or `/timeline` receives `date_from` or `date_to`, the
system SHALL validate it with `validate({ query })` and IF it is not a real `YYYY-MM-DD` day THEN SHALL answer
400 `'date_from debe tener formato YYYY-MM-DD'` / `'date_to debe tener formato YYYY-MM-DD'`.

| Case | Request (both routes) | Expected |
|---|---|---|
| a | `date_from=2026-02-30`, `hoy`; `date_to=16/11/2026` | 400, `location: 'query'`, `path` the param (today a 500) |
| b | `date_from=`; no query | 200, the whole history (today) |
| c | `date_from=2026-06-05&date_to=2026-06-20` | 200, today's filtered sections/events |

## P1 — Database-dependent answers keep `{ error }`
These answers keep their status and text and gain no `issues`: 404 `'Student not found'`, `'Guardian not
found'`, `'Enrollment not found'`, `'Course not found'`, `'Academic year not found'`, `'Retiro no
encontrado'`; 400 `'La fecha de retiro no puede ser futura'`, `'La fecha de retiro debe estar dentro del año
lectivo'`, `'Motivo de retiro inválido'`; 409 `'La matrícula está retirada'`, `'El retiro ya fue revertido'`,
`'Solo se puede reincorporar en el año lectivo actual'`, the active-withdrawal 409, the two delete-conflict
texts of `enrollment.service` and `'Registro duplicado'` (duplicate enrollment).

## P2 — Valid requests keep their behavior
`timeout 900 bash tests/run.sh` and `timeout 900 bash tests/run-institutions.sh` pass with no test edited
beyond S11. This covers enrollment events, locking and delete-only-empty, roster numbering, withdrawn
hiding, withdrawals (create, revert, visibility, list, stats, record), student history and the student
name collation.

## Open questions for Ricardo
Each has a recommended default; the spec is written with the default.

- Q1: **Malformed ids in the withdrawal routes** (body `enrollmentId`, path `:id`, `:studentId`): 400 like
  the rest of the migration, or keep today's 404? **Recommended: 400** (S9; four existing test rows edited,
  S11; no UI can send them).
- Q2: **Sex (`gender`)**: any single character, or only `H`/`M`? **Recommended: any single character** (S4;
  local data already holds `'F'` and `'1'`, which a whitelist would refuse on the next edit of those
  students). An H/M select in the dialog is a frontend follow-up.
- Q3: **Cédula format** (students and guardians): only text ≤ 20, or a 10-digit Ecuadorian cédula?
  **Recommended: text ≤ 20, no format** (imports and passports store other shapes; a format check would
  block the edit of those students).
- Q4: **Guardian email and phone format**: validate the address (as users, feature 90) and digits only, or
  type and length only? **Recommended: type and length only** (S5; the dialog sends `''` and resends stored
  imported values on every student edit, and a refusal there happens after the student was already saved).
- Q5: **History range order**: refuse `date_from > date_to` with 400, or keep returning empty sections?
  **Recommended: keep** (S7; no UI sends it).
- Q6: **Empty withdrawal filters** (`reason_id=`): keep today's 400, or treat them as "not sent" like every
  other list? **Recommended: keep 400** (S7; asserted today, the frontend never sends one).
