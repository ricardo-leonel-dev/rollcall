# Tasks — justification_deleted_event_on_absence_cascade

Run the suite with `timeout 580 bash tests/run.sh` from `backend/` (no per-file flag; the new file must be
in both lists of `tests/run.sh`).

- [x] T1 Create `tests/justification-cascade-events.test.ts` (fixtures via API: role with `absences` + `justifications` CRUD, enrollment, absences, justification; cleanup like `tests/absence-update.test.ts`) and add it to both lists in `tests/run.sh`.
- [x] T2 (R1, P2) Add the test "deleting the last absence of a justification records JustificationDeleted" — table-driven over cases a–f, plus the P2 row-state assertions (absence soft-deleted, link gone, justification `deleted_at` set and `is_active = false`). Watch it fail.
- [x] T3 (R2, P2) Add the test "deleting one of several absences records JustificationUpdated" — justification with 3 absences, delete the middle one; cases a–f plus P2 (justification live, remaining 2 links). Watch it fail.
- [x] T4 (R1, R2) In `src/services/justification.service.ts` export `justificationSnapshot`; in `src/services/absence.service.ts` change `cascadeSoftDeleteAbsence` to the signature and algorithm in design.md (lock justification, snapshot before, return events) and make `remove` record `[AbsenceDeleted, ...justificationEvents]` in one `recordEvents` call. T2 and T3 pass.
- [x] T5 (R3) Add the test "a failing event insert rolls the cascade back" with a failing-trigger helper on `domain_events` (own names, dropped in `finally`); cases a (last link) and b (one of several): non-2xx >= 500, absence live, links present, justification live, zero events.
- [x] T6 (P1) Add the test "deleting an absence without a justification records only AbsenceDeleted" (204, absence soft-deleted, exactly one event of type `AbsenceDeleted`).
- [x] T7 (R1) In `tests/domain-events.test.ts`, rewrite the case "deleting an absence whose only justification it was records no justification event" so it no longer asserts zero `JustificationDeleted` (assert one, or remove the case and say so in `progress/<name>/impl.md`).
- [x] T8 Run the full suite (`timeout 580 bash tests/run.sh`) and `npx tsc --noEmit`; both green. Note the traceability map (R1–R3, P1–P2 → test names) in `progress/justification_deleted_event_on_absence_cascade/impl.md`.
