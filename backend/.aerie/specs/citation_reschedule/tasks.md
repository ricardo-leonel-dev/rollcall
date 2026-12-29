# Tasks — Reschedule a citation in one step

New test file: `tests/citation-reschedule.test.ts` (**A**). Run files with `scripts/harness.sh test <files>`, A
first (it applies the migration). In each task write the cases first, then the code. Each block fits one session
and leaves its tests passing.

## Block 1 — Migration and the action
- [ ] T1 (R1) Create A with `before()`/cleanup and R1 a; then migration 45 and `rescheduledFromId` in `src/entities/Citation.ts`. Add the key to the three pinned lists of `tests/citation-domain-events.test.ts` and run it.
- [ ] T2 (R2, R3) In A, R2 a, b and R3 a–d; then `citationReschedule`, `reschedule` with its two events, and its route.
- [ ] T3 (R4, R5, R9) In A, R4 a, R5 a–c and R9 a–c; fix what fails.

## Block 2 — Link, outcome, files and final checks
- [ ] T4 (R6) In A, R6 a, b; then the link in both lists and the agenda. Add the two keys to the pinned lists of `tests/citation-agenda.test.ts` and run it.
- [ ] T5 (R7, R8) In A, R7 a, b and R8 a, b; then the refusal in `setOutcome` and the file rule in `removeAttachment`. Run `tests/citation-outcome-and-notices.test.ts` too.
- [ ] T6 (R1–R9) Add A to both lists of `tests/run.sh`; run `pnpm run build`, then the full suite once with `timeout 900 bash tests/run.sh`.
