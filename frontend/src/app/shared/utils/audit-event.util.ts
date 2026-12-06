import type { AuditEventItem } from '../../core/models/index';

// The audit trail speaks in the names of the domain events; the school reads
// them in Spanish. The label is the first thing an administrator sees, so it
// says what happened, not what the code calls it.
export const AUDIT_EVENT_LABELS: Record<string, string> = {
  AbsenceRecorded: 'Falta registrada',
  AbsenceUpdated: 'Falta actualizada',
  AbsenceDeleted: 'Falta eliminada',
  CitationCreated: 'Citación creada',
  CitationUpdated: 'Citación actualizada',
  CitationClosed: 'Citación cerrada',
  CitationDeleted: 'Citación eliminada',
  EnrollmentCreated: 'Matrícula creada',
  EnrollmentUpdated: 'Matrícula actualizada',
  EnrollmentDeleted: 'Matrícula eliminada',
  JustificationCreated: 'Justificación creada',
  JustificationUpdated: 'Justificación actualizada',
  JustificationDeleted: 'Justificación eliminada',
  StudentWithdrawn: 'Estudiante retirado',
  StudentReinstated: 'Estudiante reincorporado',
  WithdrawalVisibilityChanged: 'Visibilidad en estadísticas cambiada',
};

export function auditEventLabel(eventType: string): string {
  return AUDIT_EVENT_LABELS[eventType] ?? 'Evento de auditoría';
}

// The payload carries the columns of the record as the API names them; these
// are the same columns in the words of the school.
export const AUDIT_FIELD_LABELS: Record<string, string> = {
  id: 'Identificador',
  enrollmentId: 'Matrícula',
  studentId: 'Estudiante',
  courseId: 'Curso',
  academicYearId: 'Año lectivo',
  guardianId: 'Representante',
  studentPhone: 'Teléfono del estudiante',
  studentEmail: 'Correo del estudiante',
  isActive: 'Matrícula activa',
  date: 'Fecha',
  type: 'Tipo',
  notes: 'Notas',
  reason: 'Motivo',
  notifiedBy: 'Notificado por',
  absenceIds: 'Faltas justificadas',
  reasonId: 'Motivo del retiro',
  reasonIds: 'Motivos',
  time: 'Hora',
  status: 'Estado',
  observations: 'Observaciones',
  withdrawalDate: 'Fecha del retiro',
  statsVisibility: 'Visibilidad en estadísticas',
  revertedAt: 'Revertido el',
};

export function auditFieldLabel(field: string): string {
  return AUDIT_FIELD_LABELS[field] ?? field;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// A moment in time: the columns the API stores as a timestamp arrive as an
// ISO string, and they are read the same way the moment of the event is.
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

export function auditValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    if (DATE_RE.test(value)) {
      return new Date(value + 'T00:00:00').toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
    if (DATETIME_RE.test(value)) return auditDateTime(value);
    return value;
  }
  if (Array.isArray(value)) {
    const parts = value.map(v => auditValue(v)).filter(v => v !== '—');
    return parts.length ? parts.join(', ') : '—';
  }
  return String(value);
}

export interface AuditChange {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export type AuditChangeKind = 'created' | 'updated' | 'deleted';

export interface AuditChangeSummary {
  kind: AuditChangeKind;
  changes: AuditChange[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

// The identity of the record is not part of the change: the event already
// says which record it is, and the dialog says which enrollment it belongs
// to. A record that changed enrollment still shows it, because there it is
// the change itself.
const IDENTITY_FIELDS = ['id', 'enrollmentId'];

// What the event changed: a creation carries the new record, a deletion the
// one that went away, and an update the fields that differ between the two
// sides. The fields nobody can read (a null that was always null) are left
// out of a creation and of a deletion, but a field that became null is a
// change and stays.
export function auditChangeSummary(payload: Record<string, unknown> | null | undefined): AuditChangeSummary {
  const before = asRecord(payload?.['before']);
  const after = asRecord(payload?.['after']);

  if (!before && !after) return { kind: 'created', changes: [] };

  if (!before) {
    return {
      kind: 'created',
      changes: Object.keys(after ?? {})
        .filter(field => !IDENTITY_FIELDS.includes(field))
        .filter(field => after![field] !== null && after![field] !== undefined)
        .map(field => ({ field, label: auditFieldLabel(field), before: null, after: auditValue(after![field]) })),
    };
  }

  if (!after) {
    return {
      kind: 'deleted',
      changes: Object.keys(before)
        .filter(field => !IDENTITY_FIELDS.includes(field))
        .filter(field => before[field] !== null && before[field] !== undefined)
        .map(field => ({ field, label: auditFieldLabel(field), before: auditValue(before[field]), after: null })),
    };
  }

  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return {
    kind: 'updated',
    changes: fields
      .filter(field => JSON.stringify(before[field] ?? null) !== JSON.stringify(after[field] ?? null))
      .map(field => ({
        field,
        label: auditFieldLabel(field),
        before: auditValue(before[field] ?? null),
        after: auditValue(after[field] ?? null),
      })),
  };
}

export function auditActorName(event: AuditEventItem): string {
  return event.actorName ?? event.actorUsername ?? 'Sistema';
}

// The moment of the event in the timezone of the browser that reads it.
export function auditDateTime(occurredAt: string): string {
  const at = new Date(occurredAt);
  if (Number.isNaN(at.getTime())) return occurredAt;
  return at.toLocaleString('es-EC', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

// The trail of one enrollment. The trail is read backwards: the cursor of
// the last page says where the next one starts, and it is left out of the
// first page, which has nothing before it.
export function auditEventsUrl(enrollmentId: number, beforeId: number | null, limit: number): string {
  const params = [`enrollment_id=${enrollmentId}`, `limit=${limit}`];
  if (beforeId !== null) params.push(`before_id=${beforeId}`);
  return `/api/audit-events?${params.join('&')}`;
}
