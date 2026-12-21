import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { firstValueFrom } from 'rxjs';
import { Absence, Enrollment } from '../../core/models/index';
import { AcademicYearContextService } from '../../core/services/academic-year-context.service';
import { NotificationService } from '../../core/services/notification.service';
import { dateToDateString } from '../../shared/utils/date.util';
import {
  AbsenceSaveResponse,
  markedLabel,
  matchCountLabel,
  registerDateLabel,
  searchEnrollments,
} from './absence-register.util';

interface RegisterCard {
  enrollment: Enrollment;
  type: 'F' | 'AT';
  absenceId: number | null;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-absence-register-search',
  imports: [FormsModule, MatDatepickerModule],
  styles: [
    `
      :host {
        display: block;
      }
      :host([hidden]) {
        display: none;
      }
      .reg-col {
        display: flex;
        flex-direction: column;
        gap: 16px;
        max-width: 760px;
      }
      /* From 768px the pill joins the parent's mode row: the column dissolves
         into the parent's wrapping flex row and every other block takes a
         full line. */
      @media (min-width: 768px) {
        :host,
        .reg-col {
          display: contents;
        }
        .reg-col > * {
          flex-basis: 100%;
        }
        .reg-col > .reg-date {
          flex-basis: auto;
        }
      }
      .reg-field {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 10px;
        height: 60px;
        padding: 0 18px;
        border-radius: 20px;
        background: var(--color-card);
        box-shadow:
          inset 0 0 0 1px var(--color-line),
          var(--shadow-card);
      }
      .reg-field:focus-within {
        box-shadow:
          inset 0 0 0 2px var(--color-acc),
          var(--shadow-card);
      }
      .reg-field input {
        flex: 1 1 60%;
        min-width: 0;
        border: 0;
        outline: none;
        background: transparent;
        color: var(--color-ink);
        font: inherit;
        font-size: 18px;
      }
      .reg-field input::placeholder {
        color: var(--color-muted);
      }
      .reg-count {
        color: var(--color-muted);
        font-size: 14px;
      }
      .reg-btn {
        height: 40px;
        padding: 0 16px;
        font-weight: 600;
      }
      .reg-btn:not(:disabled):hover {
        filter: brightness(0.94);
      }
      .reg-card {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 18px 20px;
        border-radius: 20px;
        animation: reg-in 120ms ease-out;
      }
      .reg-card-title {
        flex: 1;
        margin: 0;
        font-size: 16px;
        font-weight: 600;
      }
      @keyframes reg-in {
        from {
          opacity: 0;
          transform: translateY(4px);
        }
      }
      @media (max-width: 767px) {
        .reg-pill {
          width: 100%;
          justify-content: center;
        }
        .reg-help {
          display: none;
        }
        .reg-field {
          height: auto;
          min-height: 52px;
          padding: 8px 16px;
        }
        .reg-field input {
          font-size: 16px;
        }
        .reg-count {
          order: 3;
          flex-basis: 100%;
        }
        .reg-btn {
          height: 44px;
        }
        .reg-list--card {
          padding-bottom: 96px;
        }
        .reg-card {
          position: fixed;
          left: 12px;
          right: 12px;
          bottom: 12px;
          z-index: 20;
          background: var(--color-ink);
          color: var(--color-bg);
        }
        .reg-undo {
          color: var(--color-acc-soft);
        }
        .reg-close {
          inline-size: 44px;
          block-size: 44px;
          color: var(--color-bg);
        }
      }
    `,
  ],
  template: `
    <div class="reg-col">
      <div class="reg-date relative">
        <button
          type="button"
          class="ds-context-pill reg-pill"
          aria-label="Fecha"
          (click)="picker.open()"
        >
          <span class="material-symbols-rounded" aria-hidden="true">calendar_today</span>
          {{ dateLabel() }}
          <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
        </button>
        <input
          class="absolute left-0 top-0 w-px h-px opacity-0 pointer-events-none"
          tabindex="-1"
          aria-hidden="true"
          [matDatepicker]="picker"
          [max]="todayDate"
          (dateChange)="onDateChange($event.value)"
        />
        <mat-datepicker #picker />
      </div>

      <p class="reg-help text-muted">
        Escribe el nombre de cualquier estudiante del colegio y anota su falta o atraso. Se guarda
        al instante.
      </p>

      @if (yearId() === null) {
        <p class="text-muted">Elige un año lectivo arriba para buscar estudiantes.</p>
      } @else if (enrollLoad() !== 'loaded' && enrollLoad() !== 'error') {
        <p class="text-muted">Cargando estudiantes…</p>
      } @else if (enrollLoad() === 'error') {
        <div class="bg-err-bg text-err-ink rounded-[14px] p-4">
          <p class="mb-3">No se pudo cargar la lista de estudiantes.</p>
          <button type="button" class="ds-btn ds-btn--soft" (click)="retry()">Reintentar</button>
        </div>
      } @else {
        <label class="reg-field">
          <span class="material-symbols-rounded text-muted" aria-hidden="true">search</span>
          <input
            type="text"
            aria-label="Nombre del estudiante"
            placeholder="Nombre o apellido"
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
          />
          @if (results(); as found) {
            <span class="reg-count">{{ matchCountLabel(found.total) }}</span>
          }
        </label>

        @if (results(); as found) {
          @if (found.total === 0) {
            <p class="text-muted">
              Ningún estudiante coincide con "{{ query() }}". Revisa la escritura o prueba con el
              apellido.
            </p>
          } @else {
            @if (found.total > found.shown.length) {
              <p class="text-muted text-sm">
                Mostrando {{ found.shown.length }} de {{ found.total }}. Escribe más para afinar.
              </p>
            }
            <div
              class="bg-card rounded-[20px] p-2 shadow-card"
              [class.reg-list--card]="card() !== null"
            >
              @for (e of found.shown; track e.enrollmentId) {
                <div
                  class="flex items-center justify-between gap-3 py-2.5 px-3 rounded-[14px] hover:bg-fill"
                >
                  <div class="min-w-0">
                    <div class="text-ink font-semibold text-[15px]">{{ e.fullName }}</div>
                    <div class="text-muted text-sm">{{ e.course }}</div>
                  </div>
                  @if (markedType(e.enrollmentId); as type) {
                    <span class="text-muted text-sm font-medium flex items-center gap-1 shrink-0">
                      <span class="material-symbols-rounded" aria-hidden="true">check</span>
                      {{ markedLabel(type, date(), today) }}
                    </span>
                  } @else {
                    <div class="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        class="ds-btn reg-btn bg-f-soft text-f-ink"
                        [attr.aria-label]="'Anotar falta a ' + e.fullName"
                        [disabled]="busyId() !== null"
                        (click)="mark(e, 'F')"
                      >
                        Falta
                      </button>
                      <button
                        type="button"
                        class="ds-btn reg-btn bg-at-soft text-at-ink"
                        [attr.aria-label]="'Anotar atraso a ' + e.fullName"
                        [disabled]="busyId() !== null"
                        (click)="mark(e, 'AT')"
                      >
                        Atraso
                      </button>
                    </div>
                  }
                </div>
              }
            </div>
          }
        }
      }

      @if (card(); as c) {
        <div class="ds-card reg-card" role="status">
          <span class="material-symbols-rounded icon-filled text-good" aria-hidden="true"
            >check_circle</span
          >
          <p class="reg-card-title">{{ cardTitle() }}</p>
          @if (c.absenceId !== null) {
            <button
              type="button"
              class="ds-btn ds-btn--ghost reg-undo text-acc-ink font-semibold"
              [disabled]="undoBusy()"
              (click)="undo()"
            >
              Deshacer
            </button>
          }
          <button
            type="button"
            class="ds-icon-btn ds-icon-btn--sm reg-close"
            aria-label="Cerrar aviso"
            (click)="card.set(null)"
          >
            <span class="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>
      }
    </div>
  `,
})
export class AbsenceRegisterSearchComponent {
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);
  private readonly yearContext = inject(AcademicYearContextService);

  /** False while the panel is hidden or another tab is selected: drops the card. */
  readonly active = input(true);
  readonly conflict = output<{
    enrollment: Enrollment;
    type: 'F' | 'AT';
    date: string;
    result: AbsenceSaveResponse;
  }>();
  /** Every created or undone absence, so the parent can refresh its own lists. */
  readonly changed = output<void>();

  readonly today = dateToDateString(new Date());
  readonly todayDate = new Date();
  readonly query = signal('');
  readonly date = signal(this.today);
  readonly enrollments = signal<Enrollment[]>([]);
  readonly enrollLoad = signal<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  readonly dayAbsences = signal<Absence[]>([]);
  readonly busyId = signal<number | null>(null);
  readonly undoBusy = signal(false);
  readonly card = signal<RegisterCard | null>(null);

  readonly matchCountLabel = matchCountLabel;
  readonly markedLabel = markedLabel;
  readonly yearId = computed(() => this.yearContext.selected()?.id ?? null);
  readonly results = computed(() => searchEnrollments(this.enrollments(), this.query()));
  readonly dateLabel = computed(() => registerDateLabel(this.date(), this.today));
  readonly cardTitle = computed(() => {
    const c = this.card();
    if (!c) return '';
    const noun = c.type === 'F' ? 'Falta anotada a' : 'Atraso anotado a';
    return `${noun} ${c.enrollment.fullName}, ${c.enrollment.course}`;
  });

  private loadedYearId: number | null = null;

  constructor() {
    effect(() => {
      const id = this.yearId();
      if (id === null || this.loadedYearId === id) return; // one load per year
      this.loadedYearId = id;
      void this.loadEnrollments(id);
      void this.loadDayAbsences();
    });
    effect(() => {
      if (!this.active()) this.card.set(null);
    });
  }

  markedType(enrollmentId: number): 'F' | 'AT' | null {
    return this.dayAbsences().find((a) => a.enrollmentId === enrollmentId)?.type ?? null;
  }

  retry(): void {
    const id = this.yearId();
    if (id !== null) void this.loadEnrollments(id);
  }

  onDateChange(value: Date | null): void {
    const next = dateToDateString(value);
    if (!next || next > this.today || next === this.date()) return;
    this.date.set(next);
    this.card.set(null);
    void this.loadDayAbsences();
  }

  async mark(enrollment: Enrollment, type: 'F' | 'AT'): Promise<void> {
    if (this.busyId() !== null) return; // one request at a time: a double click sends one POST
    this.busyId.set(enrollment.enrollmentId);
    const date = this.date();
    try {
      const result = await firstValueFrom(
        this.http.post<AbsenceSaveResponse>('/api/absences', {
          enrollmentId: enrollment.enrollmentId,
          type,
          dateFrom: date,
          dateTo: date,
        }),
      );
      if ((result.skippedDetails ?? []).some((detail) => detail.conflict)) {
        this.conflict.emit({ enrollment, type, date, result });
        await this.loadDayAbsences();
        return;
      }
      if (result.created > 0) {
        this.addLocal(enrollment, type, date);
        this.changed.emit();
        const absenceId = await this.readAbsenceId(enrollment.enrollmentId, type, date);
        this.card.set({ enrollment, type, absenceId });
        return;
      }
      this.addLocal(enrollment, type, date);
      this.notify.info(
        `${enrollment.fullName} ya tenía ${type === 'F' ? 'una falta anotada' : 'un atraso anotado'} ese día.`,
      );
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'No se pudo guardar');
    } finally {
      this.busyId.set(null);
    }
  }

  async undo(): Promise<void> {
    const current = this.card();
    if (!current || current.absenceId === null || this.undoBusy()) return;
    this.undoBusy.set(true);
    try {
      await firstValueFrom(this.http.delete(`/api/absences/${current.absenceId}`));
      const { enrollmentId } = current.enrollment;
      const type = current.type;
      const date = this.date();
      this.dayAbsences.update((list) =>
        list.filter(
          (a) => !(a.enrollmentId === enrollmentId && a.date === date && a.type === type),
        ),
      );
      this.card.set(null);
      this.notify.success(
        `Se quitó ${type === 'F' ? 'la falta' : 'el atraso'} de ${current.enrollment.fullName}.`,
      );
      this.changed.emit();
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'No se pudo deshacer. Revisa en Listado.');
    } finally {
      this.undoBusy.set(false);
    }
  }

  private async loadEnrollments(yearId: number): Promise<void> {
    this.enrollLoad.set('loading');
    try {
      const data = await firstValueFrom(
        this.http.get<Enrollment[]>(`/api/enrollments?academic_year_id=${yearId}`),
      );
      this.enrollments.set(data);
      this.enrollLoad.set('loaded');
    } catch {
      this.enrollLoad.set('error');
    }
  }

  private async loadDayAbsences(): Promise<void> {
    const yearId = this.yearId();
    if (yearId === null) return;
    const date = this.date();
    try {
      const data = await firstValueFrom(
        this.http.get<Absence[]>(
          `/api/absences?academic_year_id=${yearId}&date_from=${date}&date_to=${date}`,
        ),
      );
      if (date !== this.date()) return; // a later date change owns the list now
      this.dayAbsences.set(data);
    } catch (err: any) {
      if (date !== this.date()) return;
      this.dayAbsences.set([]);
      this.notify.error(err?.error?.error ?? 'No se pudieron cargar las faltas del día');
    }
  }

  // POST /api/absences answers no id: read the row this mark created, so that
  // Deshacer deletes exactly that one.
  private async readAbsenceId(
    enrollmentId: number,
    type: 'F' | 'AT',
    date: string,
  ): Promise<number | null> {
    try {
      const rows = await firstValueFrom(
        this.http.get<Absence[]>(
          `/api/absences?enrollment_id=${enrollmentId}&date_from=${date}&date_to=${date}`,
        ),
      );
      return rows.find((row) => row.type === type)?.id ?? null;
    } catch {
      return null;
    }
  }

  private addLocal(enrollment: Enrollment, type: 'F' | 'AT', date: string): void {
    this.dayAbsences.update((list) => {
      if (list.some((a) => a.enrollmentId === enrollment.enrollmentId && a.type === type)) {
        return list;
      }
      return [
        ...list,
        {
          id: -enrollment.enrollmentId,
          enrollmentId: enrollment.enrollmentId,
          date,
          type,
          studentName: enrollment.fullName,
          course: enrollment.course,
        } as Absence,
      ];
    });
  }
}
