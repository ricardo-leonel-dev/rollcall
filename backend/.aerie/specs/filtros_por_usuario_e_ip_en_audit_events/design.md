# Design — filtros_por_usuario_e_ip_en_audit_events

Conventions: `docs/architecture.md` (thin controller, logic in the service, errors thrown with `status`),
`docs/conventions.md`. Consumer contract: `../frontend/specs/platform_audit_events_view/design.md` (sends
trimmed values via `encodeURIComponent`, at most 255 chars, only on `scope=platform`).

## Files

| File | Change |
|---|---|
| `src/services/domain-event.service.ts` | `AuditEventQuery` gains `username?`, `ip?`; new `parseSearch`, `likeContains`; two conditions in `buildAuditEventSql` |
| `src/controllers/audit-event.controller.ts` | no change (both routes already pass `req.query` through) |
| `tests/audit-events-text-filters.test.ts` | new suite (R1–R6, P2) |
| `tests/run.sh` | add the new test file to the compile and run lists |

No migration, no new index (see "Performance").

## Signatures

```ts
export interface AuditEventQuery {
  // ...existing
  username?: unknown;
  ip?: unknown;
}

const SEARCH_MAX = 255;

// Trimmed search text; 400 when not a string, empty after trim, or > 255 after trim.
function parseSearch(value: unknown): string | undefined;

// ILIKE "contains" pattern with \, % and _ escaped (backslash first).
function likeContains(value: string): string; // `%${value.replace(/[\\%_]/g, '\\$&')}%`
```

`parseSearch` reuses `single()` (first value of a repeated parameter, S2) and `invalidQuery()`.

## SQL

Parsed together with the other filters at the top of `buildAuditEventSql`, so a bad value answers 400 before
`assertEnrollmentInScope` runs. Conditions are pushed after `actor_user_id` and before the date/cursor ones
(order only affects parameter numbering):

```sql
-- username
(e.payload->>'username' ILIKE $n ESCAPE '\' OR e.actor_username ILIKE $n ESCAPE '\')
-- ip
e.payload->>'ip' ILIKE $m ESCAPE '\'
```

The same `$n` is used twice (one param). `ESCAPE '\'` is explicit even though it is Postgres' default, so the
escaping does not depend on `standard_conforming_strings`. In the TS template literal the SQL `'\'` must be
written `'\\'`. A NULL `payload->>'ip'` yields NULL → row excluded (R2 d). The institution predicate, the
`before_id` anchor and the enrollment branch are untouched, so both views and every combination (R5) come
from the existing `conditions.join(' AND ')`.

## Errors

| Condition | Response |
|---|---|
| empty / whitespace-only / > 255 after trim / non-string | 400 `Parámetros de consulta inválidos` (thrown, mapped by `errorMiddleware`) |
| `scope=platform` by non-superadmin | 403 (unchanged, middleware runs first) |
| `scope=platform` + `enrollment_id` | 400 (unchanged) |
| course-scoped caller without `enrollment_id` | 403 (unchanged, `requireInstitutionWide`) |

## Performance

The listing is `WHERE institution_id = $1 [AND ...] ORDER BY occurred_at DESC, id DESC LIMIT n`. The index
`idx_domain_events_institution_time (institution_id, occurred_at DESC, id DESC)` returns rows already in the
requested order, so the planner walks it and applies the ILIKE conditions as a row filter, stopping at
`LIMIT`. Date bounds remain on the bare `occurred_at` column (recalled note), so they narrow the index range
and bound the walk. The platform view uses the same index with `institution_id IS NULL` (a btree indexes
NULLs), and that partition is small (superadmin logins and unknown-user attempts).

Cost: proportional to the rows walked until `limit` matches are found; a rare term with no date range walks
the institution's whole history once per page. At this project's volumes (an institution's trail is in the
tens of thousands of rows) that is a few ms of filtering per page. R6 pins the plan shape with the same
seed-20k-and-EXPLAIN technique `domain-events.test.ts` already uses. If R6 fails because the planner picks a
Sort plan, the implementer reports it as a blocker rather than adding an index.

## Discarded alternatives

- **`pg_trgm` GIN index on `payload->>'username'`, `actor_username`, `payload->>'ip'`** — rejected: needs the
  extension (not guaranteed on Supabase without enabling it) and a migration; a GIN bitmap scan loses the
  `occurred_at` order, forcing a sort of every match, which is worse than the ordered walk for frequent
  terms. Reconsider only if measured latency on production data warrants it.
- **Exact match (`=`) instead of contains** — rejected: the request asks for partial search ("contiene"), and
  the frontend spec relies on it (e.g. IP prefix `10.0`).
- **`lower(x) LIKE lower($n)`** — rejected: equivalent to `ILIKE` with no index to justify the expression
  form, and noisier SQL.
- **Rejecting `%`/`_` with 400 instead of escaping** — rejected: usernames may legitimately contain `_`, and
  the frontend sends what the user typed.
- **Not trimming (raw value validated and matched)** — rejected: a whitespace-only value would match
  almost nothing and silently look like "no results"; trimming matches the frontend's normalization.
