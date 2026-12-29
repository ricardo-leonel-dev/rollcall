# Design — platform_audit_events_view

Conventions: `docs/architecture.md`, `docs/conventions.md` (standalone components, inline template/styles,
signals, utilities in `shared/utils/<domain>.util.ts`, tests as plain `node --test` `.mjs` files importing
TS utilities through Node type stripping — decorators cannot be imported, so component behavior is pinned
through pure utilities and source/data assertions).

## Backend contract (backend feature 65, merged; `backend/src/controllers/audit-event.controller.ts`)

- `GET /api/audit-events?scope=platform` — `platformScope` then `requireSuperadmin`; no `requireInstitution`,
  so the `X-Institution-Id` header the interceptor attaches is ignored.
- `scope` other than the literal `platform` (or repeated) → **400** `{ error: 'Parámetros de consulta inválidos' }`.
- Non-superadmin → **403** `{ error: 'Solo un superadmin puede ver los eventos de plataforma' }`.
- Query (`domain-event.service.ts::buildAuditEventSql`): `limit` 1–200 (default 50), `event_type` (≤64 chars),
  `date_from`/`date_to` `YYYY-MM-DD` local days (America/Guayaquil), `before_id` keyset cursor (must be a
  platform row), `enrollment_id` → **400** on the platform view. Bad values → 400.
- **Pending backend feature `filtros_por_usuario_e_ip_en_audit_events` (not built yet; S14):** optional
  `username` and `ip` query params, partial case-insensitive "contains" match with `%`/`_` taken literally;
  `username` matches `payload.username` or `actor_username`, `ip` matches `payload.ip`. They combine with
  `date_from`/`date_to`/`event_type` and the `before_id` cursor. Empty value or longer than 255 chars → **400**.
- Answer: `{ items: AuditEventItem[], nextBeforeId: number | null }`, ordered `occurred_at DESC, id DESC`;
  `entityId` may be `null`.
- Payloads (`auth.service.ts::loginEvent`, `login-rate-limit.service.ts::recordRateLimited`):
  - `LoginSucceeded`: `{ before: null, after: null, ip, userAgent }`; user comes from `actorUsername`.
  - `LoginFailed`: `{ …, username, reason: 'unknown_user' | 'inactive_user' | 'wrong_password', ip, userAgent }`
    (only `unknown_user`, or a superadmin's account, lands without institution).
  - `LoginRateLimited`: `{ …, scope: 'ip_username' | 'ip', username, limit, windowSeconds, ip, userAgent }`.

## Files

| File | Change |
|---|---|
| `src/app/core/models/index.ts` | `AuditEventItem.entityId: number \| null` (backend contract) |
| `src/app/shared/utils/audit-event.util.ts` | add `ACCESS_EVENT_LABELS`, extend `auditEventLabel` fallback chain, add `auditAccessDetails` |
| `src/app/shared/utils/platform-audit-event.util.ts` (new) | URL builder, event-type options, date-range check, error message |
| `src/app/shared/utils/timeline-meta.util.ts` | add `auditEventMeta(event)` (login marks) delegating to `auditEntityMeta` otherwise |
| `src/app/features/students/student-audit-events.component.ts` | optional `emptyText` input, access-details block, actor line rule, mark via `auditEventMeta` |
| `src/app/features/admin/platform-audit-events.component.ts` (new) | filter bar + state + paging, hosts `<app-student-audit-events>` |
| `src/app/features/admin/admin.component.ts` | chapter maps entry `platform-events`; `@if (activeTab() === 'platform-events' && auth.isSuperAdmin()) { <app-platform-audit-events /> }` |
| `src/app/core/nav-items.ts` | admin subnav entry `{ route: '/admin', icon: 'policy', label: 'Eventos de plataforma', moduleKey: 'admin', queryParams: { tab: 'platform-events' }, superAdminOnly: true }` after "Instituciones" |
| `tests/platform_audit_events_view.test.mjs` (new) | all R/P tests |

## Signatures

```ts
// audit-event.util.ts
export const ACCESS_EVENT_LABELS: Record<string, string> = {
  LoginSucceeded: 'Inicio de sesión exitoso',
  LoginFailed: 'Inicio de sesión fallido',
  LoginRateLimited: 'Inicio de sesión bloqueado',
};
// auditEventLabel(type) = AUDIT_EVENT_LABELS[type] ?? ACCESS_EVENT_LABELS[type] ?? 'Evento de auditoría'
export const LOGIN_FAILURE_REASONS: Record<string, string> = {
  unknown_user: 'Usuario inexistente', inactive_user: 'Usuario inactivo', wrong_password: 'Contraseña incorrecta',
};
export interface AuditAccessDetail { label: 'Usuario' | 'Motivo' | 'IP' | 'Navegador'; value: string }
export function auditAccessDetails(event: AuditEventItem): AuditAccessDetail[]; // [] for non-login events

// platform-audit-event.util.ts
export const PLATFORM_EVENTS_PAGE_SIZE = 50;
export const PLATFORM_TEXT_FILTER_MAX = 255;
export interface PlatformEventFilters {
  eventType: string | null; dateFrom: string | null; dateTo: string | null; // YYYY-MM-DD
  username: string | null; ip: string | null;                                // already normalized
}
export function normalizePlatformTextFilter(raw: string | null | undefined): string | null; // trim, '' → null, cut to 255 (R7 d–f)
export const PLATFORM_EVENT_TYPE_OPTIONS: { value: string | null; label: string }[]; // Todos + 3 login types
export function platformAuditEventsUrl(filters: PlatformEventFilters, beforeId: number | null, limit: number): string;
export function platformDateRangeError(filters: PlatformEventFilters): string | null; // R3 message or null
export function platformEventsErrorMessage(status: number): { message: string; canRetry: boolean };

// timeline-meta.util.ts
export function auditEventMeta(event: Pick<AuditEventItem, 'eventType' | 'entityType'>): TypeMeta;
```

`ACCESS_EVENT_LABELS` is a separate map on purpose: the existing test pins `AUDIT_EVENT_LABELS` to the
student-trail events (P1), and the login events never belong to an enrollment.

Rate-limit reason: `Bloqueado: ${limit} intentos en ${windowSeconds / 60} min (${scope === 'ip' ? 'IP' : 'usuario e IP'})`
(minutes rounded to an integer when exact, otherwise seconds: `… en ${windowSeconds} s …`).

URL parameter order (R2 m): `scope=platform`, `limit`, `event_type`, `date_from`, `date_to`, `username`,
`ip`, `before_id`; each omitted when null. Values go through `encodeURIComponent` (not `URLSearchParams`, which
would turn a space into `+`). `platformAuditEventsUrl` runs `normalizePlatformTextFilter` on `username`/`ip`
again, so a caller can never send an empty or over-long value.

Date filters are held as `Date | null` from the datepicker and converted with the existing
`dateToDateString` (`shared/utils/date.util.ts`) — local day, never `toISOString()`.

## Component state (`PlatformAuditEventsComponent`)

Signals: `eventType`, `dateFrom`, `dateTo`, `username`, `ip` (applied values), `events`, `nextBeforeId`, `loading`, `loadingMore`,
`error: string | null`, `canRetry`. `rangeError = computed(() => platformDateRangeError(filters))`.

- `load()` (first page): if `rangeError()` → clear list, no request. Else increments a private `requestSeq`,
  requests, and ignores the answer if `requestSeq` moved meanwhile (a stale answer from older filters never
  overwrites newer results).
- Text filters (R7): each `<input matInput>` keeps its draft in the DOM only; `(keydown.enter)` calls
  `applyUsername($event.target.value)` / `applyIp(...)`, which set the signal to
  `normalizePlatformTextFilter(value)` and call `load()`. No `(input)`/`valueChanges` subscription triggers a
  request (R7 c).
- `loadMore()`: same URL with `before_id`, appends, keeps the list on failure (component already renders a
  page error next to the button).
- Error: `HttpErrorResponse.status` → `platformEventsErrorMessage`. When `canRetry` is false the "Reintentar"
  button is hidden: `StudentAuditEventsComponent` gets an optional `canRetry = input(true)`.
- The 401 path stays with `errorInterceptor` (logout); nothing new there.

## Reuse of the feature 57 list

`StudentAuditEventsComponent` stays where it is with its selector. Additions, all optional with defaults
that reproduce today's output:
- `emptyText = input('Sin eventos de auditoría para esta matrícula')`; platform passes R6 copy.
- `canRetry = input(true)`.
- `rows()` adds `access: auditAccessDetails(event)` and `showActor: !(access.length && event.actorUserId === null)`;
  mark via `auditEventMeta(event)` (identical to `auditEntityMeta` for non-login events).
- Template: when `row.access.length`, a definition list under the actor line (see Visual direction).

## Error paths

| Situation | Result |
|---|---|
| 403 | R5a message, no retry |
| 400 | R5b message, no retry |
| other / network | R5c message, "Reintentar" reloads first page |
| failure on "Cargar más" | list kept, inline page error + "Reintentar" (existing) |
| Desde > Hasta | R3 inline message under the filter bar, list cleared, no request |

## Discarded alternatives

- **New route `/admin/platform-events` with a new module key `platform-audit`** — rejected: every
  superadmin-only screen today is an admin tab gated by `superAdminOnly` + `isSuperAdmin()`; a module key
  would be grantable through `user_modules` while the backend refuses anyone but the superadmin, so the key
  could only produce a screen that always answers 403.
- **Adding the login labels into `AUDIT_EVENT_LABELS`** — rejected: the existing test pins that map to the
  student-trail events; changing it would mean editing a preservation test instead of proving P1 holds.
- **A new generic `app-audit-event-list` and migrating the student tab to it** — rejected: a rename/move of a
  shipped component for no behavior change widens the diff and the review; optional inputs give the reuse.
- **Debounced text filters (~350 ms on `valueChanges`)** — rejected: sends a request per pause while typing an
  IP or username prefix, and the trigger can only be tested with timers; Enter gives one request per intent and
  a source-assertable binding (S11).
- **Showing the backend `error` text verbatim** — rejected: the 400 text ("Parámetros de consulta inválidos")
  does not tell the superadmin what to fix.

## Visual direction

Written with the `frontend-design` skill loaded; the brief pins the "Cuaderno" system, so no new palette or
typeface is introduced — everything uses the existing tokens.

- **Header:** admin's existing `app-chapter-header` (icon `admin_panel_settings`, eyebrow `Capítulo IX — Eventos
  de plataforma`, title `Eventos de plataforma`), exactly like the other admin tabs; the h1 comes from the
  shared admin header, the tab adds no second heading.
- **Container:** the admin white panel (`var(--paper)`, radius 16px, `1px solid var(--border)`) with
  `.tab-content` padding 20px.
- **Intro line** (first child, 13px, `color: var(--muted-strong)`, max-width 640px, margin-bottom 16px):
  `Inicios de sesión sin institución: accesos del superadmin, intentos con usuarios inexistentes y bloqueos por exceso de intentos.`
- **Filter bar:** flex row, `gap: 12px`, `flex-wrap: wrap`, `align-items: center`, margin-bottom 8px. Same
  `mat-form-field appearance="outline"` pattern as `withdrawn-students.component.ts`:
  - `Tipo de evento` select, width 240px, options `Todos`, `Inicio de sesión exitoso`, `Inicio de sesión fallido`,
    `Inicio de sesión bloqueado`.
  - `Desde` / `Hasta` datepickers, width 170px each, clear button `aria-label` `Quitar la fecha desde` /
    `Quitar la fecha hasta`.
  - `Usuario` text input, width 200px, `maxlength="255"`, `autocomplete="off"`, placeholder `Contiene…`,
    `mat-hint` `Enter para aplicar`.
  - `IP` text input, width 170px, `maxlength="255"`, `autocomplete="off"`, `inputmode="text"`, placeholder
    `Contiene…`, `mat-hint` `Enter para aplicar`.
- **Range error:** below the bar, 12.5px, `color: #b91c1c`, icon `error_outline` 18px, text from R3.
- **Event rows:** existing `.audit-row` layout. Login marks (`auditEventMeta`):
  - `LoginSucceeded`: icon `login`, `bg-emerald-50 text-emerald-600 border-emerald-200`
  - `LoginFailed`: icon `lock`, `bg-red-50 text-red-600 border-red-200`
  - `LoginRateLimited`: icon `block`, `bg-amber-50 text-amber-600 border-amber-200`
- **Access details:** `<dl class="audit-access">` under the actor line, CSS grid
  `grid-template-columns: max-content 1fr; column-gap: 10px; row-gap: 2px; margin: 8px 0 0; font-size: 12.5px`.
  `dt` weight 600 `var(--muted-strong)`; `dd` margin 0 `var(--ink-soft)`, `overflow-wrap: anywhere` (user
  agents are long). The `Navegador` value is clamped to 2 lines (`-webkit-line-clamp: 2`) with the full string
  in `title`.
- **Breakpoints:** ≥1025px as above; ≤1024px filter fields go `flex: 1 1 170px`; ≤600px the `dl` becomes one
  column (`grid-template-columns: 1fr`, `dt` above `dd`).
- **States:** existing component spinner / error / empty / "Cargar más" (disabled + `Cargando...` while
  loading). Hover: none added. Focus: Material defaults (visible ring). Disabled: "Cargar más" only.
- **Motion:** none added.
- **Copy (all new strings):** `Eventos de plataforma`, intro line above, `Tipo de evento`, `Todos`,
  `Inicio de sesión exitoso`, `Inicio de sesión fallido`, `Inicio de sesión bloqueado`, `Desde`, `Hasta`,
  `Quitar la fecha desde`, `Quitar la fecha hasta`, `Usuario` (filter label and detail label), `IP` (filter
  label and detail label), `Contiene…`, `Enter para aplicar`, `Motivo`, `IP`, `Navegador`,
  `Usuario inexistente`, `Usuario inactivo`, `Contraseña incorrecta`, rate-limit reason template, R3/R5/R6 messages.
