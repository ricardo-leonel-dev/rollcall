# Requirements — academic_year_course_delete_superadmin_only

## Request (verbatim)
sí, ábrelo como feature (decisión 2026-12-04): el front no debe permitir borrar el año en curso si ya existe actividad de por medio e incluso podemos hacer que solo yo, como superadmin, pueda manipular ese dato (que no me permita, pese a ser superadmin, borrar un año lectivo si ya tiene algún dato relacionado). La misma idea sería para el curso.

## Assumptions
- S1: Only the backend is in scope. The frontend counterpart (hiding or disabling the delete buttons) is a separate feature (the request says "el front no debe permitir").
- S2: "manipular ese dato" means **deleting** only. Creating and editing years and courses keep their current `role_permissions` checks (the request names deletion: "borrar un año lectivo"). Covered by P2.
- S3: The superadmin rule applies to every academic year, not only to the active one (the request says "el año en curso", then "un año lectivo").
- S4: "Related data" of an academic year is any of: a live enrollment (even with no absences), a live **touched** quarter (S7), a live course-year link (`course_academic_years`), or a course assignment (`user_courses`) of a live user. For a course it is the same list minus quarters (the request says "algún dato relacionado").
- S5: Soft-deleted rows (`deleted_at IS NOT NULL`) do not count, and neither do `user_courses` rows of soft-deleted users: they are no longer live data, and counting them would make a year or course impossible to delete forever (no endpoint restores or purges them). A live row counts even when `is_active = false`.
- S6: Audit trails do not count: `voice_absence_logs`, `photo_absence_logs`, the legacy `photo_logs` and `domain_events`. They record past jobs and events, not school data, and cannot be deleted through the API.
- S7 (human decision, Ricardo Aguilar, 2026-12-04; replaces the earlier "every quarter counts" assumption): a live quarter with `start_date IS NULL`, `end_date IS NULL` and no description is **untouched** and is not related data: it does not block the year delete, and the delete soft-deletes it in the same transaction (`deleted_at` set, `is_active = false`), so no live quarter is left under a deleted year. A live quarter with any date or a description is **touched** and still blocks with 409. The columns are those of `quarters` (`../postgres/17_quarters.sql`, `src/entities/Quarter.ts`): `start_date`, `end_date`, `description`. `name` (auto-generated `Primer Trimestre`... by `seedQuarters`, editable), `sequence_number` and `is_active` play no part.
- S7a: A description that is empty or only whitespace counts as no description (`quarter.service.ts` stores `description` untrimmed, so `""` is reachable through the API; the request says "sin descripción").
- S7b: The quarter delete runs only when every live quarter of the year is untouched; when anything blocks (S4), the untouched quarters stay live too (the request says "change nothing" on a 409 through R2).
- S8: No more enrollment cascade: deleting a year or course never deletes enrollments, and the only quarters a year delete removes are untouched ones (S7). The empty-enrollment cascade stays for **students** (feature 54), which this request does not mention.
- S9: The other writers of related data (quarter creation, course-year link creation, user course assignment) are also serialized with the delete and reject a deleted owner with 404, so the "has no related data" answer cannot go stale between the check and the delete (the request says "no me permita ... si ya tiene algún dato relacionado"; without this a race leaves live data under a deleted year or course). Today the link creation and the course assignment even accept an already deleted course or year.
- S10: The `can_delete` flags on `academic_years` and `courses` in `role_permissions` are left as they are. `DELETE /api/quarters/:id` reuses the `academic_years` delete flag, so clearing it would also take quarter deletion away from admins.

## R1 — Only a superadmin deletes academic years and courses
WHEN a user who is not a superadmin calls `DELETE /api/academic-years/:id` or `DELETE /api/courses/:id`,
the system SHALL respond 403 with the message below and change nothing, whatever that user's role
permissions say and whether or not the id exists.

| Case | Actor | Request | Expected |
|---|---|---|---|
| a | admin whose role has `can_delete` on `academic_years` | `DELETE /api/academic-years/<existing empty year>` | 403 `{ error: 'Solo un superadmin puede borrar años lectivos' }`; the year keeps `deleted_at = NULL` |
| b | admin whose role has `can_delete` on `courses` | `DELETE /api/courses/<existing empty course>` | 403 `{ error: 'Solo un superadmin puede borrar cursos' }`; the course keeps `deleted_at = NULL` |
| c | same admin as a | `DELETE /api/academic-years/999999999` (no such id) | 403, same message as a (not 404) |
| d | same admin as b | `DELETE /api/courses/999999999` (no such id) | 403, same message as b (not 404) |
| e | superadmin with `X-Institution-Id` | `DELETE` of an empty year, and of an empty course | 204 (the request reaches R2/R3/R4) |

## R2 — An academic year with related data is not deleted
WHEN a superadmin deletes an academic year that has related data (S4, S5, S6), the system SHALL respond
409 with the message `El año lectivo tiene datos relacionados (<kinds>): no se puede borrar`, where
`<kinds>` lists every kind found, comma-separated, in this fixed order: `matrículas`, `trimestres`,
`asignaciones curso-año`, `asignaciones de usuarios`; and it SHALL change nothing (the year, its
enrollments and all its quarters, touched or untouched, keep their `deleted_at` and `is_active` values,
and no domain event is written). `trimestres` is listed only for a live **touched** quarter (S7).

| Case | The year has (all else empty) | Expected `<kinds>` |
|---|---|---|
| a | one live enrollment with no absences, justifications, citations or withdrawal | `matrículas` |
| b | one live enrollment with an absence | `matrículas` |
| c | one live enrollment with an active withdrawal | `matrículas` |
| d | one live quarter with only `start_date` set | `trimestres` |
| e | the three quarters created by `POST /api/academic-years`, one of them then given an `end_date` only | `trimestres`; the two untouched ones stay live |
| f | one live quarter with `is_active = false`, no dates, and `description = 'Feriados'` | `trimestres` |
| g | one live `course_academic_years` row | `asignaciones curso-año` |
| h | one `user_courses` row of a live user | `asignaciones de usuarios` |
| i | a live enrollment, a live quarter with both dates, a live link and a live user's assignment | `matrículas, trimestres, asignaciones curso-año, asignaciones de usuarios` |
| j | one live enrollment plus the three untouched quarters created by `POST /api/academic-years` | `matrículas`; the three quarters stay live |

## R3 — A course with related data is not deleted
WHEN a superadmin deletes a course that has related data (S4, S5, S6), the system SHALL respond 409 with
the message `El curso tiene datos relacionados (<kinds>): no se puede borrar`, where `<kinds>` lists every
kind found, comma-separated, in this fixed order: `matrículas`, `asignaciones curso-año`,
`asignaciones de usuarios`; and it SHALL change nothing (the course and its enrollments keep their
`deleted_at` and `is_active` values, and no domain event is written).

| Case | The course has (all else empty) | Expected `<kinds>` |
|---|---|---|
| a | one live enrollment with no records | `matrículas` |
| b | one live enrollment with an absence | `matrículas` |
| c | one live enrollment with an active withdrawal | `matrículas` |
| d | one live `course_academic_years` row with `is_active = false` | `asignaciones curso-año` |
| e | one `user_courses` row of a live user | `asignaciones de usuarios` |
| f | a live enrollment, a live link and a live user's assignment | `matrículas, asignaciones curso-año, asignaciones de usuarios` |

## R4 — An academic year or course without related data is deleted, taking only its untouched quarters
WHEN a superadmin deletes an academic year or a course that has no related data, the system SHALL
respond 204 and set the owner's `deleted_at` and `is_active = false`; for a year it SHALL, in the same
transaction, set `deleted_at` and `is_active = false` on every live untouched quarter of that year (S7);
and it SHALL NOT update any other row (no enrollment, already deleted quarter, link or assignment
changes, and no domain event is written).

| Case | Owner | What points at it | Expected |
|---|---|---|---|
| a | year | nothing | 204; year deleted |
| b | course | nothing | 204; course deleted |
| c | year | only a soft-deleted enrollment, a soft-deleted quarter and a soft-deleted link | 204; year deleted; those three rows keep their original `deleted_at` values |
| d | course | only a soft-deleted enrollment and a soft-deleted link | 204; course deleted; both rows keep their original `deleted_at` values |
| e | year | only a `user_courses` row of a soft-deleted user | 204; year deleted; the `user_courses` row still exists unchanged |
| f | course | only a `user_courses` row of a soft-deleted user | 204; course deleted; the row still exists unchanged |
| g | year | only a `voice_absence_logs` row and a `photo_absence_logs` row with its id | 204; year deleted |
| h | course | only a `voice_absence_logs` row and a `photo_absence_logs` row with its id | 204; course deleted |
| i | year | only the three untouched quarters created by `POST /api/academic-years` | 204; year deleted; the three quarters have `deleted_at` set and `is_active = false` |
| j | year | one untouched quarter renamed to `Bimestre A`, with `is_active = false` and `description = '   '` | 204; year deleted; the quarter has `deleted_at` set |
| k | year | one untouched live quarter and one soft-deleted quarter with `start_date` set | 204; year deleted; the live one gets `deleted_at`; the soft-deleted one keeps its original `deleted_at` |
| l | year | one untouched quarter, and a test trigger on `academic_years` raises on the year's update (which runs after the quarter update) | the delete answers a non-2xx status; the year and the quarter both keep `deleted_at = NULL` (one transaction) |

## R5 — The delete stays serialized with enrollment writers
WHILE a superadmin deletes an academic year or a course, the system SHALL serialize the delete with every
enrollment writer (`POST /api/enrollments` and the roster import), so that the outcome is one of these
and never a live enrollment under a deleted owner, nor a deadlock.

| Case | Owner | Race | Expected |
|---|---|---|---|
| a | year, course | the delete takes the lock first, then an enrollment is created for that owner | the delete answers 204; the creation answers 404 (`Academic year not found` / `Course not found`) |
| b | year, course | an enrollment creation takes the lock first, then the delete runs | the creation answers 201; the delete answers 409 `... (matrículas) ...`; the owner and the enrollment stay live |
| c | year, course | the delete takes the lock first, then a roster import runs for that owner | the delete answers 204; the import reports the sheet and writes no enrollment (current behavior) |
| d | year, course | a roster import takes the lock first, then the delete runs | the import commits its enrollments; the delete answers 409 `... (matrículas) ...`; the owner stays live |

## R6 — Other writers of related data respect a deleted or being-deleted owner
WHEN a quarter, a course-year link or a user course assignment is written for an academic year or a
course, the system SHALL read that owner again under a shared lock in the same transaction and respond
404 if it is deleted; a delete of that owner running at the same time SHALL either finish first (the
writer then answers 404) or wait for the writer and then answer 409.

| Case | Writer | Situation | Expected |
|---|---|---|---|
| a | `POST /api/course-academic-years` | the course is already soft-deleted | 404 `Course not found`; no row written |
| b | `POST /api/course-academic-years` | the year is already soft-deleted | 404 `Academic year not found`; no row written |
| c | `PUT /api/users/:id/courses` (course assignment) | one of the courses is already soft-deleted | 404 `One or more courses not found`; the user's previous assignments for that year are unchanged |
| d | `PUT /api/users/:id/courses` | the year is already soft-deleted | 404 `Academic year not found`; previous assignments unchanged |
| e | `POST /api/quarters` | the active year has no quarters; its delete takes the lock first, then the creation runs | the delete answers 204; the creation answers 404 and writes no quarter |
| f | `POST /api/quarters` | the creation (with a `start_date`, so the quarter is touched, S7) takes the lock first, then the delete of the active year (with no other quarters) runs | the creation answers 201; the delete answers 409 `... (trimestres) ...` |
| g | `POST /api/course-academic-years` | the creation takes the lock first, then the course delete runs | the creation answers 201; the delete answers 409 `... (asignaciones curso-año) ...` |
| h | `PUT /api/users/:id/courses` | the assignment takes the lock first, then the course delete runs | the assignment answers 200; the delete answers 409 `... (asignaciones de usuarios) ...` |

## R7 — A quarter edited during a year delete is never lost or left live
WHILE a superadmin deletes an academic year, the system SHALL lock that year's live quarters before
deciding whether they are touched, so that an edit to one of them either commits first and is seen (409
`... (trimestres) ...`) or lands after the delete, and never leaves a live quarter under a deleted year.

| Case | Race | Expected |
|---|---|---|
| a | a transaction sets `start_date` on an untouched quarter of the year and holds it open; the delete runs and waits; the transaction commits | the delete answers 409 `... (trimestres) ...`; the year and the quarter stay live, the quarter with its new `start_date` |
| b | a transaction sets `description` on an untouched quarter and holds it open; the delete runs and waits; the transaction rolls back | the delete answers 204; the year and the quarter are soft-deleted |
| c | a transaction locks an untouched quarter `FOR UPDATE` without changing it; the delete runs and waits on it; then `PUT /api/quarters/:id` setting a `start_date` on that quarter runs and waits behind the delete; the transaction commits | the delete answers 204; the year and the quarter end with `deleted_at` set (whatever the edit answers); no live quarter points at the year |

## P1 — Deleting a student keeps its current behavior
`DELETE /api/students/:id` still deletes the student's empty enrollments with one `EnrollmentDeleted`
event each, and still answers 409 when one of them has records (feature 54; test only).

## P2 — The other year and course routes keep their role permissions
`GET`, `POST` and `PUT` on `/api/academic-years` and `/api/courses`, and `DELETE /api/quarters/:id`, still
answer according to `role_permissions`: a non-superadmin admin whose role grants the action succeeds, one
whose role lacks it gets 403 (test only).

## P3 — Superadmin delete of an unknown or already deleted id is 404
A superadmin deleting an academic year or a course that does not exist in the selected institution, or is
already soft-deleted, still gets 404 (`Academic year not found` / `Course not found`) (test only).
