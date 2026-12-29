# Design — Register mode preference and "Avisado" state

Conventions: `docs/architecture.md` (thin controllers, function-module services, `throw
Object.assign(new Error(msg), { status })`, tenant context passed explicitly) and
`docs/conventions.md`. Validation follows the zod foundation (feature 77) and the per-domain
migrations 87–91: schemas in `src/schemas/*.schema.ts`, applied with `validate({ params, body })`,
error body `{ error, issues }` from `errorMiddleware`.

No user-facing UI in this backend feature, so there is no "Visual direction" section; the screen is
frontend `redesign_absences_register`.

## Files to touch

| File | Change |
|---|---|
| `../postgres/42_absence_register_prefs_and_notified.sql` | New migration (R1) |
| `src/entities/Absence.ts` | Add `notifiedAt: Date \| null` (`notified_at`, timestamptz, nullable) and `notifiedByUserId: number \| null` (`notified_by_user_id`) |
| `src/entities/UserPreference.ts` | New entity `user_preferences`: `@PrimaryColumn userId`, `absenceRegisterMode: 'search' \| 'roster'`, `absenceRegisterCourseId: number \| null` (`absence_register_course_id`), `@UpdateDateColumn updatedAt` |
| `src/data-source.ts` | Register `UserPreference` in `entities` |
| `src/schemas/user-preference.schema.ts` | New: `ABSENCE_REGISTER_MODES`, `preferencesUpdateBody` (both keys optional, at least one), type `PreferencesUpdateBody` (R3, R10) |
| `src/schemas/absence.schema.ts` | Add `absenceNotifiedBody`, type `AbsenceNotifiedBody` (R5) |
| `src/services/user-preference.service.ts` | New: `getPreferences(userId, ctx)`, `updatePreferences(userId, ctx, data)` (R2, R3, R10) |
| `src/controllers/auth.controller.ts` | `GET /me/preferences`, `PUT /me/preferences` (`authMiddleware` + `institutionMiddleware`, no permission check) |
| `src/services/absence.service.ts` | New `setNotified(...)` (R4, R6, R7); `findAll` selects the two columns plus `notifiedByName` (R8); `createRange` restore path clears them (R9) |
| `src/controllers/absence.controller.ts` | `PUT /:id/notified` with `requirePermission(R,'update')` |
| `src/services/domain-event.service.ts` | Add `'AbsenceNotifiedChanged'` to `DomainEventType` |
| `tests/user-preferences.test.ts` | New (R1 c, d, g, R2, R3, R10) |
| `tests/absence-notified.test.ts` | New (R1 a, b, e, f, R4–R9, P1) |
| `tests/absence-motivo-placeholder.test.ts` | New (R11) |
| `tests/run.sh` | Add the three new files to the `tsc` list **and** the `node --test` list |

### Surfaces and the migration path
`log-out` rejects `../postgres/...` in `--changes`. Surfaces and `prepare-close --changes` list only
files under `backend/`; the migration `postgres/42_absence_register_prefs_and_notified.sql` is named
in `--closure` (the existing workaround, as in feature 98). The implementer still creates it and the
tests apply it.

## Migration `42_absence_register_prefs_and_notified.sql`

```sql
-- Migración 42 — Modo de registro por usuario y estado "Avisado" de la falta
SET search_path TO attendance, public;
BEGIN;

ALTER TABLE absences ADD COLUMN IF NOT EXISTS notified_at TIMESTAMPTZ;
ALTER TABLE absences ADD COLUMN IF NOT EXISTS notified_by_user_id INTEGER
    REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS user_preferences (
    user_id                     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    absence_register_mode       VARCHAR(10) NOT NULL DEFAULT 'search'
        CONSTRAINT chk_user_preferences_absence_register_mode
        CHECK (absence_register_mode IN ('search', 'roster')),
    absence_register_course_id  INTEGER REFERENCES courses(id) ON DELETE SET NULL,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Placeholder {{motivo}} para la plantilla de faltas. No toca default_template
-- ni user_message_templates; la condición evita duplicarlo al re-aplicar.
UPDATE message_template_actions
   SET placeholders = placeholders || '[{"key":"motivo","label":"Motivo"}]'::jsonb
 WHERE action_key = 'absences'
   AND NOT placeholders @> '[{"key":"motivo"}]'::jsonb;

COMMIT;
```

- Comments inside the file in Spanish, like migrations 36–41.
- Only `ADD COLUMN` on `absences`: no column used by `v_absences_detail` / `v_enrollments_detail` is
  altered, so the views stay as they are (live definitions: migrations 35 and 03_multi_tenant;
  `schema.sql`/`init.sql` are stale). The views do not expose the new columns; nothing reads
  "Avisado" from them.
- `ON DELETE CASCADE` on `user_preferences.user_id` and `ON DELETE SET NULL` on
  `notified_by_user_id`: users are soft-deleted in the app, but the test suites hard-delete their test
  users (`deleteTestUsersByPrefix`), and those deletes must not start failing on the new FKs.
- No partial index on `notified_at`: S8 adds no filter on it.
- Idempotent (`IF NOT EXISTS`, and the `@>` guard on the catalog update): R1 e and R11 d apply it
  twice.
- `absence_register_course_id` has no index: it is read only through the PK row of one user.
- The `motivo` placeholder is appended (`||`), so the four existing ones keep their order (R11 a).
  No new `{{motivo}}` appears in `default_template` (S1).

## Preferences

```ts
// src/schemas/user-preference.schema.ts
export const ABSENCE_REGISTER_MODES = ['search', 'roster'] as const;
export const REGISTER_MODE_INVALID = "El modo de registro debe ser 'search' o 'roster'";
export const REGISTER_COURSE_INVALID = 'absenceRegisterCourseId debe ser un entero positivo o null';
export const PREFERENCES_EMPTY = 'Indica absenceRegisterMode o absenceRegisterCourseId';
export const preferencesUpdateBody = z
  .object(
    {
      absenceRegisterMode: z.enum(ABSENCE_REGISTER_MODES, { error: REGISTER_MODE_INVALID }).optional(),
      absenceRegisterCourseId: z
        .number({ error: REGISTER_COURSE_INVALID })
        .int({ error: REGISTER_COURSE_INVALID })
        .positive({ error: REGISTER_COURSE_INVALID })
        .refine(Number.isSafeInteger, { error: REGISTER_COURSE_INVALID })
        .nullable()
        .optional(),
    },
    { error: BODY_NOT_OBJECT },
  )
  .refine((b) => b.absenceRegisterMode !== undefined || b.absenceRegisterCourseId !== undefined,
    { error: PREFERENCES_EMPTY });
export type PreferencesUpdateBody = z.infer<typeof preferencesUpdateBody>;

// src/services/user-preference.service.ts
export interface UserPreferences {
  absenceRegisterMode: 'search' | 'roster';
  absenceRegisterCourseId: number | null;
}
export interface PreferenceContext { institutionId: number | undefined; courseIds: number[] | null }
export async function getPreferences(userId: number, ctx: PreferenceContext): Promise<UserPreferences>;
export async function updatePreferences(userId: number, ctx: PreferenceContext, data: PreferencesUpdateBody): Promise<UserPreferences>;
```

- The body is a JSON number, not a string: `"12"` is a 400 like `"abc"` (R10 g). zod keeps an
  explicit `null` and drops an absent key, so `data.absenceRegisterCourseId === undefined` means "not
  sent" and `null` means "clear" (S14).
- **Course check** — one private helper, used by both GET and PUT:
  ```ts
  async function isUsableCourse(ctx: PreferenceContext, courseId: number): Promise<boolean>
  // false if ctx.institutionId === undefined, or (ctx.courseIds !== null && !ctx.courseIds.includes(courseId));
  // else SELECT 1 FROM courses WHERE id = $1 AND institution_id = $2 AND deleted_at IS NULL
  ```
  Same rules as `course.service.findById` (S15, S16); not reused directly because `findById` throws,
  and the GET needs a boolean.
- `getPreferences` reads the row; with none it returns `DEFAULT_PREFERENCES`
  (`{ absenceRegisterMode: 'search', absenceRegisterCourseId: null }`) without inserting (R2 a). With
  a stored course, it returns it only when `isUsableCourse` is true, else `null` — the row is not
  rewritten (S18, R10 j–l).
- `updatePreferences`:
  1. If `absenceRegisterCourseId` is a number: `ctx.institutionId === undefined` → 400
     `Selecciona una institución` (superadmin without header, R10 i); `!isUsableCourse` → 404
     `Curso no encontrado` (R10 c, d, f). Both before any write.
  2. One upsert that sets only the keys sent. The SQL is built from a fixed column map (no user text
     in identifiers):
     `INSERT INTO user_preferences (user_id, <cols sent>) VALUES ($1, ...)
      ON CONFLICT (user_id) DO UPDATE SET <col> = EXCLUDED.<col>, ..., updated_at = NOW()`.
     A first save with only the course inserts the mode default `'search'` from the column default.
     Concurrent saves of the same user end in one row; for the same key, last write wins.
  3. Return `getPreferences(userId, ctx)`.
- The user id always comes from `req.user!.id` (the verified JWT), never from the body or a param,
  so a user can only touch their own row (R3 c).
- Routes in `auth.controller.ts`, next to the other `/me/*` routes. `/auth` is mounted before
  `institutionMiddleware` in `routes/index.ts`, so both routes add it after `authMiddleware`:
  `router.get('/me/preferences', authMiddleware, institutionMiddleware, ...)` and
  `router.put('/me/preferences', authMiddleware, institutionMiddleware, validate({ body: preferencesUpdateBody }), ...)`,
  passing `{ institutionId: req.institutionId, courseIds: req.courseIds ?? null }`. No
  `requireInstitution`: a superadmin without `X-Institution-Id` can still read and save the mode
  (R3 g); only a non-null course needs the institution (S17).
- The body is not `.strict()`: unknown keys are dropped, like every other body schema since feature 77.

## "Avisado"

```ts
// src/schemas/absence.schema.ts
const NOTIFIED_INVALID = 'notified debe ser true o false';
export const absenceNotifiedBody = z.object(
  { notified: z.boolean({ error: NOTIFIED_INVALID }) },
  { error: BODY_NOT_OBJECT },
);
export type AbsenceNotifiedBody = z.infer<typeof absenceNotifiedBody>;

// src/services/absence.service.ts
export async function setNotified(
  institutionId: number,
  courseIds: number[] | null,
  id: number,
  notified: boolean,
  actorUserId: number | null,
): Promise<{ id: number; notified: boolean; notifiedAt: string | null; notifiedByUserId: number | null; notifiedByName: string | null }>;

// src/controllers/absence.controller.ts
router.put('/:id/notified', requirePermission(R,'update'),
  validate({ params: idParams, body: absenceNotifiedBody }),
  async (req, res) => res.json(await svc.setNotified(req.institutionId!, req.courseIds ?? null,
    (req.params as unknown as IdParams).id, (req.body as AbsenceNotifiedBody).notified, req.user?.id ?? null)));
```

Order is not an issue for Express: `PUT /:id/notified` has two segments and never matches `PUT /:id`.

`setNotified` reuses the locking shape of `remove`, so scope, withdrawal and the state read all happen
under the enrollment lock:

1. `AppDataSource.transaction(async em => ...)`.
2. `lockRecordOfEnrollment(em, Absence, { id, institutionId, deletedAt: IsNull() }, enrollmentId =>
   assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em))`; a `null` result throws 404
   `Ausencia no encontrada` (missing/deleted/other institution, R6 c, d). The scope callback gives the
   scope 404 (R6 b) before any lock.
3. `lockRecordOfEnrollment` itself runs `assertEnrollmentNotWithdrawn` under the enrollment lock and
   then locks the absence row — 409 `La matrícula está retirada` (R6 e). No extra call, no second lock.
   Locking the row (instead of `update`'s optimistic check) serializes two concurrent toggles, so each
   reads the state the previous one left and the no-op rule (step 4) holds.
4. `const wasNotified = a.notifiedAt !== null`. If `wasNotified === notified` → return the current
   state, no write, no event (R4 c, d; R7 c).
5. Otherwise `em.update(Absence, { id }, notified ? { notifiedAt: new Date(), notifiedByUserId: actorUserId }
   : { notifiedAt: null, notifiedByUserId: null })`, re-read, and `recordEvents(em, [event])` with
   `notifiedSnapshot(before)` / `notifiedSnapshot(after)` (R7 a, b). A failing event insert rolls the
   update back (R7 e).
6. Return `{ id, notified, notifiedAt: ISO | null, notifiedByUserId, notifiedByName }`, the name read
   in the same transaction with the expression of "Listing" below (`notifiedByName` is not in the
   event snapshot).

```ts
function notifiedSnapshot(a: Absence) {
  return {
    id: a.id, enrollmentId: a.enrollmentId, date: a.date,
    notified: a.notifiedAt !== null,
    notifiedAt: a.notifiedAt ? a.notifiedAt.toISOString() : null,
    notifiedByUserId: a.notifiedByUserId ?? null,
  };
}
```

`enrollmentId` on both sides makes the event match the existing enrollment filter of
`/api/audit-events` (`COALESCE(after.enrollmentId, before.enrollmentId)`) with no change to it (R7 d).

### Listing (R8)
`findAll` adds to its SELECT
`a.notified_at AS "notifiedAt", a.notified_by_user_id AS "notifiedByUserId",
 COALESCE(NULLIF(nu.full_name, ''), nu.username) AS "notifiedByName"`
with `LEFT JOIN users nu ON nu.id = a.notified_by_user_id AND nu.deleted_at IS NULL` (S13: a
soft-deleted user gives `null`; a hard-deleted one already left `notified_by_user_id` NULL). The join
is by PK, one row per absence, so it cannot multiply rows. `pg` returns the timestamptz as a `Date`,
which `res.json` serializes as an ISO string.

### Restore (R9)
In `createRange`, the `toRestore` `em.update(Absence, { id }, {...})` also sets
`notifiedAt: null, notifiedByUserId: null`. The `toInsert` path needs nothing (columns default NULL).

### Edit (P1)
`update` is not changed: its `.set(...)` lists only `date, type, notes, photoSource`, so the notified
columns are untouched, and `absenceSnapshot` keeps its five keys. P1 is a test only.

## Domain event
`DomainEventType` gains `'AbsenceNotifiedChanged'`. No migration is needed: `event_type` is
`VARCHAR(64)` and the CHECKs of migrations 39/40 only constrain events without institution/entity.
`AbsenceNotifiedChanged` always has both.

## Tests

Integration style of `tests/absence-update.test.ts` and `tests/non-school-days.test.ts`: a small
Express app with `authMiddleware`, `institutionMiddleware`, the routers under test
(`authRouter` mounted at `/api/auth` before `institutionMiddleware`; `absenceRouter`,
`auditEventRouter` after it) and `errorMiddleware`. The migration file is read with
`fs.readFileSync(path.resolve(process.cwd(), '../postgres/42_absence_register_prefs_and_notified.sql'))`
and applied in `before()`; R1 e applies it a second time and compares
`information_schema.columns` + the test rows before and after. Users via `createTestUser`; test
institutions and users with unique prefixes (`__test_anot_` / `testuser_anot_`, `__test_upref_` /
`testuser_upref_`). Cleanup purges the test `domain_events` (purge flag, as in
`absence-update.test.ts`), absences, withdrawals, enrollments, students, years, courses,
`user_preferences` of the test users, `user_courses`, `user_modules`, users, institutions.

- R1 b: insert an absence **before** applying the migration in a fresh test is not possible when the
  columns already exist in the local DB; instead assert that an absence inserted without the new
  columns reads both as NULL, and that applying the file again leaves an already-marked row marked
  (covers "pre-existing rows are not touched").
- R1 d: raw `INSERT ... 'grid'` → assert the promise rejects with a check-constraint error.
- R1 f: `SELECT * FROM v_absences_detail LIMIT 0` succeeds; its column list (from the query fields)
  equals the list before applying the migration.
- R4 a: `notifiedAt` is between a timestamp taken before the request and one after.
- R6 a: a test role with `absences` `can_read = TRUE`, `can_update = FALSE`.
- R6 b/f: a course-scoped user (teacher-like role with `user_courses` rows) — reuse the setup of
  `absence-update.test.ts`.
- R6 e: `withdrawEnrollment` helper of `absence-update.test.ts` (copy it).
- R7 e: the failing-trigger helper of `absence-update.test.ts` (`installFailingEventTrigger`),
  dropped in `finally`.
- R9: mark, `DELETE /api/absences/:id`, `POST /api/absences` same date → row NULLs.
- R1 g: a test course stored as preference, then `DELETE FROM courses` (hard) → row column NULL.
- R8 c/d: mark with a test user, then soft-delete it (`UPDATE users SET deleted_at = NOW()`) / hard-
  delete it (`DELETE FROM users`), then list.
- R10: the preference test app mounts `authRouter` at `/api/auth` (it brings its own
  `institutionMiddleware`). Two test institutions with one course each; a scoped user via
  `user_courses` rows on the active year (R10 d, e, k — k deletes the `user_courses` row and reads
  again); superadmin token with and without `X-Institution-Id` (R10 h, i, l); soft-delete via
  `UPDATE courses SET deleted_at = NOW()` (R10 f, j). Each refusal also checks the stored row is
  unchanged.
- R11 (`tests/absence-motivo-placeholder.test.ts`): `before()` snapshots the `absences` and
  `citations` rows of `message_template_actions` and inserts a saved `absences` template for a test
  user; applies the migration twice; asserts through `GET /api/notification-templates` (router mounted
  after `authMiddleware`, as in `routes/index.ts`) and direct `SELECT`s. The local DB may already have
  migration 42 from an earlier run, so the expected values are literals: R11 a/b compare with the
  `absences` seed of `24_message_template_actions.sql` (no later migration touches that row) plus
  `motivo`; R11 e compares the `citations` row read in `before()` with the row after both applies (the
  migration's `WHERE action_key = 'absences'` never touches it; its live value comes from migration 25). The test never edits the catalog rows; it only cleans its own user and template.
- P1: mark the absence, `PUT /api/absences/:id` with new notes → row still marked, and the
  `AbsenceUpdated` payload `after` has exactly the keys `id, enrollmentId, date, type, notes`.

Every assertion checks HTTP status/body and DB rows; no test reads the text of `src/`,
`package.json` or the lockfile.

Coverage grouping: R6 f also exercises R4 a under a scoped caller; R7 a/b reuse the requests of
R4 a/b. They stay separate rows in the traceability map.

## Discarded alternatives

- **400 for an unusable course in the preference PUT.** Rejected: the course id names a resource the
  caller may not see; the codebase answers that with 404 (`Curso no encontrado` in
  `GET /api/courses/:id`, `Matrícula no encontrada` for a body `enrollmentId` in `POST /api/absences`).
  400 stays for malformed ids (S15).
- **Return the raw stored course id on GET and let the frontend filter.** Rejected: the frontend
  would need a second request (its course list) before it could trust the value, and a stale id from
  another institution would leak to a superadmin who switched; the check is one PK query (S18).
- **Clear the stored course on GET when it is no longer valid.** Rejected: a read that writes, and a
  superadmin switching institutions back and forth would lose the course each time.
- **Add `{{motivo}}` to the absences `default_template`.** Rejected by Ricardo (S1): users who never
  customised would see a message change they did not ask for; the placeholder is offered, not imposed.

- **Preferences as columns on `users`** (`users.absence_register_mode`). Rejected: every future UI
  preference would widen `users`, which `getMe`, the user listing and `userSnapshot` (the
  `UserUpdated` audit payload) read; a preference change would then look like a user edit. A separate
  one-row-per-user table keeps preferences out of the user record and its audit trail.
- **Key/value preferences table** (`user_id, key, value`). Rejected: the value would be untyped text,
  the allowed values could not be a DB CHECK, and the default would live only in code. One typed
  column per preference is still extensible (add a column with a default) and keeps scope small.
- **A boolean `is_notified` column.** Rejected: the feature has to say who notified and when to be
  useful at a later citation; `notified_at` + `notified_by_user_id` carry both, and the boolean is
  derived (`notified_at IS NOT NULL`).
- **Reuse `AbsenceUpdated` for the notified change** (add `notified` to `absenceSnapshot`). Rejected:
  it would change the payload of every `AbsenceRecorded`/`AbsenceUpdated`/`AbsenceDeleted` (feature 31)
  and make a notice look like an edit of the absence; a dedicated type is filterable and leaves the
  existing events untouched. Cost: the frontend audit screens need one new label (S6).
- **Toggle via `PUT /api/absences/:id` with `notified` in `absenceUpdate`.** Rejected: that path's
  optimistic-concurrency check and `AbsenceUpdated` event are about the absence's data; mixing the
  notice in would emit `AbsenceUpdated` for a notice or need special cases in `absenceChanged`.
- **Separate `POST`/`DELETE /api/absences/:id/notified`.** Rejected: the frontend has a single toggle
  that knows the target state; one idempotent `PUT` with `{ notified }` is simpler for it and makes a
  double click harmless.
