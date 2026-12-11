import {
  Component,
  ChangeDetectionStrategy,
  AfterViewInit,
  inject,
  viewChild,
} from '@angular/core';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatTabsModule } from '@angular/material/tabs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { User } from '../../core/models/index';
import { SealAvatarComponent } from '../../shared/components/seal-avatar/seal-avatar.component';
import type { AuditValueLabels } from '../../shared/utils/audit-event.util';
import { USER_AUDIT_TABS, UserAuditTab } from '../../shared/utils/user-audit-event.util';
import { UserAuditEventsPanelComponent } from './user-audit-events-panel.component';

export interface UserActivityDialogData {
  user: User;
  // The names of the courses and the modules of the user, so a change of
  // them is said by its name and not by its number.
  valueLabels: AuditValueLabels;
}

// The activity of one user: what the user did, what was changed on the
// account, and the accesses to it. Each list is loaded the first time it is
// opened, and keeps what it has read.
@Component({
  selector: 'app-user-activity-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatDialogModule,
    MatTabsModule,
    MatButtonModule,
    MatIconModule,
    SealAvatarComponent,
    UserAuditEventsPanelComponent,
  ],
  styles: [
    `
      :host {
        display: block;
        position: relative;
      }
      .dlg-header {
        display: flex;
        align-items: center;
        gap: 14px;
        padding: 4px 36px 16px 0;
      }
      .dlg-name {
        font-family: 'Nunito', sans-serif;
        font-size: 17px;
        font-weight: 600;
        color: var(--ink);
      }
      .dlg-meta {
        font-size: 12px;
        color: var(--muted-strong);
        margin-top: 2px;
      }
      .dlg-role {
        color: var(--accent);
        font-weight: 600;
      }
      .tab-content {
        padding: 20px 4px;
      }
      @media (max-width: 600px) {
        .dlg-meta {
          line-height: 1.5;
        }
      }
    `,
  ],
  template: `
    <button
      mat-icon-button
      [mat-dialog-close]="undefined"
      style="position:absolute;top:8px;right:8px;color:var(--muted-strong);z-index:1"
    >
      <mat-icon>close</mat-icon>
    </button>
    <mat-dialog-content style="max-height:80vh">
      <div class="dlg-header">
        <app-seal-avatar
          [size]="44"
          [initials]="(data.user.fullName || data.user.username)[0].toUpperCase()"
        />
        <div>
          <div class="dlg-name">{{ data.user.fullName || data.user.username }}</div>
          <div class="dlg-meta">
            @{{ data.user.username }} · <span class="dlg-role">{{ data.user.roleName }}</span>
          </div>
        </div>
      </div>

      <mat-tab-group
        [selectedIndex]="selectedTabIndex"
        (selectedTabChange)="onTabChange($event.index)"
        style="background:var(--paper);border-radius:16px;border:1px solid var(--border);overflow:hidden"
      >
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >history</mat-icon
            >
            Actividad
          </ng-template>
          <div class="tab-content">
            <app-user-audit-events-panel
              #activityPanel
              [userId]="data.user.id"
              tab="activity"
              [valueLabels]="data.valueLabels"
            />
          </div>
        </mat-tab>

        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >manage_history</mat-icon
            >
            Cambios
          </ng-template>
          <div class="tab-content">
            <app-user-audit-events-panel
              #changesPanel
              [userId]="data.user.id"
              tab="changes"
              [valueLabels]="data.valueLabels"
            />
          </div>
        </mat-tab>

        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >login</mat-icon
            >
            Accesos
          </ng-template>
          <div class="tab-content">
            <app-user-audit-events-panel
              #accessesPanel
              [userId]="data.user.id"
              tab="accesses"
              [valueLabels]="data.valueLabels"
            />
          </div>
        </mat-tab>
      </mat-tab-group>
    </mat-dialog-content>
  `,
})
export class UserActivityDialogComponent implements AfterViewInit {
  readonly data = inject<UserActivityDialogData>(MAT_DIALOG_DATA);

  // Each list has its own name: three references of the same type would
  // all point at the first panel.
  readonly activityPanel = viewChild.required<UserAuditEventsPanelComponent>('activityPanel');
  readonly changesPanel = viewChild.required<UserAuditEventsPanelComponent>('changesPanel');
  readonly accessesPanel = viewChild.required<UserAuditEventsPanelComponent>('accessesPanel');

  selectedTabIndex = 0;

  // The list of the activity is read when the dialog opens; the other two
  // are read the first time they are opened, and never again.
  private readonly loadedTabs = new Set<UserAuditTab>(['activity']);

  ngAfterViewInit(): void {
    void this.activityPanel().load();
  }

  onTabChange(index: number): void {
    const tab = USER_AUDIT_TABS[index];
    if (!tab || this.loadedTabs.has(tab)) return;
    this.loadedTabs.add(tab);
    if (tab === 'changes') {
      void this.changesPanel().load();
      return;
    }
    if (tab === 'accesses') void this.accessesPanel().load();
  }
}
