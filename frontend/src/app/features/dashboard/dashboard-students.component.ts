import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { DashboardStudent, StripCell } from './dashboard-view';

export interface StudentRow {
  student: DashboardStudent;
  cells: StripCell[];
  label: string;
}

@Component({
  selector: 'app-dashboard-students',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: contents;
      }
      .card-title,
      .alert-name,
      .student-row {
        color: var(--color-ink);
      }
      .empty,
      .legend,
      .student-head,
      .student-course {
        color: var(--color-muted);
      }
      .row-line {
        border-top: 1px solid var(--color-line);
      }
      .student-chevron {
        font-size: 22px !important;
      }
      .legend-mark {
        width: 12px;
        height: 12px;
        border-radius: 5px;
      }
      .strip-cell {
        width: 20px;
        height: 20px;
        border-radius: 5px;
      }
      .legend-mark,
      .strip-cell {
        background: var(--color-fill);
      }
      .legend-mark--f,
      .strip-cell--f,
      .total-mark--f {
        background: var(--color-f);
      }
      .legend-mark--at,
      .strip-cell--at,
      .total-mark--at {
        background: var(--color-at);
      }
      .legend-mark--fj,
      .strip-cell--fj {
        box-shadow: inset 0 0 0 2px var(--color-f);
      }
      .legend-mark--atj,
      .strip-cell--atj {
        box-shadow: inset 0 0 0 2px var(--color-at);
      }
      .student-row,
      .see-all {
        font-family: inherit;
      }
      .student-row:hover {
        background: var(--color-fill);
      }
      .total-mark {
        width: 8px;
        height: 8px;
        border-radius: 2px;
      }
      .see-all {
        color: var(--color-acc-ink);
      }
    `,
  ],
  template: `
    <section class="ds-card p-[18px] md:px-7 md:py-6">
      <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">
          {{ mobile() ? 'Más inasistencias' : 'Estudiantes con más inasistencias' }}
        </h2>
        <ul class="legend m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-sm">
          <li class="inline-flex items-center gap-1.5">
            <span class="legend-mark legend-mark--f"></span>Falta
          </li>
          <li class="inline-flex items-center gap-1.5">
            <span class="legend-mark legend-mark--fj"></span>Falta justificada
          </li>
          <li class="inline-flex items-center gap-1.5">
            <span class="legend-mark legend-mark--at"></span>Atraso
          </li>
          <li class="inline-flex items-center gap-1.5">
            <span class="legend-mark legend-mark--atj"></span>Atraso justificado
          </li>
        </ul>
      </div>

      @if (total() > 0) {
        <div
          class="student-head hidden text-[13px] font-semibold md:grid md:grid-cols-[minmax(0,1fr)_140px_232px_90px_40px] md:items-center md:gap-4 md:pb-2.5"
        >
          <span>Estudiante</span>
          <span>Curso</span>
          <span class="flex gap-1" aria-hidden="true">
            @for (day of days(); track $index) {
              <span class="w-5 text-center tabular-nums">{{ dayNumber(day) }}</span>
            }
          </span>
          <span class="text-right">Total</span>
          <span></span>
        </div>
        <ul class="m-0 list-none p-0">
          @for (row of rows(); track $index) {
            <li>
              <button
                type="button"
                class="student-row row-line grid w-full min-h-[44px] cursor-pointer grid-cols-2 items-center gap-x-3 gap-y-1 border-0 bg-transparent py-2.5 text-left md:grid-cols-[minmax(0,1fr)_140px_232px_90px_40px] md:gap-4"
                (click)="openStudent.emit(row.student)"
              >
                <span class="alert-name truncate text-[15px] font-medium">{{
                  row.student.studentName
                }}</span>
                <span class="student-course text-right text-[15px] md:text-left">{{
                  row.student.course
                }}</span>
                <span class="inline-flex gap-1" role="img" [attr.aria-label]="row.label">
                  @for (cell of row.cells; track $index) {
                    <span
                      class="strip-cell"
                      [class.strip-cell--f]="cell === 'F'"
                      [class.strip-cell--at]="cell === 'AT'"
                      [class.strip-cell--fj]="cell === 'FJ'"
                      [class.strip-cell--atj]="cell === 'ATJ'"
                    ></span>
                  }
                </span>
                <span
                  class="flex justify-end gap-3 text-sm tabular-nums"
                  [attr.aria-label]="totalsLabel(row.student)"
                >
                  <span class="inline-flex items-center gap-1.5" aria-hidden="true">
                    <span class="total-mark total-mark--f"></span>
                    {{ row.student.totalAbsences }}
                  </span>
                  <span class="inline-flex items-center gap-1.5" aria-hidden="true">
                    <span class="total-mark total-mark--at"></span>
                    {{ row.student.totalTardies }}
                  </span>
                </span>
                <span
                  class="material-symbols-rounded student-chevron hidden md:block md:justify-self-end"
                  aria-hidden="true"
                  >chevron_right</span
                >
              </button>
            </li>
          }
        </ul>
        @if (mobile()) {
          <button
            type="button"
            class="see-all flex min-h-[44px] cursor-pointer items-center border-0 bg-transparent p-0 text-[15px] font-semibold"
            (click)="seeAll.emit()"
          >
            Ver todo
          </button>
        }
      } @else {
        <p class="empty m-0 text-[15px] leading-[1.5]">
          Ningún estudiante tiene faltas o atrasos sin justificar en este período.
        </p>
      }
    </section>
  `,
})
export class DashboardStudentsComponent {
  readonly rows = input<readonly StudentRow[]>([]);
  readonly total = input(0);
  readonly days = input<readonly string[]>([]);
  readonly mobile = input(false);

  readonly openStudent = output<DashboardStudent>();
  readonly seeAll = output<void>();

  dayNumber(date: string): number {
    return Number(date.slice(8));
  }

  totalsLabel(student: DashboardStudent): string {
    return `${student.totalAbsences} faltas sin justificar, ${student.totalTardies} atrasos sin justificar`;
  }
}
