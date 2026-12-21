import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { chartBarLabel } from './dashboard-view';
import type { ChartDay, ComparisonWords, Delta } from './dashboard-view';

@Component({
  selector: 'app-dashboard-period',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: contents;
      }
      .card-title,
      .kpi-value {
        color: var(--color-ink);
      }
      .empty,
      .kpi-label,
      .kpi-sub,
      .chart-axis,
      .chart-label,
      .chart-summary {
        color: var(--color-muted);
      }
      .chart-line {
        border-top: 1px solid var(--color-line);
      }
      .chart-bar--week,
      .chart-label--week {
        border-left: 1px dashed var(--color-line);
      }
      .chart-seg--f {
        background: var(--color-f);
      }
      .chart-seg--at {
        background: var(--color-at);
        border-radius: 4px 4px 0 0;
      }
      .chart-tip {
        background: var(--color-ink);
        color: var(--color-bg);
      }
      .attention-error {
        color: var(--color-err-ink);
        font-size: 14px;
      }
      .kpi-delta-row {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 10px;
      }
      .kpi-delta {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 14px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .kpi-delta .material-symbols-rounded {
        font-size: 18px !important;
      }
      .kpi-delta--up {
        color: var(--color-bad);
      }
      .kpi-delta--down {
        color: var(--color-good);
      }
      .kpi-delta--equal {
        color: var(--color-muted);
      }
      @media (max-width: 767px) {
        .kpi-delta {
          flex-basis: 100%;
        }
      }
    `,
  ],
  template: `
    <section class="ds-card p-[18px] md:px-7 md:py-6">
      <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">{{ label() }}</h2>
      </div>

      @if (customError() === 'incomplete') {
        <p class="empty m-0 text-[15px] leading-[1.5]">
          Elige la fecha Desde y Hasta para ver el período.
        </p>
      } @else {
        <div class="mb-5 grid grid-cols-3 gap-4">
          <div class="flex min-w-0 flex-col gap-1">
            <span class="ds-type-mark ds-type-mark--f">Faltas</span>
            <span class="kpi-delta-row">
              <span
                class="kpi-value text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums"
                >{{ kpis().faltas }}</span
              >
              @if (faltasDelta(); as faltaDelta) {
                <span
                  class="kpi-delta"
                  [class.kpi-delta--up]="faltaDelta.direction === 'up'"
                  [class.kpi-delta--down]="faltaDelta.direction === 'down'"
                  [class.kpi-delta--equal]="faltaDelta.direction === 'equal'"
                >
                  <span class="material-symbols-rounded" aria-hidden="true">{{
                    kpiDeltaIcon(faltaDelta.direction)
                  }}</span>
                  <span class="kpi-delta__value">{{ faltaDelta.text }}</span>
                </span>
              }
            </span>
            @if (kpiWords(); as words) {
              <span class="kpi-sub text-[13px]">{{ words.kpi }}</span>
            }
          </div>
          <div class="flex min-w-0 flex-col gap-1">
            <span class="ds-type-mark ds-type-mark--at">Atrasos</span>
            <span class="kpi-delta-row">
              <span
                class="kpi-value text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums"
                >{{ kpis().atrasos }}</span
              >
              @if (atrasosDelta(); as atrasoDelta) {
                <span
                  class="kpi-delta"
                  [class.kpi-delta--up]="atrasoDelta.direction === 'up'"
                  [class.kpi-delta--down]="atrasoDelta.direction === 'down'"
                  [class.kpi-delta--equal]="atrasoDelta.direction === 'equal'"
                >
                  <span class="material-symbols-rounded" aria-hidden="true">{{
                    kpiDeltaIcon(atrasoDelta.direction)
                  }}</span>
                  <span class="kpi-delta__value">{{ atrasoDelta.text }}</span>
                </span>
              }
            </span>
            @if (kpiWords(); as words) {
              <span class="kpi-sub text-[13px]">{{ words.kpi }}</span>
            }
          </div>
          <div class="flex min-w-0 flex-col gap-1">
            <span class="kpi-label text-sm">Justificadas</span>
            <span
              class="kpi-value text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums"
              >{{ justifiedValue() }}</span
            >
            <span class="kpi-sub text-[13px]">{{ justifiedDetail() }}</span>
          </div>
        </div>

        @if (comparisonError()) {
          <div class="mb-5 flex flex-wrap items-center gap-3">
            <p class="attention-error m-0">No se pudo comparar con el período anterior.</p>
            <button
              type="button"
              class="ds-btn ds-btn--soft flex-none"
              (click)="retryComparison.emit()"
            >
              Reintentar
            </button>
          </div>
        }

        @if (chartEmpty()) {
          <p class="empty m-0 text-[15px] leading-[1.5]">
            Sin faltas ni atrasos en este período. Prueba con otro rango de fechas.
          </p>
        } @else {
          <div
            class="grid grid-cols-[auto_1fr] gap-2"
            role="group"
            aria-label="Faltas y atrasos por día"
          >
            <div
              class="chart-axis flex h-[200px] flex-col-reverse justify-between text-xs"
              aria-hidden="true"
            >
              @for (tick of yTicks(); track tick) {
                <span>{{ tick }}</span>
              }
            </div>
            <div class="min-w-0">
              <div class="relative h-[200px]">
                @for (tick of yTicks(); track tick; let index = $index) {
                  <span
                    class="chart-line absolute left-0 right-0"
                    [style.bottom.%]="(index / 3) * 100"
                  ></span>
                }
                <ul class="relative m-0 flex h-full list-none items-end p-0">
                  @for (day of days(); track day.date) {
                    <li
                      class="h-full min-w-0 flex-1"
                      [class.chart-bar--week]="day.weekStart"
                      tabindex="0"
                      [attr.aria-label]="barLabel(day)"
                      (mouseenter)="activeDay.set(day.date)"
                      (mouseleave)="activeDay.set(null)"
                      (focus)="activeDay.set(day.date)"
                      (blur)="activeDay.set(null)"
                    >
                      <span class="relative flex h-full flex-col justify-end">
                        @if (activeDay() === day.date) {
                          <span
                            class="chart-tip absolute bottom-full left-1/2 z-[2] -translate-x-1/2 rounded-lg px-2 py-1 text-[13px] whitespace-nowrap"
                            >{{ barLabel(day) }}</span
                          >
                        }
                        <span
                          class="chart-seg chart-seg--at mx-auto block w-full max-w-[28px]"
                          [style.height.%]="segmentPercent(day.tardies)"
                        ></span>
                        <span
                          class="chart-seg chart-seg--f mx-auto block w-full max-w-[28px]"
                          [style.height.%]="segmentPercent(day.absences)"
                        ></span>
                      </span>
                    </li>
                  }
                </ul>
              </div>
              <ul class="m-0 flex list-none p-0 pt-1.5" aria-hidden="true">
                @for (day of days(); track day.date) {
                  <li
                    class="chart-label flex min-w-0 flex-1 flex-col items-center text-xs leading-[1.3]"
                    [class.chart-label--week]="day.weekStart"
                  >
                    @if (day.labelled) {
                      <span>{{ day.weekday }}</span>
                      <span>{{ day.day }}</span>
                    }
                  </li>
                }
              </ul>
            </div>
          </div>
          <p class="chart-summary m-0 mt-3 text-[13px]">{{ chartSummary() }}</p>
        }
      }
    </section>
  `,
})
export class DashboardPeriodComponent {
  readonly label = input('');
  readonly customError = input<'incomplete' | 'inverted' | 'ok'>('ok');
  readonly kpis = input<{ faltas: number; atrasos: number }>({ faltas: 0, atrasos: 0 });
  readonly justifiedValue = input('');
  readonly justifiedDetail = input('');
  readonly faltasDelta = input<Delta | null>(null);
  readonly atrasosDelta = input<Delta | null>(null);
  readonly kpiWords = input<ComparisonWords | null>(null);
  readonly comparisonError = input(false);
  readonly chartEmpty = input(false);
  readonly yTicks = input<readonly number[]>([]);
  readonly days = input<readonly ChartDay[]>([]);
  readonly chartStep = input(1);
  readonly chartSummary = input('');

  readonly activeDay = signal<string | null>(null);

  readonly retryComparison = output<void>();

  barLabel(day: ChartDay): string {
    return chartBarLabel(day);
  }

  kpiDeltaIcon(direction: Delta['direction']): string {
    return direction === 'up'
      ? 'trending_up'
      : direction === 'down'
        ? 'trending_down'
        : 'trending_flat';
  }

  segmentPercent(value: number): number {
    return (value / (this.chartStep() * 3)) * 100;
  }
}
