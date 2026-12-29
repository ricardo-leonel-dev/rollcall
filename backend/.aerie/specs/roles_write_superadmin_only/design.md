# Design — roles_write_superadmin_only

Conventions (controller/service split, middleware order, raw-SQL migrations in `../postgres/`) follow
`docs/architecture.md` and `docs/conventions.md`; only the choices made inside them are explained here.

## Context

- `roles` and `role_permissions` are global (no `institution_id`, `../postgres/02_auth_schema.sql`).
- `src/controllers/role.controller.ts` guards every route only with `requirePermission('roles', action)`.
  The seed gives admin and rector `true` on all four flags for `roles`, so any admin/rector of any
  institution can rename, create, delete roles and rewrite every role's permissions platform-wide
  (including granting themselves anything).
- `requirePermission` already lets `roleName === 'superadmin'` through without a DB lookup.
- Assigning a role to a user goes through `src/controllers/user.controller.ts` (resource `users`) and
  `assertRoleAssignable` in `src/services/user.service.ts`; it never checks the `roles` resource, so it is
  not affected by this change (P3 proves it).

## Changes

### 1. `src/middleware/role.middleware.ts` — new exported middleware

```ts
export function requireSuperadmin(message: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) { res.status(401).json({ error: 'No autenticado' }); return; }
    if (req.user.roleName !== 'superadmin') { res.status(403).json({ error: message }); return; }
    next();
  };
}
```

- Synchronous, no DB access: the decision depends only on the verified JWT, the same source
  `requirePermission` and `bull-board.ts` already trust for `roleName`.
- The message is a parameter so the pending `academic_year_course_delete_superadmin_only` feature (60)
  can reuse the middleware with its own wording. No other caller changes in this feature.

### 2. `src/controllers/role.controller.ts` — write routes

```ts
const SUPERADMIN_ONLY = requireSuperadmin('Solo un superadmin puede modificar roles y permisos');

router.post('/',                    SUPERADMIN_ONLY, ...);   // was requirePermission(R,'create')
router.put('/:id',                  SUPERADMIN_ONLY, ...);   // was requirePermission(R,'update')
router.delete('/:id',               SUPERADMIN_ONLY, ...);   // was requirePermission(R,'delete')
router.put('/permissions/:roleId',  SUPERADMIN_ONLY, ...);   // was requirePermission(R,'update')
```

- `requirePermission` is **replaced**, not stacked: for a superadmin it is a no-op, for everyone else the
  guard already answers 403, so keeping both adds a DB query with no effect.
- The two `GET` routes keep `requirePermission(R,'read')` unchanged (P2).
- The guard runs before the handler, so a non-superadmin never reaches `findById` and gets 403 for
  unknown ids too (R1 case g).
- The protected-role and reserved-name checks (R3, R4) live in `src/services/role.service.ts` (change 4),
  since they are business rules about the data, not about who is asking.

### 4. `src/services/role.service.ts` — protect the superadmin role and reserve its name

```ts
const SUPERADMIN = 'superadmin';
const PROTECTED_MSG = 'El rol superadmin no se puede modificar ni eliminar';
const RESERVED_MSG = 'El nombre superadmin está reservado';
const conflict = (msg: string) => Object.assign(new Error(msg), { status: 409 });
const isReservedName = (name: unknown) =>
  typeof name === 'string' && name.trim().toLowerCase() === SUPERADMIN;

export async function create(data) {
  if (isReservedName(data.name)) throw conflict(RESERVED_MSG);          // R4 a-c, before save
  ...unchanged (still lowercases)
}

export async function update(id, data) {
  const r = await findById(id);                                          // 404 first, unchanged
  if (r.name === SUPERADMIN) {
    const renames = data.name !== undefined && data.name !== SUPERADMIN; // exact compare: case change = rename
    const deactivates = data.isActive === false;
    if (renames || deactivates) throw conflict(PROTECTED_MSG);           // R3 a-c
  } else if (isReservedName(data.name)) {
    throw conflict(RESERVED_MSG);                                        // R4 d-e
  }
  ...unchanged (Object.assign + save)
}

export async function remove(id) {
  const r = await findById(id);
  if (r.name === SUPERADMIN) throw conflict(PROTECTED_MSG);              // R3 d
  ...unchanged
}
```

- All throws happen before `save`, so a refused request writes nothing.
- `updatePermissions` is not touched (S10, R3 case g).
- R4 a (`POST { name: 'superadmin' }`) today already ends in 409 `Registro duplicado` through the UNIQUE
  violation; the explicit check runs first so the answer names the real reason and does not depend on
  the error-middleware string match. Case b (`SUPERADMIN`) is the same path after lowercasing, so it is
  409 today too, not 500 (verified in `src/middleware/error.middleware.ts`: any message containing
  `duplicate key` maps to 409). Case e (`PUT { name: 'SuperAdmin' }`) is the real gap: `update()` does not
  lowercase and UNIQUE is case-sensitive, so it is saved today.
- `findById` filters `deleted_at IS NULL`; the superadmin role can never be soft-deleted after this
  change, so it is always found.

### 3. `../postgres/37_roles_write_superadmin_only.sql` — data migration

```sql
SET search_path TO attendance, public;

BEGIN;

-- Roles and permissions are global: only the superadmin manages them.
-- The API enforces it; this keeps role_permissions telling the same story.
UPDATE role_permissions rp
   SET can_create = FALSE, can_update = FALSE, can_delete = FALSE
  FROM roles r
 WHERE r.id = rp.role_id
   AND rp.resource = 'roles'
   AND r.name <> 'superadmin'
   AND (rp.can_create OR rp.can_update OR rp.can_delete);

COMMIT;
```

- Idempotent by construction (a second run matches zero rows). `can_read` is never in the `SET` list.
- Plain `UPDATE` only, so it runs as-is on Supabase: no `_supabase` variant.
- Applied manually (`psql $DATABASE_URL -f ../postgres/37_roles_write_superadmin_only.sql`), like every
  other migration; the test runs it itself (see below).

## Error paths

| Situation | Status | Body |
|---|---|---|
| No / invalid token | 401 | existing `authMiddleware` messages |
| Authenticated, not superadmin, any write route | 403 | `{ "error": "Solo un superadmin puede modificar roles y permisos" }` |
| Superadmin, unknown role id on PUT/DELETE | 404 | existing `Rol no encontrado` from `findById` (unchanged) |
| Superadmin renames / deactivates / deletes the `superadmin` role | 409 | `{ "error": "El rol superadmin no se puede modificar ni eliminar" }` |
| Superadmin creates or renames another role to `superadmin` (any case, surrounding spaces) | 409 | `{ "error": "El nombre superadmin está reservado" }` |

## Tests

One new file, `tests/roles-write-superadmin-only.test.ts`, added to both lists in `tests/run.sh`
(the `tsc` file list and the `node --test` list). Same shape as `tests/user-modules.test.ts`: real
`AppDataSource`, an Express app mounting `authMiddleware`, `institutionMiddleware`, `/api/roles`
(`role.controller`), `/api/users` (`user.controller`) and `errorMiddleware` on an ephemeral port; users
from `tests/helpers/test-users.ts`.

- Prefix `testroleswrite_` for every user and role the test creates; `cleanup()` (before and after)
  deletes, in order: users with the prefix, `role_permissions` of roles with the prefix, roles with the
  prefix. Never deletes or renames a seeded role.
- R1 case f needs a throwaway role (`testroleswrite_granted_<pid>`) inserted directly with a
  `role_permissions` row `('roles', true, true, true, true)`, and a user holding it, inserted *after* the
  migration ran so the grant is live while the request is made.
- R2 runs the migration file (`fs.readFileSync` + `AppDataSource.query`, as `user-modules.test.ts` does
  with migration 27). To prove case a/b actually flip, the test first sets admin's and rector's `roles`
  row to all-true, then runs the migration, then asserts. This leaves those rows exactly as the migration
  would, so the shared dev DB ends in the intended state. Case e snapshots admin's `users` row before and
  compares after. Case f runs the file a second time and compares a full snapshot of `role_permissions
  WHERE resource = 'roles'`.
- R1 "nothing changed" assertions compare the role row / that role's `role_permissions` rows before and
  after each forbidden call.
- R3 works on the **seeded** `superadmin` role (looked up by name). Every refused call must leave it
  unchanged; the test snapshots the row (`name`, `description`, `is_active`, `deleted_at`) before and
  compares after. Cases e/f change the description: the test stores the original and restores it in a
  `finally`. Case g sends the role's current permission rows back unchanged (read with GET first), so
  the shared dev DB is not altered. If a refused call ever succeeds the dev DB loses its superadmin
  identity, so the test asserts the snapshot after every case, not only at the end.
- R4 uses `testroleswrite_` roles for the PUT cases. Case f uses names that contain `superadmin` but are
  not it (`testroleswrite_superadmin_<pid>` for POST, `testroleswrite_supervisor_<pid>` for PUT), so the
  prefix cleanup removes them.
- P3 creates its users in the first institution (`SELECT id FROM institutions ORDER BY id LIMIT 1`), as
  `user-modules.test.ts` does.

## Discarded alternatives

1. **Migration only, keep `requirePermission`.** Rejected: one save in the permissions screen by a
   superadmin (or a future seed/migration) re-grants write on `roles` and the hole is back silently. The
   rule is "only the platform operator", which is a role identity, not a grantable permission.
2. **Guard only, no migration.** Rejected: `role_permissions` would keep saying admin/rector can
   create/update/delete roles, and the frontend permissions editor (which reads those rows) would keep
   offering actions that always fail. The migration keeps the data honest at near-zero cost.
3. **Stack `requireSuperadmin` in front of `requirePermission`.** Rejected: for a superadmin
   `requirePermission` is already a pass-through, for everyone else it is never reached; it would only add
   a query.
4. **Inline `if (req.user.roleName !== 'superadmin')` in each handler.** Rejected: four copies of the same
   check, and feature 60 needs the same guard; a named middleware is reviewable at the route line.

5. **Protect the superadmin role by id (seed id) or a new `is_system` column.** Rejected: the identity
   the code trusts is the name (login copies `role.name` into the JWT, 7 places compare
   `roleName === 'superadmin'`); protecting a different attribute would leave the name, which is what
   actually grants power, unprotected. A column also needs a migration and a backfill for no gain here.
6. **DB trigger blocking UPDATE/DELETE of the `superadmin` row.** Rejected: the guard would be invisible
   from the code, errors would surface as a raw Postgres exception (500 unless the middleware learned a
   new string), and manual fixes through `psql` (the only recovery path) would need to drop the trigger.
7. **Lowercase names in `update()` too, and rely on UNIQUE.** Rejected: it changes how every rename is
   stored (not asked for), and still answers `Registro duplicado`, which does not tell the operator the
   name is reserved.

## Before deploying (human check, not a requirement)

The rename-swap escalation (an admin renames `superadmin` away, then renames `admin` to `superadmin`) has
been open since the initial seed. Before applying this feature in production, the human checks on each
DB (Supabase and VPS):

```sql
SELECT id, name, is_active, deleted_at FROM roles ORDER BY id;
SELECT u.id, u.username, u.institution_id FROM users u JOIN roles r ON r.id = u.role_id
 WHERE r.name = 'superadmin';
```

Expected: one active `superadmin` row with the seed id, and only the known platform operators holding
it. Anything else is fixed by hand before the deploy, since after it the API can no longer rename that
role.

## Follow-ups (not in this feature)

- Frontend: hide create/edit/delete in the roles admin screen and the permissions editor's save for
  non-superadmins (`frontend/src/app/features/admin/role-dialog.component.ts` and the permissions editor),
  so admin/rector stop seeing buttons that answer 403.
- Deploy: apply `37_roles_write_superadmin_only.sql` to Supabase and the VPS DB with the batch deploy.
