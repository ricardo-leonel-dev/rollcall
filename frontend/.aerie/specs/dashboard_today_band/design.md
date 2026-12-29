# Design — dashboard_today_band (feature 108)

Conventions: `docs/architecture.md` (layers, signals, `firstValueFrom`, no cross-feature imports),
`docs/conventions.md` (inline template/styles, import order), `docs/design-system.md` (tokens, `ds-*`, 44px
targets). Builds on feature 107 (`specs/redesign_dashboard_layout/`): same files, same pure-function split.

## Files

| File | Change |
| ---- | ------ |
| `src/app/features/dashboard/dashboard-view.ts` | Add the band's pure functions below (no Angular, type-only imports). |
| `src/app/features/dashboard/dashboard.component.ts` | Band section in the template, its signals, `loadToday()`, shared permissions load, register link. |
| `tests/dashboard_view.test.mjs` | Unit tests of the new functions. |
| `e2e/mocked/dashboard.spec.ts` | Band tests; update the feature 107 test "no aparece la banda Hoy…" (it asserted the band is absent: keep its trends/export/photo/voice checks, drop the two band lines); make the summary mock answer by query so the band and the period can return different data. |

No backend change, no new design-system token or rule, no change in `src/app/features/absences/` (it already reads
`tab` and `course` from the URL: `resolveAbsencesTab`, round-trip restore in `ngOnInit`).

## `dashboard-view.ts` signatures

```ts
export interface TodayChip { course: string; counts: string; spoken: string }

// "Hoy, miércoles 9 de diciembre" (lowercase Spanish weekday, no year).                       R1 a, i
export function todayHeading(today: string): string;

// R1 b–h, j. courseName = name of the dashboard's selected course, or null for Todos los cursos.
// Counts go through the same `count()` coercion as normalizeSummary (strings → numbers).
export function todayHeadline(summary: DashboardSummary, courseName: string | null): string;

// R2 a–f. Rows from byCourse; zero parts omitted ("2 F", "1 F, 1 AT", "2 AT");
// spoken "8vo B: 1 falta, 1 atraso"; order F desc, AT desc, name asc.
export function todayChips(byCourse: DashboardSummary['byCourse']): TodayChip[];

// R5 f, g. { tab: 'manual' } plus course when set.
export function registerQueryParams(courseId: number | null): Record<string, string>;

// R5 a–e. Superadmin → true without rows; otherwise module access AND absences.canCreate; rows null → false.
export function canRegisterAbsences(
  rows: readonly EffectivePermission[] | null,
  isSuperAdmin: boolean,
  canAccessAbsencesModule: boolean,
): boolean;
```

`canRegisterAbsences` uses `resolveResourcePermissions` from `shared/utils/permission.util.ts` (pure, importable).

## Component data flow

- New signals: `todaySummary = signal<DashboardSummary | null>(null)`, `todayLoading`, `todayError`,
  `registerAllowed = signal(false)`; computed `todayHeadingText`, `todayHeadlineText` (uses `courseLabel()` only
  when `courseId() !== null`), `todayChipList`, `registerParams`.
- `loadToday()`: own counter `todayRequestId` (same stale guard as `loadSummary`); query
  `academic_year_id` (if any), `course_id` (if any), `date_from=<today>`, `date_to=<today>`; on success
  `normalizeSummary`; on error set `todayError`, **no** `notify.error`.
- Order of requests: `ngOnInit` and `pickCourse` call `void this.loadToday()` **before** `loadSummary()`, so the
  period request is always the last summary request issued (keeps the 107 e2e helper `summaryParams` = last call
  valid). `pickRange`, `onCustomFrom/To` and `clearSummary` do not touch the band.
- Permissions: replace `loadCiteGate()` with `loadPermissions()`: one `GET /api/permissions/me` (skipped for
  superadmin), then sets `citeAllowed` (unchanged rule) and `registerAllowed =
  canRegisterAbsences(rows, isSuperAdmin, auth.canAccessModule('absences'))`.
- Register action: `<a class="ds-btn ds-btn--primary" routerLink="/inspectors/absences" [queryParams]="registerParams()">`
  (a link, because it only navigates; add `RouterLink` to the component imports).

## Error paths

| Situation | Behavior |
| --------- | -------- |
| Band request fails | `todayError` → band shows error text + "Reintentar" (`ds-btn ds-btn--soft`, calls `loadToday()`); no toast. |
| Band response arrives after a newer course change | ignored by `todayRequestId`. |
| `/api/permissions/me` fails | `rows = null` → no "Citar", no "Registrar inasistencias", no toast (as 107). |
| No academic year selected | request sent without `academic_year_id` (same as the period request). |

## Discarded alternatives

- **Derive the band from the period summary when the range is "Hoy"** (one request instead of two): rejected; it
  couples the band's loading/error to the period card for one case and adds a branch for little saving (S8).
- **A new backend endpoint for "today"** (per D4): rejected; the existing summary already returns totals and
  per-course F/AT for a one-day range.
- **Login brand-panel tokens for the band** (split rule 15 as written): rejected by Ricardo (D1); the accent-soft
  band stays within the existing token set and needs no design-system amendment.
- **Toast on band error**: rejected; when the API is down the period summary already toasts.
- **Clickable chips that filter the dashboard by course**: not in the mockup, and `byCourse` carries no course id.

## Coverage granularity

Unit tests cover the text and order rules (R1, R2, R5 params/gate). The mocked e2e covers request params (R3),
states (R4), visibility and navigation (R5), computed colors and contrast (R6) and layout (R7). P1 shares the
existing per-role absence test; P2 is covered by the existing 107 tests staying green with the band's request in
place.

## Visual direction

Written with the `frontend-design` skill loaded. The direction is fixed by the approved mockup and D1: one quiet,
tinted band that reads as "today" before the period cards. The band's single loud element is the headline sentence;
no icons besides the button's `add`, no motion.

### Palette (`var(--color-*)` only)

| Part | Style |
| ---- | ----- |
| Band `section` | `background: var(--color-acc-soft); color: var(--color-ink); border-radius: 24px;` no shadow, no border |
| Date line | `color: var(--color-acc-ink)` |
| Headline | `color: var(--color-ink)` |
| Chip | `background: color-mix(in srgb, var(--color-acc) 12%, var(--color-acc-soft)); border-radius: 999px;` name in `var(--color-ink)`, counts in `var(--color-acc-ink)` |
| Button | `ds-btn ds-btn--primary` (`acc` / `on_acc`, 44px); icon `add` in a `material-symbols-rounded` span, `aria-hidden="true"` |
| Error text | `var(--color-ink)`; "Reintentar" `ds-btn ds-btn--soft` |
| Focus | design-system ring (3px `acc`, 2px offset); visible on `acc_soft` |

The chip mix is opaque on purpose (computed contrast is measurable). If measured contrast of `acc_ink` on the chip
falls under 4.5:1 in either theme, lower the mix to 8% rather than adding a token. Never copy the board hex values
(`#2E5BD8`, `rgba(255,255,255,.16)`, `#D6E0FA`): they belong to the rejected brand-panel option.

### Type

- Date line: 15px, weight 400, line-height 1.4.
- Headline: `<p>` 30px desktop / 24px mobile, weight 600, `letter-spacing: -0.02em`, line-height 1.2. Not a heading
  (the screen's h1 is the greeting; the region is named by `aria-label="Hoy"`).
- Chip: 14px, `white-space: nowrap`, padding 6px 12px, gap 8px between name and counts.
- Loading / error text: 15px.

### Layout

- `<section aria-label="Hoy">`, flex column, gap 18px, padding 28px 32px (≥ 768px) / 22px 20px (< 768px).
- Top row ≥ 768px: flex, `justify-content: space-between; align-items: flex-start; gap: 24px` — left column (date,
  headline, gap 6px), right the button. < 768px: column, gap 16px, button `w-full`.
- Chips: `<ul>` with `list-style: none`, flex wrap, gap 8px; each `<li>` shows `<span>name</span><span
  aria-hidden="true">counts</span>` plus a visually hidden span with `spoken` (use the existing `sr-only` utility).
- Position in the template: right after the header/filters block, before the period loading/error/cards block; it
  renders regardless of `loading()` / `loadError()` / incomplete custom range.

### States

- Loading: date line + "Cargando el día…", section `aria-busy="true"`, chips absent.
- Error: date line + "No se pudo cargar el día de hoy." + "Reintentar".
- Empty: headline text per R1 f/h, no `<ul>`.
- Button hover/focus/disabled: from `ds-btn` (no custom states). Chips have no hover (not interactive).

### Motion

None.

### UI copy (every new string)

- "Hoy" (region name)
- "Hoy, <weekday> <d> de <month>" — weekdays domingo, lunes, martes, miércoles, jueves, viernes, sábado
- "<n> falta(s) y <m> atraso(s) en <k> curso(s)" / "… en <course>" with zero parts omitted
- "Sin faltas ni atrasos registrados hoy." / "Sin faltas ni atrasos registrados hoy en <course>."
- Chip counts "<n> F", "<m> AT", "<n> F, <m> AT"; spoken "<course>: <n> falta(s), <m> atraso(s)"
- "Registrar inasistencias"
- "Cargando el día…"
- "No se pudo cargar el día de hoy."
- "Reintentar"
