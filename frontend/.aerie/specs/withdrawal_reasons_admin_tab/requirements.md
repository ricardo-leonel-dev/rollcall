# Requirements — withdrawal_reasons_admin_tab

> Feature 49, part 1 of 4 of the superseded feature 46 `student_withdrawal_ui`. The approved split lives in
> `progress/explore_student_withdrawal_ui_context.md`, section "49 — withdrawal_reasons_admin_tab".
> Backend surface (shipped, backend feature 21): `GET / POST / PUT / DELETE /api/withdrawal-reasons`,
> permission resource `withdrawal-reasons`, module key `admin:withdrawal-reasons` (grantable, not used for the sidebar entry; see S1).
> Out of scope: the withdraw action (50), the withdrawn-students view (51), the stats panel (52).

## Request (verbatim)

Quiero agregar una forma de eliminar un estudiante y quiero que tenga la forma de retirarlo de la institucion. La idea es que creo que debe de existir un campo extra en el estudiante que me permita marcarlo como retirado. Cuando eso pase toda la informacion relacionada al estudiante debe quedar oculta en los procesos normales (es decir: faltas, justificaciones, citaciones, etc) y esta info se podra consultar dentro de una nueva opcion de estudiantes retirados en donde podre ver toda esta informacion.

Approved split item for this part (from the split, not the user's words): "New admin tab `withdrawal-reasons`
(module key `admin:withdrawal-reasons`), mirroring the `citation-reasons` tab and its dialog. List, create/edit
dialog (name required, max 150 chars, show the backend 400 messages), delete with confirmation, create/edit/delete
buttons gated by the `withdrawal-reasons` permission flags; tab visibility follows the `admin:withdrawal-reasons`
module."

## Assumptions

- S1 (decided by the user, 2026-11-18): The sidebar entry uses `moduleKey: 'admin'`, like every other admin subnav entry (`src/app/core/nav-items.ts:71-77`), overriding the split's "tab visibility follows the `admin:withdrawal-reasons` module". Anyone who can open `/admin` sees the tab; the API stays protected by the `withdrawal-reasons` role permission (backend unaffected: it already whitelists the module key).
- S2 (decided by the user, 2026-11-18): `admin:withdrawal-reasons` is still added to `MODULE_TREE` and `MODULE_KEYS` so it can be granted, consistent with the other `admin:*` sub-keys.
- S3 (decided by the user, 2026-11-18): The tab body is guarded the same way as the other admin tabs (`activeTab() === 'withdrawal-reasons'` only, no `canAccessModule('admin:withdrawal-reasons')` check); the `/admin` route itself is already behind `moduleGuard` with module `admin`.
- S4 (confirmed by the user, 2026-11-18): The current user's flags come from `GET /api/roles/permissions/:roleId` with the user's own `roleId` (every seeded role has `roles` read); a superadmin gets all four flags without a request; a missing `withdrawal-reasons` row or a failed request means all flags false, so the action buttons are hidden.
- S5 (decided by the user, 2026-11-18): The list shows only Nombre, Descripción and the actions column. There is no Estado column and no Activo/Inactivo badge, in the table or in the mobile rows (the backend cannot change `isActive` and hides deleted rows).
- S6: The dialog has only Nombre and Descripción (no severity: the backend accepts only `name` and `description`).
- S7 (decided by the user, 2026-11-18): Chapter numerals follow sidebar order: users I, courses II, years III, permissions IV, citation-reasons V, withdrawal-reasons VI, roster VII, institutions VIII. Roster (was VI) and institutions (was VII) are renumbered. The sidebar entry goes right after "Motivos de citación".
- S8: UI copy is Spanish, matching the existing admin tabs; the empty state reads "No hay motivos de retiro registrados." (the split names no empty state). The icon `person_remove`, the toasts and the confirmation copy were approved unchanged by the user on 2026-11-18.
- S9: A failed list load shows an empty list (the citation-reasons pattern, `.catch(() => [])`) and must not break the other admin tabs.

---

## R1 — Admin tab registration and chapter numerals

The admin screen SHALL expose a "Motivos de retiro" tab identified by the query parameter `tab=withdrawal-reasons`,
with its own chapter-header text, and SHALL number the admin chapters in sidebar order.

| Case | Input | Expected |
|---|---|---|
| a | `ADMIN_TAB_CHAPTER_NUMERAL` | exactly `{ users:'I', courses:'II', years:'III', permissions:'IV', 'citation-reasons':'V', 'withdrawal-reasons':'VI', roster:'VII', institutions:'VIII' }` |
| b | `ADMIN_TAB_EYEBROW_SUFFIX['withdrawal-reasons']` | `'Motivos de retiro'` |
| c | `ADMIN_TAB_TITLE['withdrawal-reasons']` | `'Motivos de retiro'` |
| d | `SECTIONS` admin subnav | contains `{ route: '/admin', icon: 'person_remove', label: 'Motivos de retiro', moduleKey: 'admin', queryParams: { tab: 'withdrawal-reasons' } }`, placed right after the "Motivos de citación" entry |
| e | `/admin?tab=roster` / `/admin?tab=institutions` (superadmin) | eyebrow reads "Capítulo VII" / "Capítulo VIII" |

## R2 — Tab visibility follows the `admin` module, like the other admin tabs

The system SHALL show the tab to every user who can open `/admin`, guard its body the same way as the other
non-superadmin admin tabs, and SHALL let an admin grant the `admin:withdrawal-reasons` sub-key.

| Case | Input | Expected |
|---|---|---|
| a | user with the `admin` module (explicit list, `null` list, or superadmin) | sidebar entry visible; `/admin?tab=withdrawal-reasons` renders the tab body |
| b | user without the `admin` module | sidebar entry hidden (same as "Motivos de citación") |
| c | tab body guard in `admin.component.ts` | `@if (activeTab() === 'withdrawal-reasons')`, with no `canAccessModule(...)` and no `isSuperAdmin()` condition |
| d | `MODULE_TREE` admin children and `MODULE_KEYS` | both contain `admin:withdrawal-reasons` labelled "Motivos de retiro" (`↳ Motivos de retiro` in `MODULE_KEYS`), right after `admin:citation-reasons` |

## R3 — Reasons list

WHEN the admin data loads and an institution is selected, the system SHALL issue `GET /api/withdrawal-reasons` and
render every returned row with its name and description.

| Case | Input | Expected |
|---|---|---|
| a | rows returned | desktop table (`Nombre`, `Descripción`, actions column) and mobile rows show each `name`; no `Estado` header and no `Activo`/`Inactivo` badge anywhere in the tab |
| b | `description` is `null` or empty | `—` in the table cell and the mobile row |
| c | N rows | folio text "Registros: **N** motivo" when N = 1, "motivos" otherwise |
| d | 0 rows | the empty state "No hay motivos de retiro registrados." in place of the rows |
| e | superadmin with no institution selected | no request; empty list |
| f | the request fails (any status) | empty list; the other admin tabs still load (see P2) |

## R4 — Current-user permission flags

The system SHALL resolve the current user's `canCreate`, `canUpdate`, `canDelete` flags for resource
`withdrawal-reasons` through a pure function
`resolveResourcePermissions(rows: RolePermission[] | null, resource: string, isSuperAdmin: boolean)`.

| Case | Input | Expected |
|---|---|---|
| a | `isSuperAdmin` true (any rows, including `null`) | all three flags true |
| b | rows contain `withdrawal-reasons` with `canCreate:true, canUpdate:false, canDelete:true` | `{ canCreate:true, canUpdate:false, canDelete:true }` |
| c | rows without a `withdrawal-reasons` entry | all three flags false |
| d | rows `null` (request failed) | all three flags false |
| e | non-superadmin load | flags come from `GET /api/roles/permissions/<currentUser.roleId>`; superadmin makes no such request |

## R5 — Actions gated by permission flags

WHILE the tab is shown, the system SHALL render each action only when its flag is true.

| Case | Flag | Expected |
|---|---|---|
| a | `canCreate` true / false | "Agregar motivo" button shown / absent |
| b | `canUpdate` true / false | edit icon on each row (table and mobile) shown / absent |
| c | `canDelete` true / false | delete icon on each row (table and mobile) shown / absent |
| d | `canUpdate` and `canDelete` both false | the actions column header and cells are absent |

## R6 — Create and edit dialog

The system SHALL open a "Nuevo motivo de retiro" / "Editar motivo de retiro" dialog with Nombre and Descripción
fields, and SHALL save it against the backend.

| Case | Input | Expected |
|---|---|---|
| a | open from "Agregar motivo" | `mode: 'create'`, empty fields, primary button "Crear" |
| b | open from a row's edit icon | `mode: 'edit'`, fields prefilled from the row, primary button "Guardar" |
| c | `name.trim()` empty or longer than 150, or a save in flight | primary button disabled; name input has `maxlength="150"` |
| d | submit in create mode | `POST /api/withdrawal-reasons` with `{ name: name.trim(), description: description.trim() \|\| null }` |
| e | submit in edit mode | `PUT /api/withdrawal-reasons/:id` with the same body |
| f | success | toast "Motivo de retiro creado" / "Motivo de retiro actualizado", dialog closes with `true`, list reloads |
| g | backend error with `error.error` (e.g. 400 "El nombre no puede superar 150 caracteres", 404 "Motivo de retiro no encontrado") | `NotificationService.error` with that exact message; dialog stays open |
| h | backend error without a message | `NotificationService.error('Error al guardar')`; dialog stays open |
| i | "Cancelar" | dialog closes with `false`, no request, no reload |

## R7 — Delete with confirmation

WHEN the user clicks a row's delete icon, the system SHALL ask for confirmation before deleting.

| Case | Input | Expected |
|---|---|---|
| a | click delete | `ConfirmDialogComponent` with title "Eliminar motivo de retiro" and message "¿Eliminar este motivo de retiro? Ya no aparecerá al retirar estudiantes." |
| b | cancel | no request |
| c | confirm, backend 204 | `DELETE /api/withdrawal-reasons/:id`, toast "Motivo de retiro eliminado", list reloads (the row disappears) |
| d | confirm, backend error | `NotificationService.error(err.error.error ?? 'Error al eliminar')`, list unchanged |

## P1 — Existing admin tabs keep their eyebrows, titles and subnav

The existing `ADMIN_TAB_EYEBROW_SUFFIX` and `ADMIN_TAB_TITLE` entries, the existing admin subnav entries (labels,
icons, module keys, query params, relative order) and the "Motivos de citación" tab behavior stay as they are
(test only). The numerals are not preserved: the new map is pinned by R1a.

## P2 — Admin load survives a withdrawal-reasons failure

`loadAll()` still fills courses, users, roles, quarters and citation reasons when `GET /api/withdrawal-reasons` or
the permissions request fails (test only: the new calls must not reject the shared `Promise.all`).
