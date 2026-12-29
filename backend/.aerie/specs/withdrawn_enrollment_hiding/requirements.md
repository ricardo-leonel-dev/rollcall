# Requirements — Hide withdrawn enrollments and make them read-only

Part 3 of 3 of the split of feature #20 `student_withdrawal`: #21 `withdrawal_reasons_catalog` (done) →
#22 `student_withdrawal_records` (done) → #23 `withdrawn_enrollment_hiding` (this spec). #22 records and
reverts withdrawals; this part takes a withdrawn **enrollment** (matrícula) out of the rosters, limits its
records in the everyday lists, dashboards and reports to a per-withdrawal visibility window
(`stats_visibility`), refuses writes on it with 409, and filters `GET /api/students` by academic year.
`drop_enrollment_is_enrolled` (#27, depends on #22 and #23) and the Excel export are out of scope.

## Request (verbatim)
Retiro de matrícula (por año lectivo) con tabla student_withdrawals y catálogo withdrawal_reasons para estadística de motivos; observaciones opcionales; "apruebo la división pero quisiera que se contemple que GET /api/students se filtre considerando institucion y ano lectivo"

Feature title (no description recorded): "Hide withdrawn-enrollment data from normal processes and make it read-only (409)". Out of scope recorded on the feature: "Excel export (excel-service follow-up)".

Amendments decided by Ricardo in the conversation that re-opened this spec (paraphrased by the leader, not verbatim):
- Add `stats_visibility` to `student_withdrawals` with three values — `until_withdrawal` (data counts/shows up to and including `withdrawal_date`), `until_quarter_start` (only before the start of the quarter that contains `withdrawal_date`), `whole_year` (nothing of that enrollment counts/shows). Default `until_withdrawal`; existing rows backfilled to it. It applies to the statistics (dashboard, student report) and to the absences, justifications and citations lists; rosters and the voice/photo roster still exclude the withdrawn enrollment entirely; writes stay 409.
- `POST /api/student-withdrawals` accepts optional `statsVisibility`; new `PATCH /api/student-withdrawals/:id` changes only `statsVisibility`; #22's GETs return it; revert restores everything regardless of the value.
- `GET /api/enrollments` returns the stored `roster_number` instead of a computed `ROW_NUMBER()`, so a student keeps the same number in every screen; hiding a withdrawn enrollment leaves a gap and renumbers nobody.
- (Second amendment, replacing the earlier S17) A justification of a withdrawn enrollment is shown only with its visible absences: links to absences after the cutoff are left out of every justification response and of the counts derived from them; a justification whose linked absences are all after the cutoff, or that has no non-deleted linked absence, is hidden; one with at least one visible absence is shown carrying only those. Figures stay consistent with this; writes stay 409.

## Assumptions
- S1: "Withdrawn" is exactly the #22 predicate: the enrollment has a `student_withdrawals` row with `reverted_at IS NULL` (`specs/student_withdrawal_records/design.md` "Model"). The only new stored data is `stats_visibility` on that row; reinstating (#22 revert) makes everything visible and writable again whatever its value (R6).
- S2: Hiding means "absent from the response" (lists, rosters, aggregates). A request that names a withdrawn enrollment directly (`enrollment_id` filter) answers 200 with the records inside its visibility window (R8), possibly `[]`, never 404, so the screens that poll by enrollment keep working.
- S3: Hidden surfaces: `GET /api/enrollments` and the citations roster (whole enrollment, R1); `GET /api/absences`, `GET /api/justifications`, `GET /api/citations?enrollment_id=` (records after the cutoff, R2); `GET /api/dashboard/summary`, `GET /api/reports/student-summary` (figures after the cutoff, R3); the voice/photo roster given to the LLM (whole enrollment, R4). Not hidden: `GET /api/student-withdrawals*` (#22) and `GET /api/student-history/:enrollmentId/*`, where all of a withdrawn enrollment's data stays readable (P1, P2).
- S4: Read-only means 409 with message `La matrícula está retirada` on every write whose target belongs to a withdrawn enrollment (R5 lists them), including records still visible inside the window. Scope checks (404) run first, then this 409, then payload validation (400).
- S5: Bulk administrative cascades are not "writes on the enrollment" and keep working: soft-deleting a student, course or academic year still soft-deletes its withdrawn enrollments (P3). Blocking them would make a course with one withdrawn student impossible to delete.
- S6: The nómina import (`import.service.ts`) is untouched; it is rewritten together with the legacy `is_enrolled` flag by `drop_enrollment_is_enrolled` (#27).
- S7: `GET /api/students` takes an optional `academic_year_id` query param (the request says "se filtre considerando institucion y ano lectivo"). The institution filter already exists; the new part is the year. Without the param the list is the institution's students as today. An `academic_year_id` that is not a positive integer answers 400; one that does not exist in the caller's institution answers 404.
- S8: A course-scoped caller (`req.courseIds` is an array) sees a student in `GET /api/students` only through a non-withdrawn enrollment in their courses, with or without `academic_year_id`; `GET/PUT/DELETE /api/students/:id` keep today's scope rule (person-level record, not enrollment data).
- S9: Institution `stats.students` (`GET /api/institutions`) counts people, not enrollments, and does not change.
- S10: `assertNoGuardianConflict` in citations (same guardian, same date/time) keeps counting a withdrawn sibling's citations whatever their date: the clash with the guardian's schedule is real. The view `v_enrollments_detail` is not modified (student-history depends on it, P2).
- S11: Existing absences, justifications and citations of an enrollment are never deleted or changed by withdrawing it or by changing its `stats_visibility`.
- S12: `rosterNumber` in `GET /api/enrollments` is the stored `enrollments.roster_number` (the same number the citations roster and the student report already show). Hiding a withdrawn enrollment leaves a gap (1, 2, 3, 5) and renumbers nobody; the stored column is never rewritten by this feature.
- S13: A NULL stored `roster_number` (legacy rows) is returned as `rosterNumber: null`, not computed; such rows sort after the numbered ones of their course/year, by `full_name` (the same `NULLS LAST, name` order `reports.service.ts` already uses). Within a course/year the list is ordered by `roster_number`, then `full_name` as tie-breaker.
- S14: The cutoff is computed at read time from the current `withdrawal_date`, `stats_visibility` and quarter dates; it is not stored. Editing a quarter's dates later moves the cutoff of `until_quarter_start` withdrawals.
- S15: For `until_quarter_start`, "the quarter that contains `withdrawal_date`" is a non-deleted (`deleted_at IS NULL`) quarter of the enrollment's academic year with `start_date <= withdrawal_date <= end_date`; if more than one matches (overlapping ranges are not prevented since `18_quarters_relax_constraints.sql`), the one with the earliest `start_date` wins. The last visible day is that `start_date - 1`.
- S16: Fallback: when no quarter contains `withdrawal_date` (a gap between quarters, before the first or after the last, or a year with no dated quarters), `until_quarter_start` behaves exactly as `until_withdrawal` (last visible day = `withdrawal_date`). Rationale: in a gap there is no quarter in progress to discard, and hiding more than the user asked for would be surprising.
- S17: (Ricardo's decision, replaces the earlier "earliest absence decides, shown whole" rule.) A justification has no date of its own; it is judged link by link. A linked absence is *visible* when it is not soft-deleted and its `date` is within the window (R8). A justification of a withdrawn enrollment is listed only when it has at least one visible linked absence, and then `absenceIds` and `absenceDates` carry only the links within the window; one whose non-deleted linked absences are all after the cutoff, or that has none, is hidden. Its other fields (reason, attachments, ...) are returned unchanged. Justifications of non-withdrawn enrollments are untouched.
- S22: The link filter of S17 removes only links after the cutoff; a link to a soft-deleted absence inside the window stays in `absenceIds`/`absenceDates` exactly as today for every justification (today's arrays do not filter `deleted_at`), but it never makes a justification visible on its own. `GET /api/justifications` is the only justification read (there is no `GET /:id`); its `date_from`/`date_to` filter ("at least one linked absence in range") counts only visible links, so a justification is never returned for a range in which it shows no absence.
- S23: Consistency of figures: a justified absence (R3 `justifiedCount`, `totalJustified`, report `justified`, `isJustified` in `GET /api/absences`) is still "a visible absence with any justification link". Because that absence is visible, its justification is listed (S17) and lists it, so every counted justified absence appears in some listed justification and no listed justification shows an absence that the figures leave out.
- S18: A citation's date is its `date` column; it is visible when `date` is within the window, regardless of `status` or `created_at`.
- S19: In `GET /api/reports/student-summary` a withdrawn enrollment's student appears in its course only when the visibility is not `whole_year` and the report's `date_from` is on or before the last visible day; their counts include only absences within the window. A report period entirely after the cutoff leaves the student out instead of listing zeros.
- S20: `PATCH /api/student-withdrawals/:id` ignores every body field except `statsVisibility`; setting the value it already has answers 200 and records no domain event. Its domain event type is `WithdrawalVisibilityChanged` (entity `student_withdrawal`, payload `{ before, after }` snapshots as #22's events); the #22 snapshots (`StudentWithdrawn`, `StudentReinstated`) gain the `statsVisibility` field.
- S21: Permission for `PATCH` is `student-withdrawals:update`, the one `revert` uses (migration 29 grants it to the roles that can delete students); no new `role_permissions` rows.

## R1 — Withdrawn enrollments leave the rosters
WHEN `GET /api/enrollments` or the citations roster (`GET /api/citations` with `course_id` + `academic_year_id`) is called, the system SHALL leave out every withdrawn enrollment, whatever its `stats_visibility`, and `GET /api/enrollments` SHALL return the stored roster number.

| Case | Setup | Expected |
|---|---|---|
| a | enrollment with a current withdrawal (each of the three `stats_visibility` values) | not in `GET /api/enrollments` (any filter combination incl. `student_id`) |
| b | same enrollment | not in the citations roster of its course and year |
| c | course/year with stored roster numbers 1–5, number 4 withdrawn | `GET /api/enrollments` returns `rosterNumber` 1, 2, 3, 5 in that order (the stored values, S12); the citations roster shows the same numbers for the same students |
| d | enrollment with stored `roster_number` NULL in a course with numbered ones | listed with `rosterNumber: null` after the numbered ones, by `fullName` (S13) |
| e | enrollment whose only withdrawal has `reverted_at` set | listed with its stored number |

## R2 — Withdrawn enrollments' records outside the window leave the lists
WHEN absences, justifications or citations are listed, the system SHALL leave out every record of a withdrawn enrollment whose date is after its last visible day (R8), and keep the ones on or before it.

| Case | Request | Expected |
|---|---|---|
| a | `GET /api/absences` (with and without `enrollment_id`) | only the withdrawn enrollment's absences with `date` within the window; other enrollments' rows unchanged |
| b | `GET /api/justifications` (with and without `enrollment_id`), justification with all linked absences within the window | listed, `absenceIds`/`absenceDates` complete (S17) |
| b2 | same, justification spanning the cutoff (linked absences before and after it) | listed; `absenceIds`/`absenceDates` hold only the links on or before the last visible day; attachments and other fields unchanged |
| b3 | same, justification whose non-deleted linked absences are all after the cutoff, or with no non-deleted linked absence (only a soft-deleted one inside the window) | not listed (S17, S22) |
| b4 | `date_from`/`date_to` covering only the post-cutoff absences of a spanning justification | not listed (S22) |
| c | `GET /api/citations?enrollment_id=<withdrawn>` | 200 with only the citations whose `date` is within the window (S18); `[]` when none, and always `[]` for `whole_year` |
| d | `whole_year` | a–c return nothing of that enrollment (the previous "hide everything" behavior) |
| d2 | justification of a non-withdrawn enrollment, incl. one linked to a soft-deleted absence | unchanged (same arrays as today) |
| e | any of a–c, caller scoped to other courses | unchanged behavior (404 for citations of a course out of scope still precedes) |

## R3 — Withdrawn enrollments' figures outside the window leave the aggregates
WHEN the dashboard summary or the student report is requested, the system SHALL count a withdrawn enrollment's absences only when they fall within its window (R8).

| Case | Request | Expected |
|---|---|---|
| a | `GET /api/dashboard/summary` | `totalAbsences`, `totalTardies`, `justifiedCount`, `unjustifiedCount`, `topStudents` (incl. each `breakdown`), `byCourse`, `absencesByDay` count only that enrollment's absences within the window |
| a2 | spanning justification of R2b2, dashboard and report for the same period | `justifiedCount` (and report `justified`) for the enrollment equals the number of entries of its listed justifications' `absenceDates` within that period (S23; fixture without soft-deleted links); the post-cutoff absence of that justification counts nowhere |
| b | `GET /api/reports/student-summary`, `until_withdrawal`/`until_quarter_start`, `date_from` on or before the last visible day | the student is in its course's `students` with `absences`/`tardies`/`justified` counting only absences within the window |
| c | same report, `date_from` after the last visible day, or `whole_year` | the student is not in its course's `students` (S19) |
| d | enrollment reinstated | its figures come back in full (see R6) |

## R4 — Voice and photo roster
WHEN the voice or photo absence parsers load the course roster, the system SHALL exclude withdrawn enrollments whatever their `stats_visibility`, so a withdrawn student's name is reported as not found and never matched to an `enrollmentId`.

| Case | Setup | Expected |
|---|---|---|
| a | roster query (`fetchEnrollments`) with one withdrawn enrollment | not returned |
| b | LLM answers the withdrawn `enrollmentId` | treated as not found (existing `validIds` check) |

## R5 — Withdrawn enrollments are read-only
IF a write targets an enrollment that is withdrawn, THEN the system SHALL answer 409 `La matrícula está retirada` and change nothing, whatever its `stats_visibility` and whether the record is inside the window.

| Case | Write | Enrollment taken from |
|---|---|---|
| a | `POST /api/absences` | body `enrollmentId` |
| b | `PUT /api/absences/:id`, `DELETE /api/absences/:id` | the absence |
| c | `POST /api/justifications` | body `enrollmentId` |
| d | `PUT /api/justifications/:id`, `DELETE /api/justifications/:id`, `POST` and `DELETE` of its attachments | the justification |
| e | `POST /api/citations` | body `enrollmentId` |
| f | `PUT /api/citations/:id`, `PUT /api/citations/:id/close`, `DELETE /api/citations/:id`, `POST` and `DELETE` of its attachments | the citation |
| g | `PUT /api/enrollments/:id`, `DELETE /api/enrollments/:id` | the path id |
| h | any of a–g on an enrollment of another institution or out of the caller's course scope | 404 as today (not 409) |
| i | any of a–g after the write was rejected | no row changed, no domain event emitted, no file stored |

## R6 — Reinstating restores visibility and writes
WHEN a withdrawal is reverted (#22 `POST /api/student-withdrawals/:id/revert`), the system SHALL treat the enrollment as not withdrawn from the next request on, regardless of its `stats_visibility`.

| Case | Check after revert | Expected |
|---|---|---|
| a | R1, R2, R3 lists/figures | the enrollment and all its absences, justifications and citations (before and after the former cutoff) are back, unchanged |
| b | a write from R5 | succeeds as before (no 409) |
| c | the enrollment is withdrawn again | hidden and read-only again, with the new withdrawal's `stats_visibility` |

## R7 — `GET /api/students` by institution and academic year
WHEN `GET /api/students` is called, the system SHALL return only students of the caller's institution and, WHERE `academic_year_id` is given, only those with a non-deleted, non-withdrawn enrollment in that academic year.

| Case | Request | Expected |
|---|---|---|
| a | no `academic_year_id`, unscoped caller | all non-deleted students of the institution, as today (incl. a student whose only enrollments are withdrawn) |
| b | `academic_year_id=Y` | only students with an enrollment in Y that is neither deleted nor withdrawn (any `stats_visibility`); students of other institutions never appear |
| c | student withdrawn in Y but active in Y2 | absent for `Y`, present for `Y2` |
| d | `academic_year_id` of another institution or missing | 404 `Academic year not found` |
| e | `academic_year_id=abc` or `0` | 400 `academic_year_id inválido` |
| f | `search` together with `academic_year_id` | both filters apply (`s.name ILIKE`), order `s.name ASC` |
| g | course-scoped caller, with or without `academic_year_id` | only students with a non-withdrawn enrollment in the caller's courses (S8) |

## R8 — Visibility window of a withdrawn enrollment
WHILE an enrollment is withdrawn, the system SHALL treat a record dated D (absence `date`, citation `date`, each linked absence `date` of a justification, S17) as within the window only if the visibility is not `whole_year` and D is on or before the last visible day given by the withdrawal's `stats_visibility`.

| Case | `stats_visibility` | Quarters of the enrollment's year | Last visible day |
|---|---|---|---|
| a | `until_withdrawal` | any | `withdrawal_date` (records on that day are visible, the next day's are not) |
| b | `until_quarter_start` | Q2 = 2026-06-01..2026-08-31, withdrawal 2026-07-15 | 2026-05-31 (Q2 start − 1) |
| c | `until_quarter_start` | withdrawal on the first day of a quarter | the day before it (nothing of that quarter) |
| d | `until_quarter_start` | withdrawal in Q1 | the day before Q1 starts (nothing visible in practice) |
| e | `until_quarter_start` | no non-deleted quarter contains the date (gap, outside all quarters, none dated) | `withdrawal_date`, as `until_withdrawal` (S16) |
| f | `until_quarter_start` | two non-deleted quarters contain the date | the earlier `start_date` − 1 (S15); a soft-deleted quarter containing it is ignored |
| g | `whole_year` | any | none: nothing of the enrollment is visible |
| h | `until_quarter_start`, a quarter's dates edited after the withdrawal | — | computed from the current quarter dates on the next request (S14) |

## R9 — Choosing and exposing `stats_visibility`
WHEN a withdrawal is created or read through #22's endpoints, the system SHALL store and return its `statsVisibility`.

| Case | Request | Expected |
|---|---|---|
| a | migration `30` applied on a database with #22 rows | column `stats_visibility` exists, NOT NULL, default `until_withdrawal`, CHECK limited to the three values; every existing row is `until_withdrawal` |
| b | `POST /api/student-withdrawals` without `statsVisibility` | 201, `statsVisibility: "until_withdrawal"` |
| c | `POST` with `statsVisibility` = each of the three values | 201, stored and returned as sent |
| d | `POST` with `statsVisibility` = `"foo"`, `""`, `null`, `1` | 400 `statsVisibility inválido`, no row, no event |
| e | `GET /api/student-withdrawals`, `/students/:studentId/history`, the `POST`/revert responses | every item has `statsVisibility` |
| f | `StudentWithdrawn` / `StudentReinstated` domain events | the snapshot includes `statsVisibility` (S20) |

## R10 — Changing `stats_visibility` of a withdrawal
WHEN `PATCH /api/student-withdrawals/:id` is called with a valid `statsVisibility`, the system SHALL update only that column and record a `WithdrawalVisibilityChanged` domain event; IF the withdrawal is missing, out of tenant/scope, reverted or the value is invalid, THEN it SHALL answer as below and change nothing.

| Case | Request | Expected |
|---|---|---|
| a | active withdrawal, new valid value | 200 with the full item (new `statsVisibility`, every other field unchanged); one `WithdrawalVisibilityChanged` event with `before`/`after` snapshots; R2/R3 follow the new window on the next request |
| b | same value it already has | 200, no event (S20) |
| c | body with other fields (`reasonId`, `withdrawalDate`, `notes`) besides a valid `statsVisibility` | only `stats_visibility` changes (S20) |
| d | id of another institution, nonexistent, non-numeric, or enrollment out of the caller's course scope | 404 `Retiro no encontrado` |
| e | reverted withdrawal | 409 `El retiro ya fue revertido` |
| f | missing or invalid `statsVisibility` | 400 `statsVisibility inválido` |
| g | caller without `student-withdrawals:update` | 403 (existing `requirePermission`) |
| h | order of checks | 404 → 409 → 400 (S4 order) |

## P1 — Withdrawal views and revert stay reachable
`GET /api/student-withdrawals`, `/history`, `/stats` and `POST /api/student-withdrawals/:id/revert` behave as in #22 for withdrawn enrollments (existing behavior, test only, apart from the added `statsVisibility` field of R9e; includes withdrawing a not-yet-withdrawn enrollment and the 409 on withdrawing an already withdrawn one). Revert restores everything whatever the `stats_visibility` (R6).

## P2 — Student history stays readable
`GET /api/student-history/:enrollmentId/summary` and `/timeline` answer 200 with the enrollment detail, absences, tardies and justifications (summary) and the timeline events for a withdrawn enrollment, exactly as before withdrawal and regardless of `stats_visibility` (existing behavior, test only; #22 S12).

## P3 — Cascading deletes still work
Soft-deleting a student, course or academic year that has a withdrawn enrollment still succeeds and soft-deletes that enrollment (existing behavior, test only; S5).
