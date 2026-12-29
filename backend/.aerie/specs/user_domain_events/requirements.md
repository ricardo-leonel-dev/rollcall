# Requirements — user_domain_events

## Request (verbatim)
Crear la tarea 5b ahora como pending (2026-12-04); auditoría de usuarios dentro de domain_events, no tabla aparte

Description recorded with the feature (labelled as such, not the user's own words):
> Registrar en domain_events (entity_type 'user', institution_id del usuario) eventos de negocio: UserCreated,
> UserUpdated (rol, activo/inactivo, datos), UserDeleted, UserCoursesChanged, UserModulesChanged, con
> before/after SIN password_hash, en la misma transacción que el cambio (user.service hoy escribe sin
> transacción). NO trabajar antes de que frontend #57 (student_history_audit_tab) muestre la auditoría.

## Assumptions
- S1 (decided by the user — superadmin accounts; revisit if more superadmin accounts are ever created): a user created with `institution_id NULL` (a new superadmin
  account, the only case `create()` allows) records **no event**. `domain_events.institution_id` is
  `NOT NULL` and the audit trail is per institution, so there is no tenant to file it under. Update,
  delete, courses and modules of such an account are unreachable today (every one of those routes goes
  through `findById(institutionId, ...)`, which never matches a NULL institution), so creation is the only
  path affected. Alternative the user may prefer: file it under the actor's selected institution
  (`X-Institution-Id`) or add a platform-level trail — both are out of this spec. (The description says
  "institution_id del usuario", which a NULL institution cannot satisfy.)
- S2 (decided by the user — password changes: password-only changes DO record the event): an admin password reset through `PUT /api/users/:id` records a
  `UserUpdated` event whose snapshots carry no password data at all, plus a top-level payload flag
  `passwordChanged: true`. A request that changes only the password still records the event (before and
  after snapshots equal, flag true). The hash, the plain password, and any derivative of them never enter
  the payload. Alternative: record nothing for password-only changes. (The description says "con
  before/after SIN password_hash" and lists "datos", silent on the password itself.)
- S3 (decided by the user — read endpoint): `GET /api/audit-events` needs **no code change** to expose user
  events: `entity_type` is already a free-text filter (`entity_type=user&entity_id=<id>` works), the
  listing is already scoped by `institution_id`, and `DomainEventInput.entityType` is a TypeScript-only
  union. The only change is widening that union and `DomainEventType`. Exposing user events in the
  frontend is a separate frontend feature.
- S4 (decided by the user, replaces the earlier "out of scope"): self-service profile writes **are** in
  scope, except the avatar. `PUT /api/auth/me` (`fullName`, `email`, `title`, `signatureLabel`) and
  `PUT /api/auth/me/password` record `UserUpdated` with the same user snapshot (S7) and the same
  `passwordChanged` flag as the admin path (R2; a password-only change records the event, S2), actor = the user themself, in the same transaction as the
  change. A no-op records nothing (S5). The avatar endpoints (`PUT /api/auth/me/avatar`,
  `POST /api/auth/me/avatar/upload`) stay out of scope and record no event; `avatarUrl` stays out of the
  snapshot. A superadmin (`institution_id NULL`) editing their own profile records no event (same reason
  as S1). A self-rename through `/api/auth/me` keeps the old name as actor (S10).
- S5: a `UserUpdated` request that changes nothing in the snapshot (and no password) records no event —
  same rule as `EnrollmentUpdated` ("nothing changed, no event").
- S6: `UserCoursesChanged` / `UserModulesChanged` record an event only when the assigned set actually
  changes (order and duplicates ignored). The payload carries the full sets before and after, sorted
  ascending, not a diff.
- S7: the user snapshot carries the business fields `id, username, fullName, email, roleId, roleName,
  institutionId, isActive, title, signatureLabel`. `roleName` is read in the same transaction so the trail
  keeps the role's name at the moment of the change (same reasoning as the actor snapshot of migration
  38). `avatarUrl` is left out: it only changes through the avatar endpoints, which stay out of scope (S4). Technical fields
  (`createdAt`, `updatedAt`, `deletedAt`) are left out, as in `enrollmentSnapshot`.
- S8: the actor is the authenticated caller (`req.user.id`); `actor_username`/`actor_name` are filled by
  the existing `recordEvents` snapshot, no new code.
- S9: no migration is needed: `entity_type`/`event_type` are `VARCHAR(64)` without a CHECK constraint, and
  the existing `(entity_type, entity_id, occurred_at)` index serves a per-user filter.
- S10: when the caller edits their own account (through `PUT /api/users/:id` or `PUT /api/auth/me`), the
  actor snapshot keeps the caller's name as it was when they made the request (the old name), not the new
  one. Since `recordEvents` reads the actor from `users` inside the transaction, `update()` and
  `updateMe()` write the event before saving the row (same transaction, so atomicity is unchanged).
- S11: the "do not start before frontend #57 shows the audit" gate in the description is a sequencing note
  for the leader, not a requirement of this spec.
- S12 (decided by the user): per-user WhatsApp message templates (`user_message_templates`, routes
  `PUT /api/notification-templates` and `DELETE /api/notification-templates/:actionKey`) record
  `UserMessageTemplateChanged`, `entity_type 'user'`, `entity_id` = the template's owner, actor = the
  owner, `institution_id` = the owner's institution. Superadmin owners (`institution_id NULL`) record no
  event (S1).
- S13: the template payload shape is always an object on both sides, never `null`:
  `before = { actionKey, template }` and `after = { actionKey, template }`, where `template: null` means
  "on the default" (no custom row). Customizing from the default reads `before.template = null`;
  restoring the default reads `after.template = null`. This keeps one shape for every event of this type
  and the `actionKey` visible on both sides; `null` at the top level is reserved for create/delete of the
  audited entity (the user), which this is not. The default text itself is not copied into the payload:
  it lives in `message_template_actions` and can change later.
- S14: a template upsert whose text equals the stored custom text byte for byte (no trimming) records no
  event; an upsert whose text equals the action's default while the user is on the default still creates
  a custom row today, so it records an event (`before.template = null`, `after.template = <text>`).
  Restore when no custom row exists records no event.

## R1 — UserCreated
WHEN a user is created through `POST /api/users` with a non-NULL institution, the system SHALL record
one `UserCreated` event with `entity_type 'user'`, `entity_id` = the new user's id,
`payload.before = null` and `payload.after` = the user snapshot (S7).

| Case | Input | Expected |
|---|---|---|
| a | admin creates a user in its own institution | one `UserCreated`, `after` equals the created user's snapshot, `before` null |
| b | superadmin creates a user with body `institutionId = X` | one `UserCreated` with `institution_id = X` |
| c | superadmin creates a superadmin account (`institutionId` null) | 201, no event recorded (S1) |
| d | creation rejected (403 superadmin role by non-superadmin, 400, 404 institution, 409 duplicate username) | no user row, no event |

## R2 — UserUpdated
WHEN a user is updated through `PUT /api/users/:id`, the system SHALL record one `UserUpdated` event
with `payload.before` / `payload.after` = the user snapshot read under the row lock before and after the
change, and `payload.passwordChanged` = whether the request set a new password.

| Case | Input | Expected |
|---|---|---|
| a | role change (`roleId`) | event; `before.roleId/roleName` old, `after.roleId/roleName` new |
| b | deactivate (`isActive: false`) and reactivate (`isActive: true`) | one event each; `isActive` flips between before and after |
| c | data change (`fullName`, `email`, `title`, `signatureLabel`) | event; only the changed fields differ between before and after |
| d | password only | event; `before` deep-equals `after`; `passwordChanged: true` (S2) |
| e | data + password | event; changed fields differ; `passwordChanged: true` |
| f | data change without password | `passwordChanged: false` |
| g | same values as stored, no password | 200, no event (S5) |
| h | user of another institution / deleted user | 404, no event |

## R3 — UserDeleted
WHEN a user is deleted through `DELETE /api/users/:id`, the system SHALL record one `UserDeleted`
event with `payload.before` = the snapshot of the user as it was before the delete and
`payload.after = null`.

| Case | Input | Expected |
|---|---|---|
| a | delete a live user | 204; one `UserDeleted`; `before.isActive` is the pre-delete value |
| b | delete an already-deleted or other-institution user | 404, no event |

## R4 — UserCoursesChanged
WHEN a user's course assignments for an academic year are replaced through `PUT /api/users/:id/courses`
and the assigned set changes, the system SHALL record one `UserCoursesChanged` event with
`payload.before = { academicYearId, courseIds }` and `payload.after = { academicYearId, courseIds }`,
`courseIds` sorted ascending without duplicates.

| Case | Input | Expected |
|---|---|---|
| a | `[]` → `[c2, c1]` | event; before `courseIds: []`, after `[c1, c2]` |
| b | `[c1, c2]` → `[c2]` | event; before `[c1, c2]`, after `[c2]` |
| c | `[c1]` → `[c1]` (same set, any order or duplicates) | 200, no event (S6) |
| d | assignments of another academic year exist | they are not in the payload of this year's event |
| e | rejected (404 year, 404 course, 404 user) | no change, no event |

## R5 — UserModulesChanged
WHEN a user's module assignments are replaced through `PUT /api/users/:id/modules` and the assigned set
changes, the system SHALL record one `UserModulesChanged` event with
`payload.before = { moduleKeys }` and `payload.after = { moduleKeys }`, sorted ascending.

| Case | Input | Expected |
|---|---|---|
| a | `[]` → `['students', 'absences']` | event; before `[]`, after `['absences', 'students']` |
| b | `['absences']` → `[]` | event; after `[]` |
| c | same set | 200, no event (S6) |
| d | invalid key (400) or unknown user (404) | no change, no event |

## R6 — No password data in user events
The system SHALL never include `passwordHash`, `password_hash`, `password`, or the bcrypt hash value in
the payload of any user event.

| Case | Input | Expected |
|---|---|---|
| a | every event produced by R1–R5, R10, R11 | serialized payload contains none of the keys `passwordHash`, `password_hash`, `password` (at any depth) |
| b | R1, R2 (d, e) and R10 (b) | serialized payload does not contain the user's stored hash (old or new), the plain password sent, nor the `currentPassword` sent |

## R7 — Event and change share one transaction
The system SHALL write each user event (R1–R5, R10, R11) on the same transaction as the change it describes, so the
event exists if and only if the change committed.

| Case | Input | Expected |
|---|---|---|
| a | event insert rejected (test trigger) on create | 5xx; no user row with that username |
| b | event insert rejected on update | 5xx; user row unchanged (including `password_hash`) |
| c | event insert rejected on delete | 5xx; user still live (`deleted_at IS NULL`, `is_active` unchanged) |
| d | event insert rejected on courses replace | 5xx; previous `user_courses` rows intact |
| e | event insert rejected on modules replace | 5xx; previous `user_modules` rows intact |
| f | event insert rejected on `PUT /api/auth/me` | 5xx; profile fields unchanged |
| g | event insert rejected on `PUT /api/auth/me/password` | 5xx; `password_hash` unchanged (old password still logs in) |
| h | event insert rejected on template upsert (new row and edit of an existing row) | 5xx; `user_message_templates` row absent / text unchanged |
| i | event insert rejected on template restore | 5xx; custom row still present |

## R8 — Events filed under the user's institution
The system SHALL set `institution_id` of every user event to the target user's `institution_id`, so the
events are listed only by `GET /api/audit-events` of that institution.

| Case | Input | Expected |
|---|---|---|
| a | `GET /api/audit-events?entity_type=user&entity_id=<id>` in the user's institution | returns that user's events, newest first |
| b | same query from another institution (superadmin with `X-Institution-Id` of another one) | empty list |
| c | superadmin acting with `X-Institution-Id = A` updates a user of A | event `institution_id = A` |
| d | user of A edits their profile (R10) and a template (R11) | both events have `institution_id = A` and are listed by case a's query |
| e | superadmin (`institution_id NULL`) edits their own profile, password, or a template (upsert and restore) | change applied, no event (S4, S12) |

## R9 — Actor recorded
The system SHALL record the authenticated caller as the event's actor: `actor_user_id = req.user.id`,
with `actor_username`/`actor_name` as they are at the moment of the change.

| Case | Input | Expected |
|---|---|---|
| a | any R1–R5 event | `actor_user_id`, `actor_username`, `actor_name` equal the caller's values |
| b | an admin renames their own account via `PUT /api/users/:id` | `actor_user_id` = `entity_id`; `actor_name` = the name before the change (S10) |
| c | any R10 or R11 event | `actor_user_id` = `entity_id` = the authenticated user |
| d | a user renames themself via `PUT /api/auth/me` | `actor_name` = the name before the change (S10) |

## R10 — Self-service profile changes recorded as UserUpdated
WHEN a user with a non-NULL institution changes their own profile through `PUT /api/auth/me` or their
password through `PUT /api/auth/me/password`, the system SHALL record one `UserUpdated` event with
`entity_id` = the user, `payload.before` / `payload.after` = the user snapshot (S7) read under the row
lock before and after the change, and `payload.passwordChanged` (`false` for `/me`, `true` for
`/me/password`).

| Case | Input | Expected |
|---|---|---|
| a | `PUT /api/auth/me` changes `fullName`, `email`, `title` or `signatureLabel` | 200; one event; only the changed fields differ; `passwordChanged: false` |
| b | `PUT /api/auth/me/password` with the right current password | 200; one event; `before` deep-equals `after`; `passwordChanged: true` (S2) |
| c | `PUT /api/auth/me` with the stored values (or an empty body) | 200, no event (S5) |
| d | wrong current password (400) or missing fields (400) | password unchanged, no event |

## R11 — UserMessageTemplateChanged
WHEN a user with a non-NULL institution customizes a message template through
`PUT /api/notification-templates` or restores the default through
`DELETE /api/notification-templates/:actionKey`, and the stored custom text changes, the system SHALL
record one `UserMessageTemplateChanged` event with `entity_type 'user'`, `entity_id` = the user,
`payload.before = { actionKey, template }` and `payload.after = { actionKey, template }`, where
`template` is the custom text or `null` when the user is on the default (S13).

| Case | Input | Expected |
|---|---|---|
| a | upsert while on the default | one event; `before.template = null`, `after.template` = the new text |
| b | upsert over an existing custom text with a different text | one event; `before.template` old text, `after.template` new text |
| c | upsert with the text identical to the stored custom text | 200, no event (S14) |
| d | restore while a custom text exists | one event; `before.template` = old text, `after.template = null` |
| e | restore while already on the default | 200, no event (S14) |
| f | rejected: 400 invalid/inactive `actionKey` or blank `template` on upsert, 404 unknown `actionKey` on restore | no row change, no event |
| g | user A's event | `actionKey` equals the action of the request; no other user's templates appear |

## P1 — User API responses unchanged
`POST /api/users`, `PUT /api/users/:id`, `DELETE /api/users/:id`, `PUT /api/users/:id/courses`,
`PUT /api/users/:id/modules`, `PUT /api/auth/me`, `PUT /api/auth/me/password`,
`PUT /api/notification-templates` and `DELETE /api/notification-templates/:actionKey` keep their status
codes and response bodies (no `passwordHash` in the user bodies, same messages). Test only.

## P2 — Avatar writes record no events
`PUT /api/auth/me/avatar` and `POST /api/auth/me/avatar/upload` keep working (same status and body) and
record no `domain_events` row; `avatarUrl` never appears in a user snapshot (S4). Test only.

## P3 — Enrollment audit filter ignores user events
`GET /api/audit-events?enrollment_id=<id>` never returns a user event, even when the user's id equals the
enrollment id. Test only.
