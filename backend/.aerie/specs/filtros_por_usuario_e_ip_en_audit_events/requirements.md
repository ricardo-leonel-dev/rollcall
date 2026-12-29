# Requirements — filtros_por_usuario_e_ip_en_audit_events

## Request (verbatim)
Buscar con usuario e ip

Description recorded with the feature (labelled as such, not the user's own words):
> GET /api/audit-events acepta dos parámetros opcionales nuevos: username e ip, con búsqueda parcial sin
> distinguir mayúsculas (contiene; los comodines % y _ se escapan). username busca en payload.username (usuario
> intentado) y en actor_username (LoginSucceeded no trae payload.username). ip busca en payload.ip. Se combinan
> con date_from, date_to, event_type y la paginación por cursor before_id. Aplican con scope=platform y en la
> lista por institución. Valor vacío o de más de 255 caracteres responde 400. Lo necesita la vista de eventos
> de plataforma del frontend (feature 69 platform_audit_events_view).

## Assumptions
- S1: the value is trimmed (leading/trailing whitespace) before validation and matching; empty after trim → 400, and the 255 limit applies to the trimmed value (the description says "Valor vacío o de más de 255 caracteres responde 400"; frontend 69 already sends trimmed values cut to 255, so both sides agree).
- S2: a repeated `username`/`ip` parameter uses its first value, like every other text filter of this endpoint (`parseText`/`single`); a non-string value (none reachable with the current query parser) is 400 (the description is silent on repeats).
- S3: the backslash `\` is escaped too, not only `%` and `_`, so every character of the value is literal (the description says "los comodines % y _ se escapan"; without escaping `\` a trailing backslash would make the pattern invalid and answer 500).
- S4: `username` matches the top-level `payload->>'username'` OR `actor_username`; it does not look inside `payload.before`/`payload.after`, so in the institution list it also finds every event whose actor's username matches (e.g. all the absences a teacher recorded) (the description says "username busca en payload.username (usuario intentado) y en actor_username").
- S5: `ip` matches only the top-level `payload->>'ip'`; events without it (absences, enrollments, users...) never match an `ip` filter (the description says "ip busca en payload.ip").
- S6: "case-insensitive" is Postgres `ILIKE` under the database collation; no accent folding (`perez` does not find `pérez`) (the description says "sin distinguir mayúsculas").
- S7: with `enrollment_id`, `username`/`ip` are ANDed with the enrollment condition like any other filter; they do not relax the institution-wide 403 for a course-scoped caller without `enrollment_id`, and the platform view keeps refusing `enrollment_id` with 400 (the description says "Se combinan con date_from, date_to, event_type y la paginación" and is silent on `enrollment_id`).
- S8: they also combine with `entity_type`, `entity_id` and `actor_user_id` (the description names only date/event_type/cursor; the existing filters are all ANDed, so the new ones follow the same rule).
- S9: no new index and no migration: the listing keeps walking `idx_domain_events_institution_time` in order and filters rows on the way (see design.md "Performance"); a trigram index is out of scope (the description does not ask for one).

## R1 — Filter by username
When a request to `GET /api/audit-events` (institution list or `scope=platform`) carries `username`, the
system shall return only the events whose `payload->>'username'` or `actor_username` contains the trimmed
value, ignoring letter case.

| Case | Data | Request | Result |
|---|---|---|---|
| a | `LoginFailed` with payload `username: "JDoe_x1"` | `username=doe_X` | included |
| b | `LoginSucceeded` (no payload username), `actor_username: "jdoe_x1"` | `username=JDOE` | included |
| c | `LoginRateLimited` with payload `username: "jdoe_x1"` | `username=jdoe` | included |
| d | institution list, `AbsenceRecorded` whose `actor_username` is `"teacher_x1"` | `username=teacher_x` | included |
| e | events of another user only | `username=nomatch_x1` | `items: []`, `nextBeforeId: null` |
| f | value `"  jdoe  "` | `username=%20%20jdoe%20%20` | same items as `username=jdoe` |

## R2 — Filter by IP
When a request to `GET /api/audit-events` (institution list or `scope=platform`) carries `ip`, the system
shall return only the events whose `payload->>'ip'` contains the trimmed value, ignoring letter case.

| Case | Data | Request | Result |
|---|---|---|---|
| a | login event with payload `ip: "10.20.30.40"` | `ip=20.30` | included |
| b | `ExcelExported` with payload `ip: "10.20.30.40"` (institution list) | `ip=10.20.30.40` | included |
| c | IPv6 payload `ip: "2001:DB8::1"` | `ip=db8` | included |
| d | event without `payload.ip` (e.g. `AbsenceRecorded`) or with `ip: null` | `ip=10` | excluded |

## R3 — Wildcards and backslash are literal
When `username` or `ip` contains `%`, `_` or `\`, the system shall match those characters literally.

| Case | Data (payload `username`) | Request | Result |
|---|---|---|---|
| a | `"a%b_x1"` and `"aZZb_x1"` | `username=a%25b` | only `"a%b_x1"` |
| b | `"a_b_x2"` and `"aXb_x2"` | `username=a_b` | only `"a_b_x2"` |
| c | `"a\b_x3"` and `"ab_x3"` | `username=a%5Cb` | only `"a\b_x3"` |
| d | any | `username=%5C` (a single `\`) | 200, never 500 |

## R4 — Invalid values answer 400
If `username` or `ip` is empty after trim or longer than 255 characters after trim, then the system shall
answer 400 `{ error: 'Parámetros de consulta inválidos' }` in both the institution list and `scope=platform`.

| Case | Request | Result |
|---|---|---|
| a | `username=` | 400 |
| b | `ip=%20%20%20` (whitespace only) | 400 |
| c | `username=` + 256 × `a` | 400 |
| d | `ip=` + 255 × `a` | 200 |
| e | `username=` + 255 × `a` surrounded by two spaces (259 raw, 255 trimmed) | 200 |
| f | `username=a&username=b` | 200, filtered by `a` (first value, S2) |

## R5 — Combination with the other filters and the cursor
When `username` and/or `ip` are present with any of `date_from`, `date_to`, `event_type`, `entity_type`,
`entity_id`, `actor_user_id`, `enrollment_id` or `before_id`, the system shall return only the events that
satisfy every condition, newest first, and page them with `before_id`/`nextBeforeId` without gaps or
duplicates.

| Case | View | Request | Result |
|---|---|---|---|
| a | platform | `username=jdoe&ip=10.20` | only events matching both |
| b | platform | `username=jdoe&event_type=LoginFailed&date_from=<today>&date_to=<today>` | only `LoginFailed` of today (local day) matching `jdoe` |
| c | platform | 3 matching events among non-matching ones, `limit=2` then `before_id=<nextBeforeId>` | page 1: newest 2, page 2: the third, `nextBeforeId: null` on page 2 |
| d | institution | `username=teacher_x&ip=...` page walk with `limit=1` | every matching event exactly once, in order |
| e | institution, course-scoped caller with `enrollment_id` in scope | `enrollment_id=<id>&username=teacher_x` | only events of that enrollment whose actor matches |
| f | institution | `username=jdoe` where a matching event exists in another institution and on the platform | only the caller institution's events |

## R6 — The institution listing keeps using its index
When the institution listing runs with `username` and/or `ip` (no `enrollment_id`), the system shall plan the
statement from `idx_domain_events_institution_time` without a sort over the history.

| Case | Statement (`buildAuditEventSql`) | Result over a seeded 20k-event history |
|---|---|---|
| a | `{ username: 'x' }` | the plan names `idx_domain_events_institution_time` and has no `Sort` node |
| b | `{ ip: '10.' }` | same |

## P1 — Listings without the new parameters are unchanged
A request without `username`/`ip` answers exactly as before (existing `domain-events.test.ts` and
`access-events.test.ts` suites stay green, unmodified).

## P2 — Authorization and scope rules are unchanged by the new parameters
`scope=platform&username=x` by a non-superadmin is 403; `scope=platform&username=x&enrollment_id=1` by a
superadmin is 400; a course-scoped caller with `username=x` and no `enrollment_id` is 403.
