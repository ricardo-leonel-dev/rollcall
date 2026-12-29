# Requirements — academic_year_course_delete_superadmin_ui

## Request (verbatim)
sí, ábrelo como feature (decisión 2026-12-04): el front no debe permitir borrar el año en curso si ya existe actividad de por medio; solo yo, como superadmin, puedo manipular ese dato. La misma idea para el curso.

## Assumptions
- S1: "solo yo, como superadmin" is read as the role, not one specific person: every user whose role is `superadmin` (`AuthService.isSuperAdmin()`) sees the delete buttons; nobody else does. This matches the backend guard (`requireSuperadmin`, 403 for any other role).
- S2: "el año en curso" applies to every academic year, active or not. The backend refuses the delete of any year with related data, not only the active one (the request says "el año en curso si ya existe actividad de por medio").
- S3: "si ya existe actividad de por medio" is decided by the backend, not computed in the frontend. The API exposes no "has related data" flag, so the button stays visible to the superadmin and the backend's 409 reason is shown when it refuses (same reactive approach as feature 60).
- S4: only the delete buttons are hidden. Edit, activate and "Configurar trimestres" stay as they are today for every role that already sees them (the request only talks about deleting: "no debe permitir borrar").
- S5: a 403 from these two deletes (role changed while the screen was open) shows the backend's message (`Solo un superadmin puede borrar años lectivos` / `... cursos`) instead of the generic `Error al eliminar`. Other screens keep their current 403 handling.
- S6: the confirmation texts of the year and course deletes are rewritten to state the new backend rule (any related data blocks the delete), because the current ones only mention absences/justifications/citations/withdrawals and are now inaccurate.
- S7: the success path stays as today: no success toast is added, the list is reloaded with `loadAll()` (acceptance says "como hoy").
- S8: R1 is accepted on behavior, by a browser smoke against the running stack (user decision 2026-12-04), not only by the source-structure test. The test users come from the existing convention, no invented credentials: the superadmin is the dev seed account (`superadmin` / `Admin2026!`, `backend/src/seed.ts`, the same account earlier live smokes used). The dev database has no rector user and no known password for its other users, so the smoke, signed in as that superadmin, creates a disposable rector `zz-smoke-rector-<timestamp>` with a password generated in the run and the `admin` module, through the same users API the Usuarios tab calls (`POST /api/users`, `PUT /api/users/:id/modules`), and deletes it in teardown (`DELETE /api/users/:id`), as docs/verification.md asks for any record a smoke creates. Same for an inactive academic year when the institution has none (`ZZ smoke <timestamp>`).

## R1 — Delete buttons only for the superadmin
WHILE the signed-in user is not a superadmin, the system SHALL NOT render the delete button of an academic year or of a course in the admin screen; WHILE the user is a superadmin, the system SHALL render them.

| Case | User | Place | Expected |
|---|---|---|---|
| a | superadmin | academic year row (Años lectivos tab) | delete button rendered, calls `deleteYear(y.id)` |
| b | superadmin | course row, desktop table | delete button rendered, calls `deleteCourse(c.id)` |
| c | superadmin | course card, mobile list | delete button rendered, calls `deleteCourse(c.id)` |
| d | not superadmin (e.g. rector, admin) | any of the three places above | no delete button in the DOM |
| e | not superadmin | same rows | edit button (and, for years, activate / configure quarters) still rendered |

Acceptance evidence (T6 smoke, signed in through `/login`, desktop 1280x900 and mobile 375x812, counting only buttons the user can see):

| Case | Signed in as | Asserted in the smoke JSON |
|---|---|---|
| a | superadmin | every academic year row shows a visible delete button (`Eliminar año lectivo`), at both widths |
| b | superadmin | at 1280, every course row of the table shows a visible delete button (`Eliminar curso`) |
| c | superadmin | at 375, every course card shows a visible delete button (`Eliminar curso`) |
| d | rector | zero visible delete buttons on the year rows (both widths), the course table (1280) and the course cards (375), while the rows themselves are listed (row count > 0) |
| e | rector | each year row shows its edit button, the active year shows "Configurar trimestres" and an inactive year shows "Marcar como año activo"; each course row (1280) and card (375) shows its edit button |

## R2 — Delete refusal shows the backend's reason
IF the delete of an academic year or a course fails with 409 or 403 THEN the system SHALL show the `error` message of the response body, as it comes; IF it fails with any other status, or the body carries no message, THEN the system SHALL show `Error al eliminar`.

| Case | Target | Response | Toast shown |
|---|---|---|---|
| a | academic year | 409 `{ error: "El año lectivo tiene datos relacionados (matrículas, trimestres): no se puede borrar" }` | that exact text |
| b | course | 409 `{ error: "El curso tiene datos relacionados (asignaciones curso-año, asignaciones de usuarios): no se puede borrar" }` | that exact text |
| c | academic year | 403 `{ error: "Solo un superadmin puede borrar años lectivos" }` | that exact text |
| d | course | 403 `{ error: "Solo un superadmin puede borrar cursos" }` | that exact text |
| e | either | 500 | `Error al eliminar` |
| f | either | 409 or 403 with empty/missing `error` | `Error al eliminar` |
| g | either | no response (status 0 / no status) | `Error al eliminar` |

## R3 — Confirmation states the new delete rule
WHEN the superadmin asks to delete an academic year or a course, the system SHALL open the confirmation dialog with a text that states the delete is refused while the record has related data, names the kinds the backend checks, and warns it cannot be undone.

| Case | Target | Text must contain | Text must not contain |
|---|---|---|---|
| a | academic year | `Solo se elimina si no tiene`, `matrículas`, `trimestres con fechas o descripción`, `cursos asignados`, `usuarios asignados`, `no se puede deshacer` | `Retirar`, `faltas, atrasos, justificaciones, citaciones o un retiro registrado` |
| b | course | `Solo se elimina si no tiene`, `matrículas`, `años lectivos asignados`, `usuarios asignados`, `no se puede deshacer` | `Retirar`, `trimestres`, `faltas, atrasos, justificaciones, citaciones o un retiro registrado` |

Exact copy is in design.md "UI copy".

## P1 — Delete and reload stay apart
A successful delete of a year or course still reloads the list with `loadAll()`; a failure of that reload still shows `El borrado se hizo, pero no se pudo recargar la lista` and never the delete-failure message; a failed delete still does not reload (existing `deleteThenReload` behavior, test only).

## P2 — Student and enrollment deletes keep their handling
The student delete keeps `STUDENT_DELETE_CONFIRM_MESSAGE` (pointing at Retirar) and `deleteFailureMessage` still returns the generic message for a 403 (only 409 carries the backend message there), so no other screen changes behavior (existing behavior, test only).
