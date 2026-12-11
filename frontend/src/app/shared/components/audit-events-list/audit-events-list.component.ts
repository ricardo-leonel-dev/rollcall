import { Component, ChangeDetectionStrategy, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { AuditEventItem } from '../../../core/models/index';
import {
  auditActorName,
  auditChangeSummary,
  auditDateTime,
  auditAccessDetails,
  auditEventLabel,
} from '../../utils/audit-event.util';
import type { AuditValueLabels } from '../../utils/audit-event.util';
import { auditEventMeta } from '../../utils/timeline-meta.util';

// A list of audit events (a student's enrollment history, the superadmin
// platform view): what happened, when, who did it and what it changed.
// The list is fed from the outside, so it can be shown
// before the answer arrives (loading) and after it fails (error).
@Component({
  selector: 'app-audit-events-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule],
  template: `
    @if (state() === 'loading') {
      <div class="spinner-center"><div class="spinner"></div></div>
    } @else if (state() === 'error') {
      <div class="audit-error">
        <mat-icon class="audit-error-icon">error_outline</mat-icon>
        <div class="audit-error-text">{{ error() }}</div>
        @if (canRetry()) {
          <button mat-stroked-button (click)="retry.emit()">
            <mat-icon>refresh</mat-icon>
            Reintentar
          </button>
        }
      </div>
    } @else if (state() === 'empty') {
      <div class="empty-state">
        <mat-icon class="material-icons-round">policy</mat-icon>
        <div>{{ emptyText() }}</div>
      </div>
    } @else {
      <div class="audit-list">
        @for (row of rows(); track row.event.id) {
          <div class="audit-row">
            <div class="audit-node" [class]="row.meta.classes">
              <mat-icon>{{ row.meta.icon }}</mat-icon>
            </div>
            <div class="audit-body">
              <div class="audit-head">
                <div class="audit-title">{{ row.label }}</div>
                <div class="audit-when">{{ row.when }}</div>
              </div>
              @if (row.showActor) {
                <div class="audit-actor">
                  <mat-icon>person</mat-icon>
                  <span>{{ row.actor }}</span>
                </div>
              }
              @if (row.access.length) {
                <dl class="audit-access">
                  @for (detail of row.access; track detail.label) {
                    <dt>{{ detail.label }}</dt>
                    <dd
                      [class.audit-access-agent]="detail.label === 'Navegador'"
                      [title]="detail.label === 'Navegador' ? detail.value : null"
                    >
                      {{ detail.value }}
                    </dd>
                  }
                </dl>
              }
              @if (row.changes.length) {
                <ul class="audit-changes">
                  @for (change of row.changes; track change.field) {
                    <li class="audit-change">
                      <span class="audit-change-label">{{ change.label }}</span>
                      @if (row.updated && change.before !== null) {
                        <span class="audit-change-before">{{ change.before }}</span>
                        <span class="audit-change-arrow">→</span>
                        <span class="audit-change-after">{{ change.after }}</span>
                      } @else {
                        <span class="audit-change-value">{{ change.value }}</span>
                      }
                    </li>
                  }
                </ul>
              }
            </div>
          </div>
        }
      </div>

      @if (error(); as message) {
        <div class="audit-page-error">
          <mat-icon>error_outline</mat-icon>
          <span>{{ message }}</span>
          <button mat-button (click)="retry.emit()">Reintentar</button>
        </div>
      }

      @if (hasMore()) {
        <div class="audit-more">
          <button mat-stroked-button [disabled]="loadingMore()" (click)="loadMore.emit()">
            @if (loadingMore()) {
              Cargando...
            } @else {
              Cargar más
            }
          </button>
        </div>
      }
    }
  `,
  styles: [
    `
      .audit-list {
        display: flex;
        flex-direction: column;
      }
      .audit-row {
        display: flex;
        gap: 14px;
        padding: 12px 2px;
        border-bottom: 1px solid var(--border-soft);
      }
      .audit-row:last-child {
        border-bottom: 0;
      }
      .audit-node {
        width: 32px;
        height: 32px;
        border-radius: 50%;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        border: 1.5px dashed currentColor;
      }
      .audit-node mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
      }
      .audit-body {
        flex: 1;
        min-width: 0;
      }
      .audit-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .audit-title {
        font-size: 14px;
        font-weight: 700;
        color: var(--ink-soft);
      }
      .audit-when {
        font-size: 11.5px;
        color: var(--muted-strong);
      }
      .audit-actor {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        color: var(--muted);
        margin-top: 3px;
      }
      .audit-actor mat-icon {
        font-size: 14px;
        width: 14px;
        height: 14px;
        flex-shrink: 0;
      }
      .audit-changes {
        list-style: none;
        margin: 8px 0 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .audit-change {
        display: flex;
        align-items: baseline;
        gap: 6px;
        flex-wrap: wrap;
        font-size: 12.5px;
        color: var(--muted-strong);
      }
      .audit-change-label {
        font-weight: 600;
      }
      .audit-change-before {
        color: var(--muted);
        text-decoration: line-through;
      }
      .audit-change-arrow {
        color: var(--muted);
      }
      .audit-change-after {
        color: var(--ink-soft);
        font-weight: 600;
      }
      .audit-change-value {
        color: var(--ink-soft);
      }
      /* The details of an access: label and value per line. The browser is a
       long text, so it is cut to two lines and kept whole in the tooltip. */
      .audit-access {
        display: grid;
        grid-template-columns: max-content 1fr;
        gap: 2px 10px;
        margin: 8px 0 0;
        font-size: 12.5px;
      }
      .audit-access dt {
        font-weight: 600;
        color: var(--muted-strong);
      }
      .audit-access dd {
        margin: 0;
        color: var(--ink-soft);
        overflow-wrap: anywhere;
      }
      .audit-access dd.audit-access-agent {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      @media (max-width: 600px) {
        .audit-access {
          grid-template-columns: 1fr;
        }
        .audit-access dd {
          margin-bottom: 4px;
        }
      }
      .audit-more {
        display: flex;
        justify-content: center;
        padding-top: 16px;
      }
      .audit-page-error {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        padding: 10px 2px 0;
        font-size: 12.5px;
        color: #b91c1c;
      }
      .audit-page-error mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
      }
      .audit-error {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 10px;
        padding: 32px 16px;
        text-align: center;
      }
      .audit-error-icon {
        color: #b91c1c;
      }
      .audit-error-text {
        font-size: 13px;
        color: var(--muted-strong);
        max-width: 420px;
      }
    `,
  ],
})
export class AuditEventsListComponent {
  readonly events = input<AuditEventItem[]>([]);
  readonly loading = input(false);
  readonly loadingMore = input(false);
  readonly error = input<string | null>(null);
  readonly hasMore = input(false);
  // What an empty list says. The screen of a student says it about its
  // enrollment; the platform view says it about its filters.
  readonly emptyText = input('Sin eventos de auditoría para esta matrícula');
  // Whether asking again makes sense: a request the backend refused for
  // good is not worth repeating.
  readonly canRetry = input(true);
  // The names of the values of some fields: the courses of a user are said
  // by their name, the modules by theirs.
  readonly valueLabels = input<AuditValueLabels>({});

  readonly loadMore = output<void>();
  readonly retry = output<void>();

  // A failed page that comes after a list that is already there does not
  // take the list away: the events that were read stay, and the failure is
  // said next to the button that asks for the rest.
  readonly state = computed<'loading' | 'error' | 'empty' | 'list'>(() => {
    if (this.loading()) return 'loading';
    if (!this.events().length) return this.error() ? 'error' : 'empty';
    return 'list';
  });

  // Every event is read once, when the list changes: the label, the mark of
  // the record it belongs to, the actor and what it changed.
  readonly rows = computed(() =>
    this.events().map((event) => {
      const summary = auditChangeSummary(event.payload, {
        entityType: event.entityType,
        valueLabels: this.valueLabels(),
      });
      const access = auditAccessDetails(event);
      return {
        event,
        label: auditEventLabel(event.eventType),
        meta: auditEventMeta(event),
        actor: auditActorName(event),
        when: auditDateTime(event.occurredAt),
        updated: summary.kind === 'updated',
        access,
        // An access that failed has no actor: nobody authenticated.
        showActor: !(access.length && event.actorUserId === null),
        changes: summary.changes.map((change) => ({
          field: change.field,
          label: change.label,
          before: change.before,
          after: change.after,
          // A change that had no previous value (a password that changed) is
          // said with its value alone.
          value: change.before ?? change.after,
        })),
      };
    }),
  );
}
