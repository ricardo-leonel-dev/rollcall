import {
  Component,
  ChangeDetectionStrategy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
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
  PLATFORM_EVENTS_PAGE_SIZE,
  PLATFORM_EVENT_TYPE_OPTIONS,
  PlatformEventFilters,
  createRequestGate,
  nextPlatformTextFilter,
  platformAuditEventsUrl,
  platformDateRangeError,
  platformEventsErrorMessage,
} from '../../shared/utils/platform-audit-event.util';
import { AuditEventsListComponent } from '../../shared/components/audit-events-list/audit-events-list.component';

// The events of the audit trail that belong to no institution: the accesses
// of the superadmin, the attempts whose username matches no user, and the
// attempts the rate limiter blocked. Only the superadmin opens this screen,
// and the backend refuses anyone else.
//
// The list itself is the one of the trail of a student (feature 57): this
// screen adds the filters of the platform and hands the events over.
@Component({
  selector: 'app-platform-audit-events',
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
    <div class="platform-intro">
      Inicios de sesión sin institución: accesos del superadmin, intentos con usuarios inexistentes
      y bloqueos por exceso de intentos.
    </div>

    <div class="platform-filters">
      <mat-form-field appearance="outline" class="filter filter-type">
        <mat-label>Tipo de evento</mat-label>
        <mat-select [value]="eventType()" (selectionChange)="onEventTypeChange($event.value)">
          @for (option of eventTypeOptions; track option.label) {
            <mat-option [value]="option.value">{{ option.label }}</mat-option>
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

      <mat-form-field appearance="outline" class="filter filter-user">
        <mat-label>Usuario</mat-label>
        <input
          matInput
          maxlength="255"
          autocomplete="off"
          placeholder="Contiene…"
          [ngModel]="usernameDraft()"
          (ngModelChange)="usernameDraft.set($event)"
          (keydown.enter)="applyUsername(usernameDraft())"
          (blur)="applyUsername(usernameDraft())"
        />
        @if (usernameDraft()) {
          <button
            mat-icon-button
            matSuffix
            (mousedown)="$event.preventDefault()"
            (click)="clearUsername()"
            aria-label="Quitar el usuario"
          >
            <mat-icon>close</mat-icon>
          </button>
        }
        <mat-hint>Enter para aplicar</mat-hint>
      </mat-form-field>

      <mat-form-field appearance="outline" class="filter filter-ip">
        <mat-label>IP</mat-label>
        <input
          matInput
          maxlength="255"
          autocomplete="off"
          inputmode="text"
          placeholder="Contiene…"
          [ngModel]="ipDraft()"
          (ngModelChange)="ipDraft.set($event)"
          (keydown.enter)="applyIp(ipDraft())"
          (blur)="applyIp(ipDraft())"
        />
        @if (ipDraft()) {
          <button
            mat-icon-button
            matSuffix
            (mousedown)="$event.preventDefault()"
            (click)="clearIp()"
            aria-label="Quitar la IP"
          >
            <mat-icon>close</mat-icon>
          </button>
        }
        <mat-hint>Enter para aplicar</mat-hint>
      </mat-form-field>
    </div>

    @if (rangeError(); as message) {
      <div class="platform-range-error">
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
      [emptyText]="emptyText"
      [canRetry]="canRetry()"
      (loadMore)="loadMore()"
      (retry)="retry()"
    />
  `,
  styles: [
    `
      .platform-intro {
        font-size: 13px;
        color: var(--muted-strong);
        max-width: 640px;
        margin-bottom: 16px;
      }
      .platform-filters {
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
      .filter-user {
        width: 200px;
      }
      .filter-ip {
        width: 170px;
      }
      .platform-range-error {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12.5px;
        color: #b91c1c;
        margin-bottom: 8px;
      }
      .platform-range-error mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
      @media (max-width: 1024px) {
        .filter-type,
        .filter-date,
        .filter-user,
        .filter-ip {
          flex: 1 1 170px;
          width: auto;
        }
      }
    `,
  ],
})
export class PlatformAuditEventsComponent implements OnInit {
  private readonly http = inject(HttpClient);

  readonly eventTypeOptions = PLATFORM_EVENT_TYPE_OPTIONS;
  readonly emptyText = 'No hay eventos de plataforma para estos filtros.';

  readonly eventType = signal<string | null>(null);
  readonly dateFrom = signal<Date | null>(null);
  readonly dateTo = signal<Date | null>(null);
  readonly username = signal<string | null>(null);
  readonly ip = signal<string | null>(null);
  // What is written in the boxes of the name and the address; it is applied
  // only on Enter, on blur or when it is cleared.
  readonly usernameDraft = signal('');
  readonly ipDraft = signal('');

  readonly events = signal<AuditEventItem[]>([]);
  readonly nextBeforeId = signal<number | null>(null);
  readonly loading = signal(false);
  readonly loadingMore = signal(false);
  readonly error = signal<string | null>(null);
  readonly canRetry = signal(true);

  readonly filters = computed<PlatformEventFilters>(() => ({
    eventType: this.eventType(),
    dateFrom: dateToDateString(this.dateFrom()) || null,
    dateTo: dateToDateString(this.dateTo()) || null,
    username: this.username(),
    ip: this.ip(),
  }));

  readonly rangeError = computed(() => platformDateRangeError(this.filters()));

  // An answer that arrives after a newer request was asked for belongs to
  // filters that are no longer on the screen, so it is dropped.
  private readonly requests = createRequestGate();

  async ngOnInit(): Promise<void> {
    await this.load();
  }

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
          platformAuditEventsUrl(this.filters(), null, PLATFORM_EVENTS_PAGE_SIZE),
        ),
      );
      if (!this.requests.isCurrent(ticket)) return;
      this.events.set(page.items);
      this.nextBeforeId.set(page.nextBeforeId);
    } catch (err) {
      if (!this.requests.isCurrent(ticket)) return;
      this.events.set([]);
      this.nextBeforeId.set(null);
      const { message, canRetry } = platformEventsErrorMessage(this.statusOf(err));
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
          platformAuditEventsUrl(this.filters(), beforeId, PLATFORM_EVENTS_PAGE_SIZE),
        ),
      );
      if (!this.requests.isCurrent(ticket)) return;
      this.events.update((events) => [...events, ...page.items]);
      this.nextBeforeId.set(page.nextBeforeId);
    } catch (err) {
      // The events that were read stay: the failure is said next to the
      // button that asks for the rest.
      if (!this.requests.isCurrent(ticket)) return;
      this.error.set(platformEventsErrorMessage(this.statusOf(err)).message);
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

  // The name and the address are applied on Enter and on blur: one request
  // per change, and the value that is applied is the one that was written,
  // without the spaces around it.
  applyUsername(value: string): void {
    const next = nextPlatformTextFilter(this.username(), value);
    if (!next.changed) return;
    this.username.set(next.value);
    this.load();
  }

  applyIp(value: string): void {
    const next = nextPlatformTextFilter(this.ip(), value);
    if (!next.changed) return;
    this.ip.set(next.value);
    this.load();
  }

  clearUsername(): void {
    this.usernameDraft.set('');
    this.applyUsername('');
  }

  clearIp(): void {
    this.ipDraft.set('');
    this.applyIp('');
  }

  private statusOf(err: unknown): number {
    return err instanceof HttpErrorResponse ? err.status : 0;
  }
}
