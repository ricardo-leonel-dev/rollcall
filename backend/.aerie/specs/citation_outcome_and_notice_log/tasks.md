# Tasks — Citation outcome, notice log and quarter statistics

New test files: `tests/citation-outcome-and-notices.test.ts` (A) and `tests/citation-stats.test.ts` (B).
Run them with `scripts/harness.sh test <files>`.

- [ ] T1 (R1) Create A with the migration cases a–f, then write `../postgres/43_citation_outcome_and_notice_log.sql` and apply it to the local database.
- [ ] T2 (R2) Add `outcome` to `src/entities/Citation.ts`; create `src/entities/CitationNotice.ts` and register it in `src/data-source.ts`.
- [ ] T3 (R2, R7) In A, add the closing cases R2 a–h and R7 a; then `citationClose`, the outcome in `close` and in the snapshot, and the route validation. Update the expected snapshot and key lists in `tests/citation-domain-events.test.ts`.
- [ ] T4 (R3, R7) In A, add R3 a–e and R7 b, c; then `citationOutcomeBody`, `setOutcome`, its route and the `CitationOutcomeChanged` event type.
- [ ] T5 (R4, R7) In A, add R4 a–d and R7 d; then `addNotice`, its route and the `CitationNoticeRecorded` event type.
- [ ] T6 (R5) In A, add the access table a–f over the three routes; fix what fails.
- [ ] T7 (R7) In A, add R7 e (audit list of the student) and f (forced event failure).
- [ ] T8 (R6) In A, add R6 a–c for both list forms; then `outcome` and `notices` in `findRoster` and `findByEnrollment`.
- [ ] T9 (P1) In A, test that editing a closed citation keeps its outcome and notices, and that deleting one answers 204 and keeps its notices.
- [ ] T10 (R8, R10) Create B with R8 a–j and R10 a–f; then `citationStatsQuery`, the quarter lookup, the `scoped` CTE, the totals and the `GET /stats` route.
- [ ] T11 (R9) In B, add R9 a–i; then the `courses`, `reasons` and `cells` reads.
- [ ] T12 (R11) In B, add R11 a–i; then `citationCellQuery`, `getCellCitations` and the `GET /stats/citations` route.
- [ ] T13 (R1–R11, P1) Add A and B to both lists of `tests/run.sh`; run the existing citation tests listed in design.md "Tests", then `pnpm run build`, then the full suite once with `timeout 900 bash tests/run.sh`.
