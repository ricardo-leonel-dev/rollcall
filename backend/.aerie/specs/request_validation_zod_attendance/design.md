# Design — Request validation with zod (attendance)

Layers, error handling, the `validate()` middleware and the 400 format are already defined by
`docs/architecture.md` and `docs/conventions.md` ("Request Validation", from feature 77). This file only
covers the decisions made inside them. No new dependency, no migration, no frontend change.

## Files

| File | Change |
|---|---|
| `src/schemas/common.schema.ts` | add shared builders (below); existing exports unchanged |
| `src/schemas/absence.schema.ts` | **new** — `absenceListQuery`, `absenceCreate`, `absenceUpdate` + inferred types |
| `src/schemas/justification.schema.ts` | **new** — `justificationListQuery`, `justificationCreate`, `justificationUpdate` + types |
| `src/schemas/citation.schema.ts` | **new** — `citationListQuery`, `citationCreate`, `citationUpdate` + types |
| `src/schemas/withdrawal-reason.schema.ts` | add `withdrawalReasonListQuery` + `WithdrawalReasonListQuery` (R12); body schemas unchanged |
| `src/middleware/upload.middleware.ts` | add `requireFiles(field, message)` |
| `src/controllers/absence.controller.ts` | `validate()` on the 4 routes; GET reads the parsed query |
| `src/controllers/justification.controller.ts` | `validate()` on the 6 routes; `requireFiles` replaces the inline empty check |
| `src/controllers/citation.controller.ts` | `validate()` on the 7 routes; the roster/enrollment branch reads the parsed query, the two inline 400s move to the schema; `requireFiles` |
| `src/controllers/citation-reason.controller.ts` | `validate({ params: idParams, body })` on `PUT /:id`, `validate({ params: idParams })` on `DELETE /:id`; drop `+req.params.id`. `GET /` and `GET /usage` unchanged |
| `src/controllers/withdrawal-reason.controller.ts` | same for `PUT /:id`/`DELETE /:id`; `validate({ query: withdrawalReasonListQuery })` on `GET /`, passing the parsed boolean |
| `src/services/withdrawal-reason.service.ts` | `findAll(institutionId, courseIds, includeInactive: boolean)`; `includesInactive()` removed (its parsing moves to the schema). `findOwned` may keep its `Number.isFinite` guard |
| `src/services/absence.service.ts` | drop the type, date-order and `isCalendarDate` checks; `createRange`/`update` take the parsed types |
| `src/services/justification.service.ts` | drop the `DATE_RE`/order checks in `findAll` and the empty `absenceIds` check in `create`; take the parsed types |
| `src/services/citation.service.ts` | drop the `time`/`date` checks in `create`/`update`, the `status` check in `findByEnrollment`, and the array/empty part of `assertReasonIds` (it keeps the "exist in this institution" 404) |
| `tests/attendance-request-validation.test.ts` | **new** — R1–R12, P3 (real app + DB) |
| `tests/absence-update.test.ts` | only the two English messages of S5 change to the new Spanish text |
| `tests/withdrawal-reasons.test.ts` | only the three values of S15 are removed from their loops |
| `tests/run.sh` | register the new file in both lists |

## Shared builders (`common.schema.ts`)

```ts
export const ID_PARAM_INVALID = 'El id debe ser un entero positivo';
export const ATTACHMENT_ID_INVALID = 'El id del adjunto debe ser un entero positivo';
export const ENROLLMENT_REQUIRED = 'La matrícula es obligatoria';

// path params: '/12' -> 12
export const idParam = (message = ID_PARAM_INVALID) =>
  z.string({ error: message }).regex(/^[1-9]\d*$/, { error: message }).transform(Number)
   .refine(Number.isSafeInteger, { error: message });
export const idParams = z.object({ id: idParam() });
export const attachmentParams = z.object({ id: idParam(), attachmentId: idParam(ATTACHMENT_ID_INVALID) });

// query: first value of a repeated key; '' counts as not sent (S7)
export const firstValue = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const emptyAsMissing = (v: unknown) => { const f = firstValue(v); return f === '' ? undefined : f; };
export const optionalQueryId = (name: string) =>
  z.preprocess(emptyAsMissing, idParam(`${name} debe ser un entero positivo`).optional());
export const optionalQueryDate = (name: string) =>
  z.preprocess(emptyAsMissing, calendarDate(`${name} debe tener formato YYYY-MM-DD`).optional());

// body
export const isCalendarDate = (value: string): boolean => { /* moved verbatim from absence.service.ts */ };
export const calendarDate = (message: string) =>
  z.string({ error: message }).refine(isCalendarDate, { error: message });
export const positiveId = (message: string) =>
  z.number({ error: message }).int({ error: message }).min(1, { error: message });
export const idList = (emptyMessage: string, itemMessage: string) =>
  z.array(positiveId(itemMessage), { error: emptyMessage }).min(1, { error: emptyMessage });
export const optionalText = (message: string) => z.string({ error: message }).nullable().optional();
```

`idParams` is the same builder for every resource, including the two reason controllers, so the 400 is
identical everywhere (`'El id debe ser un entero positivo'`, `location: 'params'`, `path: 'id'`).

`citation-reason.schema.ts` keeps its own `firstValue` today; switching it to the shared one is allowed
but not required. Strings are never transformed (S2): the builders only `refine`.

## Schemas

Field order in each `z.object` is the order of `issues` (feature 77 S5); it follows today's
first-failing-check order where one exists.

`absence.schema.ts`
- `absenceListQuery`: `enrollment_id`, `course_id`, `academic_year_id` (`optionalQueryId`), `date_from`,
  `date_to` (`optionalQueryDate`), `type` (preprocess `emptyAsMissing` + upper-case, then
  `z.enum(['F','AT'])` with `"type debe ser 'F' o 'AT'"`, optional), `is_justified`
  (`z.enum(['true','false'])` with `"is_justified debe ser 'true' o 'false'"`, optional). No date-order
  check (an inverted range keeps answering an empty list).
- `absenceCreate` (root `BODY_NOT_OBJECT`): `enrollmentId: positiveId(ENROLLMENT_REQUIRED)`,
  `type: z.enum(['F','AT'], { error: TYPE_INVALID })`, `dateFrom: calendarDate(DATE_FROM_INVALID)`,
  `dateTo: calendarDate(DATE_TO_INVALID)`, `notes: optionalText('Las notas deben ser texto')`, then
  `.refine(d => d.dateFrom <= d.dateTo, { error: RANGE_INVALID, path: ['dateTo'] })`.
- `absenceUpdate`: every field optional: `date: calendarDate('La fecha debe ser una fecha válida
  (YYYY-MM-DD)')`, `type`, `notes`, `photoSource: optionalText('photoSource debe ser texto')`.

`justification.schema.ts`
- `justificationListQuery`: the three ids, `date_from`/`date_to` with today's texts, then
  `.refine(q => !q.date_from || !q.date_to || q.date_from <= q.date_to, { error: 'date_from debe ser
  menor o igual a date_to', path: ['date_from'] })`.
- `justificationCreate`: `enrollmentId`, `reason: z.string({ error: REASON_REQUIRED }).refine(v =>
  v.trim().length > 0, { error: REASON_REQUIRED })`, `notifiedBy: optionalText('notifiedBy debe ser
  texto')`, `absenceIds: idList('Debe seleccionar al menos una falta', 'absenceIds debe contener ids
  enteros positivos')`.
- `justificationUpdate`: `reason: z.string({ error: 'El motivo debe ser texto' }).optional()` (empty
  allowed, S11), `notifiedBy`, `absenceIds: idList(...).optional()`.

`citation.schema.ts`
- `citationListQuery`: `course_id`, `academic_year_id`, `enrollment_id`, `status` (`z.enum(['pending',
  'closed'])`, today's text, optional), then a `superRefine`: `course_id` without `academic_year_id` →
  path `['academic_year_id']`, today's text; neither `course_id` nor `enrollment_id` → path `[]`,
  today's text. The handler keeps the branch: `course_id` → `findRoster`, else `findByEnrollment`.
- `citationCreate`: field order `time`, `date`, `enrollmentId`, `reasonIds`, `observations` (today's
  check order). `time`: `z.string({ error: TIME_REQUIRED }).min(1, { error: TIME_REQUIRED })
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, { error: TIME_FORMAT })`; `date`: same pattern with
  `DATE_REQUIRED` then `calendarDate(DATE_FORMAT)`; `reasonIds: idList('Debe seleccionar al menos un
  motivo', 'reasonIds debe contener ids enteros positivos')`; `observations: optionalText('Las
  observaciones deben ser texto')`.
- `citationUpdate`: `time: z.string({ error: TIME_EMPTY }).min(1, { error: TIME_EMPTY }).regex(...,
  TIME_FORMAT).optional()` — `null` and `''` give `'El campo time no puede estar vacío'`; `date:
  calendarDate(DATE_FORMAT).optional()`; `reasonIds: idList(...).optional()`; `observations`.

`withdrawal-reason.schema.ts`
- `withdrawalReasonListQuery = z.object({ include_inactive: z.preprocess(v => { const f =
  emptyAsMissing(v); return typeof f === 'string' ? f.toLowerCase() : f; }, z.enum(['1','true','0',
  'false'], { error: INCLUDE_INACTIVE_INVALID }).optional()).transform(v => v === '1' || v === 'true') })`
  with `INCLUDE_INACTIVE_INVALID = "include_inactive debe ser 'true', 'false', '1' o '0'"`. Absent → `false`.
  (`emptyAsMissing` is exported from `common.schema.ts` for this.) The lower-casing only feeds the
  enum; the handler receives a boolean, so S2 (no rewriting of stored values) does not apply.

## Routes

Order on every route: `requirePermission` → `validate()` → (multer → `requireFiles`) → handler
(conventions: validation after the permission check). Handlers cast to the inferred types
(`req.query as unknown as AbsenceListQuery`, `req.params as unknown as IdParams`) and stop using
`+req.params.id`.

| Route | `validate()` |
|---|---|
| `GET /absences`, `/justifications`, `/citations` | `{ query }` |
| `POST /absences`, `/justifications`, `/citations` | `{ body }` |
| `PUT /:id` (3 controllers) | `{ params: idParams, body }` |
| `DELETE /:id`, `PUT /citations/:id/close` | `{ params: idParams }` |
| `POST /:id/attachments` | `{ params: idParams }` **before** `uploadAttachments.array(...)`, so a bad id never writes a file (R1d) |
| `DELETE /:id/attachments/:attachmentId` | `{ params: attachmentParams }` |
| `PUT /citation-reasons/:id`, `PUT /withdrawal-reasons/:id` | `{ params: idParams, body: <existing feature 77 schema> }` |
| `DELETE /citation-reasons/:id`, `DELETE /withdrawal-reasons/:id` | `{ params: idParams }` |
| `GET /withdrawal-reasons` | `{ query: withdrawalReasonListQuery }`; handler passes `(req.query as unknown as WithdrawalReasonListQuery).include_inactive` |
| `GET /citation-reasons` | none (S1b: it reads no query) |

The multer `filename` callback reads `req.params.id`, which is now the parsed number; the generated name
is the same string.

## `requireFiles` (upload.middleware.ts)

```ts
export function requireFiles(field: string, message: string): RequestHandler
```

After multer: if `req.files` is not a non-empty array, `next(new RequestValidationError([{ location:
'body', path: field, message }]))`; else `next()`. It reuses the validation error type, so the answer is
`{ error, issues }` built by `errorMiddleware`. Called as `requireFiles('files', 'Debe adjuntar al menos
un archivo')`; the handler drops its inline `if (!files.length)`.

## Services

- Signatures take the inferred types (`AbsenceCreate`, `AbsenceUpdate`, `JustificationCreate`, …).
  `findAll` of absences keeps its `AbsenceFilters` shape (ids as numbers, `isJustified` string); the
  handler maps the parsed query into it.
- Removed (now in schemas): absence `Invalid type`, `dateFrom must be…`, `Invalid date` checks and
  `isCalendarDate`/`DATE_RE` (moved to `common.schema.ts`); justification `findAll` format/order checks
  and `create` empty check; citation `create`/`update` time/date checks, `findByEnrollment` status check,
  and the `Array.isArray`/empty branch of `assertReasonIds` (its parameter becomes `number[]`).
- Kept (need the database, P3): enrollment scope 404, withdrawn 409, `'El rango no contiene días
  hábiles'`, absence-of-another-enrollment 400, already-justified 409, guardian missing 400, guardian
  conflict 409, unknown reasons 404.
- `absence.update` keeps `if (data.date)`/`if (data.type)` assignment guards (they still skip absent
  fields). `justification.update` keeps `if (data.reason)` (S11).

## Testing

`tests/attendance-request-validation.test.ts` boots the five routers behind `authMiddleware` +
`institutionMiddleware` + `errorMiddleware` (same shape as `tests/absence-update.test.ts` /
`tests/citation-domain-events.test.ts`): a temporary institution, course, year, student, guardian,
enrollment, one absence, one justification, one citation with a reason, one citation reason and two
withdrawal reasons (one soft-deleted), a role with all CRUD flags on `absences`, `justifications`,
`citaciones`, `citation-reasons`, `withdrawal-reasons`, a user and token; cleanup of its own rows and files in
`after`. One `test()` per rule with its case table as rows (`t.test` per row). Every invalid case
asserts status 400, `error`, `issues[0].location`/`path`, and that the affected row count, row content
and `domain_events` count did not change. R1d and R11 send `multipart/form-data` with `FormData` and
check the uploads folder holds no new file for that record.

P1 is `tests/upload-limit-errors.test.ts` unedited. P2 is the full suite (`timeout 580 bash
tests/run.sh`) with only the S5 and S15 edits. P3 rows go in the new file (weekend range, absence of another
enrollment, enrollment without guardian): status 400, today's `error`, `issues` absent.

No test reads the text of `package.json`, the lockfile or any `src/` file.

## Discarded alternatives

- **Keep the English messages to avoid touching existing tests.** Rejected: the convention says no
  English text reaches a user, and `POST /api/absences` shows `'dateFrom must be on or before dateTo'`
  today when the range dialog has the dates inverted. Two assertions change; the frontend shows the new
  text with no change.
- **Add a `files` location to `validate()`.** Rejected: it widens the foundation's `ValidationLocation`
  contract for one check and multer must run between the two; a small `requireFiles` middleware that
  throws the same `RequestValidationError` gives the same answer shape without changing `validate()`.
- **Validate params after multer on upload routes.** Rejected: multer writes the files to disk first, so
  a bad id would need cleanup; validating first writes nothing.
- **Move the guardian/range/linkability checks into schemas with async refinements.** Rejected: they
  need the database and must run under the enrollment lock (conventions "Transactions and Locking");
  schemas stay pure.
- **Accept numeric strings for body ids (`z.coerce.number()`).** Rejected (S8): every frontend caller
  sends JSON numbers, so a 400 surfaces a client bug instead of hiding it; `z.coerce.number()` also
  accepts `true` as 1 (and `""` as 0), turning malformed input into a real id.
- **Return multer and file-type refusals in the `{ error, issues }` format too.** Rejected (S13): multer
  raises them while reading the upload, before any `validate()` step; the frontend reads only
  `err.error.error`, present in both formats, so the user sees no difference; unifying all upload error
  formats is a separate future feature.
- **Keep `include_inactive` permissive (any unknown value = "no").** Rejected: it hides a client typo
  (`include_inactive=yes` silently returns fewer reasons) and the convention is to reject, never guess;
  the frontend only sends `1`, so no caller is affected.
- **Give `GET /api/citation-reasons` an `include_inactive` schema.** Rejected (S1b): the route reads no
  query today; adding a parameter would be new behavior, not validation of an existing input.
- **Trim `reason`/`notes`/`observations` in the schema.** Rejected (S2): it would change stored values
  of valid requests, which this migration must not do.
