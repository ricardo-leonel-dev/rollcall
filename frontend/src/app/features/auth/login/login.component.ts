import { Component, ChangeDetectionStrategy, signal, inject } from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { AuthService } from '../../../core/services/auth.service';
import { ThemeService } from '../../../core/services/theme.service';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatProgressSpinnerModule],
  styles: [
    `
      :host {
        display: block;
        min-height: 100vh;
        background: var(--color-bg);
        color: var(--color-ink);
      }

      .login-shell {
        position: relative;
        display: grid;
        grid-template-columns: 5fr 6fr;
        min-height: 100vh;
      }

      .brand-panel {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 40px;
        padding: 64px 72px;
        background: var(--color-brand-panel);
        color: var(--color-on-brand-panel);
      }

      .brand {
        display: flex;
        align-items: center;
        gap: 12px;
      }

      .brand svg {
        flex: none;
        display: block;
      }

      .brand-name {
        font-size: 18px;
        font-weight: 600;
      }

      .brand-body {
        display: flex;
        flex-direction: column;
        gap: 40px;
      }

      .brand-headline {
        margin: 0;
        max-width: 460px;
        font-size: 44px;
        font-weight: 600;
        line-height: 1.1;
        letter-spacing: -0.02em;
      }

      .brand-features {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 28px 32px;
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .brand-feature {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding-top: 16px;
        border-top: 1px solid var(--color-brand-panel-line);
      }

      .brand-feature-label {
        font-size: 16px;
        font-weight: 600;
      }

      .brand-feature-desc {
        font-size: 14px;
        line-height: 1.45;
        color: var(--color-on-brand-panel-2);
      }

      .form-panel {
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 48px;
      }

      .login-card {
        display: flex;
        flex-direction: column;
        gap: 20px;
        width: 100%;
        max-width: 440px;
        padding: 40px;
        border-radius: 24px;
        background: var(--color-card);
        box-shadow: var(--shadow-card);
      }

      .card-head {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .card-title {
        margin: 0;
        font-size: 26px;
        font-weight: 600;
        letter-spacing: -0.01em;
      }

      .card-sub {
        margin: 0;
        font-size: 15px;
        color: var(--color-muted);
      }

      .login-alert {
        padding: 12px 14px;
        border-radius: 14px;
        background: var(--color-err-bg);
        color: var(--color-err-ink);
        font-size: 15px;
        line-height: 1.45;
      }

      .field {
        display: flex;
        flex-direction: column;
      }

      .password-wrap {
        position: relative;
        display: flex;
      }

      .password-wrap .ds-input {
        padding-right: 56px;
      }

      .password-toggle {
        position: absolute;
        top: 4px;
        right: 4px;
      }

      .remember {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 44px;
        font-size: 15px;
        cursor: pointer;
      }

      .remember input {
        width: 20px;
        height: 20px;
        margin: 0;
        accent-color: var(--color-acc);
      }

      .submit {
        width: 100%;
      }

      /* The spinner sits on the primary button, so it has to be drawn in the
         button's own text colour: with the default role it would be acc on
         acc, and the loading state would only be the button at 50%. */
      .submit .mat-mdc-progress-spinner {
        --mat-progress-spinner-active-indicator-color: var(--color-on-acc);
      }

      .theme-toggle {
        position: absolute;
        top: 32px;
        right: 40px;
        z-index: 1;
      }

      .login-card.is-leaving {
        opacity: 0;
        transition: opacity 150ms ease-out;
      }

      .login-card.is-shaking {
        animation: login-shake 400ms ease-in-out;
      }

      @keyframes login-shake {
        0%,
        100% {
          transform: translateX(0);
        }
        20% {
          transform: translateX(-6px);
        }
        45% {
          transform: translateX(4px);
        }
        70% {
          transform: translateX(-2px);
        }
      }

      @media (max-width: 1023px) {
        .login-shell {
          display: flex;
          flex-direction: column;
        }

        .brand-panel {
          gap: 28px;
          padding: 56px 24px 72px;
        }

        .brand-name {
          font-size: 16px;
        }

        .brand-headline {
          font-size: 28px;
          line-height: 1.15;
        }

        .brand-features {
          display: none;
        }

        .form-panel {
          align-items: stretch;
          margin-top: -44px;
          padding: 0 16px 24px;
        }

        .login-card {
          max-width: none;
          padding: 24px 20px;
        }

        /* On the phone the button lives on the band: 44px, icon only,
           translucent white with the panel's own text colour. */
        .theme-toggle {
          top: 56px;
          right: 24px;
          width: 44px;
          padding: 0;
          background: var(--color-brand-panel-line);
          color: var(--color-on-brand-panel);
        }

        .theme-toggle-label {
          display: none;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .login-card.is-leaving {
          transition: none;
        }

        .login-card.is-shaking {
          animation: none;
        }
      }
    `,
  ],
  template: `
    <div class="login-shell">
      <section class="brand-panel" aria-label="Sistema de Asistencia">
        <div class="brand">
          <svg aria-hidden="true" width="30" height="30" viewBox="0 0 32 32">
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
          <span class="brand-name">Sistema de Asistencia</span>
        </div>
        <div class="brand-body">
          <p class="brand-headline">Sistema de gestión de asistencia escolar</p>
          <ul class="brand-features">
            @for (f of features; track f.label) {
              <li class="brand-feature">
                <span class="brand-feature-label">{{ f.label }}</span>
                <span class="brand-feature-desc">{{ f.desc }}</span>
              </li>
            }
          </ul>
        </div>
      </section>

      <main class="form-panel">
        <form
          class="login-card"
          [class.is-leaving]="loginSuccess()"
          [class.is-shaking]="showEraseAnim()"
          (ngSubmit)="onLogin()"
        >
          <div class="card-head">
            <h1 class="card-title">Bienvenido</h1>
            <p class="card-sub">Ingresa tus credenciales para continuar</p>
          </div>

          @if (error()) {
            <div class="login-alert" role="alert">{{ error() }}</div>
          }

          <div class="field">
            <label class="ds-label" for="login-username">Usuario</label>
            <input
              class="ds-input"
              id="login-username"
              name="username"
              [(ngModel)]="username"
              required
              autocomplete="username"
            />
          </div>

          <div class="field">
            <label class="ds-label" for="login-password">Contraseña</label>
            <div class="password-wrap">
              <input
                class="ds-input"
                id="login-password"
                name="password"
                [(ngModel)]="password"
                [type]="showPass() ? 'text' : 'password'"
                [attr.aria-invalid]="error() ? 'true' : null"
                required
                autocomplete="current-password"
              />
              <button
                type="button"
                class="ds-icon-btn password-toggle"
                [attr.aria-label]="showPass() ? 'Ocultar contraseña' : 'Mostrar contraseña'"
                [attr.aria-pressed]="showPass()"
                (click)="showPass.set(!showPass())"
              >
                <span class="material-symbols-rounded" aria-hidden="true">{{
                  showPass() ? 'visibility_off' : 'visibility'
                }}</span>
              </button>
            </div>
          </div>

          <label class="remember">
            <input type="checkbox" name="rememberMe" [(ngModel)]="rememberMe" />
            <span>Recuérdame</span>
          </label>

          <button
            type="submit"
            class="ds-btn ds-btn--primary ds-btn--lg submit"
            [disabled]="loading()"
          >
            @if (loading()) {
              <mat-spinner diameter="20"></mat-spinner>
            }
            Iniciar sesión
          </button>
        </form>
      </main>

      <button
        type="button"
        class="ds-btn ds-btn--soft theme-toggle"
        [attr.aria-label]="theme.dark() ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'"
        (click)="theme.toggle()"
      >
        <span class="material-symbols-rounded" aria-hidden="true">{{
          theme.dark() ? 'light_mode' : 'dark_mode'
        }}</span>
        <span class="theme-toggle-label">{{ theme.dark() ? 'Modo claro' : 'Modo oscuro' }}</span>
      </button>
    </div>
  `,
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly theme = inject(ThemeService);
  username = '';
  password = '';
  rememberMe = true;
  readonly loading = signal(false);
  readonly error = signal('');
  readonly showPass = signal(false);
  readonly loginSuccess = signal(false);
  readonly showEraseAnim = signal(false);

  readonly features = [
    {
      label: 'Registro por foto',
      desc: 'IA detecta inasistencias desde fotos de lista',
    },
    {
      label: 'Dashboard en tiempo real',
      desc: 'Estadísticas y reportes por curso y período',
    },
    {
      label: 'Justificaciones',
      desc: 'Gestión de justificaciones con trazabilidad',
    },
    { label: 'Exportación Excel', desc: 'Reportes listos para entregar a DECE' },
  ];

  async onLogin(): Promise<void> {
    if (!this.username || !this.password) return;
    this.loading.set(true);
    this.error.set('');
    let success = false;
    try {
      await this.auth.loginSetup(this.username, this.password, this.rememberMe);
      success = true;
    } catch (err: any) {
      this.error.set(
        err?.error?.error ??
          'Usuario o contraseña incorrectos. Revisa las mayúsculas e intenta de nuevo.',
      );
      this.showEraseAnim.set(true);
      setTimeout(() => this.showEraseAnim.set(false), 950);
    } finally {
      this.loading.set(false);
    }
    if (success) {
      this.loginSuccess.set(true);
      await new Promise<void>((r) => setTimeout(r, 650));
      this.router.navigate(['/home']);
    }
  }
}
