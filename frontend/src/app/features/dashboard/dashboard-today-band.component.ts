import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TodayChip } from './dashboard-view';

@Component({
  selector: 'app-dashboard-today-band',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  styles: [
    `
      :host {
        display: contents;
      }
      .today-band {
        display: flex;
        flex-direction: column;
        gap: 18px;
        padding: 22px 20px;
        border-radius: 24px;
        background: var(--color-acc-soft);
        color: var(--color-ink);
      }
      .today-band__top {
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .today-band__text {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 6px;
        min-width: 0;
      }
      .today-band__date {
        font-size: 15px;
        line-height: 1.4;
        color: var(--color-acc-ink);
      }
      .today-band__headline {
        margin: 0;
        font-size: 24px;
        font-weight: 600;
        line-height: 1.2;
        letter-spacing: -0.02em;
        color: var(--color-ink);
      }
      .today-band__message {
        margin: 0;
        font-size: 15px;
        line-height: 1.5;
        color: var(--color-ink);
      }
      .today-band__action {
        width: 100%;
      }
      .today-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .today-chip {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 6px 12px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-acc) 12%, var(--color-acc-soft));
        font-size: 14px;
        white-space: nowrap;
        color: var(--color-ink);
      }
      .today-chip__counts {
        color: var(--color-acc-ink);
      }
      @media (min-width: 768px) {
        .today-band {
          padding: 28px 32px;
        }
        .today-band__top {
          flex-direction: row;
          align-items: flex-start;
          justify-content: space-between;
          gap: 24px;
        }
        .today-band__headline {
          font-size: 30px;
        }
        .today-band__action {
          width: auto;
          flex: none;
        }
      }
    `,
  ],
  template: `
    <section class="today-band" aria-label="Hoy" [attr.aria-busy]="loading() ? 'true' : null">
      <div class="today-band__top">
        <div class="today-band__text">
          <span class="today-band__date">{{ heading() }}</span>
          @if (loading()) {
            <p class="today-band__message">Cargando el día…</p>
          } @else if (error()) {
            <p class="today-band__message">No se pudo cargar el día de hoy.</p>
            <button type="button" class="ds-btn ds-btn--soft" (click)="retry.emit()">
              Reintentar
            </button>
          } @else {
            <p class="today-band__headline">{{ headline() }}</p>
          }
        </div>
        @if (registerAllowed()) {
          <a
            class="ds-btn ds-btn--primary today-band__action"
            routerLink="/inspectors/absences"
            [queryParams]="registerParams()"
          >
            <span class="material-symbols-rounded" aria-hidden="true">add</span>
            Registrar inasistencias
          </a>
        }
      </div>

      @if (!loading() && !error() && chips().length > 0) {
        <ul class="today-chips">
          @for (chip of chips(); track chip.course) {
            <li class="today-chip">
              <span>{{ chip.course }}</span>
              <span class="today-chip__counts" aria-hidden="true">{{ chip.counts }}</span>
              <span class="sr-only">{{ chip.spoken }}</span>
            </li>
          }
        </ul>
      }
    </section>
  `,
})
export class DashboardTodayBandComponent {
  readonly loading = input(false);
  readonly error = input(false);
  readonly heading = input('');
  readonly headline = input('');
  readonly chips = input<readonly TodayChip[]>([]);
  readonly registerAllowed = input(false);
  readonly registerParams = input<Record<string, string>>({});

  readonly retry = output<void>();
}
