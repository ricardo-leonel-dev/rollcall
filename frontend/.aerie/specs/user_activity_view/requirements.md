# Requirements — user_activity_view

## Request (verbatim)
créalas como pendientes con spec y card (2026-12-04): poder saber la acción de un usuario en el sistema
Ampliación (2026-12-07): sí, amplía la 63 — además de la actividad del usuario (actor_user_id), mostrar en la misma vista una pestaña con los cambios hechos SOBRE el usuario (GET /api/audit-events?entity_type=user&entity_id=<id>: UserCreated/Updated/Deleted/CoursesChanged/ModulesChanged/MessageTemplateChanged, backend feature 64), mismo permiso audit-events:read, sin cambios de backend.
Ampliación (2026-12-09): sí, agrega la pestaña Accesos

Description (recorded with the feature, used as the scope of the request above):
Pantalla (en administración de usuarios) que muestra la actividad de un usuario usando GET /api/audit-events?actor_user_id=<id> con fechas, tipo de evento y paginación por cursor. Reutiliza la lista de eventos del #57. Solo para roles con acceso institucional a la auditoría. Sin cambios de backend.

## Assumptions
- S1: the "pantalla" is a dialog opened from a new "Ver actividad" button on each row of the Usuarios tab of `/admin` (desktop table and mobile cards), like the existing "Editar"/"Permisos" row actions; no new route and no new `user_modules` key.
- S2: "acceso institucional a la auditoría" is gated in the browser by `audit-events:read` from `GET /api/permissions/me` (`loadOwnReadPermission`, as the student "Auditoría" tab does); the superadmin always passes. The frontend cannot know whether the caller is course-scoped (no backend change allowed), so a course-scoped caller that holds `audit-events:read` sees the button and gets the backend's 403, shown with fixed copy (R9 a).
- S3: the three tabs are, in this order, "Actividad" (events the user did, `actor_user_id`), "Cambios" (events on the user, `entity_type=user&entity_id`) and "Accesos" (login events that targeted the user, `entity_type=access&entity_id`). "Actividad" opens selected and loads on open; "Cambios" and "Accesos" each load the first time they are selected.
- S4: each tab keeps its own filters (event type, Desde, Hasta) and its own cursor; changing a filter in one tab does not reload the others.
- S5: the event type options of "Actividad" are every institution event a user can be the actor of, grouped by area, except the login events: `LoginSucceeded` is offered only in "Accesos" so it is not listed twice, and `LoginFailed`/`LoginRateLimited` never carry an actor (backend `auth.service.ts`, `login-rate-limit.service.ts`). With "Todos", "Actividad" still lists the user's `LoginSucceeded` events, because the backend stores them with `actor_user_id` = the user; this duplication with "Accesos" is accepted. "Cambios" offers the six user events only; "Accesos" offers `LoginSucceeded` and `LoginFailed`.
- S6: "Accesos" lists what the backend files under `entity_type='access'`, `entity_id=<user id>` in the selected institution (verified in backend `src/services/auth.service.ts`): `LoginSucceeded` (actor = the user) and `LoginFailed` with reason `wrong_password` or `inactive_user` (no actor, `institution_id` = the user's institution). Attempts with an unknown username (`reason: unknown_user`) and `LoginRateLimited` are stored with `entity_id` NULL and `institution_id` NULL, so they never appear here and stay only in the superadmin "Eventos de plataforma" view. A superadmin user's own logins are filed without institution, so its "Accesos" tab is empty (see S12).
- S7: `ExcelExported` and `RosterImported` get a Spanish label but no detail rows (their filters/summary payloads are out of scope).
- S8: in user events, `roleId` and `institutionId` are not shown (the role is shown by `roleName`; the institution never changes inside one institution's trail); course ids and module keys are shown by name using the courses already loaded by `/admin` and `MODULE_TREE`; an unknown id/key is shown as the raw value.
- S9: a password change (`UserUpdated` with `passwordChanged: true`) is shown as the row `Contraseña: Cambiada`; no password value exists in the payload.
- S10: in `UserMessageTemplateChanged`, `actionKey` is unchanged between sides and therefore not listed (same diff rule as every other update); only the template text is shown.
- S11: page size is 50, the same as the student and platform lists; date filters are local calendar days `YYYY-MM-DD`; a "Desde" later than "Hasta" is refused in the browser with the platform view's message and no request.
- S12: the button is shown on every user row, including the superadmin's; for a superadmin user the "Actividad" tab shows what it did inside the selected institution (its platform logins live in "Eventos de plataforma").

## R1 — The "Ver actividad" option is shown only to callers who may read the audit
The system SHALL show the "Ver actividad" button on each user row only when the caller may read `audit-events`.

| Case | Situation | Expected |
|---|---|---|
| a | superadmin | button shown on every row; no request to `/api/permissions/me` is made for this decision |
| b | non-superadmin, `/api/permissions/me` has `audit-events` with `canRead: true` | button shown on every row (desktop table and mobile cards) |
| c | `audit-events` missing or `canRead: false` | button not rendered in either layout |
| d | `/api/permissions/me` fails | button not rendered |
| e | button clicked | opens the user activity dialog for that row's user |

## R2 — One dialog, three tabs
WHEN the dialog opens, the system SHALL show the user's identity and three tabs, "Actividad", "Cambios" and "Accesos" in that order, with "Actividad" selected.

| Case | Situation | Expected |
|---|---|---|
| a | open | header shows the user's full name (or username when it has none), `@username` and role name |
| b | open | "Actividad" is selected and its first page is requested |
| c | open | no "Cambios" or "Accesos" request is sent until that tab is selected |
| d | "Cambios" or "Accesos" selected for the first time | that tab's first page is requested (once per tab) |
| e | switching back and forth | each tab keeps its loaded events, filters and cursor; no request is repeated |

## R3 — Activity request and cursor paging
WHEN the "Actividad" tab loads, a filter of that tab changes, or its "Cargar más" is pressed, the system SHALL request `GET /api/audit-events` with `actor_user_id=<id>` and the tab's filters, and SHALL page with the backend cursor.

| Case | Input | Expected |
|---|---|---|
| a | user 7, no filters, first page | `/api/audit-events?actor_user_id=7&limit=50` (no `entity_type`, `entity_id`, `before_id`, `scope`, `enrollment_id`) |
| b | `nextBeforeId` = 900 | same URL plus `before_id=900` |
| c | event type `AbsenceRecorded`, Desde 2026-12-01, Hasta 2026-12-07 | `actor_user_id=7&limit=50&event_type=AbsenceRecorded&date_from=2026-12-01&date_to=2026-12-07` |
| d | "Todos" | no `event_type` |
| e | page answered with `nextBeforeId: null` | "Cargar más" not shown |
| f | next page answered | its items appended after the current ones |

## R4 — Changes request and cursor paging
WHEN the "Cambios" tab loads, a filter of that tab changes, or its "Cargar más" is pressed, the system SHALL request `GET /api/audit-events` with `entity_type=user&entity_id=<id>` and the tab's filters, and SHALL page with the backend cursor.

| Case | Input | Expected |
|---|---|---|
| a | user 7, no filters, first page | `/api/audit-events?entity_type=user&entity_id=7&limit=50` (no `actor_user_id`, `before_id`, `scope`) |
| b | `nextBeforeId` = 900 | same URL plus `before_id=900` |
| c | event type `UserCoursesChanged`, Desde 2026-12-01 | `entity_type=user&entity_id=7&limit=50&event_type=UserCoursesChanged&date_from=2026-12-01` |
| d | page answered with `nextBeforeId: null` / next page answered | "Cargar más" hidden / items appended |

## R5 — Filters of a tab
WHEN a filter of a tab changes, the system SHALL restart that tab's list from the first page and SHALL drop answers that belong to earlier filters.

| Case | Situation | Expected |
|---|---|---|
| a | event type, Desde or Hasta changes | cursor dropped, first page requested with the new filters |
| b | Desde 2026-12-08, Hasta 2026-12-01 | inline `La fecha "Desde" no puede ser posterior a "Hasta".`, no request, list emptied |
| c | Desde = Hasta, or only one end set | valid, request sent |
| d | an answer (page or failure) arrives after a newer load of the same tab started | ignored |
| e | a filter changes in one tab (e.g. "Actividad") | the other two tabs are not reloaded and keep their filters |

## R6 — Event type options per tab
The system SHALL offer, in each tab's "Tipo de evento" select, "Todos" followed by the event types that tab can list.

| Case | Tab | Expected options (value → label) |
|---|---|---|
| a | Cambios | `Todos`, `UserCreated` → `Usuario creado`, `UserUpdated` → `Usuario actualizado`, `UserDeleted` → `Usuario eliminado`, `UserCoursesChanged` → `Cursos asignados cambiados`, `UserModulesChanged` → `Módulos cambiados`, `UserMessageTemplateChanged` → `Plantilla de mensaje cambiada` |
| b | Actividad | `Todos`, then groups: `Faltas` (AbsenceRecorded/Updated/Deleted), `Justificaciones` (JustificationCreated/Updated/Deleted), `Citaciones` (CitationCreated/Updated/Closed/Deleted), `Matrículas y retiros` (EnrollmentCreated/Updated/Deleted, StudentWithdrawn, StudentReinstated, WithdrawalVisibilityChanged), `Usuarios` (the six of case a), `Datos` (ExcelExported, RosterImported); no `Accesos` group |
| c | Actividad | does not offer `LoginSucceeded`, `LoginFailed` or `LoginRateLimited` |
| d | any option | its label equals `auditEventLabel(value)` |
| e | Accesos | exactly `Todos`, `LoginSucceeded` → `Inicio de sesión exitoso`, `LoginFailed` → `Inicio de sesión fallido` (no `LoginRateLimited`) |

## R7 — Names of the user and data events
The system SHALL name the user and data events in Spanish in the list and in the filters.

| Case | Event type | Label |
|---|---|---|
| a | the six user events | the labels of R6 a |
| b | `ExcelExported` | `Reporte exportado a Excel` |
| c | `RosterImported` | `Nómina importada` |
| d | any event type already labelled (absences, citations, enrollments, justifications, withdrawals, logins) | label unchanged |

## R8 — What a user event changed
WHEN a listed event has `entityType: 'user'`, the system SHALL show its changed fields with user-facing names and values.

| Case | Payload | Expected change rows |
|---|---|---|
| a | `UserCreated`, after `{username, fullName, email, roleName, isActive, title, signatureLabel}` | `Usuario`, `Nombre`, `Correo`, `Rol`, `Usuario activo`, `Título`, `Firma` (non-null ones), no `roleId`/`institutionId`/`id` |
| b | `UserUpdated`, `roleId` 3→5 and `roleName` docente→rector | one row `Rol: docente → rector`; no `roleId` row |
| c | `UserUpdated`, snapshots equal, `passwordChanged: true` | one row `Contraseña: Cambiada` (no before value, no arrow) |
| d | `UserUpdated`, `isActive` true→false, `passwordChanged: false` | `Usuario activo: Sí → No`; no `Contraseña` row |
| e | `UserCoursesChanged`, courseIds `[3]` → `[3, 9]`, courses 3 "8vo A", 9 "9no B" | `Cursos: 8vo A → 8vo A, 9no B` |
| f | course id not among the loaded courses (e.g. 44) | shown as `44` |
| g | `UserModulesChanged`, moduleKeys `[]` → `["absences"]` | `Módulos: — → Inasistencias` (label from `MODULE_TREE`) |
| h | `UserMessageTemplateChanged`, template `"Hola"` → `null` | `Plantilla: Hola → —` |
| i | `UserDeleted`, before snapshot | the non-null fields as in case a, shown as removed values |
| j | non-user event with `isActive` (enrollment) | label stays `Matrícula activa` |

## R9 — Refused requests
IF a tab's request fails THEN the system SHALL show a message chosen by status in that tab.

| Case | Status | Message |
|---|---|---|
| a | 403 | `No tienes acceso a la auditoría de toda la institución.` (no "Reintentar") |
| b | 400 | `Los filtros no son válidos. Revisa las fechas y el tipo de evento.` (no "Reintentar") |
| c | any other (0, 500, …) | Actividad `No se pudo cargar la actividad del usuario.` / Cambios `No se pudieron cargar los cambios del usuario.` / Accesos `No se pudieron cargar los accesos del usuario.`, each with "Reintentar" |
| d | failure on "Cargar más" after events are shown | loaded events stay, message next to the button (shared list behavior) |

## R10 — Empty result
WHEN a tab's first page returns no events, the system SHALL show that tab's empty text.

| Case | Tab | Text |
|---|---|---|
| a | Actividad | `Este usuario no tiene actividad registrada para estos filtros.` |
| b | Cambios | `No hay cambios registrados sobre este usuario para estos filtros.` |
| c | Accesos | `No hay accesos registrados de este usuario para estos filtros.` |

## R11 — Accesses request, paging and detail
WHEN the "Accesos" tab loads, a filter of that tab changes, or its "Cargar más" is pressed, the system SHALL request `GET /api/audit-events` with `entity_type=access&entity_id=<id>` and the tab's filters, SHALL page with the backend cursor, and SHALL show each access with the existing access detail rows.

| Case | Input | Expected |
|---|---|---|
| a | user 7, no filters, first page | `/api/audit-events?entity_type=access&entity_id=7&limit=50` (no `actor_user_id`, `before_id`, `scope`, `username`, `ip`) |
| b | `nextBeforeId` = 900 | same URL plus `before_id=900` |
| c | event type `LoginFailed`, Desde 2026-12-01, Hasta 2026-12-07 | `entity_type=access&entity_id=7&limit=50&event_type=LoginFailed&date_from=2026-12-01&date_to=2026-12-07` |
| d | page answered with `nextBeforeId: null` / next page answered | "Cargar más" hidden / items appended |
| e | `LoginFailed`, actor null, payload `{username: "jperez", reason: "wrong_password", ip: "10.0.0.5", userAgent: "UA"}` | rows `Usuario: jperez`, `Motivo: Contraseña incorrecta`, `IP: 10.0.0.5`, `Navegador: UA`; no actor line |
| f | `LoginFailed`, reason `inactive_user` | `Motivo: Usuario inactivo` |
| g | `LoginSucceeded`, actor = the user, payload `{ip, userAgent}` | rows `Usuario` (the actor's username), `IP`, `Navegador`; no `Motivo`; actor line shown |

## P1 — Student "Auditoría" tab keeps its behavior
Labels, change rows, empty text (`Sin eventos de auditoría para esta matrícula`), URL and paging of the student audit tab are unchanged: `tests/student_history_audit_events.test.mjs` stays green unchanged.

## P2 — Platform events view keeps its behavior
The superadmin platform view keeps its URL, filters, options and messages: `tests/platform_audit_events_view.test.mjs` stays green unchanged.
