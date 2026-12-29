# Design — Request validation with zod (academic catalog)

Layers, error handling, the `validate()` middleware and the 400 format are defined by
`docs/architecture.md` and `docs/conventions.md` ("Request Validation", feature 77). This feature reuses
the shared builders feature 87 added to `src/schemas/common.schema.ts` and its pattern
(`specs/request_validation_zod_attendance/design.md`). No new dependency, no migration, no frontend change.

## Files

| File | Change |
|---|---|
| `src/schemas/common.schema.ts` | add `START_DATE_INVALID`, `END_DATE_INVALID` (texts moved from `absence.schema.ts`, unchanged), `IS_ACTIVE_INVALID`, `optionalBoolean`, `requiredName(message, max?)`, `nullableCalendarDate(message)` |
| `src/schemas/absence.schema.ts` | import the two date constants instead of declaring them (same text; no behavior change) |
| `src/schemas/academic-year.schema.ts` | **new** — `academicYearCreate`, `academicYearUpdate` + types |
| `src/schemas/course.schema.ts` | **new** — `SHIFTS`, `courseCreate`, `courseUpdate` + types |
| `src/schemas/course-academic-year.schema.ts` | **new** — `courseAcademicYearListQuery`, `courseAcademicYearCreate`, `courseAcademicYearUpdate` + types |
| `src/schemas/quarter.schema.ts` | **new** — `quarterListQuery`, `quarterCreate`, `quarterUpdate` + types |
| `src/schemas/institution.schema.ts` | **new** — `institutionCreate`, `institutionUpdate` + types |
| `src/middleware/upload.middleware.ts` | add `requireFile(field, message)` (single-file sibling of `requireFiles`) |
| `src/controllers/academic-year.controller.ts` | `validate()` on `POST`, `PUT /:id`, `DELETE /:id`; drop `+req.params.id` |
| `src/controllers/course.controller.ts` | same |
| `src/controllers/course-academic-year.controller.ts` | `validate({ query })` on `GET`, `{ body }` on `POST`, `{ params, body }` on `PUT /:id`; the handler stops parsing `course_id`/`academic_year_id` |
| `src/controllers/quarter.controller.ts` | `validate()` on the 4 routes; remove the inline `academic_year_id` parse and the two inline period-date checks |
| `src/controllers/institution.controller.ts` | `validate()` on `POST`, `PUT /:id`, `DELETE /:id`; `validate({ params })` **before** `uploadLogo.single('logo')`, then `requireFile('logo', 'Logo requerido')`; the inline `if (!req.file)` goes away; the `fileFilter` error gets `{ status: 400 }` (S13) |
| `src/services/academic-year.service.ts` | `create`/`update` take the inferred types (no check to remove) |
| `src/services/course.service.ts` | `create`/`update` take the inferred types; drop both `'Jornada inválida'` throws; keep the upper-casing (S2); `SHIFTS`/`Shift` imported from the schema (re-exported if anything else imports them) |
| `src/services/course-academic-year.service.ts` | `create`/`update` take the inferred types |
| `src/services/quarter.service.ts` | `create`/`update` take the inferred types; remove `assertValidName` and `assertValidSequenceNumber`; **keep** `assertValidDates` (it checks the merged range on `PUT`, P3) |
| `src/services/institution.service.ts` | `create`/`update` take the inferred types; remove `assertValidColors` and `HEX_COLOR` (moved to the schema) |
| `tests/academic-catalog-request-validation.test.ts` | **new** — R1–R11, P3 (real app + DB) |
| `tests/run.sh` | register the new file in both lists |

No existing test file is edited (S18).

## Shared builders (`common.schema.ts`)

```ts
export const START_DATE_INVALID = 'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)';
export const END_DATE_INVALID = 'La fecha de fin debe ser una fecha válida (YYYY-MM-DD)';
export const IS_ACTIVE_INVALID = 'isActive debe ser true o false';

export const optionalBoolean = (message: string) => z.boolean({ error: message }).optional();

// Missing, non-string, '' and whitespace-only all give the same message; the value is not trimmed (S2, S10).
export const requiredName = (message: string, max?: { length: number; message: string }) => {
  const base = z.string({ error: message }).refine((v) => v.trim().length > 0, { error: message });
  return max ? base.refine((v) => v.length <= max.length, { error: max.message }) : base;
};

// A date that may be cleared: null passes, anything else must be a real YYYY-MM-DD day.
export const nullableCalendarDate = (message: string) => calendarDate(message).nullable();
```

Everything else comes from feature 87: `BODY_NOT_OBJECT`, `idParams`, `optionalQueryId`, `positiveId`,
`optionalText`, `calendarDate`, `emptyAsMissing`. Every body schema's root uses `{ error: BODY_NOT_OBJECT }`
(conventions). zod 4: inside `superRefine`, `ctx.addIssue` takes `message`, not `error`.

## Schemas

Field order in each `z.object` is the order of `issues`; it follows today's first-failing check where one
exists (R7j, R9g). Unknown keys are stripped (zod default, R11).

`academic-year.schema.ts`
- `academicYearCreate`: `name: requiredName('El nombre del año lectivo es obligatorio')`,
  `startDate: nullableCalendarDate(START_DATE_INVALID).optional()`, `endDate: nullableCalendarDate(END_DATE_INVALID).optional()`.
- `academicYearUpdate`: `name: requiredName(...).optional()`, the two dates as above,
  `isActive: optionalBoolean(IS_ACTIVE_INVALID)`.

`course.schema.ts`
- `SHIFTS = ['MATUTINA', 'VESPERTINA', 'NOCTURNA'] as const` (moved from the service).
- `shift = z.string({ error: 'Jornada inválida' }).refine(v => SHIFTS.includes(v.toUpperCase() as Shift), { error: 'Jornada inválida' })`
  — case-insensitive check, value passed unchanged; the service upper-cases (S2). `null`, `42`, `''` fail.
- `courseCreate`: `name: requiredName('El nombre del curso es obligatorio')`,
  `fullName: optionalText('El nombre completo debe ser texto')`,
  `section: optionalText('La sección debe ser texto')` refined `v == null || v.length <= 10` with
  `'La sección no puede superar 10 caracteres'`, `shift: shift.optional()`.
- `courseUpdate`: same fields, `name` optional, plus `isActive: optionalBoolean(IS_ACTIVE_INVALID)`.

`course-academic-year.schema.ts`
- `courseAcademicYearListQuery`: `course_id: optionalQueryId('course_id')`,
  `academic_year_id: optionalQueryId('academic_year_id')`.
- `courseAcademicYearCreate`: `courseId: positiveId('El curso es obligatorio')`,
  `academicYearId: positiveId('El año lectivo es obligatorio')`, `teacher: optionalText('El docente debe ser texto')`.
- `courseAcademicYearUpdate`: `teacher`, `isActive: optionalBoolean(IS_ACTIVE_INVALID)`.

`quarter.schema.ts`
- `PERIOD_DATES_REQUIRED = 'El período debe tener fecha de inicio y fecha de fin.'`,
  `NAME_EMPTY = 'El nombre del período no puede estar vacío'`,
  `NAME_TOO_LONG = 'El nombre del período no puede superar 60 caracteres'`,
  `SEQUENCE_INVALID = 'sequenceNumber debe ser un entero positivo'`, `DESCRIPTION_INVALID = 'La descripción debe ser texto'`.
- `quarterListQuery`: `academic_year_id: optionalQueryId('academic_year_id')` (same text as today).
- `quarterName = z.string({ error: NAME_EMPTY }).trim().min(1, { error: NAME_EMPTY }).max(60, { error: NAME_TOO_LONG })`
  (the trim is today's, S2).
- `quarterDate(message) = z.string({ error: PERIOD_DATES_REQUIRED }).refine(isCalendarDate, { error: message })`
  — missing/`null` give the period text, a malformed string the format text.
- `quarterCreate`: order `startDate: quarterDate(START_DATE_INVALID)`, `endDate: quarterDate(END_DATE_INVALID)`,
  `name: quarterName`, `sequenceNumber: positiveId(SEQUENCE_INVALID).optional()`,
  `description: optionalText(DESCRIPTION_INVALID)`.
- `quarterUpdate`: every field optional (`startDate: quarterDate(...).optional()` — `null` still fails with
  the period text, as today's controller check).

`institution.schema.ts`
- `HEX_COLOR = /^#[0-9A-Fa-f]{6}$/` (moved from the service),
  `color = z.string({ error: COLOR_INVALID }).regex(HEX_COLOR, { error: COLOR_INVALID }).nullable().optional()`
  with `COLOR_INVALID = 'El color debe tener formato #RRGGBB'`.
- `institutionCreate`: order `primaryColor`, `secondaryColor`, then `name: requiredName('El nombre de la
  institución es obligatorio', { length: 200, message: 'El nombre de la institución no puede superar 200 caracteres' })`.
- `institutionUpdate`: same with `name` optional, plus `isActive: optionalBoolean(IS_ACTIVE_INVALID)`.

## Routes

Order on every route: (`requireInstitution` via `router.use`) → `requirePermission`/`requireSuperadmin` →
`validate()` → (multer → `requireFile`) → handler. Handlers cast to the inferred types
(`req.params as unknown as IdParams`, `req.query as unknown as QuarterListQuery`).

| Route | `validate()` |
|---|---|
| `POST /academic-years`, `/courses`, `/course-academic-year`, `/quarters`, `/institutions` | `{ body }` |
| `PUT /:id` (all five) | `{ params: idParams, body }` |
| `DELETE /:id` (years, courses, quarters, institutions) | `{ params: idParams }` |
| `GET /course-academic-year` | `{ query: courseAcademicYearListQuery }`; handler passes `course_id`/`academic_year_id` (number or `undefined`) |
| `GET /quarters` | `{ query: quarterListQuery }`; handler passes `academic_year_id` |
| `POST /institutions/:id/logo/upload` | `{ params: idParams }` **before** `uploadLogo.single('logo')`, then `requireFile('logo', 'Logo requerido')` |
| `GET /academic-years`, `/courses`, `/institutions` | none (S1) |

The logo `filename` callback reads `req.params.id`, now the parsed number; the generated name is the same.

## `requireFile` (upload.middleware.ts)

```ts
export function requireFile(field: string, message: string): RequestHandler
```

After `multer.single()`: if `req.file` is missing, `next(new RequestValidationError([{ location: 'body',
path: field, message }]))`; else `next()`. Same shape as `requireFiles` from feature 87, so
`errorMiddleware` answers `{ error, issues }`.

## Services

- Signatures take the inferred types. `Object.assign(entity, data)` stays in academic-year, course,
  course–year link and institution `update`: with a stripped body it only copies declared fields (R11).
- Removed (now in schemas): course `'Jornada inválida'` checks, quarter `assertValidName` and
  `assertValidSequenceNumber`, institution `assertValidColors`.
- Kept (database-dependent, P3): quarter `assertValidDates` (merged range), `assertWithinAcademicYear`,
  `assertNoOverlap`, active-year lookups, `assertQuartersFitAcademicYearRange` (409), every 404, the owner
  locks and related-data checks.
- `quarter.create` keeps `data.sequenceNumber !== undefined ? data.sequenceNumber : nextSequenceNumber(...)`.

## Testing

`tests/academic-catalog-request-validation.test.ts` boots the five routers behind `authMiddleware` +
`institutionMiddleware` + `errorMiddleware` (same shape as `tests/attendance-request-validation.test.ts`):
two temporary institutions (own and other), an active academic year with dates and its seeded quarters, a
course, a course–year link, a superadmin (with `X-Institution-Id`) and a role-scoped user without
`academic_years:update` (R1d); cleanup of its own rows and of new files in `uploads/logos` in `after`. One
`test()` per rule with its case table as rows (`t.test` per row). Every invalid case asserts status 400,
`error`, `issues[0].location`/`path`, and that the affected rows (count and content) did not change. R1b
and R10 send `multipart/form-data` with `FormData` and check `uploads/logos` holds no new file.

P1 is `tests/upload-limit-errors.test.ts` unedited. P2 is the full suite (`timeout 580 bash tests/run.sh`)
plus `timeout 580 bash tests/run-institutions.sh`, no file edited. P3 rows go in the new file: status,
today's `error`, `issues` absent.

No test reads the text of `package.json`, the lockfile or any `src/` file.

## Discarded alternatives

- **`.strict()` body schemas (400 on unknown keys) instead of stripping.** Rejected: the convention is to
  strip, and stripping already closes the mass-assignment hole (R11) without breaking a client that sends
  an extra harmless field.
- **Trim names in the schema (academic year, course, institution).** Rejected (S2): it would change stored
  values of valid requests; whitespace-only names are rejected instead. The quarter name keeps its trim
  because the service already does it.
- **Add a start ≤ end check for academic years and quarters.** Rejected (S11): on `PUT` it needs the
  stored dates (a database read), and the quarters dialog already blocks inverted ranges; it is a new
  business rule, not a migration.
- **Keep `parseInt` semantics for `GET /api/quarters?academic_year_id=`.** Rejected: it reads `12abc` as
  12 and `1.5` as 1, so a malformed id silently picks another year; `optionalQueryId` is the shared rule.
- **Return the logo file-type refusal in `{ error, issues }`.** Rejected (S13): multer raises it while
  reading the upload, before any `validate()` step; the other uploads answer it as `{ error }` 400 and
  unifying upload errors is a separate future feature. Only its status changes (500 → 400).
- **Reuse `requireFiles` for the logo by switching to `.array('logo', 1)`.** Rejected: it would change
  `req.file` to `req.files` and the multer count refusal that `upload-limit-errors` asserts.
- **Move the quarter merged-range and overlap checks into the schema.** Rejected: they need the stored
  quarter and its siblings; schemas stay pure (conventions).
- **Accept numeric strings for body ids (`z.coerce.number()`).** Rejected (S8, as in feature 87): it also
  accepts `true` as 1 and `""` as 0.
