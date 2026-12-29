# Tasks — Request validation with zod (users and access)

Test file: `tests/users-access-request-validation.test.ts` (**new**, R1–R15 and P3 rows; real routers + DB,
recording login store as design.md "Testing"). Register it in **both** lists of `tests/run.sh`. Existing
tests may be edited **only** as requirements.md S18 lists for the required email (T13), plus lengthening a
test password to 12+ code points if a suite cannot pass otherwise; each edit is reported with file, line,
before and after in `impl.md`. Run one file by
compiling it with the same `tsc` flags `tests/run.sh` uses (plus `src/app.ts` and its helpers) and running
the compiled `.js` with `node --test`; full suite `timeout 580 bash tests/run.sh`, institutions suite
`timeout 580 bash tests/run-institutions.sh`; build `pnpm build`. Write each task's failing cases before its
code. No test may read the text of `package.json`, the lockfile or `src/` files: assert HTTP status, body,
database rows, events, login-store calls and files on disk only. Do not use `git stash`, `git restore` or
`git checkout`.

- [x] T1 (R1–R15) Create `tests/users-access-request-validation.test.ts` with the fixture, migrations,
      cleanup and the recording `LoginAttemptStore` from design.md "Testing", and an empty `test()` per rule;
      add it to `tests/run.sh`.
- [x] T2 (R15) Write the R15 cases (a–e) with raw-string requests; add the `entity.parse.failed` branch and
      `MALFORMED_JSON` to `src/middleware/error.middleware.ts`. R15, `tests/request-validation.test.ts` and
      `tests/upload-limit-errors.test.ts` pass.
- [x] T3 (R2, R6, R7, R13) Add `nullableText`, `EMAIL_REQUIRED`, `EMAIL_INVALID` and `requiredEmail` to
      `src/schemas/common.schema.ts`.
      `pnpm build`, `tests/attendance-request-validation.test.ts` and
      `tests/academic-catalog-request-validation.test.ts` pass.
- [x] T4 (R14) Add `src/schemas/common-passwords.ts` (required entries present, forbidden entries absent,
      design.md) and `src/schemas/password-policy.ts` (`passwordPolicyProblem`, `passwordStrength`,
      `passwordContainsUsername`). `pnpm build` passes.
- [x] T5 (R1, P1) Write the R1 cases (a–g) and R14f against the recording store and `domain_events`; add
      `loginBody` in `src/schemas/auth.schema.ts`, wire it on `POST /login`, remove the inline check. R1,
      R14f, `tests/login-rate-limit.test.ts`, `tests/access-events.test.ts` and
      `tests/jwt-secret-required.test.ts` pass unedited.
- [x] T6 (R2, R3, R4, R13, R14) Write the R2 (a–g), R3 (a–d), R4 (a–f), the `PUT /api/auth/me` rows of R13
      and the own-change rows of R14 (a–e, g–i); add `src/schemas/user.schema.ts` with `userTextFields` and
      `MODULE_KEYS` (moved), then `profileUpdateBody` (`email: requiredEmail.optional()`, R13 f), `passwordChangeBody`, `avatarPresetBody`; wire them on
      `/me`, `/me/password`, `/me/avatar`; add `requireFile('photo', 'Foto requerida')` after
      `uploadAvatar.single('photo')` and give the avatar `fileFilter` error `status: 400`; add the username
      check to `changePassword` in `src/services/auth.service.ts`; remove the inline checks. R2–R4, those
      R13/R14 rows, `tests/user-domain-events.test.ts` profile rows and `tests/upload-limit-errors.test.ts`
      pass unedited (no `PUT /api/auth/me` call needs an edit, S18).
- [x] T7 (R5) Write the R5 user rows (a, d, e–g); add `userListQuery`, wire `GET /` and
      `validate({ params: idParams })` on every `/:id` user route. Those rows pass.
- [x] T8 (R6, R7, R13, R14, P3) Write the R6 (a–i), R7 (a–h) cases, the user-route rows of R13 (a–e) and
      R14 (a–e, i), and the user P3 rows (superadmin-role 403, `'institutionId es requerido para este rol'`,
      `'Institution not found'`, duplicate username 409, `'Usuario no encontrado'`); add `userCreateBody`,
      `userUpdateBody` (both with `email: requiredEmail`), wire `POST /` and `PUT /:id`, type the service parameters, add the username check to
      `create`/`update` in `src/services/user.service.ts`. Those rows pass; then T13.
- [x] T9 (R8, R9, P3) Write the R8 (a–e), R9 (a–d) cases and the course-assignment P3 rows
      (`'Academic year not found'`, `'One or more courses not found'`); add `userCoursesBody`,
      `userModulesBody`, wire `/:id/courses` and `/:id/modules`, drop `+req.body.academicYearId` and both
      `?? []`, move the invalid-key check out of `setModules` and re-export `MODULE_KEYS` from
      `src/services/user.service.ts`. R8, R9, `tests/user-modules.test.ts`,
      `tests/user-domain-events.test.ts` and `tests/academic-year-course-delete.test.ts` pass.
- [x] T10 (R5, R10, P3) Write the role rows of R5 (b, c, d), R10 (a–h) and the role P3 rows (reserved and
      protected 409s, `'Rol no encontrado'`); add `src/schemas/role.schema.ts` (`roleCreateBody`,
      `roleUpdateBody`, `roleIdParams`), wire the role routes after `SUPERADMIN_ONLY`/`requirePermission`,
      remove `normalizeName` and `NAME_REQUIRED_MSG` from `src/services/role.service.ts`. R5, R10 and
      `tests/roles-write-superadmin-only.test.ts` pass.
- [x] T11 (R11) Write the R11 cases (a–g); add `rolePermissionsBody`, wire `PUT /permissions/:roleId`. R11,
      `tests/roles-write-superadmin-only.test.ts` and `tests/permissions-me.test.ts` pass.
- [x] T12 (R12, P3) Write the R12 cases (a–e) and the template P3 rows (`'Acción inválida: nope'` 400 and
      `'Acción no encontrada: nope'` 404, no `issues`); add `src/schemas/notification-template.schema.ts`,
      wire `PUT /`, remove the `typeof template` check from `src/services/notification-template.service.ts`.
      R12, `tests/notification-templates.test.ts` and `tests/message-template-catalog.test.ts` pass.
- [x] T13 (R13, P2) Apply the existing-test email edits of requirements.md S18 and nothing else: add a valid
      `email` to the `POST /api/users` and `PUT /api/users/:id` bodies at the listed lines of
      `tests/user-domain-events.test.ts`, line 499 of `tests/roles-write-superadmin-only.test.ts` and line 818
      of `tests/domain-events-actor-snapshot.test.ts`; change the `UserCreated` snapshot `email` (line 319) to
      the sent value; in "the same values record no event" (line 547) store an email for the fixture user by
      SQL and send it. `tests/user-domain-events.test.ts`, `tests/roles-write-superadmin-only.test.ts` and
      `tests/domain-events-actor-snapshot.test.ts` pass. List every edit in `impl.md`.
- [x] T14 (P1, P2, P3) Run `pnpm build`, `timeout 580 bash tests/run.sh` and `timeout 580 bash
      tests/run-institutions.sh`; every suite passes with no existing test edited beyond T13. If an existing
      test sends a request the schemas reject, stop and report it (file, line, value) instead of loosening the
      schema; only a too-short test password may be lengthened (S18). Record results, the production diff size
      (blocklist data counted apart) and the traceability map in
      `progress/request_validation_zod_users_access/impl.md`.
