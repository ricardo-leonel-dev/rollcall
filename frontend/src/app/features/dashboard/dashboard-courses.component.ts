import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { CourseRow, Delta } from './dashboard-view';

@Component({
  selector: 'app-dashboard-courses',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: contents;
      }
      .card-title {
        color: var(--color-ink);
      }
      .empty,
      .course-table th {
        color: var(--color-muted);
      }
      .row-line {
        border-top: 1px solid var(--color-line);
      }
      .course-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 15px;
      }
      .course-table th {
        padding: 0 12px 10px;
        font-size: 13px;
        font-weight: 600;
        text-align: left;
      }
      .course-table td {
        padding: 11px 12px;
        font-variant-numeric: tabular-nums;
      }
      .course-table th:first-child,
      .course-table td:first-child {
        padding-left: 0;
      }
      .course-table th:last-child,
      .course-table td:last-child {
        padding-right: 0;
      }
      .course-number {
        text-align: right;
      }
      .course-bar {
        height: 8px;
        border-radius: 4px;
        background: var(--color-fill);
        overflow: hidden;
      }
      .course-bar-fill {
        display: block;
        height: 100%;
        border-radius: 4px;
        background: var(--color-f);
      }
      .course-delta {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        font-variant-numeric: tabular-nums;
      }
      .course-delta .material-symbols-rounded {
        font-size: 16px !important;
      }
      .course-delta--up {
        color: var(--color-bad);
      }
      .course-delta--down {
        color: var(--color-good);
      }
      .course-delta--equal {
        color: var(--color-muted);
      }
    `,
  ],
  template: `
    <section class="ds-card p-[18px] md:px-7 md:py-6">
      <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">Cursos</h2>
      </div>

      @if (rows().length > 0) {
        <table class="course-table">
          <thead>
            <tr>
              <th scope="col">Curso</th>
              <th scope="col">Faltas</th>
              <th scope="col" class="course-number">Atrasos</th>
              <th scope="col" class="course-number">Justificadas</th>
              @if (comparisonReady()) {
                <th scope="col" class="course-number">Faltas vs. período anterior</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (row of rows(); track row.course) {
              <tr>
                <td class="row-line font-medium">{{ row.course }}</td>
                <td class="row-line">
                  <span class="flex items-center gap-2.5">
                    <span class="course-bar w-20 md:w-[120px] max-[399px]:hidden">
                      <span class="course-bar-fill" [style.width.%]="row.barPercent"></span>
                    </span>
                    <span>{{ row.totalAbsences }}</span>
                  </span>
                </td>
                <td class="row-line course-number">{{ row.totalTardies }}</td>
                <td class="row-line course-number">
                  {{ row.justifiedPercent === null ? '—' : row.justifiedPercent + ' %' }}
                </td>
                @if (comparisonReady()) {
                  <td class="row-line course-number">
                    @if (row.delta; as rowDelta) {
                      @if (rowDelta.direction === 'equal') {
                        <span class="course-delta course-delta--equal">igual</span>
                      } @else {
                        <span
                          class="course-delta"
                          [class.course-delta--up]="rowDelta.direction === 'up'"
                          [class.course-delta--down]="rowDelta.direction === 'down'"
                        >
                          <span class="material-symbols-rounded" aria-hidden="true">{{
                            courseDeltaIcon(rowDelta.direction)
                          }}</span>
                          <span class="course-delta__value">{{ rowDelta.text }}</span>
                        </span>
                      }
                    }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <p class="empty m-0 text-[15px] leading-[1.5]">
          Sin registros en este período. Prueba con otro rango de fechas.
        </p>
      }
    </section>
  `,
})
export class DashboardCoursesComponent {
  readonly rows = input<readonly CourseRow[]>([]);
  readonly comparisonReady = input(false);

  courseDeltaIcon(direction: Delta['direction']): string {
    return direction === 'up' ? 'arrow_upward' : 'arrow_downward';
  }
}
