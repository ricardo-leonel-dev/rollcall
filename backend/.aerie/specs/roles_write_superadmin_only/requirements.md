# Requirements — roles_write_superadmin_only

## Request (verbatim)
sí, crear la tarea 5a con spec y card (2026-12-04): cerrar roles y permisos a solo superadmin

Feature description (recorded with the request): Los roles son globales (compartidos por todas las
instituciones) pero admin y rector tienen CRUD completo sobre el recurso 'roles' (semilla
02_auth_schema.sql) y role.controller solo exige requirePermission. Un admin de un colegio puede cambiar
permisos, renombrar o borrar roles para todos los colegios. POST/PUT/DELETE de /api/roles y PUT
/api/roles/permissions/:roleId pasan a ser solo superadmin; migración que quita
can_create/can_update/can_delete sobre 'roles' a admin y rector (lectura se mantiene). Revisar que asignar
roles a usuarios (users) siga funcionando para admin.

## Assumptions
- S1: "solo superadmin" is enforced by an explicit check on `req.user.roleName === 'superadmin'` in the
  write routes, independent of `role_permissions`. A non-superadmin role that still holds (or is later
  re-granted) create/update/delete on `roles` gets 403 anyway (the request says "pasan a ser solo
  superadmin"; the migration alone would be undone by a single re-grant).
- S2: the migration removes write flags on `roles` from **every role except `superadmin`**, not only admin
  and rector (the request says "a admin y rector"). With the seed, admin and rector are the only
  non-superadmin roles holding them; a custom role that got them through the permissions screen is
  cleaned too, so `role_permissions` matches what the API enforces. `can_read` is never touched.
- S3: the 403 body is `{ "error": "Solo un superadmin puede modificar roles y permisos" }`, following the
  Spanish error-message style of the existing middlewares ("Solo superadmin" in bull-board).
- S4: the guard runs before any lookup, so a non-superadmin gets 403 even for a role id that does not exist
  (no 404 leaks which ids exist).
- S5: `PUT /api/roles/permissions/:roleId` keeps accepting any payload from a superadmin, including one
  that re-grants write on `roles` to another role; the guard makes such a grant ineffective, so no
  payload validation is added.
- S6: the frontend (roles dialog and permissions editor still visible to admin/rector) is out of scope;
  after this change those screens get 403 on save. Hiding them is a frontend follow-up.
- S7: the migration is `../postgres/37_roles_write_superadmin_only.sql`; it is a plain `UPDATE`, so no
  `_supabase` variant is needed.
- S8: the protected role is identified by its stored name: the `roles` row whose `name` is exactly
  `superadmin` (the value login copies into the JWT, `src/services/auth.service.ts`). No id is hard-coded.
- S9: `PUT /api/roles/:id` on the superadmin role is accepted when it only changes `description`. A body
  that carries `name: 'superadmin'` (unchanged) or `isActive: true` is still accepted, because the roles
  dialog always sends `name` with `description` (`frontend/.../role-dialog.component.ts`). Any other
  `name` or `isActive: false` is refused (decided in conversation, 2026-12-04: "block name/isActive
  changes and delete").
- S10: `PUT /api/roles/permissions/:roleId` on the superadmin role stays allowed for a superadmin: the
  superadmin bypasses `role_permissions` in `requirePermission`, so those rows have no effect (the request
  says "keep it simple").
- S11: the reserved-name check compares `name.trim().toLowerCase()` with `superadmin`, on create and on
  update. Today `create()` lowercases (so `SUPERADMIN` hits UNIQUE and the error middleware already answers
  409 `Registro duplicado`) but `update()` does not (so renaming a role to `SUPERADMIN` is saved as-is,
  since UNIQUE is case-sensitive). Neither path escalates privileges today (the JWT compare is exact), but
  a look-alike name misleads whoever reads the roles list, so both paths get the same explicit 409.
  `update()` keeps storing names as sent otherwise (no new lowercasing; the request does not ask for it).
- S12: the 409 messages are `El rol superadmin no se puede modificar ni eliminar` (R3) and
  `El nombre superadmin está reservado` (R4); neither contains `duplicate key` nor `unique`, so
  `errorMiddleware` passes them through unchanged.

## R1 — Role and permission writes are superadmin-only
IF a request to a role-write endpoint comes from a user whose `roleName` is not `superadmin` THEN the
system SHALL respond `403` with `{ "error": "Solo un superadmin puede modificar roles y permisos" }` and
SHALL leave `roles` and `role_permissions` unchanged.

Role-write endpoints: `POST /api/roles`, `PUT /api/roles/:id`, `DELETE /api/roles/:id`,
`PUT /api/roles/permissions/:roleId`.

| Case | Actor | Endpoint | Expected |
|---|---|---|---|
| a | admin | `POST /api/roles` | 403, no role row created |
| b | admin | `PUT /api/roles/:id` (existing test role) | 403, name/description unchanged |
| c | admin | `DELETE /api/roles/:id` (existing test role) | 403, `deleted_at` still NULL |
| d | admin | `PUT /api/roles/permissions/:roleId` | 403, `role_permissions` rows of that role unchanged |
| e | rector | each of the 4 endpoints | 403, nothing changed |
| f | a test role granted read/create/update/delete = true on `roles` in `role_permissions` | each of the 4 endpoints | 403, nothing changed (the DB grant does not open the door) |
| g | admin | `PUT /api/roles/:id` with an id that does not exist | 403 (not 404) |
| h | no `Authorization` header | any of the 4 endpoints | 401 (existing auth behavior) |

## R2 — Migration removes write grants on `roles`
WHEN `../postgres/37_roles_write_superadmin_only.sql` runs, the system SHALL set `can_create`,
`can_update` and `can_delete` to `false` on every `role_permissions` row with `resource = 'roles'` whose
role is not `superadmin`, and SHALL change nothing else.

| Case | Row before | Expected after |
|---|---|---|
| a | admin, `roles`, all four flags true | read true, create/update/delete false |
| b | rector, `roles`, all four flags true | read true, create/update/delete false |
| c | a test role, `roles`, read false + create/update/delete true | read false (untouched), create/update/delete false |
| d | superadmin, `roles` | unchanged (all true) |
| e | admin, `users` (other resource) | unchanged |
| f | migration run a second time | no error, same state as after the first run |

## R3 — The superadmin role cannot be renamed, deactivated or deleted
IF a superadmin sends `PUT /api/roles/:id` that would change the `name` or set `isActive` to `false`, or
`DELETE /api/roles/:id`, for the role whose stored name is `superadmin`, THEN the system SHALL respond
`409` with `{ "error": "El rol superadmin no se puede modificar ni eliminar" }` and SHALL leave the row
unchanged. A non-superadmin never reaches this check (R1 answers 403 first).

| Case | Actor | Request on the `superadmin` role | Expected |
|---|---|---|---|
| a | superadmin | `PUT` `{ name: 'superadministrador' }` | 409, message above, name still `superadmin` |
| b | superadmin | `PUT` `{ isActive: false }` | 409, `is_active` still true |
| c | superadmin | `PUT` `{ name: 'Superadmin', description: 'x' }` (case-only change) | 409, row unchanged (description too) |
| d | superadmin | `DELETE` | 409, `deleted_at` still NULL, `is_active` still true |
| e | superadmin | `PUT` `{ description: '<new>' }` | 200, description updated, name/`is_active` unchanged (S9) |
| f | superadmin | `PUT` `{ name: 'superadmin', description: '<new>', isActive: true }` | 200 (S9) |
| g | superadmin | `PUT /api/roles/permissions/:superadminRoleId` | 200, rows upserted (S10) |
| h | superadmin | `PUT` / `DELETE` on a non-superadmin test role | unchanged behavior: 200 / 204 (covered by P1) |
| i | admin | `PUT` / `DELETE` on the superadmin role | 403 from R1, not 409 |

## R4 — No other role can take the name `superadmin`
IF a superadmin sends `POST /api/roles`, or `PUT /api/roles/:id` for a role other than the superadmin role,
with a `name` that equals `superadmin` after trimming and lowercasing, THEN the system SHALL respond `409`
with `{ "error": "El nombre superadmin está reservado" }` and SHALL create or change nothing.

| Case | Request | Expected |
|---|---|---|
| a | `POST` `{ name: 'superadmin' }` | 409 reserved-name message (not `Registro duplicado`), no row created |
| b | `POST` `{ name: 'SUPERADMIN' }` | 409 reserved-name message, not 500, no row created |
| c | `POST` `{ name: ' superadmin ' }` | 409 reserved-name message, no row created |
| d | `PUT` test role `{ name: 'superadmin' }` | 409, test role name unchanged |
| e | `PUT` test role `{ name: 'SuperAdmin' }` | 409, test role name unchanged (today saved as-is) |
| f | `POST` `{ name: 'testroleswrite_superadmin_<pid>' }` / `PUT` test role `{ name: 'testroleswrite_supervisor_<pid>' }` | 201 / 200 (a name that only contains `superadmin` is accepted) |

Together with R3 (the real `superadmin` role can never be renamed or deleted, so the UNIQUE constraint on
`roles.name` always holds that name) this closes the rename-swap escalation path.

## P1 — Superadmin keeps full role management
A `superadmin` can still `POST /api/roles` (201), `PUT /api/roles/:id` (200), `PUT
/api/roles/permissions/:roleId` (200, rows upserted) and `DELETE /api/roles/:id` (204, soft-deleted), on a
throwaway test role (existing behavior, test only).

## P2 — Reads stay open to whoever has read
`GET /api/roles` and `GET /api/roles/permissions/:roleId` still return 200 for admin, rector, teacher and
readonly after the migration has run, and 403 for a role with no `roles` row in `role_permissions`
(existing behavior, test only).

## P3 — Admin still assigns existing roles to users
An admin still creates a user with `roleId` of an existing non-superadmin role (`POST /api/users`, 201)
and changes a user's `roleId` (`PUT /api/users/:id`, 200); assigning the `superadmin` role is still
refused with 403 by `assertRoleAssignable` (existing behavior, test only).
