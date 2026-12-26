// Pure helpers of the "Registrar" tab (feature 122): the search over the whole
// institution, the labels of the single date and of a student already marked.
// No Angular imports on purpose: tests/absence_register_search.test.mjs imports
// this file straight from its TypeScript source with Node's type stripping.

export interface AbsenceSaveResponse {
  created: number;
  skipped: number;
  skippedDetails: { date: string; existingType: 'F' | 'AT'; conflict: boolean }[];
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** Case-, accent- and spacing-insensitive form of a name. */
export function normalizeName(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Enrollments whose full name contains every word of the query, in any order.
 * Returns null while fewer than two letters are typed (nothing to list yet).
 */
export function searchEnrollments<T extends { fullName: string }>(
  list: readonly T[],
  query: string,
  limit = 8,
): { shown: T[]; total: number } | null {
  const words = normalizeName(query).split(' ').filter(Boolean);
  if (words.join('').length < 2) return null;
  const matches = list.filter((item) => {
    const name = normalizeName(item.fullName);
    return words.every((word) => name.includes(word));
  });
  matches.sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
  return { shown: matches.slice(0, limit), total: matches.length };
}

export function matchCountLabel(total: number): string {
  return total === 1 ? '1 coincidencia' : `${total} coincidencias`;
}

export type RosterMark = 'P' | 'F' | 'AT';

/**
 * '' when nothing is marked; '1 falta sin guardar'; '2 faltas y 1 atraso sin
 * guardar'; '1 atraso sin guardar'.
 */
export function unsavedMarksLabel(faltas: number, atrasos: number): string {
  const parts: string[] = [];
  if (faltas > 0) parts.push(`${faltas} ${faltas === 1 ? 'falta' : 'faltas'}`);
  if (atrasos > 0) parts.push(`${atrasos} ${atrasos === 1 ? 'atraso' : 'atrasos'}`);
  return parts.length === 0 ? '' : `${parts.join(' y ')} sin guardar`;
}

/**
 * Enrollments whose full name contains every word of the query, in any order,
 * in the order they come in. An empty query lists them all.
 */
export function filterRoster<T extends { fullName: string }>(
  list: readonly T[],
  query: string,
): T[] {
  const words = normalizeName(query).split(' ').filter(Boolean);
  if (words.length === 0) return [...list];
  return list.filter((item) => {
    const name = normalizeName(item.fullName);
    return words.every((word) => name.includes(word));
  });
}

// 'YYYY-MM-DD' is parsed as a local date, never as UTC.
function parts(date: string): { weekday: string; day: number; month: string } {
  const [year, month, day] = date.split('-').map(Number);
  const local = new Date(year, month - 1, day);
  return {
    weekday: WEEKDAYS[local.getDay()],
    day,
    month: MONTHS[local.getMonth()],
  };
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** 'Hoy, martes 8 de diciembre' | 'Lunes 7 de diciembre'. */
export function registerDateLabel(date: string, today: string): string {
  const { weekday, day, month } = parts(date);
  const text = `${capitalize(weekday)} ${day} de ${month}`;
  return date === today ? `Hoy, ${weekday} ${day} de ${month}` : text;
}

/** '7 de diciembre'. */
export function dayMonthLabel(date: string): string {
  const { day, month } = parts(date);
  return `${day} de ${month}`;
}

/** 'Falta anotada hoy' | 'Atraso anotado el 7 de diciembre'. */
export function markedLabel(type: 'F' | 'AT', date: string, today: string): string {
  const noun = type === 'F' ? 'Falta anotada' : 'Atraso anotado';
  if (date === today) return `${noun} hoy`;
  const { day, month } = parts(date);
  return `${noun} el ${day} de ${month}`;
}
