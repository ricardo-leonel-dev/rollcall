# Design — Registrar faltas: motivo, WhatsApp and "Avisado" after marking

Conventions: `docs/architecture.md` (standalone + OnPush, signals, `inject()`, `await
firstValueFrom(...)` in `try/catch`, errors through `NotificationService`), `docs/conventions.md`
(inline template/styles, import order) and `docs/design-system.md` (tokens, `ds-*`). Never copy a hex
value from the mockup boards. Builds on feature 122's `absence-register-search.component.ts` and
`absence-register.util.ts` (read them first).

## Files to touch

| File | Change | Est. lines |
| ---- | ------ | ---------- |
| `src/app/core/models/index.ts` | `Absence` gains `notifiedAt`, `notifiedByUserId`, `notifiedByName` (all `… \| null`) | +3 |
| `src/app/shared/utils/template.util.ts` | `PLACEHOLDER_SAMPLES.motivo = 'Cita médica'` (R7) | +1 |
| `src/app/features/absences/absence-notice.util.ts` | New, pure: `absenceMessageVars`, `dayCountLabel`, `groupByCourse` (R3, R5) | +50 |
| `src/app/features/absences/absence-notice.service.ts` | New, root: popup-safe WhatsApp open + `setNotified` (R3, R4) — the helper part 3 reuses | +70 |
| `src/app/features/absences/absence-register-search.component.ts` | Card: motivo, guardian line, Enviar WhatsApp / Ahora no / Avisado; real row after create; mounts the list (R1, R2, R5 f–h) | ~+120 |
| `src/app/features/absences/absence-register-today.component.ts` | New: "Anotadas hoy" (R5, R6, R8) | +150 |
| `src/app/features/absences/absences.component.ts` | `notifyGuardian` delegates to the service and passes notes (R3 e, i; P2) | ~+8 / −25 |
| `tests/absence_notice.test.mjs` | New: `node --test` of the pure util | tests |
| `e2e/mocked/absences-register.spec.ts` | R1–R6, R8, P1 cases added to the existing file | tests |
| `e2e/mocked/absences.spec.ts` | R3 e, i and P2 (Listado button, range toast) | tests |
| `e2e/mocked/profile-templates.spec.ts` | New: R7 | tests |

Estimated production diff ≈ 400 lines, at the review budget (S1). "Anotadas hoy" is its own component
because the search component is already 518 lines; the card stays in the search component because it
shares the mark/undo state.

## Pure helpers (`absence-notice.util.ts`)

No imports (Node type stripping, like `absence-register.util.ts`).

```ts
export const MOTIVO_EMPTY = 'sin motivo indicado';
export const MOTIVO_CHIPS = ['Cita médica', 'Enfermedad', 'Calamidad doméstica', 'Transporte'] as const;
export const MOTIVO_MAX = 120;

export function absenceMessageVars(a: {
  studentName: string; date: string; type: 'F' | 'AT'; course: string; notes: string | null;
}): Record<'nombre' | 'fecha' | 'tipo' | 'curso' | 'motivo', string>;
  // tipo 'una falta' | 'un atraso'; motivo = notes?.trim() || MOTIVO_EMPTY; fecha passed through
export function normalizeMotivo(text: string): string | null;  // trim, cut to MOTIVO_MAX, '' -> null
export function dayCountLabel(f: number, at: number): string;
  // '5 faltas y 2 atrasos' | '1 falta' | '1 atraso' | '1 falta y 1 atraso' | '' when both 0
export function groupByCourse<T extends { course: string; studentName: string }>(
  rows: readonly T[],
): { course: string; rows: T[] }[];
  // courses localeCompare('es', { numeric: true }); rows by studentName localeCompare('es')
```

## Notice service (`AbsenceNoticeService`, `providedIn: 'root'`)

```ts
export interface NoticeTarget {
  absenceId: number | null; whatsappLink: string; studentName: string; date: string;
  type: 'F' | 'AT'; course: string; notes: string | null; isJustified?: boolean;
}
export interface NotifiedState {
  notifiedAt: string | null; notifiedByUserId: number | null; notifiedByName: string | null;
}

openWhatsapp(t: NoticeTarget): Promise<void>;          // never marks
setNotified(absenceId: number, notified: boolean): Promise<NotifiedState>; // throws on HTTP error
```

- `openWhatsapp` is the body of today's `absences.component.ts#notifyGuardian`, moved here unchanged
  except that vars come from `absenceMessageVars` (adds `motivo`): justified → `window.open(link)`;
  catalog loaded → `window.open(url)` synchronously; otherwise reserve `window.open('', '_blank')` in the
  click, `await templateService.ensureLoaded()`, then set `reserved.location.href` (R3 h). The
  synchronous part must run before any `await`, so callers call it first in their click handler.
- `setNotified` only does the PUT and maps the answer; it does not toast. Callers own the optimistic
  state and the revert (R4), so the card and the list can share one state.
- The parent's `notifyGuardian(link, name, date, type, course, isJustified?, notes?)` becomes a one-line
  delegation; its callers pass `a.notes` (Listado row), `f.notes` (range toast), and the range notes /
  `null` (conflict dialog). No marking from there (S13, P2).

## Shared day state

`AbsenceRegisterSearchComponent.dayAbsences` (already loaded per year/date) stays the single source;
"Anotadas hoy" receives it as an input and emits intents:

```ts
// absence-register-today.component.ts, selector app-absence-register-today
readonly absences = input.required<Absence[]>();
readonly date = input.required<string>();
readonly today = input.required<string>();
readonly loadError = input(false);
readonly busyIds = input<ReadonlySet<number>>(new Set());
readonly avisar = output<Absence>();                        // WhatsApp + mark
readonly setNotified = output<{ absence: Absence; notified: boolean }>(); // menu
readonly retry = output<void>();
```

In the search component:

- `readAbsenceId` becomes `readCreatedRow(...) : Promise<Absence | null>`; on success the synthetic row
  from `addLocal` is replaced by the server row (has `whatsappLink`, `notes`, `notifiedAt`) (R5 f). The
  synthetic row (negative id) never shows notice controls.
- `loadDayAbsences` records `dayLoadError` (signal) in addition to today's toast, for R5 i.
- `notice(absence, notified)`: if `busyIds` has the id, return; patch `dayAbsences` optimistically
  (`notifiedAt: notified ? new Date().toISOString() : null`, name cleared on unmark), add to `busyIds`,
  `await notice.setNotified`, write the answer into the row; on error restore the previous three fields
  and toast `err?.error?.error ?? (notified ? 'No se pudo marcar como avisado.' : 'No se pudo quitar el
  aviso.')`; finally remove from `busyIds` (R4 a–f).
- `onAvisar(a)`: `notice.openWhatsapp({...a, absenceId: a.id})` first (synchronous popup), then
  `notice(a, true)` (R6 b, R3 d, g).
- The card's state reads from the row: `cardRow = computed(() => dayAbsences().find(r => r.id ===
  card()?.absenceId))`; "Avisado" on the card is `cardRow()?.notifiedAt != null`, so card and list can
  never disagree (R4 g).

## Card changes

`RegisterCard` gains `motivo: string` (field text). Signals: `motivoTimer` (pending `setTimeout` id),
`motivoSaving`.

- Motivo (R1): `<input class="ds-input" maxlength="120" aria-label="Motivo (opcional)">` + chip
  buttons with `aria-pressed`. `(input)` → set `motivo`, restart the 800 ms timer. Chip → set text (or
  clear when already pressed), `flushMotivo()` at once. `flushMotivo()` cancels the timer and, when
  `normalizeMotivo(text)` differs from the last saved value, sends `PUT /api/absences/<id>` `{ notes }`
  and patches the row's `notes` on success (R5 h); error toast `err?.error?.error ?? 'No se pudo guardar
  el motivo.'`. Called before the card is cleared or replaced (next mark, close, Ahora no, date/mode
  change through the existing `active` effect) and by "Enviar WhatsApp" (R1 e–f, R3 c). Shown only when
  `absenceId !== null` (R1 h).
- Guardian line and buttons (R2): from `card().enrollment.whatsappLink` / `guardianName`.
  "Enviar WhatsApp": `notice.openWhatsapp({... notes: normalizeMotivo(motivo) })` first, then
  `flushMotivo()`, then `notice(row, true)` when the id is known, else close the card (R2 e–f).
  "Ahora no": `flushMotivo()` then clear the card.
- Deshacer, the id read and the replace/close rules are unchanged (P1), apart from flushing the motivo
  first. A Deshacer while a motivo PUT is in flight is fine: the DELETE wins and the PUT's 404 is toasted
  only if the card still shows that absence (check `card()?.absenceId` before toasting).

## Error paths

| Where | Failure | Behavior |
| ----- | ------- | -------- |
| motivo PUT | any | error toast; text kept; row notes unchanged |
| notified PUT | 403/404/409/5xx | revert row; toast backend `error` or the R4 e text |
| created-row read | any | card without id: no motivo, WhatsApp without marking (S5) |
| day GET | any | list error with Reintentar (plus 122's toast) |
| catalog | not loaded | reserved tab + retry + fallback text (unchanged logic) |
| popup blocked | `window.open` returns null after retry | second `window.open(url)` as today |

## Discarded alternatives

- **"Anotadas hoy" as a separate follow-up feature.** Rejected (S1): Ricardo's unmark decision lives in
  its row menu, and without it a dismissed card ("Ahora no") leaves no way to send later from this
  screen. The rule count (8) fits the limit.
- **Mark Avisado only after the server answers.** Rejected: the chat opens in the same click, so a
  waiting state would show "Avisar" next to an open WhatsApp tab; optimistic with revert matches what the
  user did, and the PUT is idempotent (backend R4 c–d).
- **Save the motivo with the POST that creates the absence.** Rejected: Buscar saves at the click, before
  any motivo exists (122 R6); a second request after the choice is the only way to keep "se guarda al
  instante".
- **Mark Avisado from the Listado button too.** Rejected for now (S13): the Listado is redesigned in 83,
  and the decision names this screen's buttons.
- **Keep `notifyGuardian` in the parent and copy it into the search component.** Rejected: a third copy
  of the popup-safe logic (citations has another); part 3 needs it too, so it moves to a service.

## Visual direction

Written with the `frontend-design` skill loaded. The approved boards (`C`, `CMotivo`, `CMovil`,
`CMotivoMovil` in `progress/explore_absences_register_mockup/`) and `docs/design-system.md` pin the
direction. The search field stays the memorable element (122); the card is the one place of action
(one primary button), and "Anotadas hoy" is a quiet ledger: no colored backgrounds per row, only the
type mark and the notice state carry color.

### Palette (tokens only)

| Element | Classes / tokens |
| ------- | ---------------- |
| Card (desktop) | 122's `ds-card reg-card`; body text `text-muted text-[15px]` |
| Card (mobile) | 122's inverted `bg-ink text-bg`; guardian line `text-bg` at `opacity: .8`; chips on it `background: color-mix(in srgb, var(--color-bg) 14%, transparent); color: var(--color-bg)`; pressed chip `bg-acc-soft text-acc-ink`; motivo field `bg-card text-ink` |
| Motivo label | `ds-label` (14px/600 `muted`) |
| Motivo field | `ds-input` (52px tall in every viewport) |
| Chip | `ds-btn ds-btn--soft` sized 36px desktop / 44px mobile, `rounded-full`, 14px/500; pressed `bg-acc-soft text-acc-ink font-semibold` + `check` icon |
| Help line | `text-muted text-sm` |
| Enviar WhatsApp | `ds-btn ds-btn--primary` with `app-whatsapp-icon` 18px (icon inherits `currentColor`) |
| Ahora no | `ds-btn ds-btn--ghost` |
| Deshacer | unchanged from 122 |
| Avisado (card and row) | `text-good font-semibold text-sm` + `done_all` icon |
| Anotadas hoy surface | `ds-card` (`bg-card`, radius 22px, `shadow`), padding 20px 24px |
| Title / count | `text-ink text-[17px] font-semibold` / `text-muted text-sm` |
| Course heading | `text-muted text-[13px] font-semibold`, sentence case as stored (no uppercase), 16px top margin |
| Row | `py-2.5`, separated by `border-t border-line` within a course; name `text-ink text-[15px] font-medium`; motivo `text-muted text-sm` |
| Avisar | `ds-btn ds-btn--soft` 36px desktop / 44px mobile, `chat` icon |
| Sin número | `text-muted text-sm` |
| Menu button | `ds-icon-btn ds-icon-btn--sm` (`more_vert`), `mat-menu` with the existing menu styling |
| List error | `bg-err-bg text-err-ink rounded-[14px] p-4` + `ds-btn ds-btn--soft` Reintentar |

No `#hex`, `rgb()` or Material palette colors in new styles. If `color-mix` on the mobile card reads
too faint in a contrast check (AA 4.5:1 for chip text), use `bg-fill text-ink` chips inside the inverted
card instead and note it in the impl notes.

### Type

IBM Plex Sans (global). Card title 16px/600 (122), guardian line 15px/400, chips 14px, list title
17px/600, rows 15px/500, secondary 13–14px. Sentence case throughout; no uppercase labels.

### Layout

Desktop ≥ 1280px viewport: two columns inside the Registrar panel, `display: grid;
grid-template-columns: minmax(0, 760px) minmax(360px, 460px); gap: 24px; align-items: start`. Left:
everything of 122 plus the card; right: "Anotadas hoy", `position: sticky; top: 16px`.

```
[Buscar | Lista]  [Hoy, martes 8 de diciembre ▾]
┌ search ────────────────────────────┐   ┌ Anotadas hoy ─────────────────┐
└────────────────────────────────────┘   │ 5 faltas y 2 atrasos          │
┌ results ───────────────────────────┐   │ 8vo A                         │
└────────────────────────────────────┘   │ Naula Pintado Kevin           │
┌ card ──────────────────────────────┐   │ ■ Falta        ✓✓ Avisado  ⋮  │
│ ✔ Falta anotada a Morales…, 10mo B │   │ Quizhpi Ortega Daniela        │
│ Motivo (opcional)                  │   │ Cita médica                   │
│ [__________________]               │   │ ■ Falta        [💬 Avisar] ⋮  │
│ (Cita médica)(Enfermedad)(…)       │   │ 10mo B …                      │
│ El motivo se guarda solo…          │   └───────────────────────────────┘
│ Se abrirá WhatsApp con tu mensaje… │
│ [WhatsApp Enviar WhatsApp] Ahora no            Deshacer │
└────────────────────────────────────┘
```

Card body order: title row (icon, title), motivo block, guardian line, action row (primary + Ahora no
left, Deshacer right). Row of "Anotadas hoy": name and motivo stacked left; type mark, notice state and
menu right, in one line on desktop.

Tablet 768–1279px and mobile: one column; "Anotadas hoy" after the results, full width. Mobile < 768px:
card stays fixed at the bottom (122) and grows with the motivo block; it caps at `max-height: 60vh` with
`overflow-y: auto`; the results/list get `padding-bottom` equal to the card's measured height (use a
`ResizeObserver` on the card, not 122's fixed 96px), so no row is hidden (R8 f). Mobile list header
reads `Anotadas hoy` with the total as a `ds-chip` (`7`), the count line hidden; rows put the type mark
under the name and keep notice state + menu at the right.

### Interaction states

- Hover (pointer): chips and Avisar darken through `ds-btn`; rows have no hover (they are not
  clickable).
- Focus: design-system ring on chips, field, buttons and the menu button.
- Selected: pressed chip as above, `aria-pressed="true"`.
- Disabled: notice controls of a row with a PUT in flight (`disabled`, 50% opacity); "Enviar WhatsApp"
  while the card's notified PUT runs.
- Optimistic Avisado shows immediately; a revert simply swaps back (no animation).

### Motion

One, inherited: the card's 120ms entrance (122). The motivo block is part of the card from the start,
so nothing new animates. `prefers-reduced-motion` already drops it.

### UI copy (every new string)

| Where | Text |
| ----- | ---- |
| Motivo label / field | `Motivo (opcional)` / placeholder `Escribe o elige un motivo` |
| Chips | `Cita médica`, `Enfermedad`, `Calamidad doméstica`, `Transporte` |
| Motivo help | `El motivo se guarda solo al escribirlo o elegirlo. Si buscas a otro estudiante, la falta queda sin motivo.` |
| Motivo error | backend `error` or `No se pudo guardar el motivo.` |
| Guardian line | `Se abrirá WhatsApp con tu mensaje para <nombre>, su representante. Lo puedes revisar antes de enviarlo.` / `Se abrirá WhatsApp con tu mensaje para su representante. Lo puedes revisar antes de enviarlo.` |
| No number | `Sin número de representante.` (card) / `Sin número` (row) |
| Card buttons | `Enviar WhatsApp`, `Ahora no` |
| Avisado | `Avisado`; accessible name `Avisado por <nombre>` when known |
| Avisar | `Avisar`; `aria-label` `Avisar a la representación de <nombre>` |
| Row menu | `aria-label` `Más acciones para <nombre>`; items `Marcar como avisado`, `Quitar avisado` |
| Notified errors | backend `error` or `No se pudo marcar como avisado.` / `No se pudo quitar el aviso.` |
| List title | `Anotadas hoy` / `Anotadas el 7 de diciembre` |
| Count | `5 faltas y 2 atrasos`, `1 falta`, `1 atraso`, `1 falta y 1 atraso` |
| Empty | `Todavía no hay faltas ni atrasos anotados hoy. Busca un estudiante para anotar el primero.` / `…anotados el 7 de diciembre. Busca …` |
| List error | `No se pudieron cargar las faltas del día.` / `Reintentar` |
| Perfil sample | `{{motivo}}` → `Cita médica` |
| Message fallback | `sin motivo indicado` |

## Test approach

- `tests/absence_notice.test.mjs` (`node --test`): table-driven over `absenceMessageVars`,
  `normalizeMotivo`, `dayCountLabel`, `groupByCourse`.
- e2e mocked (Playwright, projects `mocked` and `mocked-tablet`): every `/api` call mocked; requests
  asserted through `api.calls` (method, path, exact body). `window.open` is replaced with
  `page.addInitScript` by a stub that records the URLs (and returns a fake window with a writable
  `location.href` for the reserved-tab path), so R3 asserts the decoded `text` param, not DOM. Mock the
  catalog `GET /api/notification-templates` with the R3 test template; for R3 h fail the first catalog GET
  and answer the retry. Clock pinned to `2026-12-08T10:00:00` as in 122; debounce cases advance with
  `page.clock` (install the clock in those tests) instead of sleeping. Colors (R8 a–d) compared against
  the computed token values in the same page, light and dark, as 122 R9 does.
- No test reads the text of `src/`, `package.json` or a lockfile.
