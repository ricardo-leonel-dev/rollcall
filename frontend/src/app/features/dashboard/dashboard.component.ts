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
import { Router } from '@angular/router';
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
  chartDays,
  chartSummaryText,
  comparisonLookup,
  comparisonWords,
  contextSubtitle,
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
  ComparisonWords,
  DashboardRange,
  DashboardStudent,
  Delta,
  DoubledItem,
  OldUnjustified,
  PreviousPeriod,
  RangeMenuItem,
} from './dashboard-view';
import { DashboardAttentionComponent } from './dashboard-attention.component';
import { DashboardCoursesComponent } from './dashboard-courses.component';
import { DashboardPeriodComponent } from './dashboard-period.component';
import { DashboardStudentsComponent } from './dashboard-students.component';
import type { StudentRow } from './dashboard-students.component';
import { DashboardTodayBandComponent } from './dashboard-today-band.component';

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
    DashboardAttentionComponent,
    DashboardCoursesComponent,
    DashboardPeriodComponent,
    DashboardStudentsComponent,
    DashboardTodayBandComponent,
    MatDatepickerModule,
    MatDividerModule,
    MatFormFieldModule,
    MatInputModule,
    MatMenuModule,
  ],
  styles: [
    `
      .dash {
        color: var(--color-ink);
      }
      .dash-subtitle,
      .menu-heading,
      .empty {
        color: var(--color-muted);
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

      <app-dashboard-today-band
        [loading]="todayLoading()"
        [error]="todayError()"
        [heading]="todayHeadingText()"
        [headline]="todayHeadlineText()"
        [chips]="todayChipList()"
        [registerAllowed]="registerAllowed()"
        [registerParams]="registerParams()"
        (retry)="loadToday()"
      />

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
          <app-dashboard-attention
            [alerts]="alerts()"
            [items]="attentionItems()"
            [old]="old()"
            [oldError]="oldError()"
            [doubled]="doubled()"
            [canCite]="canCite()"
            [citingId]="citingId()"
            [reviewOpen]="reviewOpen()"
            [canJustify]="canJustify()"
            [courses]="courses()"
            [courseId]="courseId()"
            (cite)="cite($event)"
            (retryOld)="loadOldUnjustified()"
            (toggleReview)="toggleReview()"
            (seeCourse)="seeCourse($event)"
          />

          <app-dashboard-period
            [label]="rangeLabelText()"
            [customError]="customError()"
            [kpis]="kpis()"
            [justifiedValue]="justifiedValue()"
            [justifiedDetail]="justifiedDetail()"
            [faltasDelta]="faltasDelta()"
            [atrasosDelta]="atrasosDelta()"
            [kpiWords]="kpiWords()"
            [comparisonError]="comparisonError()"
            [chartEmpty]="chartEmpty()"
            [yTicks]="yTicks()"
            [days]="days()"
            [chartStep]="chartStep()"
            [chartSummary]="chartSummary()"
            (retryComparison)="loadComparison()"
          />
        </div>

        <app-dashboard-students
          [rows]="visibleStudents()"
          [total]="studentRows().length"
          [days]="stripDayList()"
          [mobile]="isMobile()"
          (openStudent)="openStudent($event)"
          (seeAll)="seeAll()"
        />

        <app-dashboard-courses [rows]="rows()" [comparisonReady]="comparisonReady()" />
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

  toggleReview(): void {
    this.reviewOpen.update((open) => !open);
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

  async cite(student: DashboardStudent): Promise<void> {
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

  openStudent(student: DashboardStudent): void {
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
}
