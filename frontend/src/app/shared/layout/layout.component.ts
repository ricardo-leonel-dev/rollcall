import {
  Component,
  ChangeDetectionStrategy,
  ElementRef,
  OnInit,
  signal,
  computed,
  inject,
  effect,
  viewChild,
} from '@angular/core';
import { RouterOutlet, Router, NavigationEnd } from '@angular/router';
import { BreakpointObserver } from '@angular/cdk/layout';
import { A11yModule } from '@angular/cdk/a11y';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { InstitutionContextService } from '../../core/services/institution-context.service';
import { AcademicYearContextService } from '../../core/services/academic-year-context.service';
import { QuarterContextService } from '../../core/services/quarter-context.service';
import { ThemeService } from '../../core/services/theme.service';
import { SECTIONS, SubNavItem } from '../../core/nav-items';
import { ShellBrandComponent } from './shell-brand.component';
import { ShellNavComponent } from './shell-nav.component';
import { ContextPillsComponent } from './context-pills.component';
import { ShellAvatarComponent, UserMenuComponent } from './user-menu.component';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet,
    ShellBrandComponent,
    ShellNavComponent,
    ContextPillsComponent,
    UserMenuComponent,
    ShellAvatarComponent,
    A11yModule,
  ],
  host: { class: 'shell-root' },
  styles: [
    `
      :host {
        display: flex;
        height: 100dvh;
        overflow: hidden;
        background: var(--color-bg);
        color: var(--color-ink);
      }

      .shell-rail {
        width: 280px;
        flex: none;
        background: var(--color-card);
        border-right: 1px solid var(--color-line);
        display: flex;
        flex-direction: column;
        padding: 20px 16px;
        box-sizing: border-box;
        overflow: hidden;
        transition: width 200ms ease-out;
      }

      .shell-rail.collapsed {
        width: 80px;
        padding: 20px 12px;
      }

      .rail-brand {
        padding: 4px 8px 24px;
      }

      .shell-rail.collapsed .rail-brand {
        padding: 4px 0 24px;
        display: flex;
        justify-content: center;
      }

      .shell-main {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      .top-bar {
        flex: none;
        display: flex;
        align-items: center;
        box-sizing: border-box;
        background: var(--color-card);
        border-bottom: 1px solid var(--color-line);
      }

      .desktop-top {
        height: 72px;
        gap: 12px;
        padding: 0 32px;
      }

      .mobile-top {
        height: 64px;
        gap: 4px;
        padding: 0 8px 0 16px;
      }

      .mobile-title {
        flex: 1;
        min-width: 0;
        font-size: 17px;
        font-weight: 600;
        color: var(--color-ink);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .menu-toggle {
        margin-left: -12px;
      }

      .top-spacer {
        flex: 1;
      }

      .shell-divider {
        width: 1px;
        height: 28px;
        flex: none;
        margin: 0 4px;
        background: var(--color-line);
      }

      .shell-content {
        flex: 1;
        overflow-y: auto;
        padding: 32px;
        box-sizing: border-box;
        background: var(--color-bg);
      }

      .home-context {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 16px;
        align-items: flex-start;
      }

      .content-loading {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 100%;
        color: var(--color-muted);
        font-size: 14px;
      }

      .shell-scrim {
        position: fixed;
        inset: 0;
        z-index: 55;
        background: var(--color-scrim);
      }

      .shell-panel {
        position: fixed;
        top: 0;
        bottom: 0;
        left: 0;
        z-index: 60;
        width: min(320px, calc(100vw - 48px));
        box-sizing: border-box;
        background: var(--color-card);
        border-radius: 0 24px 24px 0;
        padding: 16px 12px 20px;
        display: flex;
        flex-direction: column;
        gap: 16px;
        transform: translateX(-100%);
        visibility: hidden;
        transition: transform 200ms ease-out;
      }

      .shell-panel.open {
        transform: translateX(0);
        visibility: visible;
      }

      .panel-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 0 4px 0 8px;
        flex: none;
      }

      .panel-header app-shell-brand {
        flex: 1;
        min-width: 0;
      }

      .panel-footer {
        flex: none;
        display: flex;
        flex-direction: column;
        gap: 8px;
        border-top: 1px solid var(--color-line);
        padding-top: 16px;
      }

      .panel-user {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 8px 4px 0 8px;
        min-width: 0;
      }

      .panel-user-text {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        line-height: 1.3;
      }

      .panel-user-name {
        font-size: 15px;
        font-weight: 600;
        color: var(--color-ink);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .panel-user-role {
        font-size: 13px;
        color: var(--color-muted);
        white-space: nowrap;
      }

      @media (max-width: 767px) {
        .shell-content {
          padding: 16px;
        }
      }
    `,
  ],
  template: `
    @if (showSidebar() && !isMobile()) {
      <aside class="shell-rail" [class.collapsed]="collapsed()">
        <div class="rail-brand">
          <app-shell-brand [compact]="collapsed()" />
        </div>
        <app-shell-nav
          variant="rail"
          [section]="activeSectionData()"
          [items]="visibleSubnav()"
          [currentItem]="currentItem()"
          [collapsed]="collapsed()"
          (navigate)="closeMobile()"
        />
      </aside>
    }

    <div class="shell-main">
      <header
        class="top-bar"
        [class.mobile-top]="isMobile()"
        [class.desktop-top]="!isMobile()"
        role="banner"
      >
        @if (isMobile()) {
          @if (showSidebar()) {
            <button
              #menuButton
              type="button"
              class="ds-icon-btn"
              aria-label="Abrir menú"
              [attr.aria-expanded]="mobileOpen() ? 'true' : 'false'"
              (click)="toggleMenu()"
            >
              <span class="material-symbols-rounded" aria-hidden="true">menu</span>
            </button>
            <span class="mobile-title">{{ screenTitle() }}</span>
          } @else {
            <app-shell-brand [compact]="true" [logoSize]="26" />
            <span class="top-spacer"></span>
          }
          <button
            type="button"
            class="ds-icon-btn theme-toggle"
            [attr.aria-label]="theme.dark() ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'"
            (click)="theme.toggle()"
          >
            <span class="material-symbols-rounded" aria-hidden="true">{{
              theme.dark() ? 'light_mode' : 'dark_mode'
            }}</span>
          </button>
          <app-user-menu [compact]="true" [chevron]="false" />
        } @else {
          @if (showSidebar()) {
            <button
              type="button"
              class="ds-icon-btn menu-toggle"
              [attr.aria-label]="collapsed() ? 'Expandir menú' : 'Contraer menú'"
              [attr.aria-expanded]="collapsed() ? 'false' : 'true'"
              (click)="toggleMenu()"
            >
              <span class="material-symbols-rounded" aria-hidden="true">{{
                collapsed() ? 'left_panel_open' : 'left_panel_close'
              }}</span>
            </button>
          } @else {
            <app-shell-brand />
          }
          <span class="top-spacer"></span>
          <button
            type="button"
            class="ds-icon-btn theme-toggle"
            [attr.aria-label]="theme.dark() ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'"
            (click)="theme.toggle()"
          >
            <span class="material-symbols-rounded" aria-hidden="true">{{
              theme.dark() ? 'light_mode' : 'dark_mode'
            }}</span>
          </button>
          <app-context-pills layout="row" />
          <span class="shell-divider" aria-hidden="true"></span>
          <app-user-menu [compact]="isTablet()" />
        }
      </header>

      <main class="shell-content">
        @if (isMobile() && !showSidebar()) {
          <div class="home-context">
            <app-context-pills layout="row" />
          </div>
        }
        @if (institutionReady()) {
          <router-outlet />
        } @else {
          <div class="content-loading">Cargando…</div>
        }
      </main>
    </div>

    @if (isMobile() && showSidebar()) {
      @if (mobileOpen()) {
        <div class="shell-scrim" aria-hidden="true" (click)="closeMobile()"></div>
      }
      <div
        class="shell-panel"
        [class.open]="mobileOpen()"
        role="dialog"
        aria-modal="true"
        aria-label="Menú"
        [cdkTrapFocus]="mobileOpen()"
        [cdkTrapFocusAutoCapture]="mobileOpen()"
        (keydown.escape)="closeMobile()"
      >
        <div class="panel-header">
          <app-shell-brand />
          <button
            type="button"
            class="ds-icon-btn"
            aria-label="Cerrar menú"
            (click)="closeMobile()"
          >
            <span class="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>
        <app-shell-nav
          variant="panel"
          [section]="activeSectionData()"
          [items]="visibleSubnav()"
          [currentItem]="currentItem()"
          (navigate)="closeMobile()"
        />
        <div class="panel-footer">
          <app-context-pills layout="stack" />
          <div class="panel-user">
            <app-shell-avatar />
            <div class="panel-user-text">
              <span class="panel-user-name">{{ displayName() }}</span>
              <span class="panel-user-role">{{ auth.roleName() }}</span>
            </div>
            <button
              type="button"
              class="ds-icon-btn"
              aria-label="Mi perfil"
              (click)="openProfileFromPanel()"
            >
              <span class="material-symbols-rounded" aria-hidden="true">settings</span>
            </button>
            <button
              type="button"
              class="ds-icon-btn"
              aria-label="Cerrar sesión"
              (click)="auth.logout()"
            >
              <span class="material-symbols-rounded" aria-hidden="true">logout</span>
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class LayoutComponent implements OnInit {
  readonly auth = inject(AuthService);
  readonly institutionContext = inject(InstitutionContextService);
  readonly academicYearContext = inject(AcademicYearContextService);
  readonly quarterContext = inject(QuarterContextService);
  readonly theme = inject(ThemeService);
  private readonly router = inject(Router);
  private readonly bp = inject(BreakpointObserver);
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuButton');

  constructor() {
    effect(() => {
      if (this.isTablet()) {
        this.collapsed.set(true);
      }
    });
    effect(() => {
      if (!this.isMobile()) {
        this.mobileOpen.set(false);
      }
    });
  }

  readonly institutionReady = signal(false);

  async ngOnInit(): Promise<void> {
    if (this.auth.isSuperAdmin()) {
      await this.institutionContext.loadInstitutions();
    }
    await this.academicYearContext.load();
    await this.quarterContext.load();
    this.institutionReady.set(true);
  }

  readonly isMobile = toSignal(this.bp.observe('(max-width: 767px)').pipe(map((r) => r.matches)), {
    initialValue: false,
  });

  readonly isTablet = toSignal(
    this.bp.observe('(min-width: 768px) and (max-width: 1023px)').pipe(map((r) => r.matches)),
    { initialValue: false },
  );

  readonly collapsed = signal(false);
  readonly mobileOpen = signal(false);

  toggleMenu(): void {
    if (this.isMobile()) {
      this.mobileOpen.update((v) => !v);
    } else {
      this.collapsed.update((v) => !v);
    }
  }

  closeMobile(): void {
    if (!this.mobileOpen()) return;
    this.mobileOpen.set(false);
    if (this.isMobile() && this.showSidebar()) {
      setTimeout(() => this.menuButton()?.nativeElement.focus());
    }
  }

  openProfileFromPanel(): void {
    void this.router.navigate(['/profile']);
    this.closeMobile();
  }

  readonly displayName = computed(
    () => this.auth.currentUser()?.fullName ?? this.auth.currentUser()?.username ?? '',
  );

  readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );

  readonly activeSection = computed(() => {
    const segment = this.currentUrl().split('?')[0].split('/')[1] ?? '';
    return segment && segment !== 'home' ? segment : null;
  });

  readonly showSidebar = computed(() => !!this.activeSection());

  readonly activeSectionData = computed(
    () => SECTIONS.find((s) => s.key === this.activeSection()) ?? null,
  );

  readonly visibleSubnav = computed(() => {
    const section = this.activeSectionData();
    if (!section) return [];
    return section.subnav.filter((item) => {
      if (item.superAdminOnly && !this.auth.isSuperAdmin()) return false;
      if (item.moduleKey) return this.auth.canAccessModule(item.moduleKey);
      return true;
    });
  });

  readonly currentItem = computed<SubNavItem | null>(
    () => this.visibleSubnav().find((i) => this.isSubnavActive(i)) ?? null,
  );

  readonly screenTitle = computed(
    () => this.currentItem()?.label ?? this.activeSectionData()?.label ?? '',
  );

  isSubnavActive(item: SubNavItem): boolean {
    const url = this.currentUrl();
    const qIdx = url.indexOf('?');
    const pathname = qIdx >= 0 ? url.slice(0, qIdx) : url;
    const search = qIdx >= 0 ? url.slice(qIdx + 1) : '';
    if (pathname !== item.route) return false;
    if (!item.queryParams || Object.keys(item.queryParams).length === 0) return true;
    const params = new URLSearchParams(search);
    return Object.entries(item.queryParams).every(([k, v]) => params.get(k) === v);
  }
}
