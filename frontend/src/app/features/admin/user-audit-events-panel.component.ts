import { Component, ChangeDetectionStrategy, computed, inject, input, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatInputModule } from '@angular/material/input';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import { AuditEventItem, AuditEventPage } from '../../core/models/index';
import { dateToDateString } from '../../shared/utils/date.util';
import {
  createRequestGate,
  platformDateRangeError,
} from '../../shared/utils/platform-audit-event.util';
import {
  USER_EVENTS_EMPTY_TEXT,
  USER_EVENTS_INTRO,
  USER_EVENTS_PAGE_SIZE,
  UserAuditTab,
  UserEventFilters,
  userEventsErrorMessage,
  userEventsUrl,
} from '../../shared/utils/user-audit-event.util';
import {
  USER_ACTIVITY_TYPE_GROUPS,
  USER_ACCESSES_TYPE_OPTIONS,
  USER_CHANGES_TYPE_OPTIONS,
} from '../../shared/utils/audit-event.util';
import type { AuditValueLabels } from '../../shared/utils/audit-event.util';
import { AuditEventsListComponent } from '../../shared/components/audit-events-list/audit-events-list.component';

// One list of the activity of a user: what the user did, what was changed on
// the account, or the accesses to it. The three lists are the same panel
// with a different question to the backend, so they share their filters,
// their paging and their refusals.
//
// The panel does not load by itself: the dialog decides when each list is
// opened for the first time.
@Component({
  selector: 'app-user-audit-events-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    MatFormFieldModule,
    MatSelectModule,
    MatInputModule,
    MatDatepickerModule,
    MatButtonModule,
    MatIconModule,
    AuditEventsListComponent,
  ],
  template: `
    <div class="panel-intro">{{ intro() }}</div>

    <div class="panel-filters">
      <mat-form-field appearance="outline" class="filter filter-type">
        <mat-label>Tipo de evento</mat-label>
        <mat-select [value]="eventType()" (selectionChange)="onEventTypeChange($event.value)">
          @if (typeGroups(); as groups) {
            <mat-option [value]="null">Todos</mat-option>
            @for (group of groups; track group.label) {
              <mat-optgroup [label]="group.label">
                @for (option of group.options; track option.value) {
                  <mat-option [value]="option.value">{{ option.label }}</mat-option>
                }
              </mat-optgroup>
            }
          } @else {
            @for (option of typeOptions(); track option.label) {
              <mat-option [value]="option.value">{{ option.label }}</mat-option>
            }
          }
        </mat-select>
      </mat-form-field>

      <mat-form-field appearance="outline" class="filter filter-date">
        <mat-label>Desde</mat-label>
        <input
          matInput
          [matDatepicker]="pickerFrom"
          [ngModel]="dateFrom()"
          (ngModelChange)="onDateFromChange($event)"
        />
        @if (dateFrom()) {
          <button
            mat-icon-button
            matSuffix
            (click)="onDateFromChange(null)"
            aria-label="Quitar la fecha desde"
          >
            <mat-icon>close</mat-icon>
          </button>
        }
        <mat-datepicker-toggle matIconSuffix [for]="pickerFrom"></mat-datepicker-toggle>
        <mat-datepicker #pickerFrom></mat-datepicker>
      </mat-form-field>

      <mat-form-field appearance="outline" class="filter filter-date">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          [matDatepicker]="pickerTo"
          [ngModel]="dateTo()"
          (ngModelChange)="onDateToChange($event)"
        />
        @if (dateTo()) {
          <button
            mat-icon-button
            matSuffix
            (click)="onDateToChange(null)"
            aria-label="Quitar la fecha hasta"
          >
            <mat-icon>close</mat-icon>
          </button>
        }
        <mat-datepicker-toggle matIconSuffix [for]="pickerTo"></mat-datepicker-toggle>
        <mat-datepicker #pickerTo></mat-datepicker>
      </mat-form-field>
    </div>

    @if (rangeError(); as message) {
      <div class="panel-range-error">
        <mat-icon>error_outline</mat-icon>
        <span>{{ message }}</span>
      </div>
    }

    <app-audit-events-list
      [events]="events()"
      [loading]="loading()"
      [loadingMore]="loadingMore()"
      [error]="error()"
      [hasMore]="nextBeforeId() !== null"
      [emptyText]="emptyText()"
      [canRetry]="canRetry()"
      [valueLabels]="valueLabels()"
      (loadMore)="loadMore()"
      (retry)="retry()"
    />
  `,
  styles: [
    `
      .panel-intro {
        font-size: 13px;
        color: var(--muted-strong);
        max-width: 560px;
        margin-bottom: 16px;
      }
      .panel-filters {
        display: flex;
        gap: 12px;
        flex-wrap: wrap;
        align-items: center;
        margin-bottom: 8px;
      }
      .filter-type {
        width: 240px;
      }
      .filter-date {
        width: 170px;
      }
      .panel-range-error {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12.5px;
        color: #b91c1c;
        margin-bottom: 8px;
      }
      .panel-range-error mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
      @media (max-width: 1024px) {
        .filter-type,
        .filter-date {
          flex: 1 1 170px;
          width: auto;
        }
      }
      @media (max-width: 600px) {
        .filter-type,
        .filter-date {
          flex: 1 1 100%;
        }
      }
    `,
  ],
})
export class UserAuditEventsPanelComponent {
  private readonly http = inject(HttpClient);

  readonly userId = input.required<number>();
  readonly tab = input.required<UserAuditTab>();
  // The names of the courses and the modules of the user, so a change of
  // them is said by its name and not by its number.
  readonly valueLabels = input<AuditValueLabels>({});

  readonly eventType = signal<string | null>(null);
  readonly dateFrom = signal<Date | null>(null);
  readonly dateTo = signal<Date | null>(null);

  readonly events = signal<AuditEventItem[]>([]);
  readonly nextBeforeId = signal<number | null>(null);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly error = signal<string | null>(null);
  readonly canRetry = signal(true);

  readonly filters = computed<UserEventFilters>(() => ({
    eventType: this.eventType(),
    dateFrom: dateToDateString(this.dateFrom()) || null,
    dateTo: dateToDateString(this.dateTo()) || null,
  }));

  readonly rangeError = computed(() => platformDateRangeError(this.filters()));
  readonly emptyText = computed(() => USER_EVENTS_EMPTY_TEXT[this.tab()]);
  readonly intro = computed(() => USER_EVENTS_INTRO[this.tab()]);

  // The activity offers its types of event by area; the other two lists
  // offer theirs in a single row.
  readonly typeGroups = computed(() =>
    this.tab() === 'activity' ? USER_ACTIVITY_TYPE_GROUPS : null,
  );
  readonly typeOptions = computed(() => {
    const tab = this.tab();
    if (tab === 'changes') return USER_CHANGES_TYPE_OPTIONS;
    if (tab === 'accesses') return USER_ACCESSES_TYPE_OPTIONS;
    return [];
  });

  // An answer that arrives after a newer request was asked for belongs to
  // filters that are no longer on the screen, so it is dropped.
  private readonly requests = createRequestGate();

  async load(): Promise<void> {
    // A refused range also drops the answer of a request already on its way.
    // A page asked for by loadMore() belongs to the list this one replaces.
    const ticket = this.requests.start();
    this.loadingMore.set(false);

    const rangeError = this.rangeError();
    if (rangeError) {
      this.events.set([]);
      this.nextBeforeId.set(null);
      this.error.set(null);
      this.loading.set(false);
      return;
    }

    this.loading.set(true);
    this.error.set(null);
    try {
      const page = await firstValueFrom(
        this.http.get<AuditEventPage>(
          userEventsUrl(this.tab(), this.userId(), this.filters(), null, USER_EVENTS_PAGE_SIZE),
        ),
      );
      if (!this.requests.isCurrent(ticket)) return;
      this.events.set(page.items);
      this.nextBeforeId.set(page.nextBeforeId);
    } catch (err) {
      if (!this.requests.isCurrent(ticket)) return;
      this.events.set([]);
      this.nextBeforeId.set(null);
      const { message, canRetry } = userEventsErrorMessage(this.tab(), this.statusOf(err));
      this.error.set(message);
      this.canRetry.set(canRetry);
    } finally {
      if (this.requests.isCurrent(ticket)) this.loading.set(false);
    }
  }

  // The trail is read backwards: the cursor of the last page says where the
  // next one starts, and it is gone when there is nothing left to read.
  async loadMore(): Promise<void> {
    const beforeId = this.nextBeforeId();
    if (beforeId === null || this.loadingMore()) return;
    // The page continues the list of the last load(): if a newer one started
    // while it was on its way, the page belongs to filters no longer shown.
    const ticket = this.requests.current();
    this.loadingMore.set(true);
    this.error.set(null);
    try {
      const page = await firstValueFrom(
        this.http.get<AuditEventPage>(
          userEventsUrl(this.tab(), this.userId(), this.filters(), beforeId, USER_EVENTS_PAGE_SIZE),
        ),
      );
      if (!this.requests.isCurrent(ticket)) return;
      this.events.update((events) => [...events, ...page.items]);
      this.nextBeforeId.set(page.nextBeforeId);
    } catch (err) {
      // The events that were read stay: the failure is said next to the
      // button that asks for the rest.
      if (!this.requests.isCurrent(ticket)) return;
      this.error.set(userEventsErrorMessage(this.tab(), this.statusOf(err)).message);
    } finally {
      if (this.requests.isCurrent(ticket)) this.loadingMore.set(false);
    }
  }

  async retry(): Promise<void> {
    if (this.events().length) {
      await this.loadMore();
      return;
    }
    await this.load();
  }

  onEventTypeChange(value: string | null): void {
    this.eventType.set(value);
    this.load();
  }

  onDateFromChange(value: Date | null): void {
    this.dateFrom.set(value);
    this.load();
  }

  onDateToChange(value: Date | null): void {
    this.dateTo.set(value);
    this.load();
  }

  private statusOf(err: unknown): number {
    return err instanceof HttpErrorResponse ? err.status : 0;
  }
}
