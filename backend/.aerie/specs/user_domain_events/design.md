# Design — user_domain_events

Conventions followed without restating them: layers and error throwing (`docs/architecture.md`
§1, §3), "Transactions and Locking" and the `recordEvents(em, ...)` rule (`docs/conventions.md`),
reference implementation `enrollment.service` `create()`/`update()`/`remove()`.

## Files to touch

| File | Change |
|---|---|
| `src/services/domain-event.service.ts` | Widen `DomainEventType` with `UserCreated`, `UserUpdated`, `UserDeleted`, `UserCoursesChanged`, `UserModulesChanged`, `UserMessageTemplateChanged`; widen `DomainEventInput.entityType` with `'user'`. Nothing else (S3). |
| `src/services/user.service.ts` | Add `userSnapshot()`; wrap `create`, `update`, `remove` in `AppDataSource.transaction`; record events in those three and in `setCourses`/`setModules`; add an `actorUserId` parameter to each. |
| `src/controllers/user.controller.ts` | Pass `req.user!.id` as the last argument of the five mutating calls. No other change. |
| `src/services/auth.service.ts` | `updateMe` and `changePassword` run in `AppDataSource.transaction` with a locked user row and record `UserUpdated` (R10) through the shared helpers exported by `user.service`. `updateAvatar` unchanged (P2). |
| `src/controllers/auth.controller.ts` | No change: `req.user!.id` is already the target and the actor. |
| `src/services/notification-template.service.ts` | `upsert` and `restoreDefault` run in `AppDataSource.transaction`, lock the owner's `users` row, read the current custom text and record `UserMessageTemplateChanged` (R11). `findAllForUser` unchanged. |
| `src/controllers/notification-template.controller.ts` | No change: `req.user!.id` is the owner and the actor. |
| `tests/user-domain-events.test.ts` (new) | All R/P tests. Added to both lists in `tests/run.sh`. |
| `tests/user-modules.test.ts`, `tests/roles-write-superadmin-only.test.ts`, `tests/domain-events-actor-snapshot.test.ts`, `tests/academic-year-course-delete.test.ts`, `tests/notification-templates.test.ts`, `tests/message-template-catalog.test.ts`, `tests/jwt-secret-required.test.ts` | Only if their cleanup leaves user events behind in a non-test institution: purge `domain_events WHERE entity_type = 'user' AND entity_id IN (<their test users>)` with `SET LOCAL app.domain_events_purge = 'on'`. No assertion changes. |

No migration (S9). No change to `audit-event.controller.ts` (S3).

## New / changed signatures

```ts
// user.service.ts
export function userSnapshot(u: User, roleName: string | null): {
  id: number; username: string; fullName: string | null; email: string | null;
  roleId: number | null; roleName: string | null; institutionId: number | null;
  isActive: boolean; title: string | null; signatureLabel: string | null;
};

export async function create(isActorSuperAdmin: boolean, targetInstitutionId: number | null, data: {...},
  actorUserId: number | null = null);
export async function update(institutionId: number, isActorSuperAdmin: boolean, id: number, data: {...},
  actorUserId: number | null = null);
export async function remove(institutionId: number, id: number, actorUserId: number | null = null);
export async function setCourses(institutionId: number, userId: number, academicYearId: number,
  courseIds: number[], actorUserId: number | null = null);
export async function setModules(institutionId: number, userId: number, moduleKeys: string[],
  actorUserId: number | null = null);
```

`userSnapshot` builds the object field by field (an explicit allow-list, never `{ ...u }` minus
`passwordHash`), so a column added to `User` later cannot leak into the trail by default — that is how
R6 holds structurally, and the test checks it. `roleName` is read through `em` with
`SELECT name FROM roles WHERE id = $1` (null when `roleId` is null); the helper
`roleNameOf(em, roleId)` is exported (below) because `auth.service` reuses it.
`export type UserSnapshot = ReturnType<typeof userSnapshot>;`

The `actorUserId` default `null` keeps every existing caller compiling; the controller always passes it.

Shared helpers exported from `user.service.ts` so `auth.service` reuses them instead of duplicating the
allow-list (one snapshot definition for R2 and R10):

```ts
export async function roleNameOf(em: EntityManager, roleId: number | null): Promise<string | null>;
export function snapshotsDiffer(a: UserSnapshot, b: UserSnapshot): boolean;
export async function lockLiveUser(em: EntityManager, id: number): Promise<User>; // FOR UPDATE, 404 if gone
```

`auth.service` and `notification-template.service` signatures are unchanged
(`updateMe(userId, data)`, `changePassword(userId, current, next)`, `upsert(userId, actionKey, template)`,
`restoreDefault(userId, actionKey)`): the owner is the actor, so no extra parameter is needed.

Template payload (S13), a private helper in `notification-template.service.ts`:

```ts
type TemplateSide = { actionKey: string; template: string | null }; // null = on the default
// payload: { before: TemplateSide, after: TemplateSide }
```

## Per-operation flow

All inside `AppDataSource.transaction(async (em) => { ... })`:

- **create** — input checks stay before the transaction (`assertRoleAssignable`, institution lookup,
  bcrypt hash: pure input/CPU, and bcrypt must not hold a transaction open longer than needed). Inside:
  `em.save(User)`; if `targetInstitutionId !== null`, `recordEvents` `UserCreated` with
  `after = userSnapshot(saved, roleName)`. Duplicate username keeps propagating as the raw Postgres
  error → 409 via `errorMiddleware`.
- **update** — the bcrypt hash of a new password is computed before the transaction. Inside: lock the
  row `em.findOne(User, { where: { id, institutionId, deletedAt: IsNull() }, lock: { mode:
  'pessimistic_write' } })` → 404 if missing; `before = userSnapshot(current, roleNameOf(current.roleId))`;
  apply fields; `after = userSnapshot(current, roleNameOf(current.roleId))`; if
  `snapshotsDiffer(before, after) || passwordChanged`, call `recordEvents` **then** `em.save(current)`
  (S10: the actor subselect reads the old name when the caller is the target). Payload:
  `{ before, after, passwordChanged }`.
- **remove** — lock the row as above → 404; `before = userSnapshot(...)`; set `deletedAt`/`isActive`;
  `em.save`; `recordEvents` `UserDeleted` with `after: null`.
- **setCourses** — the existing pre-transaction checks stay. Inside, lock order **user → academic year →
  courses**: `SELECT id FROM users WHERE id = $1 AND institution_id = $2 AND deleted_at IS NULL FOR
  UPDATE` (404 'Usuario no encontrado' if gone) so two concurrent replacements serialize and each reads
  the `before` the previous one left; then the existing `lockOwner`/course `FOR SHARE` locks; read the
  current `course_id`s for `(userId, academicYearId)` through `em`; delete + insert as today; record
  `UserCoursesChanged` only when the sorted, de-duplicated sets differ. No existing path locks a
  `users` row after an academic year or course, so this order cannot deadlock (course/year deletes only
  read `user_courses` via `EXISTS`, without locking users).
- **setModules** — validation stays before. Inside: lock the user row `FOR UPDATE` as above, read current
  `module_key`s, delete + insert as today (de-duplicate the input before inserting — a duplicate key
  today hits the unique constraint; with de-duplication the result is the same set), record
  `UserModulesChanged` only when the sorted sets differ.

- **updateMe** (R10) — inside a transaction: `lockLiveUser(em, userId)`; if `institutionId === null`
  apply and save without event (superadmin, S4); else `before` snapshot, apply the four fields, `after`
  snapshot; if they differ, `recordEvents` `UserUpdated` (`passwordChanged: false`, actor = `userId`)
  **then** `em.save` (S10). `getMe(userId)` after the commit, as today.
- **changePassword** (R10) — `bcrypt.compare` and `bcrypt.hash` of the new password stay before the
  transaction (CPU work must not hold the row lock); a wrong current password throws 400 before any
  write. Inside: `lockLiveUser`; if `passwordHash` changed since the pre-read, re-check with
  `bcrypt.compare` (rare race, keeps the 400 semantics); set the hash; record `UserUpdated` with
  `before` deep-equal `after` and `passwordChanged: true` (non-NULL institution only); `em.save`.
- **template upsert** (R11) — validation (`findActiveAction`, blank template) stays before the
  transaction and throws 400 as today. Inside: `SELECT institution_id FROM users WHERE id = $1 FOR UPDATE`
  (serializes concurrent edits of the same owner so each reads the right `before`); read the custom row
  through `em`; if it exists and `row.template === template`, return without writing; else save the row
  and, for a non-NULL institution, `recordEvents` `UserMessageTemplateChanged`
  (`before.template` = old text or `null`, `after.template` = new text).
- **template restore** (R11) — 404 check stays before. Inside: lock the owner row as above; read the
  custom row; if none, return without writing (no event, S14); else delete it and record the event with
  `after.template = null` (non-NULL institution only). Response stays `toItem(action, null)`.

`institutionId` of every event = the user row's `institution_id` (R8), read under the row lock for R10
and R11. For update/remove/setCourses/
setModules it equals the `institutionId` argument (the lookup filters by it); for create it is
`targetInstitutionId`.

## Error paths

| Condition | Where | Result |
|---|---|---|
| user gone between pre-check and lock | inside tx | 404 'Usuario no encontrado', rollback, no event |
| event insert fails | `recordEvents` | error propagates (500), whole tx rolled back (R7) |
| role not assignable | before tx | 403, unchanged |
| duplicate username | `em.save` inside tx | 409 via `errorMiddleware`, unchanged |
| wrong current password | `changePassword`, before tx | 400 'Contraseña actual incorrecta', no write, no event |
| invalid action / blank template | template `upsert`, before tx | 400, no write, no event |
| unknown action on restore | template `restoreDefault`, before tx | 404, no write, no event |
| superadmin owner (`institution_id NULL`) | R10/R11 inside tx | change applied, no event |

## Discarded alternatives

1. **A separate `user_audit_logs` table.** Rejected: the request says explicitly "dentro de
   domain_events, no tabla aparte", and the existing listing, keyset pagination, append-only trigger and
   actor snapshot already apply to any entity type.
2. **Strip `passwordHash` from a spread of the entity (`const { passwordHash, ...rest } = u`).** Rejected:
   a deny-list leaks every column added later (and `deletedAt`/`updatedAt` noise); an allow-list
   snapshot like `enrollmentSnapshot` is the established pattern.
3. **Record one event per changed course/module (`UserCourseAdded`/`Removed`).** Rejected: the operation
   is a replace; one event with the full before/after sets mirrors the user's action and keeps the
   history readable, and the request names the event `UserCoursesChanged`.
4. **Write the event after `em.save` in `update()`/`updateMe()`.** Rejected only for the self-edit case (S10): the
   actor subselect would read the new name. Writing it before the save inside the same transaction keeps
   atomicity identical.

5. **Template payload `before: null` / `after: null` for default (instead of `{ actionKey, template: null }`).**
   Rejected: the `actionKey` would disappear from one side, a reader of a restore event would need the
   other side to know which template was restored, and `null` at the top level already means "the
   entity did not exist" in every other event type. One object shape with `template: null` reads the
   same in both directions (S13).
6. **A separate `entity_type 'user_message_template'`.** Rejected: the user asked for `entity_type 'user'`
   with `entity_id` = the user, so the template history appears in the user's own trail
   (`entity_type=user&entity_id=<id>`); `user_message_templates.id` changes on every restore/customize
   cycle and would fragment the history.
7. **A separate event type for self-service edits (`UserProfileUpdated`).** Rejected: the user asked for
   `UserUpdated` with the same snapshot; the actor already tells self-edit from admin edit.

## Test approach

Integration style (`docs/conventions.md` "Tests"): a dedicated test institution prefix
(`__test_userde_inst_`), users prefix `testuser_userde_`, real router + middlewares, cleanup purges
`domain_events` of the test institutions under `app.domain_events_purge`. R7 uses the failing-trigger
technique already in `tests/citation-domain-events.test.ts` (a trigger rejecting inserts for one test
institution, dropped in `after`). Table-driven: one `test` per R with a loop over its case rows. R10 and P2 mount `auth.controller`;
R11 mounts `notification-template.controller`; both behind the same auth stub as the user routes. The
R7 template cases need an active action in `message_template_actions` (use an existing seeded key, e.g.
`absences`, and clean only the test users' `user_message_templates` rows).
