import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { AuthService } from '../../core/services/auth.service';

@Component({
  selector: 'app-shell-brand',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
      }

      .brand {
        display: flex;
        align-items: center;
        gap: 12px;
        min-width: 0;
        color: var(--color-acc);
      }

      svg {
        flex: none;
        display: block;
      }

      .brand-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
        line-height: 1.2;
      }

      .brand-name {
        font-size: 16px;
        font-weight: 600;
        color: var(--color-ink);
        white-space: nowrap;
      }

      .brand-sub {
        font-size: 13px;
        font-weight: 400;
        color: var(--color-muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    `,
  ],
  template: `
    <div class="brand">
      <svg
        aria-hidden="true"
        [attr.width]="logoSize()"
        [attr.height]="logoSize()"
        viewBox="0 0 32 32"
      >
        <rect
          x="1.5"
          y="1.5"
          width="29"
          height="29"
          rx="8"
          fill="none"
          stroke="currentColor"
          stroke-width="3"
        />
        <path
          d="M9 16.5l4.5 4.5L23 11"
          fill="none"
          stroke="currentColor"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      @if (!compact()) {
        <span class="brand-text">
          <span class="brand-name">Sistema de Asistencia</span>
          @if (institutionName()) {
            <span class="brand-sub">{{ institutionName() }}</span>
          }
        </span>
      }
    </div>
  `,
})
export class ShellBrandComponent {
  private readonly auth = inject(AuthService);

  readonly compact = input(false);
  readonly logoSize = input(28);
  readonly institutionName = computed(() => this.auth.activeInstitution()?.name ?? null);
}
