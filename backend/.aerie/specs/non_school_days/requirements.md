# Requirements — Non-school days per institution

Backend part of the "Días sin clases" line. It stores the days each institution has no classes
(decreed holidays, suspensions, short breaks) so the dashboard can compare periods by real school
days (frontend feature 109 `dashboard_period_comparison`) and so a new admin screen "Días sin clases"
(frontend `admin_non_school_days`) can list, add and delete them. The dashboard summary calculation
itself is not changed here (the frontend does it).

## Request (verbatim)
Prefiero la C para de una vez ir armando todo porque estamos en una gran refactorizacion / Si, la opcion C (pantalla de administración propia "Días sin clases") / B (rector, administrador e inspector general) / A (toda la institución)

Recorded description: "Registrar los días sin clases de cada institución (feriados decretados, vacaciones) para que el dashboard compare períodos por días hábiles reales (frontend feature 109 dashboard_period_comparison) y para la nueva pantalla de administración "Días sin clases" (frontend admin_non_school_days). Alcance: toda la institución (no por jornada ni por curso)."

Out of scope (recorded): non-school days per shift or per course; changes to the dashboard summary calculation.

## Assumptions
- S1: Scope is the whole institution: one row per (institution, date), no shift or course column (the request says "A (toda la institución)").
- S2: New permission resource `non-school-days` (kebab-case, like `withdrawal-reasons`). The migration seeds `can_read`, `can_create` and `can_delete` = TRUE, `can_update` = FALSE for the roles `rector`, `admin` ("administrador") and `inspector general`, plus `superadmin` (who passes every check anyway). No row for any other role (the request says "B (rector, administrador e inspector general)").
- S3: `GET` checks no permission flag: any authenticated user of the institution can list (the acceptance says "disponible para cualquier usuario autenticado de esa institución"). So unticking "read" for this resource in Permisos changes nothing; the frontend should only show create/delete for it.
- S4: There is no edit endpoint. To change a reason the user deletes the day and adds it again (the acceptance lists only GET, POST and DELETE).
- S5: **Replaced by Ricardo's decision of 2026-12-17 (see S8).** There is no fixed cap on the length of a POST range (the former 31-day cap is dropped): its only limit is the school period of S8.
- S6: **Weekends** (Ricardo's decision, 2026-12-17: kept; Saturdays are not covered for now): a POST range stores only Monday to Friday; Saturdays and Sundays inside it are left out silently, because they are already not school days (the same rule as the absence range, `El rango no contiene días hábiles`). A request whose range has no weekday answers 400.
- S7: **Dates already registered**: inside a range, dates the institution already has (not deleted) are skipped and reported back (`skipped`, `skippedDates`); the other dates are created and keep their own reason. When every weekday of the request is already registered nothing is created and the answer is 409. The existing rows are never overwritten. Ricardo can change this to "reject the whole range".
- S8: **School period** (Ricardo's decision, 2026-12-17; replaces the former S5 and S8): every date of a POST (the single day, or every day from `dateFrom` to `dateTo`) must fall inside the school period of one academic year of the institution, any year, not only the active one (Ricardo: "prefiero contra cualquier año"). A year's school period runs from `MIN(start_date)` to `MAX(end_date)` of its quarters that are not deleted, so breaks between quarters are inside it and accepted. A range partly or fully outside every period, or spanning two academic years, answers 400 and stores nothing. A year with no non-deleted dated quarters has no period. The academic year's own `start_date`/`end_date` columns are not used.
- S9: Delete is a soft delete (`deleted_at` + `is_active`, the project rule), and records who deleted it (`deleted_by`). A deleted date can be registered again.
- S10: **No domain events** (Ricardo's decision, 2026-12-17: kept). Like the other admin catalogs (`withdrawal-reasons`, `citation-reasons`, quarters), these mutations write no `domain_events` row; the row itself keeps who created it and when, and who deleted it and when. Audit events are tracked as separate backend feature 100 `non_school_days_domain_events`, which depends on this one.
- S11: `GET` requires both `date_from` and `date_to` and accepts at most **366 calendar days** between them, so a request cannot read the whole table (Ricardo's decision, 2026-12-17: kept as is). This limit is only on reading; it says nothing about how many days can be loaded. The list is ordered by date ascending.
- S12: The module key `admin:non-school-days` is added to the module whitelist so an admin can grant the new screen per user, following `admin:withdrawal-reasons`. The migration grants it to nobody: the admin turns it on per user, as with the other admin sub-modules.
- S13: `reason` is required, trimmed, 1 to 150 characters. Body fields are camelCase (`dateFrom`, `dateTo`, `reason`) like `POST /api/absences`; query params are snake_case (`date_from`, `date_to`) like `GET /api/absences`.
- S14: The next migration number is 41 (`postgres/` ends at `40_domain_events_login_rate_limited.sql`).
- S15: **Deleted academic year** (Ricardo's decision, 2026-12-17): a soft-deleted academic year (`academic_years.deleted_at` set) never gives a period, even if it still had live quarters. A year cannot be deleted while any of its live quarters has data (a start date, an end date or a description); the code already refuses it (`academic-year.service.remove` → `assertOwnerHasNoRelatedData`, 409) and takes the untouched quarters along (`softDeleteUntouchedQuarters`). That stays as it is and is guarded by P2. Non-school days do **not** count as related data: they never block a year delete (S16 cleans them instead).
- S16: **Days left outside every period** (Ricardo's decision, 2026-12-17, option A): when a quarter is deleted (`DELETE /api/quarters/:id`) or an academic year is deleted (`DELETE /api/academic-years/:id`), the same transaction soft-deletes (`deleted_at`, `is_active` = false, `deleted_by` = the deleting user) every live non-school day of that institution that is no longer inside the school period of ANY non-deleted year of the institution. Days still inside some period are not touched. When a quarter's dates **change** (`PUT /api/quarters/:id`), nothing happens to the non-school days, even if a day ends up outside every period: a holiday is not tied to a quarter (R14).
- S17: Order of the POST checks (Ricardo's decision, 2026-12-17: kept): body validation (R8), then the school period on the whole `dateFrom..dateTo` (R13), then weekdays (R6), then already-registered dates (R7). So a weekend-only range outside every period answers the R13 message. The frontend will limit its date picker to the school period (noted on frontend feature 116); nothing more is needed here.
- S18: A consequence of S15 + S16 the author worked out: a year that can be deleted has only undated quarters, so it has no period of its own when it is deleted. The year-delete cleanup therefore only removes days that were already outside every period, i.e. days left outside earlier by a quarter date change. Likewise, any quarter delete removes such days of the institution, not only the days of that quarter's year (the rule is "outside ANY period", S16).
- S19: The cleanup is not tied to a quarter id: it recomputes the institution's periods after the delete and compares each live day against them. A POST that runs at the same time as a quarter or year delete is ordered against it by a lock (design.md), so a day cannot be added against a period that the delete is removing.

## R1 — Non-school days table
The system SHALL provide migration `postgres/41_non_school_days.sql` that creates `non_school_days` and can be applied any number of times without error.

| Case | Check | Expected |
|---|---|---|
| a | columns after migration | `id` serial PK; `institution_id` integer NOT NULL → `institutions(id)`; `date` date NOT NULL; `reason` varchar(150) NOT NULL; `created_by` integer NULL → `users(id)`; `created_at` timestamptz NOT NULL default now(); `updated_at` timestamptz NOT NULL default now(); `is_active` boolean NOT NULL default true; `deleted_at` timestamptz NULL; `deleted_by` integer NULL → `users(id)` |
| b | insert two non-deleted rows with the same institution and date | the second insert fails with a unique violation |
| c | insert a date whose only row in that institution is soft-deleted | succeeds |
| d | insert the same date in two different institutions | both succeed |
| e | apply the migration file twice in a row | no error on the second run, same columns and permission rows |

## R2 — Initial permissions of the new resource
WHEN migration 41 is applied, the system SHALL insert one `role_permissions` row with resource `non-school-days` per role below, without changing a row that already exists for that role and resource.

| Case | Role | Expected flags (read, create, update, delete) |
|---|---|---|
| a | `rector` | true, true, false, true |
| b | `admin` | true, true, false, true |
| c | `inspector general` | true, true, false, true |
| d | `superadmin` | true, true, false, true |
| e | any other role (`inspector de apoyo`, `teacher`, ...) | no row |
| f | a row for `rector` + `non-school-days` already exists with other flags before the migration runs | its flags stay as they were |

## R3 — List non-school days between two dates
WHEN an authenticated user calls `GET /api/non-school-days?date_from=<d1>&date_to=<d2>`, the system SHALL answer 200 with the institution's non-deleted days whose date is between `d1` and `d2` inclusive, ordered by date ascending, each as `{ id, date, reason, createdBy, createdByName, createdAt }` with `date` as `YYYY-MM-DD`.

| Case | Setup / input | Expected |
|---|---|---|
| a | user with role `teacher` (no `non-school-days` row), days on 2026-03-02, 2026-03-04, 2026-04-01; range 2026-03-01..2026-03-31 | 200, the two March days in date order, `date` exactly `'2026-03-02'` and `'2026-03-04'` |
| b | a day on exactly `date_from` and one on exactly `date_to` | both are listed |
| c | a soft-deleted day inside the range | not listed |
| d | `createdBy`/`createdByName` | the id and `full_name` of the user who created it |
| e | no day in the range | 200, `[]` |

## R4 — List query validation
IF the `GET` query is invalid THEN the system SHALL answer 400 with `{ error, issues }` and read nothing.

| Case | Query | Expected `error` |
|---|---|---|
| a | `date_from` missing or empty | `date_from es obligatorio` |
| b | `date_to` missing or empty | `date_to es obligatorio` |
| c | `date_from=2026-02-30` or `date_from=03/01/2026` | `date_from debe tener formato YYYY-MM-DD` |
| d | `date_to` not a real calendar day | `date_to debe tener formato YYYY-MM-DD` |
| e | `date_from` after `date_to` | `date_from debe ser anterior o igual a date_to` |
| f | more than 366 calendar days including both ends (2026-01-01..2027-01-02) | `El rango de consulta no puede superar 366 días` |
| g | exactly 366 days (2026-01-01..2027-01-01) | 200 |

## R5 — Add one day or a range
WHEN a user with `non-school-days` create permission calls `POST /api/non-school-days` with `{ dateFrom, dateTo?, reason }` whose days lie inside one school period (R13), the system SHALL store one row per weekday from `dateFrom` to `dateTo` inclusive (`dateTo` omitted = the single day `dateFrom`), each with that reason (trimmed), the caller as `created_by` and the request's institution, and SHALL answer 201 with `{ created, skipped, skippedDates }`.

| Case | Body | Expected |
|---|---|---|
| a | `{ dateFrom: '2026-03-04', reason: 'Feriado de Carnaval' }` (Wednesday) | 201 `{ created: 1, skipped: 0, skippedDates: [] }`; one row 2026-03-04 with that reason |
| b | `{ dateFrom: '2026-03-02', dateTo: '2026-03-06', reason: '  Vacaciones  ' }` (Mon–Fri) | 201 `created: 5`; 5 rows, reason stored as `Vacaciones` |
| c | `dateFrom` = `dateTo` | same as omitting `dateTo` |
| d | `created_by` of the new rows | the caller's user id |
| e | superadmin with `X-Institution-Id: <A>` | rows stored under institution A |

## R6 — Weekends are left out
WHEN a `POST` range contains Saturdays or Sundays, the system SHALL store none of them; IF the range contains no Monday-to-Friday day THEN the system SHALL answer 400 `El rango no contiene días hábiles` and store nothing.

| Case | Body range | Expected |
|---|---|---|
| a | Fri 2026-03-06 .. Mon 2026-03-09 | 201 `created: 2`; rows only for 03-06 and 03-09 |
| b | single day Sat 2026-03-07 | 400 `El rango no contiene días hábiles`; no row |
| c | Sat 2026-03-07 .. Sun 2026-03-08 | 400 `El rango no contiene días hábiles`; no row |
| d | weekend days are not counted in `skipped` | Fri..Mon with nothing registered gives `skipped: 0` |

## R7 — Dates already registered
WHEN a `POST` includes weekdays the institution already has as non-deleted non-school days, the system SHALL keep those rows unchanged, create the remaining weekdays, and report the existing ones; IF every weekday of the request is already registered THEN the system SHALL answer 409 `Todas las fechas ya están registradas como días sin clases` and create nothing.

| Case | Setup / body | Expected |
|---|---|---|
| a | 03-04 exists with reason `Paro`; POST 03-02..03-06 reason `Vacaciones` | 201 `{ created: 4, skipped: 1, skippedDates: ['2026-03-04'] }`; the 03-04 row still has reason `Paro`, same id and `created_by` |
| b | 03-04 exists; POST single day 03-04 | 409 with that message; still one row for 03-04 |
| c | 03-02..03-06 all exist; POST 03-02..03-08 | 409; no new row |
| d | 03-04 exists only soft-deleted; POST 03-04 | 201 `created: 1`; a new non-deleted row |
| e | 03-04 exists in another institution only; POST 03-04 | 201 `created: 1` |
| f | two concurrent POSTs with the same single day | one answers 201, the other 409; exactly one non-deleted row |

## R8 — Add request validation
IF the `POST` body is invalid THEN the system SHALL answer 400 with `{ error, issues }` and store nothing.

| Case | Body | Expected `error` |
|---|---|---|
| a | not a JSON object (array, string) | `El cuerpo de la solicitud debe ser un objeto JSON` |
| b | `dateFrom` missing or not a real calendar day (`2026-02-30`) | `La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)` |
| c | `dateTo` present but not a real calendar day | `La fecha de fin debe ser una fecha válida (YYYY-MM-DD)` |
| d | `dateFrom` after `dateTo` | `La fecha de inicio debe ser anterior o igual a la fecha de fin` |
| e | `reason` missing, not a string, empty or only spaces | `El motivo es obligatorio` |
| f | `reason` longer than 150 characters after trimming | `El motivo no puede superar 150 caracteres` |

## R9 — Delete a non-school day
WHEN a user with `non-school-days` delete permission calls `DELETE /api/non-school-days/:id` for a non-deleted day of the request's institution, the system SHALL soft-delete it (`deleted_at` = now, `is_active` = false, `deleted_by` = the caller) and answer 204; IF the id does not name such a day THEN the system SHALL answer 404 `Día sin clases no encontrado` and change nothing.

| Case | Target | Expected |
|---|---|---|
| a | existing day of the institution | 204; row still in the table with `deleted_at` set, `is_active` false, `deleted_by` = caller; no longer listed by GET |
| b | id of a day already deleted | 404 |
| c | id that does not exist | 404 |
| d | id of a day of another institution | 404; that row unchanged |
| e | id `abc` or `0` | 400 `El id debe ser un entero positivo` |

## R10 — Write permissions
IF the caller lacks the needed flag on `non-school-days` THEN the system SHALL answer 403 and change nothing; `superadmin` SHALL always pass.

| Case | Caller | Request | Expected |
|---|---|---|---|
| a | `teacher` (no row) | POST | 403; no row created |
| b | `teacher` (no row) | DELETE an existing day | 403; row not deleted |
| c | `rector` after migration 41 | POST, DELETE | 201, 204 |
| d | `inspector general` after migration 41 | POST, DELETE | 201, 204 |
| e | `admin` after migration 41 | POST, DELETE | 201, 204 |
| f | test role with only `can_create` | DELETE | 403 |
| g | `superadmin` with `X-Institution-Id` | POST, DELETE | 201, 204 |

## R11 — Institution scope
The system SHALL read and write non-school days only for the request's institution (`req.institutionId`): the user's own institution, or the `X-Institution-Id` institution for a superadmin.

| Case | Setup | Expected |
|---|---|---|
| a | days in institutions A and B; user of A lists a range covering both | only A's days |
| b | user of A sends `X-Institution-Id: <B>` on GET and POST | the header is ignored: A's days listed, rows created under A |
| c | superadmin with `X-Institution-Id: <B>` lists | only B's days |
| d | superadmin without `X-Institution-Id` on GET, POST or DELETE | 400 `Selecciona una institución`; nothing written |
| e | no `Authorization` header | 401 |

## R12 — Module key for the admin screen
The system SHALL accept `admin:non-school-days` as a module key in `PUT /api/users/:id/modules` and store it like any other key.

| Case | Body | Expected |
|---|---|---|
| a | `{ moduleKeys: ['admin', 'admin:non-school-days'] }` | 200; `user_modules` has both rows for that user |
| b | `{ moduleKeys: ['admin:non-school-day'] }` (typo) | 400; no row stored (existing whitelist behaviour) |

## R13 — Dates inside a school period
IF any day from `dateFrom` to `dateTo` of a `POST` lies outside the school period of every single academic year of the request's institution THEN the system SHALL answer 400 `Las fechas deben estar dentro del período escolar de un mismo año lectivo (del inicio del primer trimestre al fin del último)` and store nothing. A year's school period is `MIN(start_date)`..`MAX(end_date)` of its non-deleted quarters; a soft-deleted year, or a year with no non-deleted quarter, has none.

Fixture, shared by the whole test file (institution A unless said otherwise; every March 2026 date used by R5–R11 lies inside AY1): active year AY1 with quarters 2026-02-02..2026-04-30, 2026-05-11..2026-07-31, 2026-08-10..2026-11-27; non-active year AY0 with quarters 2025-02-03..2025-05-30, 2025-06-09..2025-09-26, 2025-10-06..2026-01-30; year AYN with `start_date` 2029-01-01, `end_date` 2029-12-31 and every quarter soft-deleted; soft-deleted year AYD with live quarters 2030-02-04..2030-11-29; institution B with a year whose quarters span 2028-02-07..2028-11-24.

| Case | Body range | Expected |
|---|---|---|
| a | inside the active year: 2026-03-02..2026-03-06 | 201 `created: 5` |
| b | inside a non-active year: 2025-06-09..2025-06-13 | 201 `created: 5`, rows under A |
| c | whole AY1 period at once, 2026-02-02..2026-11-27 (far over 31 days) | 201; one row per weekday of that span |
| d | in a break between quarters: 2026-05-04..2026-05-08 | 201 `created: 5` |
| e | bounds: single day 2026-02-02 and single day 2026-11-27 | 201 each |
| f | one day outside: single day 2026-11-30, and range 2026-11-23..2026-11-30 | 400 with the message; no row (not even 11-23..11-27) |
| g | outside every year: single day 2027-03-03 | 400; no row |
| h | crossing a year boundary: 2026-01-26..2026-02-06 (inside AY0 then AY1) | 400; no row |
| i | year without quarters: single day 2029-03-07 | 400; no row |
| j | soft-deleted year: single day 2030-03-06 | 400; no row |
| k | another institution's year: user of A, single day 2028-03-08 | 400; no row in A or B |
| l | same day 2028-03-08 posted by superadmin with `X-Institution-Id: <B>` | 201, row under B |
| m | weekend-only range outside every period: Sat 2027-03-06..Sun 2027-03-07 | 400 with the R13 message (S17) |

## R14 — Days outside every period are removed when a quarter or a year is deleted
WHEN a quarter (`DELETE /api/quarters/:id`) or an academic year (`DELETE /api/academic-years/:id`) of an institution is deleted, the system SHALL, in the same transaction, soft-delete every live non-school day of that institution whose date lies outside the school period of every non-deleted academic year of the institution (`deleted_at` set, `is_active` = false, `deleted_by` = the deleting user, `updated_at` = now), and SHALL leave every other row unchanged. WHEN a quarter's dates are changed (`PUT /api/quarters/:id`), the system SHALL leave every non-school day unchanged.

Fixture, rebuilt for each case (institution C, separate from the R13 fixture; the caller is a superadmin with `X-Institution-Id: <C>` unless said otherwise): active year CY1 with quarters Q1 2026-02-02..2026-04-30, Q2 2026-05-11..2026-07-31, Q3 2026-08-10..2026-11-27; non-active year CY0 with quarters 2025-02-03..2025-05-30, 2025-06-09..2025-09-26, 2025-10-06..2026-01-30; live non-school days of C on 2025-06-11 (CY0), 2026-03-04 (Q1), 2026-05-06 (break Q1–Q2), 2026-06-10 (Q2) and 2026-09-09 (Q3). "Kept" means the row is unchanged (`deleted_at` null, same `reason`, `created_by`, `updated_at`).

| Case | Action | Expected |
|---|---|---|
| a | delete Q2 (a middle quarter) | 204; every day kept (CY1 still runs 2026-02-02..2026-11-27) |
| b | delete Q3 (the year's last quarter) | 204; 2026-09-09 soft-deleted with `deleted_by` = caller and `is_active` false; 2026-06-10, 2026-05-06, 2026-03-04 and 2025-06-11 kept (CY1 now ends 2026-07-31) |
| c | delete Q1, Q2 and Q3 one after another | each 204; after the last one every CY1 day (2026-03-04, 2026-05-06, 2026-06-10, 2026-09-09) is soft-deleted; 2025-06-11 kept (still inside CY0) |
| d | an already soft-deleted day of C on 2026-09-10, then delete Q3 | that row keeps its original `deleted_at` and `deleted_by` |
| e | institution A has a live day stored by SQL on 2031-03-05, outside every period of A; delete Q3 of C | the A row is kept |
| f | year delete: C also has a year CYX with its three untouched seeded quarters, and a live day of C stored by SQL on 2027-03-03 (outside every period, as if left by a quarter date change); `DELETE /api/academic-years/<CYX>` | 204; the 2027-03-03 day soft-deleted with `deleted_by` = caller; every fixture day kept |
| g | quarter date change: `PUT /api/quarters/<Q3>` with `endDate: '2026-10-30'`, after adding a day on 2026-11-20 | 200; 2026-11-20 and 2026-09-09 kept and still listed by GET |
| h | delete refused: `DELETE /api/quarters/<id of a quarter of institution A>` from C (404), and the P2 refused year delete (409) with a day on 2027-03-03 present as in f | no non-school day row of any institution changes |
| i | a non-school day removed by b | no longer listed by GET; `POST` of the same date answers 400 (R13: outside every period) |

## P2 — A year whose quarters have data is not deleted
`DELETE /api/academic-years/:id` of a year with a live quarter that has a start date, an end date or a description still answers 409 `El año lectivo tiene datos relacionados (trimestres): no se puede borrar` and changes nothing; a successful delete of a year with only untouched quarters still leaves no live quarter of that year (existing behaviour, S15; test only).

## P1 — Absence range keeps skipping weekends
`POST /api/absences` with a Friday-to-Monday range still creates absences only for Friday and Monday, and a weekend-only range still answers 400 `El rango no contiene días hábiles` (existing behaviour; test only, it guards the move of the weekday helper).
