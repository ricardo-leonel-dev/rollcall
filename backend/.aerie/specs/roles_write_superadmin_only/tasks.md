# Tasks — roles_write_superadmin_only

Test file for every task: `tests/roles-write-superadmin-only.test.ts` (new). Run with
`timeout 580 bash tests/run.sh` from `backend/` (it has no per-file flag; see `docs/verification.md`).

- [x] T1 Scaffold `tests/roles-write-superadmin-only.test.ts` (app with `/api/roles` + `/api/users`,
      `testroleswrite_` prefix, `cleanup()` before/after: users, then their test roles' `role_permissions`,
      then test roles) and add it to **both** lists in `tests/run.sh`.
- [x] T2 (R2) Add the table-driven migration test (cases a–f: force admin/rector `roles` rows to all-true,
      seed a test role row with read=false + writes=true, run the file twice, assert each row), then write
      `../postgres/37_roles_write_superadmin_only.sql` as in design.md.
- [x] T3 (R1) Add the table-driven 403 test (cases a–h: admin, rector, a test role granted all four flags
      on `roles` after the migration ran, unknown id, no token; each forbidden call asserts status, error
      body, and that the role row / `role_permissions` rows are unchanged), then add
      `requireSuperadmin(message)` to `src/middleware/role.middleware.ts` and switch the four write routes
      in `src/controllers/role.controller.ts` to it.
- [x] T4 (R3) Add the table-driven test on the seeded `superadmin` role (cases a–i: snapshot the row
      before each call and assert it unchanged after every refused one; e/f restore the original
      description in a `finally`; g sends back the current permission rows unchanged; i as admin -> 403),
      then add the protected-role check to `update()` and `remove()` in `src/services/role.service.ts` as in
      design.md change 4.
- [x] T5 (R4) Add the table-driven reserved-name test (cases a–f: POST `superadmin`, `SUPERADMIN`,
      ` superadmin `; PUT a `testroleswrite_` role to `superadmin` and `SuperAdmin`; the accepted look-alike
      names; assert the exact 409 body and that no row was created/renamed), then add `isReservedName` to
      `create()` and `update()` in `src/services/role.service.ts`.
- [x] T6 (P1) Add the superadmin test on a throwaway `testroleswrite_` role: POST 201, PUT 200,
      PUT permissions 200 with the upserted rows returned, DELETE 204 and `deleted_at` set.
- [x] T7 (P2) Add the read test after the migration: GET `/api/roles` and GET
      `/api/roles/permissions/:roleId` return 200 for admin, rector, teacher, readonly; 403 for a test role
      with no `roles` row.
- [x] T8 (P3) Add the role-assignment test: admin POST `/api/users` with teacher's `roleId` -> 201,
      admin PUT `/api/users/:id` changing `roleId` to readonly -> 200, admin assigning superadmin -> 403.
- [x] T9 `pnpm run build` and `timeout 580 bash tests/run.sh`; quote the pass/fail count.

## Closing note (harness limitation)

`log-out` refuses paths outside `backend/` in `--changes`. List only the backend files
(`src/middleware/role.middleware.ts`, `src/controllers/role.controller.ts`,
`src/services/role.service.ts`,
`tests/roles-write-superadmin-only.test.ts`, `tests/run.sh`) in `prepare-close --changes`, and name the
migration `../postgres/37_roles_write_superadmin_only.sql` explicitly in `--closure` (and that it must be
applied manually on each DB, including Supabase, with the batch deploy).
