# Design — user_activity_view

Conventions (standalone + OnPush, inline template/styles, `inject()`, signals, `firstValueFrom` in
`try/catch`, relative `/api/...` URLs) are the ones in `docs/architecture.md` and `docs/conventions.md`;
this file only records the choices made inside them.

## Backend contract (verified in `../backend`, no change)

`GET /api/audit-events` (`backend/src/controllers/audit-event.controller.ts`,
`services/domain-event.service.ts::buildAuditEventSql`):

- Guards: `requireInstitution`, `requirePermission('audit-events','read')`, `requireInstitutionWide`
  (403 `El historial de auditoría requiere acceso a toda la institución` for a course-scoped caller,
  because no `enrollment_id` is sent here).
- Params used: `actor_user_id`, `entity_type`, `entity_id`, `event_type` (exact type name),
  `date_from`/`date_to` (`YYYY-MM-DD`, local days, `date_to` inclusive), `before_id` (cursor),
  `limit` (1–200, default 50). Any malformed value → 400 `Parámetros de consulta inválidos`.
- Answer: `{ items: AuditEventItem[], nextBeforeId: number | null }`, newest first.
- User events (`entityType: 'user'`, `entityId` = user id): `UserCreated` (`before: null, after: snapshot`),
  `UserUpdated` (`before`, `after`, `passwordChanged`), `UserDeleted` (`before`, `after: null`),
  `UserCoursesChanged` (`{academicYearId, courseIds}` both sides), `UserModulesChanged` (`{moduleKeys}`),
  `UserMessageTemplateChanged` (`{actionKey, template}`). Snapshot fields: `id, username, fullName, email,
  roleId, roleName, institutionId, isActive, title, signatureLabel`.
- Login events (`backend/src/services/auth.service.ts::loginEvent`, `login-rate-limit.service.ts`): all have
  `entityType: 'access'` and payload `{before: null, after: null, ip, userAgent, ...}`.
  `LoginSucceeded`: `entityId` = `actorUserId` = the user, `institutionId` = the user's (null for a
  superadmin). `LoginFailed` with `reason` `wrong_password`/`inactive_user` (+ `username`): `entityId` = the
  user, `actorUserId` null, `institutionId` = the user's. `LoginFailed` `unknown_user` and
  `LoginRateLimited`: `entityId` null, `institutionId` null — unreachable from this tab (S5, S6).
  `entity_type` is a free-text equality filter (`buildAuditEventSql`), so `entity_type=access` needs no
  backend change.

## Files

| File | Change |
|---|---|
| `src/app/shared/utils/audit-event.util.ts` | Add user/data labels to the label maps (R7); entity-aware field labels, hidden fields, value labels and the password row in `auditChangeSummary` (R8). Existing behavior unchanged when no options are passed (P1). |
| `src/app/shared/utils/user-audit-event.util.ts` (new) | Pure helpers for this feature: URL builders (three tabs), option lists, error/empty copy, value-label maps. |
| `src/app/shared/components/audit-events-list/audit-events-list.component.ts` | One optional input (`valueLabels`) passed to `auditChangeSummary` with the event's `entityType`; render an updated change whose `before` is `null` as value only (R8 c). |
| `src/app/features/admin/user-audit-events-panel.component.ts` (new) | One tab's body: filters + `app-audit-events-list` + load/paging/stale-drop logic. Used three times. |
| `src/app/features/admin/user-activity-dialog.component.ts` (new) | Dialog: header + `mat-tab-group` with three panels, lazy load of "Cambios" and "Accesos". |
| `src/app/features/admin/admin.component.ts` | `canSeeUserActivity` signal loaded with `loadOwnReadPermission`; "Ver actividad" button in desktop row and mobile card; `openActivityDialog(u)`. |
| `tests/user_activity_view.test.mjs` (new) | `node --test`, imports the TS utils by type stripping (same pattern as `tests/platform_audit_events_view.test.mjs`) plus source assertions for wiring. |

Estimated production diff: ~445 lines (panel ~190, dialog ~90, utils ~125, list ~15, admin ~25). Over the
400 advisory budget; the panel is the bulk and is not further splittable without leaving a feature with no
entry point. "Accesos" adds only a URL builder, one option list, two strings and a third panel instance:
the access rows themselves are already drawn by `auditAccessDetails` and the list's `showActor` rule
(feature 69), which R11 e–g pin with tests and no code change.

## Signatures

`shared/utils/user-audit-event.util.ts`:

```ts
export const USER_EVENTS_PAGE_SIZE = 50;
export type UserAuditTab = 'activity' | 'changes' | 'accesses';

export interface UserEventFilters { eventType: string | null; dateFrom: string | null; dateTo: string | null; }

export function userActivityUrl(userId: number, f: UserEventFilters, beforeId: number | null, limit: number): string;
// actor_user_id=<id>&limit=<n>[&event_type][&date_from][&date_to][&before_id] — values encodeURIComponent'd
export function userChangesUrl(userId: number, f: UserEventFilters, beforeId: number | null, limit: number): string;
// entity_type=user&entity_id=<id>&limit=<n>[...same order]
export function userAccessesUrl(userId: number, f: UserEventFilters, beforeId: number | null, limit: number): string;
// entity_type=access&entity_id=<id>&limit=<n>[...same order]
export function userEventsUrl(tab: UserAuditTab, userId: number, f: UserEventFilters, beforeId: number | null, limit: number): string;
// dispatches to the three builders above; the panel calls only this one

export interface EventTypeOption { value: string | null; label: string; }
export interface EventTypeGroup { label: string; options: EventTypeOption[]; }
export const USER_CHANGE_EVENT_TYPES: readonly string[];          // the six user events, R6 a order
export const USER_CHANGES_TYPE_OPTIONS: EventTypeOption[];        // Todos + six
export const USER_ACTIVITY_TYPE_GROUPS: EventTypeGroup[];         // R6 b groups (labels via auditEventLabel), no login types
export const USER_ACCESS_EVENT_TYPES: readonly string[];          // ['LoginSucceeded', 'LoginFailed']
export const USER_ACCESSES_TYPE_OPTIONS: EventTypeOption[];       // Todos + the two, R6 e

export function userEventsErrorMessage(tab: UserAuditTab, status: number): { message: string; canRetry: boolean };
export const USER_EVENTS_EMPTY_TEXT: Record<UserAuditTab, string>;

export function courseValueLabels(courses: readonly Pick<Course, 'id' | 'name' | 'fullName'>[]): Record<string, string>; // String(id) -> fullName ?? name
export function moduleValueLabels(tree: readonly ModuleNode[]): Record<string, string>; // flattens children
```

Date range validity and the stale-answer gate reuse `platformDateRangeError` and `createRequestGate` from
`shared/utils/platform-audit-event.util.ts` (both are generic; `UserEventFilters` is structurally a subset
of what `platformDateRangeError` reads).

`shared/utils/audit-event.util.ts` additions:

```ts
export const USER_EVENT_LABELS: Record<string, string>;   // six user events (R6 a labels)
export const DATA_EVENT_LABELS: Record<string, string>;   // ExcelExported, RosterImported
// auditEventLabel: AUDIT ?? ACCESS ?? USER ?? DATA ?? 'Evento de auditoría'

export const ENTITY_FIELD_LABELS: Record<string, Record<string, string>>;
// user: username 'Usuario', fullName 'Nombre', email 'Correo', roleName 'Rol', isActive 'Usuario activo',
//       title 'Título', signatureLabel 'Firma', courseIds 'Cursos', moduleKeys 'Módulos',
//       actionKey 'Mensaje', template 'Plantilla'
export function auditFieldLabel(field: string, entityType?: string): string;

export type AuditValueLabels = Record<string, Record<string, string>>; // field -> raw value -> label

export interface AuditChangeOptions { entityType?: string; valueLabels?: AuditValueLabels; }
export function auditChangeSummary(payload, options?: AuditChangeOptions): AuditChangeSummary;
```

Rules inside `auditChangeSummary` when `options.entityType === 'user'`: hidden fields are
`id, roleId, institutionId` (in addition to the generic identity fields); a value whose field is in
`valueLabels` is mapped item by item (`String(raw)` key, fallback to the raw value) before `auditValue`;
for an `updated` summary with `payload.passwordChanged === true`, append
`{ field: 'password', label: 'Contraseña', before: null, after: 'Cambiada' }`. Without options the
function behaves exactly as today (P1, P2).

`AuditEventsListComponent`: `readonly valueLabels = input<AuditValueLabels>({})`; `rows` calls
`auditChangeSummary(event.payload, { entityType: event.entityType, valueLabels: this.valueLabels() })`;
template condition becomes `@if (row.updated && change.before !== null)`. `auditValue` never returns
`null`, so existing rows render as before.

`UserAuditEventsPanelComponent` (selector `app-user-audit-events-panel`):

```ts
readonly userId = input.required<number>();
readonly tab = input.required<UserAuditTab>();
readonly valueLabels = input<AuditValueLabels>({});
load(): Promise<void>; loadMore(): Promise<void>; retry(): Promise<void>;  // same shape as PlatformAuditEventsComponent
```

It does not load on init; the dialog calls `load()` (Actividad on open, Cambios on first selection), which
keeps R2 c testable from the dialog source. Its load/loadMore/retry mirror
`PlatformAuditEventsComponent` (ticket gate, range check before request, `statusOf(err)`), building the URL
with `userEventsUrl(this.tab(), ...)`. Its type select reads `USER_ACTIVITY_TYPE_GROUPS` (optgroups) for
`activity`, and the flat `USER_CHANGES_TYPE_OPTIONS` / `USER_ACCESSES_TYPE_OPTIONS` for the other two.

`UserActivityDialogComponent`: `MAT_DIALOG_DATA: { user: User; valueLabels: AuditValueLabels }`;
`viewChild` refs to the three panels; a `loadedTabs = new Set<UserAuditTab>(['activity'])`;
`(selectedTabChange)` maps index 1 → `changes`, 2 → `accesses` and calls that panel's `load()` only when the
tab is not yet in the set (R2 d).

`AdminComponent`: `readonly canSeeUserActivity = signal(false)`, set in `loadAll()` via
`loadOwnReadPermission(url => firstValueFrom(this.http.get<EffectivePermission[]>(url)), 'audit-events', this.auth.isSuperAdmin())`;
`openActivityDialog(user: User)` opens the dialog with `{ user, valueLabels: { courseIds: courseValueLabels(this.courses()), moduleKeys: moduleValueLabels(MODULE_TREE) } }`, width `760px`, `maxWidth: '96vw'`, `maxHeight: '90vh'`, `autoFocus: false`.

## Error paths

- 403 / 400 / other → `userEventsErrorMessage` (R9); 403 and 400 set `canRetry` false.
- Failure on "Cargar más" keeps the list (shared component behavior, R9 d).
- Permission request failure hides the button (R1 d), never shows an error toast.
- Stale answers (a newer load of the same panel started) are dropped (R5 d).

## Discarded alternatives

- **A route `/admin/users/:id/activity`**: deep-linkable, but `/admin` is a query-param tabbed screen and
  every per-user action (edit, permissions) is a dialog; a route would need its own guard, chapter
  header and back navigation. Rejected for consistency and size.
- **Reusing `PlatformAuditEventsComponent` with a mode input**: it carries `scope=platform`, username/IP
  text filters and superadmin-only copy; parametrizing all of that would leak host-specific branches into
  it. A small panel that reuses the generic pieces (`AuditEventsListComponent`, `createRequestGate`,
  `platformDateRangeError`) is smaller and leaves P2 untouched.
- **Login events as an "Accesos" group inside "Actividad"** (the earlier draft): `actor_user_id` never
  matches a `LoginFailed`, so failed attempts against the user — the useful part of an access trail —
  could not be shown there. A tab filtered by `entity_type=access&entity_id` reaches both outcomes.
  Rejected; `LoginSucceeded` moves out of the Actividad options (S5).
- **Including unknown-username attempts and `LoginRateLimited` in "Accesos"** (e.g. by also querying
  `username=<username>`): those rows have `institution_id` NULL, so the institution-scoped endpoint never
  returns them, and widening it is a backend change the request forbids. Rejected (S6).
- **One shared filter bar for all tabs**: the event type lists differ per tab (R6), so a shared filter
  would hold an invalid value after switching. Rejected for per-tab filters (S4).
- **Hiding the button for course-scoped callers**: needs the caller's course scope, which no frontend
  state carries without a backend change (forbidden by the request). Covered by R9 a instead (S2).

## Visual direction

Written with the `frontend-design` skill loaded. The screen lives inside the existing "Cuaderno" system,
so no new palette or typeface is introduced: the distinctive element is the ledger-like list the shared
component already draws; everything added here stays quiet.

- **Palette (existing tokens only):** surfaces `var(--paper)`, `var(--paper-deep)` (hover); text
  `var(--ink)` (name), `var(--ink-soft)`, `var(--muted-strong)` (intro, meta), `var(--muted)`; lines
  `var(--border)`, `var(--border-soft)`; accent `var(--accent)` (role name, selected tab ink bar);
  errors `#b91c1c` (as in the platform view).
- **Type:** name `font-family:'Nunito',sans-serif; font-size:17px; font-weight:600; color:var(--ink)`;
  meta line `12px var(--muted-strong)` with the role in `var(--accent)` weight 600; tab intro `13px
  var(--muted-strong)`, max-width 560px.
- **Dialog layout:** close icon button absolute top-right (as `student-history-dialog`); header row
  `display:flex; gap:14px; align-items:center; padding:4px 36px 16px 0` with
  `<app-seal-avatar [size]="44" [initials]="(user.fullName || user.username)[0].toUpperCase()">`, then
  name over meta `@username` + role. Below, `mat-tab-group` styled like the student dialog
  (`background:var(--paper); border-radius:16px; border:1px solid var(--border); overflow:hidden`),
  tab body padding `20px 4px`. Content scrolls inside `mat-dialog-content` (`max-height:80vh`).
- **Tabs:** labels with an 18px icon + text: `history` "Actividad", `manage_history` "Cambios",
  `login` "Accesos". Access rows use the shared list's existing `audit-access` definition list
  (Usuario/Motivo/IP/Navegador); no new styles.
- **Panel:** intro line, filter row, range error line, then `app-audit-events-list`. Filter row is the
  platform view's: `display:flex; gap:12px; flex-wrap:wrap; align-items:center; margin-bottom:8px`;
  "Tipo de evento" 240px (`mat-select`, Actividad uses `mat-optgroup` per group), "Desde"/"Hasta" 170px
  datepickers with a clear (`close`) suffix button when set.
- **Breakpoints:** ≥1025px as above in a 760px dialog. ≤1024px filters become `flex:1 1 170px;
  width:auto`. ≤600px the dialog uses `maxWidth:96vw`, filters `flex:1 1 100%` (stacked), the header
  keeps avatar + text side by side and the meta line wraps.
- **Row button (admin):** `mat-icon-button`, icon `history`, `style="color:var(--muted-strong)"`,
  `title="Ver actividad"`, `[attr.aria-label]="'Ver actividad de ' + (u.fullName || u.username)"`,
  placed first in the action group (before Editar) in both desktop row and mobile card, and rendered
  for every row including the superadmin's (S12).
- **States:** hover/focus are Material's own for icon buttons, selects and tabs (visible focus ring kept,
  no overrides); selected tab = Material ink bar in accent; disabled "Cargar más" while loading (shared
  component). Loading/error/empty states come from `AuditEventsListComponent`.
- **Motion:** none added; only Material's tab ink-bar transition.
- **Copy (all new strings):**
  - Button title: `Ver actividad`; aria-label `Ver actividad de <nombre>`.
  - Tabs: `Actividad`, `Cambios`, `Accesos`.
  - Intro Actividad: `Lo que este usuario hizo en la institución, del más reciente al más antiguo.`
  - Intro Cambios: `Lo que se cambió en esta cuenta: datos, rol, cursos, módulos y plantillas de mensaje.`
  - Intro Accesos: `Los inicios de sesión de esta cuenta, exitosos y fallidos, con su motivo, IP y navegador.`
  - Filters: `Tipo de evento`, `Todos`, `Desde`, `Hasta`; aria-labels `Quitar la fecha desde`,
    `Quitar la fecha hasta`; groups `Faltas`, `Justificaciones`, `Citaciones`, `Matrículas y retiros`,
    `Usuarios`, `Datos` (no `Accesos` group).
  - Event labels: R6 a, R6 e (existing `ACCESS_EVENT_LABELS`), R7 b–c; failure reasons: existing
    `LOGIN_FAILURE_REASONS`. Field labels: `ENTITY_FIELD_LABELS.user` above; `Contraseña`, `Cambiada`.
  - Range error: `La fecha "Desde" no puede ser posterior a "Hasta".`
  - Errors and empty texts: R9, R10.
