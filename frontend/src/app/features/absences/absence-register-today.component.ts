import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { Absence } from '../../core/models/index';
import { dayMonthLabel } from './absence-register.util';
import { dayCountLabel, groupByCourse } from './absence-notice.util';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-absence-register-today',
  imports: [MatMenuModule],
  styles: [
    `
      :host {
        display: block;
      }
      .reg-today-card {
        padding: 20px 24px;
      }
      .reg-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .reg-total {
        display: none;
      }
      .reg-course {
        margin: 16px 0 0;
        font-size: 13px;
        font-weight: 600;
        color: var(--color-muted);
      }
      .reg-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto auto;
        align-items: center;
        gap: 12px;
        padding: 10px 0;
      }
      .reg-row--sep {
        border-top: 1px solid var(--color-line);
      }
      .reg-main {
        min-width: 0;
      }
      .reg-notice {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 14px;
        font-weight: 600;
        color: var(--color-good);
      }
      .reg-notice .material-symbols-rounded {
        font-size: 18px;
      }
      .reg-avisar {
        height: 36px;
        padding: 0 14px;
        font-size: 14px;
      }
      @media (max-width: 767px) {
        .reg-total {
          display: inline-flex;
        }
        .reg-count {
          display: none;
        }
        .reg-row {
          grid-template-columns: minmax(0, 1fr) auto auto;
          align-items: start;
        }
        .reg-main {
          grid-column: 1;
          grid-row: 1;
        }
        .reg-type {
          grid-column: 1;
          grid-row: 2;
        }
        .reg-notice,
        .reg-avisar,
        .reg-none {
          grid-column: 2;
          grid-row: 1;
        }
        .reg-menu {
          grid-column: 3;
          grid-row: 1;
        }
        .reg-avisar {
          height: 44px;
        }
        .reg-menu {
          inline-size: 44px;
          block-size: 44px;
        }
      }
    `,
  ],
  template: `
    <section class="ds-card reg-today-card">
      <header class="reg-head">
        <h2 class="text-ink text-[17px] font-semibold">{{ title() }}</h2>
        <span class="ds-chip ds-chip--pending reg-total">{{ total() }}</span>
      </header>

      @if (loadError()) {
        <div class="bg-err-bg text-err-ink rounded-[14px] p-4 mt-3">
          <p class="mb-3">No se pudieron cargar las faltas del día.</p>
          <button type="button" class="ds-btn ds-btn--soft" (click)="retry.emit()">
            Reintentar
          </button>
        </div>
      } @else if (absences().length === 0) {
        <p class="text-muted text-sm mt-3">{{ emptyText() }}</p>
      } @else {
        <p class="text-muted text-sm mt-1 reg-count">{{ count() }}</p>
        @for (group of groups(); track group.course) {
          <h3 class="reg-course">{{ group.course }}</h3>
          @for (row of group.rows; track row.id; let first = $first) {
            <div class="reg-row" [class.reg-row--sep]="!first">
              <div class="reg-main">
                <div class="text-ink text-[15px] font-medium">{{ row.studentName }}</div>
                @if (row.notes?.trim()) {
                  <div class="text-muted text-sm">{{ row.notes }}</div>
                }
              </div>
              <span
                class="ds-type-mark reg-type"
                [class.ds-type-mark--f]="row.type === 'F'"
                [class.ds-type-mark--at]="row.type === 'AT'"
              >
                {{ row.type === 'F' ? 'Falta' : 'Atraso' }}
              </span>
              @if (row.id > 0) {
                @if (row.notifiedAt) {
                  <span class="reg-notice" [attr.aria-label]="noticeLabel(row)">
                    <span class="material-symbols-rounded" aria-hidden="true">done_all</span>
                    Avisado
                  </span>
                } @else if (row.whatsappLink) {
                  <button
                    type="button"
                    class="ds-btn ds-btn--soft reg-avisar"
                    [attr.aria-label]="'Avisar a la representación de ' + row.studentName"
                    [disabled]="busy(row.id)"
                    (click)="avisar.emit(row)"
                  >
                    <span class="material-symbols-rounded" aria-hidden="true">chat</span>
                    Avisar
                  </button>
                } @else {
                  <span class="text-muted text-sm reg-none">Sin número</span>
                }
                <button
                  type="button"
                  class="ds-icon-btn ds-icon-btn--sm reg-menu"
                  [attr.aria-label]="'Más acciones para ' + row.studentName"
                  [disabled]="busy(row.id)"
                  [matMenuTriggerFor]="menu"
                >
                  <span class="material-symbols-rounded" aria-hidden="true">more_vert</span>
                </button>
                <mat-menu #menu="matMenu">
                  @if (row.notifiedAt) {
                    <button
                      mat-menu-item
                      (click)="setNotified.emit({ absence: row, notified: false })"
                    >
                      Quitar avisado
                    </button>
                  } @else {
                    <button
                      mat-menu-item
                      (click)="setNotified.emit({ absence: row, notified: true })"
                    >
                      Marcar como avisado
                    </button>
                  }
                </mat-menu>
              }
            </div>
          }
        }
      }
    </section>
  `,
})
export class AbsenceRegisterTodayComponent {
  readonly absences = input.required<Absence[]>();
  readonly date = input.required<string>();
  readonly today = input.required<string>();
  readonly loadError = input(false);
  readonly busyIds = input<ReadonlySet<number>>(new Set());

  readonly avisar = output<Absence>();
  readonly setNotified = output<{ absence: Absence; notified: boolean }>();
  readonly retry = output<void>();

  readonly total = computed(() => this.absences().length);
  readonly groups = computed(() => groupByCourse(this.absences()));
  readonly count = computed(() => {
    const rows = this.absences();
    return dayCountLabel(
      rows.filter((row) => row.type === 'F').length,
      rows.filter((row) => row.type === 'AT').length,
    );
  });
  readonly title = computed(() =>
    this.date() === this.today() ? 'Anotadas hoy' : `Anotadas el ${dayMonthLabel(this.date())}`,
  );
  readonly emptyText = computed(() => {
    const when = this.date() === this.today() ? 'hoy' : `el ${dayMonthLabel(this.date())}`;
    return `Todavía no hay faltas ni atrasos anotados ${when}. Busca un estudiante para anotar el primero.`;
  });

  busy(id: number): boolean {
    return this.busyIds().has(id);
  }

  noticeLabel(row: Absence): string | null {
    return row.notifiedByName ? `Avisado por ${row.notifiedByName}` : null;
  }
}
