# Requirements — platform_audit_events_view

## Request (verbatim)
crea la card de frontend para la vista de superadmin

Description (recorded with the feature, used as the scope of the request above):
Pantalla solo para superadmin que lista los eventos de auditoría sin institución (logins de superadmin e
intentos con usuario inexistente) usando GET /api/audit-events?scope=platform (backend feature 65
access_events_login_export; depende de que esté done). Mismos filtros de fecha, tipo de evento y paginación
por cursor que la lista de auditoría existente (sin enrollment_id); muestra username intentado, motivo, IP y
user agent del payload. Reutiliza el componente de lista de eventos del #57. Oculta para roles no superadmin.

## Assumptions
- S1: the view is a new superadmin-only tab of `/admin` (`?tab=platform-events`), gated exactly like the existing "Instituciones" tab (`superAdminOnly` nav entry + `auth.isSuperAdmin()` in the template); no new route and no new `user_modules` key (the request says "Oculta para roles no superadmin").
- S2: no new grantable sub-key (`admin:platform-events`) is added to `MODULE_TREE`/`MODULE_KEYS`: a role permission cannot open the view, matching the backend, which refuses everyone but the superadmin regardless of `role_permissions`.
- S3: the existing student "Auditoría" tab has no filter controls; "los mismos filtros" is read as the backend filters that list already supports (`date_from`, `date_to`, `event_type`) exposed as controls here, not as copying a UI that does not exist.
- S4: the event-type filter offers only the event types that can have no institution: `LoginSucceeded`, `LoginFailed`, `LoginRateLimited` (the last one was added by backend feature 71 and also lands in the platform view).
- S5: `LoginRateLimited` events are shown with the same details (username, reason, IP, user agent); the request only names LoginSucceeded/LoginFailed but the endpoint returns all three.
- S6: a `LoginSucceeded` payload carries no `username` and no `reason`: the user shown is the event's `actorUsername`, and the "Motivo" row is omitted for it instead of shown as an empty dash (the request says "muestra username intentado, motivo, IP y user agent del payload").
- S7: "reutiliza el componente del #57" means `StudentAuditEventsComponent` gains optional inputs and renders the access details; it is not renamed or moved, so the student tab keeps its selector and behavior.
- S8: 403 and 400 are shown with fixed Spanish copy chosen by status, not the raw backend `error` text; any other failure gets a generic message with "Reintentar".
- S9: a "Desde" later than "Hasta" is refused in the browser (inline message, no request) instead of sending a query that the backend would answer with an empty list.
- S10: page size is 50, the same as the student audit tab.
- S11: the "Usuario" and "IP" filters (added at the human's request after the first draft: "la vista de plataforma debe filtrar también por usuario y por IP") apply when Enter is pressed in the field, not on a typing debounce: one request per intent, and the trigger is pinned by a source assertion instead of timer-based tests.
- S12: a text filter's applied value is the input trimmed; empty after trim means the parameter is not sent (so clearing the field and pressing Enter removes that filter); the input carries `maxlength="255"`, and the URL builder also cuts the trimmed value to 255 characters so the backend's ">255 → 400" can never be reached from the UI.
- S13: the match semantics (partial, case-insensitive, `%`/`_` literal; `username` also matches `actor_username`) are the backend's; the frontend sends the value as typed (trimmed) with `encodeURIComponent` and does no matching of its own.
- S14: implementation of this feature waits until backend feature `filtros_por_usuario_e_ip_en_audit_events` (GET /api/audit-events `username`/`ip` params) is `done`; it is recorded as a cross-project dependency, not built against a mock.

## R1 — Only the superadmin sees and opens the view
The system SHALL show the "Eventos de plataforma" entry and render the view only for a superadmin.

| Case | Situation | Expected |
|---|---|---|
| a | superadmin, sidebar/home "Administración" | entry "Eventos de plataforma" (`/admin`, `tab=platform-events`) is listed with `superAdminOnly: true` |
| b | non-superadmin with module `admin` | the entry is filtered out (existing `superAdminOnly` filter) |
| c | non-superadmin opens `/admin?tab=platform-events` by URL | the platform view is not rendered and no request to `scope=platform` is sent |
| d | grantable modules (`MODULE_TREE`, `MODULE_KEYS`) | contain no `platform-events` key |
| e | admin chapter maps | `platform-events` has numeral `IX`, eyebrow suffix `Eventos de plataforma`, title `Eventos de plataforma` |

## R2 — Platform listing request and cursor pagination
WHEN the view opens, a filter changes, or "Cargar más" is pressed, the system SHALL request
`GET /api/audit-events?scope=platform` with the current filters and SHALL page with the backend cursor.

| Case | Input | Expected URL / behavior |
|---|---|---|
| a | no filters, first page | `/api/audit-events?scope=platform&limit=50`, no `before_id`, no `enrollment_id` |
| b | `nextBeforeId` = 900 | same URL plus `before_id=900` |
| c | event type `LoginFailed` | includes `event_type=LoginFailed` |
| d | "Todos" event type | no `event_type` parameter |
| e | Desde 2026-12-01, Hasta 2026-12-07 | includes `date_from=2026-12-01&date_to=2026-12-07` (local calendar day, `YYYY-MM-DD`) |
| f | any filter changes | the list restarts from the first page (cursor dropped) |
| g | page answered with `nextBeforeId: null` | "Cargar más" is not shown |
| h | next page answered | its items are appended after the current ones |
| i | Usuario `jdoe` | includes `username=jdoe` |
| j | IP `10.0.0.1` | includes `ip=10.0.0.1` |
| k | Usuario `juan pérez%` | includes `username=juan%20p%C3%A9rez%25` (`encodeURIComponent`) |
| l | Usuario `  ` (blank) or IP `` (empty) | no `username` / no `ip` parameter |
| m | Usuario `jdoe`, IP `10.0`, `LoginFailed`, Desde 2026-12-01, Hasta 2026-12-07, `nextBeforeId` = 900 | `scope=platform&limit=50&event_type=LoginFailed&date_from=2026-12-01&date_to=2026-12-07&username=jdoe&ip=10.0&before_id=900` (all present, parameter order as written) |

## R3 — Date range validity
IF "Desde" is later than "Hasta" THEN the system SHALL show the inline message
`La fecha "Desde" no puede ser posterior a "Hasta".` and SHALL NOT send a request.

| Case | Desde | Hasta | Expected |
|---|---|---|---|
| a | 2026-12-08 | 2026-12-01 | invalid, message shown, no request |
| b | 2026-12-01 | 2026-12-01 | valid |
| c | only one of the two set | — | valid |

## R4 — Access details of a login event
WHEN a listed event is `LoginSucceeded`, `LoginFailed` or `LoginRateLimited`, the system SHALL show its
attempted user, reason, IP and user agent.

| Case | Event | Expected rows (label: value) |
|---|---|---|
| a | `LoginFailed`, payload `username: "jdoe", reason: "unknown_user"` | `Usuario: jdoe`, `Motivo: Usuario inexistente` |
| b | reason `inactive_user` | `Motivo: Usuario inactivo` |
| c | reason `wrong_password` | `Motivo: Contraseña incorrecta` |
| d | unknown reason code `foo` | `Motivo: foo` |
| e | `LoginSucceeded` (no payload username), `actorUsername: "root"` | `Usuario: root`, no `Motivo` row |
| f | `LoginRateLimited`, `scope: "ip_username"`, `limit: 5`, `windowSeconds: 300` | `Motivo: Bloqueado: 5 intentos en 5 min (usuario e IP)` |
| g | `LoginRateLimited`, `scope: "ip"`, `limit: 100`, `windowSeconds: 900` | `Motivo: Bloqueado: 100 intentos en 15 min (IP)` |
| h | payload `ip: "10.0.0.1"`, `userAgent: "Mozilla/5.0 …"` | `IP: 10.0.0.1`, `Navegador: Mozilla/5.0 …` |
| i | `ip` or `userAgent` null/missing | the row shows `—` |
| j | a non-login event (e.g. `AbsenceRecorded`) | no access details |
| k | labels | `LoginSucceeded` → `Inicio de sesión exitoso`, `LoginFailed` → `Inicio de sesión fallido`, `LoginRateLimited` → `Inicio de sesión bloqueado` |
| l | login event with `actorUserId: null` | the actor line ("Sistema") is not shown |

## R5 — Clear messages for refused requests
IF the platform request fails THEN the system SHALL replace the list with a message chosen by status.

| Case | Status | Message |
|---|---|---|
| a | 403 | `Solo un superadmin puede ver los eventos de plataforma.` (no "Reintentar") |
| b | 400 | `Los filtros no son válidos. Revisa las fechas y el tipo de evento.` (no "Reintentar") |
| c | any other (0, 500, …) | `No se pudieron cargar los eventos de plataforma.` with "Reintentar" |
| d | failure on "Cargar más" after a list is shown | the loaded events stay; the message appears next to the button (existing component behavior) |

## R6 — Empty result
WHEN the first page returns no events, the system SHALL show `No hay eventos de plataforma para estos filtros.`

| Case | Filters | Expected |
|---|---|---|
| a | none / date or type filters | the empty text above |
| b | Usuario and/or IP set, no match | the same empty text (no separate copy) |

## R7 — User and IP text filters
WHEN the user presses Enter in the "Usuario" or "IP" field, the system SHALL apply the field's trimmed
value as the `username` / `ip` filter and SHALL restart the list from the first page.

| Case | Situation | Expected |
|---|---|---|
| a | filter bar | two text inputs labelled `Usuario` and `IP`, each with `maxlength="255"` |
| b | Enter in either field | the applied value is updated and `load()` runs (cursor dropped, same as R2 f) |
| c | typing without Enter | no request is sent (no `input`/`valueChanges` handler calls `load()`) |
| d | value `"  jdoe  "` | applied value `jdoe` |
| e | value `"   "` or `""` | applied value `null` (parameter omitted, R2 l) |
| f | trimmed value of 300 characters | applied value is its first 255 characters |

## P1 — Student "Auditoría" tab keeps its behavior
The student history audit tab keeps its labels, change summary, actor line, empty text
(`Sin eventos de auditoría para esta matrícula`), URL (`enrollment_id`, no `scope`) and paging
(the existing `tests/student_history_audit_events.test.mjs` stays green unchanged).

## P2 — Institutions tab stays superadmin-only
The "Instituciones" entry stays `superAdminOnly` with numeral `VIII` (test only).
