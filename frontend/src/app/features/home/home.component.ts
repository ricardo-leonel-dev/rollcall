import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { SECTIONS } from '../../core/nav-items';
import { homeModules } from './home-modules';
import type { HomeScreen } from './home-modules';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  styles: [
    `
      .home {
        display: flex;
        flex-direction: column;
        gap: 32px;
        width: 100%;
        max-width: 1120px;
        margin: 0 auto;
        padding: 24px 0 56px;
        box-sizing: border-box;
      }

      .home-head {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .home-title {
        margin: 0;
        font-size: 26px;
        font-weight: 600;
        letter-spacing: -0.02em;
        color: var(--color-ink);
      }

      .home-subtitle {
        margin: 0;
        font-size: 15px;
        color: var(--color-muted);
      }

      .home-rows {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
      }

      .home-row {
        display: grid;
        grid-template-columns: 340px minmax(0, 1fr);
        gap: 32px;
        align-items: start;
        padding: 24px 0;
      }

      .home-row:first-child {
        padding-top: 4px;
      }

      .home-row:last-child {
        padding-bottom: 4px;
      }

      .home-row + .home-row {
        border-top: 1px solid var(--color-line);
      }

      .home-module {
        display: flex;
        align-items: flex-start;
        gap: 16px;
        width: 100%;
        margin: 0;
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--color-ink);
        font: inherit;
        text-align: left;
      }

      button.home-module {
        cursor: pointer;
      }

      .home-module-icon {
        flex: none;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 52px;
        height: 52px;
        border-radius: 14px;
        background: var(--color-acc-soft);
        color: var(--color-acc);
      }

      .home-module-icon--upcoming {
        background: var(--color-fill);
        color: var(--color-muted);
      }

      .home-module-icon .material-symbols-rounded {
        font-size: 28px !important;
        line-height: 1;
      }

      .home-module-text {
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
      }

      .home-module-name {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 19px;
        font-weight: 600;
      }

      .home-module-desc {
        font-size: 15px;
        line-height: 1.5;
        color: var(--color-muted);
      }

      .home-module-arrow {
        display: none;
        flex: none;
        font-size: 22px !important;
        color: var(--color-acc-ink);
      }

      .home-screens {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        min-width: 0;
        padding-top: 6px;
      }

      .home-screens .ds-btn {
        flex: none;
        white-space: nowrap;
      }

      @media (max-width: 767px) {
        .home {
          gap: 16px;
          padding: 8px 0 24px;
        }

        .home-row {
          display: flex;
          flex-direction: column;
          align-items: stretch;
          gap: 12px;
          padding: 16px 0;
        }

        .home-module {
          align-items: center;
          gap: 12px;
        }

        .home-module-icon {
          width: 40px;
          height: 40px;
          border-radius: 12px;
        }

        .home-module-icon .material-symbols-rounded {
          font-size: 21px !important;
        }

        .home-module-text {
          flex: 1;
        }

        .home-module-name {
          justify-content: space-between;
          font-size: 17px;
        }

        .home-module-desc {
          display: none;
        }

        .home-module-arrow {
          display: flex;
        }

        .home-screens {
          flex-wrap: nowrap;
          overflow-x: auto;
          margin: 0 -24px;
          padding: 0 24px;
        }

        /* The row itself opens the module; its arrow replaces the button. */
        .home-screens--row-only {
          display: none;
        }
      }
    `,
  ],
  template: `
    <div class="home">
      <div class="home-head">
        <h1 class="home-title">Bienvenido{{ firstName() ? ', ' + firstName() : '' }}</h1>
        <p class="home-subtitle">Selecciona un módulo para comenzar</p>
      </div>

      @if (modules().length > 0) {
        <section class="ds-card">
          <ul class="home-rows">
            @for (module of modules(); track module.key) {
              <li class="home-row">
                @if (module.entry; as entry) {
                  <button type="button" class="home-module" (click)="open(entry)">
                    <span class="home-module-icon">
                      <span class="material-symbols-rounded" aria-hidden="true">{{
                        module.icon
                      }}</span>
                    </span>
                    <span class="home-module-text">
                      <span class="home-module-name">{{ module.label }}</span>
                      <span class="home-module-desc">{{ module.description }}</span>
                    </span>
                    <span class="material-symbols-rounded home-module-arrow" aria-hidden="true"
                      >arrow_forward</span
                    >
                  </button>
                } @else {
                  <div class="home-module">
                    <span class="home-module-icon home-module-icon--upcoming">
                      <span class="material-symbols-rounded" aria-hidden="true">{{
                        module.icon
                      }}</span>
                    </span>
                    <span class="home-module-text">
                      <span class="home-module-name">
                        {{ module.label }}
                        <span class="ds-chip ds-chip--pending">Próximamente</span>
                      </span>
                      <span class="home-module-desc">{{ module.description }}</span>
                    </span>
                  </div>
                }

                <div
                  class="home-screens"
                  [class.home-screens--row-only]="rowOnlyOnMobile.has(module.key)"
                >
                  @for (screen of module.screens; track screen.label) {
                    @if (screen.available) {
                      <a
                        class="ds-btn ds-btn--soft"
                        [routerLink]="screen.route"
                        [queryParams]="screen.queryParams"
                      >
                        <span class="material-symbols-rounded" aria-hidden="true">{{
                          screen.icon
                        }}</span>
                        {{ screen.label }}
                      </a>
                    } @else {
                      <button type="button" class="ds-btn ds-btn--soft" disabled>
                        <span class="material-symbols-rounded" aria-hidden="true">{{
                          screen.icon
                        }}</span>
                        {{ screen.label }}
                      </button>
                    }
                  }
                </div>
              </li>
            }
          </ul>
        </section>
      }
    </div>
  `,
})
export class HomeComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  // On mobile these modules show only the row (with its arrow), as in the mockup.
  readonly rowOnlyOnMobile: ReadonlySet<string> = new Set(['calendar']);

  readonly firstName = computed(() => {
    const name = this.auth.currentUser()?.fullName ?? this.auth.currentUser()?.username ?? '';
    return name.split(' ')[0];
  });

  readonly modules = computed(() =>
    homeModules(SECTIONS, {
      canAccessModule: (key) => this.auth.canAccessModule(key),
      isSuperAdmin: () => this.auth.isSuperAdmin(),
    }),
  );

  open(screen: HomeScreen): void {
    void this.router.navigate([screen.route], { queryParams: screen.queryParams });
  }
}
