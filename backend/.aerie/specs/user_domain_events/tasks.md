# Tasks — user_domain_events

Test file for every task unless stated: `tests/user-domain-events.test.ts`. Run the suite with
`timeout 580 bash tests/run.sh` from `backend/`.

- [x] T1 (R1–R11, P1–P3) Create `tests/user-domain-events.test.ts` with fixtures (test institutions A and B,
      admin of A, a plain user of A, superadmin, helpers `userEvents(entityId)` and `purge()`), and add it to both lists in
      `tests/run.sh`.
- [x] T2 (R1–R5, R10, R11) Widen `DomainEventType` and `DomainEventInput.entityType` in
      `src/services/domain-event.service.ts`.
- [x] T3 (R1, R6, R9) Add the `UserCreated` test (cases a–d) and the payload checks of R6 for it; then
      `userSnapshot`, `roleNameOf`, transaction + event in `user.service` `create()`, and pass
      `req.user!.id` from `user.controller.ts`.
- [x] T4 (R2, R6, R9) Add the `UserUpdated` test (cases a–h) including R6 b (no hash, no plain password)
      and R9 b (self-rename keeps the old actor name); then the locked transactional `update()` with
      `passwordChanged`, no-op detection, and event-before-save.
- [x] T5 (R3) Add the `UserDeleted` test (cases a–b); then the locked transactional `remove()`.
- [x] T6 (R4) Add the `UserCoursesChanged` test (cases a–e); then the user row lock, before-set read and
      conditional event in `setCourses()`.
- [x] T7 (R5) Add the `UserModulesChanged` test (cases a–d); then the user row lock, input
      de-duplication, before-set read and conditional event in `setModules()`.
- [x] T8 (R10, R6, R9) Add the self-service test (cases a–d) mounting `auth.controller`, including R6 b
      for `/me/password` (no old/new hash, no plain or current password) and R9 c–d (actor = self, old
      name kept on self-rename); then export `roleNameOf`/`snapshotsDiffer`/`lockLiveUser` from
      `user.service` and make `updateMe`/`changePassword` in `src/services/auth.service.ts` transactional
      with the locked row, no-op detection, event-before-save, and no event for a NULL institution.
- [x] T9 (R11, R9) Add the `UserMessageTemplateChanged` test (cases a–g) mounting
      `notification-template.controller`; then make `upsert`/`restoreDefault` in
      `src/services/notification-template.service.ts` transactional with the owner row lock, identical-text
      and already-default no-op checks, the `{ actionKey, template }` payload, and no event for a NULL
      institution.
- [x] T10 (R7) Add the atomicity test (cases a–i) with a failing trigger on `domain_events` for one test
      institution (pattern from `tests/citation-domain-events.test.ts`); fix any operation that leaves a
      partial write.
- [x] T11 (R8) Add the institution-scoping test (cases a–e, d–e mount `auth.controller` and
      `notification-template.controller`) through `GET /api/audit-events` (mount
      `audit-event.controller`).
- [x] T12 (R6) Add one sweep test that runs every R1–R5, R10 and R11 operation and asserts no `passwordHash`,
      `password_hash` or `password` key at any depth in each payload.
- [x] T13 (P1) Add a test asserting status codes and response bodies of the five user endpoints, the two
      self-service endpoints and the two template endpoints are unchanged (no `passwordHash` in user
      bodies, same messages).
- [x] T14 (P2) Add a test that `PUT /api/auth/me/avatar` and `POST /api/auth/me/avatar/upload` succeed
      with the same bodies and record no `domain_events` row, and that no user snapshot carries
      `avatarUrl` (mount `auth.controller`).
- [x] T15 (P3) Add a test that `GET /api/audit-events?enrollment_id=<id>` returns no user event when a
      user's id equals the enrollment id.
- [x] T16 (P1) Update the cleanup of `tests/user-modules.test.ts`,
      `tests/roles-write-superadmin-only.test.ts`, `tests/domain-events-actor-snapshot.test.ts` and
      `tests/academic-year-course-delete.test.ts`, `tests/notification-templates.test.ts`,
      `tests/message-template-catalog.test.ts` and `tests/jwt-secret-required.test.ts` only where they now leave user events in a non-test
      institution (purge by `entity_type = 'user'` and their test user ids). No assertion changes; run the
      full suite green.
