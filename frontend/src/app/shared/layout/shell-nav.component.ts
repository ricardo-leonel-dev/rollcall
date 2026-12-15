import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { SectionItem, SubNavItem } from '../../core/nav-items';

@Component({
  selector: 'app-shell-nav',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatTooltipModule],
  host: {
    '[class.panel]': "variant() === 'panel'",
    '[class.collapsed]': 'collapsed()',
  },
  styles: [
    `
      :host {
        display: flex;
        flex-direction: column;
        min-height: 0;
        flex: 1;
      }

      .nav {
        display: flex;
        flex-direction: column;
        gap: 20px;
        min-height: 0;
        overflow-y: auto;
      }

      :host(.panel) .nav {
        gap: 16px;
      }

      :host(.collapsed) .nav {
        gap: 8px;
      }

      :host(.collapsed) .nav-link {
        width: 56px;
        padding: 0;
        justify-content: center;
      }

      .nav-link {
        display: flex;
        align-items: center;
        gap: 12px;
        min-height: 44px;
        padding: 0 14px;
        border-radius: 12px;
        color: var(--color-ink);
        font-size: 15px;
        font-weight: 400;
        text-decoration: none;
        background: transparent;
        box-sizing: border-box;
        transition: background-color 120ms ease-out;
      }

      :host(.panel) .nav-link {
        min-height: 48px;
        font-size: 16px;
      }

      .nav-link:hover {
        background: var(--color-fill);
      }

      .nav-link.back {
        color: var(--color-muted);
      }

      .nav-link.current,
      .nav-link.current:hover {
        background: var(--color-acc-soft);
        color: var(--color-acc-ink);
        font-weight: 600;
      }

      .nav-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .nav-section {
        padding: 0 14px;
        font-size: 13px;
        font-weight: 600;
        color: var(--color-muted);
        text-transform: none;
      }

      .nav-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .nav-icon {
        font-size: 22px !important;
        width: 22px;
        height: 22px;
        line-height: 1;
        overflow: hidden;
        flex: none;
      }
    `,
  ],
  template: `
    <nav class="nav" [attr.aria-label]="section()?.label ?? null">
      <a
        class="nav-link back"
        routerLink="/home"
        (click)="navigate.emit()"
        [attr.aria-label]="collapsed() ? 'Inicio' : null"
        [matTooltip]="collapsed() && variant() === 'rail' ? 'Inicio' : ''"
        matTooltipPosition="right"
      >
        <span class="material-symbols-rounded nav-icon" aria-hidden="true">arrow_back</span>
        @if (!collapsed()) {
          <span class="nav-label">Inicio</span>
        }
      </a>

      @if (section(); as currentSection) {
        <div class="nav-group">
          @if (!collapsed()) {
            <span class="nav-section">{{ currentSection.label }}</span>
          }
          <ul class="nav-list">
            @for (item of items(); track item.label) {
              <li>
                <a
                  class="nav-link"
                  [class.current]="isCurrent(item)"
                  [attr.aria-current]="isCurrent(item) ? 'page' : null"
                  [routerLink]="item.route"
                  [queryParams]="item.queryParams ?? null"
                  (click)="navigate.emit()"
                  [attr.aria-label]="collapsed() ? item.label : null"
                  [matTooltip]="collapsed() && variant() === 'rail' ? item.label : ''"
                  matTooltipPosition="right"
                >
                  <span
                    class="material-symbols-rounded nav-icon"
                    aria-hidden="true"
                    [class.icon-filled]="isCurrent(item)"
                    >{{ item.icon }}</span
                  >
                  @if (!collapsed()) {
                    <span class="nav-label">{{ item.label }}</span>
                  }
                </a>
              </li>
            }
          </ul>
        </div>
      }
    </nav>
  `,
})
export class ShellNavComponent {
  readonly section = input<SectionItem | null>(null);
  readonly items = input<readonly SubNavItem[]>([]);
  readonly currentItem = input<SubNavItem | null>(null);
  readonly variant = input<'rail' | 'panel'>('rail');
  readonly collapsed = input(false);
  readonly navigate = output<void>();

  isCurrent(item: SubNavItem): boolean {
    return this.currentItem() === item;
  }
}
