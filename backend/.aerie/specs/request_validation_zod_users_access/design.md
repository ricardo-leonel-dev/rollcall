# Design — Request validation with zod (users and access)

Layers, error handling, `validate()` and the 400 format are defined by `docs/architecture.md` and
`docs/conventions.md` ("Request Validation", feature 77). This feature reuses the shared builders of
`src/schemas/common.schema.ts` (features 87–89), `requireFile` from `src/middleware/upload.middleware.ts`
(feature 88) and the test shape of `tests/reports-jobs-request-validation.test.ts`. No new dependency, no
migration, no frontend change here: the required email field in `user-dialog` and the profile form, the
password-hint follow-up and the saves without `catch` are frontend feature 113 / follow-ups (requirements.md
"Frontend 400 audit").

**Estimated production diff: ~420 changed lines**, of which ~40 are blocklist data: schemas ~215, email
rule ~10, password policy module ~35 plus the blocklist module ~40 (entries packed several per line),
username checks in two services ~15, controllers ~70, services net ~−25, common builders ~15, malformed-JSON
branch ~8. For calibration: feature 88 (17 routes, similar body schemas) landed at ~425 changed lines in
`src/`; feature 89 at ~664 because of the export and audit query rewrites, which have no counterpart here.
Without the blocklist data the reviewable code is ~380 lines, so the feature is not split. If the
implementer crosses ~480, it reports it before continuing.

## Files

| File | Change |
|---|---|
| `src/schemas/common.schema.ts` | add `nullableText(message, max?)` and `requiredEmail` (below) |
| `src/schemas/password-policy.ts` | **new** — `PASSWORD_MIN = 12`, `PASSWORD_MAX = 128`, the four messages, `passwordStrength(requiredMessage)` (zod field) and `passwordContainsUsername(password, username)` (pure function) |
| `src/schemas/common-passwords.ts` | **new** — `COMMON_PASSWORDS: ReadonlySet<string>`, the static blocklist (lower-case entries of 12+ code points) |
| `src/middleware/error.middleware.ts` | one branch before the logger: a body-parser parse error answers 400 `{ error: MALFORMED_JSON }` (R15) |
| `src/schemas/auth.schema.ts` | **new** — `LOGIN_REQUIRED`, `loginBody`, `profileUpdateBody`, `passwordChangeBody`, `avatarPresetBody` + types |
| `src/schemas/user.schema.ts` | **new** — `MODULE_KEYS` (moved), `userTextFields` (shared with `profileUpdateBody`), `userListQuery`, `userCreateBody`, `userUpdateBody`, `userCoursesBody`, `userModulesBody` + types |
| `src/schemas/role.schema.ts` | **new** — `ROLE_NAME_REQUIRED`, `roleCreateBody`, `roleUpdateBody`, `rolePermissionsBody`, `roleIdParams` + types |
| `src/schemas/notification-template.schema.ts` | **new** — `templateUpsertBody` + type |
| `src/controllers/auth.controller.ts` | `validate({ body })` on login, `/me`, `/me/password`, `/me/avatar`; `requireFile('photo', 'Foto requerida')` after `uploadAvatar.single('photo')`; the avatar `fileFilter` error gets `status: 400`; drop the inline checks |
| `src/controllers/user.controller.ts` | `validate({ query })` on `GET /`; `{ body }` on `POST /`; `{ params: idParams, body }` on `PUT /:id`, `/:id/courses`, `/:id/modules`; `{ params: idParams }` on `DELETE /:id`; handlers read the parsed values (no `+req…`, no `?? []`) |
| `src/controllers/role.controller.ts` | `validate(...)` after `SUPERADMIN_ONLY` / `requirePermission(R,'read')` on every route with input |
| `src/controllers/notification-template.controller.ts` | `validate({ body: templateUpsertBody })` on `PUT /` |
| `src/services/user.service.ts` | `create`: `passwordContainsUsername(data.password, data.username)` → 400 before the hash; `update`: with a new password, the same check against the locked row's `username` before writing; remove the `MODULE_KEYS` array and the invalid-key check of `setModules`; `export { MODULE_KEYS } from '../schemas/user.schema'` so existing imports keep working; `create`/`update`/`setCourses`/`setModules` take the schema types |
| `src/services/role.service.ts` | remove `normalizeName` and `NAME_REQUIRED_MSG` (the schema normalizes); keep `SUPERADMIN`, the reserved/protected 409s and `Object.assign(r, changes)` (now only declared fields arrive) |
| `src/services/notification-template.service.ts` | remove the `typeof template` check of `upsert`; `upsert(userId, actionKey: string, template: string)`; keep `findActiveAction` and its `'Acción inválida: …'` 400 |
| `src/services/auth.service.ts` | `login` unchanged (S2, no policy). `changePassword`: after the current-password check, `if (passwordContainsUsername(newPassword, user.username)) throw 400` |
| `tests/users-access-request-validation.test.ts` | **new** — R1–R15 and P3 rows (real routers + DB) |
| `tests/run.sh` | register the new file in both lists |
| `tests/user-domain-events.test.ts`, `tests/roles-write-superadmin-only.test.ts`, `tests/domain-events-actor-snapshot.test.ts` | **existing, allowed edit (R13):** add a valid `email` to each user create/edit body listed in requirements.md S18, update the `UserCreated` snapshot's `email`, and give the "same values" fixture user a stored email by SQL; nothing else |

`src/controllers/permission.controller.ts` is **not** touched (S1).

## Shared builder (`common.schema.ts`)

```ts
// A text field that may be cleared: string (including '') or null, stored as sent; optional.
export const nullableText = (message: string, max?: { length: number; message: string }) => {
  const base = z.string({ error: message });
  return (max ? base.max(max.length, { error: max.message }) : base).nullable().optional();
};
```

```ts
export const EMAIL_REQUIRED = 'El correo es obligatorio';
export const EMAIL_INVALID = 'El correo no tiene un formato válido';
const emailFormat = z.email();
// Required (requirements.md S20): missing/null -> REQUIRED, other non-string -> 'debe ser texto',
// blank -> REQUIRED, otherwise the zod default email pattern. Not trimmed or lower-cased. One issue each.
export const requiredEmail = z.string({
  error: (iss) => (iss.input === undefined || iss.input === null ? EMAIL_REQUIRED : 'El correo debe ser texto'),
}).superRefine((v, ctx) => {
  if (v.trim() === '') ctx.addIssue({ code: 'custom', message: EMAIL_REQUIRED });
  else if (!emailFormat.safeParse(v).success) ctx.addIssue({ code: 'custom', message: EMAIL_INVALID });
});
```

`POST /api/users` and `PUT /api/users/:id` use `requiredEmail` as is; `PUT /api/auth/me` uses
`requiredEmail.optional()` — an omitted `email` (the profile's `saveSignature`) stays "unchanged", while
`null` still reaches the string check and answers `EMAIL_REQUIRED` (S20).

`optionalText` (feature 87) stays as is; `nullableText` adds the length bound. The existing builders used
here: `BODY_NOT_OBJECT`, `idParams`/`idParam`, `optionalQueryId`, `positiveId`, `optionalBoolean`,
`IS_ACTIVE_INVALID`, `requiredName`.

## Password policy (`password-policy.ts`)

```ts
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;   // NIST asks >= 64; bcrypt reads 72 bytes (requirements.md S22)
export const PASSWORD_TOO_SHORT = 'La contraseña debe tener al menos 12 caracteres';
export const PASSWORD_TOO_LONG = 'La contraseña no puede superar 128 caracteres';
export const PASSWORD_COMMON = 'La contraseña es demasiado común; elige otra';
export const PASSWORD_HAS_USERNAME = 'La contraseña no puede contener el nombre de usuario';

const codePoints = (v: string) => [...v].length;

// The first rule the value breaks, or null. Never transforms the value.
export function passwordPolicyProblem(v: string): string | null {
  const n = codePoints(v);
  if (n < PASSWORD_MIN) return PASSWORD_TOO_SHORT;
  if (n > PASSWORD_MAX) return PASSWORD_TOO_LONG;
  if (COMMON_PASSWORDS.has(v.toLowerCase())) return PASSWORD_COMMON;
  return null;
}

// `requiredMessage` is the text for a missing/non-string/'' value on each route.
export const passwordStrength = (requiredMessage: string) =>
  z.string({ error: requiredMessage }).min(1, { error: requiredMessage }).superRefine((v, ctx) => {
    const problem = passwordPolicyProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export function passwordContainsUsername(password: string, username: string): boolean {
  return codePoints(username) >= 3 && password.toLowerCase().includes(username.toLowerCase());
}
```

zod's `.min()`/`.max()` count UTF-16 units, so they are **not** used for the policy bounds (R14 a, b);
`.min(1)` only keeps today's "required" text for `''`. One issue per value (first failing rule), so `error`
is deterministic. The value is never transformed: the handler hashes exactly what was sent. The username
check is a plain function because two of its three callers need the stored username (S14, S24); the
services throw `Object.assign(new Error(PASSWORD_HAS_USERNAME), { status: 400 })`, answered as `{ error }`.

`common-passwords.ts`: `export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([...])`, entries in
lower case, each of 12+ code points, about 100–150 of them, curated from the 12+ character entries of the
well-known leaked-password top lists plus Spanish/Latin-American variants. **Required entries** (tested):
`'123456789012'`, `'contraseña123'`, `'password1234'`, `'qwertyuiop12'`. Also expected: digit runs
(`'1234567890123'`, `'111111111111'`, `'000000000000'`), keyboard walks (`'qwertyuiopasd'`,
`'1q2w3e4r5t6y'`), `'password12345'`, `'password123!'`, `'iloveyou1234'`, `'contraseña1234'`,
`'contrasena123'`, `'micontraseña1'`, `'teamo1234567'`, `'administrador'`, `'admin1234567'`,
`'superadmin123'`, `'bienvenido123'`, `'colegio12345'`, `'escuela12345'`, `'ecuador12345'`. **Forbidden
entries** (existing suites set them, S18; the new suite uses them as valid): `'testpass123!'`,
`'otraclave123!'`, `'nuevaclave123!'`, `'whateverpassword123!'`. A comment above the set says where the
list comes from and that it is matched lower-cased and exactly.

## Malformed JSON (`error.middleware.ts`)

```ts
export const MALFORMED_JSON = 'El cuerpo de la solicitud no es un JSON válido';
// express.json() (body-parser) marks its parse errors; they never reach a router.
if (err instanceof SyntaxError && (err as { type?: unknown }).type === 'entity.parse.failed') {
  res.status(400).json({ error: MALFORMED_JSON });
  return;
}
```

Placed after the `RequestValidationError` branch and before the logger, so a client's broken body is not
logged as a server error (the request logger still records the 400). `src/app.ts` is unchanged: it already
mounts `express.json({ limit: '10mb' })` before `/api` and `errorMiddleware` last, so the branch covers every
route (S25). `entity.too.large` and the other parser errors keep falling through to today's handling.

## Schemas

Field order in each `z.object` is the order of `issues` (S14). Unknown keys are stripped (zod default,
S12). Every body root uses `{ error: BODY_NOT_OBJECT }` except `rolePermissionsBody` (an array).

`auth.schema.ts`
- `LOGIN_REQUIRED = 'username y password requeridos'`.
- `loginBody`: `username`, `password`: `z.string({ error: LOGIN_REQUIRED }).min(1, { error: LOGIN_REQUIRED })`.
  **No `.trim()`, no `.max()`** (S2): whitespace and long usernames must still reach the limiter.
- `profileUpdateBody`: `fullName`, `title`, `signatureLabel` from `userTextFields` (below), plus
  `email: requiredEmail.optional()` (S20).
- `passwordChangeBody`: `currentPassword`: same shape as login with `'currentPassword y newPassword
  requeridos'` (no policy, R3d); `newPassword: passwordStrength('currentPassword y newPassword requeridos')`.
- `avatarPresetBody`: `preset`: `z.string({ error: 'preset requerido' }).min(1, …).max(493, { error:
  'preset no puede superar 493 caracteres' })`.

`user.schema.ts`
- `MODULE_KEYS` (the array as it is today, moved verbatim).
- `userTextFields = { fullName: nullableText('El nombre completo debe ser texto'), title: nullableText('El título debe ser texto', { length: 50,
  message: 'El título no puede superar 50 caracteres' }), signatureLabel: nullableText('La firma debe ser
  texto', { length: 150, message: 'La firma no puede superar 150 caracteres' }) }`.
- `userListQuery = z.object({ academic_year_id: optionalQueryId('academic_year_id') })`.
- `userCreateBody`: `username: requiredName('El nombre de usuario es obligatorio', { length: 100, message:
  'El nombre de usuario no puede superar 100 caracteres' })`, `password: passwordStrength('La contraseña es
  obligatoria')`, `fullName`, `email: requiredEmail`, `roleId: positiveId('roleId debe
  ser un entero positivo').nullable().optional()`, `institutionId: positiveId('institutionId debe ser un
  entero positivo').nullable().optional()`, then `title`, `signatureLabel`.
- `userUpdateBody`: `password: z.string({ error: 'La contraseña debe ser texto' }).superRefine((v, ctx) => {
  if (v === '') return; const problem = passwordPolicyProblem(v); if (problem) ctx.addIssue({ code:
  'custom', message: problem }); }).nullable().optional()` — `''` and `null` pass untouched ("no change"),
  any other string gets the policy, a non-string answers `'La contraseña debe ser texto'` (R7a),
  `fullName`, `email: requiredEmail` (required on edit too: the dialog always sends it, S20), `roleId` (as
  create), `isActive: optionalBoolean(IS_ACTIVE_INVALID)`, `title`,
  `signatureLabel`. The service keeps `data.password ? hash : null`, so `''`/`null` mean "no change" (S7).
- `userCoursesBody`: `academicYearId: positiveId('academicYearId debe ser un entero positivo')`,
  `courseIds: z.array(positiveId(COURSE_IDS_INVALID), { error: COURSE_IDS_INVALID })` with
  `COURSE_IDS_INVALID = 'courseIds debe ser una lista de enteros positivos'` — required (S9), `[]` allowed.
- `userModulesBody`: `moduleKeys: z.array(z.unknown(), { error: 'moduleKeys debe ser una lista de módulos'
  }).superRefine((keys, ctx) => { const invalid = keys.filter(k => typeof k !== 'string' ||
  !MODULE_KEYS.includes(k)); if (invalid.length) ctx.addIssue({ code: 'custom', message: `Módulo(s)
  inválido(s): ${invalid.map(String).join(', ')}` }); })` then `.transform(keys => keys as string[])`.
  One issue, `path` `moduleKeys`, today's text (S10).

`role.schema.ts`
- `ROLE_NAME_REQUIRED = 'El nombre del rol es obligatorio'`.
- `roleName = z.string({ error: ROLE_NAME_REQUIRED }).trim().toLowerCase().min(1, { error:
  ROLE_NAME_REQUIRED }).max(50, { error: 'El nombre del rol no puede superar 50 caracteres' })` —
  today's normalization moved (S11). zod 4 runs `.trim()`/`.toLowerCase()` before the length checks.
- `roleCreateBody`: `name: roleName`, `description: optionalText('La descripción debe ser texto')`.
- `roleUpdateBody`: `name: roleName.optional()`, `description` (same), `isActive:
  optionalBoolean(IS_ACTIVE_INVALID)`. `null` name fails with `ROLE_NAME_REQUIRED` (today).
- `rolePermissionsBody = z.array(z.object({ resource: requiredName('El recurso es obligatorio', { length:
  100, message: 'El recurso no puede superar 100 caracteres' }), canRead: flag('canRead'), canCreate:
  flag('canCreate'), canUpdate: flag('canUpdate'), canDelete: flag('canDelete') }), { error: 'El cuerpo de
  la solicitud debe ser una lista de permisos' })` with `flag = (n) => z.boolean({ error: `${n} debe ser
  true o false` })`. Item keys outside these five (`id`, `roleId`, timestamps) are stripped.
- `roleIdParams = z.object({ roleId: idParam() })` (message `'El id debe ser un entero positivo'`).

`notification-template.schema.ts`
- `templateUpsertBody`: `actionKey: z.string({ error: (iss) => `Acción inválida: ${String(iss.input)}` })`,
  `template: z.string({ error: 'template es requerido' }).refine(v => v.trim().length > 0, { error:
  'template es requerido' })` — not trimmed (R12d).

## Routes

| Route | Chain |
|---|---|
| `POST /auth/login` | `validate({ body: loginBody })` → handler → `authService.login` (limiter inside, untouched) |
| `PUT /auth/me` | `authMiddleware` → `validate({ body: profileUpdateBody })` → handler |
| `PUT /auth/me/password` | `authMiddleware` → `validate({ body: passwordChangeBody })` → handler |
| `PUT /auth/me/avatar` | `authMiddleware` → `validate({ body: avatarPresetBody })` → handler |
| `POST /auth/me/avatar/upload` | `authMiddleware` → `uploadAvatar.single('photo')` → `requireFile('photo', 'Foto requerida')` → handler |
| `GET /users` | `requireInstitution` → `requirePermission` → `validate({ query: userListQuery })` → handler |
| `POST /users` | `requirePermission(R,'create')` → `validate({ body: userCreateBody })` → handler (superadmin branch unchanged) |
| `PUT /users/:id` | `requireInstitution` → `requirePermission` → `validate({ params: idParams, body: userUpdateBody })` → handler |
| `DELETE /users/:id` | … → `validate({ params: idParams })` → handler |
| `PUT /users/:id/courses` | … → `validate({ params: idParams, body: userCoursesBody })` → handler |
| `PUT /users/:id/modules` | … → `validate({ params: idParams, body: userModulesBody })` → handler |
| `POST /roles` | `SUPERADMIN_ONLY` → `validate({ body: roleCreateBody })` → handler |
| `PUT /roles/:id` | `SUPERADMIN_ONLY` → `validate({ params: idParams, body: roleUpdateBody })` → handler |
| `DELETE /roles/:id` | `SUPERADMIN_ONLY` → `validate({ params: idParams })` → handler |
| `GET /roles/permissions/:roleId` | `requirePermission(R,'read')` → `validate({ params: roleIdParams })` → handler |
| `PUT /roles/permissions/:roleId` | `SUPERADMIN_ONLY` → `validate({ params: roleIdParams, body: rolePermissionsBody })` → handler |
| `PUT /notification-templates` | `validate({ body: templateUpsertBody })` → handler |

Handlers cast as the earlier controllers do: `req.params as unknown as IdParams`, `req.query as unknown as
UserListQuery`, `req.body as UserCreateBody`.

The avatar `fileFilter` becomes `cb(Object.assign(new Error('Solo se permiten imágenes JPG, PNG o WEBP'),
{ status: 400 }))`, the one-line fix feature 88 applied to the logo. `errorMiddleware` answers it as
`{ error }` with status 400 (no `issues`: it is not a `RequestValidationError`).

### Login: why order is the whole requirement

`validate()` runs before the handler, and the handler is the only caller of `authService.login`, which is
where `assertLoginAllowed`, `recordLoginFailure` and every `recordEvents` call live. So a request rejected by
`loginBody` never reaches the limiter or the audit trail — the same path today's `if (!username ||
!password)` takes. `auth.service.ts` is not edited: the counting rules of feature 71 and the event shape
of feature 65 are untouched (P1). The only behavior change is the set of bodies that take that path (S2).

## Services

- `user.service.ts`: `setModules` loses its `invalid` filter (now in the schema) but keeps the
  `[...new Set(moduleKeys)].sort()` normalization of what it stores; `setCourses` keeps its
  de-duplication and lookups. `create`/`update` are unchanged apart from their parameter types.
- `user.service.ts` `create`/`update` and `auth.service.ts` `changePassword`: the username check of R14.
  `create` checks before the hash (no transaction opened). `update` checks inside the transaction right
  after `lockLiveUser` (the username of the row; the hash computed earlier is simply discarded on refusal),
  only when `data.password` is a non-empty string. `changePassword` checks after `'Contraseña actual
  incorrecta'` (R14h) and before the hash.
- `role.service.ts`: `create` uses `data.name` as received (already normalized); `update` keeps the
  superadmin guards on the parsed `changes`. With `isActive` a real boolean the `=== false` guard now
  holds for every input (R10d).
- `notification-template.service.ts`: `upsert` keeps the action lookup first among its database checks.

## Testing

`tests/users-access-request-validation.test.ts` mounts `authRouter` at `/api/auth` and the user, role,
notification-template routers behind `authMiddleware` + `institutionMiddleware` + `errorMiddleware` (the
shape of `tests/reports-jobs-request-validation.test.ts`), with `express.json()`. Fixture: a temporary
institution with an active year and two courses, a superadmin (with `X-Institution-Id`), an admin with
`users` CRUD, a role without `users:update`, a plain user, test roles by prefix; migrations 28/38/39/40
applied as the other event suites do; cleanup in `after` (users, roles, templates, `domain_events` by purge).

Login rows install a recording `LoginAttemptStore` with `setLoginAttemptStore` (the in-memory store shape of
`tests/login-rate-limit.test.ts`, plus a call log) and reset it in `after` with `closeLoginAttemptStore()`.
R1e asserts the call log is empty and no access event exists for the attempted username; R1d/R1f assert
statuses, counts and events.

One `test()` per rule, rows as `t.test`. Every invalid row asserts status 400, `error`, `issues[0].location`
and `path`, and the side effect that must not happen (no row changed, no event, no store call, no file). P3
rows assert status, today's `error`, `issues` absent. P1/P2 are the existing suites, unedited except the email edits of S18.

R4e counts the files of `uploads/avatars` before and after. R10f reads `roles.deleted_at` directly.

R13d writes the invalid and the `NULL` stored emails with SQL; R13f stores `NULL` the same way. R14b/c log in with the exact password afterwards; R14f
writes `bcrypt.hash('Admin2026!', 10)` and `bcrypt.hash('password1234', 10)` into fixture users by SQL
(the suites' fixture pattern) and logs in. R14e builds passwords from the fixture's prefixed usernames;
the 2-code-point username is checked free, created through the API and deleted in `after`. R14i reads
`password_hash` before and after. R15 sends raw strings with `Content-Type: application/json` (a
`fetch`, not the JSON helper) to an app built like the other suites (`express.json()`, the routers,
`errorMiddleware`), and asserts the exact body with `deepEqual`.

No test reads the text of `package.json`, the lockfile or any `src/` file.

## Discarded alternatives

- **Give login per-field messages (`'username requerido'`, …).** Rejected: the frontend shows
  `err.error.error` in the login alert and two suites assert the single text; `issues[].path` already names
  the field.
- **Validate login inside `authService.login`, after `assertLoginAllowed`.** Rejected: a blocked client
  would get 429 for a malformed body and, worse, the counting rules would depend on where the check sits
  in the service; the edge check keeps today's "a malformed request is not an attempt" rule by
  construction.
- **Trim the login username.** Rejected: it rewrites what the client sent, changes which account an
  attempt names in the audit trail and the limiter key, and today's behavior is asserted (S2).
- **Keep `courseIds`/`moduleKeys` defaulting to `[]`.** Rejected (decided by the human, S9): for
  courses, a malformed request widens a user's scope to every course; every caller already sends the list.
- **Move the reserved-name (`superadmin`) check to the schema.** Rejected: it answers 409, not 400, and it
  is asserted with `{ error }` only; the schema stays a shape check.
- **Validate the `DELETE /notification-templates/:actionKey` param.** Rejected: every string is a
  candidate and only the catalog decides; a schema would only duplicate the 404 under a different status.
- **Validate emails with a stricter or Unicode pattern (`z.regexes.unicodeEmail`, RFC 5322).** Rejected:
  the default zod pattern is what the rest of the migration uses and accepts every address the school
  domains use; Unicode domains are rare here and can be added later without changing the field shape.
- **Keep `email` optional on `PUT /api/users/:id` (absent = unchanged), as on the profile.** Rejected: the
  dialog is the only caller and always sends `email`, so an omission is a malformed request; requiring it
  makes "every user gets a valid email on their next edit" hold for any client. The profile keeps the
  omission because `saveSignature` omits `email` by design (S20).
- **Require `email` on `PUT /api/auth/me` even when omitted.** Rejected for now: every signature save would
  answer 400 until feature 113 makes `saveSignature` send the email; refusing `null`/`''` already stops the
  profile from clearing it.
- **Add `NOT NULL` / a check constraint on `users.email`.** Rejected: it needs a migration and a backfill
  of existing rows (the seeded superadmin has none); the request only asks the API to require it.
- **Refuse a password over 72 bytes, or pre-hash it (SHA-256 then bcrypt).** Rejected: a 72-byte cap
  breaks NIST's ≥ 64 characters for non-ASCII text, and pre-hashing changes the stored format, so every
  existing hash would need a version marker and a login fallback — a migration of its own (S22).
- **Check the username inside the schema for all three routes.** Rejected: edit and own change carry no
  username in the body; reading it would make the schema hit the database. One plain function used by the
  services keeps the schema a shape check and answers the same text everywhere.
- **Keep the blocklist in a `.txt` read at startup.** Rejected: `tsc` does not copy it to `dist/`, so the
  production image would miss it; a TypeScript module ships with the build.
- **Answer malformed JSON with `issues` or with the parser's text as `detail`.** Rejected: no field was read
  (an `issues` entry would invent a path), and `detail` would bring the English text back.
- **Restrict `resource` in role permissions to a fixed list.** Rejected: no such list exists in the backend
  (resources are rows of `role_permissions`); inventing one is a product decision outside validation.
