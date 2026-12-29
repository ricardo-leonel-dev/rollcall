# Requirements — Drop `enrollments.is_enrolled`

Follow-up of #22 `student_withdrawal_records` and #23 `withdrawn_enrollment_hiding` (their S18/S6 hand
this work over). Since #22, "withdrawn" means only: the enrollment has a `student_withdrawals` row with
`reverted_at IS NULL`. The legacy Excel SI/NO flag `enrollments.is_enrolled` is a leftover with no
meaning in production data. This feature removes the column (no data conversion), and removes it from the
Excel import and the enrollment API. Backend only; the frontend model change is frontend feature #47
`drop_enrollment_is_enrolled_model` (design.md "Cross-project").

## Request (verbatim)
Original request (superseded, see below): sí, conviértelas en retiros con motivo "Otro"

Later decision by the human, which replaces the conversion:
"conozco datos de prod y ese campo no es relevante así que es seguro ignorarlo pero si es de darle algún sentido significa que no está matriculado aún ... lo más sano es sacar ese campo del proceso de todas las apps incluida el frontend"
and then: "sí, reescríbela sin la conversión"

Feature description (recorded with the original request, partly superseded): "Remove the legacy is_enrolled
column. Migration converts existing is_enrolled = FALSE enrollments into student_withdrawals rows with reason
'Otro' before dropping the column. Excel import stops writing it (decide behavior for rows marked NO).
Enrollment API and frontend model stop exposing isEnrolled."

## Assumptions
- S1: No conversion. The human knows the production data: `is_enrolled` is not relevant there, and if it means anything it is "not yet enrolled", not "withdrawn". The migration creates and modifies no rows; it only removes the column and its view column. The conversion is a discarded alternative in design.md.
- S2: Excel import, rows marked NO (the decision the description leaves open): the `MATRICULADO` column is **ignored**. A NO row creates/updates the enrollment like any other row and does not create a withdrawal, since NO does not mean withdrawn (S1). Withdrawals are recorded only through `POST /api/student-withdrawals`.
- S3: The enrollment API ignores an `isEnrolled` field sent in a request body (no error, nothing stored) and never returns `isEnrolled` in any response. Returning 400 would break the current frontend, which still sends the field until #47 ships.
- S4: Next free migration number is `31` (`../postgres/` tops out at `30_student_withdrawals_stats_visibility.sql`). No `_supabase` variant: migrations 24–30 have none and set `search_path TO attendance, public` themselves.
- S5: `../excel-service` (Go) does not read `is_enrolled` (grep: no match), and no backend export query reads it; nothing to change there. The Excel export not filtering withdrawn enrollments is out of scope: the human says another task already covers it.
- S6: Legacy bootstrap files (`../postgres/init.sql`, `schema.sql`, `02_auth_schema.sql`, `03_multi_tenant.sql`) and `postgres/backups/` are not edited: migrations are applied in order after them, and migration 31 removes the column and its view column on any database built from them.
- S7: Deploy order is code first, then migration 31 (design.md "Deploy order"); the migration is not run by the backend at startup.

## R1 — Drop the column safely
The migration `../postgres/31_drop_enrollment_is_enrolled.sql` SHALL remove `is_enrolled` from `enrollments` and from `v_enrollments_detail`, be atomic, be re-runnable, and create or modify no rows.

| Case | Check | Expected |
|---|---|---|
| a | `enrollments` columns after migration | no `is_enrolled` |
| b | `v_enrollments_detail` columns after migration | no `is_enrolled`; every other column of the view (03_multi_tenant.sql definition) still present with the same name and order; still filters out soft-deleted enrollments, students and courses |
| c | row counts and contents of `enrollments`, `student_withdrawals`, `withdrawal_reasons`, `domain_events` before vs after, with fixtures that have `is_enrolled` FALSE, TRUE and NULL | identical (other than the dropped column) |
| d | run the migration a second time | no error; same result as after the first run |
| e | any statement in the file fails (e.g. forced error after the `DROP COLUMN`) | whole migration rolled back: column and view column still present |

## R2 — Enrollment API no longer exposes `isEnrolled`
The enrollment endpoints SHALL NOT return `isEnrolled` and SHALL ignore it in request bodies.

| Case | Input | Expected |
|---|---|---|
| a | `GET /api/enrollments` | 200; no item has an `isEnrolled` key; every other key of today's response still present |
| b | `POST /api/enrollments` with a valid body plus `isEnrolled: false` | 201; response has no `isEnrolled` key; enrollment created; no withdrawal created |
| c | `PUT /api/enrollments/:id` with `{ rosterNumber: 7, isEnrolled: false }` | 200; response has no `isEnrolled` key; `rosterNumber` updated; no withdrawal created |
| d | `Enrollment` entity metadata | no column mapped to `is_enrolled` (TypeORM selects against the migrated table succeed) |

## R3 — Excel import ignores MATRICULADO
WHEN `POST /api/import/roster` processes a sheet, the system SHALL ignore the `MATRICULADO` column.

| Case | Row | Expected |
|---|---|---|
| a | new student, `MATRICULADO = NO` | enrollment created (`enrollmentsCreated` +1); no withdrawal row; no entry in `errors` |
| b | existing enrollment, `MATRICULADO = NO`, nothing else changed | not counted in `enrollmentsUpdated`; no withdrawal row |
| c | existing enrollment, `MATRICULADO = NO`, new roster number | roster number updated (`enrollmentsUpdated` +1); no withdrawal row |
| d | sheet without a `MATRICULADO` column | same result as with the column (import does not require it) |

## P1 — Import keeps syncing SI rows
An import row marked `SI` (or with no value) still creates the student, guardian and enrollment, and updates roster number, phone, email and guardian of an existing enrollment, with the same `stats` counters as today (existing behavior, test only).
