# Requirements — Withdrawal reasons catalog

Part 1 of 3 of the split of feature #20 `student_withdrawal`: #21 `withdrawal_reasons_catalog` (this
spec) → #22 `student_withdrawal_records` → #23 `withdrawn_enrollment_hiding`. This part only creates
the per-institution `withdrawal_reasons` catalog (table, default seed, CRUD API, permissions). The
`student_withdrawals` table, withdraw/reinstate endpoints, statistics by reason and the hiding of
withdrawn enrollments belong to #22/#23 and are out of scope here.

## Request (verbatim)
Retiro de matrícula (por año lectivo) con tabla student_withdrawals y catálogo withdrawal_reasons para estadística de motivos; observaciones opcionales; "apruebo la división pero quisiera que se contemple que GET /api/students se filtre considerando institucion y ano lectivo"

Feature title (no description recorded): "Per-institution withdrawal reasons catalog with default seed".

## Assumptions
- S1: The catalog has the same shape and API as `citation_reasons` (`specs/citation_reasons_management/`), without `severity`: `name` (required, 1–150 characters after trimming), optional `description`, and the `is_active` + `deleted_at` soft-delete pair. The request says only "catálogo withdrawal_reasons para estadística de motivos".
- S2: Names are unique per institution **case-insensitively and only among non-deleted rows** (partial unique index on `(institution_id, lower(name)) WHERE deleted_at IS NULL`). This deviates from `citation_reasons` (plain `UNIQUE(institution_id, name)`, which blocks re-creating a deleted name and allows "Otro"/"otro" twice) because duplicate spellings would split the "estadística de motivos".
- S3: "Default seed" = 8 reasons, in Spanish: `Cambio de domicilio`, `Cambio de institución educativa`, `Situación económica`, `Problemas de salud`, `Viaje o migración`, `Bajo rendimiento académico`, `Motivos disciplinarios`, `Otro`. The exact list is a guess (the request does not list any); edit it here before approval.
- S4: The migration seeds the defaults into every existing institution, and `POST /api/institutions` seeds them into each new institution in the same transaction. The seed skips a name the institution already has in any row (case-insensitive, including soft-deleted rows), so re-running the migration never duplicates a reason nor resurrects one the institution deleted.
- S5: New permission resource `withdrawal-reasons` (kebab-case, like `citation-reasons`), full CRUD seeded only for `admin`, `rector` and `superadmin`; no row for any other role. Managing the catalog stays an admin task.
- S6: `GET /api/withdrawal-reasons` is also allowed for roles that can read or create withdrawals (resource `student-withdrawals`, created by #22), using the existing `requireAnyPermission`, so #22's withdraw dialog can fill its dropdown without a follow-up fix (lesson of feature #16). Until #22 seeds that resource no role has it, so this changes nothing today. **#22 must name its resource exactly `student-withdrawals`.**
- S7: `admin:withdrawal-reasons` is added to `MODULE_KEYS` in `user.service.ts`, following the `admin:` prefix every admin sub-module uses in backend and frontend (`admin:users`, `admin:courses`, ...), so the frontend can gate a catalog admin screen per user. `citation-reasons` (backend) vs `admin:citation-reasons` (frontend) is a pre-existing mismatch fixed in a separate feature, not copied here. The permission resource stays `withdrawal-reasons` (S5). The request does not mention a screen.
- S8: The catalog is institution-level, not course-scoped: course-scoped callers see the whole institution's catalog. The service keeps the unused `_courseIds` parameter for parity with `citation-reason.service.ts`.
- S9: Deleting a reason is a soft delete with no "in use" check: no table references `withdrawal_reasons` yet; #22 will reference it by id and must keep showing a deleted reason's name on old records.
- S10: The request's `GET /api/students` filter (institution + academic year) and "observaciones opcionales" belong to #22/#23, not here.
- S11: Next free migration number is `26` (`postgres/` tops out at `25_citation_template_hora.sql`).

## R1 — Catalog table
The system SHALL provide migration `postgres/26_withdrawal_reasons.sql` that creates `withdrawal_reasons` and can be applied any number of times without error.

| Case | Check | Expected |
|---|---|---|
| a | columns after migration | `id` serial PK; `institution_id` integer NOT NULL → `institutions(id)`; `name` varchar(150) NOT NULL; `description` text NULL; `is_active` boolean NOT NULL default true; `deleted_at` timestamptz NULL; `created_at`/`updated_at` timestamptz NOT NULL default now() |
| b | insert two non-deleted rows, same institution, names `Otro` and `otro` | second insert fails with a unique violation |
| c | insert `Otro` when the institution's only `Otro` row is soft-deleted | succeeds |
| d | insert `Otro` in two different institutions | both succeed |
| e | apply the migration file twice in a row | no error on the second run |

## R2 — Default reasons seeded into existing institutions
WHEN migration 26 is applied, the system SHALL insert the 8 default reasons (S3) into every row of `institutions`, skipping any default name the institution already has in any row (case-insensitive, deleted or not).

| Case | Precondition | Expected after applying the migration |
|---|---|---|
| a | institution with no reasons | exactly the 8 defaults, all `is_active = true`, `deleted_at IS NULL`, `description IS NULL` |
| b | migration applied a second time | still exactly 8 rows for that institution (no duplicates) |
| c | institution soft-deleted `Otro`, migration re-applied | `Otro` still soft-deleted; still one `Otro` row |
| d | institution already has a custom `cambio de domicilio` (lowercase) | no second row whose `lower(name)` is `cambio de domicilio`; the other 7 defaults are inserted; its custom reasons are untouched |

## R3 — Default reasons seeded into new institutions
WHEN `POST /api/institutions` creates an institution, the system SHALL insert the same 8 default reasons for it in the same transaction as the institution row.

| Case | Input | Expected |
|---|---|---|
| a | valid body | 201 with the same response shape as before; the new institution has exactly the 8 defaults (active, not deleted) |
| b | compare the defaults of case a with R2a | identical set of names (the TS list and the migration list do not drift) |
| c | body rejected by existing validation (invalid color) | 400 as before; no institution and no `withdrawal_reasons` row created |

## R4 — List reasons
WHEN a permitted caller sends `GET /api/withdrawal-reasons`, the system SHALL respond 200 with the caller institution's non-deleted reasons ordered by `name` ascending.

| Case | Input | Expected |
|---|---|---|
| a | institution with defaults plus one soft-deleted reason | 200; array of the non-deleted reasons only, ordered by `name` ASC; each item has `id`, `institutionId`, `name`, `description`, `isActive`, `deletedAt`, `createdAt`, `updatedAt` |
| b | another institution has its own reasons | none of them returned |
| c | superadmin with `X-Institution-Id: <A>` | institution A's reasons |
| d | superadmin without `X-Institution-Id` | 400 `Selecciona una institución` (existing `requireInstitution`) |
| e | course-scoped caller (teacher with `user_courses`) with read access | the whole institution's list, same as case a |

## R5 — Create a reason
WHEN a caller with `withdrawal-reasons:create` sends `POST /api/withdrawal-reasons`, the system SHALL validate the body and create an active reason in the caller's institution.

| Case | Body | Expected |
|---|---|---|
| a | `{ "name": "  Embarazo  ", "description": "  x  " }` | 201; `name` = `Embarazo`, `description` = `x`, `isActive` = true, `institutionId` = caller's institution |
| b | `description` omitted, `null`, or only whitespace | 201; `description` = `null` |
| c | `name` missing, not a string, empty or only whitespace | 400 `El nombre del motivo no puede estar vacío`; no row created |
| d | `name` longer than 150 characters after trimming | 400 `El nombre no puede superar 150 caracteres`; no row created |
| e | `name` equal, ignoring case, to a non-deleted reason of the same institution | 409; no row created |
| f | `name` equal to a soft-deleted reason of the same institution | 201 |
| g | `name` equal to a reason of another institution | 201 |

## R6 — Update a reason
WHEN a caller with `withdrawal-reasons:update` sends `PUT /api/withdrawal-reasons/:id`, the system SHALL update only the fields present in the body and respond 200 with the updated reason.

| Case | Input | Expected |
|---|---|---|
| a | only `description` | 200; `description` changed, `name` unchanged |
| b | only `name` (with surrounding spaces) | 200; trimmed `name` stored, `description` unchanged |
| c | `name` blank / over 150 characters | 400 with the R5c / R5d message; row unchanged |
| d | `name` equal, ignoring case, to another non-deleted reason of the institution | 409; row unchanged |
| e | `id` missing, soft-deleted, or of another institution | 404 `Motivo de retiro no encontrado`; nothing changed |

## R7 — Delete a reason
WHEN a caller with `withdrawal-reasons:delete` sends `DELETE /api/withdrawal-reasons/:id`, the system SHALL soft-delete the reason and respond 204.

| Case | Input | Expected |
|---|---|---|
| a | non-deleted reason of the caller's institution | 204; row still in the table with `deleted_at` set and `is_active = false`; absent from the next `GET` |
| b | `id` missing, already soft-deleted, or of another institution | 404 `Motivo de retiro no encontrado`; nothing changed |

## R8 — Write permissions
The system SHALL guard `POST`, `PUT /:id` and `DELETE /:id` with `requirePermission('withdrawal-reasons', create|update|delete)`, and migration 26 SHALL seed that resource only for `admin`, `rector` and `superadmin`.

| Case | Input | Expected |
|---|---|---|
| a | any `/api/withdrawal-reasons` request without a token | 401; no row read or written |
| b | role without the matching `withdrawal-reasons` flag (no row, or the flag false) calls POST / PUT / DELETE | 403 on each; no row written |
| c | role with full `student-withdrawals` permissions but no `withdrawal-reasons` row calls POST / PUT / DELETE | 403 on each (read access of R9 does not leak to writes) |
| d | after migration | `admin`, `rector`, `superadmin` each have one `withdrawal-reasons` row with all four flags true |
| e | after migration | no `withdrawal-reasons` row for any other role |
| f | migration applied twice | still exactly one row per role in case d |

## R9 — Read access follows withdrawal permission
The system SHALL allow `GET /api/withdrawal-reasons` when the caller's role has at least one of `withdrawal-reasons:read`, `student-withdrawals:read` or `student-withdrawals:create`, and SHALL respond 403 otherwise.

| Case | Role permissions | Expected |
|---|---|---|
| a | only `withdrawal-reasons:read` | 200 |
| b | only `student-withdrawals:read` | 200 |
| c | only `student-withdrawals:create` (read false) | 200 |
| d | none of the three (no rows, or only `student-withdrawals:update`/`delete`) | 403 `Sin permisos para este recurso` |
| e | superadmin with no `role_permissions` rows checked | 200 |

## R10 — Module key
The system SHALL accept `admin:withdrawal-reasons` as a module key in `PUT /api/users/:id/modules`.

| Case | Body | Expected |
|---|---|---|
| a | `{ "moduleKeys": ["admin:withdrawal-reasons"] }` | 200; the user has one `user_modules` row `admin:withdrawal-reasons` |
| b | `{ "moduleKeys": ["admin:withdrawal-reason"] }` (typo) | 400 `Módulo(s) inválido(s): admin:withdrawal-reason` (existing behavior) |
