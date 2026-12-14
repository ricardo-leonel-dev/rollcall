import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  model,
  viewChildren,
} from '@angular/core';
import { nextSegmentIndex, tabStopIndex, type SegmentedVariant } from '../../utils/segmented.util';

export interface SegmentedOption<T> {
  value: T;
  label: string;
  icon?: string;
  disabled?: boolean;
  /** Tabs variant: id of the panel this tab shows. */
  controls?: string;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-segmented',
  host: { '[class.ds-segmented--tabs]': "variant() === 'tabs'" },
  styles: [
    `
      :host {
        display: inline-flex;
      }

      :host(.ds-segmented--tabs) {
        align-self: flex-start;
      }

      .ds-segmented {
        display: inline-flex;
        padding: 4px;
        border-radius: 999px;
        background: var(--color-fill);
      }

      .ds-segmented__option {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        block-size: 40px;
        padding: 0 16px;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-muted);
        font: inherit;
        font-size: 15px;
        font-weight: 500;
        cursor: pointer;
        transition:
          background-color 120ms ease-out,
          color 120ms ease-out;
      }

      .ds-segmented__option[aria-checked='true'],
      .ds-segmented__option[aria-selected='true'] {
        background: var(--color-card);
        color: var(--color-ink);
        font-weight: 600;
        box-shadow: var(--shadow-card);
      }

      .ds-segmented__option:not(:disabled):hover {
        color: var(--color-ink);
      }

      .ds-segmented__option:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }

      .ds-segmented__option .material-symbols-rounded {
        font-size: 20px;
      }
    `,
  ],
  template: `
    <div
      class="ds-segmented"
      [attr.role]="variant() === 'tabs' ? 'tablist' : 'radiogroup'"
      [attr.aria-label]="ariaLabel()"
      (keydown)="onKeydown($event)"
    >
      @for (option of options(); track $index; let i = $index) {
        <button
          #optionButton
          type="button"
          class="ds-segmented__option"
          [attr.role]="variant() === 'tabs' ? 'tab' : 'radio'"
          [attr.aria-checked]="variant() === 'tabs' ? null : i === selectedIndex()"
          [attr.aria-selected]="variant() === 'tabs' ? i === selectedIndex() : null"
          [attr.aria-controls]="variant() === 'tabs' ? (option.controls ?? null) : null"
          [attr.tabindex]="i === tabStop() ? 0 : -1"
          [disabled]="option.disabled ?? false"
          (click)="select(i)"
        >
          @if (option.icon) {
            <span class="material-symbols-rounded" aria-hidden="true">{{ option.icon }}</span>
          }
          {{ option.label }}
        </button>
      }
    </div>
  `,
})
export class SegmentedComponent<T = string> {
  readonly options = input.required<readonly SegmentedOption<T>[]>();
  readonly value = model<T | null>(null);
  readonly ariaLabel = input.required<string>();
  readonly variant = input<SegmentedVariant>('segmented');

  protected readonly selectedIndex = computed(() =>
    this.options().findIndex((option) => option.value === this.value()),
  );
  protected readonly disabledFlags = computed(() =>
    this.options().map((option) => option.disabled ?? false),
  );
  protected readonly tabStop = computed(() =>
    tabStopIndex(this.disabledFlags(), this.selectedIndex()),
  );

  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('optionButton');

  protected select(index: number): void {
    const option = this.options()[index];
    if (!option || option.disabled || index === this.selectedIndex()) return;
    this.value.set(option.value);
  }

  protected onKeydown(event: KeyboardEvent): void {
    const buttons = this.buttons();
    const current = buttons.findIndex((button) => button.nativeElement === event.target);
    if (current === -1) return;

    const next = nextSegmentIndex(this.disabledFlags(), current, event.key, this.variant());
    if (next === null) return;

    event.preventDefault();
    this.select(next);
    buttons[next]?.nativeElement.focus();
  }
}
