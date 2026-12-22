import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Enrollment } from '../../core/models/index';
import { WhatsappIconComponent } from '../../shared/components/whatsapp-icon/whatsapp-icon.component';
import { MOTIVO_CHIPS, MOTIVO_MAX, normalizeMotivo } from './absence-notice.util';

export interface RegisterCard {
  enrollment: Enrollment;
  type: 'F' | 'AT';
  absenceId: number | null;
  motivo: string;
}

/**
 * The confirmation card of Buscar: the motivo, the guardian line and the
 * WhatsApp / Ahora no / Deshacer actions. It only draws and emits; the search
 * component owns the absence, the motivo debounce and the notice state.
 */
@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-absence-register-card',
  imports: [FormsModule, WhatsappIconComponent],
  styles: [
    `
      :host {
        display: block;
      }
      .reg-card {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 18px 20px;
        border-radius: 20px;
        animation: reg-in 120ms ease-out;
      }
      /* The card never squeezes its blocks: on mobile it scrolls instead. */
      .reg-card > * {
        flex-shrink: 0;
      }
      .reg-card-head {
        display: flex;
        align-items: center;
        gap: 12px;
      }
      .reg-card-title {
        flex: 1;
        margin: 0;
        font-size: 16px;
        font-weight: 600;
      }
      .reg-motivo {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .reg-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .reg-chip {
        height: 36px;
        padding: 0 14px;
        font-size: 14px;
      }
      .reg-chip[aria-pressed='true'] {
        background: var(--color-acc-soft);
        color: var(--color-acc-ink);
        font-weight: 600;
      }
      .reg-chip .material-symbols-rounded {
        font-size: 16px !important;
      }
      .reg-guardian {
        margin: 0;
        color: var(--color-muted);
        font-size: 15px;
      }
      .reg-actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .reg-actions .reg-undo {
        margin-left: auto;
      }
      .reg-notice {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 14px;
        font-weight: 600;
        color: var(--color-good);
      }
      .reg-notice .material-symbols-rounded {
        font-size: 18px;
      }
      @keyframes reg-in {
        from {
          opacity: 0;
          transform: translateY(4px);
        }
      }
      @media (max-width: 767px) {
        .reg-card {
          position: fixed;
          left: 12px;
          right: 12px;
          bottom: 12px;
          z-index: 20;
          max-height: 60vh;
          overflow-y: auto;
          background: var(--color-ink);
          color: var(--color-bg);
        }
        .reg-card .ds-label,
        .reg-card .reg-guardian,
        .reg-card .text-muted {
          color: var(--color-bg);
          opacity: 0.8;
        }
        .reg-card .ds-input {
          background: var(--color-card);
          color: var(--color-ink);
        }
        .reg-card .reg-chip {
          height: 44px;
          background: color-mix(in srgb, var(--color-bg) 14%, transparent);
          color: var(--color-bg);
        }
        .reg-card .reg-chip[aria-pressed='true'] {
          background: var(--color-acc-soft);
          color: var(--color-acc-ink);
        }
        .reg-undo {
          color: var(--color-acc-soft);
        }
        .reg-close {
          inline-size: 44px;
          block-size: 44px;
          color: var(--color-bg);
        }
        .reg-card .reg-actions .ds-btn {
          min-height: 44px;
        }
      }
    `,
  ],
  template: `
    <div class="ds-card reg-card" role="status" #cardEl>
      <div class="reg-card-head">
        <span class="material-symbols-rounded icon-filled text-good" aria-hidden="true"
          >check_circle</span
        >
        <p class="reg-card-title">{{ title() }}</p>
        @if (!offersWhatsapp()) {
          <button
            type="button"
            class="ds-icon-btn ds-icon-btn--sm reg-close"
            aria-label="Cerrar aviso"
            (click)="close.emit()"
          >
            <span class="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        }
      </div>

      @if (card().absenceId !== null) {
        <div class="reg-motivo">
          <label class="ds-label" for="reg-motivo">Motivo (opcional)</label>
          <input
            id="reg-motivo"
            class="ds-input"
            placeholder="Escribe o elige un motivo"
            [attr.maxlength]="motivoMax"
            [ngModel]="card().motivo"
            (ngModelChange)="motivoChange.emit($event)"
          />
          <div class="reg-chips">
            @for (chip of motivoChips; track chip) {
              <button
                type="button"
                class="ds-btn ds-btn--soft reg-chip"
                [attr.aria-pressed]="isChipPressed(chip)"
                (click)="chipClick.emit(chip)"
              >
                @if (isChipPressed(chip)) {
                  <span class="material-symbols-rounded" aria-hidden="true">check</span>
                }
                {{ chip }}
              </button>
            }
          </div>
          <p class="text-muted text-sm">
            El motivo se guarda solo al escribirlo o elegirlo. Si buscas a otro estudiante, la falta
            queda sin motivo.
          </p>
        </div>
      }

      @if (card().enrollment.whatsappLink) {
        <p class="reg-guardian">{{ guardianLine() }}</p>
      } @else {
        <p class="reg-guardian">Sin número de representante.</p>
      }

      <div class="reg-actions">
        @if (avisado()) {
          <span class="reg-notice">
            <span class="material-symbols-rounded" aria-hidden="true">done_all</span>
            Avisado
          </span>
        } @else if (card().enrollment.whatsappLink) {
          <button
            type="button"
            class="ds-btn ds-btn--primary"
            [disabled]="notifying()"
            (click)="send.emit()"
          >
            <app-whatsapp-icon [size]="18" />
            Enviar WhatsApp
          </button>
          <button type="button" class="ds-btn ds-btn--ghost" (click)="close.emit()">
            Ahora no
          </button>
        }
        @if (card().absenceId !== null) {
          <button
            type="button"
            class="ds-btn ds-btn--ghost reg-undo text-acc-ink font-semibold"
            [disabled]="undoBusy()"
            (click)="undo.emit()"
          >
            Deshacer
          </button>
        }
      </div>
    </div>
  `,
})
export class AbsenceRegisterCardComponent {
  private readonly cardEl = viewChild<ElementRef<HTMLElement>>('cardEl');

  readonly card = input.required<RegisterCard>();
  readonly avisado = input(false);
  readonly notifying = input(false);
  readonly undoBusy = input(false);

  readonly motivoChange = output<string>();
  readonly chipClick = output<string>();
  readonly send = output<void>();
  readonly close = output<void>();
  readonly undo = output<void>();
  /** Height of the card, so the mobile results keep clear of the fixed card. */
  readonly heightChange = output<number>();

  readonly motivoChips = MOTIVO_CHIPS;
  readonly motivoMax = MOTIVO_MAX;

  readonly title = computed(() => {
    const c = this.card();
    const noun = c.type === 'F' ? 'Falta anotada a' : 'Atraso anotado a';
    return `${noun} ${c.enrollment.fullName}, ${c.enrollment.course}`;
  });
  readonly guardianLine = computed(() => {
    const name = this.card().enrollment.guardianName;
    const who = name ? `${name}, su representante` : 'su representante';
    return `Se abrirá WhatsApp con tu mensaje para ${who}. Lo puedes revisar antes de enviarlo.`;
  });
  readonly offersWhatsapp = computed(
    () => !!this.card().enrollment.whatsappLink && !this.avisado(),
  );

  constructor() {
    effect(() => {
      const el = this.cardEl()?.nativeElement;
      if (!el) return;
      const measure = () => this.heightChange.emit(el.offsetHeight);
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      measure();
      return () => observer.disconnect();
    });
  }

  isChipPressed(chip: string): boolean {
    return normalizeMotivo(this.card().motivo) === chip;
  }
}
