# Tasks — Reschedule a citation in one step

New test file: `tests/citation-reschedule.test.ts` (**A**). Run files with `aerie test <files>`. In each task write the
cases first, then the code.

## Part 1 — Reschedule, link, outcome and files
- [x] T1 (R1) Create A with its cleanup and R1 a, and add it to `UPLOADS_SHARED` in `tests/fast-suite.js`; then migration 45 and `rescheduledFromId` in `src/entities/Citation.ts`. Add the key to the three pinned lists of `tests/citation-domain-events.test.ts` and run it. (~20 lines)
- [x] T2 (R2, R3) In A, R2 a, b and R3 a–d; then `citationReschedule`, `reschedule` with its two events, and its route. (~90 lines)
- [x] T3 (R4, R5, R9) In A, R4 a–d, R5 a–c and R9 a–c; then `creator`, its agenda and its message in `src/services/citation-slot.ts`, and in `reschedule` the read of the active creator, who is sent to the slot check and, or else the caller, saved in the replacement; fix what fails. Run `tests/citation-slot-check.test.ts` too, unchanged: creating and editing stay as they are. (~30 lines)
- [x] T4 (R6) In A, R6 a, b; then the link in both lists and the agenda. Add the two keys to the pinned lists of `tests/citation-agenda.test.ts` and run it. (~25 lines)
- [x] T5 (R2, R7) In A, R7 a, b and R2 c; then the refusal in `setOutcome`, and `removeAttachment` without the `fs.unlink`. Run `tests/citation-outcome-and-notices.test.ts` too. (~15 lines)
- [x] T6 (R1–R9) Run `aerie test` once without files: it checks the types and runs the full suite. (~0 lines)
