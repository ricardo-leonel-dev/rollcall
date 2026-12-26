import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AbsenceRegisterMode, UserPreferences } from '../models/index';
import { NotificationService } from './notification.service';

/**
 * The preferences of the logged-in user (backend `absence_register_prefs_and_notified`):
 * the register mode and the course Lista del curso remembers. Each one travels
 * alone in its own PUT.
 */
@Injectable({ providedIn: 'root' })
export class UserPreferencesService {
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);

  /** null until the read of the current visit settles. */
  private readonly _absenceRegisterMode = signal<AbsenceRegisterMode | null>(null);
  readonly absenceRegisterMode = this._absenceRegisterMode.asReadonly();

  /** null until the read settles, and when no course was remembered. */
  private readonly _absenceRegisterCourseId = signal<number | null>(null);
  readonly absenceRegisterCourseId = this._absenceRegisterCourseId.asReadonly();

  /** Bumped by every read and every choice, so a late answer never overrides a newer state. */
  private generation = 0;

  /**
   * Reads the preferences again; the screen calls it once per visit. The mode goes
   * back to null until the read settles, so the panel shows its loading line
   * instead of flashing Buscar.
   */
  async load(): Promise<void> {
    const generation = ++this.generation;
    this._absenceRegisterMode.set(null);
    this._absenceRegisterCourseId.set(null);
    let mode: AbsenceRegisterMode;
    let courseId: number | null = null;
    try {
      const prefs = await firstValueFrom(
        this.http.get<UserPreferences>('/api/auth/me/preferences'),
      );
      mode = prefs.absenceRegisterMode === 'roster' ? 'roster' : 'search';
      courseId = prefs.absenceRegisterCourseId ?? null;
    } catch {
      // A preference is not data: fall back to Buscar without a toast.
      mode = 'search';
    }
    if (generation !== this.generation) return;
    this._absenceRegisterMode.set(mode);
    this._absenceRegisterCourseId.set(courseId);
  }

  /** Switches at once and remembers it; the PUT never carries the course key. */
  async setAbsenceRegisterMode(mode: AbsenceRegisterMode): Promise<void> {
    if (this._absenceRegisterMode() === mode) return;
    this.generation++;
    this._absenceRegisterMode.set(mode);
    try {
      await firstValueFrom(
        this.http.put<UserPreferences>('/api/auth/me/preferences', {
          absenceRegisterMode: mode,
        }),
      );
    } catch {
      this.notify.error('No se pudo recordar tu elección. Se usará solo en esta visita.');
    }
  }

  /** Remembers the course of Lista del curso; the PUT carries only that key. */
  async setAbsenceRegisterCourse(id: number): Promise<void> {
    this.generation++;
    this._absenceRegisterCourseId.set(id);
    try {
      await firstValueFrom(
        this.http.put<UserPreferences>('/api/auth/me/preferences', {
          absenceRegisterCourseId: id,
        }),
      );
    } catch {
      this.notify.error('No se pudo recordar el curso. Se usará solo en esta visita.');
    }
  }
}
