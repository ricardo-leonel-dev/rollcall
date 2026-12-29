# Tasks — Citation outcome and notices

New test file: `tests/citation-outcome-and-notices.test.ts` (**A**). Run files with
`scripts/harness.sh test <files>`, A first (it applies the migration). In each task write the cases first, then
the code. Each block fits one session and leaves its tests passing.

## Block 1 — Migration and closing
- [x] T1 (R1) Create A with `before()`/cleanup and R1 a, b; then migration 44, `CitationNotice`, its registration in `src/data-source.ts`, and `outcome` in `src/entities/Citation.ts`.
- [x] T2 (R2, R7, R8) In A, R2 a–d, R7 a and R8 a, b, d; then `citationOutcomeBody`, `localDay` and the day rule, and the outcome in `close`, in the snapshot and in the `/close` route.
- [x] T3 (R2, R7) Adapt the closings listed in design.md "Existing tests that close" (`citation-domain-events`, `mutation-checks-under-lock`, `citation-slot-check`, `withdrawn-enrollment-hiding`, `attendance-request-validation`) and the pinned snapshot and response keys of `tests/citation-domain-events.test.ts`; run the five files.

## Block 2 — Correction and notices
- [x] T4 (R3, R7, R8) In A, R3 a–d, R7 b and R8 c, e–g; then `setOutcome`, its route and event type, and the date check in `update`. Run `tests/citation-slot-check.test.ts` too.
- [x] T5 (R4, R7) In A, R4 a–c and R7 c; then `addNotice`, its route, its event type and the shared name expression.
- [x] T6 (R5, R7) In A, R5 a–e as a table over the three routes, and R7 d; fix what fails.

## Block 3 — Lists, agenda, history and final checks
- [x] T7 (R6, P1) In A, R6 a–c over the three answers and P1; then `CITATION_NOTICES_SQL` and `outcome` in both lists and the agenda. Add the new keys to `tests/citation-agenda.test.ts` and run it.
- [x] T8 (R9) In A, R9 a, b; then `outcome` in both queries of `src/services/student-history.service.ts`. Add it to `CITATION_ITEM_KEYS` of `tests/withdrawn-students-support.test.ts` and run it.
- [x] T9 (R1–R9, P1) Add A to both lists of `tests/run.sh`; run `pnpm run build`, then the full suite once with `timeout 900 bash tests/run.sh`.
