import '@angular/compiler';
import {
  AfterViewInit,
  ApplicationRef,
  Component,
  ElementRef,
  inject,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { bootstrapApplication } from '@angular/platform-browser';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { SegmentedComponent } from '../../../src/app/shared/components/segmented/segmented.component';
import type { SegmentedOption } from '../../../src/app/shared/components/segmented/segmented.component';

declare global {
  interface Window {
    harness?: {
      openDialog: (ds: boolean) => Promise<void>;
      closeDialog: () => Promise<void>;
      reset: () => void;
      flush: () => void;
      events: unknown[];
    };
  }
}

@Component({
  selector: 'app-harness-dialog',
  imports: [MatDialogModule],
  template: `
    <h2 mat-dialog-title data-testid="dialog-title">Registrar falta</h2>
    <mat-dialog-content data-testid="dialog-content">Contenido del diálogo</mat-dialog-content>
    <mat-dialog-actions data-testid="dialog-actions">
      @if (ds) {
        <button type="button" class="ds-btn ds-btn--ghost" data-testid="dialog-cancel">
          Cancelar
        </button>
        <button type="button" class="ds-btn ds-btn--primary" data-testid="dialog-confirm">
          Confirmar
        </button>
      } @else {
        <button type="button" data-testid="legacy-dialog-cancel">Cancelar</button>
        <button type="button" data-testid="legacy-dialog-confirm">Confirmar</button>
      }
    </mat-dialog-actions>
  `,
})
export class HarnessDialogComponent {
  protected readonly ds = inject<{ ds: boolean }>(MAT_DIALOG_DATA).ds;
}

@Component({
  selector: 'app-harness',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, SegmentedComponent],
  template: `
    <section data-testid="ds-buttons">
      <button type="button" class="ds-btn ds-btn--primary" data-testid="btn-primary">
        Registrar falta
      </button>
      <button type="button" class="ds-btn ds-btn--primary ds-btn--lg" data-testid="btn-primary-lg">
        Ingresar
      </button>
      <button type="button" class="ds-btn ds-btn--soft" data-testid="btn-soft">Suave</button>
      <button type="button" class="ds-btn ds-btn--ghost" data-testid="btn-ghost">Fantasma</button>
      <button type="button" class="ds-btn ds-btn--danger" data-testid="btn-danger">Eliminar</button>
      <a href="#btn-link" class="ds-btn ds-btn--primary" data-testid="btn-link">Enlace</a>
      <button
        type="button"
        class="ds-btn ds-btn--primary"
        disabled
        data-testid="btn-primary-disabled"
      >
        Deshabilitado
      </button>
      <button
        type="button"
        class="ds-btn ds-btn--soft"
        aria-disabled="true"
        data-testid="btn-soft-aria-disabled"
      >
        Sin acción
      </button>
      <button type="button" class="ds-icon-btn" data-testid="icon-btn" aria-label="Editar">
        <span class="material-symbols-rounded" aria-hidden="true">edit</span>
      </button>
      <button
        type="button"
        class="ds-icon-btn ds-icon-btn--sm"
        data-testid="icon-btn-sm"
        aria-label="Editar"
      >
        <span class="material-symbols-rounded" aria-hidden="true">edit</span>
      </button>
      <button
        type="button"
        class="ds-icon-btn"
        disabled
        data-testid="icon-btn-disabled"
        aria-label="Editar"
      >
        <span class="material-symbols-rounded" aria-hidden="true">edit</span>
      </button>
    </section>

    <section data-testid="ds-fields">
      <label class="ds-label" for="field-input">Motivo</label>
      <mat-form-field class="ds-field" appearance="fill" data-testid="field">
        <input matInput id="field-input" data-testid="field-input" [formControl]="fieldControl" />
        <mat-error data-testid="field-error">El motivo es obligatorio</mat-error>
      </mat-form-field>

      <label class="ds-label" for="invalid-field-input">Motivo inválido</label>
      <mat-form-field class="ds-field" appearance="fill" data-testid="field-invalid">
        <input
          matInput
          id="invalid-field-input"
          data-testid="field-invalid-input"
          [formControl]="invalidFieldControl"
        />
        <mat-error data-testid="field-invalid-error">El motivo es obligatorio</mat-error>
      </mat-form-field>

      <label class="ds-label" for="ds-input">Nombre</label>
      <input
        class="ds-input"
        id="ds-input"
        data-testid="ds-input"
        type="text"
        placeholder="Nombre"
      />

      <label class="ds-label" for="ds-input-invalid">Nombre inválido</label>
      <input
        class="ds-input"
        id="ds-input-invalid"
        data-testid="ds-input-invalid"
        type="text"
        aria-invalid="true"
      />

      <label class="ds-label" for="ds-select">Curso</label>
      <select class="ds-input" id="ds-select" data-testid="ds-select">
        <option value="a">Primero</option>
      </select>

      <label class="ds-label" for="ds-textarea">Observación</label>
      <textarea class="ds-input" id="ds-textarea" data-testid="ds-textarea"></textarea>

      <p class="ds-field-error" data-testid="ds-field-error">El motivo es obligatorio</p>

      <label class="ds-search" data-testid="search">
        <span class="material-symbols-rounded" aria-hidden="true">search</span>
        <input type="search" data-testid="search-input" placeholder="Buscar" />
      </label>
    </section>

    <section data-testid="ds-chips">
      <span class="ds-chip" data-testid="chip">
        <span class="material-symbols-rounded" aria-hidden="true">info</span>Estado
      </span>
      <span class="ds-chip ds-chip--justified" data-testid="chip-justified">
        <span class="material-symbols-rounded icon-filled" aria-hidden="true">check_circle</span
        >Justificada
      </span>
      <span class="ds-chip ds-chip--pending" data-testid="chip-pending">
        <span class="material-symbols-rounded" aria-hidden="true">schedule</span>Pendiente
      </span>
      <span class="ds-chip ds-chip--dev" data-testid="chip-dev">En desarrollo</span>
      <span class="ds-type-mark ds-type-mark--f" data-testid="type-mark-f">Falta</span>
      <span class="ds-type-mark ds-type-mark--at" data-testid="type-mark-at">Atraso</span>
      <button type="button" class="ds-context-pill" data-testid="context-pill">
        <span class="material-symbols-rounded" aria-hidden="true">calendar_today</span>
        2026
        <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
      </button>
    </section>

    <section data-testid="ds-surfaces">
      <div class="ds-card" data-testid="card">Tarjeta</div>
      <span class="ds-avatar" data-testid="avatar">RA</span>
      <span class="ds-avatar" data-testid="avatar-sized" style="--ds-avatar-size: 64px">RA</span>
      <span class="ds-avatar" data-testid="avatar-img">
        <img
          src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='64' height='64' fill='%232e5bd8'/%3E%3C/svg%3E"
          alt="Avatar"
        />
      </span>
      <span class="spinner" data-testid="spinner"></span>
    </section>

    <section data-testid="ds-segmented">
      <button type="button" data-testid="anchor-segmented">Ancla</button>
      <app-segmented
        data-testid="segmented"
        [options]="segmentedOptions"
        [value]="segmentedValue()"
        (valueChange)="onSegmentedChange($event)"
        ariaLabel="Periodo"
      />
      <button type="button" data-testid="anchor-empty">Ancla</button>
      <app-segmented
        data-testid="segmented-empty"
        [options]="segmentedOptions"
        [value]="emptyValue()"
        (valueChange)="onEmptyChange($event)"
        ariaLabel="Sin selección"
      />
      <button type="button" data-testid="anchor-locked">Ancla</button>
      <app-segmented
        data-testid="segmented-locked"
        [options]="lockedOptions"
        [value]="lockedValue()"
        (valueChange)="onLockedChange($event)"
        ariaLabel="Solo una opción"
      />
      <button type="button" data-testid="anchor-tabs">Ancla</button>
      <div data-testid="tabs-parent" style="display: flex; flex-direction: column; width: 600px">
        <app-segmented
          data-testid="segmented-tabs"
          [options]="tabOptions"
          [value]="tabsValue()"
          (valueChange)="onTabsChange($event)"
          ariaLabel="Pestañas"
          variant="tabs"
        />
      </div>
    </section>

    <section data-testid="legacy">
      <div class="card" data-testid="legacy-card">
        <div class="card-header" data-testid="legacy-card-header">
          <h3 class="card-title" data-testid="legacy-card-title">Título</h3>
        </div>
      </div>
      <button type="button" class="icon-btn" data-testid="legacy-icon-btn" aria-label="Editar">
        <span class="material-symbols-rounded" aria-hidden="true">edit</span>
      </button>
      <button
        type="button"
        class="icon-btn icon-btn-danger"
        data-testid="legacy-icon-btn-danger"
        aria-label="Eliminar"
      >
        <span class="material-symbols-rounded" aria-hidden="true">delete</span>
      </button>
      <button
        type="button"
        class="icon-btn icon-btn-muted"
        data-testid="legacy-icon-btn-muted"
        aria-label="Ver"
      >
        <span class="material-symbols-rounded" aria-hidden="true">visibility</span>
      </button>
      <span class="badge-F" data-testid="legacy-badge-F">F</span>
      <span class="badge-AT" data-testid="legacy-badge-AT">AT</span>
      <span class="badge-J" data-testid="legacy-badge-J">J</span>
      <span class="badge-info" data-testid="legacy-badge-info">Info</span>
      <span class="badge-gray" data-testid="legacy-badge-gray">Gray</span>
      <mat-form-field appearance="outline" data-testid="legacy-field">
        <mat-label>Nombre</mat-label>
        <input matInput data-testid="legacy-field-input" />
      </mat-form-field>
      <button type="button" data-testid="plain-button">Plano</button>
      <a href="#plain" data-testid="plain-link">Enlace</a>
      <div tabindex="0" data-testid="plain-tabindex">Foco</div>
    </section>
  `,
})
export class HarnessComponent implements AfterViewInit {
  private readonly dialog = inject(MatDialog);
  private readonly appRef = inject(ApplicationRef);
  private readonly host = inject(ElementRef) as ElementRef<HTMLElement>;
  private dialogRef: MatDialogRef<HarnessDialogComponent> | null = null;

  protected readonly fieldControl = new FormControl('', Validators.required);
  protected readonly invalidFieldControl = new FormControl('', Validators.required);
  protected readonly events: unknown[] = [];

  protected readonly segmentedOptions: SegmentedOption<string>[] = [
    { value: 'a', label: 'A', icon: 'event' },
    { value: 'b', label: 'B' },
    { value: 'c', label: 'C', disabled: true },
    { value: 'd', label: 'D' },
  ];

  protected readonly tabOptions: SegmentedOption<string>[] = [
    { value: 'a', label: 'A', controls: 'panel-a' },
    { value: 'b', label: 'B', controls: 'panel-b' },
    { value: 'c', label: 'C', disabled: true, controls: 'panel-c' },
    { value: 'd', label: 'D', controls: 'panel-d' },
  ];

  protected readonly lockedOptions: SegmentedOption<string>[] = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B', disabled: true },
    { value: 'c', label: 'C', disabled: true },
    { value: 'd', label: 'D', disabled: true },
  ];

  protected readonly segmentedValue = signal<string | null>('b');
  protected readonly emptyValue = signal<string | null>(null);
  protected readonly lockedValue = signal<string | null>('a');
  protected readonly tabsValue = signal<string | null>('b');

  protected onSegmentedChange(value: string | null): void {
    this.events.push({ group: 'segmented', value });
    this.segmentedValue.set(value);
  }

  protected onEmptyChange(value: string | null): void {
    this.events.push({ group: 'empty', value });
    this.emptyValue.set(value);
  }

  protected onLockedChange(value: string | null): void {
    this.events.push({ group: 'locked', value });
    this.lockedValue.set(value);
  }

  protected onTabsChange(value: string | null): void {
    this.events.push({ group: 'tabs', value });
    this.tabsValue.set(value);
  }

  protected reset(): void {
    this.segmentedValue.set('b');
    this.emptyValue.set(null);
    this.lockedValue.set('a');
    this.tabsValue.set('b');
    this.events.length = 0;
    this.flush();
  }

  // The app runs zoneless, so a signal written from a test (or from a DOM
  // event) reaches the DOM on the next scheduled tick. The tests read what
  // Angular rendered, so the harness renders on demand.
  protected flush(): void {
    this.appRef.tick();
  }

  constructor() {
    this.invalidFieldControl.markAsTouched();
  }

  ngAfterViewInit(): void {
    this.host.nativeElement.setAttribute('data-harness-ready', 'true');
    window.harness = {
      openDialog: (ds: boolean) => this.openDialog(ds),
      closeDialog: () => this.closeDialog(),
      reset: () => this.reset(),
      flush: () => this.flush(),
      events: this.events,
    };
  }

  private async openDialog(ds: boolean): Promise<void> {
    await this.closeDialog();
    const ref = this.dialog.open(HarnessDialogComponent, {
      panelClass: ds ? 'ds-dialog' : '',
      data: { ds },
    });
    this.dialogRef = ref;
    await new Promise<void>((resolve) => ref.afterOpened().subscribe(() => resolve()));
  }

  private async closeDialog(): Promise<void> {
    const ref = this.dialogRef;
    if (!ref) return;
    this.dialogRef = null;
    const closed = new Promise<void>((resolve) => ref.afterClosed().subscribe(() => resolve()));
    ref.close();
    await closed;
  }
}

bootstrapApplication(HarnessComponent, { providers: [provideZonelessChangeDetection()] });
