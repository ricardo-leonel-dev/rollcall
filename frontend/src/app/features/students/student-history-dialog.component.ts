import { Component, ChangeDetectionStrategy, OnInit, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatTabsModule } from '@angular/material/tabs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import {
  AuditEventItem,
  AuditEventPage,
  EffectivePermission,
  Enrollment,
  StudentHistorySummary,
  StudentHistorySummaryItem,
  TimelineEvent,
} from '../../core/models/index';
import { auditEventsUrl } from '../../shared/utils/audit-event.util';
import { loadOwnReadPermission } from '../../shared/utils/permission.util';
import { AuthService } from '../../core/services/auth.service';
import { TimelineComponent } from '../../shared/components/timeline/timeline.component';
import { ComingSoonComponent } from '../../shared/components/coming-soon/coming-soon.component';
import { AuditEventsListComponent } from '../../shared/components/audit-events-list/audit-events-list.component';

export interface StudentHistoryDialogData {
  enrollment: StudentHistoryEnrollmentRef;
  dateFrom: string | null;
  dateTo: string | null;
  // A withdrawn enrollment is read from the screen of the withdrawn
  // students, where its absences and justifications are already hidden: the
  // summary items show the records but do not lead anywhere.
  readOnly?: boolean;
}

// The dialog only reads these six fields of the student.
export type StudentHistoryEnrollmentRef = Pick<
  Enrollment,
  'enrollmentId' | 'courseId' | 'fullName' | 'course' | 'academicYear' | 'idNumber'
>;

const HISTORY_TAB_INDEX = 5;
// The audit trail comes after the history of the student, so the tabs that
// were already there keep their place.
const AUDIT_TAB_INDEX = 6;
const AUDIT_PAGE_SIZE = 50;

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatDialogModule,
    MatTabsModule,
    MatButtonModule,
    MatIconModule,
    TimelineComponent,
    ComingSoonComponent,
    AuditEventsListComponent,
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
      .dlg-avatar {
        width: 52px;
        height: 52px;
        border-radius: 14px;
        flex-shrink: 0;
        background: linear-gradient(135deg, var(--accent), var(--accent-2));
        color: white;
        display: flex;
        align-items: center;
        justify-content: center;
        font-family: 'Nunito', sans-serif;
        font-size: 20px;
        font-weight: 600;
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
      .tab-content {
        padding: 20px 4px;
      }
      .summary-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 14px;
      }
      @media (max-width: 640px) {
        .summary-grid {
          grid-template-columns: 1fr;
        }
      }
      .summary-card-head {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 10px;
      }
      .summary-icon {
        width: 34px;
        height: 34px;
        border-radius: 10px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .summary-total {
        font-family: 'Nunito', sans-serif;
        font-size: 20px;
        font-weight: 700;
        color: var(--ink);
      }
      .summary-label {
        font-size: 12px;
        color: var(--muted-strong);
        font-weight: 600;
      }
      .summary-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 6px;
        border-radius: 8px;
        cursor: pointer;
        transition: background 0.12s ease;
      }
      .summary-item:hover {
        background: var(--paper-deep);
      }
      .summary-item--static {
        cursor: default;
      }
      .summary-item--static:hover {
        background: transparent;
      }
      .summary-item-text {
        font-size: 13px;
        color: var(--ink-soft);
      }
      .summary-item-sub {
        font-size: 11px;
        color: var(--muted);
      }
      .summary-empty {
        font-size: 13px;
        color: var(--muted);
        padding: 6px;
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
        <div class="dlg-avatar">{{ data.enrollment.fullName?.[0] ?? '?' }}</div>
        <div>
          <div class="dlg-name">{{ data.enrollment.fullName }}</div>
          <div class="dlg-meta">
            {{ data.enrollment.course }} · {{ data.enrollment.academicYear }}
            @if (data.enrollment.idNumber) {
              · {{ data.enrollment.idNumber }}
            }
          </div>
        </div>
      </div>

      <mat-tab-group
        [(selectedIndex)]="selectedTabIndex"
        (selectedTabChange)="onTabChange($event.index)"
        style="background:var(--paper);border-radius:16px;border:1px solid var(--border);overflow:hidden"
      >
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >manage_search</mat-icon
            >
            Inspectoría
          </ng-template>
          <div class="tab-content">
            @if (loadingSummary()) {
              <div class="spinner-center" style="padding:40px 0"><div class="spinner"></div></div>
            } @else if (summary(); as s) {
              <div class="summary-grid">
                <div class="card">
                  <div class="summary-card-head">
                    <div class="summary-icon" style="background:#fee2e2">
                      <mat-icon style="color:#b91c1c">event_busy</mat-icon>
                    </div>
                    <div>
                      <div class="summary-total">{{ s.absences.total }}</div>
                      <div class="summary-label">Resumen de faltas</div>
                    </div>
                  </div>
                  @if (!s.absences.items.length) {
                    <div class="summary-empty">Sin faltas registradas</div>
                  } @else {
                    @for (item of s.absences.items; track item.id) {
                      <div
                        class="summary-item"
                        [class.summary-item--static]="data.readOnly"
                        (click)="goToAbsence(item)"
                      >
                        <div>
                          <div class="summary-item-text">Falta del {{ formatDate(item.date) }}</div>
                          <div class="summary-item-sub">
                            {{ item.isJustified ? 'Justificada' : 'Sin justificar' }}
                          </div>
                        </div>
                        @if (!data.readOnly) {
                          <mat-icon style="color:var(--muted);font-size:18px;width:18px;height:18px"
                            >chevron_right</mat-icon
                          >
                        }
                      </div>
                    }
                  }
                </div>

                <div class="card">
                  <div class="summary-card-head">
                    <div class="summary-icon" style="background:#fef3c7">
                      <mat-icon style="color:#92400e">schedule</mat-icon>
                    </div>
                    <div>
                      <div class="summary-total">{{ s.tardies.total }}</div>
                      <div class="summary-label">Resumen de atrasos</div>
                    </div>
                  </div>
                  @if (!s.tardies.items.length) {
                    <div class="summary-empty">Sin atrasos registrados</div>
                  } @else {
                    @for (item of s.tardies.items; track item.id) {
                      <div
                        class="summary-item"
                        [class.summary-item--static]="data.readOnly"
                        (click)="goToAbsence(item)"
                      >
                        <div>
                          <div class="summary-item-text">
                            Atraso del {{ formatDate(item.date) }}
                          </div>
                          <div class="summary-item-sub">
                            {{ item.isJustified ? 'Justificado' : 'Sin justificar' }}
                          </div>
                        </div>
                        @if (!data.readOnly) {
                          <mat-icon style="color:var(--muted);font-size:18px;width:18px;height:18px"
                            >chevron_right</mat-icon
                          >
                        }
                      </div>
                    }
                  }
                </div>

                <div class="card">
                  <div class="summary-card-head">
                    <div class="summary-icon" style="background:#d1fae5">
                      <mat-icon style="color:#15803d">fact_check</mat-icon>
                    </div>
                    <div>
                      <div class="summary-total">{{ s.justifications.total }}</div>
                      <div class="summary-label">Resumen de justificaciones</div>
                    </div>
                  </div>
                  @if (!s.justifications.items.length) {
                    <div class="summary-empty">Sin justificaciones registradas</div>
                  } @else {
                    @for (item of s.justifications.items; track item.id) {
                      <div
                        class="summary-item"
                        [class.summary-item--static]="data.readOnly"
                        (click)="goToJustification()"
                      >
                        <div>
                          <div class="summary-item-text">{{ item.reason }}</div>
                          <div class="summary-item-sub">
                            Cubre: {{ item.absenceDates.map(formatDate).join(', ') }}
                          </div>
                        </div>
                        @if (!data.readOnly) {
                          <mat-icon style="color:var(--muted);font-size:18px;width:18px;height:18px"
                            >chevron_right</mat-icon
                          >
                        }
                      </div>
                    }
                  }
                </div>

                <div class="card">
                  <app-coming-soon [compact]="true" title="Resumen de citaciones" />
                </div>
              </div>
            }
          </div>
        </mat-tab>

        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >school</mat-icon
            >
            Maestro
          </ng-template>
          <app-coming-soon title="Información de maestro" />
        </mat-tab>

        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >supervisor_account</mat-icon
            >
            Tutor(a)
          </ng-template>
          <app-coming-soon title="Información de tutor(a)" />
        </mat-tab>

        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >medical_services</mat-icon
            >
            Enfermería
          </ng-template>
          <app-coming-soon title="Información de enfermería" />
        </mat-tab>

        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >psychology</mat-icon
            >
            DECE
          </ng-template>
          <app-coming-soon title="Información de DECE" />
        </mat-tab>

        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >history</mat-icon
            >
            Histórica
          </ng-template>
          <div class="tab-content">
            <app-timeline [events]="timelineEvents()" [loading]="loadingTimeline()" />
          </div>
        </mat-tab>

        @if (canSeeAudit()) {
          <mat-tab>
            <ng-template mat-tab-label>
              <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
                >fact_check</mat-icon
              >
              Auditoría
            </ng-template>
            <div class="tab-content">
              <app-audit-events-list
                [events]="auditEvents()"
                [loading]="loadingAudit()"
                [loadingMore]="loadingMoreAudit()"
                [error]="auditError()"
                [hasMore]="auditNextBeforeId() !== null"
                (loadMore)="loadMoreAuditEvents()"
                (retry)="retryAudit()"
              />
            </div>
          </mat-tab>
        }
      </mat-tab-group>
    </mat-dialog-content>
  `,
})
export class StudentHistoryDialogComponent implements OnInit {
  readonly dialogRef = inject(MatDialogRef<StudentHistoryDialogComponent>);
  readonly data: StudentHistoryDialogData = inject(MAT_DIALOG_DATA);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);

  selectedTabIndex = 0;
  private timelineLoaded = false;
  private auditLoaded = false;

  readonly summary = signal<StudentHistorySummary | null>(null);
  readonly loadingSummary = signal(false);
  readonly timelineEvents = signal<TimelineEvent[]>([]);
  readonly loadingTimeline = signal(false);

  // The audit trail is not for everybody: the tab waits for the answer of
  // the permissions and only shows up for the roles that may read it.
  readonly canSeeAudit = signal(false);
  readonly auditEvents = signal<AuditEventItem[]>([]);
  readonly loadingAudit = signal(false);
  readonly loadingMoreAudit = signal(false);
  readonly auditError = signal<string | null>(null);
  readonly auditNextBeforeId = signal<number | null>(null);

  formatDate = (dateStr: string): string =>
    new Date(dateStr + 'T00:00:00').toLocaleDateString('es-EC', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

  private get rangeQuery(): string {
    const params: string[] = [];
    if (this.data.dateFrom) params.push(`date_from=${this.data.dateFrom}`);
    if (this.data.dateTo) params.push(`date_to=${this.data.dateTo}`);
    return params.length ? '?' + params.join('&') : '';
  }

  async ngOnInit(): Promise<void> {
    await Promise.all([this.loadSummary(), this.loadAuditPermission()]);
  }

  private async loadSummary(): Promise<void> {
    this.loadingSummary.set(true);
    try {
      const data = await firstValueFrom(
        this.http.get<StudentHistorySummary>(
          `/api/student-history/${this.data.enrollment.enrollmentId}/summary${this.rangeQuery}`,
        ),
      );
      this.summary.set(data);
    } finally {
      this.loadingSummary.set(false);
    }
  }

  // The gate lives in the utility: the caller's own permissions, the
  // superadmin without a request, a failed request leaves the tab hidden.
  private async loadAuditPermission(): Promise<void> {
    const allowed = await loadOwnReadPermission(
      (url) => firstValueFrom(this.http.get<EffectivePermission[]>(url)),
      'audit-events',
      this.auth.isSuperAdmin(),
    );
    this.canSeeAudit.set(allowed);
  }

  async onTabChange(index: number): Promise<void> {
    if (index === HISTORY_TAB_INDEX) {
      if (this.timelineLoaded) return;
      this.timelineLoaded = true;
      this.loadingTimeline.set(true);
      try {
        const data = await firstValueFrom(
          this.http.get<TimelineEvent[]>(
            `/api/student-history/${this.data.enrollment.enrollmentId}/timeline${this.rangeQuery}`,
          ),
        );
        this.timelineEvents.set(data);
      } finally {
        this.loadingTimeline.set(false);
      }
      return;
    }
    if (index === AUDIT_TAB_INDEX) {
      if (this.auditLoaded) return;
      this.auditLoaded = true;
      await this.loadAuditEvents();
    }
  }

  private async loadAuditEvents(): Promise<void> {
    this.loadingAudit.set(true);
    this.auditError.set(null);
    try {
      const page = await firstValueFrom(
        this.http.get<AuditEventPage>(
          auditEventsUrl(this.data.enrollment.enrollmentId, null, AUDIT_PAGE_SIZE),
        ),
      );
      this.auditEvents.set(page.items);
      this.auditNextBeforeId.set(page.nextBeforeId);
    } catch {
      this.auditEvents.set([]);
      this.auditNextBeforeId.set(null);
      this.auditError.set('No se pudo cargar la auditoría de la matrícula.');
    } finally {
      this.loadingAudit.set(false);
    }
  }

  // The trail is read backwards: the cursor of the last page says where the
  // next one starts, and it is gone when there is nothing left to read.
  async loadMoreAuditEvents(): Promise<void> {
    const beforeId = this.auditNextBeforeId();
    if (beforeId === null || this.loadingMoreAudit()) return;
    this.loadingMoreAudit.set(true);
    this.auditError.set(null);
    try {
      const page = await firstValueFrom(
        this.http.get<AuditEventPage>(
          auditEventsUrl(this.data.enrollment.enrollmentId, beforeId, AUDIT_PAGE_SIZE),
        ),
      );
      this.auditEvents.update((events) => [...events, ...page.items]);
      this.auditNextBeforeId.set(page.nextBeforeId);
    } catch {
      this.auditError.set('No se pudieron cargar los eventos anteriores.');
    } finally {
      this.loadingMoreAudit.set(false);
    }
  }

  async retryAudit(): Promise<void> {
    if (this.auditEvents().length) {
      await this.loadMoreAuditEvents();
      return;
    }
    await this.loadAuditEvents();
  }

  goToAbsence(item: StudentHistorySummaryItem): void {
    if (this.data.readOnly) return;
    this.dialogRef.close();
    this.router.navigate(['/absences'], {
      queryParams: {
        course: this.data.enrollment.courseId,
        student: this.data.enrollment.fullName,
        dateFrom: item.date,
        dateTo: item.date,
      },
    });
  }

  goToJustification(): void {
    if (this.data.readOnly) return;
    this.dialogRef.close();
    this.router.navigate(['/justifications'], {
      queryParams: {
        course: this.data.enrollment.courseId,
        enrollmentId: this.data.enrollment.enrollmentId,
      },
    });
  }
}
