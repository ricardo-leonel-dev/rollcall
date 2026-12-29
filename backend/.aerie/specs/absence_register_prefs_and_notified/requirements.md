# Requirements — Register mode preference and "Avisado" state

Backend part of the redesigned "Registrar faltas" screen (frontend `redesign_absences_register`). It
stores, per user, which register mode the screen opens in (Buscar / Lista del curso) and the last course
chosen in "Lista del curso", lets a user mark an absence as "Avisado" (the guardian was notified) and
unmark it, shows who notified it, and adds the `{{motivo}}` placeholder to the absences WhatsApp catalog.

## Request (verbatim)
Rediseño pantalla por pantalla aprobado en el canvas; "Sí, arma la lista de features" / "Si y con su card en Notion por favor"

Recorded description (the request above does not describe this feature by itself): "Para el rediseño de Registrar faltas (frontend redesign_absences_register): guardar por usuario el modo de registro (Buscar / Lista del curso) y marcar 'Avisado' por inasistencia. Valida con zod. Decidir si la plantilla WhatsApp suma {{motivo}}."

Recorded acceptance:
- El modo de registro se lee y guarda por usuario
- Una inasistencia puede marcarse y desmarcarse como avisada
- Migración SQL numerada en postgres/

## Assumptions
- S1: **Confirmed by Ricardo (2026-12-21), replaces the earlier "out of scope".** Migration 42 adds the placeholder `{"key":"motivo","label":"Motivo"}` to the `absences` action of `message_template_actions` (seeded in `../postgres/24_message_template_actions.sql`), appended after the existing four. The `default_template` is not changed and users' saved templates (`user_message_templates`) are not changed. The frontend fills the value from the absence's `notes` (empty -> "sin motivo indicado"). The backend does not validate placeholders inside templates; that stays out of scope (the description says "Decidir si la plantilla WhatsApp suma {{motivo}}").
- S2: The register mode has two values in the API, `search` (Buscar) and `roster` (Lista del curso). A user who never saved one reads `search` (the description says "Buscar / Lista del curso"; the default is not stated).
- S3: Preferences live in a new table `user_preferences`, one row per user with one typed column per preference (`absence_register_mode`, `absence_register_course_id`). It is the user's own setting: read and written through `GET`/`PUT /api/auth/me/preferences` by the logged-in user only, no `role_permissions` check. It is not added to the `GET /api/auth/me` payload. It writes no audit event (a UI preference, not school data).
- S4: "Avisado" is stored on the absence itself as `notified_at` (when) and `notified_by_user_id` (who); "notified" means `notified_at IS NOT NULL`. Unmarking clears both. Only the latest state is kept on the row; the history of marks and unmarks is in the audit trail (S6).
- S5: Marking/unmarking is `PUT /api/absences/:id/notified` with body `{ "notified": true | false }`, guarded by `absences:update` and the caller's course scope, exactly like editing an absence. An absence of a withdrawn enrollment is refused (409) like any other edit of it. It works for both types, falta (`F`) and atraso (`AT`) (the description says "por inasistencia"; nothing excludes atrasos). **Confirmed by Ricardo (frontend decision):** sending the WhatsApp message marks "Avisado" through this same endpoint; no extra backend change.
- S6: Each real change of the state writes one domain event of a new type `AbsenceNotifiedChanged` (entity `absence`), whose `before`/`after` carry `enrollmentId` so it shows in the student's audit tab. The existing `AbsenceUpdated` event and its snapshot do not change. **Confirmed:** the audit label for `AbsenceNotifiedChanged` is a frontend follow-up, not part of this feature.
- S7: Marking an absence that is already marked (or unmarking one that is not) changes nothing: it answers 200 with the current state, keeps the original who/when, and writes no event.
- S8: `GET /api/absences` returns, for each row, `notifiedAt` (ISO timestamp or `null`), `notifiedByUserId` (or `null`) and `notifiedByName` (or `null`). It gains no filter by notified state.
- S9: An absence that is deleted and later recorded again for the same date (the restore path of `POST /api/absences`) comes back **not** notified: the notice belonged to the deleted record.
- S10: The migration is `../postgres/42_absence_register_prefs_and_notified.sql` (the last one is `41_non_school_days.sql`). It adds columns and a table and updates one catalog row; it does not alter a column the views `v_absences_detail`/`v_enrollments_detail` use, so the views are not dropped or recreated.
- S11: Error messages are in Spanish, like the rest of the API.
- S12: **Confirmed by Ricardo (2026-12-21):** a course-scoped caller marking an absence of a course outside its scope gets 404 `Matrícula no encontrada`, the same 404 `PUT /api/absences/:id` gives (R6 b).
- S13: `notifiedByName` is the display name the codebase already uses for a user: `users.full_name`, falling back to `users.username` when `full_name` is empty (as `getSigners` does), so "Avisado por" always has text. It is `null` when not notified, when the user row was hard-deleted (`ON DELETE SET NULL` leaves `notifiedByUserId` null), and when the user is soft-deleted (`deleted_at` set) — Ricardo asked for null "when the user was deleted", and users are soft-deleted in the app; in that last case `notifiedByUserId` keeps the id. The audit payload (R7) does not gain the name: `domain_events` already snapshots the actor's name.
- S14: The remembered course is `user_preferences.absence_register_course_id` (nullable, FK to `courses`, `ON DELETE SET NULL`). The PUT is partial: either `absenceRegisterMode` or `absenceRegisterCourseId` may be sent alone; a key not sent keeps its stored value; `absenceRegisterCourseId: null` clears the course; a body with neither key is 400.
- S15: A course the caller may not use is refused with **404 `Curso no encontrado`**, not 400: it is the answer `GET /api/courses/:id` already gives for a missing, other-institution, soft-deleted or out-of-scope course, and `POST /api/absences` likewise answers 404 for an out-of-scope id in its body. One message for all four cases reveals nothing about other institutions' courses. A malformed id (`"abc"`, `0`, `1.5`) is a 400 validation error.
- S16: "Valid course" = exists, not soft-deleted, belongs to the request's institution and, for a course-scoped caller, is in `req.courseIds` (resolved for the institution's active academic year, the same scope every list uses). The preference routes run `institutionMiddleware` themselves, because `/api/auth` is mounted before it.
- S17: Superadmin (no institution in the JWT): the institution is the one in `X-Institution-Id`, and a superadmin is never course-scoped. Without that header, saving a non-null course is 400 `Selecciona una institución` (the existing message of `requireInstitution`); saving only the mode, or `null` as course, works without the header. On GET without the header the course reads `null`.
- S18: On GET, the backend checks the stored course against S16 (one indexed query) and returns `null` when it is no longer valid (deleted course, scope changed, superadmin on another institution); it does not rewrite the stored row. The frontend therefore never receives a course it may not preselect.

## R1 — Migration 42
The system SHALL ship `../postgres/42_absence_register_prefs_and_notified.sql`, which, applied on the
current schema, adds the "Avisado" columns to `absences`, creates `user_preferences` and adds the
`motivo` placeholder to the `absences` catalog action.

| Case | Check | Expected |
|---|---|---|
| a | `absences` columns after applying | `notified_at` (timestamptz, nullable) and `notified_by_user_id` (integer, nullable, FK to `users`, `ON DELETE SET NULL`) exist |
| b | absence inserted without the new columns; marked absence when the file is applied again | the first reads both columns NULL; the marked one keeps its values (the file never rewrites existing rows) |
| c | `user_preferences` after applying | table with `user_id` (PK, FK to `users`, `ON DELETE CASCADE`), `absence_register_mode` (NOT NULL, default `'search'`), `absence_register_course_id` (integer, nullable, FK to `courses`, `ON DELETE SET NULL`), `updated_at` |
| d | insert `absence_register_mode = 'grid'` directly | rejected by a CHECK constraint (only `search`, `roster`) |
| e | apply the file a second time | succeeds, schema and data unchanged (including the catalog row of R11) |
| f | `v_absences_detail` after applying | still selectable, same columns as before |
| g | a stored course is hard-deleted | the preference row stays, `absence_register_course_id` becomes NULL |

## R2 — Read the preferences
WHEN the logged-in user calls `GET /api/auth/me/preferences`, the system SHALL answer 200 with
`{ "absenceRegisterMode": <mode>, "absenceRegisterCourseId": <id or null> }` for that user.

| Case | Situation | Expected |
|---|---|---|
| a | user never saved a preference | `{ absenceRegisterMode: "search", absenceRegisterCourseId: null }`, no row is created by the read |
| b | user saved `roster` | `absenceRegisterMode: "roster"` |
| c | user A saved `roster`, user B never saved | B reads `search` |
| d | no token | 401 |

## R3 — Save the register mode
WHEN the logged-in user calls `PUT /api/auth/me/preferences` with a valid body, the system SHALL store
the keys sent for that user only, keep the keys not sent, and answer 200 with the stored preferences
(same shape as R2); IF the body is invalid THEN the system SHALL answer 400 (zod `validate`,
`{ error, issues }`) and store nothing.

| Case | Body | Expected |
|---|---|---|
| a | `{ "absenceRegisterMode": "roster" }` (first save) | 200 `absenceRegisterMode: "roster"`, `absenceRegisterCourseId: null`; a following GET reads the same |
| b | `{ "absenceRegisterMode": "search" }` after `roster` | 200 `search`; still one row for the user |
| c | user A saves `roster` | user B's stored preferences are unchanged |
| d | `{ "absenceRegisterMode": "grid" }` | 400 `El modo de registro debe ser 'search' o 'roster'` |
| e | `{}` | 400 `Indica absenceRegisterMode o absenceRegisterCourseId` |
| f | not a JSON object (e.g. `[]`) | 400 `El cuerpo de la solicitud debe ser un objeto JSON` |
| g | superadmin without `X-Institution-Id` saves `{ "absenceRegisterMode": "roster" }` | 200, a following GET reads `roster` |
| h | course C stored, then `{ "absenceRegisterMode": "search" }` | 200, `absenceRegisterCourseId` still C |
| i | `{ "absenceRegisterMode": "grid", "absenceRegisterCourseId": <valid C> }` | 400 (mode message), nothing stored |

## R4 — Mark and unmark an absence as notified
WHEN a user with `absences:update` calls `PUT /api/absences/:id/notified` on an absence in scope, the
system SHALL set or clear its notified state and answer 200 with
`{ id, notified, notifiedAt, notifiedByUserId, notifiedByName }`.

| Case | Before | Body | Expected |
|---|---|---|---|
| a | not notified | `{ "notified": true }` | `notified: true`, `notifiedAt` = now (within the request), `notifiedByUserId` = caller, `notifiedByName` = caller's `full_name`; row stores the same |
| b | notified | `{ "notified": false }` | `notified: false`, `notifiedAt: null`, `notifiedByUserId: null`, `notifiedByName: null`; row cleared |
| c | notified by user X | `{ "notified": true }` by user Y | 200, `notifiedAt`, `notifiedByUserId` and `notifiedByName` stay X's |
| d | not notified | `{ "notified": false }` | 200 `notified: false`, row unchanged |
| e | type `AT` absence, not notified | `{ "notified": true }` | same as a |
| f | caller with `full_name` NULL marks | `{ "notified": true }` | `notifiedByName` = caller's `username` |

## R5 — Notified request validation
IF `PUT /api/absences/:id/notified` has an invalid id or body THEN the system SHALL answer 400 and
change nothing.

| Case | Input | Expected |
|---|---|---|
| a | body `{}` | 400 `notified debe ser true o false` |
| b | body `{ "notified": "true" }` (string) | 400, same message |
| c | body not a JSON object | 400 `El cuerpo de la solicitud debe ser un objeto JSON` |
| d | id `abc` | 400 `El id debe ser un entero positivo` |

## R6 — Notified access rules
IF the caller may not change the absence THEN the system SHALL refuse the request and change nothing.

| Case | Situation | Expected |
|---|---|---|
| a | role without `absences:update` | 403 |
| b | course-scoped caller, absence of a course outside its scope | 404 `Matrícula no encontrada` (the same 404 `PUT /api/absences/:id` gives; confirmed, S12) |
| c | absence of another institution | 404 `Ausencia no encontrada` |
| d | soft-deleted absence | 404 `Ausencia no encontrada` |
| e | absence whose enrollment is withdrawn (live withdrawal) | 409 `La matrícula está retirada` |
| f | course-scoped caller, absence inside its scope | 200 (as R4 a) |

## R7 — Notified audit event
WHEN the notified state of an absence actually changes, the system SHALL write, in the same
transaction, one `domain_events` row `event_type = 'AbsenceNotifiedChanged'`,
`entity_type = 'absence'`, `entity_id` = the absence id, `actor_user_id` = the caller, whose payload
`before`/`after` are `{ id, enrollmentId, date, notified, notifiedAt, notifiedByUserId }`.

| Case | Action | Expected |
|---|---|---|
| a | mark (R4 a) | one event, `before.notified = false`, `after.notified = true`, `after.notifiedByUserId` = caller |
| b | unmark (R4 b) | one event, `before.notified = true`, `after.notified = false`, `after.notifiedAt = null` |
| c | no-op (R4 c, d) | no event |
| d | `GET /api/audit-events?enrollment_id=<the absence's enrollment>` | includes the event of case a |
| e | the event insert fails (forced) | the notified change is rolled back |

## R8 — Listing shows the notified state and who notified
WHEN `GET /api/absences` returns an absence, the system SHALL include `notifiedAt` (ISO string or
`null`), `notifiedByUserId` (number or `null`) and `notifiedByName` (string or `null`, S13) matching
the row.

| Case | Row | Expected |
|---|---|---|
| a | marked by user X (`full_name` "Ana Pérez") | `notifiedAt` not null, `notifiedByUserId` = X, `notifiedByName` = `"Ana Pérez"` |
| b | never marked | all three `null` |
| c | marked by user X, X soft-deleted afterwards | `notifiedByUserId` = X, `notifiedByName: null` |
| d | marked by user X, X hard-deleted afterwards | `notifiedAt` not null, `notifiedByUserId: null`, `notifiedByName: null` |

## R9 — A restored absence comes back not notified
WHEN `POST /api/absences` restores a soft-deleted absence (same enrollment and date), the system SHALL
store it with `notified_at` and `notified_by_user_id` NULL.

| Case | Situation | Expected |
|---|---|---|
| a | absence marked, then deleted, then recorded again for the same date | restored row has both columns NULL; listing shows `notifiedAt: null`, `notifiedByName: null` |

## R10 — Remember the register course
WHEN the logged-in user sends `absenceRegisterCourseId` in `PUT /api/auth/me/preferences`, the system
SHALL store it only IF the course is valid for the caller (S16, S17), store NULL when it is `null`, and
otherwise answer the error below and store nothing; WHEN the user reads the preferences, the system
SHALL return the stored course only while it is still valid for the caller, else `null` (S18).

| Case | Situation | Expected |
|---|---|---|
| a | `{ "absenceRegisterCourseId": C }`, C in the caller's institution, caller not course-scoped | 200 `absenceRegisterCourseId: C`, mode unchanged; a following GET reads C |
| b | `{ "absenceRegisterCourseId": null }` after C | 200 `null`; row column NULL, mode unchanged |
| c | course of another institution | 404 `Curso no encontrado`, stored value unchanged |
| d | course-scoped caller, course outside its scope | 404 `Curso no encontrado` |
| e | course-scoped caller, course inside its scope | 200, stored |
| f | course id that does not exist / soft-deleted course | 404 `Curso no encontrado` |
| g | `{ "absenceRegisterCourseId": "abc" }` / `0` / `1.5` | 400 `absenceRegisterCourseId debe ser un entero positivo o null` |
| h | superadmin with `X-Institution-Id: I`, course of I | 200, stored |
| i | superadmin without `X-Institution-Id`, `{ "absenceRegisterCourseId": C }` | 400 `Selecciona una institución` |
| j | C stored, then C soft-deleted | GET reads `absenceRegisterCourseId: null`; row still holds C |
| k | C stored, then the caller's `user_courses` no longer include C | GET reads `null` |
| l | superadmin stored a course of I, reads with `X-Institution-Id` of another institution / without the header | GET reads `null` both times |

## R11 — `motivo` placeholder in the absences template catalog
WHEN migration 42 is applied, the system SHALL list `{ "key": "motivo", "label": "Motivo" }` among the
placeholders of the `absences` action, exactly once, without changing that action's default template,
the other actions, or any user's saved template.

| Case | Check | Expected |
|---|---|---|
| a | `GET /api/notification-templates`, item `absences` | `placeholders` = the four previous ones (`nombre`, `fecha`, `tipo`, `curso`, same order) followed by `{ key: "motivo", label: "Motivo" }` |
| b | same item | `defaultTemplate` equals its value before applying the migration |
| c | a user with a saved `absences` template before applying | `template` and `isCustom: true` unchanged; the `user_message_templates` row text is byte-identical |
| d | apply the file a second time | `placeholders` contains `motivo` once |
| e | `citations` item | `placeholders` and `defaultTemplate` unchanged |

## P1 — Editing an absence keeps its notified state and its audit event
`PUT /api/absences/:id` (notes/type/date) still behaves as before: it leaves `notified_at`/
`notified_by_user_id` untouched, and its `AbsenceUpdated` payload keeps exactly the keys
`id, enrollmentId, date, type, notes` (existing behavior, test only).
