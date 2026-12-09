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

// The accesses to the system live outside the trail of a student: they have
// no enrollment to belong to, so they have names of their own.
export const ACCESS_EVENT_LABELS: Record<string, string> = {
  LoginSucceeded: 'Inicio de sesión exitoso',
  LoginFailed: 'Inicio de sesión fallido',
  LoginRateLimited: 'Inicio de sesión bloqueado',
};

export function auditEventLabel(eventType: string): string {
  return AUDIT_EVENT_LABELS[eventType] ?? ACCESS_EVENT_LABELS[eventType] ?? 'Evento de auditoría';
}

// Why an attempt was refused: the code of the backend said in its own words.
export const LOGIN_FAILURE_REASONS: Record<string, string> = {
  unknown_user: 'Usuario inexistente',
  inactive_user: 'Usuario inactivo',
  wrong_password: 'Contraseña incorrecta',
};

const ACCESS_EVENT_TYPES = ['LoginSucceeded', 'LoginFailed', 'LoginRateLimited'];

export interface AuditAccessDetail {
  label: 'Usuario' | 'Motivo' | 'IP' | 'Navegador';
  value: string;
}

function textOrDash(value: unknown): string {
  if (value === null || value === undefined) return '—';
  const text = String(value);
  return text ? text : '—';
}

// The reason of a blocked attempt: how many were tried, in which window, and
// over what — the pair of the address and the user, or the address alone.
function rateLimitReason(payload: Record<string, unknown>): string | null {
  const limit = Number(payload['limit']);
  const windowSeconds = Number(payload['windowSeconds']);
  if (!Number.isFinite(limit) || !Number.isFinite(windowSeconds)) return null;
  const window = windowSeconds % 60 === 0 ? `${windowSeconds / 60} min` : `${windowSeconds} s`;
  const scope = payload['scope'] === 'ip' ? 'IP' : 'usuario e IP';
  return `Bloqueado: ${limit} intentos en ${window} (${scope})`;
}

// What an access says: who was tried, why it was refused, and where it came
// from. A successful access has no reason — nothing was refused.
export function auditAccessDetails(event: AuditEventItem): AuditAccessDetail[] {
  if (!ACCESS_EVENT_TYPES.includes(event.eventType)) return [];

  const payload = event.payload ?? {};
  const attemptedName = payload['username'];
  const attempted = typeof attemptedName === 'string' && attemptedName.trim()
    ? attemptedName
    : event.actorUsername;

  const details: AuditAccessDetail[] = [{ label: 'Usuario', value: textOrDash(attempted) }];

  if (event.eventType === 'LoginFailed') {
    const reason = payload['reason'];
    if (typeof reason === 'string' && reason) {
      details.push({ label: 'Motivo', value: LOGIN_FAILURE_REASONS[reason] ?? reason });
    }
  } else if (event.eventType === 'LoginRateLimited') {
    const reason = rateLimitReason(payload);
    if (reason) details.push({ label: 'Motivo', value: reason });
  }

  details.push({ label: 'IP', value: textOrDash(payload['ip']) });
  details.push({ label: 'Navegador', value: textOrDash(payload['userAgent']) });
  return details;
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
