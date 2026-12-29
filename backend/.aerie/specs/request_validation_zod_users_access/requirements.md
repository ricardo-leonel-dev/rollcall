# Requirements — Request validation with zod (users and access)

## Request (verbatim)
creo que ee una buena idea pasar todo a zod. Sí, crea las 5 con esa división, en este orden de números: Asistencia, Catálogo académico, Reportes y procesos, Usuarios y acceso, Estudiantes. Todas dependen de request_validation_zod_foundation. En cada spec, revisar qué mensajes de 400 lee el frontend.

Recorded description of the feature (verbatim, for context):

> Migrar la validación de params, query y body de estos controllers al middleware validate() con schemas
> zod en src/schemas/, siguiendo el patrón de request_validation_zod_foundation (feature 77). La spec debe
> revisar qué mensajes de 400 lee hoy el frontend en estos endpoints, porque el error pasa a ser
> { error, issues } con textos de zod, y preservar o coordinar los que se muestran al usuario.
> Controllers: auth, user, role, permission, notification-template.

Out of scope (recorded): migrating controllers of the other groups of the zod migration.

Decisions of the human on the first draft (verbatim):

> Lo que creo que debemos incluir es validar el formato correo, validar 'password strength' con las mejores practicas para password ... cambia a espanol 'A malformed JSON body still answers in English.'

> 12 length is ok

On the avatar preset catalog (verbatim): "it's low priority, leave it as it". Also decided: course and
module lists stay required (S9, recommendation accepted); S13 accepted as written; the frontend saves
without `catch` are frontend feature 113 `profile_and_user_saves_show_errors` (S19).

Decision of the human on the email (verbatim): "Dont worry for users, I'm still on staging environment and I
have 1 user. Make email required". `''` and `null` are rejected (R13, S20).

Decisions carried over from features 87, 88 and 89 (`request_validation_zod_attendance`,
`request_validation_zod_academic_catalog`, `request_validation_zod_reports_jobs`), applied here unless an
assumption below says otherwise: validation rejects and never rewrites; ids in JSON bodies are strict JSON
integers ≥ 1 (no `z.coerce`); an empty query parameter is "not sent" and a repeated one uses its first
value; multer refusals keep `{ error, detail? }`; database-dependent checks stay in the services and keep
`{ error }` without `issues`; Spanish messages are kept verbatim; validation runs after the authentication
and permission checks and before the service; a `PUT`/`POST` with no JSON body answers `BODY_NOT_OBJECT`;
unknown body fields are stripped.

## Assumptions
- S1: **Scope** is every route of the five controllers that reads params, query or body (17 routes):
  `POST /api/auth/login`, `PUT /api/auth/me`, `PUT /api/auth/me/password`, `PUT /api/auth/me/avatar`,
  `POST /api/auth/me/avatar/upload`; `GET /api/users`, `POST /api/users`, `PUT`/`DELETE /api/users/:id`,
  `PUT /api/users/:id/courses`, `PUT /api/users/:id/modules`; `POST /api/roles`, `PUT`/`DELETE
  /api/roles/:id`, `GET`/`PUT /api/roles/permissions/:roleId`; `PUT /api/notification-templates`.
  Routes that read no input get no schema (any query stays ignored): `POST /api/auth/logout`,
  `GET /api/auth/me`, `GET /api/roles`, `GET /api/permissions/me` (the whole permission controller),
  `GET /api/notification-templates`. `DELETE /api/notification-templates/:actionKey` gets no schema
  either: any string is a candidate key and only the catalog (a database read) decides, so it keeps its 404.
  The malformed-JSON answer (R15) is the one app-wide change.
- S2: **Login keeps its single message** `'username y password requeridos'` for every malformed field. A
  login request that fails validation is answered **before** the rate limiter and the service, exactly
  like today's missing-field request (feature 71 P1): it is not counted and records no access event. This
  **explicitly changes** one case: a non-string `username` or `password` (number, boolean, array, object)
  today reaches the limiter and the service (counted, and a `LoginFailed` event or a 500); after this
  feature it is a 400, not counted, no event. Every string value keeps today's path: a whitespace-only
  username, a username longer than 100 characters and a whitespace-only password are still attempts
  (counted, audited, 401). Login values are never trimmed or cut by validation. **The password policy
  (R14) never applies at login**: an existing account with a short or common password keeps logging in.
- S3: A login `POST` without a JSON body answers `'El cuerpo de la solicitud debe ser un objeto JSON'`
  (today a 500 TypeError). It is not counted and records no event.
- S4: **Column limits become 400s with Spanish texts** where the UI can reach them today as a 500 with the
  Postgres text (`value too long for type character varying(N)`): user `username` ≤ 100, `title` ≤ 50,
  `signatureLabel` ≤ 150 (user dialog and profile, no `maxlength`), role `name` ≤ 50 after normalization
  (role dialog), permission `resource` ≤ 100, avatar `preset` ≤ 493 (`'preset:' + preset` fits
  `avatar_url varchar(500)`). Unbounded `varchar` fields (`fullName`, `email`) and `TEXT` fields (role
  `description`, message `template`) get no length limit.
- S5: **No avatar preset catalog** (the preset list lives in the frontend only; the human: "leave it as
  it"). Email format and password strength are now in scope (R13, R14).
- S6: Text fields of users and profile (`fullName`, `title`, `signatureLabel`) accept a string
  (including `''`) or `null`, stored as sent (the dialogs send `null` for an empty title or signature).
  Any other type is a 400 (today a number is stored as its text). `email` is not one of them: it is
  required and must be a valid address (R13, S20).
- S7: User `username` on create rejects missing, non-string, empty and whitespace-only values (today `''`
  and `'   '` create a user; missing is a 500). It is not trimmed. `password` on create must be a string
  that passes R14 (missing is a 500 today). On edit, `password` is optional: `''` and `null` keep meaning
  "no change" (today's rule, the dialog omits it when empty) and are not checked by R14; any other
  non-string is a 400; any other string must pass R14.
- S8: `roleId` and `institutionId` in user bodies are strict JSON integers ≥ 1 or `null` (the dialog sends
  `null` when nothing is chosen). `isActive` on user and role edits must be a JSON boolean.
- S9: **Course and module assignment lists are required** (decided by the human). Today a missing
  `courseIds` or `moduleKeys` is read as `[]`, which for courses means "unrestricted for that year" (sees
  every course): a malformed request silently widens a user's scope. After this feature a missing or
  `null` list is a 400; an explicit `[]` keeps today's meaning. Every frontend caller and every existing
  test sends the list.
- S10: The module-key whitelist (`MODULE_KEYS`) moves from `user.service.ts` to the schema (the service
  keeps no copy of the rules) and keeps today's text `'Módulo(s) inválido(s): <keys>'`, listing every
  invalid item as today (`String(item)`, so a non-string item also lands there). Duplicates stay accepted.
- S11: **Role names keep today's normalization** (trim and lowercase), moved from `role.service.ts` to the
  schema, with today's text `'El nombre del rol es obligatorio'` for missing-on-create, `null`, non-string,
  empty and whitespace-only. The reserved and protected-role checks (409) stay in the service. Role
  `description` is a string or `null`, stored as sent (no trim).
- S12: **Unknown fields are stripped.** This closes a real hole on `PUT /api/roles/:id`, whose service does
  `Object.assign(role, req.body)`: today a superadmin request with `deletedAt` deletes a role (the
  superadmin role included, bypassing the protected-role 409), and `isActive: 'false'` (a string)
  deactivates the superadmin role because the guard compares with `=== false`. After this feature only
  `name`, `description` and `isActive` (boolean) reach the service. The user and profile services already
  read declared fields only, so stripping changes no answer there.
- S13: **Message template precedence** (accepted by the human). Today the action is looked up first, then
  the template is checked. The shape checks move to the schema (`actionKey` must be a string; `template` a
  non-blank string, not trimmed); the catalog lookup stays in the service as a 400 `'Acción inválida:
  <key>'` without `issues` (P3). So `{ actionKey: 'nope', template: '' }` now answers `'template es
  requerido'` instead of `'Acción inválida: nope'`. A non-string `actionKey` keeps today's text `'Acción
  inválida: <value>'` (now with `issues`). No frontend caller can send either.
- S14: **Precedence in general:** `error` is the first issue; issues follow the field order listed in
  design.md. A request that fails one check (every existing test row) keeps today's text. Shape checks now
  run before database checks, so an invalid body on an unknown user or role answers 400 instead of 404
  (e.g. `PUT /api/users/99999999/modules` with `['no-existe']`). The password-contains-username check
  (R14) needs the stored username on edit and own change, so it runs in the service, after the schema and
  after today's lookups (404 user, `'Contraseña actual incorrecta'`).
- S15: **Avatar upload:** `'Foto requerida'` moves to the validation format (`requireFile`). The
  file-type refusal answers **500 today** (its `fileFilter` error has no status, as the logo had before
  feature 88); it becomes **400 with the same text and `{ error }` only**. multer's size and count
  refusals keep their answers (P2).
- S16: Path ids (`:id`, `:roleId`) must be integers ≥ 1 written as digits; today `abc` reaches Postgres as
  `NaN` and answers 500. Validation runs after `requireInstitution`/`requirePermission`/`requireSuperadmin`,
  so the roles write routes still answer 403 to a non-superadmin before any validation (feature 63).
- S17: `GET /api/users?academic_year_id=` follows the shared query rule; `abc`, `0` and `12abc`, silently
  ignored today, become 400.
- S18: **Existing tests and seed.** Passwords: checked every suite that sets a password through the API:
  `user-domain-events` (`'TestPass123!'`, `'OtraClave123!'`, `'NuevaClave123!'`),
  `roles-write-superadmin-only` (`'TestPass123!'`). All have ≥ 12 code points, none contains its username,
  none may be in the blocklist (design.md lists them as forbidden entries); every other suite creates users
  by SQL with a bcrypt hash (no policy). No suite asserts the body parser's English text (R15). Login-only
  passwords of `access-events` (`'WhateverPassword123!'`, random ones) are never checked (S2).
  **Email (R13): these existing-test edits are allowed and required**, because the schema answers 400
  before the service (S14) for a create or user edit without a valid `email`. Each edit only adds a valid
  `email` to the body (or the expectation below); nothing else in the test changes:
  - `tests/user-domain-events.test.ts`, `POST /api/users` without `email`: lines 297, 333, 350, 374, 384,
    393, 403, 410, 1052, 1131, 1467 (the 403/400/404/409 rows at 374–410 must keep their service answers,
    so they need the `email` to reach the service). Line 319: the expected `UserCreated` snapshot
    `email: null` becomes the email sent at 297.
  - `tests/user-domain-events.test.ts`, `PUT /api/users/:id` without `email`: lines 454, 477, 481, 519,
    533, 560, 575, 1061, 1066, 1148, 1362, 1427, 1484 (560/575 are the 404 rows: same reason). Line 497
    already sends `'nuevo@correo.test'` (no edit).
  - `tests/user-domain-events.test.ts` line 547, "the same values record no event", sends `email: null`
    (the fixture user's stored email is `NULL`): it must first store an email for that user by SQL and send
    the same one, so the test still checks "same values, no event".
  - `tests/roles-write-superadmin-only.test.ts` line 499 (`POST /api/users` without `email`).
  - `tests/domain-events-actor-snapshot.test.ts` line 818 (`PUT /api/users/:id` with `{ fullName }` only).
  - **`PUT /api/auth/me`: no edit.** Every call either omits `email` (allowed, S20) or sends a valid one
    (`user-domain-events` 835, 1523; `notification-templates` 266 omits it).
  The line numbers are those of the current files; the implementer lists each edit (file, line, before,
  after) in `impl.md`, and stops and reports any other suite that fails because of R13 instead of
  loosening the schema.
  **Seed:** `src/seed.ts` writes the superadmin directly through the TypeORM repository (not through the
  API) with **no email** (stored `NULL`) and the hash of `'Admin2026!'` (10 characters). It is still created
  and still logs in (R13 e, R14 f): stored values are not re-checked. Consequences: the seeded superadmin
  must enter an email (and, when changing it, a 12+ character password) the first time they save it from
  the user dialog or the profile's name/email form; the seed itself is not changed. If a suite cannot pass
  with only the edits above (or a too-short test password lengthened to 12+ code points), the implementer
  stops and reports it (file, line, value).
- S19: **Not changed here (pre-existing, outside validation):** frontend saves with no `catch`
  (`saveProfile`, `saveSignature`, `choosePreset`, `deleteUser`, `updateUserCourses`,
  `updateUserModules`) show nothing on any error. They are frontend feature 113
  `profile_and_user_saves_show_errors`; until it ships, an empty or invalid email in the profile (R13) is
  refused without a visible message.
- S20: **Email is required** (decided by the human: "Make email required"; `''` and `null` rejected).
  Where it applies, checked in `frontend/src/app/features` (read only):
  - `POST /api/users`: required. `user-dialog` `save` always sends `email` (`''` when the field is empty).
  - `PUT /api/users/:id`: **required too.** `user-dialog` `save` in edit mode always sends `email` (the
    stored one, or `''`), and it is the only frontend caller of this route, so a missing `email` is a
    malformed request, not a partial update. Missing, `null`, `''` and whitespace-only are refused.
  - `PUT /api/auth/me`: **absent means "unchanged"; present must be a valid address.** The profile has two
    callers: `saveProfile` always sends `{ fullName, email }`, but `saveSignature` sends only `{ title,
    signatureLabel }`. Requiring `email` there would make every signature save a 400, so an omitted `email`
    keeps today's partial update (stored value unchanged); `null`, `''` and whitespace-only are refused.
    This is the one place where the request's "required" is read as "cannot be cleared": the human can ask
    for the stricter rule, which would need `saveSignature` to send the email (feature 113).
  Messages: missing, `null`, `''` or whitespace-only → `'El correo es obligatorio'`; a non-string →
  `'El correo debe ser texto'`; any other string that is not an address → `'El correo no tiene un formato
  válido'`. Format: zod 4's `z.email()` default pattern (ASCII local part, dotted domain, TLD of 2+ letters;
  no quoted local parts, no IP domains, no Unicode domains). The value is not trimmed or lower-cased:
  `' a@b.co'` is a 400 (format). No length limit is added (S4). No database constraint is added (the column
  stays nullable; no migration). **Existing users without an email** (or with an invalid one): only one
  user exists in staging (the human), so no production count is needed. Stored emails are not re-checked:
  such a user still logs in and is read, but must get a valid email on their next edit — the user dialog
  resends the stored value (`''` for `NULL`), so saving it answers 400 until a valid email is entered, and
  the profile's name/email save does the same; the profile signature save keeps working.
- S21: **Password policy** (R14, NIST SP 800-63B / OWASP), applied only where a password is set (user
  create, user edit with a new password, `newPassword` of own change); never to `currentPassword` or login.
  Length counts Unicode code points (`[...value].length`), not UTF-16 units: `'🔑'` counts 1. Minimum 12
  ("12 length is ok"), maximum 128. Spaces and any Unicode are allowed; no composition rules (no required
  digit, symbol or case); no trimming, truncation or Unicode normalization (normalizing would require login
  to normalize too and could stop existing hashes from matching).
- S22: **Maximum 128 vs bcrypt.** The project hashes with `bcrypt` 5 (`bcrypt.hash(…, 10)` in
  `user.service.ts`, `auth.service.ts`, `seed.ts`), which uses only the first **72 bytes** of the UTF-8
  input and ignores the rest without error. NIST requires accepting at least 64 characters; 64 code points
  can take up to 256 bytes, so no maximum ≥ 64 fits inside 72 bytes for every alphabet. 128 is chosen: it
  meets NIST with room, and it bounds the input (today the 10 MB JSON limit is the only bound). The
  consequence, stated plainly: for a password longer than 72 bytes (for example more than 72 ASCII
  characters, or more than 36 characters like `ñ`), the characters after byte 72 do not change the hash, so
  any password with the same first 72 bytes also logs in. The application does not cut anything itself.
  Removing that limit (pre-hashing before bcrypt, or another hash) changes the stored hash format and is a
  candidate follow-up, not part of this feature.
- S23: **Blocklist:** a static bundled list (a TypeScript module, so `tsc` ships it in `dist/`; no file
  read at runtime, no network call) of common and locale-relevant passwords of 12+ code points, compared
  after `toLowerCase()` with an exact match (`'Password1234'` is refused like `'password1234'`). Shorter
  common passwords need no entry (the minimum already refuses them). The list is curated once (design.md
  gives the required entries and the forbidden ones); it is not configurable.
- S24: **Contains the username:** refused when `password.toLowerCase()` contains `username.toLowerCase()`
  and the username has **3 or more code points** (a 1–2 character username would refuse almost any
  password). On create the username is the one in the body; on edit and own change, the stored one.
  Repetitive or sequential strings (`'aaaaaaaaaaaa'`) are refused only if they are in the blocklist; no
  pattern detector is added.
- S25: **Malformed JSON body** (R15) is app-wide: `express.json()` in `src/app.ts` parses every `/api`
  route, and its parse error goes straight to `errorMiddleware`, before any router, authentication or
  validation. So the answer is the same on every route (also unauthenticated: a malformed body is a 400
  before the 401, as today), it is not counted by the login limiter and records no event (as today). Only
  the text changes, to Spanish, in the project's `{ error }` shape (no `issues`: no field was read; no
  `detail`, which would carry the parser's English text). It is not logged as a server error. Other body
  parser errors (413 too large, 415 charset) keep today's answers.

## Frontend 400 audit

Checked in `frontend/src/app` (every caller of these endpoints). The global `errorInterceptor` only reacts
to 401. "Reachable" means the UI can actually send a request that fails that check.

| Endpoint | Frontend caller | What it shows on a 400 | 400 texts today → after | Reachable from UI | Frontend change |
|---|---|---|---|---|---|
| `POST /api/auth/login` | `login.component` `onLogin` → `auth.service` `loginSetup` | `err.error.error ?? 'Usuario o contraseña incorrectos…'` in the alert | `'username y password requeridos'` kept; `'Credenciales inválidas'` (401) and the 429 text unchanged; no password policy (S2) | no: `onLogin` returns early on an empty field; whitespace stays a 401 attempt (S2) | none |
| `PUT /api/auth/me` | `profile.component` `saveProfile` (`{ fullName, email }`), `saveSignature` (`{ title, signatureLabel }`, `null` when empty) | nothing (no `catch`, S19 → feature 113) | none (long title/signature a 500) → R2 texts; empty or invalid email in `saveProfile` → R13 texts (`saveSignature` omits `email`: unaffected, S20) | yes: title > 50, signature > 150, empty email (`''`), invalid email (`type="email"` does not block the save) | **coordinated, feature 113:** email field required in the profile form; feature 113 shows the text |
| `PUT /api/auth/me/password` | `profile.component` `savePassword` | `err.error.error ?? 'No se pudo cambiar la contraseña'` | `'currentPassword y newPassword requeridos'` kept; `'Contraseña actual incorrecta'` (service) kept; R14 texts new | yes: a new password under 12 characters, common, or with the username | none required (the toast shows the text); follow-up: a hint under "Nueva contraseña" |
| `PUT /api/auth/me/avatar` | `profile.component` `choosePreset` (`{ preset: id }` from the catalog) | nothing (no `catch`) | `'preset requerido'` kept + length text new | no | none |
| `POST /api/auth/me/avatar/upload` | `profile.component` `onAvatarFile` (`photo`) | `err.error.error ?? 'No se pudo subir la foto'` | `'Foto requerida'` kept; file type 500 → 400 same text (S15); size text unchanged | file type only via "all files" in the picker (`accept` filters images); no file guarded by `files?.[0]` | none |
| `GET /api/users` | `admin.component` `loadAll` (`academic_year_id` from the selected year, a number) | nothing | none → R5 text | no | none |
| `POST /api/users` | `user-dialog` `save` | `err.error.error ?? 'Error al guardar'` | none (long username/title/signature: raw Postgres text; blank username: created) → R6 texts; R13, R14 texts new; `'institutionId es requerido para este rol'`, the superadmin-role 403, `'Registro duplicado'` unchanged | yes: whitespace-only or long username, long title/signature, empty or invalid email, short/common password | **coordinated, feature 113:** email field required in `user-dialog` (and in `canSave`); follow-up: a hint under "Contraseña" |
| `PUT /api/users/:id` | `user-dialog` `save` | same toast | none → R5/R7 texts; R13, R14 texts new | yes: long title/signature, empty or invalid email (also a stored empty or invalid one, S20), short/common new password | same coordinated change (feature 113) and follow-up |
| `DELETE /api/users/:id` | `admin.component` `deleteUser` (no `catch`) | nothing | none → R5 text | no (id from the loaded row) | none |
| `PUT /api/users/:id/courses` | `user-permissions-dialog` `save`; `admin.component` `updateUserCourses` (no `catch`) | dialog: `err.error.error ?? 'Error al guardar permisos'` | none → R8 texts; the 404s unchanged | no: numbers from the selected year and loaded courses | none |
| `PUT /api/users/:id/modules` | same two callers | same | `'Módulo(s) inválido(s): …'` kept (now with `issues`) | no: keys from the frontend catalog | none |
| `POST /api/roles`, `PUT /api/roles/:id` | `role-dialog` `save` (`rolePayload`) | `roleFailureMessage` = `err.error.error` or `'Error al guardar'` | `'El nombre del rol es obligatorio'` kept; name > 50 today a 500 with Postgres text → R10 text; the 403/409 texts unchanged | yes: whitespace-only or long name | none |
| `DELETE /api/roles/:id` | `admin.component` | backend text | none → R5 text | no | none |
| `GET`/`PUT /api/roles/permissions/:roleId` | `admin.component` `loadPermissions`/`savePermissions` (sends the loaded rows), `user-permissions-dialog` (GET) | PUT: `roleFailureMessage(err, 'Error al guardar los permisos')` | none → R5/R11 texts | no: the rows come from the GET | none |
| `GET /api/permissions/me` | `permission.util` `OWN_PERMISSIONS_URL` | — | no input, no schema (S1) | — | none |
| `PUT /api/notification-templates` | `whatsapp-templates-tab` `saveCard` | `err.error.error ?? 'No se pudo guardar el mensaje'` | `'template es requerido'` and `'Acción inválida: <key>'` kept (S13) | no: Save is disabled for a blank text; keys from the catalog | none |
| `DELETE /api/notification-templates/:actionKey` | `restoreCard` | `err.error.error ?? 'No se pudo restaurar el mensaje'` | no schema (S1); 404 unchanged | — | none |
| any route (malformed JSON, R15) | none: `HttpClient` serializes bodies with `JSON.stringify` | — | the body parser's English text → R15 text | no | none |

Result: every text the UI can show either keeps its text, replaces a raw Postgres text (or a silent save)
with a Spanish one, or is a new Spanish R13/R14 text shown by the existing toast. **Coordinated frontend
change (frontend feature 113 `profile_and_user_saves_show_errors`, not this spec):** mark the email field
required in `user-dialog` (create and edit, including `canSave`) and in the profile's name/email form, so
an empty email is caught before the 400 `'El correo es obligatorio'`; without it the dialog shows that text
in its toast and the profile refuses silently (S19). **Other frontend follow-up (not in this spec):** a hint "Mínimo 12 caracteres" under
the password fields of `user-dialog` ("Contraseña" / "Nueva contraseña") and `profile.component` ("Nueva
contraseña"), so the rule is known before the 400; and feature 113 for the profile saves without `catch`.

## R1 — Login body
WHEN `POST /api/auth/login` receives a body, the system SHALL validate it with `validate({ body })` before
the rate limiter and the service, and IF it is invalid THEN SHALL answer 400 in the validation format, count
no attempt and record no access event.

| Case | Body | Expected `error` / `path` |
|---|---|---|
| a | `username` or `password` missing, `null`, `''` | `'username y password requeridos'` (today) / the field |
| b | `username` or `password` = `123`, `true`, `['a']`, `{}` | same text / the field |
| c | no JSON body | `'El cuerpo de la solicitud debe ser un objeto JSON'`, `path` `''` |
| d | ten requests of a–c from one address, then three wrong passwords with a limit of 3 | the three answer 401 and only the next one 429 (nothing of a–c was counted) |
| e | any of a–c | no `LoginFailed`/`LoginSucceeded`/`LoginRateLimited` event was recorded; the limiter store received no `read`/`addFailure` call |
| f | `username` `'   '`; `username` of 101 characters; `password` `'   '` on an existing user | 401 `'Credenciales inválidas'`, one counted failure and one `LoginFailed` event each (today, S2) |
| g | a valid login with an extra field `{ username, password, role: 'superadmin' }` | 200, today's token and user |

## R2 — Own profile edit
WHEN `PUT /api/auth/me` receives a body, the system SHALL validate it with `validate({ body })` and IF it is
invalid THEN SHALL answer 400 in the validation format, change nothing and record no `UserUpdated` event.

| Case | Body | Expected `error` / `path` |
|---|---|---|
| a | `fullName` = `5`, `true`, `{}` | `'El nombre completo debe ser texto'` / `fullName` |
| b | `email` = `5` | `'El correo debe ser texto'` / `email` (required and format: R13) |
| c | `title` = `5`; `title` of 51 characters | `'El título debe ser texto'` / `'El título no puede superar 50 caracteres'` |
| d | `signatureLabel` = `5`; of 151 characters | `'La firma debe ser texto'` / `'La firma no puede superar 150 caracteres'` |
| e | no JSON body | `'El cuerpo de la solicitud debe ser un objeto JSON'` (today a 200 no-op) |
| f | `{ fullName: 'A', email: 'a@correo.test' }`; `{ title: null, signatureLabel: null }` (no `email`, `saveSignature`); `title` of 50 characters | 200, stored as sent; the stored email unchanged when omitted (today) |
| g | `{ fullName: 'B', isActive: false, roleId: <other>, username: 'x' }` | 200, only `fullName` changed |

## R3 — Own password change
WHEN `PUT /api/auth/me/password` receives a body, the system SHALL validate it with `validate({ body })` and
IF `currentPassword` or `newPassword` is missing, `null`, `''` or not a string THEN SHALL answer 400
`'currentPassword y newPassword requeridos'` (today's text) with `path` the field, leave the stored hash
unchanged and record no event. A present `newPassword` is then checked by R14.

| Case | Body | Expected |
|---|---|---|
| a | each field missing, `null`, `''`, `123` | 400 as above |
| b | no JSON body | 400 `BODY_NOT_OBJECT` |
| c | right `currentPassword` and a new one that passes R14 | 200 `'Contraseña actualizada'`; the new password logs in (today) |
| d | `currentPassword` of 5 characters (right) and a valid new one | 200: `currentPassword` is never checked by R14 |

## R4 — Own avatar (preset and photo)
WHEN `PUT /api/auth/me/avatar` or `POST /api/auth/me/avatar/upload` arrives, the system SHALL validate the
`preset` body or require the `photo` file (JPG, PNG or WEBP), and IF the input is invalid THEN SHALL answer
400 and leave `avatar_url` unchanged.

| Case | Request | Expected |
|---|---|---|
| a | preset: `preset` missing, `null`, `''`, `5` | 400 `'preset requerido'` (today), `path` `preset` |
| b | preset: `preset` of 494 characters | 400 `'preset no puede superar 493 caracteres'` |
| c | preset: `{ preset: 'owl' }` | 200, `avatarUrl` `'preset:owl'` (today) |
| d | upload: multipart without `photo`; a JSON request | 400 `'Foto requerida'` (today), `issues[0]` `{ location: 'body', path: 'photo' }` |
| e | upload: a `photo` of type `application/pdf` | 400 `'Solo se permiten imágenes JPG, PNG o WEBP'` (today a 500), body `{ error }` only; no file written in `uploads/avatars` |
| f | upload: a valid PNG | 200, `avatarUrl` under `/api/uploads/avatars/` (today) |

## R5 — Record ids in the path and the user list filter
WHEN a route of the user or role controller has `:id` or `:roleId`, or `GET /api/users` receives
`academic_year_id`, the system SHALL validate it (`validate({ params })` after the permission check,
`validate({ query })`) and IF it is not an integer ≥ 1 THEN SHALL answer 400 and change nothing.

| Case | Request | Expected |
|---|---|---|
| a | `PUT` (valid body), `DELETE` on `/api/users/abc`, `/0`, `/1.5`; `PUT /api/users/abc/courses`, `/abc/modules` with valid bodies | 400 `'El id debe ser un entero positivo'` (`location: 'params'`, `path` `id`); no user row, assignment or event changed |
| b | superadmin `PUT`/`DELETE /api/roles/abc`; `GET`/`PUT /api/roles/permissions/abc` | same text, `path` `id` / `roleId`; no role or permission row changed |
| c | a non-superadmin on any roles write route with a bad id | 403 `'Solo un superadmin puede modificar roles y permisos'` (feature 63, first) |
| d | a valid id that does not exist (`99999999`) with a valid body | today's 404 (`'Usuario no encontrado'`, `'Rol no encontrado'`) |
| e | `GET /api/users?academic_year_id=` `abc`, `0`, `-1`, `1.5`, `12abc` | 400 `'academic_year_id debe ser un entero positivo'` (`location: 'query'`) |
| f | `academic_year_id=`; no query | 200, every user with `courseIds: []` (today) |
| g | `academic_year_id=<Y>&academic_year_id=abc` | 200, the `courseIds` of year Y |

## R6 — User creation body
WHEN `POST /api/users` receives a body, the system SHALL validate it with `validate({ body })` and IF it is
invalid THEN SHALL answer 400 in the validation format, create no user and record no `UserCreated` event.

| Case | Body (otherwise valid) | Expected `error` / `path` |
|---|---|---|
| a | `username` missing, `null`, `5`, `''`, `'   '` | `'El nombre de usuario es obligatorio'` / `username` |
| b | `username` of 101 characters | `'El nombre de usuario no puede superar 100 caracteres'` |
| c | `password` missing, `null`, `5`, `''` | `'La contraseña es obligatoria'` / `password` (strength: R14) |
| d | `roleId` = `'3'`, `0`, `1.5` | `'roleId debe ser un entero positivo'` |
| e | `institutionId` = `'3'`, `0` (superadmin caller) | `'institutionId debe ser un entero positivo'` |
| f | `fullName`/`email`/`title`/`signatureLabel` as R2 a–d | R2's texts |
| g | no JSON body | `BODY_NOT_OBJECT` |
| h | the dialog's body (`fullName: ''`, `email: 'ana@correo.test'`, `roleId: <id>`, `institutionId: null`, `title: null`, `signatureLabel: null`, a valid password) by an admin | 201, the user stored as today in the admin's institution |
| i | a body with `isActive: false`, `deletedAt`, `avatarUrl` | 201, the user active, not deleted, no avatar |

## R7 — User edit body
WHEN `PUT /api/users/:id` receives a body, the system SHALL validate it with `validate({ body })` and IF it is
invalid THEN SHALL answer 400 in the validation format, change nothing and record no `UserUpdated` event.

| Case | Body (otherwise valid: every row also sends a valid `email`, R13) | Expected `error` / `path` |
|---|---|---|
| a | `password` = `5`, `{}` | `'La contraseña debe ser texto'` / `password` |
| b | `roleId` = `'3'`, `0` | `'roleId debe ser un entero positivo'` |
| c | `isActive` = `'false'`, `1`, `null` | `'isActive debe ser true o false'` |
| d | `fullName`/`email`/`title`/`signatureLabel` as R2 a–d | R2's texts |
| e | no JSON body | `BODY_NOT_OBJECT` (today a 200 no-op) |
| f | `password: ''`; `password: null` | 200, the stored hash unchanged (today; R14 not applied) |
| g | the dialog's body (`email: 'ana@correo.test'`, `roleId: null`, `title: null`) | 200, stored as sent (today) |
| h | `{ username: 'otro', institutionId: <other> }` | 200, neither changed (today) |

## R8 — User course assignment body
WHEN `PUT /api/users/:id/courses` receives a body, the system SHALL validate it with `validate({ body })` and
IF it is invalid THEN SHALL answer 400 in the validation format, leave the assignments unchanged and record
no `UserCoursesChanged` event.

| Case | Body | Expected `error` / `path` |
|---|---|---|
| a | `academicYearId` missing, `'5'`, `0`, `1.5` | `'academicYearId debe ser un entero positivo'` / `academicYearId` |
| b | `courseIds` missing, `null`, `'1,2'`, `{}` | `'courseIds debe ser una lista de enteros positivos'` / `courseIds` (S9) |
| c | `courseIds` = `['5']`, `[0]`, `[1.5]` | same text / `courseIds.0` |
| d | `{ academicYearId: <Y>, courseIds: [] }` | 200, the year's assignments cleared (today) |
| e | `courseIds` with a repeated id | 200, stored once (today) |

## R9 — User module assignment body
WHEN `PUT /api/users/:id/modules` receives a body, the system SHALL validate it with `validate({ body })` and
IF it is invalid THEN SHALL answer 400 in the validation format, leave the modules unchanged and record no
`UserModulesChanged` event.

| Case | Body | Expected `error` / `path` |
|---|---|---|
| a | `moduleKeys` missing, `null`, `'admin'` | `'moduleKeys debe ser una lista de módulos'` / `moduleKeys` (S9) |
| b | `['no-existe']`; `['absences', 'x', 5]`; `['citation-reasons']` | `'Módulo(s) inválido(s): no-existe'` / `'Módulo(s) inválido(s): x, 5'` / `'Módulo(s) inválido(s): citation-reasons'` (today's texts) / `moduleKeys` |
| c | `['no-existe']` on user `99999999` | 400 as b (shape before lookup, S14) |
| d | `[]`; `['students', 'absences', 'absences']` | 200, stored as today (`[]`; `['absences', 'students']`) |

## R10 — Role body
WHEN `POST /api/roles` or `PUT /api/roles/:id` receives a body (superadmin caller), the system SHALL validate
it with `validate({ body })`, normalize `name` as today, pass only the declared fields to the service, and IF
it is invalid THEN SHALL answer 400 in the validation format and change no role.

| Case | Request | Expected |
|---|---|---|
| a | create with `name` missing, `null`, `5`, `''`, `'   '`; update with `name` `null`, `5`, `''`, `'   '` | 400 `'El nombre del rol es obligatorio'` (today), `path` `name` |
| b | `name` of 51 characters after trim | 400 `'El nombre del rol no puede superar 50 caracteres'` |
| c | `description` = `5` | 400 `'La descripción debe ser texto'` |
| d | update `isActive` = `'false'`, `0` | 400 `'isActive debe ser true o false'`; on the superadmin role too (today `'false'` deactivates it) |
| e | create/update `{ name: '  Docente_X ' }` | 201/200, stored `'docente_x'` (today) |
| f | update the superadmin role with `{ deletedAt: '2026-01-01' }`; a normal role with `{ deletedAt: '2026-01-01', description: 'x' }` | 200; `deleted_at` stays `NULL` on both, the normal role's description is `'x'` (today both roles are soft-deleted) |
| g | no JSON body | 400 `BODY_NOT_OBJECT` |
| h | update the superadmin role with `{ description: 'x' }` | 200 (today) |

## R11 — Role permissions body
WHEN `PUT /api/roles/permissions/:roleId` receives a body (superadmin caller), the system SHALL validate it
with `validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation format and upsert no
permission.

| Case | Body | Expected `error` / `path` |
|---|---|---|
| a | no body, `{}`, `'x'` | `'El cuerpo de la solicitud debe ser una lista de permisos'` / `''` |
| b | an item with `resource` missing, `''`, `'   '`, `5` | `'El recurso es obligatorio'` / `<i>.resource` |
| c | `resource` of 101 characters | `'El recurso no puede superar 100 caracteres'` |
| d | an item with `canRead`/`canCreate`/`canUpdate`/`canDelete` missing, `'true'`, `1` | `'<flag> debe ser true o false'` / `<i>.<flag>` |
| e | a valid list in which only the second item is invalid | 400; the first item was not upserted either |
| f | `[]` | 200, the role's current permissions (today) |
| g | the rows of a GET sent back (with `id`, `roleId`, timestamps) | 200, same permissions (today) |

## R12 — Message template body
WHEN `PUT /api/notification-templates` receives a body, the system SHALL validate it with
`validate({ body })` and IF it is invalid THEN SHALL answer 400 in the validation format, write no template
and record no `UserMessageTemplateChanged` event.

| Case | Body | Expected `error` / `path` |
|---|---|---|
| a | `template` missing, `null`, `5`, `''`, `'   '` (valid `actionKey`) | `'template es requerido'` (today) / `template` |
| b | `actionKey` missing, `5` | `'Acción inválida: undefined'` / `'Acción inválida: 5'` (today's texts) / `actionKey` |
| c | no JSON body | `BODY_NOT_OBJECT` (today a 500) |
| d | `{ actionKey: 'absences', template: '  hola  ' }` | 200, stored `'  hola  '` (not trimmed, today) |
| e | `{ actionKey: 'absences', template: 'x', userId: <other> }` | 200, written for the caller only (today) |

## R13 — Email required and well-formed
WHEN `POST /api/users` or `PUT /api/users/:id` receives a body, or `PUT /api/auth/me` receives a body that
contains `email`, the system SHALL require `email` to be a valid email address (S20), and IF it is missing
(user routes only), `null`, `''` or whitespace-only THEN SHALL answer 400 `'El correo es obligatorio'`, IF it
is another non-address string THEN SHALL answer 400 `'El correo no tiene un formato válido'` (`path` `email`
in both), and SHALL then change nothing and record no event.

| Case | Route and `email` | Expected |
|---|---|---|
| a | each of the three routes with `'ana'`, `'ana@'`, `'@correo.test'`, `'ana@correo'`, `'ana @correo.test'`, `' ana@correo.test'`, `'ana@@correo.test'` | 400 `'El correo no tiene un formato válido'`; no user created or changed, no `UserCreated`/`UserUpdated` event |
| b | each of the three routes with `null`, `''`, `'   '`; `POST /api/users` and `PUT /api/users/:id` without `email` | 400 `'El correo es obligatorio'`, `path` `email`; nothing created or changed, no event |
| c | each route with `'Ana.Perez+lista@colegio.edu.ec'` | 200/201, stored exactly as sent (no lower-casing) |
| d | `PUT /api/users/:id` of a user whose stored email is `'invalido'`, and of one whose stored email is `NULL` (both written by SQL), with the dialog's body resending it (`'invalido'` / `''`) | 400 (format / required, S20); the same edit with `email: 'ana@correo.test'` → 200, stored |
| e | `POST /api/auth/login` of those two users | 200 (stored emails are not re-checked) |
| f | `PUT /api/auth/me` without `email` (`{ title: 'Lic.', signatureLabel: null }`, `saveSignature`) by a user whose stored email is `NULL` | 200, `title` stored, email still `NULL` (S20) |

## R14 — Password policy
WHEN a password is set — `password` on `POST /api/users`, a non-empty string `password` on
`PUT /api/users/:id`, or `newPassword` on `PUT /api/auth/me/password` — the system SHALL refuse it with 400
IF it has fewer than 12 or more than 128 Unicode code points, matches a blocklist entry (case-insensitive),
or contains the username (S24), and SHALL then store no hash, change nothing and record no event. The
system SHALL NOT apply this policy at login or to `currentPassword`.

| Case | Password (each of the three routes unless noted) | Expected |
|---|---|---|
| a | `'Corta12345!'` (11); `'ñandú-feliz'` (11 code points, 11 UTF-16 units); `'🔑🔑🔑🔑🔑🔑🔑🔑🔑🔑🔑'` (11 code points, 22 UTF-16 units) | 400 `'La contraseña debe tener al menos 12 caracteres'`, `path` the field |
| b | `'🔑🔑🔑🔑🔑🔑🔑🔑🔑🔑🔑🔑'` (12 code points); `'mi clave del colegio'` (spaces); `'   doce espacios '` with leading and trailing spaces (17) | 200/201; the exact string, untrimmed, logs in afterwards |
| c | 129 code points; 128 code points | 400 `'La contraseña no puede superar 128 caracteres'`; 128 → 200/201 and logs in |
| d | `'123456789012'`, `'contraseña123'`, `'password1234'`, `'Password1234'`, `'QWERTYUIOP12'` | 400 `'La contraseña es demasiado común; elige otra'`, `path` the field |
| e | with `U` the test user's username (prefixed, 3+ code points): create of `U` with `'Clave-' + U.toUpperCase() + '-2026'`; edit of `U` with `'xx ' + U + ' xx'`; own change by `U` with `'soy-' + U + '-del-colegio'` | 400 `'La contraseña no puede contener el nombre de usuario'` (service, `{ error }` without `issues`); create of a 2-code-point username (S24, free in the test database, removed after) with a 12+ password containing it → 201 |
| f | login of a user whose stored hash is of `'Admin2026!'` (10 characters, the seed's password, written by SQL) and of `'password1234'` | 200, today's token: the policy never runs at login |
| g | own change with a wrong `currentPassword` and a new password of 5 characters | 400 `'La contraseña debe tener al menos 12 caracteres'` (schema runs first, S14) |
| h | own change by `U` with a wrong `currentPassword` and `'soy-' + U + '-del-colegio'` | 400 `'Contraseña actual incorrecta'` (service lookups first, S14) |
| i | any refusal of a–e on edit or own change | the stored hash is unchanged (old password still logs in), no `UserUpdated` event; on create, no user and no `UserCreated` event |

## R15 — Malformed JSON body
WHEN a request to any `/api` route carries `Content-Type: application/json` and a body the JSON parser
cannot parse, the system SHALL answer 400 `{ error: 'El cuerpo de la solicitud no es un JSON válido' }`
(no `issues`, no `detail`) instead of the parser's English message, without reaching any router.

| Case | Request | Expected |
|---|---|---|
| a | `POST /api/auth/login` with `{"username": "a",` | 400, body exactly `{ error: 'El cuerpo de la solicitud no es un JSON válido' }`; no counted attempt, no access event |
| b | an authenticated `PUT /api/users/:id` with `{bad}`; an unauthenticated `PUT /api/roles/1` with `{bad}` | 400, same body (before authentication, as today's 400), nothing changed |
| c | a body that is a bare JSON string (`"hola"`, rejected by the parser's strict mode) | 400, same body |
| d | a JSON body larger than the parser limit | today's answer (not this text) |
| e | a well-formed JSON body | parsed as today (every other R's rows) |

## P1 — Login counting and audit keep their behavior
`tests/login-rate-limit.test.ts`, `tests/login-rate-limit-redis.test.ts` and `tests/access-events.test.ts`
pass unedited: well-formed logins are counted, blocked, cleared and audited (`LoginSucceeded`, `LoginFailed`
with its three reasons, `LoginRateLimited`) exactly as today, and the 429 keeps its text and `Retry-After`.

## P2 — Valid requests and uploads keep their behavior
`timeout 580 bash tests/run.sh` and `timeout 580 bash tests/run-institutions.sh` pass with no test edited
beyond the email edits listed in S18. This covers user creation/edit/delete events (with their 12+ character passwords and, after the S18 edits, valid emails),
course and module assignments, roles write access (superadmin-only, feature 63), own permissions
(`GET /api/permissions/me`), message templates and the avatar size refusal of
`tests/upload-limit-errors.test.ts`.

## P3 — Database- and service-dependent answers keep `{ error }`
These answers keep their status and text and gain no `issues`: login 401 `'Credenciales inválidas'`, 429
`'Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde.'`, 400 `'Contraseña actual
incorrecta'`, 403 `'Solo un superadmin puede asignar el rol superadmin'`, 400 `'institutionId es requerido
para este rol'`, 404 `'Institution not found'`, 409 `'Registro duplicado'` (duplicate username), 404
`'Academic year not found'` and `'One or more courses not found'` (course assignment), 409 `'El nombre
superadmin está reservado'` and `'El rol superadmin no se puede modificar ni eliminar'`, 400 `'Acción
inválida: nope'` (unknown or inactive action), 404 `'Acción no encontrada: nope'` (restore).
