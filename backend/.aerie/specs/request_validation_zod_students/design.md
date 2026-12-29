# Design — Request validation with zod (students)

Layers, error handling, `validate()` and the 400 format are defined by `docs/architecture.md` and
`docs/conventions.md` ("Request Validation", feature 77). This feature reuses the builders of
`src/schemas/common.schema.ts` (features 87–90: `idParam`, `idParams`, `positiveId`, `nullableText`,
`requiredName`, `optionalBoolean`, `optionalQueryId`, `optionalQueryDate`, `idListParam`, `calendarDate`,
`nullableCalendarDate`, `firstValue`, `emptyAsMissing`, `BODY_NOT_OBJECT`, `ENROLLMENT_REQUIRED`,
`IS_ACTIVE_INVALID`, `ID_PARAM_INVALID`, `EMAIL_NOT_TEXT`) and the test shape of
`tests/users-access-request-validation.test.ts`. `MALFORMED_JSON` already exists (feature 90). No new
dependency, **no migration, no schema change** (requirements.md S3), no frontend change.

## Production diff estimate

**~400 changed lines in `src/` (~300 added, ~100 removed).** Counted the way feature 90 landed, not the way
it was estimated: controller wiring is **~6–7 lines per route** (the `validate(...)` argument, the typed cast
of `req.params`/`req.query`/`req.body`, the schema imports), not one.

| Part | Lines |
|---|---|
| Controllers: 20 routes × ~6.5 (wiring + casts) + imports, minus the student `academicYearId` helper (−9) and the enrollment query parsing (−7) | ~+135 / −20 |
| `student.schema.ts` (create, update, list query + types) | ~+40 |
| `guardian.schema.ts` (create, update, list query + types) | ~+35 |
| `enrollment.schema.ts` (create, update, list query + types) | ~+40 |
| `student-withdrawal.schema.ts` (create, visibility, list, stats, history params + types) | ~+55 |
| `student-history.schema.ts` (params, range query + types) | ~+12 |
| `student-withdrawal.service.ts`: drop `parseQueryInt`/`parseQueryDate`/`parseStatus`/`single`/`invalidQuery`/`isRealDate`, the shape checks of `withdraw`/`updateStatsVisibility`, the `isPositiveInt` guards; typed signatures | ~+15 / −70 |
| `student`, `guardian`, `enrollment` services: typed signatures from the schemas | ~+10 / −10 |

Calibration: feature 88 (17 routes) landed at ~425 changed lines, feature 90 (17 routes) estimated ~420 and
landed above it because of the wiring. **Report threshold: if `git diff --stat -- src/` shows more than
480 changed lines (insertions + deletions), the implementer stops and reports the count and the reason before
continuing.** About 300 of the ~400 are added lines, at the 400-line review budget; no split (the
routes are uniform wiring, and splitting by controller would repeat the fixture five times).

## Files

| File | Change |
|---|---|
| `src/schemas/student.schema.ts` | **new** — `studentListQuery`, `studentCreateBody`, `studentUpdateBody` + types |
| `src/schemas/guardian.schema.ts` | **new** — `guardianListQuery`, `guardianCreateBody`, `guardianUpdateBody` + types; exports `ID_NUMBER_FIELD` shared with the student schema |
| `src/schemas/enrollment.schema.ts` | **new** — `enrollmentListQuery`, `enrollmentCreateBody`, `enrollmentUpdateBody` + types |
| `src/schemas/student-withdrawal.schema.ts` | **new** — `withdrawalListQuery`, `withdrawalStatsQuery`, `withdrawalCreateBody`, `withdrawalVisibilityBody`, `studentIdParams` + types |
| `src/schemas/student-history.schema.ts` | **new** — `enrollmentIdParams`, `historyRangeQuery` + types |
| `src/controllers/student.controller.ts` | `validate({ query })` on `GET /`; `{ body }` on `POST /`; `{ params: idParams, body }` on `PUT /:id`; `{ params: idParams }` on `DELETE /:id`; drop `academicYearId()` |
| `src/controllers/guardian.controller.ts` | same shape as students |
| `src/controllers/enrollment.controller.ts` | same shape; `GET /` reads the parsed query (no `+req.query…`, no `split(',')`) |
| `src/controllers/student-withdrawal.controller.ts` | `{ query }` on `GET /` and `/stats`; `{ params: studentIdParams }` on the history route; `{ body }` on `POST /`; `{ params: idParams, body }` on `PATCH /:id`; `{ params: idParams }` on `POST /:id/revert` |
| `src/controllers/student-history.controller.ts` | `{ params: enrollmentIdParams, query: historyRangeQuery }` on both routes |
| `src/services/student.service.ts` | `create(institutionId, data: StudentCreateBody)`, `update(…, data: StudentUpdateBody)`; keeps upper-casing, the spread/`Object.assign` now only see declared fields |
| `src/services/guardian.service.ts` | `create`/`update` take the schema types; `whatsappLink` leaves the input types (derived only) |
| `src/services/enrollment.service.ts` | `create`/`update` take the schema types; logic unchanged |
| `src/services/student-withdrawal.service.ts` | `withdraw(…, data: WithdrawalCreateBody)` keeps only the database checks (enrollment 404 in scope, today, future/in-year 400, reason 400, active 409); `updateStatsVisibility(…, data: WithdrawalVisibilityBody)`; `findAll(…, query: WithdrawalListQuery)`, `getStats(…, query: WithdrawalStatsQuery)` read parsed values; parsing helpers removed; `WithdrawalQuery`/`WithdrawalStatsQuery` interfaces replaced by the schema types |
| `src/services/student-history.service.ts` | unchanged (`DateRange` already matches the parsed query) |
| `tests/students-request-validation.test.ts` | **new** — R1–R12 and P1 rows |
| `tests/run.sh` | register the new file in **both** lists |
| `tests/student-withdrawals.test.ts`, `tests/withdrawn-enrollment-hiding.test.ts` | **existing, allowed edit (S11 only)** |

## Schemas

Messages are constants at the top of each schema file. Field order (it decides `error` when several fail):
as listed below.

```ts
// guardian.schema.ts
export const ID_NUMBER_FIELD = nullableText('La cédula debe ser texto',
  { length: 20, message: 'La cédula no puede superar 20 caracteres' });

// A required name stored upper-cased: the limit is checked on what is stored.
const upperName = (required: string, tooLong: string) =>
  requiredName(required).refine((v) => v.toUpperCase().length <= 200, { error: tooLong });
```

- **student.schema.ts**
  - `studentListQuery`: `academic_year_id: z.preprocess(emptyAsMissing, idParam('academic_year_id inválido').optional())`,
    `search: z.preprocess(firstValue, z.string().optional())`.
  - `studentFields`: `idNumber: ID_NUMBER_FIELD`, `gender: nullableText('El sexo debe ser texto', { length: 1,
    message: 'El sexo debe tener un solo carácter' })`, `birthDate: nullableCalendarDate('La fecha de
    nacimiento debe tener formato YYYY-MM-DD').optional()`.
  - `studentCreateBody = z.object({ name: upperName(...), ...studentFields }, { error: BODY_NOT_OBJECT })`.
  - `studentUpdateBody = z.object({ name: upperName(...).optional(), ...studentFields, isActive:
    optionalBoolean(IS_ACTIVE_INVALID) }, { error: BODY_NOT_OBJECT })`.
- **guardian.schema.ts** — `guardianListQuery { search }`; fields `idNumber: ID_NUMBER_FIELD`, `phone:
  nullableText('El teléfono debe ser texto', { length: 20, … })`, `email: nullableText(EMAIL_NOT_TEXT,
  { length: 150, message: 'El correo no puede superar 150 caracteres' })`; create `name` required, update
  `name` optional + `isActive`. No `whatsappLink`.
- **enrollment.schema.ts**
  - `enrollmentListQuery`: `course_id`, `academic_year_id`, `student_id` via `optionalQueryId(name)`;
    `course_ids: z.preprocess(emptyAsMissing, idListParam('course_ids inválidos').optional())`.
  - `enrollmentCreateBody`: `studentId`, `courseId`, `academicYearId: positiveId('<name> debe ser un entero
    positivo')`; `guardianId: positiveId(...).nullable().optional()`; `studentPhone`, `studentEmail`:
    `nullableText` with 20 / 150 and the "del estudiante" texts.
  - `enrollmentUpdateBody`: `guardianId`, `studentPhone`, `studentEmail` as above, `isActive`.
- **student-withdrawal.schema.ts**
  - `QUERY_INVALID = 'Parámetros de consulta inválidos'`. Builders that **do not** treat `''` as missing
    (requirements.md S7): `queryId = z.preprocess(firstValue, idParam(QUERY_INVALID).optional())`,
    `queryDate = z.preprocess(firstValue, calendarDate(QUERY_INVALID).optional())`,
    `status = z.preprocess(firstValue, z.enum(['active','reverted','all'], { error: QUERY_INVALID }).default('active'))`.
  - `withdrawalListQuery { status, academic_year_id, course_id, reason_id, student_id, date_from, date_to }`;
    `withdrawalStatsQuery` without `status`/`student_id`.
  - `withdrawalCreateBody` (order): `enrollmentId: positiveId(ENROLLMENT_REQUIRED)`, `reasonId:
    positiveId('El motivo del retiro es obligatorio')`, `withdrawalDate: calendarDate('withdrawalDate debe
    tener formato YYYY-MM-DD').nullable().optional()`, `notes` (below), `statsVisibility:
    z.enum(STATS_VISIBILITY_VALUES, { error: 'statsVisibility inválido' }).optional()`.
  - `notes`: `z.string({ error: NOTES_TOO_LONG }).nullable().optional().transform(trim → null when empty)`
    then `.refine(v => v === null || v.length <= 1000, { error: NOTES_TOO_LONG })` — the same text for a
    non-string, as today. Output `string | null`.
  - `withdrawalVisibilityBody = z.object({ statsVisibility: z.enum(STATS_VISIBILITY_VALUES, { error:
    'statsVisibility inválido' }) }, { error: BODY_NOT_OBJECT })`.
  - `studentIdParams = z.object({ studentId: idParam() })`.
  - `STATS_VISIBILITY_VALUES` is imported from `services/enrollment-withdrawal.ts` (one list).
- **student-history.schema.ts** — `enrollmentIdParams = z.object({ enrollmentId: idParam() })`;
  `historyRangeQuery = z.object({ date_from: optionalQueryDate('date_from'), date_to:
  optionalQueryDate('date_to') })`. The handler maps it to `{ dateFrom, dateTo }`.

## Routes

The middleware order on every route stays `requireInstitution` (router-level) → `requirePermission` →
`validate` → handler, so a caller without permission gets 403 before any 400 (R1e). Handlers read the parsed
values with the typed casts (`req.params as unknown as IdParams`, `req.query as unknown as …`,
`req.body as …`), never `+req.params.id`. `POST /:id/revert` validates params only (the frontend posts a
`null` body; any body stays ignored).

## Services

Only the withdrawal service loses logic; the others change signatures. `withdraw` keeps, in this order: the
enrollment lookup (404), the database "today", the future/in-year checks, the reason lookup (400 `'Motivo de
retiro inválido'`), the transaction (lock, 404, active 409, insert, event). `withdrawalDate` arrives as
`string | null | undefined` (absent → today), `notes` as `string | null` already trimmed, `statsVisibility`
defaulting to `'whole_year'` in the service. `revert`, `updateStatsVisibility` and `findStudentHistory` drop
their `isPositiveInt` guard (the params are validated). Nothing else moves; the locking rules of
`docs/conventions.md` are untouched.

## Testing

`tests/students-request-validation.test.ts` mounts the five routers behind `authMiddleware` +
`institutionMiddleware` + `errorMiddleware` with `express.json()` (the shape of
`tests/users-access-request-validation.test.ts`). Fixture: two temporary institutions (caller and
"other"), each with an active year, two courses, a withdrawal reason, students, a guardian and enrollments
created by SQL; an admin with CRUD on `students`, `guardians`, `enrollments`, `student-withdrawals`; a role
without `students:update` for R1e; migrations applied as `tests/student-withdrawals.test.ts` does; cleanup
in `after` by institution (withdrawals, enrollments, guardians, students, `domain_events`, users, roles).

One `test()` per rule, rows as `t.test`. Every invalid row asserts status 400, `error`,
`issues[0].location` and `path`, and the side effect that must not happen (row unchanged read by SQL, no new
row, no `domain_events` row). P1 rows assert status, today's `error`, `issues` absent. R8 reads the foreign
rows by SQL before and after. R5d/R6f compare against the rows and roster numbers the service returns today
(the existing suites assert the details). R12 runs on both routes. No test reads the text of
`package.json`, the lockfile or any `src/` file: only HTTP status, body, database rows and events.

## Discarded alternatives

- **Keep 404 for malformed withdrawal ids (today's answer).** Rejected by default (Q1): the schema can only
  answer 400, so keeping 404 means leaving the shape checks in the service, unlike the other 19 routes and
  the four earlier migrations; no UI sends a malformed id.
- **Apply the shared "empty = not sent" rule to the withdrawal filters.** Rejected by default (Q6): it
  changes an asserted answer and the frontend never sends an empty filter; the single
  `'Parámetros de consulta inválidos'` text is what the list and stats panels show.
- **Whitelist `gender` to `H`/`M`.** Rejected by default (Q2): stored data holds other letters, the dialog
  resends the stored value on every edit, so the next edit of those students would fail.
- **Validate guardian email format with `requiredEmail`-style rules.** Rejected by default (Q4): the dialog
  sends `''` for an empty email and resends imported values; the dialog saves the student first, so a 400
  here leaves a half-saved edit (S12).
- **Fix mass assignment in the services (pick fields before `create`/`Object.assign`).** Rejected: stripping
  unknown keys is already the schema's job (conventions), and a second whitelist in the service is the
  "copy of the rules" the convention forbids; the R8 tests pin the behavior either way.
- **`z.coerce.number()` for body ids.** Rejected (feature 87 S8): it accepts `true` and `'5'`; every caller
  sends JSON numbers.
- **Add `NOT NULL` to `enrollments.student_id`/`course_id`/`academic_year_id`.** Rejected: a migration on a
  table behind `v_enrollments_detail`, outside validation; the schema already refuses the missing ids.
