import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { AuthService } from '../../core/services/auth.service';
import { InstitutionContextService } from '../../core/services/institution-context.service';
import { AcademicYearContextService } from '../../core/services/academic-year-context.service';

@Component({
  selector: 'app-context-pills',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatMenuModule],
  host: { '[class.stack]': "layout() === 'stack'" },
  styles: [
    `
      :host {
        display: contents;
      }

      :host(.stack) {
        display: flex;
        flex-direction: column;
        gap: 8px;
        width: 100%;
      }

      .pill {
        max-width: 240px;
      }

      .pill-year {
        max-width: 200px;
      }

      .pill .material-symbols-rounded {
        flex: none;
      }

      .pill-text {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      :host(.stack) .pill {
        width: 100%;
        max-width: none;
        justify-content: flex-start;
        box-sizing: border-box;
      }

      :host(.stack) .pill-text {
        flex: 1;
        text-align: left;
      }

      .menu-check {
        font-size: 18px !important;
        width: 18px;
        height: 18px;
      }
    `,
  ],
  template: `
    @if (auth.isSuperAdmin()) {
      <button
        type="button"
        class="ds-context-pill pill"
        aria-haspopup="menu"
        [attr.aria-label]="'Cambiar institución, ' + institutionLabel()"
        [matMenuTriggerFor]="institutionMenu"
      >
        <span class="material-symbols-rounded" aria-hidden="true">corporate_fare</span>
        <span class="pill-text">{{ institutionLabel() }}</span>
        <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
      </button>
      <mat-menu #institutionMenu="matMenu">
        @for (inst of institutionContext.activeInstitutions(); track inst.id) {
          <button
            mat-menu-item
            type="button"
            role="menuitemradio"
            [attr.aria-checked]="inst.id === institutionContext.selectedId()"
            (click)="onInstitutionChange(inst.id)"
          >
            @if (inst.id === institutionContext.selectedId()) {
              <span class="material-symbols-rounded menu-check" aria-hidden="true">check</span>
            }
            <span>{{ inst.name }}</span>
          </button>
        }
      </mat-menu>
    }

    @if (academicYearContext.years().length) {
      <button
        type="button"
        class="ds-context-pill pill pill-year"
        aria-haspopup="menu"
        [attr.aria-label]="'Cambiar año lectivo, ' + yearLabel()"
        [matMenuTriggerFor]="yearMenu"
      >
        <span class="material-symbols-rounded" aria-hidden="true">event</span>
        <span class="pill-text">{{ yearLabel() }}</span>
        <span class="material-symbols-rounded" aria-hidden="true">expand_more</span>
      </button>
      <mat-menu #yearMenu="matMenu">
        @for (year of academicYearContext.years(); track year.id) {
          <button
            mat-menu-item
            type="button"
            role="menuitemradio"
            [attr.aria-checked]="year.id === academicYearContext.selectedId()"
            (click)="onYearChange(year.id)"
          >
            @if (year.id === academicYearContext.selectedId()) {
              <span class="material-symbols-rounded menu-check" aria-hidden="true">check</span>
            }
            <span>{{ year.name }}</span>
          </button>
        }
      </mat-menu>
    }
  `,
})
export class ContextPillsComponent {
  readonly auth = inject(AuthService);
  readonly institutionContext = inject(InstitutionContextService);
  readonly academicYearContext = inject(AcademicYearContextService);

  readonly layout = input<'row' | 'stack'>('row');

  readonly institutionLabel = computed(
    () => this.institutionContext.selected()?.name ?? 'Institución',
  );

  readonly yearLabel = computed(() => this.academicYearContext.selected()?.name ?? '');

  onInstitutionChange(id: number): void {
    if (id === this.institutionContext.selectedId()) return;
    this.institutionContext.select(id);
    location.reload();
  }

  onYearChange(id: number): void {
    if (id === this.academicYearContext.selectedId()) return;
    this.academicYearContext.select(id);
    location.reload();
  }
}
