# Requirements — Request validation with zod (foundation)

## Request (verbatim)
Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Recorded description of the feature (verbatim, for context):

> Middleware validate(schema) con zod y formato único de error 400; quitar class-validator y
> class-transformer (instalados sin uso); migrar 2–3 recursos simples como ejemplo. Desde aquí todo
> endpoint nuevo valida con zod; el resto de los controllers se migra por grupos en features aparte. El
> errorInterceptor del frontend debe poder mostrar el nuevo error.

Out of scope (recorded): migrating all controllers in this feature.

## Assumptions
- S1: The two example resources are `withdrawal-reasons` and `citation-reasons` (the description says
  "migrar 2–3 recursos simples"). They are the two smallest CRUD catalogs with body validation today;
  `guardians` was discarded because it validates nothing now, so migrating it would add new rules
  instead of showing a migration.
- S2: Only the request **bodies** of `POST /` and `PUT /:id` of those two resources are migrated. The
  `:id` param and the `include_inactive` query keep their current handling, so an unknown or non-numeric
  id keeps answering exactly as today (the middleware still supports `params` and `query`, proven by its
  own test).
- S3: The "formato único de error 400" is the shape of the **validation** 400:
  `{ error: string, issues: [{ location, path, message }] }`. `error` stays a human-readable Spanish
  string because the frontend reads `err.error.error` in every screen (the `errorInterceptor` itself only
  handles 401). Other 400s thrown by services keep `{ error }` and gain nothing; they migrate with their
  controllers in later features.
- S4: The validation messages of the migrated endpoints are the exact strings the services answer today
  (`'El nombre del motivo no puede estar vacío'`, `'El nombre no puede superar 150 caracteres'`,
  `'severity debe ser uno de: low, medium, high'`), because `tests/withdrawal-reasons.test.ts` asserts
  them and the admin dialogs show `err.error.error` verbatim.
- S5: When several fields are invalid, `error` is the message of the **first** issue, in the order
  params, query, body and, inside each, the schema's field order (name, severity, description). This
  matches today's first-failing-check behavior (name is checked before severity).
- S6: Validation runs before the service, so a `PUT` with an invalid body on an unknown id now answers
  400 instead of 404. Only invalid input changes; a valid body on an unknown id still answers 404.
- S7: Inputs that today crash or are silently accepted become 400s: a missing/non-JSON body (today 500
  from reading `undefined.name`), a non-string, non-null `description` (today a 500 for citation reasons
  and a silent `null` for withdrawal reasons). Unknown body keys are stripped, as today they are ignored.
- S8: A malformed JSON body (rejected by `express.json()` before any route) keeps its current answer; it
  is not part of this format.
- S9: No frontend change is needed: the frontend keeps reading `err.error.error`. Showing `issues` per
  field is a possible frontend follow-up, not part of this feature.

## R1 — Request validation middleware
WHEN a route declares `validate({ body?, query?, params? })` with zod schemas, the system SHALL parse
each declared part of the request before the route handler runs and, IF any part is invalid, THEN SHALL
answer 400 without running the handler.

| Case | Input | Expected |
|---|---|---|
| a | valid body | handler runs; `req.body` is the schema's parsed output (transforms applied, e.g. trimmed strings) |
| b | body with keys the schema does not declare | handler runs; the undeclared keys are absent from `req.body` |
| c | invalid body | 400; handler not run |
| d | valid query declared | handler runs; `req.query` is the parsed output (e.g. a coerced number) |
| e | valid params declared | handler runs; `req.params` is the parsed output |
| f | invalid params and invalid body together | 400 listing the issues of both parts, params first |
| g | a part not declared in `validate()` | left untouched and never validated |

## R2 — Validation error format
IF a request fails `validate()`, THEN the system SHALL answer status 400 with a JSON body
`{ error, issues }` built by `errorMiddleware`.

| Case | Input | Expected |
|---|---|---|
| a | one invalid field | `issues` has one entry `{ location: 'body', path: '<field>', message }`; `error` equals that `message` |
| b | several invalid fields | one `issues` entry per failure, in the order of S5; `error` equals the first entry's `message` |
| c | nested field invalid (e.g. `items.0.id`) | `path` is the zod path joined with `.` |
| d | the body itself is not an object (missing body) | one issue with `path: ''` and message `'El cuerpo de la solicitud debe ser un objeto JSON'` |
| e | `location` values | one of `'params'`, `'query'`, `'body'` |
| f | any validation 400 | `error` is a non-empty string (the field the frontend reads as `err.error.error`) |

## R3 — Withdrawal reason body is validated by its schema
WHEN `POST /api/withdrawal-reasons` or `PUT /api/withdrawal-reasons/:id` receives a body, the system SHALL
validate it with `validate()` and SHALL write nothing when it is invalid.

| Case | Endpoint | Body | Expected |
|---|---|---|---|
| a | POST | `{}`, `{ name: null }`, `{ name: 42 }`, `{ name: '' }`, `{ name: '   ' }` | 400, `error` `'El nombre del motivo no puede estar vacío'`, `issues[0].path` `'name'` |
| b | POST | `name` of 151 characters (after trim) | 400, `error` `'El nombre no puede superar 150 caracteres'` |
| c | POST | `{ name: 'X', description: 42 }` | 400, `error` `'La descripción debe ser texto'`, `issues[0].path` `'description'` |
| d | POST | no body | 400, R2 case d |
| e | PUT | `{ name: '   ' }` or `{ name: null }` | 400, `error` `'El nombre del motivo no puede estar vacío'` |
| f | PUT | `{ name: '   ' }` on an unknown id | 400 (validation precedes the lookup, S6) |
| g | any of a–f | — | no row created or changed |

## R4 — Citation reason body is validated by its schema
WHEN `POST /api/citation-reasons` or `PUT /api/citation-reasons/:id` receives a body, the system SHALL
validate it with `validate()` and SHALL write nothing when it is invalid.

| Case | Endpoint | Body | Expected |
|---|---|---|---|
| a | POST | missing, `null`, numeric, empty or blank `name` (valid severity) | 400, `error` `'El nombre del motivo no puede estar vacío'` |
| b | POST | `name` of 151 characters (after trim) | 400, `error` `'El nombre no puede superar 150 caracteres'` |
| c | POST | missing `severity`, or `severity: 'urgent'` | 400, `error` `'severity debe ser uno de: low, medium, high'`, `issues[0].path` `'severity'` |
| d | POST | blank `name` and invalid `severity` | 400, `error` is the name message, `issues` has 2 entries (name, severity) |
| e | POST | `description: 42` | 400, `error` `'La descripción debe ser texto'` (today a 500) |
| f | PUT | `{ severity: 'x' }` | 400, severity message |
| g | PUT | `{ name: null }` | 400, name message |
| h | any of a–g | — | no row created or changed |

## P1 — Withdrawal reasons keep their behavior for valid input
The existing tests of `tests/withdrawal-reasons.test.ts` (listing, create, update, delete, permissions,
409 on duplicate name, 404 on unknown/non-numeric/foreign id) pass without being edited.

## P2 — Citation reasons keep their behavior for valid input
For a valid body the citation reason endpoints answer as today: POST answers 201 with the row, `name` and
`description` trimmed, a missing, `null` or blank `description` stored as `null`, `isActive` true; PUT
answers 200 and changes only the fields sent (`description: null` clears it); a duplicate name in the
institution answers 409; a valid body on an unknown id answers 404 `'Motivo de citación no encontrado'`.

## Deliverables verified outside tests
These acceptance items are not runtime behavior, so they have no test (per the request, no test reads the
text of `package.json`, the lockfile or `src/`). The reviewer checks them by reading the diff, and the
build plus the full suite prove the code still compiles and runs without the removed packages.

- D1: `class-validator` and `class-transformer` are removed from `package.json` and `pnpm-lock.yaml`;
  `zod` is added. Verified by `pnpm install --frozen-lockfile`, `pnpm build` and `tests/run.sh` passing.
- D2: `docs/conventions.md` gains a "Request validation" section (how to declare `validate()`, where
  schemas live, the 400 format of R2, the rule that every new endpoint validates with zod, the message
  language rule); `docs/architecture.md` lists `zod` under Dependencies instead of the class-validator
  note, and lists `src/schemas/` as a layer.
