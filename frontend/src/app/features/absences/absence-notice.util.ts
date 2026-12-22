// Pure helpers of the WhatsApp notice of an absence and of the "Anotadas hoy"
// list: the message variables of the absences template (with {{motivo}}), the
// normalization of the motivo, the count line and the grouping by course.
// No Angular imports on purpose: tests/absence_notice.test.mjs imports this
// file straight from its TypeScript source with Node's type stripping.

export const MOTIVO_EMPTY = 'sin motivo indicado';

export const MOTIVO_CHIPS = [
  'Cita médica',
  'Enfermedad',
  'Calamidad doméstica',
  'Transporte',
] as const;

export const MOTIVO_MAX = 120;

export interface AbsenceMessageInput {
  studentName: string;
  date: string;
  type: 'F' | 'AT';
  course: string;
  notes: string | null;
}

/** The variables of the `absences` template; `motivo` never reaches the message empty. */
export function absenceMessageVars(a: AbsenceMessageInput): {
  nombre: string;
  fecha: string;
  tipo: string;
  curso: string;
  motivo: string;
} {
  return {
    nombre: a.studentName,
    fecha: a.date,
    tipo: a.type === 'F' ? 'una falta' : 'un atraso',
    curso: a.course,
    motivo: a.notes?.trim() || MOTIVO_EMPTY,
  };
}

/** Trimmed text capped at MOTIVO_MAX, or null when nothing is left to save. */
export function normalizeMotivo(text: string): string | null {
  const trimmed = text.trim().slice(0, MOTIVO_MAX);
  return trimmed === '' ? null : trimmed;
}

/** '5 faltas y 2 atrasos' | '1 falta' | '1 atraso' | '1 falta y 1 atraso' | ''. */
export function dayCountLabel(faltas: number, atrasos: number): string {
  const parts: string[] = [];
  if (faltas > 0) parts.push(faltas === 1 ? '1 falta' : `${faltas} faltas`);
  if (atrasos > 0) parts.push(atrasos === 1 ? '1 atraso' : `${atrasos} atrasos`);
  return parts.join(' y ');
}

/** Courses in numeric-aware order, each with its rows by student name. */
export function groupByCourse<T extends { course: string; studentName: string }>(
  rows: readonly T[],
): { course: string; rows: T[] }[] {
  const byCourse = new Map<string, T[]>();
  for (const row of rows) {
    const list = byCourse.get(row.course);
    if (list) list.push(row);
    else byCourse.set(row.course, [row]);
  }
  return [...byCourse.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true }))
    .map(([course, list]) => ({
      course,
      rows: [...list].sort((a, b) => a.studentName.localeCompare(b.studentName, 'es')),
    }));
}
