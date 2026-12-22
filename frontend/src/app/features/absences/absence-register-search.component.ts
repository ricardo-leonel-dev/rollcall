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
import { normalizeMotivo } from './absence-notice.util';
import { AbsenceNoticeService } from './absence-notice.service';
import { AbsenceRegisterCardComponent, type RegisterCard } from './absence-register-card.component';
import { AbsenceRegisterTodayComponent } from './absence-register-today.component';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-absence-register-search',
  imports: [
    FormsModule,
    MatDatepickerModule,
    AbsenceRegisterCardComponent,
    AbsenceRegisterTodayComponent,
  ],
  host: {
    '[style.--reg-card-pad]': 'cardPad() + "px"',
  },
  styles: [
    `
      :host {
        display: block;
      }
      :host([hidden]) {
        display: none;
      }
      .reg-col,
      .reg-left {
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
        .reg-col,
        .reg-left {
          display: contents;
        }
        .reg-col > *,
        .reg-left > * {
          flex-basis: 100%;
        }
        .reg-col > .reg-date {
          flex-basis: auto;
        }
      }
      /* From 1280px the parent's row is a grid: the pill shares the first row
         with the mode selector, everything else stacks in the left column and
         "Anotadas hoy" is the right one. */
      @media (min-width: 1280px) {
        .reg-left {
          display: flex;
          flex-direction: column;
          gap: 16px;
          grid-column: 1 / span 2;
          align-self: start;
        }
        .reg-date {
          grid-column: 2;
          grid-row: 1;
        }
        .reg-today {
          grid-column: 3;
          grid-row: 1 / span 2;
          align-self: start;
          position: sticky;
          top: 16px;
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
        .reg-list--card,
        .reg-today {
          padding-bottom: var(--reg-card-pad, 0px);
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

      <div class="reg-left">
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
          <app-absence-register-card
            [card]="c"
            [avisado]="cardAvisado()"
            [notifying]="cardNotifying()"
            [undoBusy]="undoBusy()"
            (motivoChange)="onMotivoChange($event)"
            (chipClick)="onChip($event)"
            (send)="sendWhatsapp()"
            (close)="close()"
            (undo)="undo()"
            (heightChange)="cardPad.set($event + 24)"
          />
        }
      </div>

      <app-absence-register-today
        class="reg-today"
        [absences]="dayAbsences()"
        [date]="date()"
        [today]="today"
        [loadError]="dayLoadError()"
        [busyIds]="busyIds()"
        (avisar)="onAvisar($event)"
        (setNotified)="onSetNotified($event)"
        (retry)="retryDay()"
      />
    </div>
  `,
})
export class AbsenceRegisterSearchComponent {
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);
  private readonly yearContext = inject(AcademicYearContextService);
  private readonly notice = inject(AbsenceNoticeService);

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
  readonly dayLoadError = signal(false);
  readonly busyId = signal<number | null>(null);
  readonly busyIds = signal<ReadonlySet<number>>(new Set());
  readonly undoBusy = signal(false);
  readonly card = signal<RegisterCard | null>(null);
  readonly cardPad = signal(0);

  readonly matchCountLabel = matchCountLabel;
  readonly markedLabel = markedLabel;
  readonly yearId = computed(() => this.yearContext.selected()?.id ?? null);
  readonly results = computed(() => searchEnrollments(this.enrollments(), this.query()));
  readonly dateLabel = computed(() => registerDateLabel(this.date(), this.today));
  readonly cardRow = computed(() => {
    const id = this.card()?.absenceId;
    return id === null || id === undefined
      ? null
      : (this.dayAbsences().find((row) => row.id === id) ?? null);
  });
  readonly cardAvisado = computed(() => this.cardRow()?.notifiedAt != null);
  readonly cardNotifying = computed(() => {
    const id = this.card()?.absenceId;
    return id !== null && id !== undefined && this.busyIds().has(id);
  });

  private loadedYearId: number | null = null;
  private motivoTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const id = this.yearId();
      if (id === null || this.loadedYearId === id) return; // one load per year
      this.loadedYearId = id;
      void this.loadEnrollments(id);
      void this.loadDayAbsences();
    });
    effect(() => {
      if (!this.active()) this.close();
    });
    effect(() => {
      if (this.card() === null) this.cardPad.set(0);
    });
  }

  markedType(enrollmentId: number): 'F' | 'AT' | null {
    return this.dayAbsences().find((a) => a.enrollmentId === enrollmentId)?.type ?? null;
  }

  retry(): void {
    const id = this.yearId();
    if (id !== null) void this.loadEnrollments(id);
  }

  retryDay(): void {
    void this.loadDayAbsences();
  }

  onDateChange(value: Date | null): void {
    const next = dateToDateString(value);
    if (!next || next > this.today || next === this.date()) return;
    this.close();
    this.date.set(next);
    void this.loadDayAbsences();
  }

  onMotivoChange(text: string): void {
    this.patchCard({ motivo: text });
    this.restartMotivoTimer();
  }

  onChip(chip: string): void {
    const c = this.card();
    if (!c) return;
    if (normalizeMotivo(c.motivo) === chip) this.patchCard({ motivo: '' });
    else this.patchCard({ motivo: chip });
    void this.flushMotivo();
  }

  close(): void {
    void this.flushMotivo();
    this.card.set(null);
  }

  async mark(enrollment: Enrollment, type: 'F' | 'AT'): Promise<void> {
    if (this.busyId() !== null) return; // one request at a time: a double click sends one POST
    void this.flushMotivo(); // a motivo typed on the card this mark replaces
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
        const created = await this.readCreatedRow(enrollment.enrollmentId, type, date);
        if (created) this.replaceLocal(created);
        this.card.set({ enrollment, type, absenceId: created?.id ?? null, motivo: '' });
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
    this.cancelMotivoTimer();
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

  sendWhatsapp(): void {
    const c = this.card();
    const link = c?.enrollment.whatsappLink;
    // A second click while the notice is in flight must not open a second tab.
    if (!c || !link || this.cardNotifying()) return;
    void this.notice.openWhatsapp({
      absenceId: c.absenceId,
      whatsappLink: link,
      studentName: c.enrollment.fullName,
      date: this.date(),
      type: c.type,
      course: c.enrollment.course,
      notes: normalizeMotivo(c.motivo),
    });
    void this.flushMotivo();
    if (c.absenceId === null) {
      this.card.set(null);
      return;
    }
    void this.setNotified(c.absenceId, true);
  }

  onAvisar(absence: Absence): void {
    if (!absence.whatsappLink || this.busyIds().has(absence.id)) return;
    void this.notice.openWhatsapp({
      absenceId: absence.id,
      whatsappLink: absence.whatsappLink,
      studentName: absence.studentName,
      date: absence.date,
      type: absence.type,
      course: absence.course,
      notes: absence.notes,
      isJustified: absence.isJustified,
    });
    void this.setNotified(absence.id, true);
  }

  onSetNotified(event: { absence: Absence; notified: boolean }): void {
    void this.setNotified(event.absence.id, event.notified);
  }

  private async setNotified(absenceId: number, notified: boolean): Promise<void> {
    if (absenceId < 0 || this.busyIds().has(absenceId)) return;
    const previous = this.dayAbsences().find((row) => row.id === absenceId) ?? null;
    this.patchRow(absenceId, {
      notifiedAt: notified ? new Date().toISOString() : null,
      notifiedByUserId: null,
      notifiedByName: null,
    });
    this.busyIds.update((ids) => new Set(ids).add(absenceId));
    try {
      const state = await this.notice.setNotified(absenceId, notified);
      this.patchRow(absenceId, state);
    } catch (err: any) {
      if (previous) {
        this.patchRow(absenceId, {
          notifiedAt: previous.notifiedAt,
          notifiedByUserId: previous.notifiedByUserId,
          notifiedByName: previous.notifiedByName,
        });
      }
      this.notify.error(
        err?.error?.error ??
          (notified ? 'No se pudo marcar como avisado.' : 'No se pudo quitar el aviso.'),
      );
    } finally {
      this.busyIds.update((ids) => {
        const next = new Set(ids);
        next.delete(absenceId);
        return next;
      });
    }
  }

  private async flushMotivo(): Promise<void> {
    this.cancelMotivoTimer();
    const c = this.card();
    if (!c || c.absenceId === null) return;
    const notes = normalizeMotivo(c.motivo);
    const row = this.dayAbsences().find((r) => r.id === c.absenceId);
    if (notes === normalizeMotivo(row?.notes ?? '')) return;
    try {
      await firstValueFrom(this.http.put(`/api/absences/${c.absenceId}`, { notes }));
      this.patchRow(c.absenceId, { notes });
    } catch (err: any) {
      // A Deshacer while this PUT is in flight wins; the card no longer shows it.
      if (this.card()?.absenceId === c.absenceId) {
        this.notify.error(err?.error?.error ?? 'No se pudo guardar el motivo.');
      }
    }
  }

  private restartMotivoTimer(): void {
    this.cancelMotivoTimer();
    this.motivoTimer = setTimeout(() => {
      this.motivoTimer = null;
      void this.flushMotivo();
    }, 800);
  }

  private cancelMotivoTimer(): void {
    if (this.motivoTimer === null) return;
    clearTimeout(this.motivoTimer);
    this.motivoTimer = null;
  }

  private patchCard(patch: Partial<RegisterCard>): void {
    this.card.update((c) => (c ? { ...c, ...patch } : c));
  }

  private patchRow(absenceId: number, patch: Partial<Absence>): void {
    this.dayAbsences.update((list) =>
      list.map((row) => (row.id === absenceId ? { ...row, ...patch } : row)),
    );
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
      this.dayLoadError.set(false);
    } catch (err: any) {
      if (date !== this.date()) return;
      this.dayAbsences.set([]);
      this.dayLoadError.set(true);
      this.notify.error(err?.error?.error ?? 'No se pudieron cargar las faltas del día');
    }
  }

  // POST /api/absences answers no id: read the row this mark created, so that
  // Deshacer deletes exactly that one and the list shows the server's data.
  private async readCreatedRow(
    enrollmentId: number,
    type: 'F' | 'AT',
    date: string,
  ): Promise<Absence | null> {
    try {
      const rows = await firstValueFrom(
        this.http.get<Absence[]>(
          `/api/absences?enrollment_id=${enrollmentId}&date_from=${date}&date_to=${date}`,
        ),
      );
      return rows.find((row) => row.type === type) ?? null;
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

  private replaceLocal(created: Absence): void {
    this.dayAbsences.update((list) => {
      const withoutCreated = list.filter((row) => row.id !== created.id);
      const index = withoutCreated.findIndex(
        (row) => row.enrollmentId === created.enrollmentId && row.type === created.type,
      );
      if (index === -1) return [...withoutCreated, created];
      const next = [...withoutCreated];
      next[index] = created;
      return next;
    });
  }
}
