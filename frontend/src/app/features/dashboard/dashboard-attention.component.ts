import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Course } from '../../core/models/index';
import { alertTitle, courseIdByName } from './dashboard-view';
import type {
  DashboardStudent,
  DoubledItem,
  OldUnjustified,
  PendingStudent,
} from './dashboard-view';

@Component({
  selector: 'app-dashboard-attention',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  styles: [
    `
      :host {
        display: contents;
      }
      .card-title,
      .alert-name {
        color: var(--color-ink);
      }
      .alert-meta,
      .empty {
        color: var(--color-muted);
      }
      .row-line {
        border-top: 1px solid var(--color-line);
      }
      .alert-icon {
        background: var(--color-f-soft);
        color: var(--color-f-ink);
      }
      .alert-icon .material-symbols-rounded {
        font-size: 22px !important;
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
    `,
  ],
  template: `
    <section class="ds-card p-[18px] md:px-7 md:py-6">
      <div class="mb-5 flex flex-wrap items-center justify-between gap-4">
        <h2 class="card-title m-0 text-[17px] font-semibold md:text-lg">Para atender</h2>
      </div>

      @if (alerts().length > 0) {
        <div class="mb-2 flex items-center gap-3.5">
          <span class="alert-icon flex h-10 w-10 flex-none items-center justify-center rounded-xl">
            <span class="material-symbols-rounded" aria-hidden="true">person_alert</span>
          </span>
          <p class="alert-name m-0 text-base font-semibold leading-[1.35]">
            {{ alertTitle(alerts().length) }}
          </p>
        </div>
      }

      @if (items() > 0) {
        <ul class="m-0 list-none p-0">
          @for (student of alerts(); track $index) {
            <li class="row-line flex min-h-[44px] items-center gap-3.5 py-2.5">
              <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                <span class="alert-name text-[15px] font-medium">{{ student.studentName }}</span>
                <span class="alert-meta text-sm"
                  >{{ student.course }} · {{ student.totalAbsences }} faltas sin justificar</span
                >
              </span>
              @if (canCite()) {
                <button
                  type="button"
                  class="ds-btn ds-btn--soft flex-none"
                  [disabled]="citingId() === student.enrollmentId"
                  [attr.aria-busy]="citingId() === student.enrollmentId ? 'true' : null"
                  (click)="cite.emit(student)"
                >
                  Citar
                </button>
              }
            </li>
          }

          @if (oldError()) {
            <li class="row-line attention-row py-4">
              <p class="attention-error m-0">No se pudieron cargar las faltas sin justificar.</p>
              <button
                type="button"
                class="ds-btn ds-btn--soft attention-action"
                (click)="retryOld.emit()"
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
                  <span class="material-symbols-rounded" aria-hidden="true">pending_actions</span>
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
                  (click)="toggleReview.emit()"
                >
                  {{ reviewOpen() ? 'Ocultar' : 'Revisar' }}
                </button>
              </div>

              @if (reviewOpen()) {
                <ul id="dash-review-list" class="review-list m-0 mt-2 list-none p-0">
                  @for (student of pending.students; track student.enrollmentId) {
                    <li class="row-line flex min-h-[44px] flex-wrap items-center gap-3 py-2.5">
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
                  (click)="seeCourse.emit(courseId)"
                >
                  Ver curso
                </button>
              }
            </li>
          }
        </ul>
      } @else {
        <p class="empty m-0 text-[15px] leading-[1.5]">
          Nada pendiente: ningún estudiante tiene 5 o más faltas sin justificar en este período.
        </p>
      }
    </section>
  `,
})
export class DashboardAttentionComponent {
  readonly alerts = input<readonly DashboardStudent[]>([]);
  readonly items = input(0);
  readonly old = input<OldUnjustified | null>(null);
  readonly oldError = input(false);
  readonly doubled = input<readonly DoubledItem[]>([]);
  readonly canCite = input(false);
  readonly citingId = input<number | null>(null);
  readonly reviewOpen = input(false);
  readonly canJustify = input(false);
  readonly courses = input<readonly Course[]>([]);
  readonly courseId = input<number | null>(null);

  readonly cite = output<DashboardStudent>();
  readonly retryOld = output<void>();
  readonly toggleReview = output<void>();
  readonly seeCourse = output<number>();

  alertTitle(count: number): string {
    return alertTitle(count);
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
}
