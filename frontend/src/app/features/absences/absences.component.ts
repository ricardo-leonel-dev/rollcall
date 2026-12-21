import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  inject,
  OnInit,
  OnDestroy,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, Router, Params } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatTabsModule } from '@angular/material/tabs';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatDialog } from '@angular/material/dialog';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { DecimalPipe, DatePipe, SlicePipe } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import {
  Course,
  Enrollment,
  Absence,
  VoiceAbsenceResult,
  PhotoAbsencePreview,
  Quarter,
} from '../../core/models/index';
import { dateToDateString, dateStringToDate } from '../../shared/utils/date.util';
import {
  type AbsencesTabKey,
  absencesDefaultTab,
  absencesTabAt,
  absencesTabIndex,
  absencesTabOpensVoiceHistory,
  absencesVisibleTabs,
  resolveAbsencesTab,
} from './absences-tabs.util';
import { AcademicYearContextService } from '../../core/services/academic-year-context.service';
import { NotificationService } from '../../core/services/notification.service';
import { QuarterContextService } from '../../core/services/quarter-context.service';
import { AuthService } from '../../core/services/auth.service';
import { QuarterSelectorComponent } from '../../shared/components/quarter-selector/quarter-selector.component';
import { NotificationTemplateService } from '../../core/services/notification-template.service';
import { WhatsappIconComponent } from '../../shared/components/whatsapp-icon/whatsapp-icon.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import {
  AbsenceRangeDialogComponent,
  AbsenceRangeDialogResult,
} from './absence-range-dialog.component';
import { AbsenceDialogComponent } from './absence-dialog.component';
import { AbsenceSaveResultDialogComponent } from './absence-save-result-dialog.component';
import { ChapterHeaderComponent } from '../../shared/components/chapter-header/chapter-header.component';
import {
  SegmentedComponent,
  type SegmentedOption,
} from '../../shared/components/segmented/segmented.component';
import { AbsenceRegisterSearchComponent } from './absence-register-search.component';
import { UserPreferencesService } from '../../core/services/user-preferences.service';
import type { AbsenceRegisterMode } from '../../core/models/index';
import type { AbsenceSaveResponse } from './absence-register.util';

interface VoiceLog {
  id: number;
  job_id: string;
  transcription: string | null;
  student_name: string | null;
  absence_type: 'F' | 'AT' | null;
  date_from: string | null;
  confidence: number | null;
  status: 'completed' | 'failed';
  confirmed: boolean | null;
  error_reason: string | null;
  processing_ms: number | null;
  created_at: string;
}

interface PartitionedSkip {
  conflicts: { date: string; existingType: 'F' | 'AT' }[];
  idempotents: number;
}

interface PendingHighlight {
  enrollmentId: number;
  studentName: string;
  dates: string[];
}

interface StudentFilter {
  enrollmentId: number;
  label: string;
  dateFrom: string;
  dateTo: string;
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    MatTabsModule,
    MatFormFieldModule,
    MatSelectModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatMenuModule,
    MatDatepickerModule,
    MatAutocompleteModule,
    WhatsappIconComponent,
    QuarterSelectorComponent,
    DecimalPipe,
    DatePipe,
    SlicePipe,
    ChapterHeaderComponent,
    SegmentedComponent,
    AbsenceRegisterSearchComponent,
  ],
  styles: [
    `
      .tab-content {
        padding: 20px 0;
      }
      @keyframes pulse-mic {
        0%,
        100% {
          box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 40%, transparent);
        }
        50% {
          box-shadow: 0 0 0 16px color-mix(in srgb, var(--accent) 0%, transparent);
        }
      }
      .mic-btn {
        width: 96px;
        height: 96px;
        border-radius: 50%;
        border: none;
        cursor: pointer;
        background: var(--accent);
        color: white;
        display: flex;
        align-items: center;
        justify-content: center;
        transition:
          transform 0.15s,
          background 0.15s;
      }
      .mic-btn:hover {
        transform: scale(1.05);
      }
      .mic-btn.recording {
        background: #dc2626;
        animation: pulse-mic 1.2s ease-in-out infinite;
      }
      .voice-zone {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 16px;
        padding: 40px 20px;
        text-align: center;
      }
      .confidence-bar {
        height: 4px;
        border-radius: 2px;
        background: var(--border);
        overflow: hidden;
        width: 100%;
        max-width: 240px;
      }
      .confidence-bar-fill {
        height: 100%;
        border-radius: 2px;
        background: var(--accent);
        transition: width 0.4s;
      }
      .filter-bar[hidden] {
        display: none !important;
      }
      .reg-roster {
        display: flex;
        flex-direction: column;
        gap: 12px;
        max-width: 760px;
      }
      .reg-course {
        max-width: 320px;
      }
      .reg-roster-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .reg-roster-row {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 16px;
        border-top: 1px solid var(--color-line);
      }
      .reg-roster-num {
        width: 28px;
        color: var(--color-muted);
        font-variant-numeric: tabular-nums;
      }
      .reg-roster-name {
        flex: 1;
        min-width: 0;
        font-size: 15px;
        font-weight: 500;
      }
      .reg-btn {
        height: 40px;
        padding: 0 16px;
        font-weight: 600;
      }
      .reg-btn:not(:disabled):hover {
        filter: brightness(0.94);
      }
      @media (max-width: 767px) {
        :host ::ng-deep .reg-mode app-segmented,
        :host ::ng-deep .reg-mode .ds-segmented {
          display: flex;
          flex: 1;
        }
        :host ::ng-deep .reg-mode .ds-segmented__option {
          flex: 1;
          justify-content: center;
          block-size: 44px;
        }
        .reg-course {
          max-width: none;
        }
        .reg-roster-head {
          flex-direction: column;
          align-items: stretch;
        }
        .reg-roster-row {
          flex-wrap: wrap;
        }
        .reg-btn {
          height: 44px;
        }
      }
      @keyframes flash-conflict-pulse {
        0%,
        100% {
          box-shadow: 0 0 0 0 rgba(245, 158, 11, 0);
        }
        50% {
          box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.45);
        }
      }
      :host ::ng-deep tr.flash-conflict > td {
        animation: flash-conflict-pulse 1s ease-in-out 2;
        border-top: 2px solid #f59e0b !important;
        border-bottom: 2px solid #f59e0b !important;
        background: #fef3c7;
      }
      :host ::ng-deep tr.flash-conflict > td:first-child {
        border-left: 2px solid #f59e0b !important;
      }
      :host ::ng-deep tr.flash-conflict > td:last-child {
        border-right: 2px solid #f59e0b !important;
      }
      .student-filter-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 10px 6px 14px;
        margin-top: 10px;
        background: var(--paper-deep);
        border: 1px solid var(--border);
        border-radius: 999px;
        font-size: 13px;
        color: var(--ink-soft);
      }
      .student-filter-chip strong {
        color: var(--ink);
        font-weight: 600;
      }
    `,
  ],
  template: `
    <app-chapter-header
      icon="event_busy"
      eyebrowPrefix="Inspectoría"
      eyebrowSuffix="Registro de asistencia"
    />

    <div class="page-header">
      <h1 class="page-title">Inasistencias</h1>
    </div>

    <!-- Filtros comunes -->
    <div class="filter-bar" [hidden]="selectedTab() === 'manual'">
      <app-quarter-selector (quarterChange)="onQuarterChange($event)" />
      <mat-form-field appearance="outline" style="width:220px">
        <mat-label>Curso</mat-label>
        <mat-select [(ngModel)]="selCourse" (ngModelChange)="onFiltersChange()">
          <mat-option [value]="null">— Seleccionar —</mat-option>
          @for (c of courses(); track c.id) {
            <mat-option [value]="c.id">{{ c.name }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
    </div>

    <mat-tab-group
      [selectedIndex]="selectedIndex()"
      (selectedIndexChange)="onTabChange($event)"
      style="background:var(--paper);border-radius:16px;border:1px solid var(--border);overflow:hidden"
    >
      <!-- TAB FOTO -->
      @if (isSuperAdmin()) {
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >photo_camera</mat-icon
            >
            Desde foto
            <span class="ds-chip ds-chip--dev" style="margin-left:8px">En desarrollo</span>
          </ng-template>
          <div class="tab-content" style="padding:20px">
            <mat-form-field appearance="outline" style="width:200px;margin-bottom:16px">
              <mat-label>Fecha (opcional)</mat-label>
              <input matInput [matDatepicker]="pickerPhoto" [(ngModel)]="photoDate" />
              <mat-datepicker-toggle matIconSuffix [for]="pickerPhoto"></mat-datepicker-toggle>
              <mat-datepicker #pickerPhoto></mat-datepicker>
            </mat-form-field>

            @if (photoState() === 'idle') {
              <div class="upload-zone" (dragover)="$event.preventDefault()" (drop)="onDrop($event)">
                <mat-icon
                  style="font-size:48px;width:48px;height:48px;color:var(--border);margin-bottom:12px"
                  >cloud_upload</mat-icon
                >
                <div style="font-weight:600;color:var(--ink-soft);margin-bottom:4px">
                  Arrastra la foto aquí
                </div>
                <div style="font-size:13px;color:var(--muted);margin-bottom:16px">
                  o usa los botones para seleccionar
                </div>
                <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
                  <label>
                    <input
                      type="file"
                      style="display:none"
                      accept="image/*"
                      (change)="onFileSelect($event)"
                    />
                    <span
                      style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:var(--accent);color:white;border-radius:10px;font-size:13px;font-weight:600;cursor:pointer"
                    >
                      <mat-icon style="font-size:16px;width:16px;height:16px">upload_file</mat-icon>
                      Subir imagen
                    </span>
                  </label>
                  <label class="md:hidden">
                    <input
                      type="file"
                      style="display:none"
                      accept="image/*"
                      capture="environment"
                      (change)="onFileSelect($event)"
                    />
                    <span
                      style="display:inline-flex;align-items:center;gap:6px;padding:8px 16px;background:var(--paper);border:1px solid var(--border);color:var(--ink-soft);border-radius:10px;font-size:13px;font-weight:600;cursor:pointer"
                    >
                      <mat-icon style="font-size:16px;width:16px;height:16px"
                        >photo_camera</mat-icon
                      >
                      Cámara
                    </span>
                  </label>
                </div>
              </div>
            }

            @if (photoState() === 'processing') {
              <div
                style="display:flex;align-items:center;gap:16px;padding:20px;background:var(--paper-deep);border-radius:12px;margin-top:8px"
              >
                <div class="spinner" style="flex-shrink:0"></div>
                <div>
                  <div style="font-weight:600;color:var(--ink-soft)">Analizando imagen con IA…</div>
                  <div style="font-size:13px;color:var(--muted)">
                    Esto puede tardar varios minutos
                  </div>
                </div>
              </div>
            }

            @if (photoState() === 'preview' && photoPreview()) {
              <div style="margin-top:8px">
                <!-- Encabezado -->
                <div
                  style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px"
                >
                  <div style="font-size:13px;color:var(--muted-strong)">
                    <mat-icon
                      style="font-size:15px;width:15px;height:15px;vertical-align:middle;margin-right:4px"
                      >calendar_today</mat-icon
                    >
                    Fecha: <strong style="color:var(--ink-soft)">{{ photoPreview()!.date }}</strong>
                    &nbsp;·&nbsp;
                    <strong style="color:var(--ink-soft)">{{
                      photoPreview()!.matched.length
                    }}</strong>
                    de {{ photoPreview()!.total }} detectados coinciden
                  </div>
                  <button
                    mat-icon-button
                    (click)="cancelPhoto()"
                    matTooltip="Descartar resultado"
                    style="color:var(--muted)"
                  >
                    <mat-icon>close</mat-icon>
                  </button>
                </div>

                <!-- Lista de matches -->
                @if (photoPreview()!.matched.length) {
                  <div
                    style="border:1px solid var(--border);border-radius:12px;overflow:hidden;margin-bottom:12px"
                  >
                    @for (item of photoPreview()!.matched; track item.enrollmentId) {
                      <div
                        style="display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid var(--border-soft);"
                        [style.opacity]="photoSelected().has(item.enrollmentId) ? '1' : '0.45'"
                      >
                        <button
                          mat-icon-button
                          (click)="togglePhotoItem(item.enrollmentId)"
                          style="flex-shrink:0;color:var(--accent);width:32px;height:32px"
                        >
                          <mat-icon style="font-size:20px;width:20px;height:20px">
                            {{
                              photoSelected().has(item.enrollmentId)
                                ? 'check_box'
                                : 'check_box_outline_blank'
                            }}
                          </mat-icon>
                        </button>
                        <div style="flex:1;min-width:0">
                          <div
                            style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
                          >
                            {{ item.studentName }}
                          </div>
                          @if (item.ocrName.toUpperCase() !== item.studentName.toUpperCase()) {
                            <div style="font-size:11px;color:var(--muted);font-style:italic">
                              OCR: {{ item.ocrName }}
                            </div>
                          }
                        </div>
                        <span [class]="'badge-' + item.type" style="flex-shrink:0">
                          {{ item.type === 'F' ? 'Falta' : 'Atraso' }}
                        </span>
                        <div style="flex-shrink:0;width:56px">
                          <div class="confidence-bar">
                            <div
                              class="confidence-bar-fill"
                              [style.width]="item.confidence * 100 + '%'"
                              [style.background]="
                                item.confidence < 0.7 ? '#f59e0b' : 'var(--accent)'
                              "
                            ></div>
                          </div>
                          <div
                            style="font-size:10px;color:var(--muted);text-align:right;margin-top:2px"
                          >
                            {{ item.confidence * 100 | number: '1.0-0' }}%
                          </div>
                        </div>
                      </div>
                    }
                  </div>
                } @else {
                  <div class="empty-state" style="padding:24px">
                    <mat-icon style="font-size:36px;width:36px;height:36px;color:var(--border)"
                      >person_search</mat-icon
                    >
                    <div style="margin-top:8px;color:var(--ink-soft)">
                      Ningún estudiante del curso fue identificado en la foto
                    </div>
                  </div>
                }

                <!-- No encontrados -->
                @if (photoPreview()!.notFound.length) {
                  <div class="card" style="border-left:4px solid #f59e0b;margin-bottom:12px">
                    <div
                      style="font-weight:600;color:#b45309;margin-bottom:10px;display:flex;align-items:center;gap:6px"
                    >
                      <mat-icon style="font-size:18px;width:18px;height:18px">warning</mat-icon>
                      {{ photoPreview()!.notFound.length }} nombre(s) no encontrado(s) en el curso
                    </div>
                    @for (name of photoPreview()!.notFound; track name) {
                      <div
                        style="display:flex;align-items:center;justify-content:space-between;padding:5px 0;border-bottom:1px solid #fef3c7"
                      >
                        <span style="font-size:13px;color:var(--ink-soft)">{{ name }}</span>
                        <button
                          mat-button
                          color="accent"
                          style="font-size:12px"
                          (click)="openManualAdd(name)"
                        >
                          Buscar manual
                        </button>
                      </div>
                    }
                  </div>
                }

                <!-- Acciones -->
                @if (photoPreview()!.matched.length) {
                  <div style="display:flex;gap:10px">
                    <button mat-flat-button color="primary" (click)="confirmPhotoAbsences()">
                      <mat-icon>check</mat-icon>
                      Confirmar seleccionados ({{ photoSelected().size }})
                    </button>
                    <button mat-stroked-button (click)="cancelPhoto()">
                      <mat-icon>close</mat-icon> Cancelar
                    </button>
                  </div>
                }
              </div>
            }
          </div>
        </mat-tab>
      }

      <!-- TAB REGISTRAR -->
      <mat-tab>
        <ng-template mat-tab-label>
          <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px">edit</mat-icon>
          Registrar
        </ng-template>
        <div class="tab-content">
          @if (registerMode() === null) {
            <p class="text-muted">Cargando…</p>
          } @else {
            <!-- The search panel's date pill joins this row from 768px. -->
            <div
              class="flex flex-col gap-3 max-w-[760px] mb-3 md:flex-row md:flex-wrap md:items-center md:gap-y-4"
            >
              <div class="reg-mode">
                <app-segmented
                  [options]="registerModes"
                  [value]="registerMode()"
                  (valueChange)="onRegisterModeChange($event)"
                  ariaLabel="Forma de registrar"
                />
              </div>

              <app-absence-register-search
                [hidden]="registerMode() !== 'search'"
                [active]="registerMode() === 'search' && selectedTab() === 'manual'"
                (conflict)="onSearchConflict($event)"
                (changed)="onSearchChanged()"
              />
            </div>

            @if (registerMode() === 'roster') {
              <div class="reg-roster">
                <div>
                  <span class="ds-label">Curso</span>
                  <mat-form-field class="ds-field reg-course" appearance="fill">
                    <mat-select
                      aria-label="Curso"
                      [(ngModel)]="selCourse"
                      (ngModelChange)="onFiltersChange()"
                    >
                      <mat-option [value]="null">— Seleccionar —</mat-option>
                      @for (c of courses(); track c.id) {
                        <mat-option [value]="c.id">{{ c.name }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                </div>

                @if (!selCourse) {
                  <p class="text-muted">Elige un curso para ver su lista.</p>
                } @else if (enrollLoading()) {
                  <p class="text-muted">Cargando estudiantes…</p>
                } @else {
                  <div class="ds-card">
                    <div class="reg-roster-head">
                      <span class="text-muted text-sm">
                        @if (manualSearch) {
                          <strong>{{ filteredEnrollments().length }}</strong> de
                          {{ enrollments().length }}
                        } @else {
                          {{ enrollments().length }} estudiantes
                        }
                      </span>
                      <label class="ds-search">
                        <span class="material-symbols-rounded" aria-hidden="true">search</span>
                        <input
                          [(ngModel)]="manualSearch"
                          placeholder="Buscar en la lista"
                          aria-label="Buscar en la lista del curso"
                        />
                      </label>
                    </div>
                    @for (e of filteredEnrollments(); track e.enrollmentId) {
                      <div class="reg-roster-row">
                        <span class="reg-roster-num">{{ e.rosterNumber }}</span>
                        <span class="reg-roster-name">{{ e.fullName }}</span>
                        @if (markedToday(e.enrollmentId, 'F')) {
                          <span class="ds-type-mark ds-type-mark--f">Falta hoy</span>
                        }
                        @if (markedToday(e.enrollmentId, 'AT')) {
                          <span class="ds-type-mark ds-type-mark--at">Atraso hoy</span>
                        }
                        <button
                          type="button"
                          class="ds-btn reg-btn bg-f-soft text-f-ink"
                          (click)="openRangeForm(e, 'F')"
                        >
                          Falta
                        </button>
                        <button
                          type="button"
                          class="ds-btn reg-btn bg-at-soft text-at-ink"
                          (click)="openRangeForm(e, 'AT')"
                        >
                          Atraso
                        </button>
                      </div>
                    } @empty {
                      @if (manualSearch) {
                        <p class="text-muted p-4">
                          Ningún estudiante coincide con "{{ manualSearch }}"
                        </p>
                      }
                    }
                  </div>
                }
              </div>
            }
          }
        </div>
      </mat-tab>

      <!-- TAB VOZ -->
      @if (isSuperAdmin()) {
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px">mic</mat-icon>
            Voz
            <span class="ds-chip ds-chip--dev" style="margin-left:8px">En desarrollo</span>
          </ng-template>
          <div class="tab-content" style="padding:20px">
            @if (voiceState() === 'idle' || voiceState() === 'recording') {
              <div class="voice-zone">
                <button
                  class="mic-btn"
                  [class.recording]="voiceState() === 'recording'"
                  (click)="voiceState() === 'idle' ? startRecording() : stopRecording()"
                >
                  <mat-icon style="font-size:40px;width:40px;height:40px">
                    {{ voiceState() === 'recording' ? 'stop' : 'mic' }}
                  </mat-icon>
                </button>
                @if (voiceState() === 'idle') {
                  <div style="font-weight:600;color:var(--ink-soft)">
                    Habla para registrar una inasistencia
                  </div>
                  <div style="font-size:13px;color:var(--muted);max-width:320px;line-height:1.5">
                    Ej: <em>«Agrega una falta a Juan Pérez hoy»</em><br />
                    o bien: <em>«Atraso de Ana Torres el martes pasado»</em>
                  </div>
                  @if (!selCourse) {
                    <div
                      style="font-size:13px;color:#b45309;background:#fef3c7;border-radius:8px;padding:8px 12px;margin-top:4px;display:flex;align-items:center;gap:6px"
                    >
                      <mat-icon style="font-size:15px;width:15px;height:15px;flex-shrink:0"
                        >warning</mat-icon
                      >
                      Selecciona un curso para poder registrar una inasistencia por voz
                    </div>
                  } @else {
                    <div style="font-size:12px;color:var(--accent);margin-top:4px">
                      <mat-icon style="font-size:14px;width:14px;height:14px;vertical-align:middle"
                        >info</mat-icon
                      >
                      Se buscará en el curso seleccionado
                    </div>
                  }
                } @else {
                  <div style="font-weight:600;color:#dc2626">Grabando… pulsa para detener</div>
                  <div
                    style="font-size:22px;font-variant-numeric:tabular-nums;color:var(--ink-soft);font-weight:700"
                  >
                    {{ voiceSeconds() }}s
                  </div>
                }
              </div>
            }

            @if (voiceState() === 'processing') {
              <div
                style="display:flex;align-items:center;gap:16px;padding:20px;background:var(--paper-deep);border-radius:12px;margin-top:8px"
              >
                <div class="spinner" style="flex-shrink:0"></div>
                <div>
                  <div style="font-weight:600;color:var(--ink-soft)">
                    Transcribiendo y analizando…
                  </div>
                  <div style="font-size:13px;color:var(--muted)">Puede tardar unos segundos</div>
                </div>
              </div>
            }

            @if (voiceState() === 'preview' && voiceResult()) {
              <div style="margin-top:8px">
                <!-- Transcripción -->
                <div
                  style="font-size:13px;color:var(--muted-strong);font-style:italic;background:var(--paper-deep);padding:10px 14px;border-radius:8px;margin-bottom:16px;line-height:1.5"
                >
                  "{{ voiceResult()!.transcription }}"
                </div>

                <!-- Resultado -->
                <div
                  style="border-left:4px solid var(--accent);background:var(--paper-deep);border-radius:0 12px 12px 0;padding:16px 20px;margin-bottom:16px"
                >
                  <div style="display:flex;flex-direction:column;gap:10px">
                    <div style="display:flex;align-items:center;gap:10px">
                      <mat-icon style="color:var(--muted);font-size:18px;width:18px;height:18px"
                        >person</mat-icon
                      >
                      <span style="font-size:15px;font-weight:600">{{
                        voiceResult()!.studentName
                      }}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px">
                      <mat-icon style="color:var(--muted);font-size:18px;width:18px;height:18px"
                        >event_busy</mat-icon
                      >
                      <span [class]="'badge-' + voiceResult()!.type" style="font-size:13px">
                        {{ voiceResult()!.type === 'F' ? 'Falta' : 'Atrasado' }}
                      </span>
                    </div>
                    <div style="display:flex;align-items:center;gap:10px">
                      <mat-icon style="color:var(--muted);font-size:18px;width:18px;height:18px"
                        >calendar_today</mat-icon
                      >
                      <span style="font-size:14px;color:var(--ink-soft)">
                        @if (voiceResult()!.dateFrom === voiceResult()!.dateTo) {
                          {{ voiceResult()!.dateFrom }}
                        } @else {
                          {{ voiceResult()!.dateFrom }} → {{ voiceResult()!.dateTo }}
                        }
                      </span>
                    </div>
                    <!-- Confianza -->
                    <div style="display:flex;flex-direction:column;gap:4px">
                      <span style="font-size:12px;color:var(--muted)">
                        Confianza: {{ voiceResult()!.confidence * 100 | number: '1.0-0' }}%
                        @if (voiceResult()!.confidence < 0.7) {
                          <mat-icon
                            style="font-size:14px;width:14px;height:14px;vertical-align:middle;color:#b45309"
                            matTooltip="Confianza baja — revisa los datos"
                            >warning</mat-icon
                          >
                        }
                      </span>
                      <div class="confidence-bar">
                        <div
                          class="confidence-bar-fill"
                          [style.width]="voiceResult()!.confidence * 100 + '%'"
                          [style.background]="
                            voiceResult()!.confidence < 0.7 ? '#f59e0b' : 'var(--accent)'
                          "
                        ></div>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Acciones -->
                <div style="display:flex;gap:10px">
                  <button mat-flat-button color="primary" (click)="confirmVoiceAbsence()">
                    <mat-icon>check</mat-icon> Confirmar
                  </button>
                  <button mat-stroked-button (click)="cancelVoice()">
                    <mat-icon>close</mat-icon> Cancelar
                  </button>
                </div>
              </div>
            }
          </div>
        </mat-tab>
      }

      <!-- TAB LISTADO -->
      <mat-tab>
        <ng-template mat-tab-label>
          <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px">list</mat-icon>
          Listado
        </ng-template>
        <div class="tab-content" style="padding:16px">
          <!-- Sub-filtros — vacíos/"Todos" por defecto, que ya equivale a ver todo -->
          <div class="filter-bar" style="flex-direction:column;align-items:stretch">
            <div class="flex flex-col items-stretch md:flex-row md:flex-wrap md:items-center gap-3">
              <div class="flex gap-3 min-w-0">
                <mat-form-field
                  appearance="outline"
                  subscriptSizing="dynamic"
                  style="flex:1;min-width:0;max-width:130px"
                >
                  <mat-label>Desde</mat-label>
                  <input matInput [matDatepicker]="pickerFrom" [(ngModel)]="dateFrom" />
                  <mat-datepicker-toggle matIconSuffix [for]="pickerFrom"></mat-datepicker-toggle>
                  <mat-datepicker #pickerFrom></mat-datepicker>
                </mat-form-field>
                <mat-form-field
                  appearance="outline"
                  subscriptSizing="dynamic"
                  style="flex:1;min-width:0;max-width:130px"
                >
                  <mat-label>Hasta</mat-label>
                  <input matInput [matDatepicker]="pickerTo" [(ngModel)]="dateTo" />
                  <mat-datepicker-toggle matIconSuffix [for]="pickerTo"></mat-datepicker-toggle>
                  <mat-datepicker #pickerTo></mat-datepicker>
                </mat-form-field>
              </div>
              <mat-form-field appearance="outline" subscriptSizing="dynamic" style="width:130px">
                <mat-label>Tipo</mat-label>
                <mat-select [(ngModel)]="filterType">
                  <mat-option value="">Todos</mat-option>
                  <mat-option value="F">Falta</mat-option>
                  <mat-option value="AT">Atrasado</mat-option>
                </mat-select>
              </mat-form-field>
              <mat-form-field
                appearance="outline"
                subscriptSizing="dynamic"
                class="md:flex-1"
                style="min-width:160px"
              >
                <mat-label>Buscar estudiante</mat-label>
                <mat-icon matPrefix style="color:var(--muted)">search</mat-icon>
                <input
                  matInput
                  [(ngModel)]="studentSearch"
                  [matAutocomplete]="studentAuto"
                  placeholder="Ej: ANDRADE"
                />
              </mat-form-field>
              <mat-autocomplete
                #studentAuto="matAutocomplete"
                [displayWith]="displayEnrollment"
                (optionSelected)="selectStudentFilter($event.option.value)"
              >
                @for (e of studentSuggestions(); track e.enrollmentId) {
                  <mat-option [value]="e">{{ e.fullName }}</mat-option>
                }
              </mat-autocomplete>
              <div class="flex gap-2 shrink-0">
                <button
                  mat-flat-button
                  color="primary"
                  (click)="applyFilters()"
                  style="white-space:nowrap"
                >
                  <mat-icon>filter_alt</mat-icon> Aplicar filtros
                </button>
                <button mat-stroked-button (click)="clearFilters()" style="white-space:nowrap">
                  Limpiar
                </button>
              </div>
            </div>
            @if (studentFilter(); as sf) {
              <div class="student-filter-chip">
                Filtrando por <strong>{{ sf.label }}</strong> · {{ sf.dateFrom }} – {{ sf.dateTo }}
                <button
                  mat-icon-button
                  (click)="clearStudentFilter()"
                  matTooltip="Quitar filtro"
                  style="width:28px;height:28px;line-height:28px;color:var(--muted)"
                >
                  <mat-icon style="font-size:18px;width:18px;height:18px;line-height:18px"
                    >close</mat-icon
                  >
                </button>
              </div>
            }
            @if (studentSearch) {
              <span style="color:var(--muted);font-size:12px;margin-top:8px"
                >{{ filteredAbsences().length }} de {{ absences().length }}</span
              >
            }
          </div>

          @if (absLoading()) {
            <div class="spinner-center">
              <div class="spinner"></div>
            </div>
          } @else if (!absences().length) {
            <div class="empty-state">
              <mat-icon style="font-size:40px;width:40px;height:40px;color:var(--border)"
                >event_available</mat-icon
              >
              <div style="margin-top:8px;color:var(--ink-soft)">
                Sin inasistencias con estos filtros
              </div>
            </div>
          } @else if (!filteredAbsences().length) {
            <div class="empty-state">
              <mat-icon style="font-size:40px;width:40px;height:40px;color:var(--border)"
                >search_off</mat-icon
              >
              <div style="margin-top:8px;color:var(--ink-soft)">
                Ningún estudiante coincide con "{{ studentSearch }}"
              </div>
            </div>
          } @else {
            <div class="data-table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Estudiante</th>
                    <th>Fecha</th>
                    <th>Tipo</th>
                    <th>Estado</th>
                    <th>Notas</th>
                    <th>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  @for (a of filteredAbsences(); track a.id) {
                    <tr
                      [attr.data-enrollment-id]="a.enrollmentId"
                      [attr.data-absence-date]="a.date"
                    >
                      <td style="font-weight:500">{{ a.studentName }}</td>
                      <td style="color:var(--muted-strong);white-space:nowrap">{{ a.date }}</td>
                      <td>
                        <span [class]="'badge-' + a.type">{{ typeLabel(a.type) }}</span>
                      </td>
                      <td>
                        @if (a.isJustified) {
                          <span class="badge-J">Justificada</span>
                        } @else {
                          <span class="badge-gray">Pendiente</span>
                        }
                      </td>
                      <td
                        style="font-size:12px;color:var(--muted-strong);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                      >
                        {{ a.notes ?? '—' }}
                      </td>
                      <td style="white-space:nowrap">
                        @if (a.whatsappLink) {
                          <button
                            mat-icon-button
                            style="color:#16a34a"
                            (click)="
                              notifyGuardian(
                                a.whatsappLink,
                                a.studentName,
                                a.date,
                                a.type,
                                a.course,
                                a.isJustified
                              )
                            "
                            matTooltip="Notificar por WhatsApp"
                          >
                            <app-whatsapp-icon [size]="20" />
                          </button>
                        }
                        <button
                          mat-icon-button
                          style="color:#b91c1c"
                          (click)="deleteAbsence(a)"
                          matTooltip="Eliminar"
                        >
                          <mat-icon>delete</mat-icon>
                        </button>
                        <button
                          mat-icon-button
                          [matMenuTriggerFor]="rowMenu"
                          matTooltip="Más acciones"
                        >
                          <mat-icon>more_vert</mat-icon>
                        </button>
                        <mat-menu #rowMenu="matMenu">
                          <button mat-menu-item (click)="openAbsenceDialog(a, 'view')">
                            <mat-icon>visibility</mat-icon> Ver
                          </button>
                          <button
                            mat-menu-item
                            [disabled]="a.isJustified"
                            (click)="openAbsenceDialog(a, 'edit')"
                          >
                            <mat-icon>edit</mat-icon> Editar
                          </button>
                        </mat-menu>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      </mat-tab>

      <!-- TAB HISTORIAL VOZ -->
      @if (isSuperAdmin()) {
        <mat-tab>
          <ng-template mat-tab-label>
            <mat-icon style="margin-right:6px;font-size:18px;width:18px;height:18px"
              >history</mat-icon
            >
            Historial
            <span class="ds-chip ds-chip--dev" style="margin-left:8px">En desarrollo</span>
          </ng-template>
          <div class="tab-content" style="padding:16px">
            @if (voiceLogsLoading()) {
              <div
                style="display:flex;align-items:center;gap:16px;padding:20px;background:var(--paper-deep);border-radius:12px"
              >
                <div class="spinner"></div>
                <div>
                  <div style="font-weight:600;color:var(--ink)">Cargando historial</div>
                  <div style="font-size:13px;color:var(--muted-strong)">
                    Recuperando registros de voz...
                  </div>
                </div>
              </div>
            } @else if (!voiceLogs().length) {
              <div class="empty-state">
                <mat-icon style="font-size:40px;width:40px;height:40px;color:var(--border)"
                  >record_voice_over</mat-icon
                >
                <p style="color:var(--ink-soft);margin-top:8px">No hay registros de voz todavía</p>
              </div>
            } @else {
              <div class="data-table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Fecha y hora</th>
                      <th>Lo que dijo</th>
                      <th>Estudiante</th>
                      <th>Tipo</th>
                      <th>Confianza</th>
                      <th>Resultado</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (log of voiceLogs(); track log.id) {
                      <tr>
                        <td style="white-space:nowrap;color:var(--muted-strong)">
                          {{ log.created_at | date: 'dd/MM/yy HH:mm' }}
                        </td>
                        <td>
                          @if (log.transcription) {
                            <mat-icon
                              style="font-size:13px;width:13px;height:13px;color:var(--accent);vertical-align:middle;margin-right:3px"
                              >format_quote</mat-icon
                            >
                            <span
                              style="font-style:italic;color:var(--muted-strong);font-size:13px"
                              >{{
                                log.transcription.length > 45
                                  ? (log.transcription | slice: 0 : 45) + '…'
                                  : log.transcription
                              }}</span
                            >
                          } @else {
                            <span style="color:var(--muted)">—</span>
                          }
                        </td>
                        <td style="font-weight:500">{{ log.student_name ?? '—' }}</td>
                        <td>
                          @if (log.absence_type) {
                            <span [class]="'badge-' + log.absence_type">{{
                              log.absence_type === 'F' ? 'Falta' : 'Atraso'
                            }}</span>
                          } @else {
                            <span style="color:var(--muted)">—</span>
                          }
                        </td>
                        <td>
                          @if (log.confidence !== null) {
                            <div style="display:flex;align-items:center;gap:6px">
                              <div class="confidence-bar" style="width:64px;max-width:64px">
                                <div
                                  class="confidence-bar-fill"
                                  [style.width.%]="(log.confidence ?? 0) * 100"
                                  [style.background]="
                                    (log.confidence ?? 0) >= 0.7 ? 'var(--accent)' : '#f59e0b'
                                  "
                                ></div>
                              </div>
                              <span style="font-size:11px;color:var(--muted-strong)"
                                >{{ ((log.confidence ?? 0) * 100).toFixed(0) }}%</span
                              >
                            </div>
                          } @else {
                            <span style="color:var(--muted)">—</span>
                          }
                        </td>
                        <td>
                          @if (log.status === 'failed') {
                            <span class="badge" style="background:#fee2e2;color:#b91c1c"
                              >Fallido</span
                            >
                          } @else if (log.confirmed === true) {
                            <span class="badge" style="background:#dcfce7;color:#15803d"
                              >Confirmado</span
                            >
                          } @else if (log.confirmed === false) {
                            <span class="badge" style="background:#f1f5f9;color:#64748b"
                              >Descartado</span
                            >
                          } @else {
                            <span class="badge" style="background:#fef9c3;color:#92400e"
                              >Pendiente</span
                            >
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </div>
        </mat-tab>
      }
    </mat-tab-group>
  `,
})
export class AbsencesComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);
  private readonly dialog = inject(MatDialog);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly academicYearContext = inject(AcademicYearContextService);
  private readonly quarterContext = inject(QuarterContextService);
  private readonly auth = inject(AuthService);

  readonly courses = signal<Course[]>([]);
  readonly enrollments = signal<Enrollment[]>([]);
  readonly absences = signal<Absence[]>([]);
  readonly photoState = signal<'idle' | 'processing' | 'preview'>('idle');
  readonly photoPreview = signal<PhotoAbsencePreview | null>(null);
  readonly photoSelected = signal<Set<number>>(new Set());
  readonly enrollLoading = signal(false);
  readonly absLoading = signal(false);
  readonly todayAbsences = signal<Absence[]>([]);
  readonly voiceState = signal<'idle' | 'recording' | 'processing' | 'preview'>('idle');
  readonly voiceResult = signal<VoiceAbsenceResult | null>(null);
  readonly voiceSeconds = signal(0);
  readonly voiceLogs = signal<VoiceLog[]>([]);
  readonly voiceLogsLoading = signal(false);

  private readonly _pendingHighlight = signal<PendingHighlight | null>(null);
  readonly studentFilter = signal<StudentFilter | null>(null);
  private readonly templateService = inject(NotificationTemplateService);

  private readonly preferences = inject(UserPreferencesService);
  readonly registerMode = this.preferences.absenceRegisterMode;
  readonly registerModes: SegmentedOption<AbsenceRegisterMode>[] = [
    { value: 'search', label: 'Buscar estudiante', icon: 'search' },
    { value: 'roster', label: 'Lista del curso', icon: 'list' },
  ];

  readonly isSuperAdmin = this.auth.isSuperAdmin;
  readonly visibleTabs = computed(() => absencesVisibleTabs(this.isSuperAdmin()));
  readonly selectedTab = signal<AbsencesTabKey>(absencesDefaultTab(this.visibleTabs()));
  readonly selectedIndex = computed(() => absencesTabIndex(this.visibleTabs(), this.selectedTab()));
  private currentVoiceJobId: string | null = null;
  private photoPollingActive = false;
  private voiceLogsLoaded = false;
  private lastAppliedQuarterId: number | null = null;
  selYear: number | null = null;
  selCourse: number | null = null;
  photoDate: Date | null = null;
  dateFrom: Date | null = null;
  dateTo: Date | null = null;
  filterType = '';
  studentSearch = '';
  manualSearch = '';
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private voiceTimer: ReturnType<typeof setInterval> | null = null;

  async ngOnInit(): Promise<void> {
    void this.preferences.load();
    const params = this.route.snapshot.queryParamMap;
    const hasUrlDates = params.has('dateFrom') || params.has('dateTo');
    if (!hasUrlDates) this.applyDefaultQuarter();

    const [courses] = await Promise.all([
      firstValueFrom(this.http.get<Course[]>('/api/courses')),
      this.templateService.ensureLoaded(),
    ]);
    this.courses.set(courses);
    this.selYear = this.academicYearContext.selected()?.id ?? null;

    // Round-trip restore: si la URL trae cualquier filtro preservable, rehidratar
    // el estado desde los params en vez de aplicar el comportamiento legacy.
    if (
      params.has('tab') ||
      params.has('course') ||
      params.has('student') ||
      params.has('dateFrom') ||
      params.has('dateTo') ||
      params.has('filterType') ||
      params.has('manualSearch') ||
      params.has('photoDate') ||
      params.has('studentId')
    ) {
      this.selectedTab.set(resolveAbsencesTab(params.get('tab'), this.visibleTabs()));
      const course = params.get('course');
      if (course) this.selCourse = Number(course);
      this.studentSearch = params.get('student') ?? '';
      const dateFrom = params.get('dateFrom');
      const dateTo = params.get('dateTo');
      if (dateFrom) this.dateFrom = new Date(dateFrom + 'T00:00:00');
      if (dateTo) this.dateTo = new Date(dateTo + 'T00:00:00');
      this.filterType = params.get('filterType') ?? '';
      const photoDate = params.get('photoDate');
      if (photoDate) this.photoDate = new Date(photoDate + 'T00:00:00');

      await this.onFiltersChange();

      this.manualSearch = params.get('manualSearch') ?? '';
      const studentId = params.get('studentId');
      const studentFrom = params.get('studentFrom');
      const studentTo = params.get('studentTo');
      if (studentId && studentFrom && studentTo) {
        const enrollment = this.enrollments().find((e) => e.enrollmentId === Number(studentId));
        const label = enrollment?.fullName ?? `Student #${studentId}`;
        this.studentFilter.set({
          enrollmentId: Number(studentId),
          label,
          dateFrom: studentFrom,
          dateTo: studentTo,
        });
      }
    } else {
      this.applyDefaultQuarter();
    }
  }

  private serializeFiltersToQueryParams(): Params {
    const p: Params = {};
    if (this.selectedTab() !== absencesDefaultTab(this.visibleTabs()))
      p['tab'] = this.selectedTab();
    if (this.selCourse !== null) p['course'] = this.selCourse;
    if (this.studentSearch) p['student'] = this.studentSearch;
    if (this.dateFrom) p['dateFrom'] = dateToDateString(this.dateFrom);
    if (this.dateTo) p['dateTo'] = dateToDateString(this.dateTo);
    if (this.filterType) p['filterType'] = this.filterType;
    if (this.manualSearch) p['manualSearch'] = this.manualSearch;
    if (this.photoDate) p['photoDate'] = dateToDateString(this.photoDate);
    const sf = this.studentFilter();
    if (sf) {
      p['studentId'] = sf.enrollmentId;
      p['studentFrom'] = sf.dateFrom;
      p['studentTo'] = sf.dateTo;
    }
    return p;
  }

  async onFiltersChange(): Promise<void> {
    this.studentFilter.set(null);
    this.manualSearch = '';
    if (this.selCourse && this.selYear) {
      this.enrollLoading.set(true);
      try {
        const data = await firstValueFrom(
          this.http.get<Enrollment[]>(
            `/api/enrollments?course_id=${this.selCourse}&academic_year_id=${this.selYear}`,
          ),
        );
        this.enrollments.set(data);
      } finally {
        this.enrollLoading.set(false);
      }
      await Promise.all([this.loadAbsences(), this.loadTodayAbsences()]);
    }
  }

  async loadTodayAbsences(): Promise<void> {
    if (!this.selCourse) {
      this.todayAbsences.set([]);
      return;
    }
    // Los badges 'Falta hoy' / 'Atraso hoy' del Manual deben reflejar SOLO la fecha
    // local de hoy, ignorando this.dateFrom/this.dateTo (que están atados al rango del
    // trimestre seleccionado en la pestaña Listado). dateToDateString(new Date()) usa
    // los componentes locales del navegador, no UTC.
    const today = dateToDateString(new Date());
    const data = await firstValueFrom(
      this.http.get<Absence[]>(
        `/api/absences?course_id=${this.selCourse}&date_from=${today}&date_to=${today}`,
      ),
    );
    this.todayAbsences.set(data);
  }

  markedToday(enrollmentId: number, type: 'F' | 'AT'): boolean {
    return this.todayAbsences().some((a) => a.enrollmentId === enrollmentId && a.type === type);
  }

  async loadAbsences(): Promise<void> {
    const params: string[] = [];
    const filter = this.studentFilter();
    if (filter) {
      params.push(`enrollment_id=${filter.enrollmentId}`);
      params.push(`date_from=${filter.dateFrom}`);
      params.push(`date_to=${filter.dateTo}`);
    } else {
      if (this.selCourse) params.push(`course_id=${this.selCourse}`);
      if (this.selYear) params.push(`academic_year_id=${this.selYear}`);
      if (this.dateFrom) params.push(`date_from=${dateToDateString(this.dateFrom)}`);
      if (this.dateTo) params.push(`date_to=${dateToDateString(this.dateTo)}`);
      if (this.filterType) params.push(`type=${this.filterType}`);
    }
    this.absLoading.set(true);
    try {
      const data = await firstValueFrom(
        this.http.get<Absence[]>(`/api/absences?${params.join('&')}`),
      );
      this.absences.set(data);
    } finally {
      this.absLoading.set(false);
    }
  }

  filteredEnrollments(): Enrollment[] {
    const q = this.manualSearch.trim().toLowerCase();
    if (!q) return this.enrollments();
    return this.enrollments().filter(
      (e) => e.fullName.toLowerCase().includes(q) || String(e.rosterNumber ?? '').includes(q),
    );
  }

  filteredAbsences(): Absence[] {
    const q = this.studentSearch.trim().toLowerCase();
    if (!q) return this.absences();
    return this.absences().filter((a) => a.studentName.toLowerCase().includes(q));
  }

  studentSuggestions(): Enrollment[] {
    const q = this.studentSearch.trim().toLowerCase();
    if (!q) return [];
    return this.enrollments()
      .filter((e) => e.fullName.toLowerCase().includes(q))
      .slice(0, 8);
  }

  displayEnrollment(e: Enrollment | string | null): string {
    if (typeof e === 'string') return e;
    return e?.fullName ?? '';
  }

  selectStudentFilter(enrollment: Enrollment): void {
    const today = dateToDateString(new Date());
    const dateFrom = this.dateFrom ? dateToDateString(this.dateFrom) : today;
    const dateTo = this.dateTo ? dateToDateString(this.dateTo) : today;
    this.studentFilter.set({
      enrollmentId: enrollment.enrollmentId,
      label: enrollment.fullName,
      dateFrom,
      dateTo,
    });
    this.studentSearch = enrollment.fullName;
    this.loadAbsences();
  }

  clearStudentFilter(): void {
    this.studentFilter.set(null);
    this.studentSearch = '';
    this.loadAbsences();
  }

  applyFilters(): void {
    this.studentFilter.set(null);
    this.loadAbsences();
  }

  clearFilters(): void {
    // 'Limpiar' es local a los sub-filtros del Listado — el dropdown de período
    // (R11) se preserva; el usuario puede re-aplicar re-seleccionando un período.
    this.studentFilter.set(null);
    this.dateFrom = null;
    this.dateTo = null;
    this.filterType = '';
    this.studentSearch = '';
    this.loadAbsences();
  }

  onQuarterChange(q: Quarter | null): void {
    if (!q || !q.startDate || !q.endDate) return; // R12 — período sin fechas completas, no-op
    if (q.id === this.lastAppliedQuarterId) return; // mismo período re-seleccionado: no toca los pickers
    this.lastAppliedQuarterId = q.id;
    this.dateFrom = dateStringToDate(q.startDate); // R2 — semilla en los pickers del Listado
    this.dateTo = dateStringToDate(q.endDate); // (sobreescribe ediciones manuales desde el último pick)
    this.voiceLogsLoaded = false; // fuerza refresh del Historial en la próxima visita
    this.onFiltersChange(); // Foto / Manual / Listado
    this.loadTodayAbsences(); // badges "marcado hoy" del Manual
    if (absencesTabOpensVoiceHistory(this.selectedTab(), this.visibleTabs())) this.loadVoiceLogs(); // Historial si está abierto
  }

  private applyDefaultQuarter(): void {
    const id = this.quarterContext.defaultQuarterId();
    if (id === null) return;
    const q = this.quarterContext.quarters().find((qq) => qq.id === id);
    if (!q || !q.startDate || !q.endDate) return;
    this.dateFrom = dateStringToDate(q.startDate);
    this.dateTo = dateStringToDate(q.endDate);
    this.lastAppliedQuarterId = q.id;
  }

  onDrop(e: DragEvent): void {
    e.preventDefault();
    const file = e.dataTransfer?.files[0];
    if (file) this.processPhoto(file);
  }

  onFileSelect(e: Event): void {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (file) this.processPhoto(file);
  }

  async processPhoto(file: File): Promise<void> {
    if (!this.selCourse || !this.selYear) {
      this.notify.warning('Selecciona un curso y año lectivo primero');
      return;
    }
    this.photoState.set('processing');
    this.photoPreview.set(null);
    this.photoSelected.set(new Set());
    this.photoPollingActive = true;
    try {
      const fd = new FormData();
      fd.append('image', file);
      fd.append('course_id', String(this.selCourse));
      fd.append('academic_year_id', String(this.selYear));
      if (this.photoDate) fd.append('date', dateToDateString(this.photoDate));

      const { jobId } = await firstValueFrom(
        this.http.post<{ jobId: string }>('/api/ai/photo-absence', fd),
      );

      const preview = await this.pollJob<PhotoAbsencePreview>(jobId, 180_000);
      if (!this.photoPollingActive) return;

      this.photoSelected.set(new Set(preview.matched.map((m) => m.enrollmentId)));
      this.photoPreview.set(preview);
      this.photoState.set('preview');
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? err?.message ?? 'No se pudo procesar la foto', {
        duration: 6000,
      });
      this.photoState.set('idle');
    } finally {
      this.photoPollingActive = false;
    }
  }

  togglePhotoItem(id: number): void {
    const s = new Set(this.photoSelected());
    if (s.has(id)) s.delete(id);
    else s.add(id);
    this.photoSelected.set(s);
  }

  async confirmPhotoAbsences(): Promise<void> {
    const preview = this.photoPreview();
    if (!preview) return;
    const toConfirm = preview.matched.filter((m) => this.photoSelected().has(m.enrollmentId));
    if (!toConfirm.length) {
      this.notify.warning('Selecciona al menos una inasistencia');
      return;
    }
    try {
      let created = 0,
        skipped = 0;
      const conflicts: {
        date: string;
        existingType: 'F' | 'AT';
        enrollmentId: number;
        studentName: string;
      }[] = [];
      let idempotents = 0;
      const createdDates: string[] = [];
      for (const item of toConfirm) {
        const r = await firstValueFrom(
          this.http.post<AbsenceSaveResponse>('/api/absences', {
            enrollmentId: item.enrollmentId,
            type: item.type,
            dateFrom: item.date,
            dateTo: item.date,
          }),
        );
        created += r.created;
        skipped += r.skipped;
        const partition = this.partitionSkipped(r);
        for (const c of partition.conflicts) {
          conflicts.push({ ...c, enrollmentId: item.enrollmentId, studentName: item.studentName });
        }
        idempotents += partition.idempotents;
        const skippedSet = new Set((r.skippedDetails ?? []).map((s) => s.date));
        const dates = this.businessDaysBetween(item.date, item.date).filter(
          (d) => !skippedSet.has(d),
        );
        createdDates.push(...dates);
      }
      if (conflicts.length === 0) {
        const msg =
          skipped > 0
            ? `${created} registro(s) creado(s), ${skipped} ya existían`
            : `${created} registro(s) creado(s)`;
        this.notify.success(msg);
      } else {
        const first = toConfirm[0];
        const whatsappLink: string | null = null;
        const fullName = first.studentName;
        const course = '';
        const type = first.type;
        const dateLabel = (() => {
          if (!createdDates.length) return '';
          const lo = createdDates[0];
          const hi = createdDates[createdDates.length - 1];
          return lo === hi ? lo : `${lo} al ${hi}`;
        })();
        await this.router.navigate([], {
          relativeTo: this.route,
          queryParams: this.serializeFiltersToQueryParams(),
          replaceUrl: true,
        });
        const returnTo = this.router.url;
        const dialogRef = this.dialog.open(AbsenceSaveResultDialogComponent, {
          width: '480px',
          data: {
            created,
            createdDates,
            conflicts: conflicts.map(({ date, existingType, enrollmentId }) => ({
              date,
              existingType,
              enrollmentId,
            })),
            idempotents,
            whatsappLink,
            fullName,
            dateLabel,
            type,
            course,
            returnTo,
            onWhatsapp: () => {
              dialogRef.close();
            },
          },
        });
        const grouped = new Map<number, { dates: string[]; studentName: string }>();
        for (const c of conflicts) {
          const entry = grouped.get(c.enrollmentId) ?? { dates: [], studentName: c.studentName };
          entry.dates.push(c.date);
          grouped.set(c.enrollmentId, entry);
        }
        const [firstEnrollmentId, firstEntry] = grouped.entries().next().value as [
          number,
          { dates: string[]; studentName: string },
        ];
        this._pendingHighlight.set({
          enrollmentId: firstEnrollmentId,
          studentName: firstEntry.studentName,
          dates: firstEntry.dates,
        });
        dialogRef.afterClosed().subscribe(() => {
          this.applyHighlight();
        });
      }
      this.photoState.set('idle');
      this.photoPreview.set(null);
      await Promise.all([this.loadTodayAbsences(), this.loadAbsences()]);
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'No se pudo guardar');
    }
  }

  cancelPhoto(): void {
    this.photoPollingActive = false;
    this.photoState.set('idle');
    this.photoPreview.set(null);
  }

  typeLabel(type: 'F' | 'AT'): string {
    return type === 'F' ? 'Falta' : 'Atrasado';
  }

  openRangeForm(enrollment: Enrollment, type: 'F' | 'AT'): void {
    this.dialog
      .open(AbsenceRangeDialogComponent, {
        width: '420px',
        data: { fullName: enrollment.fullName, type },
      })
      .afterClosed()
      .subscribe((result?: AbsenceRangeDialogResult) => {
        if (result) this.saveAbsenceRange(enrollment, type, result);
      });
  }

  private async saveAbsenceRange(
    enrollment: Enrollment,
    type: 'F' | 'AT',
    f: AbsenceRangeDialogResult,
  ): Promise<void> {
    try {
      const result = await firstValueFrom(
        this.http.post<AbsenceSaveResponse>('/api/absences', {
          enrollmentId: enrollment.enrollmentId,
          type,
          dateFrom: f.dateFrom,
          dateTo: f.dateTo,
          notes: f.notes || undefined,
        }),
      );
      const link = enrollment.whatsappLink;
      const dateLabel = f.dateFrom === f.dateTo ? f.dateFrom : `${f.dateFrom} al ${f.dateTo}`;
      const partition = this.partitionSkipped(result);
      if (partition.conflicts.length === 0) {
        const msg =
          result.skipped > 0
            ? `${result.created} registro(s) creado(s), ${result.skipped} ya existían`
            : `${result.created} registro(s) creado(s)`;
        this.notify.success(msg, {
          duration: 10000,
          actionLabel: link ? 'Enviar WhatsApp' : undefined,
          actionIcon: 'whatsapp',
          onAction: link
            ? () =>
                this.notifyGuardian(link, enrollment.fullName, dateLabel, type, enrollment.course)
            : undefined,
        });
      } else {
        await this.openSaveConflicts(enrollment, type, f.dateFrom, f.dateTo, result);
      }
      await Promise.all([this.loadTodayAbsences(), this.loadAbsences()]);
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'No se pudo guardar');
    }
  }

  // The conflict dialog of a save: the roster range dialog and the search
  // panel of Buscar open the same one.
  private async openSaveConflicts(
    enrollment: Enrollment,
    type: 'F' | 'AT',
    dateFrom: string,
    dateTo: string,
    result: AbsenceSaveResponse,
  ): Promise<void> {
    const link = enrollment.whatsappLink;
    const dateLabel = dateFrom === dateTo ? dateFrom : `${dateFrom} al ${dateTo}`;
    const partition = this.partitionSkipped(result);
    const skippedDateSet = new Set((result.skippedDetails ?? []).map((s) => s.date));
    const createdDates = this.businessDaysBetween(dateFrom, dateTo).filter(
      (d) => !skippedDateSet.has(d),
    );
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.serializeFiltersToQueryParams(),
      replaceUrl: true,
    });
    const returnTo = this.router.url;
    const dialogRef = this.dialog.open(AbsenceSaveResultDialogComponent, {
      width: '480px',
      data: {
        created: result.created,
        createdDates,
        conflicts: partition.conflicts.map((c) => ({
          ...c,
          enrollmentId: enrollment.enrollmentId,
        })),
        idempotents: partition.idempotents,
        whatsappLink: link,
        fullName: enrollment.fullName,
        dateLabel,
        type,
        course: enrollment.course,
        returnTo,
        onWhatsapp: () => {
          if (link)
            this.notifyGuardian(link, enrollment.fullName, dateLabel, type, enrollment.course);
        },
      },
    });
    this._pendingHighlight.set({
      enrollmentId: enrollment.enrollmentId,
      studentName: enrollment.fullName,
      dates: partition.conflicts.map((c) => c.date),
    });
    dialogRef.afterClosed().subscribe(() => {
      this.applyHighlight();
    });
  }

  onRegisterModeChange(mode: AbsenceRegisterMode | null): void {
    if (mode) void this.preferences.setAbsenceRegisterMode(mode);
  }

  onSearchConflict(event: {
    enrollment: Enrollment;
    type: 'F' | 'AT';
    date: string;
    result: AbsenceSaveResponse;
  }): void {
    void this.openSaveConflicts(event.enrollment, event.type, event.date, event.date, event.result);
  }

  onSearchChanged(): void {
    void this.loadTodayAbsences();
    if (this.selCourse) void this.loadAbsences();
  }

  async notifyGuardian(
    whatsappLink: string,
    studentName: string,
    date: string,
    type: 'F' | 'AT',
    course: string,
    isJustified?: boolean,
  ): Promise<void> {
    if (isJustified) {
      // Ya justificada: abrir el chat vacío, igual que en el listado de estudiantes —
      // no tiene sentido mandar el mensaje con el formato de falta pendiente.
      window.open(whatsappLink, '_blank');
      return;
    }
    const vars = {
      nombre: studentName,
      fecha: date,
      tipo: type === 'F' ? 'una falta' : 'un atraso',
      curso: course,
    };
    const toUrl = (message: string) => `${whatsappLink}?text=${encodeURIComponent(message)}`;
    if (this.templateService.hasTemplate('absences')) {
      window.open(toUrl(this.templateService.renderTemplate('absences', vars)), '_blank');
      return;
    }
    // window.open after an await falls outside the click gesture and gets popup-blocked:
    // reserve the tab synchronously, then navigate it once the catalog retry settles.
    const reserved = window.open('', '_blank');
    await this.templateService.ensureLoaded();
    const url = toUrl(this.templateService.renderTemplate('absences', vars));
    if (reserved) reserved.location.href = url;
    else window.open(url, '_blank');
  }

  openManualAdd(name: string): void {
    this.notify.info(`Busca "${name}" en la pestaña Registrar`);
  }

  openAbsenceDialog(a: Absence, mode: 'view' | 'edit'): void {
    this.dialog
      .open(AbsenceDialogComponent, {
        width: '420px',
        data: { absence: a, mode },
      })
      .afterClosed()
      .subscribe(async (saved) => {
        if (saved) await this.loadAbsences();
      });
  }

  deleteAbsence(a: Absence): void {
    const message = a.isJustified
      ? 'Esta falta ya está justificada. Si la eliminas, también se quitará de esa justificación (y la justificación se eliminará si no le queda ninguna otra falta). Esta acción no se puede deshacer.'
      : '¿Eliminar esta inasistencia? Esta acción no se puede deshacer.';
    this.dialog
      .open(ConfirmDialogComponent, {
        width: '420px',
        data: { title: 'Eliminar inasistencia', message },
      })
      .afterClosed()
      .subscribe(async (ok) => {
        if (!ok) return;
        await firstValueFrom(this.http.delete(`/api/absences/${a.id}`));
        await Promise.all([this.loadAbsences(), this.loadTodayAbsences()]);
      });
  }

  async startRecording(): Promise<void> {
    if (!this.selCourse || !this.selYear) {
      this.notify.error('Selecciona un curso antes de grabar', { duration: 4000 });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.audioChunks = [];
      this.mediaRecorder = new MediaRecorder(stream);
      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.audioChunks.push(e.data);
      };
      this.mediaRecorder.start(250);
      this.voiceSeconds.set(0);
      this.voiceState.set('recording');
      this.voiceTimer = setInterval(() => this.voiceSeconds.update((s) => s + 1), 1000);
    } catch {
      this.notify.error('No se pudo acceder al micrófono');
    }
  }

  stopRecording(): void {
    if (!this.mediaRecorder) return;
    if (this.voiceTimer) {
      clearInterval(this.voiceTimer);
      this.voiceTimer = null;
    }
    this.mediaRecorder.onstop = () => {
      const blob = new Blob(this.audioChunks, {
        type: this.mediaRecorder!.mimeType || 'audio/webm',
      });
      this.mediaRecorder!.stream.getTracks().forEach((t) => t.stop());
      this.mediaRecorder = null;
      this.sendVoice(blob);
    };
    this.mediaRecorder.stop();
    this.voiceState.set('processing');
  }

  private async sendVoice(blob: Blob): Promise<void> {
    try {
      const fd = new FormData();
      fd.append('audio', blob, 'audio.webm');
      if (this.selCourse) fd.append('course_id', String(this.selCourse));
      if (this.selYear) fd.append('academic_year_id', String(this.selYear));

      const { jobId } = await firstValueFrom(
        this.http.post<{ jobId: string }>('/api/ai/voice-absence', fd),
      );
      this.currentVoiceJobId = jobId;

      const result = await this.pollJob<VoiceAbsenceResult>(jobId);
      this.voiceResult.set(result);
      this.voiceState.set('preview');
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? err?.message ?? 'No se pudo interpretar el audio', {
        duration: 6000,
      });
      this.voiceState.set('idle');
    }
  }

  private pollJob<T>(jobId: string, timeoutMs = 30_000): Promise<T> {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const tick = async () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error('Tiempo de espera agotado. Intenta de nuevo.'));
          return;
        }
        try {
          const resp = await firstValueFrom(
            this.http.get<{ status: string; result?: T; error?: string }>(`/api/jobs/${jobId}`),
          );
          if (resp.status === 'completed' && resp.result) {
            resolve(resp.result);
            return;
          }
          if (resp.status === 'failed') {
            reject(new Error(resp.error ?? 'El procesamiento falló'));
            return;
          }
          setTimeout(tick, 1500);
        } catch (err) {
          reject(err);
        }
      };
      setTimeout(tick, 1500);
    });
  }

  async confirmVoiceAbsence(): Promise<void> {
    const r = this.voiceResult();
    if (!r) return;
    try {
      const result = await firstValueFrom(
        this.http.post<AbsenceSaveResponse>('/api/absences', {
          enrollmentId: r.enrollmentId,
          type: r.type,
          dateFrom: r.dateFrom,
          dateTo: r.dateTo,
        }),
      );
      const partition = this.partitionSkipped(result);
      if (partition.conflicts.length === 0) {
        const msg =
          result.skipped > 0
            ? `${result.created} registro(s) creado(s), ${result.skipped} ya existían`
            : `${result.created} registro(s) creado(s)`;
        this.notify.success(msg);
      } else {
        const skippedDateSet = new Set((result.skippedDetails ?? []).map((s) => s.date));
        const createdDates = this.businessDaysBetween(r.dateFrom, r.dateTo).filter(
          (d) => !skippedDateSet.has(d),
        );
        const dateLabel = r.dateFrom === r.dateTo ? r.dateFrom : `${r.dateFrom} al ${r.dateTo}`;
        await this.router.navigate([], {
          relativeTo: this.route,
          queryParams: this.serializeFiltersToQueryParams(),
          replaceUrl: true,
        });
        const returnTo = this.router.url;
        const dialogRef = this.dialog.open(AbsenceSaveResultDialogComponent, {
          width: '480px',
          data: {
            created: result.created,
            createdDates,
            conflicts: partition.conflicts.map((c) => ({ ...c, enrollmentId: r.enrollmentId })),
            idempotents: partition.idempotents,
            whatsappLink: null,
            fullName: r.studentName,
            dateLabel,
            type: r.type,
            course: '',
            returnTo,
            onWhatsapp: () => {
              dialogRef.close();
            },
          },
        });
        this._pendingHighlight.set({
          enrollmentId: r.enrollmentId,
          studentName: r.studentName,
          dates: partition.conflicts.map((c) => c.date),
        });
        dialogRef.afterClosed().subscribe(() => {
          this.applyHighlight();
        });
      }
      if (this.currentVoiceJobId) {
        this.http
          .patch(`/api/jobs/${this.currentVoiceJobId}/confirm`, { confirmed: true })
          .subscribe();
        this.currentVoiceJobId = null;
        this.voiceLogsLoaded = false;
      }
      this.voiceState.set('idle');
      this.voiceResult.set(null);
      await Promise.all([this.loadTodayAbsences(), this.loadAbsences()]);
    } catch (err: any) {
      this.notify.error(err?.error?.error ?? 'No se pudo guardar');
    }
  }

  cancelVoice(): void {
    if (this.currentVoiceJobId) {
      this.http
        .patch(`/api/jobs/${this.currentVoiceJobId}/confirm`, { confirmed: false })
        .subscribe();
      this.currentVoiceJobId = null;
      this.voiceLogsLoaded = false;
    }
    this.voiceState.set('idle');
    this.voiceResult.set(null);
  }

  onTabChange(index: number): void {
    const tab = absencesTabAt(this.visibleTabs(), index);
    this.selectedTab.set(tab);
    if (absencesTabOpensVoiceHistory(tab, this.visibleTabs())) this.loadVoiceLogs();
  }

  loadVoiceLogs(): void {
    if (!absencesTabOpensVoiceHistory(this.selectedTab(), this.visibleTabs())) return;
    if (this.voiceLogsLoaded) return;
    this.voiceLogsLoading.set(true);
    this.http.get<{ data: VoiceLog[] }>('/api/jobs/voice-logs').subscribe({
      next: (r) => {
        this.voiceLogs.set(r.data);
        this.voiceLogsLoaded = true;
      },
      error: () => {
        // The trail of logs is optional: a failure here must not break the screen.
      },
      complete: () => this.voiceLogsLoading.set(false),
    });
  }

  private partitionSkipped(response: AbsenceSaveResponse): PartitionedSkip {
    const conflicts: { date: string; existingType: 'F' | 'AT' }[] = [];
    let idempotents = 0;
    for (const entry of response.skippedDetails ?? []) {
      if (entry.conflict) conflicts.push({ date: entry.date, existingType: entry.existingType });
      else idempotents++;
    }
    return { conflicts, idempotents };
  }

  // Mirrors backend/src/services/absence.service.ts:businessDaysInRange —
  // Monday–Friday inclusive between dateFrom/dateTo (UTC).
  private businessDaysBetween(dateFrom: string, dateTo: string): string[] {
    const [fy, fm, fd] = dateFrom.split('-').map(Number);
    const [ty, tm, td] = dateTo.split('-').map(Number);
    const start = Date.UTC(fy, fm - 1, fd);
    const end = Date.UTC(ty, tm - 1, td);
    const days: string[] = [];
    for (let t = start; t <= end; t += 86400000) {
      const d = new Date(t);
      if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.push(d.toISOString().split('T')[0]);
    }
    return days;
  }

  private async applyHighlight(): Promise<void> {
    const target = this._pendingHighlight();
    if (!target) return;
    this._pendingHighlight.set(null);
    const sortedDates = [...target.dates].sort();
    this.studentFilter.set({
      enrollmentId: target.enrollmentId,
      label: target.studentName,
      dateFrom: sortedDates[0],
      dateTo: sortedDates[sortedDates.length - 1],
    });
    this.studentSearch = target.studentName;
    this.selectedTab.set('listado');
    await this.loadAbsences();
    const dates = new Set(target.dates);
    const rows = document.querySelectorAll<HTMLElement>('tr[data-enrollment-id]');
    rows.forEach((row) => {
      if (Number(row.dataset['enrollmentId']) !== target.enrollmentId) return;
      if (!dates.has(row.dataset['absenceDate'] ?? '')) return;
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.add('flash-conflict');
      const cleanup = () => {
        row.classList.remove('flash-conflict');
        row.removeEventListener('animationend', cleanup);
      };
      row.addEventListener('animationend', cleanup);
      setTimeout(cleanup, 2200);
    });
  }

  ngOnDestroy(): void {
    this.photoPollingActive = false;
    if (this.voiceTimer) clearInterval(this.voiceTimer);
    this.mediaRecorder?.stream.getTracks().forEach((t) => t.stop());
  }
}
