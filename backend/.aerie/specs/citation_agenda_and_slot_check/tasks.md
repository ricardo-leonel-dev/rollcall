# Tasks — Citation agenda and slot check

File A = `tests/citation-slot-check.test.ts`, File B = `tests/citation-agenda.test.ts`. Write the failing
test of each rule before its code. Run only the files each task names, with `scripts/harness.sh test <files>`.

- [x] T1 (R1) Create File A with the migration cases a–d, add it to both lists of `tests/run.sh`, then write `../postgres/43_citation_agenda_slot.sql` and apply it to the local database.
- [x] T2 (R2, R3) Add the settings cases to File A, then `getSlotMinutes`/`updateSlotMinutes` in `src/services/citation-slot.ts`, `citationSettingsUpdate` and both routes (`PUT /settings` before `PUT /:id`).
- [x] T3 (P3) Add to File A the test that `/api/institutions` neither returns nor accepts the slot length.
- [x] T4 (R4, R6, R8) Add the clash table, the guardian table (a–i) and the refusal cases a, d and e to File A, then the blocker fragment, the guardian lookup and the refusal helper in `assertSlotFree`, and use it in `create`.
- [x] T5 (R5, R8) Add the caller's agenda table (a–n, including the active-year cases) and the refusal cases b and c to File A, then the active-year and caller's-agenda fragments and their lookup.
- [x] T6 (R13, R8) Add the other-inspectors table a–m and the refusal cases f–i to File A, then the other-inspectors fragment and its lookup, after the caller's.
- [x] T7 (R7) Add the edit cases a–j to File A, then call `assertSlotFree` from `update` only when the date or time of a pending citation changes, and remove `assertNoGuardianConflict`. Adapt the two tests of `tests/mutation-checks-under-lock.test.ts` named in design.md.
- [x] T8 (R9) Add the simultaneous-request cases a–e to File A (deterministic, see design.md), confirm a, b, c and e fail without the lock, then add the date lock. Document it in `docs/conventions.md` "Transactions and Locking".
- [x] T9 (R12) Create File B with the validation and permission cases, add it to both lists of `tests/run.sh`, then `citationAgendaQuery` (moving `daysBetween` to `common.schema.ts`) and the route. Run `tests/non-school-days.test.ts` too.
- [x] T10 (R10) Add the agenda cases a–n to File B, then `findAgenda` in `src/services/citation-agenda.service.ts`.
- [x] T11 (R11) Add the guardian's busy-hour cases a–g to File B, then `guardianBusy`.
- [x] T12 (R14) Add the other inspectors' busy-hour cases a–f to File B, then `inspectorBusy` with the fragment of T6.
- [x] T13 (P1) Add to File B the test of the two existing listings (filters, fields and order).
- [x] T14 (P2) Add to File A closing and deleting a clashing citation; run `tests/citation-domain-events.test.ts` unchanged.
- [x] T15 (R1–R14, P1–P3) Run File A, File B, `tests/mutation-checks-under-lock.test.ts`, `tests/citation-domain-events.test.ts`, `tests/withdrawn-enrollment-hiding.test.ts`, `tests/attendance-request-validation.test.ts` and `tests/non-school-days.test.ts`, then `pnpm build`, then the full suite once with `timeout 900 bash tests/run.sh`.
