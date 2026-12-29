# Design — Lista del curso with Presente/Falta/Atraso marks

Follows `docs/architecture.md`, `docs/conventions.md` and `docs/design-system.md`. Standalone, OnPush,
signals, tokens and `ds-*` classes only; no loose hex values.

## Files

| File | Change |
| ---- | ------ |
| `src/app/features/absences/absence-register-roster.component.ts` | **new** (~230 lines). The whole Lista del curso panel: Curso selector, date pill, header, search, rows, unsaved bar, confirm dialog. |
| `src/app/features/absences/absence-register.util.ts` | add pure helpers `unsavedMarksLabel`, `filterRoster` (no Angular imports). |
| `src/app/core/services/user-preferences.service.ts` | `load()` also stores `absenceRegisterCourseId`; new `setAbsenceRegisterCourse(id)`. Update the class comment (it says the course is never written). |
| `src/app/features/absences/absences.component.ts` | replace the `@if (registerMode() === 'roster')` block with `<app-absence-register-roster #roster …>`; guard `onRegisterModeChange`; drop the roster-only styles (`.reg-roster*`, `.reg-btn`, `.reg-course`) and any member left unused (`markedToday`, `openRangeForm` if no other caller — lint decides). `selCourse`, `enrollments`, `onFiltersChange` stay: Listado uses them (P1). |
| `tests/absence_register_roster.test.mjs` | **new** unit tests for the two helpers. |
| `e2e/mocked/absences-register.spec.ts` | new R1–R6/P1 cases; replace the 122 "Lista del curso = Manual roster restyled" cases this feature supersedes. |

Estimated production diff: ~330 lines.

## Signatures

```ts
// absence-register.util.ts
export type RosterMark = 'P' | 'F' | 'AT';

/** '' when nothing is marked; '1 falta sin guardar'; '2 faltas y 1 atraso sin guardar'; '1 atraso sin guardar'. */
export function unsavedMarksLabel(faltas: number, atrasos: number): string;

/** Enrollments whose normalizeName(fullName) contains every word of the query, in their given order;
 *  empty query -> all of them. */
export function filterRoster<T extends { fullName: string }>(list: readonly T[], query: string): T[];
```

```ts
// user-preferences.service.ts
readonly absenceRegisterCourseId: Signal<number | null>; // null until load settles or when none saved
async setAbsenceRegisterCourse(id: number): Promise<void>; // PUT { absenceRegisterCourseId: id } only
```

On PUT failure: `notify.error('No se pudo recordar el curso. Se usará solo en esta visita.')`; the local
value keeps the new id. `load()` failure leaves it `null` (no toast, like the mode).

```ts
// absence-register-roster.component.ts  (selector: app-absence-register-roster)
readonly courses = input.required<Course[]>();
readonly yearId = input<number | null>(null);
readonly course = signal<number | null>(null);      // initialised once from prefs (R1 a/b)
readonly date = signal<string>(today);               // 'YYYY-MM-DD'
readonly marks = signal<ReadonlyMap<number, 'F' | 'AT'>>(new Map()); // enrollmentId -> mark; absent = Presente
readonly unsavedCount = computed(() => ({ faltas, atrasos }));
readonly dayLoading = signal(false);                 // the day's absences are pending: marks disabled (R3 d)
hasUnsaved(): boolean;
/** Opens the confirm dialog when hasUnsaved(); resolves true when the caller may proceed.
 *  Also used by the bar's Descartar (R5 b/c): on true it clears `marks`, otherwise nothing changes. */
confirmDiscard(): Promise<boolean>;
```

Data: `GET /api/enrollments?course_id=&academic_year_id=` on course (or year) change;
`GET /api/absences?course_id=&date_from=d&date_to=d` on course or date change, used only to know which
enrollment already has F/AT that day (R3 c). Marks are cleared whenever the course, date or year changes.

Order and number (S8): the rows are the enrollments as the response brings them, never sorted or
renumbered; the number cell shows `rosterNumber` (`number | null`), empty when `null`.

Day's absences (R3 d/e): starting the request empties the previous day's rows and sets `dayLoading`, which
disables every mark button. An answer or failure whose course or date is no longer the current one is
ignored and leaves `dayLoading` as it is, like the date check of `loadDayAbsences` in
`absence-register-search.component.ts`.

## Reverting a cancelled change

`app-segmented.value` is a `model()` and `mat-select` keeps its own value, so after "Seguir marcando" the
control would show the new choice. Both are bound to view signals:

- Parent: `modeShown = linkedSignal(() => this.registerMode())`, bound `[value]="modeShown()"`. In
  `onRegisterModeChange(mode)`: if the roster is active and `!(await roster.confirmDiscard())`, call
  `modeShown.set(previous)`; otherwise `preferences.setAbsenceRegisterMode(mode)`.
- Roster: the mat-select binds `[value]="course()"` with `(selectionChange)`; on cancel, set the
  `MatSelect` reference's `value` back to `course()` (the signal never changed). Date: the datepicker
  input is bound to `date()`; on cancel, nothing is written, and the input is reset to `date()`.

The confirm dialog is the shared `ConfirmDialogComponent` (`shared/components/confirm-dialog`) opened with
`panelClass: 'ds-dialog'`, `title: '¿Descartar las marcas sin guardar?'`, `message: 'Tienes <label> en
<course name>.'` (label = `unsavedMarksLabel`), `confirmLabel: 'Descartar'`, `severity: 'warn'`; the cancel
button text must read "Seguir marcando" — if the shared dialog has no input for it, add an optional
`cancelLabel?: string` to `ConfirmDialogData` (default stays the current text).

## Error paths

- Enrollments request fails: text "No se pudo cargar la lista del curso." with a "Reintentar" `ds-btn--soft`.
- Absences-of-the-day request fails (R3 e): `notify.error(err?.error?.error ?? 'No se pudieron cargar las
  faltas del día')`, the same text as Buscar; `dayLoading` ends and the rows are all markable (a duplicate
  is handled by the save feature's conflict summary).
- Preferences PUT fails: R1 d.

## Discarded alternatives

- **Keep using the shared `selCourse`** (today's roster): rejected — it is the Listado filter and the
  `?course=` URL value, so remembering the roster course would move Listado too (S4, P1), and every change
  re-runs `onFiltersChange`, which reloads Listado absences.
- **Disabled Guardar in the bar**: rejected (S1) — a primary button that never works reads as a bug; the
  batch-save feature adds a working one in the same place.
- **A `canDeactivate` guard for the route and `beforeunload`**: rejected for this feature (S6) — the
  request names course and mode only; feature 134 `absences_register_roster_leave_guard` adds it later
  without changing this design.

## Visual direction

Written by hand from the approved mockup (`progress/explore_absences_register_mockup/CLista.dc.html`,
`CListaMovil.dc.html`) and `docs/design-system.md`; the frontend-design skill was not loaded because the
visual is already approved.

**Panel row (above the card)**, after the mode selector: Curso selector, date pill, remember hint.
- Curso: `mat-select` in `ds-field`, leading `class` icon (`material-symbols-rounded`, `aria-hidden`),
  `aria-label="Curso"`, width 220px desktop, full width mobile. Placeholder "Elige un curso".
- Date: same pill as Buscar (`ds-context-pill` with `event` icon + label + `expand_more`), opening the
  `mat-datepicker`, `[max]` = today, `aria-label="Fecha"`. Mobile label is just "Hoy" when today.
- Hint: `bookmark` icon + "Se recuerda para la próxima vez", 13px `text-muted`; hidden below 768px.

**Card** `ds-card`, padding 20px 16px 8px.
- Header row: 15px `text-muted` with the count in `text-ink font-semibold` ("14 estudiantes.") then the
  sentence; right side `ds-search` 260px wide (full width under the text on mobile), placeholder
  "Buscar en la lista", `aria-label="Buscar en la lista del curso"`. While searching the count reads
  "**1** de 14".
- Row (`<ul>`/`<li>`): grid `36px 1fr auto` desktop, gap 12px, padding 8px 12px, `border-top` in
  `--color-line`. Number (`rosterNumber`) 14px `text-muted` right-aligned, tabular-nums; name 15px weight 500, truncates.
  No row menu (`more_horiz` is not part of this feature).
- Mark control: `role="group"` `aria-label="Asistencia de <name>"`, container `bg-fill` pill padding 3px
  gap 2px; three `<button type="button" aria-pressed>` 14px, min-width 92px, min-height 40px desktop / 44px
  mobile, radius 999px.
  - Not pressed: transparent, `text-muted`; hover `text-ink`.
  - Presente pressed: `bg-card text-ink font-semibold` + `shadow-card`.
  - Falta pressed: `bg-f-soft text-f-ink font-semibold` + `box-shadow: inset 0 0 0 1.5px var(--color-f)`.
  - Atraso pressed: `bg-at-soft text-at-ink font-semibold` + `box-shadow: inset 0 0 0 1.5px var(--color-at)`.
  - Disabled (day's absences pending, R3 d): native `disabled` on the three buttons, 50% opacity, no hover;
    Presente keeps its pressed look.
  - Focus: the design-system ring (3px `acc`, offset 2px).
- Already saved (R3 c): instead of the group, `ds-type-mark ds-type-mark--f|--at` with the `markedLabel` text.
- Mobile (<768px): row becomes two lines: number + name, then the group stretched to full width with three
  equal buttons.

**Unsaved bar**: sticky at the bottom of the panel (`position: sticky; bottom: 16px`), pill radius 999px,
padding 12px 12px 12px 22px, background `--color-ink`, text `--color-bg` (inverted like the chart tooltip,
works in both themes), shadow `0 8px 24px` using `--color-scrim`. Text 15px weight 500, `aria-live="polite"`.
"Descartar": `ds-btn ds-btn--ghost` with text `--color-bg` at 0.8 opacity. Mobile: full width, 16px side
margin. Motion: the bar fades in (120ms opacity), reduced to 0.01ms under `prefers-reduced-motion`; the only
animation of the feature.

**Copy** (every new string):
- "Elige un curso" (select placeholder); "Elige un curso para ver su lista."; "Cargando estudiantes…"
- "Se recuerda para la próxima vez"
- "<N> estudiantes." + " Todos cuentan como presentes hasta que marques otra cosa." / "<k> de <N>"
- "Presente", "Falta", "Atraso"; `Ningún estudiante coincide con "<q>"`
- `unsavedMarksLabel` output, which already ends in "sin guardar"; "Descartar"
- Dialog: "¿Descartar las marcas sin guardar?", "Tienes <label> en <curso>.", "Seguir marcando", "Descartar"
- "No se pudo recordar el curso. Se usará solo en esta visita."; "No se pudo cargar la lista del curso.";
  "Reintentar"; "No se pudieron cargar las faltas del día"
