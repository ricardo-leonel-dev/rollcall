import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { firstValueFrom } from 'rxjs';
import {
  Absence,
  CitationRosterRow,
  Course,
  DashboardSummary,
  EffectivePermission,
  NonSchoolDay,
} from '../../core/models/index';
import { AcademicYearContextService } from '../../core/services/academic-year-context.service';
import { AuthService } from '../../core/services/auth.service';
import { NotificationService } from '../../core/services/notification.service';
import { QuarterContextService } from '../../core/services/quarter-context.service';
import { CitationDialogComponent } from '../../shared/components/citation-dialog/citation-dialog.component';
import { dateToDateString } from '../../shared/utils/date.util';
import {
  OWN_PERMISSIONS_URL,
  canReadResource,
  canRegisterAbsences,
  resolveResourcePermissions,
} from '../../shared/utils/permission.util';
import {
  alertStudents,
  alertTitle,
  chartBarLabel,
  chartDays,
  chartSummaryText,
  comparisonLookup,
  comparisonWords,
  contextSubtitle,
  courseIdByName,
  courseRows,
  customRangeState,
  delta,
  doubledItems,
  greeting,
  initialRange,
  normalizeSummary,
  oldUnjustified,
  oldUnjustifiedCutoff,
  periodKpis,
  previousPeriod,
  rangeLabel,
  rangeMenuSections,
  registerQueryParams,
  resolvePresetRange,
  seeAllQueryParams,
  stripDays,
  stripLabel,
  studentStrip,
  todayChips,
  todayHeading,
  todayHeadline,
  validateCustomRange,
} from './dashboard-view';
import type {
  ChartDay,
  ComparisonWords,
  DashboardRange,
  Delta,
  DoubledItem,
  OldUnjustified,
  PendingStudent,
  PreviousPeriod,
  RangeMenuItem,
  StripCell,
} from './dashboard-view';

type Student = DashboardSummary['topStudents'][number];

interface StudentRow {
  student: Student;
  cells: StripCell[];
  label: string;
}

const EMPTY_SUMMARY: DashboardSummary = {
  totalAbsences: 0,
  totalTardies: 0,
  justifiedCount: 0,
  unjustifiedCount: 0,
  justifiedPercent: 0,
  topStudents: [],
  byCourse: [],
  absencesByDay: [],
};

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    MatDatepickerModule,
    MatDividerModule,
    MatFormFieldModule,
    MatInputModule,
    MatMenuModule,
  ],
  styles: [
    `
      .dash,
      .card-title,
      .alert-name,
      .kpi-value,
      .student-row {
        color: var(--color-ink);
      }
      .dash-subtitle,
      .menu-heading,
      .empty,
      .alert-meta,
      .kpi-label,
      .kpi-sub,
      .chart-axis,
      .chart-label,
      .chart-summary,
      .legend,
      .student-head,
      .student-course,
      .course-table th {
        color: var(--color-muted);
      }
      .row-line {
        border-top: 1px solid var(--color-line);
      }
      .pill-text {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .menu-check {
        font-size: 18px !important;
      }
      .dash-error {
        background: var(--color-err-bg);
        color: var(--color-err-ink);
      }
      .alert-icon {
        background: var(--color-f-soft);
        color: var(--color-f-ink);
      }
      .alert-icon .material-symbols-rounded,
      .student-chevron {
        font-size: 22px !important;
      }
      .chart-line {
        border-top: 1px solid var(--color-line);
      }
      .chart-bar--week,
      .chart-label--week {
        border-left: 1px dashed var(--color-line);
      }
      .chart-seg--f {
        background: var(--color-f);
      }
      .chart-seg--at {
        background: var(--color-at);
        border-radius: 4px 4px 0 0;
      }
      .chart-tip {
        background: var(--color-ink);
        color: var(--color-bg);
      }
      .legend-mark {
        width: 12px;
        height: 12px;
        border-radius: 5px;
      }
      .strip-cell {
        width: 20px;
        height: 20px;
        border-radius: 5px;
      }
      .legend-mark,
      .strip-cell {
        background: var(--color-fill);
      }
      .legend-mark--f,
      .strip-cell--f,
      .total-mark--f,
      .course-bar-fill {
        background: var(--color-f);
      }
      .legend-mark--at,
      .strip-cell--at,
      .total-mark--at {
        background: var(--color-at);
      }
      .legend-mark--fj,
      .strip-cell--fj {
        box-shadow: inset 0 0 0 2px var(--color-f);
      }
      .legend-mark--atj,
      .strip-cell--atj {
        box-shadow: inset 0 0 0 2px var(--color-at);
      }
      .student-row,
      .see-all {
        font-family: inherit;
      }
      .student-row:hover {
        background: var(--color-fill);
      }
      .total-mark {
        width: 8px;
        height: 8px;
        border-radius: 2px;
      }
      .see-all {
        color: var(--color-acc-ink);
      }
      .course-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 15px;
      }
      .course-table th {
        padding: 0 12px 10px;
        font-size: 13px;
        font-weight: 600;
        text-align: left;
      }
      .course-table td {
        padding: 11px 12px;
        font-variant-numeric: tabular-nums;
      }
      .course-table th:first-child,
      .course-table td:first-child {
        padding-left: 0;
      }
      .course-table th:last-child,
      .course-table td:last-child {
        padding-right: 0;
      }
      .course-number {
        text-align: right;
      }
      .course-bar {
        height: 8px;
        border-radius: 4px;
        background: var(--color-fill);
        overflow: hidden;
      }
      .course-bar-fill {
        display: block;
        height: 100%;
        border-radius: 4px;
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
      .kpi-delta-row {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 10px;
      }
      .kpi-delta {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 14px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
      }
      .kpi-delta .material-symbols-rounded {
        font-size: 18px !important;
      }
      .kpi-delta--up,
      .course-delta--up {
        color: var(--color-bad);
      }
      .kpi-delta--down,
      .course-delta--down {
        color: var(--color-good);
      }
      .kpi-delta--equal,
      .course-delta--equal {
        color: var(--color-muted);
      }
      .course-delta {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        font-variant-numeric: tabular-nums;
      }
      .course-delta .material-symbols-rounded {
        font-size: 16px !important;
      }
      .attention-icon {
        background: var(--color-acc-soft);
        color: var(--color-acc);
      }
      .attention-icon .material-symbols-rounded {
        font-size: 22px !important;
      }
      .attention-title {
        color: var(--color-ink);
        font-size: 16px;
        font-weight: 600;
      }
      .attention-detail {
        color: var(--color-muted);
        font-size: 14px;
        line-height: 1.45;
      }
      .attention-error {
        color: var(--color-err-ink);
        font-size: 14px;
      }
      .attention-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 14px;
      }
      .attention-action {
        flex: none;
      }
      .review-list {
        animation: review-fade 150ms ease-out;
      }
      @keyframes review-fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
      @media (max-width: 767px) {
        .kpi-delta {
          flex-basis: 100%;
        }
      }
      @media (max-width: 399px) {
        .attention-row {
          display: grid;
          grid-template-columns: 40px minmax(0, 1fr);
          align-items: start;
          gap: 10px 14px;
        }
        .attention-error {
          grid-column: 1 / -1;
        }
        .attention-action {
          grid-column: 2;
          justify-self: start;
        }
        .review-list {
          padding-left: 0;
        }
      }
      @media (min-width: 400px) {
        .review-list {
          padding-left: 54px;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .review-list {
          animation: none;
        }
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
    <div class="dash flex flex-col gap-4 md:gap-6">
      <div class="flex flex-col gap-4">
        <div
          class="flex flex-col gap-4 md:flex-row md:flex-wrap md:items-end md:justify-between md:gap-6"
        >
          <div>
            <h1 class="dash-title m-0 text-[26px] font-semibold tracking-[-0.02em] md:text-[30px]">
              {{ greetingText() }}
            </h1>
            <p class="dash-subtitle m-0 mt-1 text-sm md:text-base">{{ subtitle() }}</p>
          </div>

          <div class="flex flex-col gap-2 md:flex-row">
            <button
              type="button"
              class="ds-context-pill w-full justify-start md:w-auto"
              aria-haspopup="menu"
              [attr.aria-label]="'Rango de fechas, ' + rangeLabelText()"
              [matMenuTriggerFor]="rangeMenu"
            >
              <span class="material-symbols-rounded" aria-hidden="true">date_range</span>
              <span class="pill-text">{{ rangeLabelText() }}</span>
              <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
            </button>
            <mat-menu #rangeMenu="matMenu">
              @for (section of rangeSections(); track $index; let last = $last) {
                @if (section.heading) {
                  <div
                    class="menu-heading px-4 pt-2 pb-1 text-[13px] font-semibold"
                    role="presentation"
                  >
                    {{ section.heading }}
                  </div>
                }
                @for (item of section.items; track item.label) {
                  <button
                    mat-menu-item
                    type="button"
                    role="menuitemradio"
                    [attr.aria-checked]="isCurrentRange(item)"
                    (click)="pickRange(item)"
                  >
                    @if (isCurrentRange(item)) {
                      <span class="material-symbols-rounded menu-check" aria-hidden="true"
                        >check</span
                      >
                    }
                    <span>{{ item.label }}</span>
                  </button>
                }
                @if (!last) {
                  <mat-divider />
                }
              }
            </mat-menu>

            <button
              #coursePill
              type="button"
              class="ds-context-pill w-full justify-start md:w-auto"
              aria-haspopup="menu"
              [attr.aria-label]="'Curso, ' + courseLabel()"
              [matMenuTriggerFor]="courseMenu"
            >
              <span class="material-symbols-rounded" aria-hidden="true">class</span>
              <span class="pill-text">{{ courseLabel() }}</span>
              <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
            </button>
            <mat-menu #courseMenu="matMenu">
              <button
                mat-menu-item
                type="button"
                role="menuitemradio"
                [attr.aria-checked]="courseId() === null"
                (click)="pickCourse(null)"
              >
                @if (courseId() === null) {
                  <span class="material-symbols-rounded menu-check" aria-hidden="true">check</span>
                }
                <span>Todos los cursos</span>
              </button>
              @for (course of courses(); track course.id) {
                <button
                  mat-menu-item
                  type="button"
                  role="menuitemradio"
                  [attr.aria-checked]="courseId() === course.id"
                  (click)="pickCourse(course.id)"
                >
                  @if (courseId() === course.id) {
                    <span class="material-symbols-rounded menu-check" aria-hidden="true"
                      >check</span
                    >
                  }
                  <span>{{ course.name }}</span>
                </button>
              }
            </mat-menu>
          </div>
        </div>

        @if (range().preset === 'custom') {
          <div class="flex flex-wrap items-end gap-4">
            <div class="w-full md:w-[180px]">
              <label class="ds-label" for="dash-from">Desde</label>
              <mat-form-field class="ds-field" appearance="fill" subscriptSizing="dynamic">
                <input
                  matInput
                  id="dash-from"
                  [matDatepicker]="fromPicker"
                  [ngModel]="customFrom()"
                  (ngModelChange)="onCustomFrom($event)"
                />
                <mat-datepicker-toggle matIconSuffix [for]="fromPicker"></mat-datepicker-toggle>
                <mat-datepicker #fromPicker></mat-datepicker>
              </mat-form-field>
            </div>
            <div class="w-full md:w-[180px]">
              <label class="ds-label" for="dash-to">Hasta</label>
              <mat-form-field class="ds-field" appearance="fill" subscriptSizing="dynamic">
                <input
                  matInput
                  id="dash-to"
                  [matDatepicker]="toPicker"
                  [ngModel]="customTo()"
                  (ngModelChange)="onCustomTo($event)"
                />
                <mat-datepicker-toggle matIconSuffix [for]="toPicker"></mat-datepicker-toggle>
                <mat-datepicker #toPicker></mat-datepicker>
              </mat-form-field>
            </div>
            @if (customError() === 'inverted') {
              <p class="ds-field-error">La fecha Desde debe ser anterior o igual a Hasta.</p>
            }
          </div>
        }
      </div>

      <section
        class="today-band"
        aria-label="Hoy"
        [attr.aria-busy]="todayLoading() ? 'true' : null"
      >
        <div class="today-band__top">
          <div class="today-band__text">
            <span class="today-band__date">{{ todayHeadingText() }}</span>
            @if (todayLoading()) {
              <p class="today-band__message">Cargando el día…</p>
            } @else if (todayError()) {
              <p class="today-band__message">No se pudo cargar el día de hoy.</p>
              <button type="button" class="ds-btn ds-btn--soft" (click)="loadToday()">
                Reintentar
              </button>
            } @else {
              <p class="today-band__headline">{{ todayHeadlineText() }}</p>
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

        @if (!todayLoading() && !todayError() && todayChipList().length > 0) {
          <ul class="today-chips">
            @for (chip of todayChipList(); track chip.course) {
              <li class="today-chip">
                <span>{{ chip.course }}</span>
                <span class="today-chip__counts" aria-hidden="true">{{ chip.counts }}</span>
                <span class="sr-only">{{ chip.spoken }}</span>
              </li>
            }
          </ul>
        }
      </section>

      @if (loading()) {
        <div class="py-2" aria-busy="true">
          <p class="empty m-0 text-[15px] leading-[1.5]">Cargando el resumen…</p>
        </div>
      } @else if (loadError()) {
        <section
          class="ds-card dash-error flex flex-col items-start gap-4 p-[18px] md:px-7 md:py-6"
        >
          <p class="m-0 text-[15px]">No se pudo cargar el resumen.</p>
          <button type="button" class="ds-btn ds-btn--soft" (click)="loadSummary()">
            Reintentar
          </button>
        </section>
      } @else {
        <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
          <section class="ds-card p-[18px] md:px-7 md:py-6">
            <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
              <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">Para atender</h2>
            </div>

            @if (alerts().length > 0) {
              <div class="mb-2 flex items-center gap-3.5">
                <span
                  class="alert-icon flex h-10 w-10 flex-none items-center justify-center rounded-xl"
                >
                  <span class="material-symbols-rounded" aria-hidden="true">person_alert</span>
                </span>
                <p class="alert-name m-0 text-base font-semibold leading-[1.35]">
                  {{ alertTitle(alerts().length) }}
                </p>
              </div>
            }

            @if (attentionItems() > 0) {
              <ul class="m-0 list-none p-0">
                @for (student of alerts(); track $index) {
                  <li class="row-line flex min-h-[44px] items-center gap-3.5 py-2.5">
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="alert-name text-[15px] font-medium">{{
                        student.studentName
                      }}</span>
                      <span class="alert-meta text-sm"
                        >{{ student.course }} · {{ student.totalAbsences }} faltas sin
                        justificar</span
                      >
                    </span>
                    @if (canCite()) {
                      <button
                        type="button"
                        class="ds-btn ds-btn--soft flex-none"
                        [disabled]="citingId() === student.enrollmentId"
                        [attr.aria-busy]="citingId() === student.enrollmentId ? 'true' : null"
                        (click)="cite(student)"
                      >
                        Citar
                      </button>
                    }
                  </li>
                }

                @if (oldError()) {
                  <li class="row-line attention-row py-4">
                    <p class="attention-error m-0">
                      No se pudieron cargar las faltas sin justificar.
                    </p>
                    <button
                      type="button"
                      class="ds-btn ds-btn--soft attention-action"
                      (click)="loadOldUnjustified()"
                    >
                      Reintentar
                    </button>
                  </li>
                } @else if (old(); as pending) {
                  <li class="row-line py-4">
                    <div class="attention-row">
                      <span
                        class="attention-icon flex h-10 w-10 flex-none items-center justify-center rounded-xl"
                      >
                        <span class="material-symbols-rounded" aria-hidden="true"
                          >pending_actions</span
                        >
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span class="attention-title">{{ pending.title }}</span>
                        <span class="attention-detail">{{ pending.detail }}</span>
                      </span>
                      <button
                        type="button"
                        class="ds-btn ds-btn--soft attention-action"
                        [attr.aria-expanded]="reviewOpen()"
                        aria-controls="dash-review-list"
                        (click)="toggleReview()"
                      >
                        {{ reviewOpen() ? 'Ocultar' : 'Revisar' }}
                      </button>
                    </div>

                    @if (reviewOpen()) {
                      <ul id="dash-review-list" class="review-list m-0 mt-2 list-none p-0">
                        @for (student of pending.students; track student.enrollmentId) {
                          <li
                            class="row-line flex min-h-[44px] flex-wrap items-center gap-3 py-2.5"
                          >
                            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                              <span class="alert-name text-[15px] font-medium">{{
                                student.studentName
                              }}</span>
                              <span class="alert-meta text-sm">{{ student.detail }}</span>
                            </span>
                            @if (justifyParams(student); as params) {
                              <a
                                class="ds-btn ds-btn--soft flex-none"
                                routerLink="/inspectors/justifications"
                                [queryParams]="params"
                              >
                                Justificar
                              </a>
                            }
                          </li>
                        }
                      </ul>
                    }
                  </li>
                }

                @for (item of doubled(); track $index) {
                  <li class="row-line attention-row py-4">
                    <span
                      class="attention-icon flex h-10 w-10 flex-none items-center justify-center rounded-xl"
                    >
                      <span class="material-symbols-rounded" aria-hidden="true">trending_up</span>
                    </span>
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="attention-title">{{ item.title }}</span>
                      <span class="attention-detail">{{ item.detail }}</span>
                    </span>
                    @if (seeCourseId(item.course); as courseId) {
                      <button
                        type="button"
                        class="ds-btn ds-btn--soft attention-action"
                        (click)="seeCourse(courseId)"
                      >
                        Ver curso
                      </button>
                    }
                  </li>
                }
              </ul>
            } @else {
              <p class="empty m-0 text-[15px] leading-[1.5]">
                Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar en este
                período.
              </p>
            }
          </section>

          <section class="ds-card p-[18px] md:px-7 md:py-6">
            <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
              <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">
                {{ rangeLabelText() }}
              </h2>
            </div>

            @if (customError() === 'incomplete') {
              <p class="empty m-0 text-[15px] leading-[1.5]">
                Elige la fecha Desde y Hasta para ver el período.
              </p>
            } @else {
              <div class="mb-5 grid grid-cols-3 gap-4">
                <div class="flex min-w-0 flex-col gap-1">
                  <span class="ds-type-mark ds-type-mark--f">Faltas</span>
                  <span class="kpi-delta-row">
                    <span
                      class="kpi-value text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums"
                      >{{ kpis().faltas }}</span
                    >
                    @if (faltasDelta(); as faltaDelta) {
                      <span
                        class="kpi-delta"
                        [class.kpi-delta--up]="faltaDelta.direction === 'up'"
                        [class.kpi-delta--down]="faltaDelta.direction === 'down'"
                        [class.kpi-delta--equal]="faltaDelta.direction === 'equal'"
                      >
                        <span class="material-symbols-rounded" aria-hidden="true">{{
                          kpiDeltaIcon(faltaDelta.direction)
                        }}</span>
                        <span class="kpi-delta__value">{{ faltaDelta.text }}</span>
                      </span>
                    }
                  </span>
                  @if (kpiWords(); as words) {
                    <span class="kpi-sub text-[13px]">{{ words.kpi }}</span>
                  }
                </div>
                <div class="flex min-w-0 flex-col gap-1">
                  <span class="ds-type-mark ds-type-mark--at">Atrasos</span>
                  <span class="kpi-delta-row">
                    <span
                      class="kpi-value text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums"
                      >{{ kpis().atrasos }}</span
                    >
                    @if (atrasosDelta(); as atrasoDelta) {
                      <span
                        class="kpi-delta"
                        [class.kpi-delta--up]="atrasoDelta.direction === 'up'"
                        [class.kpi-delta--down]="atrasoDelta.direction === 'down'"
                        [class.kpi-delta--equal]="atrasoDelta.direction === 'equal'"
                      >
                        <span class="material-symbols-rounded" aria-hidden="true">{{
                          kpiDeltaIcon(atrasoDelta.direction)
                        }}</span>
                        <span class="kpi-delta__value">{{ atrasoDelta.text }}</span>
                      </span>
                    }
                  </span>
                  @if (kpiWords(); as words) {
                    <span class="kpi-sub text-[13px]">{{ words.kpi }}</span>
                  }
                </div>
                <div class="flex min-w-0 flex-col gap-1">
                  <span class="kpi-label text-sm">Justificadas</span>
                  <span
                    class="kpi-value text-[32px] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums"
                    >{{ justifiedValue() }}</span
                  >
                  <span class="kpi-sub text-[13px]">{{ justifiedDetail() }}</span>
                </div>
              </div>

              @if (comparisonError()) {
                <div class="mb-5 flex flex-wrap items-center gap-3">
                  <p class="attention-error m-0">No se pudo comparar con el período anterior.</p>
                  <button
                    type="button"
                    class="ds-btn ds-btn--soft flex-none"
                    (click)="loadComparison()"
                  >
                    Reintentar
                  </button>
                </div>
              }

              @if (chartEmpty()) {
                <p class="empty m-0 text-[15px] leading-[1.5]">
                  Sin faltas ni atrasos en este período. Prueba con otro rango de fechas.
                </p>
              } @else {
                <div
                  class="grid grid-cols-[auto_1fr] gap-2"
                  role="group"
                  aria-label="Faltas y atrasos por día"
                >
                  <div
                    class="chart-axis flex h-[200px] flex-col-reverse justify-between text-xs"
                    aria-hidden="true"
                  >
                    @for (tick of yTicks(); track tick) {
                      <span>{{ tick }}</span>
                    }
                  </div>
                  <div class="min-w-0">
                    <div class="relative h-[200px]">
                      @for (tick of yTicks(); track tick; let index = $index) {
                        <span
                          class="chart-line absolute left-0 right-0"
                          [style.bottom.%]="(index / 3) * 100"
                        ></span>
                      }
                      <ul class="relative m-0 flex h-full list-none items-end p-0">
                        @for (day of days(); track day.date) {
                          <li
                            class="h-full min-w-0 flex-1"
                            [class.chart-bar--week]="day.weekStart"
                            tabindex="0"
                            [attr.aria-label]="barLabel(day)"
                            (mouseenter)="activeDay.set(day.date)"
                            (mouseleave)="activeDay.set(null)"
                            (focus)="activeDay.set(day.date)"
                            (blur)="activeDay.set(null)"
                          >
                            <span class="relative flex h-full flex-col justify-end">
                              @if (activeDay() === day.date) {
                                <span
                                  class="chart-tip absolute bottom-full left-1/2 z-[2] -translate-x-1/2 rounded-lg px-2 py-1 text-[13px] whitespace-nowrap"
                                  >{{ barLabel(day) }}</span
                                >
                              }
                              <span
                                class="chart-seg chart-seg--at mx-auto block w-full max-w-[28px]"
                                [style.height.%]="segmentPercent(day.tardies)"
                              ></span>
                              <span
                                class="chart-seg chart-seg--f mx-auto block w-full max-w-[28px]"
                                [style.height.%]="segmentPercent(day.absences)"
                              ></span>
                            </span>
                          </li>
                        }
                      </ul>
                    </div>
                    <ul class="m-0 flex list-none p-0 pt-1.5" aria-hidden="true">
                      @for (day of days(); track day.date) {
                        <li
                          class="chart-label flex min-w-0 flex-1 flex-col items-center text-xs leading-[1.3]"
                          [class.chart-label--week]="day.weekStart"
                        >
                          @if (day.labelled) {
                            <span>{{ day.weekday }}</span>
                            <span>{{ day.day }}</span>
                          }
                        </li>
                      }
                    </ul>
                  </div>
                </div>
                <p class="chart-summary m-0 mt-3 text-[13px]">{{ chartSummary() }}</p>
              }
            }
          </section>
        </div>

        <section class="ds-card p-[18px] md:px-7 md:py-6">
          <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
            <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">
              {{ isMobile() ? 'Más inasistencias' : 'Estudiantes con más inasistencias' }}
            </h2>
            <ul class="legend m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-sm">
              <li class="inline-flex items-center gap-1.5">
                <span class="legend-mark legend-mark--f"></span>Falta
              </li>
              <li class="inline-flex items-center gap-1.5">
                <span class="legend-mark legend-mark--fj"></span>Falta justificada
              </li>
              <li class="inline-flex items-center gap-1.5">
                <span class="legend-mark legend-mark--at"></span>Atraso
              </li>
              <li class="inline-flex items-center gap-1.5">
                <span class="legend-mark legend-mark--atj"></span>Atraso justificado
              </li>
            </ul>
          </div>

          @if (studentRows().length > 0) {
            <div
              class="student-head hidden text-[13px] font-semibold md:grid md:grid-cols-[minmax(0,1fr)_140px_232px_90px_40px] md:items-center md:gap-4 md:pb-2.5"
            >
              <span>Estudiante</span>
              <span>Curso</span>
              <span class="flex gap-1" aria-hidden="true">
                @for (day of stripDayList(); track $index) {
                  <span class="w-5 text-center tabular-nums">{{ dayNumber(day) }}</span>
                }
              </span>
              <span class="text-right">Total</span>
              <span></span>
            </div>
            <ul class="m-0 list-none p-0">
              @for (row of visibleStudents(); track $index) {
                <li>
                  <button
                    type="button"
                    class="student-row row-line grid w-full min-h-[44px] cursor-pointer grid-cols-2 items-center gap-x-3 gap-y-1 border-0 bg-transparent py-2.5 text-left md:grid-cols-[minmax(0,1fr)_140px_232px_90px_40px] md:gap-4"
                    (click)="openStudent(row.student)"
                  >
                    <span class="alert-name truncate text-[15px] font-medium">{{
                      row.student.studentName
                    }}</span>
                    <span class="student-course text-right text-[15px] md:text-left">{{
                      row.student.course
                    }}</span>
                    <span class="inline-flex gap-1" role="img" [attr.aria-label]="row.label">
                      @for (cell of row.cells; track $index) {
                        <span
                          class="strip-cell"
                          [class.strip-cell--f]="cell === 'F'"
                          [class.strip-cell--at]="cell === 'AT'"
                          [class.strip-cell--fj]="cell === 'FJ'"
                          [class.strip-cell--atj]="cell === 'ATJ'"
                        ></span>
                      }
                    </span>
                    <span
                      class="flex justify-end gap-3 text-sm tabular-nums"
                      [attr.aria-label]="totalsLabel(row.student)"
                    >
                      <span class="inline-flex items-center gap-1.5" aria-hidden="true">
                        <span class="total-mark total-mark--f"></span>
                        {{ row.student.totalAbsences }}
                      </span>
                      <span class="inline-flex items-center gap-1.5" aria-hidden="true">
                        <span class="total-mark total-mark--at"></span>
                        {{ row.student.totalTardies }}
                      </span>
                    </span>
                    <span
                      class="material-symbols-rounded student-chevron hidden md:block md:justify-self-end"
                      aria-hidden="true"
                      >chevron_right</span
                    >
                  </button>
                </li>
              }
            </ul>
            @if (isMobile()) {
              <button
                type="button"
                class="see-all flex min-h-[44px] cursor-pointer items-center border-0 bg-transparent p-0 text-[15px] font-semibold"
                (click)="seeAll()"
              >
                Ver todo
              </button>
            }
          } @else {
            <p class="empty m-0 text-[15px] leading-[1.5]">
              Ningún estudiante tiene faltas o atrasos sin justificar en este período.
            </p>
          }
        </section>

        <section class="ds-card p-[18px] md:px-7 md:py-6">
          <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
            <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">Cursos</h2>
          </div>

          @if (rows().length > 0) {
            <table class="course-table">
              <thead>
                <tr>
                  <th scope="col">Curso</th>
                  <th scope="col">Faltas</th>
                  <th scope="col" class="course-number">Atrasos</th>
                  <th scope="col" class="course-number">Justificadas</th>
                  @if (comparisonReady()) {
                    <th scope="col" class="course-number">Faltas vs. período anterior</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (row of rows(); track row.course) {
                  <tr>
                    <td class="row-line font-medium">{{ row.course }}</td>
                    <td class="row-line">
                      <span class="flex items-center gap-2.5">
                        <span class="course-bar w-20 md:w-[120px] max-[399px]:hidden">
                          <span class="course-bar-fill" [style.width.%]="row.barPercent"></span>
                        </span>
                        <span>{{ row.totalAbsences }}</span>
                      </span>
                    </td>
                    <td class="row-line course-number">{{ row.totalTardies }}</td>
                    <td class="row-line course-number">
                      {{ row.justifiedPercent === null ? '—' : row.justifiedPercent + ' %' }}
                    </td>
                    @if (comparisonReady()) {
                      <td class="row-line course-number">
                        @if (row.delta; as rowDelta) {
                          @if (rowDelta.direction === 'equal') {
                            <span class="course-delta course-delta--equal">igual</span>
                          } @else {
                            <span
                              class="course-delta"
                              [class.course-delta--up]="rowDelta.direction === 'up'"
                              [class.course-delta--down]="rowDelta.direction === 'down'"
                            >
                              <span class="material-symbols-rounded" aria-hidden="true">{{
                                courseDeltaIcon(rowDelta.direction)
                              }}</span>
                              <span class="course-delta__value">{{ rowDelta.text }}</span>
                            </span>
                          }
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p class="empty m-0 text-[15px] leading-[1.5]">
              Sin registros en este período. Prueba con otro rango de fechas.
            </p>
          }
        </section>
      }
    </div>
  `,
})
export class DashboardComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly notify = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly academicYearContext = inject(AcademicYearContextService);
  private readonly quarterContext = inject(QuarterContextService);

  private readonly now = new Date();
  private readonly today = dateToDateString(this.now);
  private readonly mobileQuery = window.matchMedia('(max-width: 767px)');
  private readonly mobileListener = (event: MediaQueryListEvent): void => {
    this.isMobile.set(event.matches);
  };

  private requestId = 0;
  private todayRequestId = 0;
  private comparisonRequestId = 0;
  private oldRequestId = 0;

  readonly range = signal<DashboardRange>({
    preset: 'full',
    from: null,
    to: null,
    quarterId: null,
  });
  readonly courseId = signal<number | null>(null);
  readonly courses = signal<Course[]>([]);
  readonly summary = signal<DashboardSummary | null>(null);
  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly citeAllowed = signal(false);
  readonly citingId = signal<number | null>(null);
  readonly activeDay = signal<string | null>(null);
  readonly customFrom = signal<Date | null>(null);
  readonly customTo = signal<Date | null>(null);
  readonly isMobile = signal(this.mobileQuery.matches);
  readonly todaySummary = signal<DashboardSummary | null>(null);
  readonly todayLoading = signal(false);
  readonly todayError = signal(false);
  readonly registerAllowed = signal(false);
  readonly nonSchoolDays = signal<string[]>([]);
  readonly previous = signal<PreviousPeriod | null>(null);
  readonly previousSummary = signal<DashboardSummary | null>(null);
  readonly comparisonLoading = signal(false);
  readonly comparisonError = signal(false);
  readonly oldAbsences = signal<Absence[]>([]);
  readonly oldLoading = signal(false);
  readonly oldError = signal(false);
  readonly absencesReadable = signal(false);
  readonly reviewOpen = signal(false);

  private readonly coursePill = viewChild<ElementRef<HTMLButtonElement>>('coursePill');

  readonly greetingText = computed(() => {
    const user = this.auth.currentUser();
    return greeting(this.now, user?.fullName ?? null, user?.username ?? null);
  });

  readonly rangeSections = computed(() => rangeMenuSections(this.quarterContext.quarters()));

  readonly rangeLabelText = computed(() =>
    rangeLabel(this.range(), this.quarterContext.quarters()),
  );

  readonly courseLabel = computed(
    () =>
      this.courses().find((course) => course.id === this.courseId())?.name ?? 'Todos los cursos',
  );

  readonly subtitle = computed(() =>
    contextSubtitle(
      this.range(),
      this.quarterContext.quarters(),
      this.academicYearContext.selected(),
      this.today,
    ),
  );

  readonly customError = computed(() => customRangeState(this.range()));

  readonly kpis = computed(() => periodKpis(this.summary() ?? EMPTY_SUMMARY));

  readonly justifiedValue = computed(() => {
    const percent = this.kpis().justifiedPercent;
    return percent === null ? '—' : `${percent} %`;
  });

  readonly justifiedDetail = computed(() => {
    const { justifiedPercent, justifiedFaltas, faltas } = this.kpis();
    return justifiedPercent === null
      ? 'Sin faltas en este período'
      : `${justifiedFaltas} de ${faltas} faltas`;
  });

  readonly days = computed(() =>
    chartDays(
      this.range(),
      this.academicYearContext.selected(),
      this.summary()?.absencesByDay ?? [],
      this.today,
    ),
  );

  readonly chartMax = computed(() =>
    this.days().reduce((max, day) => Math.max(max, day.absences + day.tardies), 0),
  );

  readonly chartStep = computed(() => Math.max(1, Math.ceil(this.chartMax() / 3)));

  readonly yTicks = computed(() => {
    const step = this.chartStep();
    return [0, step, step * 2, step * 3];
  });

  readonly chartEmpty = computed(() => this.days().length === 0 || this.chartMax() === 0);

  readonly chartSummary = computed(() => chartSummaryText(this.days()));

  readonly alerts = computed(() => alertStudents(this.summary() ?? EMPTY_SUMMARY));

  readonly canCite = computed(
    () => this.citeAllowed() && this.academicYearContext.selectedId() !== null,
  );

  readonly stripDayList = computed(() =>
    stripDays(this.range(), this.academicYearContext.selected(), this.today),
  );

  readonly studentRows = computed<StudentRow[]>(() =>
    (this.summary()?.topStudents ?? []).map((student) => {
      const cells = studentStrip(this.stripDayList(), student.breakdown ?? []);
      return { student, cells, label: stripLabel(cells) };
    }),
  );

  readonly visibleStudents = computed(() =>
    this.isMobile() ? this.studentRows().slice(0, 5) : this.studentRows(),
  );

  readonly rows = computed(() => {
    const previous = this.previousSummary();
    return courseRows(
      this.summary()?.byCourse ?? [],
      this.comparisonReady() && previous ? previous.byCourse : null,
    );
  });

  readonly comparisonReady = computed(
    () =>
      !this.comparisonLoading() &&
      !this.comparisonError() &&
      this.previous() !== null &&
      this.previousSummary() !== null,
  );

  readonly kpiWords = computed<ComparisonWords | null>(() => {
    const period = this.previous();
    if (!this.comparisonReady() || period === null) return null;
    return comparisonWords(this.range(), period.schoolDays, this.isMobile());
  });

  readonly faltasDelta = computed<Delta | null>(() => {
    const previous = this.previousSummary();
    if (!this.comparisonReady() || previous === null) return null;
    return delta(this.kpis().faltas, previous.totalAbsences);
  });

  readonly atrasosDelta = computed<Delta | null>(() => {
    const previous = this.previousSummary();
    if (!this.comparisonReady() || previous === null) return null;
    return delta(this.kpis().atrasos, previous.totalTardies);
  });

  readonly doubled = computed<DoubledItem[]>(() => {
    const current = this.summary();
    const previous = this.previousSummary();
    const words = this.kpiWords();
    if (!current || !previous || !words) return [];
    return doubledItems(current, previous, words);
  });

  readonly old = computed<OldUnjustified | null>(() => {
    if (this.oldLoading() || this.oldError()) return null;
    const rows = this.oldAbsences();
    return rows.length === 0 ? null : oldUnjustified(rows, this.today);
  });

  readonly attentionItems = computed(
    () =>
      this.alerts().length +
      this.doubled().length +
      (this.oldError() || this.old() !== null ? 1 : 0),
  );

  readonly canJustify = computed(() => this.auth.canAccessModule('justifications'));

  readonly todayHeadingText = computed(() => todayHeading(this.today));

  readonly todayHeadlineText = computed(() => {
    const summary = this.todaySummary();
    if (!summary) return '';
    return todayHeadline(summary, this.courseId() !== null ? this.courseLabel() : null);
  });

  readonly todayChipList = computed(() => todayChips(this.todaySummary()?.byCourse ?? []));

  readonly registerParams = computed(() => registerQueryParams(this.courseId()));

  async ngOnInit(): Promise<void> {
    this.mobileQuery.addEventListener('change', this.mobileListener);
    this.range.set(
      initialRange(this.quarterContext.quarters(), this.quarterContext.defaultQuarterId()),
    );
    void this.loadCourses();
    void this.loadPermissions();
    void this.loadToday();
    void this.loadComparison();
    await this.loadSummary();
  }

  ngOnDestroy(): void {
    this.mobileQuery.removeEventListener('change', this.mobileListener);
  }

  isCurrentRange(item: RangeMenuItem): boolean {
    const current = this.range();
    if (item.preset === 'quarter') {
      return current.preset === 'quarter' && current.quarterId === item.quarterId;
    }
    return current.preset === item.preset;
  }

  pickRange(item: RangeMenuItem): void {
    if (item.preset === 'quarter') {
      const quarter = this.quarterContext.quarters().find((q) => q.id === item.quarterId);
      if (!quarter?.startDate || !quarter.endDate) return;
      this.range.set({
        preset: 'quarter',
        from: quarter.startDate,
        to: quarter.endDate,
        quarterId: quarter.id,
      });
      void this.loadSummary();
      void this.loadComparison();
      return;
    }

    if (item.preset === 'custom') {
      this.customFrom.set(null);
      this.customTo.set(null);
      this.range.set({ preset: 'custom', from: null, to: null, quarterId: null });
      this.clearSummary();
      return;
    }

    const { from, to } = resolvePresetRange(item.preset, this.today);
    this.range.set({ preset: item.preset, from, to, quarterId: null });
    void this.loadSummary();
    void this.loadComparison();
  }

  pickCourse(id: number | null): void {
    if (this.courseId() === id) return;
    this.courseId.set(id);
    // La lista desplegada describe las faltas de otro curso: se cierra con el cambio.
    this.reviewOpen.set(false);
    void this.loadToday();
    void this.loadSummary();
    void this.loadComparison();
    void this.loadOldUnjustified();
  }

  seeCourse(id: number): void {
    this.pickCourse(id);
    this.coursePill()?.nativeElement.focus();
  }

  seeCourseId(name: string): number | null {
    const id = courseIdByName(this.courses(), name);
    return id === null || id === this.courseId() ? null : id;
  }

  justifyParams(student: PendingStudent): { course: number; enrollmentId: number } | null {
    if (!this.canJustify()) return null;
    const course = courseIdByName(this.courses(), student.course);
    return course === null ? null : { course, enrollmentId: student.enrollmentId };
  }

  toggleReview(): void {
    this.reviewOpen.update((open) => !open);
  }

  kpiDeltaIcon(direction: Delta['direction']): string {
    return direction === 'up'
      ? 'trending_up'
      : direction === 'down'
        ? 'trending_down'
        : 'trending_flat';
  }

  courseDeltaIcon(direction: Delta['direction']): string {
    return direction === 'up' ? 'arrow_upward' : 'arrow_downward';
  }

  onCustomFrom(value: Date | null): void {
    this.customFrom.set(value);
    this.applyCustomRange();
  }

  onCustomTo(value: Date | null): void {
    this.customTo.set(value);
    this.applyCustomRange();
  }

  private applyCustomRange(): void {
    const from = this.customFrom() ? dateToDateString(this.customFrom()) : null;
    const to = this.customTo() ? dateToDateString(this.customTo()) : null;
    this.range.set({ preset: 'custom', from, to, quarterId: null });
    if (validateCustomRange(from, to) === 'ok') {
      void this.loadSummary();
      void this.loadComparison();
      return;
    }
    this.clearSummary();
  }

  // Un rango personalizado sin las dos fechas no pide el resumen: se descarta el
  // anterior para que KPIs, gráfico y franja no mezclen datos de otro período.
  private clearSummary(): void {
    this.requestId += 1;
    this.summary.set(null);
    this.loading.set(false);
    this.loadError.set(false);
    this.clearComparison();
  }

  private clearComparison(): void {
    this.comparisonRequestId += 1;
    this.previous.set(null);
    this.previousSummary.set(null);
    this.comparisonLoading.set(false);
    this.comparisonError.set(false);
  }

  async loadComparison(): Promise<void> {
    const id = ++this.comparisonRequestId;
    const range = this.range();
    this.previous.set(null);
    this.previousSummary.set(null);
    this.comparisonError.set(false);

    const lookup = comparisonLookup(range, this.today);
    if (!lookup) {
      this.comparisonLoading.set(false);
      return;
    }

    this.comparisonLoading.set(true);

    try {
      const days = await firstValueFrom(
        this.http.get<NonSchoolDay[]>(
          `/api/non-school-days?date_from=${lookup.from}&date_to=${lookup.to}`,
        ),
      );
      if (id !== this.comparisonRequestId) return;
      this.nonSchoolDays.set((days ?? []).map((day) => day.date));

      const period = previousPeriod(
        range,
        this.today,
        this.nonSchoolDays(),
        lookup.from,
        this.academicYearContext.selected()?.startDate ?? null,
      );
      if (!period) {
        this.comparisonLoading.set(false);
        return;
      }
      this.previous.set(period);

      const params: string[] = [];
      const yearId = this.academicYearContext.selectedId();
      if (yearId) params.push(`academic_year_id=${yearId}`);
      if (this.courseId() !== null) params.push(`course_id=${this.courseId()}`);
      params.push(`date_from=${period.from}`, `date_to=${period.to}`);

      const data = await firstValueFrom(
        this.http.get<DashboardSummary>(`/api/dashboard/summary?${params.join('&')}`),
      );
      if (id !== this.comparisonRequestId) return;
      this.previousSummary.set(normalizeSummary(data));
    } catch {
      if (id !== this.comparisonRequestId) return;
      this.comparisonError.set(true);
    } finally {
      if (id === this.comparisonRequestId) this.comparisonLoading.set(false);
    }
  }

  async loadOldUnjustified(): Promise<void> {
    if (!this.absencesReadable()) return;

    const id = ++this.oldRequestId;
    this.oldAbsences.set([]);
    this.oldError.set(false);
    this.oldLoading.set(true);

    const params: string[] = ['type=F', 'is_justified=false'];
    const yearId = this.academicYearContext.selectedId();
    if (yearId) params.push(`academic_year_id=${yearId}`);
    if (this.courseId() !== null) params.push(`course_id=${this.courseId()}`);
    params.push(`date_to=${oldUnjustifiedCutoff(this.today)}`);

    try {
      const rows = await firstValueFrom(
        this.http.get<Absence[]>(`/api/absences?${params.join('&')}`),
      );
      if (id !== this.oldRequestId) return;
      this.oldAbsences.set(rows ?? []);
    } catch {
      if (id !== this.oldRequestId) return;
      this.oldError.set(true);
    } finally {
      if (id === this.oldRequestId) this.oldLoading.set(false);
    }
  }

  async loadSummary(): Promise<void> {
    const id = ++this.requestId;
    const range = this.range();
    const params: string[] = [];
    const yearId = this.academicYearContext.selectedId();
    if (yearId) params.push(`academic_year_id=${yearId}`);
    if (this.courseId() !== null) params.push(`course_id=${this.courseId()}`);
    if (range.from) params.push(`date_from=${range.from}`);
    if (range.to) params.push(`date_to=${range.to}`);
    const query = params.length > 0 ? '?' + params.join('&') : '';

    this.loading.set(true);
    this.loadError.set(false);

    try {
      const data = await firstValueFrom(
        this.http.get<DashboardSummary>(`/api/dashboard/summary${query}`),
      );
      if (id !== this.requestId) return;
      this.summary.set(normalizeSummary(data));
    } catch {
      if (id !== this.requestId) return;
      this.notify.error('No se pudo cargar el resumen.');
      this.loadError.set(true);
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  async loadToday(): Promise<void> {
    const id = ++this.todayRequestId;
    const params: string[] = [];
    const yearId = this.academicYearContext.selectedId();
    if (yearId) params.push(`academic_year_id=${yearId}`);
    if (this.courseId() !== null) params.push(`course_id=${this.courseId()}`);
    params.push(`date_from=${this.today}`, `date_to=${this.today}`);
    const query = '?' + params.join('&');

    this.todayLoading.set(true);
    this.todayError.set(false);

    try {
      const data = await firstValueFrom(
        this.http.get<DashboardSummary>(`/api/dashboard/summary${query}`),
      );
      if (id !== this.todayRequestId) return;
      this.todaySummary.set(normalizeSummary(data));
    } catch {
      if (id !== this.todayRequestId) return;
      this.todayError.set(true);
    } finally {
      if (id === this.todayRequestId) this.todayLoading.set(false);
    }
  }

  private async loadCourses(): Promise<void> {
    try {
      this.courses.set(await firstValueFrom(this.http.get<Course[]>('/api/courses')));
    } catch {
      this.notify.error('No se pudieron cargar los cursos.');
    }
  }

  private async loadPermissions(): Promise<void> {
    const isSuperAdmin = this.auth.isSuperAdmin();
    if (isSuperAdmin) {
      this.citeAllowed.set(true);
      this.registerAllowed.set(true);
      this.absencesReadable.set(true);
      void this.loadOldUnjustified();
      return;
    }

    const rows = await firstValueFrom(
      this.http.get<EffectivePermission[]>(OWN_PERMISSIONS_URL),
    ).catch(() => null);

    this.citeAllowed.set(
      canReadResource(rows, 'citaciones', isSuperAdmin) &&
        resolveResourcePermissions(rows, 'citaciones', isSuperAdmin).canCreate,
    );
    this.registerAllowed.set(
      canRegisterAbsences(rows, isSuperAdmin, this.auth.canAccessModule('absences')),
    );
    this.absencesReadable.set(canReadResource(rows, 'absences', isSuperAdmin));
    void this.loadOldUnjustified();
  }

  async cite(student: Student): Promise<void> {
    const yearId = this.academicYearContext.selectedId();
    if (yearId === null || this.citingId() !== null) return;

    this.citingId.set(student.enrollmentId);
    try {
      const roster = await firstValueFrom(
        this.http.get<CitationRosterRow[]>(
          `/api/citations?course_id=${student.courseId}&academic_year_id=${yearId}`,
        ),
      );
      const row = roster.find((item) => item.enrollmentId === student.enrollmentId);
      if (!row) {
        this.notify.error('Este estudiante ya no figura en la nómina del curso.');
        return;
      }

      this.dialog.open(CitationDialogComponent, {
        width: '560px',
        data: {
          enrollmentId: student.enrollmentId,
          studentName: row.studentName,
          whatsappLink: row.whatsappLink,
          pendingCitations: row.citations.filter((citation) => citation.status === 'pending'),
        },
      });
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'No se pudo abrir la citación.');
    } finally {
      this.citingId.set(null);
    }
  }

  openStudent(student: Student): void {
    void this.router.navigate(['/absences'], {
      queryParams: { course: student.courseId, student: student.studentName },
    });
  }

  seeAll(): void {
    void this.router.navigate(['/absences'], {
      queryParams: seeAllQueryParams(
        this.range(),
        this.courseId(),
        this.academicYearContext.selected(),
        this.summary()?.absencesByDay ?? [],
      ),
    });
  }

  barLabel(day: ChartDay): string {
    return chartBarLabel(day);
  }

  segmentPercent(value: number): number {
    return (value / (this.chartStep() * 3)) * 100;
  }

  dayNumber(date: string): number {
    return Number(date.slice(8));
  }

  totalsLabel(student: Student): string {
    return `${student.totalAbsences} faltas sin justificar, ${student.totalTardies} atrasos sin justificar`;
  }

  alertTitle(count: number): string {
    return alertTitle(count);
  }
}
