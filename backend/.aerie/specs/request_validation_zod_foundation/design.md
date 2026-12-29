# Design — Request validation with zod (foundation)

Layers, error handling and test conventions follow `docs/architecture.md` and `docs/conventions.md`;
this file only covers the decisions made inside them.

## Dependencies (D1)

- `pnpm add zod@^4` (zod 4: `{ error: '...' }` customizes every issue of a schema, including
  `invalid_type`, which is what lets `null`/`42`/missing share one message).
- `pnpm remove class-validator class-transformer`. Nothing in `src/` imports them today
  (`grep -rn "class-validator\|class-transformer" src tests` is empty), and `reflect-metadata` stays
  (TypeORM needs it).
- If pnpm answers "No matching version found", it is the stale metadata cache: retry with a fresh
  `--config.cache-dir`, do not add overrides.

## Files

| File | Change |
|---|---|
| `src/middleware/validate.middleware.ts` | **new** — `validate()`, `RequestValidationError`, `ValidationIssue` |
| `src/middleware/error.middleware.ts` | new first branch for `RequestValidationError` |
| `src/schemas/withdrawal-reason.schema.ts` | **new** — create/update schemas + inferred types |
| `src/schemas/citation-reason.schema.ts` | **new** — create/update schemas + inferred types |
| `src/schemas/common.schema.ts` | **new** — shared `reasonName`, `optionalDescription` builders, `BODY_NOT_OBJECT` message |
| `src/controllers/withdrawal-reason.controller.ts` | `validate({ body })` on POST and PUT |
| `src/controllers/citation-reason.controller.ts` | `validate({ body })` on POST and PUT |
| `src/services/withdrawal-reason.service.ts` | drop `assertValidName`/`normalizeDescription`; `create`/`update` take the parsed types |
| `src/services/citation-reason.service.ts` | drop `assertValidName`/`assertValidSeverity`; `create`/`update` take the parsed types |
| `docs/conventions.md`, `docs/architecture.md` | D2 |
| `tests/request-validation.test.ts` | **new** — R1, R2 (tiny Express app, no DB) |
| `tests/reason-body-validation.test.ts` | **new** — R3, R4, P2 (real app + DB) |
| `tests/run.sh` | register both new files in both lists |

`src/schemas/` is a new top-level folder: `docs/architecture.md` requires updating that file first, which
D2 does in the same change (T1).

## `validate.middleware.ts`

```ts
import { RequestHandler } from 'express';
import { z } from 'zod';

export type ValidationLocation = 'params' | 'query' | 'body';
export interface ValidationIssue { location: ValidationLocation; path: string; message: string }

export class RequestValidationError extends Error {
  readonly status = 400;
  constructor(readonly issues: ValidationIssue[]) { super(issues[0].message); }
}

export function validate(schemas: Partial<Record<ValidationLocation, z.ZodType>>): RequestHandler
```

- Parses in the fixed order `params`, `query`, `body` with `safeParse`, collecting every issue of every
  declared part (R1f, R2b) as `{ location, path: issue.path.join('.'), message: issue.message }`.
- Any issue → `next(new RequestValidationError(issues))`. No `res.*` here: `errorMiddleware` is the only
  place that answers errors (conventions "Error Handling").
- All valid → writes the parsed outputs back and calls `next()`:
  - `req.body = parsed` and `req.params = parsed`.
  - `req.query` is a getter on Express 5's request prototype, so plain assignment throws in strict mode;
    write it with `Object.defineProperty(req, 'query', { value: parsed, writable: true, configurable: true,
    enumerable: true })`. This is the one comment that earns its place in the file.
- Parts not declared are not touched (R1g).
- Handlers read the parsed body with a cast to the schema's inferred type
  (`req.body as WithdrawalReasonCreate`); no generic typed-handler wrapper in this feature.

## `error.middleware.ts`

First branch, before the multer branch and before `console.error` (a validation failure is a client
error, not something to log with a stack):

```ts
if (err instanceof RequestValidationError) {
  res.status(400).json({ error: err.message, issues: err.issues });
  return;
}
```

Every other branch is unchanged, so every other 400 keeps `{ error }` (S3).

## The 400 format (R2) — what goes into docs/conventions.md

```json
{
  "error": "El nombre del motivo no puede estar vacío",
  "issues": [
    { "location": "body", "path": "name", "message": "El nombre del motivo no puede estar vacío" },
    { "location": "body", "path": "severity", "message": "severity debe ser uno de: low, medium, high" }
  ]
}
```

- `error` — always the first issue's message, Spanish, ready to show to the user.
- `issues` — every failure; `path` is `''` when the whole part is wrong (R2d).
- Message rule for new schemas: every field sets its own Spanish message with `{ error: '...' }`; no zod
  default (English) message reaches a user. The root object of each body schema uses `BODY_NOT_OBJECT`
  (`'El cuerpo de la solicitud debe ser un objeto JSON'`).

### Frontend compatibility

Checked in `frontend/src/app`: `core/interceptors/error.interceptor.ts` only reacts to 401; every screen
reads the message as `err?.error?.error ?? '<fallback>'` (e.g. `admin/withdrawal-reason-dialog.component.ts`,
`admin/citation-reason-dialog.component.ts`, `shared/utils/withdrawal.util.ts`, which shows the message
for 400/403). Keeping `error` as the string means **no frontend change is required**. Possible frontend
follow-up (not here): highlight fields from `issues[].path`.

## Schemas

`common.schema.ts`:

```ts
export const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
export const NAME_REQUIRED = 'El nombre del motivo no puede estar vacío';
export const MAX_NAME_LENGTH = 150;
export const reasonName = () =>
  z.string({ error: NAME_REQUIRED }).trim()
   .min(1, { error: NAME_REQUIRED })
   .max(MAX_NAME_LENGTH, { error: `El nombre no puede superar ${MAX_NAME_LENGTH} caracteres` });
export const optionalDescription = () =>
  z.string({ error: 'La descripción debe ser texto' }).nullable().optional()
   .transform((v) => (v?.trim() ? v.trim() : null));
```

`withdrawal-reason.schema.ts`:

```ts
export const withdrawalReasonCreate = z.object({ name: reasonName(), description: optionalDescription() },
  { error: BODY_NOT_OBJECT });
export const withdrawalReasonUpdate = z.object({
  name: reasonName().optional(),
  description: z.string({ error: 'La descripción debe ser texto' }).nullable().optional()
    .transform((v) => (v === undefined ? undefined : v?.trim() ? v.trim() : null)),
}, { error: BODY_NOT_OBJECT });
export type WithdrawalReasonCreate = z.infer<typeof withdrawalReasonCreate>;
export type WithdrawalReasonUpdate = z.infer<typeof withdrawalReasonUpdate>;
```

The update keeps `undefined` distinct from `null` so the service still changes only the fields sent
(P1/P2: "sending only a name keeps the description"). The same pair exists for citation reasons, with
`severity: z.enum(['low','medium','high'], { error: 'severity debe ser uno de: low, medium, high' })`
between `name` and `description` (required on create, `.optional()` on update). The field order in
`z.object` is the issue order (S5).

## Services

- `withdrawal-reason.service.ts`: `create(institutionId, courseIds, data: WithdrawalReasonCreate)` uses
  `data.name`/`data.description` directly; `update(..., data: WithdrawalReasonUpdate)` assigns each field
  only when `!== undefined`. `MAX_NAME_LENGTH` moves to `common.schema.ts`. `findOwned` (404 for NaN id)
  and `includesInactive` are unchanged (S2).
- `citation-reason.service.ts`: same, plus `severity`. `findOwned` unchanged.
- No service keeps a duplicate of the schema checks: the controller is the only entry point of these
  `create`/`update` functions (`seedDefaults` does not call them).

## Testing

- `tests/request-validation.test.ts` builds a throwaway `express()` app with `express.json()`, a few
  routes using `validate()` with inline test schemas (body with a trim transform; query with
  `z.coerce.number()`; params with `z.coerce.number().int()`; a nested array field for R2c), a handler
  that echoes `{ body: req.body, query: req.query, params: req.params }` and counts its calls, then
  `errorMiddleware`. No DB, no auth. One `test()` per rule with a case table (R1 a–g, R2 a–f).
- `tests/reason-body-validation.test.ts` reuses the fixture shape of `tests/withdrawal-reasons.test.ts`
  (temporary institution, role with the `withdrawal-reasons`/`citation-reasons` create/update flags, user,
  `request()` helper, cleanup of its own rows in `after`), mounting both routers behind `authMiddleware`
  + `institutionMiddleware` + `errorMiddleware`. Each invalid case asserts status, `error`, the first
  `issues` entry and that the row count/row content did not change.
- P1 is the existing `tests/withdrawal-reasons.test.ts`, run unchanged.
- Dependency removal (D1) is verified by `pnpm install --frozen-lockfile`, `pnpm build` and
  `timeout 580 bash tests/run.sh` passing — no test reads `package.json`, the lockfile or `src/`.

## Discarded alternatives

- **`validate()` answers the 400 itself (`res.status(400).json(...)`).** Rejected: conventions make
  `errorMiddleware` the single place that turns an error into a response; throwing a typed error keeps
  that and lets a future service throw the same error.
- **A new `{ message, errors }` shape (closer to common API style).** Rejected: every frontend screen
  reads `err.error.error`; renaming the field would turn every validation message into the generic
  fallback until the frontend is migrated. Adding `issues` next to `error` is additive.
- **Schemas colocated in each controller file.** Rejected: the services take the inferred types, so
  they would import from controllers (a dependency pointing the wrong way). `src/schemas/` keeps
  controllers thin and lets later migrations share builders.
- **Keep the service-level `assertValidName`/`assertValidSeverity` as a second line of defense.**
  Rejected: two copies of the same rule drift; the controller is the only caller of these functions.
- **Global zod Spanish locale (`z.config(z.locales.es())`).** Not adopted in this feature: it is a
  process-wide side effect and the rule "every field sets its message" already guarantees Spanish text.
  It can be revisited when the remaining controllers migrate.
- **Migrating `guardians` as a third example.** Rejected (S1): it has no validation today, so it would
  add rules instead of demonstrating a migration.
