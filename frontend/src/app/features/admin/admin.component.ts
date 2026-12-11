import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  inject,
  OnInit,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom, map } from 'rxjs';
import {
  AcademicYear,
  Course,
  User,
  Role,
  RolePermission,
  Institution,
  Quarter,
  CitationReason,
  WithdrawalReason,
  RosterImportResult,
  EffectivePermission,
} from '../../core/models/index';
import { AuthService } from '../../core/services/auth.service';
import { InstitutionContextService } from '../../core/services/institution-context.service';
import { AcademicYearContextService } from '../../core/services/academic-year-context.service';
import { NotificationService } from '../../core/services/notification.service';
import { QuarterService } from '../../core/services/quarter.service';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { ChapterHeaderComponent } from '../../shared/components/chapter-header/chapter-header.component';
import { SealAvatarComponent } from '../../shared/components/seal-avatar/seal-avatar.component';
import {
  CITATION_REASON_SEVERITY_OPTIONS,
  citationReasonSeverityBadgeClass,
} from '../../shared/utils/citation-reason.util';
import {
  NO_FLAGS,
  ResourceFlags,
  loadOwnReadPermission,
  resolveResourcePermissions,
} from '../../shared/utils/permission.util';
import { dateStringToDate, dateToDateString } from '../../shared/utils/date.util';
import { withdrawalReasonsUrl } from '../../shared/utils/withdrawal.util';
import { courseValueLabels, moduleValueLabels } from '../../shared/utils/user-audit-event.util';
import {
  ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE,
  COURSE_DELETE_CONFIRM_MESSAGE,
  deleteThenReload,
  deleteTargetUrl,
  superadminDeleteFailureMessage,
} from '../../shared/utils/delete-conflict.util';
import { rosterImportFeedback } from '../../shared/utils/roster-import.util';
import { roleFailureMessage } from '../../shared/utils/role-permissions.util';
import { adminTabRedirect } from '../../shared/utils/platform-audit-event.util';
import { InstitutionDialogComponent } from './institution-dialog.component';
import { PlatformAuditEventsComponent } from './platform-audit-events.component';
import {
  AcademicYearDialogComponent,
  AcademicYearDialogResult,
} from './academic-year-dialog.component';
import { QuartersDialogComponent, QuartersDialogResult } from './quarters-dialog.component';
import { CourseDialogComponent } from './course-dialog.component';
import {
  CitationReasonDialogComponent,
  CitationReasonDialogData,
} from './citation-reason-dialog.component';
import {
  WithdrawalReasonDialogComponent,
  WithdrawalReasonDialogData,
} from './withdrawal-reason-dialog.component';
import { UserDialogComponent } from './user-dialog.component';
import { UserPermissionsDialogComponent } from './user-permissions-dialog.component';
import { UserActivityDialogComponent } from './user-activity-dialog.component';
import { RoleDialogComponent } from './role-dialog.component';
import { MODULE_KEYS, MODULE_TREE } from '../../core/nav-items';

export const ADMIN_TAB_CHAPTER_NUMERAL: Record<string, string> = {
  users: 'I',
  courses: 'II',
  years: 'III',
  permissions: 'IV',
  'citation-reasons': 'V',
  'withdrawal-reasons': 'VI',
  roster: 'VII',
  institutions: 'VIII',
  'platform-events': 'IX',
};

export const ADMIN_TAB_EYEBROW_SUFFIX: Record<string, string> = {
  users: 'Gestión de personal',
  courses: 'Cursos',
  years: 'Calendario académico',
  permissions: 'Permisos',
  'citation-reasons': 'Motivos de citación',
  'withdrawal-reasons': 'Motivos de retiro',
  roster: 'Importar nómina',
  institutions: 'Instituciones del sistema',
  'platform-events': 'Eventos de plataforma',
};

export const ADMIN_TAB_TITLE: Record<string, string> = {
  users: 'Usuarios',
  courses: 'Cursos',
  years: 'Años lectivos',
  permissions: 'Permisos',
  'citation-reasons': 'Motivos de citación',
  'withdrawal-reasons': 'Motivos de retiro',
  roster: 'Importar nómina',
  institutions: 'Instituciones',
  'platform-events': 'Eventos de plataforma',
};

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    MatFormFieldModule,
    MatSelectModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatCheckboxModule,
    ChapterHeaderComponent,
    SealAvatarComponent,
    PlatformAuditEventsComponent,
  ],
  styles: [
    `
      .tab-content {
        padding: 20px;
      }
      .admin-row {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
        padding: 12px 16px;
        background: var(--paper);
        border-radius: 12px;
        border-top: 1px solid var(--border);
        border-right: 1px solid var(--border);
        border-bottom: 1px solid var(--border);
        border-left: 4px solid var(--muted);
        margin-bottom: 8px;
      }
      .admin-row.is-active {
        border-left-color: var(--accent);
      }
      .admin-row-actions {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .admin-row-quarters {
        display: flex;
        flex-direction: row;
        justify-content: center;
        flex: 1;
        min-width: 0;
      }
      /* Cuaderno años-lectivos timeline (feature 31): segments positioned by
       each quarter's real calendar offset from y.startDate, as a % of the
       full [y.startDate, y.endDate] range. The quarter chip-list pattern is
       gone for active years; the empty-state CTA below is kept verbatim —
       only its containing .quarter-chip-list wrapper is removed (it lived
       inside this same container before).

       feature 41 fix: segments and the HOY marker share one coordinate
       system (see yearPct() in the component) so real gaps between
       quarters (recesses/vacations — quarters are validated as
       non-overlapping, NOT contiguous, see quarters-dialog.component.ts)
       render as visible empty track instead of being packed away, and HOY
       always lands inside the segment whose real date range contains today.
       .timeline-track no longer clips (overflow: hidden removed) so the
       HOY marker + its "HOY" label, which both intentionally extend beyond
       the track's box (-6px/-16px), render in full. Segments are clipped to
       the track's rounded corners by the inner .timeline-segments wrapper
       instead, which is a sibling of .timeline-hoy and shares its
       border-radius via inherit — this keeps the rounded-corner look for
       segments without clipping the marker that sits outside the wrapper. */
      .timeline-track {
        position: relative;
        height: 28px;
        border-radius: 6px;
        background: var(--paper-deep);
        border: 1px solid var(--border-soft);
        flex: 1;
        min-width: 0;
      }
      .timeline-segments {
        position: absolute;
        inset: 0;
        border-radius: inherit;
        overflow: hidden;
      }
      .timeline-segment {
        position: absolute;
        top: 0;
        bottom: 0;
        padding: 6px 8px;
        display: flex;
        align-items: center;
        background: var(--accent-soft);
        border-right: 1px solid var(--paper);
        overflow: hidden;
        box-sizing: border-box;
      }
      .timeline-segment:last-child {
        border-right: none;
      }
      .timeline-segment-name {
        font-family: 'Nunito', sans-serif;
        font-size: 11px;
        font-weight: 700;
        color: var(--ink);
        letter-spacing: 0.04em;
        text-transform: uppercase;
        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;
        min-width: 0;
      }
      .timeline-hoy {
        position: absolute;
        top: -6px;
        bottom: -6px;
        border-left: 2px solid var(--ink);
        pointer-events: none;
      }
      .timeline-hoy-label {
        position: absolute;
        top: -16px;
        left: 50%;
        transform: translateX(-50%);
        background: var(--ink);
        color: var(--paper);
        font-family: 'Nunito', sans-serif;
        font-size: 9px;
        font-weight: 800;
        letter-spacing: 0.08em;
        padding: 1px 5px;
        border-radius: 3px;
        white-space: nowrap;
      }
      .period-chip-empty {
        font-family: 'Nunito', sans-serif;
        font-weight: 400;
        font-size: 12px;
        color: var(--muted-strong);
        display: inline-flex;
        align-items: center;
        gap: 8px;
      }
      .period-chip-cta {
        color: var(--accent);
        font-weight: 600;
        cursor: pointer;
        text-decoration: none;
      }
      .period-chip-cta:hover {
        text-decoration: underline;
      }
      @media (max-width: 1280px) {
        .admin-row {
          flex-direction: column;
          align-items: flex-start;
        }
        .admin-row-actions {
          flex-wrap: wrap;
          width: 100%;
        }
        .admin-row-quarters {
          width: 100%;
        }
      }
      /* Cuaderno user card (feature 30): the spec calls for a horizontal
       "fila-tarjeta" on tablet — seal | scope | divider | actions side by
       side — so the user-row variant overrides the generic .admin-row
       column break at 1280px and only stacks vertically on very small
       phones (<600px) where horizontal doesn't fit. The vertical divider
       between the identity and actions blocks is visible whenever the
       card is horizontal, hidden on the smallest phones where stacking
       makes it meaningless. */
      .admin-row.user-row,
      .admin-row.inst-row {
        flex-direction: row;
        align-items: center;
        flex-wrap: nowrap;
        gap: 12px;
      }
      .admin-row.user-row > div:first-child,
      .admin-row.inst-row > div:first-child {
        flex: 1;
        min-width: 0;
      }
      .admin-row.user-row .admin-row-actions,
      .admin-row.inst-row .admin-row-actions {
        width: auto;
        flex-shrink: 0;
      }
      .user-avatar {
        width: 36px;
        height: 36px;
        border-radius: 9px;
        background: linear-gradient(135deg, var(--accent), var(--accent-2));
        color: white;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 14px;
        font-weight: 700;
        flex-shrink: 0;
      }
      /* Cuaderno folio (feature 30): right-aligned "Registros: NNN" with the
       same double-filete treatment chapter-header uses (ink .55 + border) so
       every list in the Cuaderno system opens with the same register-count
       rhythm. The rules are duplicated here (rather than imported from
       chapter-header.component) so the folio stays self-contained inside
       the users tab and can move independently of the page-level header. */
      .users-folio {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
      }
      .users-folio .filete-ink {
        height: 1px;
        background: var(--ink);
        opacity: 0.55;
      }
      .users-folio .filete-border {
        height: 1px;
        background: var(--border);
      }
      .users-folio-text {
        font-family: 'Nunito', sans-serif;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--muted-strong);
        padding-top: 4px;
        text-align: right;
      }
      .users-folio-text b {
        color: var(--ink);
        font-weight: 800;
        font-size: 13px;
        letter-spacing: 0;
      }
      /* Cuaderno folio for Cursos tab (feature 34): same double-filete +
       right-aligned register-count rhythm as .users-folio, but kept
       self-contained so the Cursos list can move independently of the
       Usuarios list. .courses-folio / .citation-reasons-folio /
       .withdrawal-reasons-folio / .users-folio
       share the same geometry — comma-grouped below so we don't pay the
       CSS budget three times over for identical rules. Each wrapper class
       is still its own scope (no users-folio reuse), so each list can
       move independently. Severity badges in Motivos (this tab) stay on
       .badge-F/.badge-AT/.badge-J — NOT replaced by a folio class. */
      .courses-folio,
      .citation-reasons-folio,
      .withdrawal-reasons-folio {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
      }
      .courses-folio .filete-ink,
      .citation-reasons-folio .filete-ink,
      .withdrawal-reasons-folio .filete-ink {
        height: 1px;
        background: var(--ink);
        opacity: 0.55;
      }
      .courses-folio .filete-border,
      .citation-reasons-folio .filete-border,
      .withdrawal-reasons-folio .filete-border {
        height: 1px;
        background: var(--border);
      }
      .courses-folio-text,
      .citation-reasons-folio-text,
      .withdrawal-reasons-folio-text {
        font-family: 'Nunito', sans-serif;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--muted-strong);
        padding-top: 4px;
        text-align: right;
      }
      .courses-folio-text b,
      .citation-reasons-folio-text b,
      .withdrawal-reasons-folio-text b {
        color: var(--ink);
        font-weight: 800;
        font-size: 13px;
        letter-spacing: 0;
      }
      /* Cuaderno institution card (feature 33): horizontal "ficha" on tablet/desktop
       — seal | identity (name + stats) | divider | actions. Stats line uses real
       counts from institution_stats_backend (#17); falls back to muted italic
       placeholder when stats absent so we never invent numbers. Mirrors the
       .user-row (feature 30) tarjeta rhythm intentionally. */
      /* Cuaderno vertical divider (features 30 + 33): hairline between identity
       and actions in both user and institution cards; selectors grouped
       because geometry is identical. */
      .user-card-divider,
      .inst-card-divider {
        width: 1px;
        align-self: stretch;
        background: var(--border);
        flex-shrink: 0;
        min-height: 24px;
      }
      .inst-stats {
        font-family: 'Nunito', sans-serif;
        font-size: 12px;
        color: var(--muted-strong);
        margin-top: 2px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .inst-stats b {
        color: var(--ink);
        font-weight: 800;
      }
      .inst-stats .inst-stats-sep {
        color: var(--border);
        margin: 0 6px;
        font-weight: 700;
      }
      .inst-stats-empty {
        color: var(--muted);
        font-style: italic;
      }
      @media (max-width: 600px) {
        .admin-row.user-row,
        .admin-row.inst-row {
          flex-direction: column;
          align-items: flex-start;
        }
        .admin-row.user-row > div:first-child,
        .admin-row.inst-row > div:first-child {
          width: 100%;
        }
        .admin-row.user-row .admin-row-actions,
        .admin-row.inst-row .admin-row-actions {
          width: 100%;
          flex-wrap: wrap;
        }
        .user-card-divider,
        .inst-card-divider {
          display: none;
        }
        .inst-stats {
          white-space: normal;
        }
      }
      .hidden-mobile {
        display: block;
      }
      .hidden-desktop {
        display: none;
      }
      /* Tablet range (768-1024px) also uses the card variant so the table
       doesn't squeeze into a portrait-tablet viewport. See feature 29. */
      @media (max-width: 1024px) {
        .hidden-mobile {
          display: none;
        }
        .hidden-desktop {
          display: block;
        }
      }
    `,
  ],
  template: `
    <div class="page-header">
      <app-chapter-header
        icon="admin_panel_settings"
        [eyebrowPrefix]="chapterEyebrowPrefix()"
        eyebrowSeparator="—"
        [eyebrowSuffix]="chapterEyebrowSuffix()"
        [title]="chapterTitle()"
      />
      @if (auth.isSuperAdmin()) {
        <button
          mat-stroked-button
          (click)="openQueueMonitor()"
          style="display:flex;align-items:center;gap:6px;font-size:13px"
        >
          <mat-icon style="font-size:16px;width:16px;height:16px">monitor_heart</mat-icon>
          Monitor de colas
        </button>
      }
    </div>

    <div
      style="background:var(--paper);border-radius:16px;border:1px solid var(--border);overflow:hidden;min-height:400px"
    >
      <!-- INSTITUCIONES (solo superadmin) -->
      @if (activeTab() === 'institutions' && auth.isSuperAdmin()) {
        <div class="tab-content">
          <div style="display:flex;justify-content:flex-end;margin-bottom:16px">
            <button mat-flat-button color="primary" (click)="openInstitutionDialog()">
              <mat-icon>add</mat-icon> Agregar institución
            </button>
          </div>
          @for (inst of institutionContext.institutions(); track inst.id) {
            <div class="admin-row inst-row">
              <div style="display:flex;align-items:center;gap:12px;min-width:0">
                <!-- Cuaderno institution seal (feature 33): logoUrl real when
                     present, otherwise initials of the institution name —
                     same feature-base double-ring seal the rest of the
                     system uses. -->
                @if (inst.logoUrl) {
                  <app-seal-avatar
                    [size]="40"
                    [src]="inst.logoUrl"
                    [bgColor]="'transparent'"
                    alt=""
                  />
                } @else {
                  <app-seal-avatar [size]="40" [initials]="(inst.name || '?')[0].toUpperCase()" />
                }
                <div style="min-width:0">
                  <div style="font-weight:600">{{ inst.name }}</div>
                  <!-- Cuaderno stats line (feature 33): real counts from
                       institution_stats_backend (feature #17). Singular/plural
                       matches feature 30's grammar pattern — never "1
                       estudiantes". The separator dots sit on --border so
                       they read as soft punctuation, not as data. -->
                  <div class="inst-stats">
                    @if (inst.stats) {
                      <b>{{ inst.stats.students }}</b>
                      {{ inst.stats.students === 1 ? 'estudiante' : 'estudiantes' }}
                      <span class="inst-stats-sep">·</span>
                      <b>{{ inst.stats.courses }}</b>
                      {{ inst.stats.courses === 1 ? 'curso' : 'cursos' }}
                      <span class="inst-stats-sep">·</span>
                      <b>{{ inst.stats.users }}</b>
                      {{ inst.stats.users === 1 ? 'usuario' : 'usuarios' }}
                    } @else {
                      <span class="inst-stats-empty">Sin estadísticas disponibles</span>
                    }
                  </div>
                </div>
              </div>
              <!-- Cuaderno vertical divider (feature 33): separates the
                   identity block from the actions block on the
                   horizontal tarjeta layout. Hidden when the card stacks
                   on the smallest phones (<600px) via the media query
                   above. -->
              <div class="inst-card-divider"></div>
              <div class="admin-row-actions">
                <button
                  mat-icon-button
                  style="color:var(--muted-strong)"
                  (click)="openInstitutionDialog(inst)"
                >
                  <mat-icon>edit</mat-icon>
                </button>
                <input
                  type="color"
                  title="Color primario"
                  [value]="inst.primaryColor || '#6366f1'"
                  (change)="updateInstitutionColor(inst, 'primaryColor', $any($event.target).value)"
                  style="width:28px;height:28px;border:none;border-radius:6px;cursor:pointer;background:none"
                />
                <input
                  type="color"
                  title="Color secundario"
                  [value]="inst.secondaryColor || '#8b5cf6'"
                  (change)="
                    updateInstitutionColor(inst, 'secondaryColor', $any($event.target).value)
                  "
                  style="width:28px;height:28px;border:none;border-radius:6px;cursor:pointer;background:none"
                />
                <input
                  #logoInput
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  hidden
                  (change)="uploadInstitutionLogo(inst.id, $event)"
                />
                <button mat-icon-button title="Subir logo" (click)="logoInput.click()">
                  <mat-icon>image</mat-icon>
                </button>
                <span [class]="inst.isActive ? 'badge-J' : 'badge-gray'">{{
                  inst.isActive ? 'Activa' : 'Inactiva'
                }}</span>
                <button
                  mat-icon-button
                  style="color:#b91c1c"
                  (click)="deactivateInstitution(inst.id)"
                >
                  <mat-icon>delete_outline</mat-icon>
                </button>
              </div>
            </div>
          }
        </div>
      }

      <!-- EVENTOS DE PLATAFORMA (solo superadmin) -->
      @if (activeTab() === 'platform-events' && auth.isSuperAdmin()) {
        <div class="tab-content">
          <app-platform-audit-events />
        </div>
      }

      <!-- AÑOS LECTIVOS -->
      @if (activeTab() === 'years') {
        <div class="tab-content">
          <div style="display:flex;justify-content:flex-end;margin-bottom:16px">
            <button mat-flat-button color="primary" (click)="openYearDialog()">
              <mat-icon>add</mat-icon> Agregar año lectivo
            </button>
          </div>
          @for (y of years(); track y.id) {
            <div class="admin-row" [class.is-active]="y.isActive">
              <div style="display:flex;align-items:center;gap:12px">
                <app-seal-avatar [size]="36" icon="calendar_today" />
                <div>
                  <div style="font-weight:600">{{ y.name }}</div>
                  <div style="font-size:12px;color:var(--muted)">
                    {{ y.startDate ?? '—' }} → {{ y.endDate ?? '—' }}
                  </div>
                </div>
              </div>
              @if (y.isActive) {
                @let segments = timelineSegmentsFor(y);
                @if (segments.length > 0) {
                  <div class="admin-row-quarters">
                    <div class="timeline-track">
                      <div class="timeline-segments">
                        @for (q of segments; track q.id) {
                          <div
                            class="timeline-segment"
                            [style.left]="segmentLeft(q, y)"
                            [style.width]="segmentWidth(q, y)"
                            title="{{ q.name }} · {{ q.startDate ?? '—' }} → {{ q.endDate ?? '—' }}"
                          >
                            <span class="timeline-segment-name">{{ q.name }}</span>
                          </div>
                        }
                      </div>
                      @if (timelineHoy(y, segments); as pct) {
                        <div class="timeline-hoy" [style.left]="pct">
                          <span class="timeline-hoy-label">HOY</span>
                        </div>
                      }
                    </div>
                  </div>
                } @else {
                  <div class="admin-row-quarters">
                    <span class="period-chip-empty">
                      Sin períodos configurados.
                      <a class="period-chip-cta" (click)="openQuartersDialog(y)"
                        >Configurar trimestres</a
                      >
                    </span>
                  </div>
                }
              }
              <div class="admin-row-actions">
                <span [class]="y.isActive ? 'badge-J' : 'badge-gray'">{{
                  y.isActive ? 'Activo' : 'Inactivo'
                }}</span>
                @if (y.isActive) {
                  <button
                    mat-icon-button
                    style="color:var(--accent)"
                    title="Configurar trimestres"
                    (click)="openQuartersDialog(y)"
                  >
                    <mat-icon>date_range</mat-icon>
                  </button>
                }
                @if (!y.isActive) {
                  <button
                    mat-icon-button
                    style="color:var(--accent)"
                    title="Marcar como año activo"
                    (click)="activateYear(y.id)"
                  >
                    <mat-icon>check_circle</mat-icon>
                  </button>
                }
                <button
                  mat-icon-button
                  style="color:var(--muted-strong)"
                  (click)="openYearDialog(y)"
                >
                  <mat-icon>edit</mat-icon>
                </button>
                @if (auth.isSuperAdmin()) {
                  <button
                    mat-icon-button
                    style="color:#b91c1c"
                    aria-label="Eliminar año lectivo"
                    (click)="deleteYear(y.id)"
                  >
                    <mat-icon>delete_outline</mat-icon>
                  </button>
                }
              </div>
            </div>
          }
        </div>
      }

      <!-- CURSOS -->
      @if (activeTab() === 'courses') {
        <div class="tab-content">
          <!-- Cuaderno folio (feature 34): "Registros: N cursos" on the right,
               real count from /api/courses, with the same double filete
               (ink .55 + border) the chapter-header uses for the page-level
               title. Mirrors feature 30's users-folio pattern so every
               list in the Cuaderno system opens with the same register-count
               rhythm. Singular/plural grammar matches feature 30/33
               (1 curso / N cursos, never "1 cursos"). -->
          <div
            style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:8px;gap:12px;flex-wrap:wrap"
          >
            <button mat-flat-button color="primary" (click)="openCourseDialog()">
              <mat-icon>add</mat-icon> Agregar curso
            </button>
            <div class="courses-folio">
              <div class="filete-ink"></div>
              <div class="filete-border"></div>
              <div class="courses-folio-text">
                Registros: <b>{{ courses().length }}</b>
                {{ courses().length === 1 ? 'curso' : 'cursos' }}
              </div>
            </div>
          </div>
          <div class="data-table-wrap hidden md:block">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Nombre del curso</th>
                  <th>Paralelo</th>
                  <th>Jornada</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (c of courses(); track c.id; let i = $index) {
                  <tr>
                    <td style="color:var(--muted);width:36px">{{ i + 1 }}</td>
                    <td style="font-weight:500">{{ c.name }}</td>
                    <td>{{ c.section || '—' }}</td>
                    <td>
                      <span class="badge-info">{{ c.shift }}</span>
                    </td>
                    <td>
                      <button
                        mat-icon-button
                        style="color:var(--muted-strong)"
                        (click)="openCourseDialog(c)"
                      >
                        <mat-icon>edit</mat-icon>
                      </button>
                      @if (auth.isSuperAdmin()) {
                        <button
                          mat-icon-button
                          style="color:#b91c1c"
                          aria-label="Eliminar curso"
                          (click)="deleteCourse(c.id)"
                        >
                          <mat-icon>delete_outline</mat-icon>
                        </button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="md:hidden">
            @for (c of courses(); track c.id) {
              <div class="admin-row">
                <div>
                  <div style="font-weight:600">{{ c.name }}</div>
                  <div style="font-size:12px;color:var(--muted)">
                    {{ c.section ? 'Paralelo ' + c.section : '' }}
                  </div>
                  <span class="badge-info" style="margin-top:4px;display:inline-block">{{
                    c.shift
                  }}</span>
                </div>
                <div class="admin-row-actions">
                  <button
                    mat-icon-button
                    style="color:var(--muted-strong)"
                    (click)="openCourseDialog(c)"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                  @if (auth.isSuperAdmin()) {
                    <button
                      mat-icon-button
                      style="color:#b91c1c"
                      aria-label="Eliminar curso"
                      (click)="deleteCourse(c.id)"
                    >
                      <mat-icon>delete_outline</mat-icon>
                    </button>
                  }
                </div>
              </div>
            }
          </div>
        </div>
      }

      <!-- MOTIVOS DE CITACIÓN -->
      @if (activeTab() === 'citation-reasons') {
        <div class="tab-content">
          <!-- Cuaderno folio (feature 34): "Registros: N motivos" on the right,
               real count from /api/citation-reasons, with the same double
               filete (ink .55 + border) the chapter-header uses. Severity
               badges (.badge-F/.badge-AT/.badge-J) below the folio are
               untouched. Singular/plural grammar matches feature 30/33. -->
          <div
            style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:8px;gap:12px;flex-wrap:wrap"
          >
            <button mat-flat-button color="primary" (click)="openCitationReasonDialog()">
              <mat-icon>add</mat-icon> Agregar motivo
            </button>
            <div class="citation-reasons-folio">
              <div class="filete-ink"></div>
              <div class="filete-border"></div>
              <div class="citation-reasons-folio-text">
                Registros: <b>{{ citationReasons().length }}</b>
                {{ citationReasons().length === 1 ? 'motivo' : 'motivos' }}
              </div>
            </div>
          </div>
          <div class="data-table-wrap hidden md:block">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Severidad</th>
                  <th>Descripción</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (r of citationReasons(); track r.id) {
                  <tr>
                    <td style="font-weight:500">{{ r.name }}</td>
                    <td>
                      <span [class]="severityBadgeClass(r.severity)">{{
                        severityLabel(r.severity)
                      }}</span>
                    </td>
                    <td style="color:var(--muted-strong)">{{ r.description || '—' }}</td>
                    <td>
                      <button
                        mat-icon-button
                        style="color:var(--muted-strong)"
                        (click)="openCitationReasonDialog(r)"
                      >
                        <mat-icon>edit</mat-icon>
                      </button>
                      <button
                        mat-icon-button
                        style="color:#b91c1c"
                        (click)="deleteCitationReason(r.id)"
                      >
                        <mat-icon>delete_outline</mat-icon>
                      </button>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="md:hidden">
            @for (r of citationReasons(); track r.id) {
              <div class="admin-row">
                <div>
                  <div style="font-weight:600">{{ r.name }}</div>
                  <span
                    [class]="severityBadgeClass(r.severity)"
                    style="margin-top:4px;display:inline-block"
                    >{{ severityLabel(r.severity) }}</span
                  >
                  <div style="font-size:12px;color:var(--muted);margin-top:4px">
                    {{ r.description || '—' }}
                  </div>
                </div>
                <div class="admin-row-actions">
                  <button
                    mat-icon-button
                    style="color:var(--muted-strong)"
                    (click)="openCitationReasonDialog(r)"
                  >
                    <mat-icon>edit</mat-icon>
                  </button>
                  <button
                    mat-icon-button
                    style="color:#b91c1c"
                    (click)="deleteCitationReason(r.id)"
                  >
                    <mat-icon>delete_outline</mat-icon>
                  </button>
                </div>
              </div>
            }
          </div>
        </div>
      }

      <!-- MOTIVOS DE RETIRO -->
      @if (activeTab() === 'withdrawal-reasons') {
        <div class="tab-content">
          <!-- Cuaderno folio: same double filete + register count as the
               sibling lists, with the singular/plural grammar of the
               catalog ("1 motivo" / "N motivos"). -->
          <div
            style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:8px;gap:12px;flex-wrap:wrap"
          >
            @if (withdrawalReasonFlags().canCreate) {
              <button mat-flat-button color="primary" (click)="openWithdrawalReasonDialog()">
                <mat-icon>add</mat-icon> Agregar motivo
              </button>
            }
            <div class="withdrawal-reasons-folio" style="margin-left:auto">
              <div class="filete-ink"></div>
              <div class="filete-border"></div>
              <div class="withdrawal-reasons-folio-text">
                Registros: <b>{{ withdrawalReasons().length }}</b>
                {{ withdrawalReasons().length === 1 ? 'motivo' : 'motivos' }}
              </div>
            </div>
          </div>
          @if (withdrawalReasons().length) {
            <div class="data-table-wrap hidden md:block">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Nombre</th>
                    <th>Descripción</th>
                    @if (withdrawalReasonFlags().canUpdate || withdrawalReasonFlags().canDelete) {
                      <th></th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (r of withdrawalReasons(); track r.id) {
                    <tr>
                      <td style="font-weight:500">{{ r.name }}</td>
                      <td style="color:var(--muted-strong)">{{ r.description || '—' }}</td>
                      @if (withdrawalReasonFlags().canUpdate || withdrawalReasonFlags().canDelete) {
                        <td>
                          @if (withdrawalReasonFlags().canUpdate) {
                            <button
                              mat-icon-button
                              style="color:var(--muted-strong)"
                              aria-label="Editar motivo"
                              (click)="openWithdrawalReasonDialog(r)"
                            >
                              <mat-icon>edit</mat-icon>
                            </button>
                          }
                          @if (withdrawalReasonFlags().canDelete) {
                            <button
                              mat-icon-button
                              style="color:#b91c1c"
                              aria-label="Eliminar motivo"
                              (click)="deleteWithdrawalReason(r.id)"
                            >
                              <mat-icon>delete_outline</mat-icon>
                            </button>
                          }
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="md:hidden">
              @for (r of withdrawalReasons(); track r.id) {
                <div class="admin-row">
                  <div>
                    <div style="font-weight:600">{{ r.name }}</div>
                    <div style="font-size:12px;color:var(--muted);margin-top:4px">
                      {{ r.description || '—' }}
                    </div>
                  </div>
                  <div class="admin-row-actions">
                    @if (withdrawalReasonFlags().canUpdate) {
                      <button
                        mat-icon-button
                        style="color:var(--muted-strong)"
                        aria-label="Editar motivo"
                        (click)="openWithdrawalReasonDialog(r)"
                      >
                        <mat-icon>edit</mat-icon>
                      </button>
                    }
                    @if (withdrawalReasonFlags().canDelete) {
                      <button
                        mat-icon-button
                        style="color:#b91c1c"
                        aria-label="Eliminar motivo"
                        (click)="deleteWithdrawalReason(r.id)"
                      >
                        <mat-icon>delete_outline</mat-icon>
                      </button>
                    }
                  </div>
                </div>
              }
            </div>
          } @else {
            <p style="padding:24px 0;text-align:center;color:var(--muted-strong);font-size:14px">
              No hay motivos de retiro registrados.
            </p>
          }
        </div>
      }

      <!-- USUARIOS -->
      @if (activeTab() === 'users') {
        <div class="tab-content">
          <div
            style="display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:8px;gap:12px;flex-wrap:wrap"
          >
            <button mat-flat-button color="primary" (click)="openUserDialog()">
              <mat-icon>person_add</mat-icon> Nuevo usuario
            </button>
            <!-- Cuaderno folio (feature 30): real count from the API, rendered
                 above the table with the same double filete (ink .55 + border)
                 the chapter-header uses for the page-level title — keeps the
                 Cuaderno "every list opens with a register count" rhythm. -->
            <div class="users-folio">
              <div class="filete-ink"></div>
              <div class="filete-border"></div>
              <div class="users-folio-text">
                Registros: <b>{{ users().length }}</b>
              </div>
            </div>
          </div>

          <!-- Desktop table -->
          <div class="data-table-wrap hidden-mobile">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Usuario</th>
                  <th>Cuenta</th>
                  <th>Firma</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (u of users(); track u.id; let i = $index) {
                  <tr>
                    <td style="color:var(--muted);width:36px">{{ i + 1 }}</td>
                    <td>
                      <div style="display:flex;align-items:center;gap:10px">
                        <app-seal-avatar
                          [size]="36"
                          [initials]="(u.fullName || u.username)[0].toUpperCase()"
                        />
                        <div>
                          <div style="font-weight:600">{{ u.fullName || u.username }}</div>
                          <div style="font-size:12px;color:var(--muted)">
                            @if (u.moduleKeys?.length) {
                              <span class="badge-gray" style="margin-right:4px"
                                >Acceso limitado</span
                              >
                            }
                          </div>
                          <!-- Cuaderno scope line (feature 30): real
                               courseIds.length, with "Todos los cursos" as the
                               null/empty fallback (same meaning as
                               req.courseIds in the permissions middleware —
                               "no scope restriction", NOT "zero courses"). -->
                          <div style="font-size:12px;color:var(--muted-strong);margin-top:2px">
                            @if (u.courseIds && u.courseIds.length > 0) {
                              <b>{{ u.courseIds.length }}</b>
                              {{ u.courseIds.length === 1 ? 'curso asignado' : 'cursos asignados' }}
                            } @else {
                              Todos los cursos
                            }
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div style="font-size:13px;color:var(--muted)">@{{ u.username }}</div>
                      <span style="font-size:12px;color:var(--accent);font-weight:600">{{
                        u.roleName
                      }}</span>
                    </td>
                    <td style="font-size:12px;color:var(--muted-strong)">
                      @if (u.title || u.signatureLabel) {
                        <div style="line-height:1.5">
                          @if (u.title || u.fullName) {
                            <div>{{ u.title ? u.title + ' ' + u.fullName : u.fullName }}</div>
                          }
                          @if (u.signatureLabel) {
                            <div style="color:var(--muted)">{{ u.signatureLabel }}</div>
                          }
                        </div>
                      } @else {
                        <span style="color:var(--border)">—</span>
                      }
                    </td>
                    <td>
                      <div style="display:flex;align-items:center;gap:4px;justify-content:flex-end">
                        @if (canSeeUserActivity()) {
                          <button
                            mat-icon-button
                            style="color:var(--muted-strong)"
                            title="Ver actividad"
                            [attr.aria-label]="'Ver actividad de ' + (u.fullName || u.username)"
                            (click)="openActivityDialog(u)"
                          >
                            <mat-icon>history</mat-icon>
                          </button>
                        }
                        @if (u.roleName !== 'superadmin') {
                          <button
                            mat-icon-button
                            style="color:var(--muted-strong)"
                            title="Editar usuario"
                            (click)="openUserDialog(u)"
                          >
                            <mat-icon>edit</mat-icon>
                          </button>
                          <button
                            mat-icon-button
                            style="color:var(--accent)"
                            title="Configurar permisos"
                            (click)="openPermissionsDialog(u)"
                          >
                            <mat-icon>manage_accounts</mat-icon>
                          </button>
                        }
                        <button
                          mat-icon-button
                          style="color:#b91c1c"
                          title="Eliminar"
                          (click)="deleteUser(u.id)"
                        >
                          <mat-icon>delete_outline</mat-icon>
                        </button>
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <!-- Mobile cards -->
          <div class="hidden-desktop">
            @for (u of users(); track u.id) {
              <div class="admin-row user-row">
                <div style="display:flex;align-items:center;gap:12px">
                  <app-seal-avatar
                    [size]="36"
                    [initials]="(u.fullName || u.username)[0].toUpperCase()"
                  />
                  <div>
                    <div style="font-weight:600">{{ u.fullName || u.username }}</div>
                    <div style="font-size:12px;color:var(--muted)">
                      @{{ u.username }} · <span style="color:var(--accent)">{{ u.roleName }}</span>
                    </div>
                    <!-- Cuaderno scope line (feature 30): same null/empty
                         semantics as the desktop cell. Sits below the @user
                         line so the card reads top-down: name → handle+role →
                         scope. -->
                    <div style="font-size:12px;color:var(--muted-strong);margin-top:2px">
                      @if (u.courseIds && u.courseIds.length > 0) {
                        <b>{{ u.courseIds.length }}</b>
                        {{ u.courseIds.length === 1 ? 'curso asignado' : 'cursos asignados' }}
                      } @else {
                        Todos los cursos
                      }
                    </div>
                    @if (u.signatureLabel) {
                      <div style="font-size:11px;color:var(--muted)">{{ u.signatureLabel }}</div>
                    }
                  </div>
                </div>
                <!-- Cuaderno vertical divider (feature 30): separates the
                     identity block from the actions block on the
                     tarjeta-horizontal layout that takes over at 1280px and
                     below. On the smallest phones the whole .admin-row
                     flexes to a vertical stack so the divider is purely
                     decorative, but keeping it preserves the rhythm in
                     landscape and tablet portrait. -->
                <div class="user-card-divider"></div>
                <div class="admin-row-actions">
                  @if (canSeeUserActivity()) {
                    <button
                      mat-icon-button
                      style="color:var(--muted-strong)"
                      title="Ver actividad"
                      [attr.aria-label]="'Ver actividad de ' + (u.fullName || u.username)"
                      (click)="openActivityDialog(u)"
                    >
                      <mat-icon>history</mat-icon>
                    </button>
                  }
                  @if (u.roleName !== 'superadmin') {
                    <button
                      mat-icon-button
                      style="color:var(--muted-strong)"
                      (click)="openUserDialog(u)"
                    >
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button
                      mat-icon-button
                      style="color:var(--accent)"
                      (click)="openPermissionsDialog(u)"
                    >
                      <mat-icon>manage_accounts</mat-icon>
                    </button>
                  }
                  <button mat-icon-button style="color:#b91c1c" (click)="deleteUser(u.id)">
                    <mat-icon>delete_outline</mat-icon>
                  </button>
                </div>
              </div>
            }
          </div>
        </div>
      }

      <!-- PERMISOS -->
      @if (activeTab() === 'permissions') {
        <div class="tab-content">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:16px">
            <mat-form-field
              appearance="outline"
              subscriptSizing="dynamic"
              style="width:200px;margin:0"
            >
              <mat-label>Rol</mat-label>
              <mat-select [(ngModel)]="selRole" (ngModelChange)="loadPermissions()">
                @for (r of roles(); track r.id) {
                  <mat-option [value]="r.id">{{ r.name }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
            @if (auth.isSuperAdmin()) {
              @if (selectedRole()) {
                <button
                  mat-icon-button
                  style="color:var(--muted-strong)"
                  (click)="openRoleDialog(selectedRole()!)"
                >
                  <mat-icon>edit</mat-icon>
                </button>
              }
              <button mat-stroked-button color="primary" (click)="openRoleDialog()">
                <mat-icon>add</mat-icon> Agregar rol
              </button>
            }
          </div>
          @if (permissions().length) {
            <div class="data-table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Recurso</th>
                    <th style="text-align:center">Leer</th>
                    <th style="text-align:center">Crear</th>
                    <th style="text-align:center">Editar</th>
                    <th style="text-align:center">Eliminar</th>
                  </tr>
                </thead>
                <tbody>
                  @for (p of permissions(); track p.resource) {
                    <tr>
                      <td style="font-weight:500">{{ p.resource }}</td>
                      <td style="text-align:center">
                        <mat-checkbox [(ngModel)]="p.canRead" [disabled]="!auth.isSuperAdmin()" />
                      </td>
                      <td style="text-align:center">
                        <mat-checkbox [(ngModel)]="p.canCreate" [disabled]="!auth.isSuperAdmin()" />
                      </td>
                      <td style="text-align:center">
                        <mat-checkbox [(ngModel)]="p.canUpdate" [disabled]="!auth.isSuperAdmin()" />
                      </td>
                      <td style="text-align:center">
                        <mat-checkbox [(ngModel)]="p.canDelete" [disabled]="!auth.isSuperAdmin()" />
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (auth.isSuperAdmin()) {
              <button
                mat-flat-button
                color="primary"
                style="margin-top:16px"
                (click)="savePermissions()"
              >
                <mat-icon>save</mat-icon> Guardar permisos
              </button>
            } @else {
              <p style="color:var(--muted-strong);font-size:13px;margin-top:16px">
                Solo un superadmin puede crear roles y cambiar sus permisos. Aquí solo puedes
                consultarlos.
              </p>
            }
          }
        </div>
      }

      <!-- IMPORTAR NÓMINA -->
      @if (activeTab() === 'roster') {
        <div class="tab-content">
          <p style="color:var(--muted-strong);font-size:14px;margin-bottom:20px">
            Sube el archivo Excel de nómina. Cada hoja = un curso. Fila 6 = encabezados, fila 7+ =
            estudiantes.
          </p>
          <div class="upload-zone">
            <label style="cursor:pointer;display:block">
              <input
                type="file"
                style="display:none"
                accept=".xlsx,.xls"
                (change)="onRosterFile($event)"
              />
              <mat-icon
                style="font-size:48px;width:48px;height:48px;color:var(--border);margin-bottom:12px;display:block;margin-left:auto;margin-right:auto"
                >cloud_upload</mat-icon
              >
              <div style="font-weight:600;color:var(--ink-soft);margin-bottom:4px">
                Haz clic para seleccionar el archivo Excel
              </div>
              <div style="font-size:13px;color:var(--muted)">Formatos: .xlsx, .xls</div>
            </label>
          </div>

          @if (importLoading()) {
            <div
              style="display:flex;align-items:center;gap:16px;padding:20px;background:var(--paper-deep);border-radius:12px;margin-top:16px"
            >
              <div class="spinner" style="flex-shrink:0"></div>
              <div style="font-weight:600;color:var(--ink-soft)">Procesando nómina...</div>
            </div>
          }

          @if (importResult(); as result) {
            <div
              [style.background]="importFeedback().style.background"
              [style.border]="importFeedback().style.border"
              style="border-radius:14px;padding:20px;margin-top:16px"
            >
              <div
                style="display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:12px"
                [style.color]="importFeedback().style.text"
              >
                <mat-icon>{{ importFeedback().icon }}</mat-icon> {{ importFeedback().heading }}
              </div>
              @if (importFeedback().errors.length > 0) {
                <ul
                  style="list-style:disc;margin:0 0 12px;padding-left:20px;max-height:220px;overflow:auto;font-size:13px;color:#b45309"
                >
                  @for (message of importFeedback().errors; track $index) {
                    <li style="margin-bottom:4px">{{ message }}</li>
                  }
                </ul>
              }
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <div style="background:var(--paper);border-radius:8px;padding:10px 14px">
                  <div
                    style="font-family:'Nunito',sans-serif;font-size:20px;font-weight:600;color:var(--ink)"
                  >
                    {{ result.coursesProcessed }}
                  </div>
                  <div style="font-size:12px;color:var(--muted-strong)">Cursos procesados</div>
                </div>
                <div style="background:var(--paper);border-radius:8px;padding:10px 14px">
                  <div
                    style="font-family:'Nunito',sans-serif;font-size:20px;font-weight:600;color:var(--ink)"
                  >
                    {{ result.studentsCreated }}
                  </div>
                  <div style="font-size:12px;color:var(--muted-strong)">Estudiantes creados</div>
                </div>
                <div style="background:var(--paper);border-radius:8px;padding:10px 14px">
                  <div
                    style="font-family:'Nunito',sans-serif;font-size:20px;font-weight:600;color:var(--ink)"
                  >
                    {{ result.studentsUpdated }}
                  </div>
                  <div style="font-size:12px;color:var(--muted-strong)">Actualizados</div>
                </div>
                <div style="background:var(--paper);border-radius:8px;padding:10px 14px">
                  <div
                    style="font-family:'Nunito',sans-serif;font-size:20px;font-weight:600;color:var(--ink)"
                  >
                    {{ result.enrollmentsCreated }}
                  </div>
                  <div style="font-size:12px;color:var(--muted-strong)">Matrículas creadas</div>
                </div>
                <div style="background:var(--paper);border-radius:8px;padding:10px 14px">
                  <div
                    style="font-family:'Nunito',sans-serif;font-size:20px;font-weight:600;color:var(--ink)"
                  >
                    {{ result.enrollmentsUpdated }}
                  </div>
                  <div style="font-size:12px;color:var(--muted-strong)">
                    Matrículas actualizadas
                  </div>
                </div>
                <div style="background:var(--paper);border-radius:8px;padding:10px 14px">
                  <div
                    style="font-family:'Nunito',sans-serif;font-size:20px;font-weight:600;color:var(--ink)"
                  >
                    {{ result.guardiansUpdated }}
                  </div>
                  <div style="font-size:12px;color:var(--muted-strong)">
                    Representantes actualizados
                  </div>
                </div>
              </div>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class AdminComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);
  private readonly dialog = inject(MatDialog);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly quarterService = inject(QuarterService);
  readonly auth = inject(AuthService);
  readonly institutionContext = inject(InstitutionContextService);
  readonly academicYearContext = inject(AcademicYearContextService);

  readonly years = this.academicYearContext.years;
  readonly courses = signal<Course[]>([]);
  readonly citationReasons = signal<CitationReason[]>([]);
  readonly withdrawalReasons = signal<WithdrawalReason[]>([]);
  readonly withdrawalReasonFlags = signal<ResourceFlags>(NO_FLAGS);
  readonly users = signal<User[]>([]);
  readonly roles = signal<Role[]>([]);
  // Whether the caller may read the audit: only those who may see the
  // activity of a user are offered the button that opens it.
  readonly canSeeUserActivity = signal(false);
  readonly permissions = signal<RolePermission[]>([]);
  readonly importLoading = signal(false);
  readonly importResult = signal<RosterImportResult | null>(null);
  readonly importFeedback = computed(() => rosterImportFeedback(this.importResult()));

  private readonly _quartersByYear = signal<Map<number, Quarter[]>>(new Map());
  readonly quartersByYear = this._quartersByYear.asReadonly();

  // Ordered by startDate ascending (chronological display), not by
  // sequenceNumber — real-world quarter numbering doesn't always match
  // calendar order (e.g. a "Primer Trimestre" created/numbered later that
  // actually starts earliest in the year). The displayed ordinal
  // (`q.sequenceNumber`) is left untouched; only the list order changes.
  // Quarters without a startDate are pushed to the end, in a stable order.
  quarterRowsFor(yearId: number): readonly Quarter[] {
    return (this._quartersByYear().get(yearId) ?? []).slice().sort((a, b) => {
      if (a.startDate === null && b.startDate === null) return 0;
      if (a.startDate === null) return 1;
      if (b.startDate === null) return -1;
      return a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0;
    });
  }

  private setQuartersForYear(yearId: number, quarters: readonly Quarter[]): void {
    const next = new Map(this._quartersByYear());
    next.set(yearId, [...quarters]);
    this._quartersByYear.set(next);
  }

  // Timeline support (feature 31). All dates are 'YYYY-MM-DD' strings; the
  // existing date.util helpers parse them in the local time zone, so day
  // differences are measured in whole local days and string comparison on the
  // ISO form matches chronological order.
  todayStr(): string {
    return dateToDateString(new Date());
  }

  daysBetween(start: string, end: string): number | null {
    const a = dateStringToDate(start);
    const b = dateStringToDate(end);
    if (!a || !b) return null;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  // Quarters eligible for the timeline: requires both the academic year and
  // the quarter to have non-null start/end dates so left/width can be
  // computed. The empty-state CTA is the natural fallback when this returns
  // an empty list (no quarters configured, or any year missing dates).
  timelineSegmentsFor(y: AcademicYear): readonly Quarter[] {
    if (!y.startDate || !y.endDate) return [];
    return this.quarterRowsFor(y.id).filter((q) => !!q.startDate && !!q.endDate);
  }

  // Shared calendar coordinate system (feature 41): % offset of `dateStr`
  // from y.startDate, as a fraction of the full [y.startDate, y.endDate]
  // range. Both segment positioning (segmentLeft/segmentWidth) and the HOY
  // marker (timelineHoy) go through this single function so they can never
  // drift apart — quarters are validated as non-overlapping but NOT
  // contiguous (see quarters-dialog.component.ts), so real gaps between them
  // must be reflected as empty track space rather than packed away.
  private yearPct(dateStr: string | null, y: AcademicYear): number | null {
    if (!dateStr || !y.startDate || !y.endDate) return null;
    const yDays = this.daysBetween(y.startDate, y.endDate);
    if (yDays === null || yDays <= 0) return null;
    const offsetDays = this.daysBetween(y.startDate, dateStr);
    if (offsetDays === null) return null;
    let pct = (offsetDays / yDays) * 100;
    if (pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    return pct;
  }

  segmentLeft(q: Quarter, y: AcademicYear): string {
    const pct = this.yearPct(q.startDate, y);
    return pct === null ? '0%' : `${pct}%`;
  }

  segmentWidth(q: Quarter, y: AcademicYear): string {
    const left = this.yearPct(q.startDate, y);
    const right = this.yearPct(q.endDate, y);
    if (left === null || right === null) return '0%';
    return `${Math.max(0, right - left)}%`;
  }

  // HOY marker percentage position. Only emitted when today falls inside both
  // [y.startDate, y.endDate] AND at least one configured segment covers today
  // — covers the "no aparece si no cae dentro de ningún trimestre configurado"
  // acceptance criterion by gating on a quarter, not just the year range.
  timelineHoy(y: AcademicYear, segments: readonly Quarter[]): string | null {
    if (!y.startDate || !y.endDate) return null;
    const today = this.todayStr();
    if (today < y.startDate || today > y.endDate) return null;
    const inSegment = segments.some(
      (q) => q.startDate && q.endDate && q.startDate <= today && today <= q.endDate,
    );
    if (!inSegment) return null;
    const pct = this.yearPct(today, y);
    return pct === null ? null : `${pct}%`;
  }

  selRole: number | null = null;

  readonly activeTab = toSignal(
    this.route.queryParamMap.pipe(map((p) => p.get('tab') ?? 'users')),
    { initialValue: this.route.snapshot.queryParamMap.get('tab') ?? 'users' },
  );

  readonly chapterEyebrowPrefix = computed(
    () => `Capítulo ${ADMIN_TAB_CHAPTER_NUMERAL[this.activeTab()] ?? ''}`,
  );
  readonly chapterEyebrowSuffix = computed(() => ADMIN_TAB_EYEBROW_SUFFIX[this.activeTab()] ?? '');
  readonly chapterTitle = computed(() => ADMIN_TAB_TITLE[this.activeTab()] ?? '');

  readonly moduleKeys = MODULE_KEYS;

  async openQueueMonitor(): Promise<void> {
    await firstValueFrom(this.http.post('/api/admin/queues-session', {}));
    window.open('/api/admin/queues', '_blank');
  }

  async ngOnInit(): Promise<void> {
    // Default to users tab if no tab param in URL, and send anyone who is not
    // a superadmin away from the tabs reserved to them.
    const redirect = adminTabRedirect(
      this.route.snapshot.queryParamMap.get('tab'),
      this.auth.isSuperAdmin(),
    );
    if (redirect) {
      await this.router.navigate([], { queryParams: { tab: redirect }, replaceUrl: true });
    }
    // For a superadmin, an institution must be selected before any
    // institution-scoped endpoint below will succeed — load/auto-select
    // first. A brand-new superadmin with zero institutions yet simply gets
    // empty lists below until they create one in the Instituciones tab.
    if (this.auth.isSuperAdmin()) await this.institutionContext.loadInstitutions();
    await this.loadAll();
  }

  async loadAll(): Promise<void> {
    const noInstitutionYet =
      this.auth.isSuperAdmin() && this.institutionContext.selectedId() === null;
    // Re-fetched here (not just relying on layout's initial load) because
    // this is the screen that creates/activates/edits academic years —
    // other tabs only ever read this context, this one mutates it.
    if (!noInstitutionYet) await this.academicYearContext.load();
    const yearId = this.academicYearContext.selectedId();
    const usersUrl = yearId ? `/api/users?academic_year_id=${yearId}` : '/api/users';
    const roleId = this.auth.currentUser()?.roleId ?? null;
    const [courses, users, roles, quarters, citationReasons, withdrawalReasons, permissionRows] =
      await Promise.all([
        noInstitutionYet
          ? Promise.resolve([])
          : firstValueFrom(this.http.get<Course[]>('/api/courses')).catch(() => []),
        noInstitutionYet
          ? Promise.resolve([])
          : firstValueFrom(this.http.get<User[]>(usersUrl)).catch(() => []),
        firstValueFrom(this.http.get<Role[]>('/api/roles')),
        noInstitutionYet
          ? Promise.resolve([] as Quarter[])
          : this.quarterService.getAll().catch(() => [] as Quarter[]),
        noInstitutionYet
          ? Promise.resolve([] as CitationReason[])
          : firstValueFrom(this.http.get<CitationReason[]>('/api/citation-reasons')).catch(
              () => [] as CitationReason[],
            ),
        noInstitutionYet
          ? Promise.resolve([] as WithdrawalReason[])
          : firstValueFrom(this.http.get<WithdrawalReason[]>(withdrawalReasonsUrl())).catch(
              () => [] as WithdrawalReason[],
            ),
        this.auth.isSuperAdmin() || roleId === null
          ? Promise.resolve(null)
          : firstValueFrom(
              this.http.get<RolePermission[]>(`/api/roles/permissions/${roleId}`),
            ).catch(() => null),
      ]);
    this.courses.set(courses);
    this.citationReasons.set(citationReasons);
    this.withdrawalReasons.set(withdrawalReasons);
    this.withdrawalReasonFlags.set(
      resolveResourcePermissions(permissionRows, 'withdrawal-reasons', this.auth.isSuperAdmin()),
    );
    this.users.set(users);
    this.roles.set(roles);
    if (!noInstitutionYet && yearId !== null) {
      this.setQuartersForYear(yearId, quarters);
    }
    // The gate of the audit lives in the utility: the superadmin reads it
    // without asking, and a request that fails leaves the button hidden.
    this.canSeeUserActivity.set(
      await loadOwnReadPermission(
        (url) => firstValueFrom(this.http.get<EffectivePermission[]>(url)),
        'audit-events',
        this.auth.isSuperAdmin(),
      ),
    );
  }

  openYearDialog(year?: AcademicYear): void {
    this.dialog
      .open(AcademicYearDialogComponent, {
        width: '420px',
        data: { mode: year ? 'edit' : 'create', year },
      })
      .afterClosed()
      .subscribe(async (result) => {
        if (!result) return;
        await this.saveAcademicYear(year, result);
        await this.loadAll();
      });
  }

  // The dialog is now a pure form: it returns the proposed dates (and name for
  // create) and the caller decides whether/how to persist them. For edits on
  // the *active* academic year whose dates actually changed, we run a pre-save
  // check that mirrors the backend's `assertQuartersFitAcademicYearRange` and,
  // if any quarter would be invalidated, gate the save behind a confirm dialog
  // — no PUT goes out until the user accepts. The backend's 409 remains the
  // ultimate authority and still surfaces via `NotificationService.error` for
  // any corner case the client-side check misses.
  private async saveAcademicYear(
    year: AcademicYear | undefined,
    result: AcademicYearDialogResult,
  ): Promise<void> {
    const body = { name: result.name, startDate: result.startDate, endDate: result.endDate };

    if (!year) {
      await this.sendAcademicYearSave('create', null, body);
      return;
    }

    const datesChanged = result.startDate !== year.startDate || result.endDate !== year.endDate;
    if (!year.isActive || !datesChanged) {
      await this.sendAcademicYearSave('edit', year, body);
      return;
    }

    let quarters;
    try {
      quarters = await this.quarterService.getAll();
    } catch {
      // If we can't even fetch quarters, fall through to the server-side 409 —
      // don't block the user with a confirm dialog we can't back up with data.
      await this.sendAcademicYearSave('edit', year, body);
      return;
    }

    const offending = quarters.filter((q) => {
      if (result.startDate && q.startDate && q.startDate < result.startDate) return true;
      if (result.endDate && q.endDate && q.endDate > result.endDate) return true;
      return false;
    });
    if (!offending.length) {
      await this.sendAcademicYearSave('edit', year, body);
      return;
    }

    const proposedRange = `${result.startDate ?? '—'} a ${result.endDate ?? '—'}`;
    const detail = offending
      .map((q) => {
        const cur = `${q.startDate ?? '—'} a ${q.endDate ?? '—'}`;
        const startTooEarly = !!(result.startDate && q.startDate && q.startDate < result.startDate);
        const endTooLate = !!(result.endDate && q.endDate && q.endDate > result.endDate);
        const reason = startTooEarly
          ? `inicio (${q.startDate}) antes del nuevo inicio (${result.startDate})`
          : endTooLate
            ? `fin (${q.endDate}) después del nuevo fin (${result.endDate})`
            : 'fuera del nuevo rango';
        return `• ${q.name} (actual: ${cur}) — ${reason}`;
      })
      .join('\n');
    const ok = await firstValueFrom(
      this.dialog
        .open(ConfirmDialogComponent, {
          width: '480px',
          data: {
            title: 'Las nuevas fechas invalidan trimestres existentes',
            message: `Rango propuesto del año lectivo: ${proposedRange}\n\nTrimestres afectados:\n${detail}\n\nSi continúas, el año lectivo se guardará con las nuevas fechas y se abrirá la ventana para ajustar los trimestres.`,
            confirmLabel: 'Ajustar trimestres',
            severity: 'primary',
            icon: 'warning_amber',
          },
        })
        .afterClosed(),
    );
    if (!ok) return;

    await this.sendAcademicYearSave('edit', year, body);
    // After the AY is persisted, auto-open the quarters dialog so the user can
    // bring the affected quarters back inside the new range in the same flow.
    this.openQuartersDialog({ ...year, startDate: result.startDate, endDate: result.endDate });
  }

  private async sendAcademicYearSave(
    mode: 'create' | 'edit',
    year: AcademicYear | null,
    body: { name: string; startDate: string | null; endDate: string | null },
  ): Promise<void> {
    try {
      if (mode === 'edit' && year) {
        await firstValueFrom(this.http.put(`/api/academic-years/${year.id}`, body));
        this.notify.success('Año lectivo actualizado');
      } else {
        await firstValueFrom(this.http.post('/api/academic-years', body));
        this.notify.success('Año lectivo creado');
      }
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'Error al guardar');
    }
  }

  openQuartersDialog(year: AcademicYear): void {
    this.quarterService
      .getAll()
      .then((quarters) => {
        this.setQuartersForYear(year.id, quarters);
        this.dialog
          .open(QuartersDialogComponent, {
            width: '560px',
            data: { academicYear: year, existing: quarters },
          })
          .afterClosed()
          .subscribe(async (result?: QuartersDialogResult) => {
            if (!result?.saved) return;
            try {
              const fresh = await this.quarterService.getAll();
              this.setQuartersForYear(year.id, fresh);
            } catch (err: any) {
              this.notify.error(err?.error?.error ?? 'Error al cargar los períodos');
              await this.loadAll();
            }
          });
      })
      .catch((err) => {
        this.notify.error(err?.error?.error ?? 'Error al cargar los períodos');
      });
  }

  async activateYear(id: number): Promise<void> {
    await firstValueFrom(this.http.put(`/api/academic-years/${id}`, { isActive: true }));
    this.notify.success('Año lectivo activado');
    await this.loadAll();
  }

  deleteYear(id: number): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        width: '420px',
        data: { title: 'Eliminar año lectivo', message: ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        // The delete and the reload that follows it are told apart: the record
        // is already gone when the reload starts, so a failure of the reload
        // never looks like a delete that did not happen.
        await deleteThenReload({
          remove: () => firstValueFrom(this.http.delete(deleteTargetUrl('academicYear', id))),
          reload: () => this.loadAll(),
          notify: this.notify,
          // The delete of an academic year is reserved to the superadmin: a 403
          // (the role changed while the screen was open) and a 409 (the year
          // still holds records) both carry the reason of the backend.
          onDeleteFailure: (err) => this.notify.error(superadminDeleteFailureMessage(err)),
        });
      });
  }

  openCourseDialog(course?: Course): void {
    this.dialog
      .open(CourseDialogComponent, {
        width: '420px',
        data: { mode: course ? 'edit' : 'create', course },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (ok) await this.loadAll();
      });
  }

  deleteCourse(id: number): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        width: '420px',
        data: { title: 'Eliminar curso', message: COURSE_DELETE_CONFIRM_MESSAGE },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        // The delete and the reload that follows it are told apart: the record
        // is already gone when the reload starts, so a failure of the reload
        // never looks like a delete that did not happen.
        await deleteThenReload({
          remove: () => firstValueFrom(this.http.delete(deleteTargetUrl('course', id))),
          reload: () => this.loadAll(),
          notify: this.notify,
          // The delete of a course is reserved to the superadmin: a 403 (the
          // role changed while the screen was open) and a 409 (the course still
          // holds records) both carry the reason of the backend.
          onDeleteFailure: (err) => this.notify.error(superadminDeleteFailureMessage(err)),
        });
      });
  }

  severityBadgeClass(severity: string): string {
    return citationReasonSeverityBadgeClass(severity);
  }

  severityLabel(severity: string): string {
    return CITATION_REASON_SEVERITY_OPTIONS.find((o) => o.value === severity)?.label ?? severity;
  }

  openCitationReasonDialog(reason?: CitationReason): void {
    const data: CitationReasonDialogData = { mode: reason ? 'edit' : 'create', reason };
    this.dialog
      .open(CitationReasonDialogComponent, {
        width: '420px',
        data,
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (ok) await this.loadAll();
      });
  }

  deleteCitationReason(id: number): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        width: '420px',
        data: {
          title: 'Eliminar motivo de citación',
          message: '¿Eliminar este motivo de citación? Esta acción no se puede deshacer.',
        },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        try {
          await firstValueFrom(this.http.delete(`/api/citation-reasons/${id}`));
          this.notify.success('Motivo eliminado');
          await this.loadAll();
        } catch (err: any) {
          this.notify.error(err?.error?.error ?? 'Error al eliminar');
        }
      });
  }

  openWithdrawalReasonDialog(reason?: WithdrawalReason): void {
    const data: WithdrawalReasonDialogData = { mode: reason ? 'edit' : 'create', reason };
    this.dialog
      .open(WithdrawalReasonDialogComponent, {
        width: '420px',
        data,
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (ok) await this.loadAll();
      });
  }

  deleteWithdrawalReason(id: number): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        width: '420px',
        data: {
          title: 'Eliminar motivo de retiro',
          message: '¿Eliminar este motivo de retiro? Ya no aparecerá al retirar estudiantes.',
        },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        try {
          await firstValueFrom(this.http.delete(`/api/withdrawal-reasons/${id}`));
          this.notify.success('Motivo de retiro eliminado');
          await this.loadAll();
        } catch (err: any) {
          this.notify.error(err?.error?.error ?? 'Error al eliminar');
        }
      });
  }

  openUserDialog(user?: User): void {
    this.dialog
      .open(UserDialogComponent, {
        width: '460px',
        data: {
          mode: user ? 'edit' : 'create',
          user,
          roles: this.roles(),
          institutions: this.institutionContext.institutions(),
        },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (ok) await this.loadAll();
      });
  }

  openPermissionsDialog(user: User): void {
    this.dialog
      .open(UserPermissionsDialogComponent, {
        width: '580px',
        maxHeight: '90vh',
        data: { user, courses: this.courses() },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (ok) await this.loadAll();
      });
  }

  // The activity of the user: what the user did, what was changed on the
  // account and the accesses to it. The courses and the modules travel with
  // the dialog, so a change of them is said by its name.
  openActivityDialog(user: User): void {
    this.dialog.open(UserActivityDialogComponent, {
      width: '760px',
      maxWidth: '96vw',
      maxHeight: '90vh',
      autoFocus: false,
      data: {
        user,
        valueLabels: {
          courseIds: courseValueLabels(this.courses()),
          moduleKeys: moduleValueLabels(MODULE_TREE),
        },
      },
    });
  }

  openInstitutionDialog(institution?: Institution): void {
    this.dialog
      .open(InstitutionDialogComponent, {
        width: '420px',
        data: { mode: institution ? 'edit' : 'create', institution },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (ok) await this.institutionContext.loadInstitutions();
      });
  }

  deactivateInstitution(id: number): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        width: '420px',
        data: {
          title: 'Desactivar institución',
          message: '¿Desactivar esta institución? Dejará de aparecer como opción seleccionable.',
          confirmLabel: 'Desactivar',
          icon: 'corporate_fare',
        },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        await firstValueFrom(this.http.delete(`/api/institutions/${id}`));
        await this.institutionContext.loadInstitutions();
      });
  }

  async updateInstitutionColor(
    inst: Institution,
    field: 'primaryColor' | 'secondaryColor',
    value: string,
  ): Promise<void> {
    await firstValueFrom(this.http.put(`/api/institutions/${inst.id}`, { [field]: value }));
    await this.institutionContext.loadInstitutions();
  }

  async uploadInstitutionLogo(id: number, event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('logo', file);
    await firstValueFrom(this.http.post(`/api/institutions/${id}/logo/upload`, formData));
    await this.institutionContext.loadInstitutions();
    this.notify.success('Logo actualizado');
  }

  deleteUser(id: number): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        width: '420px',
        data: {
          title: 'Eliminar usuario',
          message: '¿Eliminar este usuario? Esta acción no se puede deshacer.',
        },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        await firstValueFrom(this.http.delete(`/api/users/${id}`));
        await this.loadAll();
      });
  }

  async updateUserCourses(userId: number, courseIds: number[]): Promise<void> {
    const academicYearId = this.academicYearContext.selectedId();
    if (!academicYearId) return;
    await firstValueFrom(
      this.http.put(`/api/users/${userId}/courses`, { academicYearId, courseIds }),
    );
    this.notify.success('Cursos actualizados');
    await this.loadAll();
  }

  async updateUserModules(userId: number, moduleKeys: string[]): Promise<void> {
    await firstValueFrom(this.http.put(`/api/users/${userId}/modules`, { moduleKeys }));
    this.notify.success('Módulos actualizados');
    await this.loadAll();
  }

  readonly selectedRole = () => this.roles().find((r) => r.id === this.selRole) ?? null;

  openRoleDialog(role?: Role): void {
    this.dialog
      .open(RoleDialogComponent, {
        width: '420px',
        data: { mode: role ? 'edit' : 'create', role },
      })
      .afterClosed()
      .subscribe(async (result) => {
        if (!result) return;
        await this.loadAll();
        this.selRole = result.id;
        await this.loadPermissions();
      });
  }

  async loadPermissions(): Promise<void> {
    if (!this.selRole) return;
    const data = await firstValueFrom(
      this.http.get<RolePermission[]>(`/api/roles/permissions/${this.selRole}`),
    );
    this.permissions.set(data);
  }

  async savePermissions(): Promise<void> {
    if (!this.selRole) return;
    try {
      await firstValueFrom(
        this.http.put(`/api/roles/permissions/${this.selRole}`, this.permissions()),
      );
      this.notify.success('Permisos guardados');
    } catch (err) {
      this.notify.error(roleFailureMessage(err, 'Error al guardar los permisos'));
    }
  }

  async onRosterFile(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.importLoading.set(true);
    this.importResult.set(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const result = await firstValueFrom(
        this.http.post<RosterImportResult>('/api/import/roster', fd),
      );
      this.importResult.set(result);
      const feedback = rosterImportFeedback(result);
      if (feedback.toastType === 'warning') {
        this.notify.warning(feedback.toastMessage, { duration: 5000 });
      } else {
        this.notify.success(feedback.toastMessage, { duration: 3000 });
      }
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'Error al importar', { duration: 5000 });
    } finally {
      this.importLoading.set(false);
    }
  }
}
