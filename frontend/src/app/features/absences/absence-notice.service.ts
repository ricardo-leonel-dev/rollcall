import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { NotificationTemplateService } from '../../core/services/notification-template.service';
import { absenceMessageVars } from './absence-notice.util';

export interface NoticeTarget {
  absenceId: number | null;
  whatsappLink: string;
  studentName: string;
  date: string;
  type: 'F' | 'AT';
  course: string;
  notes: string | null;
  isJustified?: boolean;
}

export interface NotifiedState {
  notifiedAt: string | null;
  notifiedByUserId: number | null;
  notifiedByName: string | null;
}

interface NotifiedResponse extends NotifiedState {
  id: number;
  notified: boolean;
}

@Injectable({ providedIn: 'root' })
export class AbsenceNoticeService {
  private readonly http = inject(HttpClient);
  private readonly templates = inject(NotificationTemplateService);

  /**
   * Opens the guardian's chat with the absences template. It never marks the
   * absence as notified. Everything that needs the click gesture runs before
   * the first await, so callers invoke it first in their click handler.
   */
  async openWhatsapp(t: NoticeTarget): Promise<void> {
    if (t.isJustified) {
      // Ya justificada: abrir el chat vacío, igual que en el listado de estudiantes —
      // no tiene sentido mandar el mensaje con el formato de falta pendiente.
      window.open(t.whatsappLink, '_blank');
      return;
    }
    const toUrl = (message: string) => `${t.whatsappLink}?text=${encodeURIComponent(message)}`;
    if (this.templates.hasTemplate('absences')) {
      window.open(
        toUrl(this.templates.renderTemplate('absences', absenceMessageVars(t))),
        '_blank',
      );
      return;
    }
    // window.open after an await falls outside the click gesture and gets popup-blocked:
    // reserve the tab synchronously, then navigate it once the catalog retry settles.
    const reserved = window.open('', '_blank');
    await this.templates.ensureLoaded();
    const url = toUrl(this.templates.renderTemplate('absences', absenceMessageVars(t)));
    if (reserved) reserved.location.href = url;
    else window.open(url, '_blank');
  }

  /** Only the request: the caller owns the optimistic state, the revert and the toast. */
  async setNotified(absenceId: number, notified: boolean): Promise<NotifiedState> {
    const answer = await firstValueFrom(
      this.http.put<NotifiedResponse>(`/api/absences/${absenceId}/notified`, { notified }),
    );
    return {
      notifiedAt: answer.notifiedAt,
      notifiedByUserId: answer.notifiedByUserId,
      notifiedByName: answer.notifiedByName,
    };
  }
}
