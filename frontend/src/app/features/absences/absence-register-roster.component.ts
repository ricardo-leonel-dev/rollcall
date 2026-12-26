import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatDatepickerInput, MatDatepickerModule } from '@angular/material/datepicker';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { firstValueFrom } from 'rxjs';
import { Absence, Course, Enrollment } from '../../core/models/index';
import { NotificationService } from '../../core/services/notification.service';
import { UserPreferencesService } from '../../core/services/user-preferences.service';
import { dateToDateString } from '../../shared/utils/date.util';
import {
  RosterMark,
  dayMonthLabel,
  filterRoster,
  markedLabel,
  registerDateLabel,
  unsavedMarksLabel,
} from './absence-register.util';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-absence-register-roster',
  imports: [FormsModule, MatDatepickerModule, MatFormFieldModule, MatSelectModule],
  styles: [
    `
      :host {
        display: block;
      }
      .reg-roster {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .reg-top {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .reg-body {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      /* From 768px the host, the roster and its top row dissolve into the parent
         .reg-panel row: Curso, the date and the hint become items of that same row,
         and the card and the bar sit on the next full line, capped at 760px. */
      @media (min-width: 768px) {
        :host,
        .reg-roster,
        .reg-top {
          display: contents;
        }
        .reg-body {
          flex: 0 0 100%;
          width: 100%;
          max-width: 760px;
        }
      }
      .reg-course {
        width: 220px;
      }
      .reg-hint {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 13px;
        color: var(--color-muted);
      }
      .reg-hint .material-symbols-rounded {
        font-size: 16px;
      }
      .reg-pill-short {
        display: none;
      }
      .reg-card {
        padding: 20px 16px 8px;
      }
      .reg-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 0 12px 12px;
      }
      .reg-count {
        margin: 0;
        font-size: 15px;
      }
      .reg-search {
        flex: none;
        width: 260px;
      }
      .reg-rows {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .reg-row {
        display: grid;
        grid-template-columns: 36px 1fr auto;
        align-items: center;
        gap: 12px;
        padding: 8px 12px;
        border-top: 1px solid var(--color-line);
      }
      .reg-num {
        font-size: 14px;
        color: var(--color-muted);
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
      .reg-name {
        overflow: hidden;
        font-size: 15px;
        font-weight: 500;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .reg-marks {
        display: inline-flex;
        gap: 2px;
        padding: 3px;
        border-radius: 999px;
        background: var(--color-fill);
      }
      .reg-mark {
        min-width: 92px;
        min-height: 40px;
        padding: 0 12px;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-muted);
        font: inherit;
        font-size: 14px;
        cursor: pointer;
      }
      .reg-mark[aria-pressed='false']:not(:disabled):hover {
        color: var(--color-ink);
      }
      .reg-mark--p {
        background: var(--color-card);
        color: var(--color-ink);
        font-weight: 600;
        box-shadow: var(--shadow-card);
      }
      .reg-mark--f {
        background: var(--color-f-soft);
        color: var(--color-f-ink);
        font-weight: 600;
        box-shadow: inset 0 0 0 1.5px var(--color-f);
      }
      .reg-mark--at {
        background: var(--color-at-soft);
        color: var(--color-at-ink);
        font-weight: 600;
        box-shadow: inset 0 0 0 1.5px var(--color-at);
      }
      .reg-mark:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .reg-mark:focus-visible {
        outline: 3px solid var(--color-acc);
        outline-offset: 2px;
      }
      .reg-bar {
        position: sticky;
        bottom: 16px;
        z-index: 20;
        box-sizing: border-box;
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 12px 12px 22px;
        border-radius: 999px;
        background: var(--color-ink);
        color: var(--color-bg);
        box-shadow: 0 8px 24px var(--color-scrim);
        animation: reg-bar-in 120ms ease-out;
      }
      .reg-bar-text {
        font-size: 15px;
        font-weight: 500;
      }
      .reg-bar-btn {
        color: var(--color-bg);
        opacity: 0.8;
      }
      /* The ghost hover paints --color-fill, which would erase the label on the dark bar. */
      .reg-bar .reg-bar-btn:not(:disabled, [aria-disabled='true']):hover {
        background: transparent;
        color: var(--color-bg);
        opacity: 1;
      }
      @keyframes reg-bar-in {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .reg-bar {
          animation-duration: 0.01ms;
        }
      }
      @media (max-width: 767px) {
        /* The bar is fixed on mobile, so the list needs room to scroll clear of it. */
        .reg-body--bar {
          padding-bottom: 88px;
        }
        .reg-course {
          width: 100%;
        }
        .reg-hint {
          display: none;
        }
        .reg-pill-full {
          display: none;
        }
        .reg-pill-short {
          display: inline;
        }
        .reg-head {
          flex-direction: column;
          align-items: stretch;
        }
        .reg-search {
          width: 100%;
        }
        .reg-row {
          grid-template-columns: 36px 1fr;
        }
        .reg-marks {
          display: flex;
          grid-column: 1 / -1;
        }
        /* The saved mark keeps the name column: one line, colour square included. */
        .reg-row .ds-type-mark {
          grid-column: 2;
          justify-self: start;
          white-space: nowrap;
        }
        .reg-row .ds-type-mark::before {
          flex: none;
        }
        .reg-mark {
          flex: 1;
          min-height: 44px;
        }
        .reg-bar {
          position: fixed;
          left: 16px;
          right: 16px;
          bottom: 16px;
          width: auto;
        }
      }
    `,
  ],
  template: `
    <div class="reg-roster">
      <div class="reg-top">
        <mat-form-field class="ds-field reg-course" appearance="fill" subscriptSizing="dynamic">
          <span matPrefix class="material-symbols-rounded" aria-hidden="true">class</span>
          <mat-select
            #courseSelect
            aria-label="Curso"
            placeholder="Elige un curso"
            [value]="course()"
            (selectionChange)="onCoursePick($event.value)"
          >
            @for (c of courses(); track c.id) {
              <mat-option [value]="c.id">{{ c.name }}</mat-option>
            }
          </mat-select>
        </mat-form-field>

        <div class="relative">
          <button type="button" class="ds-context-pill" aria-label="Fecha" (click)="picker.open()">
            <span class="material-symbols-rounded" aria-hidden="true">event</span>
            <span class="reg-pill-full">{{ dateLabel() }}</span>
            <span class="reg-pill-short">{{ dateShort() }}</span>
            <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
          </button>
          <input
            class="absolute left-0 top-0 w-px h-px opacity-0 pointer-events-none"
            tabindex="-1"
            aria-hidden="true"
            [matDatepicker]="picker"
            [max]="todayDate"
            [value]="dateValue()"
            (dateChange)="onDateChange($event.value)"
          />
          <mat-datepicker #picker />
        </div>

        <p class="reg-hint">
          <span class="material-symbols-rounded" aria-hidden="true">bookmark</span>
          Se recuerda para la próxima vez
        </p>
      </div>

      <div class="reg-body" [class.reg-body--bar]="hasUnsaved()">
        @if (course() === null) {
          <p class="text-muted">Elige un curso para ver su lista.</p>
        } @else if (listLoad() === 'loading') {
          <p class="text-muted">Cargando estudiantes…</p>
        } @else if (listLoad() === 'error') {
          <div class="bg-err-bg text-err-ink rounded-[14px] p-4">
            <p class="mb-3">No se pudo cargar la lista del curso.</p>
            <button type="button" class="ds-btn ds-btn--soft" (click)="retry()">Reintentar</button>
          </div>
        } @else {
          <div class="ds-card reg-card">
            <div class="reg-head">
              <p class="reg-count text-muted">
                @if (query().trim() === '') {
                  <strong class="text-ink font-semibold">{{ students().length }}</strong>
                  {{ students().length === 1 ? 'estudiante.' : 'estudiantes.' }}
                  Todos cuentan como presentes hasta que marques otra cosa.
                } @else {
                  <strong class="text-ink font-semibold">{{ visible().length }}</strong> de
                  {{ students().length }}
                }
              </p>
              <label class="ds-search reg-search">
                <span class="material-symbols-rounded" aria-hidden="true">search</span>
                <input
                  type="text"
                  aria-label="Buscar en la lista del curso"
                  placeholder="Buscar en la lista"
                  [ngModel]="query()"
                  (ngModelChange)="query.set($event)"
                />
              </label>
            </div>

            @if (visible().length === 0 && query().trim() !== '') {
              <p class="px-3 text-muted">Ningún estudiante coincide con "{{ query() }}"</p>
            } @else {
              <ul class="reg-rows">
                @for (s of visible(); track s.enrollmentId) {
                  <li class="reg-row">
                    <span class="reg-num">{{ s.rosterNumber ?? '' }}</span>
                    <span class="reg-name">{{ s.fullName }}</span>
                    @if (savedType(s.enrollmentId); as type) {
                      <span
                        class="ds-type-mark"
                        [class.ds-type-mark--f]="type === 'F'"
                        [class.ds-type-mark--at]="type === 'AT'"
                      >
                        {{ markedLabel(type, date(), today) }}
                      </span>
                    } @else {
                      <div
                        class="reg-marks"
                        role="group"
                        [attr.aria-label]="'Asistencia de ' + s.fullName"
                      >
                        @for (opt of markOptions; track opt.value) {
                          <button
                            type="button"
                            [class]="markClass(s.enrollmentId, opt.value)"
                            [attr.aria-pressed]="markOf(s.enrollmentId) === opt.value"
                            [disabled]="dayLoading()"
                            (click)="setMark(s.enrollmentId, opt.value)"
                          >
                            {{ opt.label }}
                          </button>
                        }
                      </div>
                    }
                  </li>
                }
              </ul>
            }
          </div>

          @if (hasUnsaved()) {
            <div class="reg-bar">
              <span class="reg-bar-text" aria-live="polite">{{ unsavedLabel() }}</span>
              <button
                type="button"
                class="ds-btn ds-btn--ghost reg-bar-btn"
                (click)="onBarDiscard()"
              >
                Descartar
              </button>
            </div>
          }
        }
      </div>
    </div>
  `,
})
export class AbsenceRegisterRosterComponent {
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);
  private readonly preferences = inject(UserPreferencesService);
  private readonly dialog = inject(MatDialog);

  private readonly courseSelect = viewChild<MatSelect>('courseSelect');
  private readonly dateInput = viewChild(MatDatepickerInput);

  readonly courses = input.required<Course[]>();
  readonly yearId = input<number | null>(null);

  readonly today = dateToDateString(new Date());
  readonly todayDate = new Date();

  readonly course = signal<number | null>(null);
  readonly date = signal<string>(this.today);
  readonly students = signal<Enrollment[]>([]);
  readonly listLoad = signal<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  readonly dayAbsences = signal<Absence[]>([]);
  /** The day's absences are pending: every mark button is disabled (R3 d). */
  readonly dayLoading = signal(false);
  /** enrollmentId -> mark; a student without an entry counts as Presente. */
  readonly marks = signal<ReadonlyMap<number, 'F' | 'AT'>>(new Map());
  readonly query = signal('');

  readonly visible = computed(() => filterRoster(this.students(), this.query()));
  readonly unsaved = computed(() => {
    let faltas = 0;
    let atrasos = 0;
    for (const mark of this.marks().values()) {
      if (mark === 'F') faltas += 1;
      else atrasos += 1;
    }
    return { faltas, atrasos };
  });
  readonly unsavedLabel = computed(() =>
    unsavedMarksLabel(this.unsaved().faltas, this.unsaved().atrasos),
  );
  readonly courseName = computed(
    () => this.courses().find((c) => c.id === this.course())?.name ?? '',
  );
  readonly dateLabel = computed(() => registerDateLabel(this.date(), this.today));
  readonly dateShort = computed(() =>
    this.date() === this.today ? 'Hoy' : dayMonthLabel(this.date()),
  );
  readonly dateValue = computed(() => {
    const [year, month, day] = this.date().split('-').map(Number);
    return new Date(year, month - 1, day);
  });

  readonly markedLabel = markedLabel;
  readonly markOptions: { value: RosterMark; label: string }[] = [
    { value: 'P', label: 'Presente' },
    { value: 'F', label: 'Falta' },
    { value: 'AT', label: 'Atraso' },
  ];

  private courseResolved = false;
  /** A confirmation is open: further changes are ignored so only one dialog can exist. */
  private confirming = false;

  constructor() {
    effect(() => {
      const remembered = this.preferences.absenceRegisterCourseId();
      const list = this.courses();
      if (this.courseResolved) return;
      // A remembered course is only used once the list that must contain it is here.
      if (remembered !== null && list.length === 0) return;
      this.courseResolved = true;
      this.course.set(
        remembered !== null && list.some((c) => c.id === remembered) ? remembered : null,
      );
    });
    effect(() => {
      const id = this.course();
      const yearId = this.yearId();
      if (id === null) {
        this.students.set([]);
        this.listLoad.set('idle');
        return;
      }
      // untracked: authInterceptor reads signals inside http.get, and a change in one of
      // them must not re-run this effect and wipe the marks.
      void untracked(() => this.loadStudents(id, yearId));
    });
    effect(() => {
      const courseId = this.course();
      const date = this.date();
      const yearId = this.yearId();
      // Marks belong to one course, date and year.
      this.marks.set(new Map());
      if (courseId === null) {
        this.dayAbsences.set([]);
        this.dayLoading.set(false);
        return;
      }
      void untracked(() => this.loadDay(courseId, date, yearId));
    });
  }

  hasUnsaved(): boolean {
    return this.marks().size > 0;
  }

  markOf(enrollmentId: number): RosterMark {
    return this.marks().get(enrollmentId) ?? 'P';
  }

  markClass(enrollmentId: number, value: RosterMark): string {
    if (this.markOf(enrollmentId) !== value) return 'reg-mark';
    return value === 'P'
      ? 'reg-mark reg-mark--p'
      : value === 'F'
        ? 'reg-mark reg-mark--f'
        : 'reg-mark reg-mark--at';
  }

  savedType(enrollmentId: number): 'F' | 'AT' | null {
    return this.dayAbsences().find((row) => row.enrollmentId === enrollmentId)?.type ?? null;
  }

  setMark(enrollmentId: number, value: RosterMark): void {
    this.marks.update((previous) => {
      const next = new Map(previous);
      if (value === 'P') next.delete(enrollmentId);
      else next.set(enrollmentId, value);
      return next;
    });
  }

  /**
   * Opens the shared confirm dialog when there are unsaved marks; resolves true when the caller may
   * proceed. Closing it with the X, Escape or a click outside counts as "Seguir marcando".
   */
  confirmDiscard(): Promise<boolean> {
    if (!this.hasUnsaved()) return Promise.resolve(true);
    // One dialog at a time: a second change while the first one is open is refused.
    if (this.confirming) return Promise.resolve(false);
    this.confirming = true;
    const ref = this.dialog.open(ConfirmDialogComponent, {
      panelClass: 'ds-dialog',
      width: '420px',
      data: {
        title: '¿Descartar las marcas sin guardar?',
        message: `Tienes ${this.unsavedLabel()} en ${this.courseName()}.`,
        confirmLabel: 'Descartar',
        cancelLabel: 'Seguir marcando',
        severity: 'warn',
      },
    });
    return firstValueFrom(ref.afterClosed()).then((ok) => {
      this.confirming = false;
      return ok === true;
    });
  }

  isConfirming(): boolean {
    return this.confirming;
  }

  /** The bar's Descartar: only the local marks go away, no request is sent (S9). */
  async onBarDiscard(): Promise<void> {
    if (await this.confirmDiscard()) this.marks.set(new Map());
  }

  async onCoursePick(id: number): Promise<void> {
    if (id === this.course()) return;
    if (this.confirming) {
      this.revertCourseSelect();
      return;
    }
    this.courseResolved = true;
    if (!(await this.confirmDiscard())) {
      // The selector keeps its own value, so the previous course has to be put back by hand.
      this.revertCourseSelect();
      return;
    }
    this.course.set(id);
    this.query.set('');
    await this.preferences.setAbsenceRegisterCourse(id);
  }

  private revertCourseSelect(): void {
    const select = this.courseSelect();
    if (select) select.value = this.course();
  }

  async onDateChange(value: Date | null): Promise<void> {
    const next = dateToDateString(value);
    if (!next || next > this.today || next === this.date()) return;
    if (this.confirming) {
      this.revertDateInput();
      return;
    }
    if (!(await this.confirmDiscard())) {
      // Same as the selector: the datepicker input holds the picked date, the signal does not.
      this.revertDateInput();
      return;
    }
    this.date.set(next);
  }

  private revertDateInput(): void {
    const input = this.dateInput();
    if (input) input.value = this.dateValue();
  }

  retry(): void {
    const id = this.course();
    if (id !== null) void this.loadStudents(id, this.yearId());
  }

  private async loadStudents(courseId: number, yearId: number | null): Promise<void> {
    this.students.set([]);
    this.listLoad.set('loading');
    const query = yearId === null ? '' : `&academic_year_id=${yearId}`;
    try {
      const data = await firstValueFrom(
        this.http.get<Enrollment[]>(`/api/enrollments?course_id=${courseId}${query}`),
      );
      if (courseId !== this.course() || yearId !== this.yearId()) return;
      this.students.set(data);
      this.listLoad.set('loaded');
    } catch {
      if (courseId !== this.course() || yearId !== this.yearId()) return;
      this.listLoad.set('error');
    }
  }

  private async loadDay(courseId: number, date: string, yearId: number | null): Promise<void> {
    this.dayAbsences.set([]);
    this.dayLoading.set(true);
    try {
      const data = await firstValueFrom(
        this.http.get<Absence[]>(
          `/api/absences?course_id=${courseId}&date_from=${date}&date_to=${date}`,
        ),
      );
      if (!this.isCurrent(courseId, date, yearId)) return;
      this.dayAbsences.set(data);
      this.dayLoading.set(false);
    } catch (err: any) {
      if (!this.isCurrent(courseId, date, yearId)) return;
      this.dayAbsences.set([]);
      this.dayLoading.set(false);
      this.notify.error(err?.error?.error ?? 'No se pudieron cargar las faltas del día');
    }
  }

  /** A late answer (or failure) of a course, date or year that is no longer the current one is ignored. */
  private isCurrent(courseId: number, date: string, yearId: number | null): boolean {
    return courseId === this.course() && date === this.date() && yearId === this.yearId();
  }
}
