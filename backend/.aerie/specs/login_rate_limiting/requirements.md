# Requirements — login_rate_limiting

## Request (verbatim)
/api/auth/login la puedes crear?

Description recorded with the feature (labelled as such, not the user's own words):
> Limitar intentos de login para frenar fuerza bruta y el crecimiento de domain_events por LoginFailed (cada
> intento fallido escribe una fila desde la feature 65). El backend corre con pm2 en cluster (-i max), así que
> el contador debe ser compartido entre workers: usar Redis (ya existe para BullMQ), no memoria. La IP del
> cliente sale del helper de la feature 65 (CLIENT_IP_HEADER, fallback req.ip). La spec debe resolver: clave
> del límite (IP, username o ambas), umbrales y ventana, respuesta 429 con Retry-After y mensaje, si un login
> exitoso reinicia el contador, si se registra un evento de auditoría al bloquear (sin inundar la tabla) y qué
> pasa si Redis no responde (fail-open o fail-closed).

Decisions approved by the owner (Ricardo Aguilar) before drafting, encoded below and not reopened:
two counters (IP+username 5 per 5 min, IP-only 100 per 15 min, each with its own window); 429 + `Retry-After` + generic Spanish message;
success resets only the IP+username counter; one `LoginRateLimited` event per blocked window and no
`LoginFailed` while blocked; fail-open with a warning when Redis is down; thresholds and windows from env
vars with those defaults, documented in `.env.example`. Amended after review of the first draft: the single
window was split into one window per counter (`LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS` 300,
`LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS` 900) so a legit user locked out by someone sharing their IP waits
less, and the IP-only default was raised from 20 to 100 (see S14).

## Assumptions
- S1 (what counts as a failure): every `POST /api/auth/login` that answers 401 counts — wrong password,
  unknown username and inactive/soft-deleted account alike. A 400 for a missing `username`/`password` does
  not count and is never limited (it never reaches the credential check). A 5xx does not count.
- S2 (window shape): fixed window per counter, started by the counter's first failure and lasting that
  counter's own window: `LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS` for IP+username,
  `LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS` for IP-only. The two windows run independently. Blocked requests do not increment the counters, so they never extend
  the block; the block ends when the window that reached the limit expires.
- S3 (when the block starts): the attempt that reaches the limit (5th per pair, 100th per IP) still gets its
  normal 401; the next attempt is the first 429. The check is done before the password is compared, so a
  blocked request returns 429 even with the correct password. Reason: letting a correct password through
  while blocked would give an attacker a 200-vs-429 oracle to keep guessing past the limit.
- S4 (username in the key): the IP+username key uses the attempted username trimmed, lowercased and cut to
  100 characters (the size `LoginFailed` already stores), hashed before it reaches Redis. Lowercasing can
  only make the limit stricter: `Admin` and `admin` share one counter.
- S5 (`Retry-After` value): whole seconds, rounded up, of the remaining time of the blocking counter's own
  window (at most 300 s by default for IP+username, 900 s for IP-only); when both counters block, the larger
  of the two remaining times. Never less than 1.
- S6 (the generic message): `Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde.` in the
  existing `{ "error": "..." }` body, identical for both counters and whether or not the username exists.
- S7 (`LoginRateLimited` event shape): filed like an unknown-user `LoginFailed` — `institution_id NULL`,
  `entity_type 'access'`, `entity_id NULL`, `actor_user_id NULL` — so only the superadmin platform view
  (`GET /api/audit-events?scope=platform`) lists it; the username is not resolved to a user (no DB lookup on
  a blocked request). Payload: `scope` (`ip_username` or `ip`), the attempted `username` (cut to 100),
  `limit`, `windowSeconds` (the configured window of the counter that blocks, not the other one), `ip`,
  `userAgent`; never a password. Migration 40 widens the two CHECK
  constraints of migration 39 to allow it. When both counters block on the same request, each counter whose
  window has no event yet records its own (at most one per counter per window).
- S8 (audit write failure on a blocked request): if writing `LoginRateLimited` fails, the error is logged
  and the request still answers 429 — the limiter does not turn into a 500.
- S9 (fail-open scope): any store error (connection refused, timeout, unknown host) on the check, the
  failure count or the reset lets the login run exactly as without the limiter, and logs one
  `console.warn` line prefixed `[login-rate-limit]`. No client-visible difference.
- S10 (invalid configuration): each of the four env vars (two maxima, two windows) that is not a positive integer (empty, `0`, negative, decimal,
  text) falls back to its default; the values are read on every request, like `CLIENT_IP_HEADER`.
- S11 (accepted race): parallel failed attempts can pass the check together before any of them is counted,
  so a burst may exceed the limit by the number of requests in flight. The counters themselves are atomic
  (Redis `INCR`); only check-then-count is not.
- S12 (test without Redis): the default suite has no Redis (the container does not publish 6379 to the
  host). Rules R1–R7, R9 and R10 are tested through an in-memory store injected into the service; R8 (the
  Redis store itself) runs against a real Redis named by `TEST_REDIS_URL` and is skipped when it is unset —
  the implementer runs it once against a disposable `redis:7-alpine` container and records the output.
- S13 (out of scope): no frontend change (the login screen already shows the `error` text of a failed
  response); no label for `LoginRateLimited` in the frontend audit view; no rate limit on any other route.
- S14 (shared NAT behind the IP default): whole schools can reach the API through a single public NAT
  address, so the IP-only counter sums the failures of an entire institution; a low limit (the first draft's
  20) would lock out everyone there. The IP-only counter only exists to stop username spraying from one
  address, so its default is 100; per-account brute force is stopped by the IP+username counter.

## R1 — Per-account limit (IP + username)
WHEN the same client IP accumulates `LOGIN_RATE_LIMIT_USER_MAX` (default 5) failed logins for the same
username within `LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS` (default 300), the system SHALL answer every further
login for that IP and username with 429 until that window expires.

| Case | Setup (user max 5, user window 300, ip max high) | Expected |
|---|---|---|
| a | 5 wrong passwords for `u` from IP A | each answers 401; the 6th (wrong password) answers 429 |
| b | as (a), then the correct password for `u` from IP A | 429, no token in the body |
| c | as (a), then `u` from IP B | normal answer (401/200), not 429 |
| d | as (a), then another username `v` from IP A | normal answer, not 429 |
| e | as (a) with a 1-second user window, wait for it to expire, then the correct password | 200 with a token |
| f | 5 failures for an unknown username from IP A, then a 6th | 429 |
| g | as (a) with user window 1 s, ip max 6 and ip window 60 s; wait for the user window to expire, then 1 failure for `u` from IP A | that failure is 401 (per-account window over) and the next attempt from IP A answers 429 (the per-IP window kept its 6 failures) |

## R2 — Per-IP limit
WHEN the same client IP accumulates `LOGIN_RATE_LIMIT_IP_MAX` (default 100) failed logins across any
usernames within `LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS` (default 900), the system SHALL answer every further
login from that IP with 429, whatever the username, until that window expires.

| Case | Setup (ip max 4, user max high) | Expected |
|---|---|---|
| a | 4 failures from IP A, each with a different username | each answers 401; a 5th with a new username answers 429 |
| b | as (a), then the correct password of an existing user from IP A | 429 |
| c | as (a), then any username from IP B | normal answer, not 429 |
| d | as (a) with a 1-second ip window, wait for it to expire, then a new username from IP A | normal answer, not 429 |

## R3 — The 429 response
WHEN a login is blocked by either counter, the system SHALL answer 429 with a `Retry-After` header in whole
seconds and the body `{ "error": "Demasiados intentos de inicio de sesión. Intenta de nuevo más tarde." }`.

| Case | Situation | Expected |
|---|---|---|
| a | blocked by the per-account counter only, user window 300 s, ip window 900 s | `Retry-After` is an integer in `1..300` |
| b | blocked by the per-IP counter only, ip window 900 s | `Retry-After` is an integer in `1..900`; same body text as (a) |
| c | blocked for an existing username vs. an unknown username | identical status, body and header name |
| d | both counters block (user window 300 s, ip window 900 s, both started within the same second) | `Retry-After` = the larger remaining time, so > 300 (the per-IP one) |
| e | any blocked response | body has only the key `error` (no `token`, no `user`) |

## R4 — Successful login resets only the per-account counter
WHEN a login succeeds, the system SHALL clear the IP+username counter of that pair and SHALL leave the
per-IP counter untouched.

| Case | Setup (user max 3, ip max 6, default windows) | Expected |
|---|---|---|
| a | 2 failures for `u` from IP A, success, then 2 more failures | the 3rd failure after success is still 401 (counter restarted at 0) |
| b | 2 failures, success, 3 failures for `u` from IP A | the next attempt answers 429 (per-account limit reached again) |
| c | 5 failures across users from IP A, a success, then 1 failure with a new username | that failure is 401 and the next attempt from IP A answers 429 (per-IP count kept: 6) |

## R5 — Blocked requests do not touch credentials, counters or `LoginFailed`
WHILE a login is blocked, the system SHALL NOT compare the password, SHALL NOT write a `LoginFailed` event
and SHALL NOT increment either counter.

| Case | Situation | Expected |
|---|---|---|
| a | 3 blocked requests after the per-account limit | zero new `LoginFailed` rows for that username since the block |
| b | blocked request, then read `Retry-After` again on a later blocked request | the later value is ≤ the earlier one (window not extended) |
| c | blocked request with the correct password | no `LoginSucceeded` row written |

## R6 — One `LoginRateLimited` event per blocked window
WHEN a counter blocks a login and no `LoginRateLimited` event exists yet for that counter's current window,
the system SHALL record exactly one `LoginRateLimited` domain event (shape in S7, `payload.windowSeconds`
equal to the configured window of that blocking counter); further blocked requests
in the same window SHALL NOT record another.

| Case | Situation | Expected |
|---|---|---|
| a | 4 blocked requests in one per-account window | exactly 1 `LoginRateLimited` row, `payload.scope = 'ip_username'` |
| b | per-IP block | 1 row with `payload.scope = 'ip'` |
| c | the event row | `institution_id`, `entity_id`, `actor_user_id` NULL; `entity_type 'access'`; payload has `username`, `limit`, `windowSeconds`, `ip`, `userAgent`, no key containing `password` |
| d | user window expires (1 s), limit reached again, blocked again | a second row exists (one per window) |
| e | migration 40 applied twice | second run succeeds and changes nothing; a `LoginRateLimited` row with NULL institution/entity is accepted, any other non-login event with NULL institution is still refused |
| f | user window 300, ip window 900: one per-account block and one per-IP block | the `ip_username` row has `windowSeconds = 300`, the `ip` row `windowSeconds = 900` |

## R7 — The limit uses the real client IP
The system SHALL key both counters on the client address from `clientInfo(req)` (`CLIENT_IP_HEADER` when
it holds one valid address, else `req.ip`).

| Case | Situation (`CLIENT_IP_HEADER=x-test-client-ip`) | Expected |
|---|---|---|
| a | limit reached with header `203.0.113.5`, then a request with header `203.0.113.6` from the same socket | not 429 |
| b | limit reached with header `203.0.113.5`, then the same header again | 429 |
| c | header holds a list (`1.1.1.1, 2.2.2.2`) | counted under `req.ip` (falls back, same as feature 65) |

## R8 — Counters are shared through Redis
The system SHALL keep the counters and the event marker in Redis (`REDIS_URL`), so every pm2 worker sees
the same counts.

| Case | Situation (two independent Redis store instances on the same `TEST_REDIS_URL`) | Expected |
|---|---|---|
| a | 3 failures through instance 1, 2 through instance 2, same key | both read count 5 |
| b | first failure on a key | key TTL ≈ window; later failures do not reset it |
| c | clear through instance 2 | instance 1 reads count 0 |
| d | claim the event marker through both instances | exactly one claim succeeds |

## R9 — Redis unavailable: fail-open with a warning
IF the store fails (error or timeout) on any limiter operation THEN the system SHALL let the login proceed
exactly as without the limiter and SHALL log a warning prefixed `[login-rate-limit]`.

| Case | Store failing on | Expected |
|---|---|---|
| a | the check | correct password → 200 with token; wrong → 401 `Credenciales inválidas`; warning logged |
| b | counting a failure | 401 unchanged; warning logged |
| c | the reset after success | 200 unchanged; warning logged |
| d | Redis host unreachable (real Redis store, `REDIS_URL=redis://127.0.0.1:1`) | login answers within 2 s with its normal status |

## R10 — Configurable thresholds and windows
The system SHALL read `LOGIN_RATE_LIMIT_USER_MAX`, `LOGIN_RATE_LIMIT_IP_MAX`,
`LOGIN_RATE_LIMIT_USER_WINDOW_SECONDS` and `LOGIN_RATE_LIMIT_IP_WINDOW_SECONDS` on every request, with
defaults 5, 100, 300 and 900, and `.env.example` SHALL document the four.

| Case | Env (user max / ip max / user window / ip window) | Expected config |
|---|---|---|
| a | all unset | 5 / 100 / 300 / 900 |
| b | `3` / `10` / `60` / `120` | 3 / 10 / 60 / 120 |
| c | `0`, `-1`, `1.5`, `abc`, empty (each var) | that var's default |
| d | only the dropped single-window name `LOGIN_RATE_LIMIT_WINDOW_SECONDS=60` set | windows stay 300 / 900 (the old name is ignored) |

## P1 — Logins within the limit are unchanged
Below both limits, `POST /api/auth/login` keeps its existing answers and audit rows: 200 with
`{ token, user }`, 401 `Credenciales inválidas` for every failure reason, 400 `username y password
requeridos` for a missing field (not counted), and one `LoginSucceeded`/`LoginFailed` row per attempt as in
feature 65 (existing `tests/access-events.test.ts` stays green; one new case asserts a missing-field 400
repeated past the limit never turns into 429).
