import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { resolveAvatarPreset } from '../../features/profile/profile.component';

@Component({
  selector: 'app-shell-avatar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: inline-flex;
        flex: none;
      }

      .preset {
        color: var(--color-on-acc);
      }

      .avatar-icon {
        font-size: 20px !important;
        line-height: 1;
      }
    `,
  ],
  template: `
    <span
      class="ds-avatar"
      [class.preset]="!!preset()"
      [style.--ds-avatar-size]="size() + 'px'"
      [style.background]="preset()?.color ?? null"
    >
      @if (isUploaded()) {
        <img [src]="avatarUrl()" alt="" />
      } @else if (preset(); as avatarPreset) {
        <span class="material-symbols-rounded avatar-icon" aria-hidden="true">{{
          avatarPreset.icon
        }}</span>
      } @else {
        {{ initials() }}
      }
    </span>
  `,
})
export class ShellAvatarComponent {
  private readonly auth = inject(AuthService);

  readonly size = input(36);

  readonly avatarUrl = computed(() => this.auth.currentUser()?.avatarUrl ?? null);
  readonly isUploaded = computed(() => !!this.avatarUrl()?.startsWith('/api/uploads/'));
  readonly preset = computed(() => resolveAvatarPreset(this.avatarUrl()));
  readonly initials = computed(() => {
    const name = this.auth.currentUser()?.fullName ?? this.auth.currentUser()?.username ?? '?';
    return name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0])
      .join('')
      .toUpperCase();
  });
}

@Component({
  selector: 'app-user-menu',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatMenuModule, ShellAvatarComponent],
  styles: [
    `
      .user-button {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        min-height: 44px;
        padding: 4px 10px 4px 4px;
        border: 0;
        border-color: transparent;
        border-radius: 999px;
        background: transparent;
        color: var(--color-ink);
        font: inherit;
        cursor: pointer;
        transition: background-color 120ms ease-out;
      }

      .user-button.compact {
        padding: 4px;
      }

      .user-button:hover {
        background: var(--color-fill);
      }

      .user-text {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        line-height: 1.25;
      }

      .user-name {
        font-size: 14px;
        font-weight: 600;
        color: var(--color-ink);
        white-space: nowrap;
      }

      .user-role {
        font-size: 13px;
        font-weight: 400;
        color: var(--color-muted);
        white-space: nowrap;
      }

      .chevron {
        font-size: 20px !important;
        width: 20px;
        height: 20px;
        line-height: 1;
        color: var(--color-muted);
        flex: none;
      }

      .menu-header {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 8px 16px 10px;
        line-height: 1.25;
      }

      .menu-name {
        font-size: 14px;
        font-weight: 600;
        color: var(--color-ink);
      }

      .menu-role {
        font-size: 13px;
        color: var(--color-muted);
      }

      .menu-icon {
        font-size: 20px !important;
        width: 20px;
        height: 20px;
        line-height: 1;
        margin-right: 12px;
        flex: none;
      }
    `,
  ],
  template: `
    <button
      type="button"
      class="user-button"
      [class.compact]="compact()"
      [attr.aria-label]="'Menú de usuario: ' + displayName()"
      aria-haspopup="menu"
      [matMenuTriggerFor]="userMenu"
    >
      <app-shell-avatar />
      @if (!compact()) {
        <span class="user-text">
          <span class="user-name">{{ displayName() }}</span>
          <span class="user-role">{{ auth.roleName() }}</span>
        </span>
      }
      @if (chevron()) {
        <span class="material-symbols-rounded chevron" aria-hidden="true">expand_more</span>
      }
    </button>
    <mat-menu #userMenu="matMenu">
      <div class="menu-header">
        <span class="menu-name">{{ displayName() }}</span>
        <span class="menu-role">{{ auth.roleName() }}</span>
      </div>
      <button mat-menu-item type="button" (click)="openProfile()">
        <span class="material-symbols-rounded menu-icon" aria-hidden="true">settings</span>
        <span>Mi perfil</span>
      </button>
      <button mat-menu-item type="button" (click)="auth.logout()">
        <span class="material-symbols-rounded menu-icon" aria-hidden="true">logout</span>
        <span>Cerrar sesión</span>
      </button>
    </mat-menu>
  `,
})
export class UserMenuComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly compact = input(false);
  readonly chevron = input(true);

  readonly displayName = computed(
    () => this.auth.currentUser()?.fullName ?? this.auth.currentUser()?.username ?? '',
  );

  openProfile(): void {
    this.router.navigate(['/profile']);
  }
}
