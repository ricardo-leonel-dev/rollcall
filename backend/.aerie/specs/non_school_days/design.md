# Design — Non-school days per institution

Follows `docs/architecture.md` (thin controller, function-module service, zod schema, soft delete,
errors thrown with `status`) and `docs/conventions.md` (naming, request validation, tests). Only the
choices made inside those rules are explained here.

## Files

| File | Change |
|---|---|
| `../postgres/41_non_school_days.sql` | New migration: table, partial unique index, `role_permissions` seed (R1, R2) |
| `src/entities/NonSchoolDay.ts` | New entity for table `non_school_days` (one entity per table); registered in `src/data-source.ts` `entities` |
| `src/data-source.ts` | Add `NonSchoolDay` to the `entities` list |
| `src/schemas/non-school-day.schema.ts` | New: `nonSchoolDayListQuery`, `nonSchoolDayCreate` and their inferred types (R4, R8) |
| `src/services/business-days.ts` | New: `businessDaysInRange(dateFrom, dateTo): string[]` moved here unchanged from `absence.service.ts` (R6, P1) |
| `src/services/absence.service.ts` | Import `businessDaysInRange` from `./business-days` instead of the private copy (P1) |
| `src/services/non-school-day.service.ts` | New: `findAll`, `create`, `remove`, private `assertInsideSchoolPeriod`, exported `softDeleteDaysOutsideSchoolPeriods` (R3, R5–R7, R9, R11, R13, R14) |
| `src/services/quarter.service.ts` | `remove(institutionId, id, userId)`: runs in a transaction and calls `softDeleteDaysOutsideSchoolPeriods` after the quarter's soft delete (R14). `update` is not changed (R14 g) |
| `src/services/academic-year.service.ts` | `remove(institutionId, id, userId)`: calls `softDeleteDaysOutsideSchoolPeriods` inside the existing transaction, after the year's soft delete (R14 f). The lock / related-data check / untouched-quarter steps are not changed (P2) |
| `src/controllers/quarter.controller.ts` | DELETE passes `req.user!.id` to `svc.remove` (R14) |
| `src/controllers/academic-year.controller.ts` | DELETE passes `req.user!.id` to `svc.remove` (R14) |
| `src/controllers/non-school-day.controller.ts` | New router, `const R = 'non-school-days'` (R3, R5, R9, R10, R11) |
| `src/routes/index.ts` | `router.use('/non-school-days', nonSchoolDayRouter);` |
| `src/schemas/user.schema.ts` | Add `'admin:non-school-days'` to `MODULE_KEYS` after `'admin:citation-reasons'` (R12) |
| `tests/non-school-days.test.ts` | New test file, added to **both** lists in `tests/run.sh` |
| `tests/run.sh` | Add the new file to the `tsc` list and the `node --test` list |

### Surfaces and the migration path

`log-out` rejects paths outside the project root (`../postgres/...`) in `--changes`. So the
surfaces (`set-surfaces`) and `prepare-close --changes` list only files under `backend/`; the
migration `postgres/41_non_school_days.sql` is named in the `--closure` text instead (the existing workaround for
migrations). The implementer still creates it and the tests apply it.

## Migration `41_non_school_days.sql`

```sql
SET search_path TO attendance, public;
BEGIN;
CREATE TABLE IF NOT EXISTS non_school_days (
    id              SERIAL PRIMARY KEY,
    institution_id  INTEGER NOT NULL REFERENCES institutions(id),
    date            DATE NOT NULL,
    reason          VARCHAR(150) NOT NULL,
    created_by      INTEGER REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    deleted_at      TIMESTAMPTZ,
    deleted_by      INTEGER REFERENCES users(id)
);
-- One live row per institution and date; a deleted date can be entered again.
CREATE UNIQUE INDEX IF NOT EXISTS uq_non_school_days_institution_date
    ON non_school_days(institution_id, date) WHERE deleted_at IS NULL;
INSERT INTO role_permissions (role_id, resource, can_read, can_create, can_update, can_delete)
SELECT id, 'non-school-days', TRUE, TRUE, FALSE, TRUE
FROM roles
WHERE name IN ('rector', 'admin', 'inspector general', 'superadmin')
ON CONFLICT (role_id, resource) DO NOTHING;
COMMIT;
```

The partial unique index also serves the GET (`institution_id = $1 AND date BETWEEN ... AND
deleted_at IS NULL`), so no extra index. Role names match the normalized names of migration 37
(lower-case, `inspector general` with a space). Comments in the SQL are in Spanish like the other
migrations.

## API

All routes go through `authMiddleware` + `institutionMiddleware` (mounted in `routes/index.ts`) and
`router.use(requireInstitution)` (400 `Selecciona una institución` for a superadmin without the header).

```ts
router.get('/',       validate({ query: nonSchoolDayListQuery }), handler -> svc.findAll(req.institutionId!, query));
router.post('/',      requirePermission(R, 'create'), validate({ body: nonSchoolDayCreate }), handler -> 201 svc.create(req.institutionId!, body, req.user!.id));
router.delete('/:id', requirePermission(R, 'delete'), validate({ params: idParams }), handler -> svc.remove(req.institutionId!, id, req.user!.id); 204);
```

GET has no `requirePermission` (S3).

### Schemas (`src/schemas/non-school-day.schema.ts`)

- `nonSchoolDayListQuery`: `date_from: requiredQueryDate('date_from', 'date_from es obligatorio')`,
  `date_to: requiredQueryDate('date_to', 'date_to es obligatorio')`, then `.superRefine` for
  `date_from <= date_to` (`date_from debe ser anterior o igual a date_to`, path `date_from`) and the
  366-day span (`El rango de consulta no puede superar 366 días`, path `date_to`). The span is
  `daysBetween(from, to) + 1` computed with `Date.UTC`, never with local time.
- `nonSchoolDayCreate`: `z.object({ dateFrom: calendarDate(START_DATE_INVALID), dateTo:
  calendarDate(END_DATE_INVALID).optional(), reason }, { error: BODY_NOT_OBJECT })`, with
  `reason = z.string({ error: REASON_REQUIRED }).trim().min(1, { error: REASON_REQUIRED }).max(150,
  { error: 'El motivo no puede superar 150 caracteres' })`. A `.transform` sets `dateTo = dateTo ??
  dateFrom`; `.superRefine` adds the order check (`La fecha de inicio debe ser anterior o igual a la
  fecha de fin`, path `dateTo`, same text as the absence schema), run only when both dates parsed.
  There is no length cap on the range (S5): the school period (R13) is checked in the service,
  because it needs the database.
- Inferred types: `NonSchoolDayListQuery`, `NonSchoolDayCreate` (output type: `dateTo: string`).

### Service (`src/services/non-school-day.service.ts`)

```ts
export interface NonSchoolDayRow { id: number; date: string; reason: string; createdBy: number | null; createdByName: string | null; createdAt: Date; }
export async function findAll(institutionId: number, query: NonSchoolDayListQuery): Promise<NonSchoolDayRow[]>;
export async function create(institutionId: number, data: NonSchoolDayCreate, userId: number): Promise<{ created: number; skipped: number; skippedDates: string[] }>;
export async function remove(institutionId: number, id: number, userId: number): Promise<void>;
```

- `findAll`: one raw query, `n.date::text AS date` (never a JS `Date`: the pg driver would shift a
  DATE through the server's time zone), `LEFT JOIN users u ON u.id = n.created_by` for
  `u.full_name AS "createdByName"`, `WHERE n.institution_id = $1 AND n.deleted_at IS NULL AND n.date
  BETWEEN $2 AND $3 ORDER BY n.date ASC`.
- `create`: runs in `AppDataSource.transaction(async (em) => ...)`.
  1. Lock the institution's live quarters of its non-deleted years, in id order (S19):
     ```sql
     SELECT q.id FROM quarters q
     JOIN academic_years ay ON ay.id = q.academic_year_id
     WHERE ay.institution_id = $1 AND ay.deleted_at IS NULL AND q.deleted_at IS NULL
     ORDER BY q.id FOR SHARE OF q
     ```
     Then `await assertInsideSchoolPeriod(em, institutionId, data.dateFrom, data.dateTo)` (R13, below).
  2. `days = businessDaysInRange(data.dateFrom, data.dateTo)`; empty → throw 400 `El rango no
     contiene días hábiles` (R6).
  3. One statement, no read before it:
     ```sql
     INSERT INTO non_school_days (institution_id, date, reason, created_by)
     SELECT $1, d::date, $3, $4 FROM unnest($2::text[]) AS d
     ON CONFLICT (institution_id, date) WHERE deleted_at IS NULL DO NOTHING
     RETURNING date::text AS date
     ```
     The conflict target names the partial index's predicate, so Postgres infers it.
  4. `skippedDates = days` not in the returned dates (in date order); `created = returned.length`.
     `created === 0` → throw 409 `Todas las fechas ya están registradas como días sin clases` (R7).
  Because the insert-or-skip is a single statement against the unique index, two concurrent POSTs for
  the same date cannot both create it (R7 f): the second waits on the index entry and then skips.
  Two POSTs share the `FOR SHARE` locks, so they never wait on each other there. A quarter or year
  delete needs a row lock on a quarter (the quarter's `UPDATE`, or `lockYearQuarters`), so it waits
  for a POST in flight and its cleanup then sees the new days; a POST that starts after the delete
  waits on the lock and then reads the periods without the deleted quarter. Both sides lock quarters
  in id order, so they cannot deadlock on them.
- `assertInsideSchoolPeriod(em, institutionId, dateFrom, dateTo)` (not exported): one query; no row →
  throw 400 `Las fechas deben estar dentro del período escolar de un mismo año lectivo (del inicio
  del primer trimestre al fin del último)`.
  ```sql
  SELECT 1
  FROM academic_years ay
  JOIN quarters q ON q.academic_year_id = ay.id AND q.deleted_at IS NULL
  WHERE ay.institution_id = $1 AND ay.deleted_at IS NULL
  GROUP BY ay.id
  HAVING MIN(q.start_date) <= $2::date AND MAX(q.end_date) >= $3::date
  LIMIT 1
  ```
  Comparing the whole `dateFrom..dateTo` against a single year's `MIN..MAX` gives every R13 case at
  once: a break between quarters is inside `MIN..MAX` (R13 d); a range covering the end of AY0 and
  the start of AY1 is inside neither group (R13 h); a year with only deleted quarters drops out of
  the inner join (R13 i); `ay.deleted_at IS NULL` drops a deleted year (R13 j, S15); the
  `ay.institution_id = $1` filter drops other institutions' years (R13 k). `MIN`/`MAX` ignore null
  quarter dates. A concurrent quarter date edit (`PUT`) can at worst let one POST through against
  the old dates; that is harmless, because a date change never re-checks stored days (S16). It runs before the weekday check so a weekend-only range outside every period gets
  the period message (S17, R13 m). The existing indexes `idx_academic_years_institution` and
  `idx_quarters_academic_year` cover it.
- `softDeleteDaysOutsideSchoolPeriods(em, institutionId, userId): Promise<number>` (exported, R14):
  one statement on the caller's `EntityManager`, so it runs in the delete's transaction and sees the
  quarter or year it has just soft-deleted:
  ```sql
  UPDATE non_school_days n
     SET deleted_at = NOW(), is_active = FALSE, deleted_by = $2, updated_at = NOW()
   WHERE n.institution_id = $1 AND n.deleted_at IS NULL
     AND NOT EXISTS (
       SELECT 1
         FROM academic_years ay
         JOIN quarters q ON q.academic_year_id = ay.id AND q.deleted_at IS NULL
        WHERE ay.institution_id = $1 AND ay.deleted_at IS NULL
        GROUP BY ay.id
       HAVING n.date BETWEEN MIN(q.start_date) AND MAX(q.end_date))
  ```
  It returns the row count (not used by the callers; handy in tests and logs). The period rule is
  the same as `assertInsideSchoolPeriod`'s (one year's `MIN..MAX` over its live quarters, deleted
  years excluded), so a day the POST would accept is never swept. A failed delete (404, 409) throws
  before this call or rolls it back with the transaction (R14 h).
- `quarter.service.remove(institutionId, id, userId)`: keeps its lookup and 404, then
  `AppDataSource.transaction(async (em) => { await em.update(Quarter, { id }, { deletedAt: new Date(),
  isActive: false }); await softDeleteDaysOutsideSchoolPeriods(em, institutionId, userId); })`.
- `academic-year.service.remove(institutionId, id, userId)`: the existing steps stay in order
  (`lockOwner`, `lockYearQuarters`, `assertOwnerHasNoRelatedData`, `softDeleteUntouchedQuarters`,
  year soft delete); `softDeleteDaysOutsideSchoolPeriods(em, institutionId, userId)` is added last.
  `quarter.service.ts` and `academic-year.service.ts` import it from `./non-school-day.service`,
  which imports neither, so there is no import cycle.
- `remove`: one statement, `UPDATE non_school_days SET deleted_at = NOW(), is_active = FALSE,
  deleted_by = $3, updated_at = NOW() WHERE id = $1 AND institution_id = $2 AND deleted_at IS NULL
  RETURNING id`; no row → throw 404 `Día sin clases no encontrado`. The institution filter makes a
  foreign id indistinguishable from a missing one (R9 d, R11).

The service takes `institutionId` explicitly and never reads `X-Institution-Id` itself (R11);
`institutionMiddleware` already ignores the header for institution-bound users. `courseIds` is not
taken: the data is institution-wide (S1).

## Error paths

| Condition | Status | Body |
|---|---|---|
| No / bad JWT | 401 | from `authMiddleware` |
| Superadmin without `X-Institution-Id` | 400 | `Selecciona una institución` |
| Missing flag on `non-school-days` | 403 | from `requirePermission` |
| Query/body/params invalid | 400 | `{ error, issues }` from `errorMiddleware` |
| Some day of the range outside every single year's school period | 400 | `{ error: 'Las fechas deben estar dentro del período escolar de un mismo año lectivo (del inicio del primer trimestre al fin del último)' }` (thrown by the service, no `issues`) |
| Range with no weekday | 400 | `{ error: 'El rango no contiene días hábiles' }` (thrown by the service, no `issues`) |
| Every weekday already registered | 409 | `{ error: 'Todas las fechas ya están registradas como días sin clases' }` |
| Delete target missing / deleted / other institution | 404 | `{ error: 'Día sin clases no encontrado' }` |
| `X-Institution-Id` of a non-existent institution (superadmin) | 409 | `Referencia inválida` (foreign key, mapped by `errorMiddleware`; not tested, existing behaviour) |

## Cleanup on quarter and year delete (decision)

Ricardo's decision of 2026-12-17 (S16, option A): deleting a quarter or a year removes the days that
no longer sit in any school period; changing a quarter's dates does not. `quarter.service.update` is
therefore untouched. Because a year can only be deleted with undated quarters (P2), it has no period
when deleted, and its cleanup only catches days already outside every period (S18). The year-delete
check (`assertOwnerHasNoRelatedData`) does not look at `non_school_days`: the days never block a
delete (S15).

## Domain events (decision)

Not emitted here (S10, kept by Ricardo on 2026-12-17). The table's `created_by/created_at` and
`deleted_by/deleted_at` keep the trace. Emitting needs a new `entity_type` (`non_school_day`) in
`DomainEventInput`, the event types and the audit screens to label them; that is tracked as
separate backend feature 100 `non_school_days_domain_events`, which depends on this one. Nothing
here should anticipate it beyond keeping `create`, `remove` and `softDeleteDaysOutsideSchoolPeriods` as the only write paths (feature 100 will need to emit an event for each day the cleanup removes).

## Tests (`tests/non-school-days.test.ts`)

Integration style like `tests/withdrawal-reasons.test.ts`: a small Express app with
`authMiddleware`, `institutionMiddleware`, the new router, `userRouter` (R12), `absenceRouter` (P1)
and `errorMiddleware`; the migration file read with `fs.readFileSync(path.resolve(process.cwd(),
'../postgres/41_non_school_days.sql'))` and applied in `before()` (and once more for R1 e). Two test
institutions with a `__test_nsd_` name prefix; users from `createTestUser` with a `testuser_nsd_`
prefix; a test role `__test_nsd_role_` with only `can_create` (R10 f). Cleanup deletes the test rows
of `non_school_days`, `user_modules`, absences/enrollments created for P1, the test role and its
permission rows, the users and the institutions. `before()` also builds the R13 fixture: academic
years (names under 20 characters with a `__nsd_` prefix, since `academic_years.name` is
`VARCHAR(20)`) and their quarters inserted with raw SQL, the three quarters per year named and
numbered as `17_quarters.sql` requires; cleanup deletes those quarters and years. R2 f runs against a test role: it pre-inserts a
`non-school-days` row for that role with different flags, runs the migration, and checks the row
did not change (it never edits the real `rector` row; the case table's "rector" means "a role that
already has the row").

R14 and P2 mount `quarterRouter` and `academicYearRouter` in the same app and use a third test
institution C, whose years, quarters and days are rebuilt for each case (a `beforeEach`-style helper
inside the R14 test), so deleting quarters there never disturbs the R13 fixture. CY1 is C's active
year and its own `start_date`/`end_date` stay NULL, so `PUT /api/quarters/:id` (R14 g) is not limited
by them. Rows that must exist outside every period (R14 e, f) are inserted with raw SQL, because the
POST would refuse them. "Kept" is checked by comparing the whole row before and after.

Every assertion checks HTTP status/body and DB rows; no test reads text from `src/`, `package.json`
or the lockfile. R1 a reads `information_schema.columns`. R7 f fires two `fetch` calls with
`Promise.all` and checks one 201, one 409 and one live row.

Coverage grouping: R10 c–e and g also exercise R5 and R9 happy paths; they stay separate rows in the
traceability map.

## Discarded alternatives

- **Reject the whole range when any date is already registered (409).** Rejected: entering a week
  of vacations that contains a holiday already loaded would fail for no useful reason, and the user
  would have to split the range by hand. Skipping and reporting the dates mirrors `POST
  /api/absences` (`skipped`, `skippedDetails`), which users already know. Kept as an option in S7.
- **Read existing dates first, then insert the rest inside a transaction** (the absence pattern).
  Rejected: two concurrent POSTs could both read "free" and the second insert would hit the unique
  index and fail the whole request with 409 `Registro duplicado`. `INSERT ... ON CONFLICT DO NOTHING
  RETURNING` decides per date atomically, with no lock on `non_school_days` rows.
- **Hard delete.** Rejected: the project rule is soft delete everywhere, and keeping `deleted_by`
  gives a minimal trace while there are no domain events.
- **Key the DELETE by date (`DELETE /api/non-school-days?date=...`).** Rejected: every other
  resource deletes by `:id`, and the list already returns ids.
- **Check only against the active academic year.** Rejected by Ricardo (2026-12-17, "prefiero
  contra cualquier año"): a holiday of last year, or of next year once its quarters are set up,
  must be enterable without switching the active year.
- **Check each stored weekday on its own against the union of all periods.** Rejected: a range
  spanning two academic years would pass (R13 h asks for 400), and it would take one query per day
  or a harder `generate_series` join, where one `GROUP BY` query answers the whole range.
- **Keep a fixed cap on the range length (the former 31 days) next to the period check.**
  Rejected: once the range must sit inside one period, a cap only forces a long break to be split
  by hand; the GET limit of 366 days is unrelated and stays.
- **Count non-school days as related data that blocks a year delete.** Rejected by Ricardo
  (2026-12-17, S15/S16): the days follow the school period and are cleaned up, not protected.
- **Re-check stored days when a quarter's dates change.** Rejected by Ricardo (2026-12-17, S16): a
  holiday is not tied to a quarter, and an edit of dates must not delete data the user entered.
- **Clean up only the days inside the deleted quarter's own range.** Rejected: a day in a break
  between quarters, or after a later quarter is deleted, would stay outside every period, and a
  middle quarter's days must stay when the year's `MIN..MAX` still covers them (R14 a).
- **Leave the POST period check without a lock.** Rejected: with the cleanup in place, a POST that
  read the periods before a quarter delete committed could add a day the cleanup has just missed.
- **Copy `businessDaysInRange` into the new service.** Rejected: two copies of the weekday rule would
  drift; moving it to `services/business-days.ts` costs one import in `absence.service.ts`, guarded
  by P1.
- **Gate GET with `requirePermission(R, 'read')` and seed read for every role.** Rejected: the
  acceptance says any authenticated user of the institution, and the dashboard (feature 109) needs
  the list for every role that sees the dashboard; a missing row would silently break it.
