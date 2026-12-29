# Requirements — Request validation with zod (academic catalog)

## Request (verbatim)
creo que ee una buena idea pasar todo a zod. Sí, crea las 5 con esa división, en este orden de números: Asistencia, Catálogo académico, Reportes y procesos, Usuarios y acceso, Estudiantes. Todas dependen de request_validation_zod_foundation. En cada spec, revisar qué mensajes de 400 lee el frontend.

Recorded description of the feature (verbatim, for context):

> Migrar la validación de params, query y body de estos controllers al middleware validate() con schemas
> zod en src/schemas/, siguiendo el patrón de request_validation_zod_foundation (feature 77). La spec debe
> revisar qué mensajes de 400 lee hoy el frontend en estos endpoints, porque el error pasa a ser
> { error, issues } con textos de zod, y preservar o coordinar los que se muestran al usuario.
> Controllers: academic-year, course, course-academic-year, quarter, institution.

Out of scope (recorded): migrating controllers of the other groups of the zod migration (features 89–91).

Decisions carried over from feature 87 (`request_validation_zod_attendance`), applied here unless an
assumption below says otherwise: validation rejects and never rewrites; ids in JSON bodies are strict JSON
integers ≥ 1 (no `z.coerce`); an empty query parameter is "not sent" and a repeated one uses its first
value; multer refusals keep `{ error, detail? }`; database-dependent checks stay in the services and keep
`{ error }` without `issues`; English messages that reach a user become Spanish and Spanish ones are kept
verbatim; validation runs after the permission check and before the service.

## Assumptions
- S1: Scope is every route of the five controllers that reads params, query or body (17 routes):
  `PUT`/`DELETE /api/academic-years/:id`, `POST /api/academic-years`; `POST /api/courses`,
  `PUT`/`DELETE /api/courses/:id`; `GET`/`POST /api/course-academic-year`, `PUT
  /api/course-academic-year/:id`; `GET`/`POST /api/quarters`, `PUT`/`DELETE /api/quarters/:id`; `POST
  /api/institutions`, `PUT`/`DELETE /api/institutions/:id`, `POST /api/institutions/:id/logo/upload`.
  `GET /api/academic-years`, `GET /api/courses` and `GET /api/institutions` read no input, so they get
  no schema (any query keeps being ignored), as `GET /api/citation-reasons` in feature 87.
- S2: **Rejects, never rewrites**: a valid value reaches the service as sent today. The only
  normalizations are the ones the services already do and keep doing: the quarter `name` is trimmed
  (today in `assertValidName`, now in the schema), and the course service keeps upper-casing `name`,
  `fullName`, `section` and `shift` (the schema accepts `shift` in any letter case, as today).
- S3: Database-dependent checks stay in the services and keep `{ error }` without `issues` (P3): quarter
  overlap, quarter outside the academic year, the merged date range of a quarter edit, academic-year dates
  that leave quarters out (409), no active academic year (404), duplicate institution name (409), every
  "not found" 404, and the owner locks/related-data checks of the delete routes.
- S4: Spanish validation messages kept **verbatim**: `'academic_year_id debe ser un entero positivo'`,
  `'El período debe tener fecha de inicio y fecha de fin.'` (with its final period), `'El nombre del
  período no puede estar vacío'`, `'El nombre del período no puede superar 60 caracteres'`,
  `'sequenceNumber debe ser un entero positivo'`, `'Jornada inválida'`, `'El color debe tener formato
  #RRGGBB'`, `'Logo requerido'`.
- S5: These controllers have **no English validation message** today. Their English texts are the 404s
  `'Academic year not found'`, `'Course not found'`, `'Assignment not found'`, `'Institution not found'`,
  which are database-dependent (S3), asserted by existing tests and never shown by the frontend on these
  screens; translating them is not part of this feature.
- S6: Validation runs after `requirePermission`/`requireSuperadmin` and before the service: a request
  without the grant still gets 403; an invalid request on an unknown record now gets 400 instead of 404.
- S7: Inputs that today reach the database unvalidated become 400s, including today's 500s: a missing
  course `name` (TypeError), a course `section` over 10 characters and an institution `name` over 200
  (column length errors whose Postgres text reaches the toast), a quarter date like `'2026-02-30'`
  (Postgres date error). `GET /api/quarters` changes in three ways: `academic_year_id=` (empty) now means
  "not sent" (today a 400); `12abc` and `1.5` are now 400 (today read as 12 and 1 by `parseInt`).
  `GET /api/course-academic-year` with `course_id=abc` or `0` is now 400 (today silently ignored).
- S8: Ids in JSON bodies (`courseId`, `academicYearId` of a course–year link) must be JSON integers ≥ 1;
  `"12"` is rejected. `sequenceNumber` keeps today's strict rule (JSON integer ≥ 1, `null` rejected).
  `isActive` must be a JSON boolean (today any value reaches TypeORM; Postgres stores `'yes'` as true).
- S9: **Unknown body fields are stripped** (conventions "Request Validation"). This closes a real hole:
  `PUT` of academic years, courses, course–year links and institutions does `Object.assign(entity,
  req.body)` today, so a body with `institutionId`, `courseId`, `deletedAt` or `logoUrl` rewrites those
  columns (e.g. moves a course to another institution). After this feature only the declared fields are
  written (R11). No frontend caller sends extra fields.
- S10: Required names (academic year, course, institution) reject missing, non-string, empty and
  whitespace-only values. Today `'   '` is saved (the dialogs only block `''`). They are not trimmed (S2).
- S11: **No new date-order rule** (start after end) for academic years or quarters: on `PUT` it needs the
  stored values (a database read), and the quarters dialog already blocks an inverted range. Candidate
  follow-up, not part of this migration.
- S12: Column-length limits are checked only where the database would answer 500 and the UI can reach it:
  course `section` ≤ 10 (`varchar(10)`, the dialog has no `maxlength`) and institution `name` ≤ 200
  (`varchar(200)`). Unbounded `varchar` fields (course `name`/`fullName`, academic-year `name`, `teacher`)
  get no limit. The quarter `name` limit (60) exists today and is kept.
- S13: Logo upload: multer's size and count refusals keep their answers (P1). The **file-type refusal
  answers 500 today** (its `fileFilter` error has no status, unlike the citation/justification ones); it
  becomes **400 with the same text and `{ error }` only** (no `issues`), one-line fix in the controller.
  `'Logo requerido'` moves to the validation format. The `:id` is validated before multer, so a bad id
  writes no file.
- S14: A `PUT` with no JSON body answers 400 `'El cuerpo de la solicitud debe ser un objeto JSON'` (today a
  200 no-op), same as feature 87. Every frontend caller sends a body.
- S15: `course-academic-year` has **no frontend caller**, so its changes have no UI impact. It is mounted
  at `/api/course-academic-year` (singular); `tests/academic-year-course-delete.test.ts` mounts the same
  router at `/api/course-academic-years` on its own app, which does not matter here.
- S16: Quarter `description` must be a JSON string or `null` (today `42` is stored as `'42'`); it is not
  trimmed (the dialog trims before sending).
- S17: Frontend audit result (table below): **no frontend change is required**. Messages the UI can show
  either keep their text or replace a raw Postgres text. Pre-existing, not required here: `activateYear`,
  `deactivateInstitution`, `updateInstitutionColor` and `uploadInstitutionLogo` have no `catch`.
- S18: **Existing tests: none needs editing.** No suite asserts a 400 text of these controllers, and every
  request they send passes the schemas (checked: `academic-year-course-delete`,
  `delete-only-empty-enrollments`, `course-section`, `withdrawal-reasons` R3 institution create,
  `upload-limit-errors` logo cases, `institutions-stats`). If the implementer finds one that cannot pass
  unedited, it stops and reports it (tasks T13).
- S19: **No controller of this domain is left half-migrated.** Controllers outside 87–91: only
  `bull-board.ts` (`POST /api/admin/queues-session` reads headers only, no params/query/body) and the
  `/health` route (no input), so neither needs a schema. `PUT /api/users/:id/courses` (course
  assignment) belongs to feature 90. The `X-Institution-Id` header is read by `institutionMiddleware`,
  outside `validate()` (headers are not a validation location), and is not changed here.

## Frontend 400 audit

Checked in `frontend/src/app` (every caller of these endpoints). The global `errorInterceptor` only reacts
to 401. "Reachable" means the UI can actually send a request that fails that check.

| Endpoint | Frontend caller(s) | What it shows on a 400 | 400 messages today → after | Reachable from UI | Frontend change |
|---|---|---|---|---|---|
| `GET /api/academic-years` | `academic-year-context.service`, `admin.component` | nothing (no query sent) | none → none (no schema) | no | none |
| `POST /api/academic-years` | `admin.component` `sendAcademicYearSave` | `err.error.error ?? 'Error al guardar'` | none (missing name is a 500) → R2 messages | yes: whitespace-only name (S10) | none |
| `PUT /api/academic-years/:id` | `admin.component` `sendAcademicYearSave` (same toast); `activateYear` `{ isActive: true }` (no catch) | toast as above; nothing on activate | none → R1/R2 messages; the 409 out-of-range answer unchanged | yes: whitespace-only name | none |
| `DELETE /api/academic-years/:id` | `admin.component` `deleteYear` (`superadminDeleteFailureMessage`) | backend text only on 403/409, a fixed text otherwise | only R1 | no (id from the loaded row) | none |
| `GET /api/courses` | `admin`, `absences`, `calendar`, `citations`, `dashboard`, `justifications`, `student-*`, export dialogs | nothing (no query sent) | none → none | no | none |
| `POST /api/courses`, `PUT /api/courses/:id` | `course-dialog` | `err.error.error ?? 'Error al guardar'` | `'Jornada inválida'` kept; section over 10 chars today a 500 with `value too long for type character varying(10)` → `'La sección no puede superar 10 caracteres'`; other R3 messages new | yes: long section, whitespace-only name; shift is a select | none (raw English text replaced) |
| `DELETE /api/courses/:id` | `admin.component` `deleteCourse` | as year delete | only R1 | no | none |
| `GET`/`POST /api/course-academic-year`, `PUT /api/course-academic-year/:id` | none | — | none → R4/R5 messages | no caller | none |
| `GET /api/quarters` | `quarter.service.getAll(academicYearId?)` from `quarter-context.service` (number from the selected year) and `admin.component` (no param) | admin: `err.error.error ?? 'Error al cargar los períodos'` | `'academic_year_id debe ser un entero positivo'` kept | no (number or nothing) | none |
| `POST /api/quarters`, `PUT /api/quarters/:id` | `quarters-dialog` `save` | `err.error.error ?? 'Error al guardar los períodos'` | `'El período debe tener fecha de inicio y fecha de fin.'` kept; name and `sequenceNumber` texts kept; date format text new | yes: a period without dates (the dialog does not require them); name rules are checked in the dialog first | none |
| `DELETE /api/quarters/:id` | `quarters-dialog` `save` | same toast | only R1 | no | none |
| `GET /api/institutions` | `institution-context.service` | nothing | none → none | no | none |
| `POST /api/institutions`, `PUT /api/institutions/:id` | `institution-dialog` (`{ name }`), `admin.component` `updateInstitutionColor` (`{ [field]: value }`, no catch) | dialog: `err.error.error ?? 'Error al guardar'`; color: nothing | `'El color debe tener formato #RRGGBB'` kept; name over 200 chars today a 500 with Postgres text → R9c; blank name new | yes: whitespace-only or very long name; color comes from a color input (`#rrggbb`, valid) | none |
| `DELETE /api/institutions/:id` | `admin.component` `deactivateInstitution` (no catch) | nothing | only R1 | no | none |
| `POST /api/institutions/:id/logo/upload` | `admin.component` `uploadInstitutionLogo` (no catch) | nothing (the success toast is skipped) | `'Logo requerido'` kept; file type 500 → 400 same text (S13); size/count unchanged | file type only if the user picks "all files" in the picker (`accept` filters images); empty file guarded by `files?.[0]` | none |

## R1 — Record ids in the path
WHEN a route of these five controllers has `:id`, the system SHALL validate it with
`validate({ params })` after the permission check and before the service (and, on the logo upload, before
multer writes any file), and IF it is not an integer ≥ 1 THEN SHALL answer 400 in the validation format.

| Case | Input | Expected |
|---|---|---|
| a | `PUT` (valid body) and `DELETE` on `/api/academic-years/abc`, `/0`, `/-3`, `/1.5`; same for `/api/courses/:id`, `/api/quarters/:id`, `/api/institutions/:id`; `PUT /api/course-academic-year/abc` | 400, `error` `'El id debe ser un entero positivo'`, `issues[0]` `{ location: 'params', path: 'id' }`; the rows are unchanged (not renamed, not deleted) |
| b | `POST /api/institutions/abc/logo/upload` with a valid PNG | 400, R1a message; no new file in `uploads/logos`; `logo_url` unchanged |
| c | a valid id that does not exist (`99999999`) with a valid body | today's 404 and text (`'Academic year not found'`, `'Course not found'`, `'Assignment not found'`, `'Trimestre no encontrado'`, `'Institution not found'`) |
| d | `DELETE /api/courses/abc` by a non-superadmin; `PUT /api/quarters/abc` by a role without `academic_years:update` | 403 (permission first, S6) |

## R2 — Academic year body
WHEN `POST /api/academic-years` or `PUT /api/academic-years/:id` receives a body, the system SHALL
validate it with `validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation format
and write nothing.

| Case | Body | Expected |
|---|---|---|
| a | `POST` with no body; `PUT` with no body (S14) | 400, `error` `'El cuerpo de la solicitud debe ser un objeto JSON'`, `path` `''` |
| b | `POST` with `name` missing, `null`, `42`, `''`, `'   '`; `PUT` with `name` `''`, `'   '`, `42` | 400, `error` `'El nombre del año lectivo es obligatorio'`, `path` `'name'` |
| c | `startDate` = `'2026/03/01'`, `'2026-02-30'`, `''`, `42` | 400, `error` `'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)'`, `path` `'startDate'` |
| d | `endDate` as in c | 400, `error` `'La fecha de fin debe ser una fecha válida (YYYY-MM-DD)'`, `path` `'endDate'` |
| e | `PUT` with `isActive` `'yes'` or `1` | 400, `error` `'isActive debe ser true o false'`, `path` `'isActive'` |
| f | `{ name, startDate: null, endDate: null }` on `POST` and `PUT` | 201/200, dates stored `null` (today) |
| g | any of a–e | `POST`: no academic year and no quarter created, the active year unchanged; `PUT`: the row unchanged |

## R3 — Course body
WHEN `POST /api/courses` or `PUT /api/courses/:id` receives a body, the system SHALL validate it with
`validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation format and write nothing.

| Case | Body | Expected |
|---|---|---|
| a | `POST` or `PUT` with no body | 400, R2a message |
| b | `POST` with `name` missing, `null`, `42`, `''`, `'   '`; `PUT` with `name` `''`, `'   '`, `42` | 400, `error` `'El nombre del curso es obligatorio'`, `path` `'name'` |
| c | `fullName: 42` | 400, `error` `'El nombre completo debe ser texto'`, `path` `'fullName'` |
| d | `section: 42` | 400, `error` `'La sección debe ser texto'`, `path` `'section'` |
| e | `section: 'ABCDEFGHIJK'` (11 characters) | 400, `error` `'La sección no puede superar 10 caracteres'`, `path` `'section'` |
| f | `shift` = `'NOCHE'`, `''`, `null`, `42` | 400, `error` `'Jornada inválida'` (today's text), `path` `'shift'` |
| g | `PUT` with `isActive: 'yes'` | 400, R2e message |
| h | `{ name: 'octavo', shift: 'vespertina', section: 'b' }` | 201, stored `OCTAVO`/`VESPERTINA`/`B` (today) |
| i | any of a–g | no course created; on `PUT` the row unchanged |

## R4 — Course–year link list filters
WHEN `GET /api/course-academic-year` receives query parameters, the system SHALL validate them with
`validate({ query })` and IF one is invalid THEN SHALL answer 400 in the validation format
(`location: 'query'`).

| Case | Query | Expected |
|---|---|---|
| a | `course_id` or `academic_year_id` = `abc`, `0`, `1.5` | 400, `error` `'<name> debe ser un entero positivo'`, `path` the parameter name |
| b | `course_id=&academic_year_id=` | 200, both ignored (today) |
| c | `course_id=<A>&course_id=<B>` | 200, only the links of course A |
| d | `course_id=<A>` | 200, only the links of course A (today) |

## R5 — Course–year link body
WHEN `POST /api/course-academic-year` or `PUT /api/course-academic-year/:id` receives a body, the system
SHALL validate it with `validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation
format and write nothing.

| Case | Body | Expected |
|---|---|---|
| a | no body | 400, R2a message |
| b | `courseId` missing, `null`, `"12"`, `0`, `1.5` | 400, `error` `'El curso es obligatorio'`, `path` `'courseId'` |
| c | `academicYearId` as in b | 400, `error` `'El año lectivo es obligatorio'`, `path` `'academicYearId'` |
| d | `teacher: 42` | 400, `error` `'El docente debe ser texto'`, `path` `'teacher'` |
| e | `PUT` with `isActive: 'yes'` | 400, R2e message |
| f | valid ids with `teacher: null` | 201, `teacher` stored `null` (today) |
| g | any of a–e | no link created; on `PUT` the row unchanged |

## R6 — Quarter list filter
WHEN `GET /api/quarters` receives `academic_year_id`, the system SHALL validate it with
`validate({ query })` and IF it is not an integer ≥ 1 THEN SHALL answer 400 in the validation format.

| Case | Query | Expected |
|---|---|---|
| a | `academic_year_id` = `abc`, `0`, `-1`, `1.5`, `12abc` | 400, `error` `'academic_year_id debe ser un entero positivo'` (today's text), `issues[0]` `{ location: 'query', path: 'academic_year_id' }` |
| b | `academic_year_id=` | 200, the quarters of the active year (S7; today 400) |
| c | `academic_year_id=<own>&academic_year_id=abc` | 200, the quarters of the own year (first value) |
| d | a valid id of another institution | 404 `'Academic year not found'` (today) |

## R7 — Quarter creation body
WHEN `POST /api/quarters` receives a body, the system SHALL validate it with `validate({ body })` and IF
it is invalid THEN SHALL answer 400 in the validation format and write nothing.

| Case | Body | Expected |
|---|---|---|
| a | no body | 400, R2a message |
| b | `startDate` or `endDate` missing or `null` | 400, `error` `'El período debe tener fecha de inicio y fecha de fin.'` (today's text), `path` the missing field |
| c | `startDate` = `'2026/03/01'`, `'2026-02-30'`, `''` | 400, R2c message, `path` `'startDate'` |
| d | `endDate` as in c | 400, R2d message, `path` `'endDate'` |
| e | `name` missing, `42`, `''`, `'   '` | 400, `error` `'El nombre del período no puede estar vacío'` (today's text), `path` `'name'` |
| f | `name` of 61 characters after trimming | 400, `error` `'El nombre del período no puede superar 60 caracteres'` (today's text) |
| g | `sequenceNumber` = `0`, `1.5`, `'2'`, `null` | 400, `error` `'sequenceNumber debe ser un entero positivo'` (today's text) |
| h | `description: 42` | 400, `error` `'La descripción debe ser texto'`, `path` `'description'` |
| i | `name: '  Bimestre A  '` with valid dates inside the active year | 201, stored name `'Bimestre A'` (today) |
| j | dates and name both missing | `error` is the period-dates message (today's order), `issues` has all three |
| k | any of a–h, j | no quarter created |

## R8 — Quarter edit body
WHEN `PUT /api/quarters/:id` receives a body, the system SHALL validate it with `validate({ body })` and
IF it is invalid THEN SHALL answer 400 in the validation format and change nothing.

| Case | Body | Expected |
|---|---|---|
| a | no body | 400, R2a message |
| b | `startDate: null` or `endDate: null` | 400, R7b message (today's text) |
| c | `startDate`/`endDate` as in R7c | 400, R2c/R2d message |
| d | `name` `''`, `'   '`, `42`; 61 characters | 400, R7e / R7f message |
| e | `sequenceNumber` as in R7g | 400, R7g message |
| f | `description: 42` | 400, R7h message |
| g | `description: null` | 200, description cleared (today) |
| h | any of a–f | name, dates, sequence and description unchanged |

## R9 — Institution body
WHEN `POST /api/institutions` or `PUT /api/institutions/:id` receives a body, the system SHALL validate it
with `validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation format and write
nothing.

| Case | Body | Expected |
|---|---|---|
| a | no body | 400, R2a message |
| b | `POST` with `name` missing, `null`, `42`, `''`, `'   '`; `PUT` with `name` `''`, `'   '` | 400, `error` `'El nombre de la institución es obligatorio'`, `path` `'name'` |
| c | `name` of 201 characters | 400, `error` `'El nombre de la institución no puede superar 200 caracteres'` |
| d | `primaryColor` or `secondaryColor` = `'rojo'`, `'#12345'`, `'#GGGGGG'`, `42` | 400, `error` `'El color debe tener formato #RRGGBB'` (today's text), `path` the field |
| e | `PUT` with `isActive: 'yes'` | 400, R2e message |
| f | `primaryColor: null` | 201/200, stored `null` (today) |
| g | `primaryColor: 'rojo'` and no `name` | `error` is the color message (today's order), `issues` has both |
| h | any of a–e, g | `POST`: no institution and no withdrawal reasons created; `PUT`: the row unchanged |

## R10 — Institution logo upload
WHEN `POST /api/institutions/:id/logo/upload` arrives, the system SHALL require one image file in the
`logo` field and SHALL refuse any other file type with 400.

| Case | Request | Expected |
|---|---|---|
| a | multipart with no `logo` part | 400, `error` `'Logo requerido'` (today's text), `issues[0]` `{ location: 'body', path: 'logo' }`; `logo_url` unchanged |
| b | a `text/plain` file in `logo` | 400 (today 500), `error` `'Solo se permiten imágenes JPG, PNG, WEBP o SVG'`, no `issues`; no new file in `uploads/logos`; `logo_url` unchanged |
| c | a PNG within the limit on an existing institution | 200, `logoUrl` starts with `/api/uploads/logos/` (today) |

## R11 — Only declared fields are written
WHEN a `PUT` of academic years, courses, course–year links or institutions carries fields outside its
schema, the system SHALL ignore them and write only the declared fields (S9).

| Case | Body | Expected |
|---|---|---|
| a | `PUT /api/academic-years/:id` `{ name: 'X', institutionId: <other> }` | 200; `name` updated, `institution_id` unchanged |
| b | `PUT /api/courses/:id` `{ name: 'x', institutionId: <other>, deletedAt: '2026-01-01' }` | 200; `institution_id` unchanged, `deleted_at` still `null` |
| c | `PUT /api/course-academic-year/:id` `{ teacher: 'T', courseId: <other course> }` | 200; `teacher` updated, `course_id` unchanged |
| d | `PUT /api/institutions/:id` `{ name: 'X', logoUrl: 'http://example.invalid/x.png' }` | 200; `logo_url` unchanged |

## P1 — Upload refusals keep their answers
The logo size and file-count refusals and the accepted upload answer exactly as today
(`tests/upload-limit-errors.test.ts` passes unedited).

## P2 — Valid requests keep their behavior
Every existing suite passes unedited: `tests/run.sh` (including `academic-year-course-delete`,
`delete-only-empty-enrollments`, `course-section`, `withdrawal-reasons`, `upload-limit-errors`) and
`tests/run-institutions.sh` (`institutions-stats`). This covers valid create/edit/delete, the delete
locks and related-data refusals, 403/404/409 answers on valid input, and the institution seeding.

## P3 — Database-dependent answers keep `{ error }`
These answers keep their status and text and gain no `issues`: quarter overlap (400 `'Las fechas se
solapan con …'`), quarter outside the academic year (400 `'Las fechas del trimestre deben estar dentro
del año lectivo (…)'`), `PUT /api/quarters/:id` `{ startDate }` on a quarter whose `endDate` is `null`
(400 `'El período debe tener fecha de inicio y fecha de fin.'`, from the merged range), and a duplicate
institution name (409 `'Registro duplicado'`).
