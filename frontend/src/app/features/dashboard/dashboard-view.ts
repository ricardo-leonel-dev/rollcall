import type {
  Absence,
  AcademicYear,
  Course,
  DashboardSummary,
  Quarter,
} from '../../core/models/index';

export type RangePreset =
  'today' | 'yesterday' | '7d' | '15d' | '30d' | 'full' | 'custom' | 'quarter';

export interface DashboardRange {
  preset: RangePreset;
  from: string | null;
  to: string | null;
  quarterId: number | null;
}

export interface RangeMenuItem {
  preset: RangePreset;
  label: string;
  quarterId: number | null;
}

export interface RangeMenuSection {
  heading: string | null;
  items: RangeMenuItem[];
}

export interface ChartDay {
  date: string;
  weekday: 'L' | 'Ma' | 'Mi' | 'J' | 'V' | 'S' | 'D';
  day: number;
  absences: number;
  tardies: number;
  weekStart: boolean;
  labelled: boolean;
}

export interface CourseRow {
  course: string;
  totalAbsences: number;
  totalTardies: number;
  justifiedPercent: number | null;
  barPercent: number;
  delta: Delta | null;
}

export type StripCell = 'F' | 'AT' | 'FJ' | 'ATJ' | null;

type Summary = DashboardSummary;
type Student = Summary['topStudents'][number];
export type DashboardStudent = Student;
export type Breakdown = Student['breakdown'][number];

const MONTHS_ES = [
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

const WEEKDAYS = ['D', 'L', 'Ma', 'Mi', 'J', 'V', 'S'] as const;

const PRESET_LABELS: Record<RangePreset, string> = {
  today: 'Hoy',
  yesterday: 'Ayer',
  '7d': 'Últimos 7 días',
  '15d': 'Últimos 15 días',
  '30d': 'Últimos 30 días',
  full: 'Año completo',
  custom: 'Personalizado',
  quarter: 'Trimestre',
};

function parseDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date: string, delta: number): string {
  const parsed = parseDate(date);
  parsed.setDate(parsed.getDate() + delta);
  return formatDate(parsed);
}

function weekdayIndex(date: string): number {
  return parseDate(date).getDay();
}

function isSchoolDay(date: string): boolean {
  const index = weekdayIndex(date);
  return index >= 1 && index <= 5;
}

// Los últimos `count` días hábiles que terminan en `today` (S8: sin último día
// del rango, la franja termina hoy).
function lastSchoolDays(today: string, count: number): string[] {
  const days: string[] = [];
  for (let date = today; days.length < count; date = addDays(date, -1)) {
    if (isSchoolDay(date)) days.unshift(date);
  }
  return days;
}

function count(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function sortedDates(byDay: Summary['absencesByDay']): string[] {
  return (byDay ?? []).map((day) => day.date).sort();
}

export function greeting(now: Date, fullName: string | null, username: string | null): string {
  const hour = now.getHours();
  const salute =
    hour >= 5 && hour <= 11
      ? 'Buenos días'
      : hour >= 12 && hour <= 18
        ? 'Buenas tardes'
        : 'Buenas noches';
  const source = fullName?.trim() || username?.trim() || '';
  const name = source.split(/\s+/)[0] ?? '';
  return name ? `${salute}, ${name}` : salute;
}

export function resolvePresetRange(
  preset: RangePreset,
  today: string,
): { from: string | null; to: string | null } {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const yesterday = addDays(today, -1);
      return { from: yesterday, to: yesterday };
    }
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '15d':
      return { from: addDays(today, -14), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    default:
      return { from: null, to: null };
  }
}

export function initialRange(quarters: Quarter[], defaultQuarterId: number | null): DashboardRange {
  const quarter =
    defaultQuarterId === null ? null : (quarters.find((q) => q.id === defaultQuarterId) ?? null);
  if (quarter?.startDate && quarter.endDate) {
    return {
      preset: 'quarter',
      from: quarter.startDate,
      to: quarter.endDate,
      quarterId: quarter.id,
    };
  }
  return { preset: 'full', from: null, to: null, quarterId: null };
}

export function rangeMenuSections(quarters: Quarter[]): RangeMenuSection[] {
  const days: RangeMenuItem[] = [
    { preset: 'today', label: PRESET_LABELS.today, quarterId: null },
    { preset: 'yesterday', label: PRESET_LABELS.yesterday, quarterId: null },
    { preset: '7d', label: PRESET_LABELS['7d'], quarterId: null },
    { preset: '15d', label: PRESET_LABELS['15d'], quarterId: null },
    { preset: '30d', label: PRESET_LABELS['30d'], quarterId: null },
  ];

  const sections: RangeMenuSection[] = [{ heading: 'Días', items: days }];

  const dated = quarters.filter((q) => q.startDate && q.endDate);
  if (dated.length > 0) {
    sections.push({
      heading: 'Trimestres',
      items: dated.map((q) => ({ preset: 'quarter' as const, label: q.name, quarterId: q.id })),
    });
  }

  sections.push({
    heading: null,
    items: [{ preset: 'full', label: PRESET_LABELS.full, quarterId: null }],
  });
  sections.push({
    heading: null,
    items: [{ preset: 'custom', label: PRESET_LABELS.custom, quarterId: null }],
  });

  return sections;
}

export function rangeLabel(range: DashboardRange, quarters: Quarter[]): string {
  if (range.preset === 'quarter') {
    return quarters.find((q) => q.id === range.quarterId)?.name ?? PRESET_LABELS.quarter;
  }
  if (range.preset === 'custom') {
    return range.from && range.to
      ? capitalize(formatRangePhrase(range.from, range.to))
      : PRESET_LABELS.custom;
  }
  return PRESET_LABELS[range.preset];
}

export function formatRangePhrase(from: string, to: string): string {
  const start = parseDate(from);
  const end = parseDate(to);
  const startMonth = MONTHS_ES[start.getMonth()];
  const endMonth = MONTHS_ES[end.getMonth()];
  const startDay = start.getDate();
  const endDay = end.getDate();
  const startYear = start.getFullYear();
  const endYear = end.getFullYear();

  if (from === to) return `${startDay} de ${startMonth}`;
  if (startYear !== endYear) {
    return `del ${startDay} de ${startMonth} de ${startYear} al ${endDay} de ${endMonth} de ${endYear}`;
  }
  if (startMonth === endMonth) return `del ${startDay} al ${endDay} de ${endMonth}`;
  return `del ${startDay} de ${startMonth} al ${endDay} de ${endMonth}`;
}

function contextName(
  range: DashboardRange,
  quarters: Quarter[],
  year: AcademicYear | null,
  today: string,
): string {
  if (range.preset === 'quarter') {
    const chosen = quarters.find((q) => q.id === range.quarterId);
    if (chosen) return chosen.name;
  }
  if (range.preset === 'full') return year?.name ?? '';

  const lastDay = range.to ?? today;
  const containing = quarters.find(
    (q) => q.startDate && q.endDate && q.startDate <= lastDay && lastDay <= q.endDate,
  );
  return containing?.name ?? year?.name ?? '';
}

export function contextSubtitle(
  range: DashboardRange,
  quarters: Quarter[],
  year: AcademicYear | null,
  today: string,
): string {
  const context = contextName(range, quarters, year, today);
  const phrase =
    range.preset === 'full'
      ? 'año completo'
      : range.from && range.to
        ? formatRangePhrase(range.from, range.to)
        : null;

  if (!context) return phrase ?? '';
  if (!phrase) return context;
  return `${context} · ${phrase}`;
}

export function validateCustomRange(
  from: string | null,
  to: string | null,
): 'incomplete' | 'inverted' | 'ok' {
  if (!from || !to) return 'incomplete';
  return from > to ? 'inverted' : 'ok';
}

export function customRangeState(range: DashboardRange): 'incomplete' | 'inverted' | 'ok' {
  if (range.preset !== 'custom') return 'ok';
  return validateCustomRange(range.from, range.to);
}

export function normalizeSummary(raw: Summary): Summary {
  return {
    ...raw,
    totalAbsences: count(raw.totalAbsences),
    totalTardies: count(raw.totalTardies),
    justifiedCount: count(raw.justifiedCount),
    unjustifiedCount: count(raw.unjustifiedCount),
    justifiedPercent: count(raw.justifiedPercent),
    topStudents: (raw.topStudents ?? []).map((student) => ({
      ...student,
      rosterNumber:
        student.rosterNumber === null || student.rosterNumber === undefined
          ? null
          : count(student.rosterNumber),
      totalAbsences: count(student.totalAbsences),
      totalTardies: count(student.totalTardies),
      totalJustified: count(student.totalJustified),
    })),
    byCourse: (raw.byCourse ?? []).map((course) => ({
      ...course,
      totalAbsences: count(course.totalAbsences),
      totalTardies: count(course.totalTardies),
      justifiedAbsences: count(course.justifiedAbsences),
      justifiedTardies: count(course.justifiedTardies),
    })),
    absencesByDay: (raw.absencesByDay ?? []).map((day) => ({
      ...day,
      count: count(day.count),
      absences: count(day.absences),
      tardies: count(day.tardies),
    })),
  };
}

export function periodKpis(summary: Summary): {
  faltas: number;
  atrasos: number;
  justifiedPercent: number | null;
  justifiedFaltas: number;
} {
  const faltas = count(summary.totalAbsences);
  const justifiedFaltas = (summary.byCourse ?? []).reduce(
    (sum, course) => sum + count(course.justifiedAbsences),
    0,
  );
  return {
    faltas,
    atrasos: count(summary.totalTardies),
    justifiedFaltas,
    justifiedPercent: faltas > 0 ? Math.round((justifiedFaltas * 100) / faltas) : null,
  };
}

function rangeBounds(
  range: DashboardRange,
  year: AcademicYear | null,
  byDay: Summary['absencesByDay'],
  today: string,
): { from: string; to: string } | null {
  let from = range.from;
  let to = range.to;

  if (!from || !to) {
    if (range.preset !== 'full') return null;
    if (year?.startDate && year.endDate) {
      from = year.startDate;
      to = year.endDate;
    } else {
      const dates = sortedDates(byDay);
      if (dates.length === 0) return null;
      from = dates[0];
      to = dates[dates.length - 1];
    }
  }

  if (to > today) to = today;
  if (from > to) return null;
  return { from, to };
}

export function chartDays(
  range: DashboardRange,
  year: AcademicYear | null,
  byDay: Summary['absencesByDay'],
  today: string,
): ChartDay[] {
  const bounds = rangeBounds(range, year, byDay, today);
  if (!bounds) return [];

  const byDate = new Map((byDay ?? []).map((day) => [day.date, day]));
  const days: ChartDay[] = [];

  for (let date = bounds.from; date <= bounds.to; date = addDays(date, 1)) {
    const entry = byDate.get(date);
    const hasRecords =
      !!entry && count(entry.absences) + count(entry.tardies) + count(entry.count) > 0;
    if (!isSchoolDay(date) && !hasRecords) continue;

    days.push({
      date,
      weekday: WEEKDAYS[weekdayIndex(date)],
      day: Number(date.slice(8)),
      absences: count(entry?.absences),
      tardies: count(entry?.tardies),
      weekStart: false,
      labelled: false,
    });
  }

  days.forEach((day, index) => {
    const monday = weekdayIndex(day.date) === 1;
    day.weekStart = index > 0 && monday;
    day.labelled = days.length <= 15 || monday;
  });

  return days;
}

export function chartBarLabel(day: ChartDay): string {
  const faltas = `${day.absences} ${day.absences === 1 ? 'falta' : 'faltas'}`;
  const atrasos = `${day.tardies} ${day.tardies === 1 ? 'atraso' : 'atrasos'}`;
  return `${day.weekday} ${day.day}: ${faltas}, ${atrasos}`;
}

export function chartSummaryText(days: ChartDay[]): string {
  const faltas = days.reduce((sum, day) => sum + day.absences, 0);
  const atrasos = days.reduce((sum, day) => sum + day.tardies, 0);
  const habiles = days.filter((day) => day.weekday !== 'S' && day.weekday !== 'D').length;
  const faltasText = `${faltas} ${faltas === 1 ? 'falta' : 'faltas'}`;
  const atrasosText = `${atrasos} ${atrasos === 1 ? 'atraso' : 'atrasos'}`;
  const habilesText = `${habiles} ${habiles === 1 ? 'día hábil' : 'días hábiles'}`;
  return `${faltasText} y ${atrasosText} en ${habilesText}`;
}

export function alertStudents(summary: Summary): Summary['topStudents'] {
  return (summary.topStudents ?? []).filter((student) => count(student.totalAbsences) >= 5);
}

export function alertTitle(n: number): string {
  return n === 1
    ? '1 estudiante tiene 5 o más faltas sin justificar'
    : `${n} estudiantes tienen 5 o más faltas sin justificar`;
}

export function stripDays(
  range: DashboardRange,
  year: AcademicYear | null,
  today: string,
): string[] {
  let from = range.from;
  let to = range.to;

  if (!from || !to) {
    if (range.preset !== 'full') return [];
    if (!year?.startDate || !year.endDate) return lastSchoolDays(today, 10);
    from = year.startDate;
    to = year.endDate;
  }

  if (to > today) to = today;
  if (from > to) return [];

  const days: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (isSchoolDay(date)) days.push(date);
  }
  return days.slice(-10);
}

export function studentStrip(days: string[], breakdown: Breakdown[]): StripCell[] {
  const entries = breakdown ?? [];
  return days.map((day) => {
    const ofDay = entries.filter((entry) => entry.date === day);
    const has = (type: 'F' | 'AT', isJustified: boolean) =>
      ofDay.some((entry) => entry.type === type && entry.isJustified === isJustified);

    if (has('F', false)) return 'F';
    if (has('AT', false)) return 'AT';
    if (has('F', true)) return 'FJ';
    if (has('AT', true)) return 'ATJ';
    return null;
  });
}

export function stripLabel(cells: StripCell[]): string {
  const of = (state: Exclude<StripCell, null>) => cells.filter((cell) => cell === state).length;
  const parts: string[] = [];

  const faltas = of('F');
  if (faltas > 0) parts.push(`${faltas} ${faltas === 1 ? 'falta' : 'faltas'}`);

  const faltasJustificadas = of('FJ');
  if (faltasJustificadas > 0) {
    parts.push(
      `${faltasJustificadas} ${faltasJustificadas === 1 ? 'falta justificada' : 'faltas justificadas'}`,
    );
  }

  const atrasos = of('AT');
  if (atrasos > 0) parts.push(`${atrasos} ${atrasos === 1 ? 'atraso' : 'atrasos'}`);

  const atrasosJustificados = of('ATJ');
  if (atrasosJustificados > 0) {
    parts.push(
      `${atrasosJustificados} ${atrasosJustificados === 1 ? 'atraso justificado' : 'atrasos justificados'}`,
    );
  }

  if (parts.length === 0) return 'Sin registros en los últimos 10 días hábiles';
  return `En los últimos 10 días hábiles: ${parts.join(', ')}`;
}

export function courseRows(
  byCourse: Summary['byCourse'],
  previousByCourse: Summary['byCourse'] | null = null,
): CourseRow[] {
  const rows = (byCourse ?? []).map((course) => {
    const totalAbsences = count(course.totalAbsences);
    const justifiedAbsences = count(course.justifiedAbsences);
    const previous = previousByCourse?.find((item) => item.course === course.course);
    return {
      course: course.course,
      totalAbsences,
      totalTardies: count(course.totalTardies),
      justifiedPercent:
        totalAbsences > 0 ? Math.round((justifiedAbsences * 100) / totalAbsences) : null,
      barPercent: 0,
      delta:
        previousByCourse === null
          ? null
          : delta(course.totalAbsences, previous?.totalAbsences ?? 0),
    };
  });

  rows.sort((a, b) => {
    if (a.totalAbsences !== b.totalAbsences) return b.totalAbsences - a.totalAbsences;
    return a.course < b.course ? -1 : a.course > b.course ? 1 : 0;
  });

  const max = rows.reduce((most, row) => Math.max(most, row.totalAbsences), 0);
  return rows.map((row) => ({
    ...row,
    barPercent: max > 0 ? Math.round((row.totalAbsences * 100) / max) : 0,
  }));
}

export interface TodayChip {
  course: string;
  counts: string;
  spoken: string;
}

const WEEKDAYS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function todayHeading(today: string): string {
  const date = parseDate(today);
  return `Hoy, ${WEEKDAYS_ES[date.getDay()]} ${date.getDate()} de ${MONTHS_ES[date.getMonth()]}`;
}

interface TodayCourse {
  course: string;
  faltas: number;
  atrasos: number;
}

function coursesWithRecords(byCourse: Summary['byCourse']): TodayCourse[] {
  return (byCourse ?? [])
    .map((course) => ({
      course: course.course,
      faltas: count(course.totalAbsences),
      atrasos: count(course.totalTardies),
    }))
    .filter((row) => row.faltas + row.atrasos > 0);
}

export function todayHeadline(summary: Summary, courseName: string | null): string {
  const faltas = count(summary.totalAbsences);
  const atrasos = count(summary.totalTardies);

  if (faltas === 0 && atrasos === 0) {
    return courseName
      ? `Sin faltas ni atrasos registrados hoy en ${courseName}.`
      : 'Sin faltas ni atrasos registrados hoy.';
  }

  const parts: string[] = [];
  if (faltas > 0) parts.push(`${faltas} ${faltas === 1 ? 'falta' : 'faltas'}`);
  if (atrasos > 0) parts.push(`${atrasos} ${atrasos === 1 ? 'atraso' : 'atrasos'}`);

  const courses = coursesWithRecords(summary.byCourse).length;
  const where = courseName ?? `${courses} ${courses === 1 ? 'curso' : 'cursos'}`;
  return `${parts.join(' y ')} en ${where}`;
}

export function todayChips(byCourse: Summary['byCourse']): TodayChip[] {
  const rows = coursesWithRecords(byCourse);

  rows.sort((a, b) => {
    if (a.faltas !== b.faltas) return b.faltas - a.faltas;
    if (a.atrasos !== b.atrasos) return b.atrasos - a.atrasos;
    return a.course < b.course ? -1 : a.course > b.course ? 1 : 0;
  });

  return rows.map((row) => {
    const counts: string[] = [];
    const spoken: string[] = [];
    if (row.faltas > 0) {
      counts.push(`${row.faltas} F`);
      spoken.push(`${row.faltas} ${row.faltas === 1 ? 'falta' : 'faltas'}`);
    }
    if (row.atrasos > 0) {
      counts.push(`${row.atrasos} AT`);
      spoken.push(`${row.atrasos} ${row.atrasos === 1 ? 'atraso' : 'atrasos'}`);
    }
    return {
      course: row.course,
      counts: counts.join(', '),
      spoken: `${row.course}: ${spoken.join(', ')}`,
    };
  });
}

export function registerQueryParams(courseId: number | null): Record<string, string> {
  const params: Record<string, string> = { tab: 'manual' };
  if (courseId !== null) params['course'] = String(courseId);
  return params;
}

export function seeAllQueryParams(
  range: DashboardRange,
  courseId: number | null,
  year: AcademicYear | null,
  byDay: Summary['absencesByDay'],
): Record<string, string> {
  const params: Record<string, string> = { tab: 'listado' };
  if (courseId !== null) params['course'] = String(courseId);

  let from = range.from;
  let to = range.to;

  if (!from || !to) {
    if (range.preset === 'full') {
      if (year?.startDate && year.endDate) {
        from = year.startDate;
        to = year.endDate;
      } else {
        const dates = sortedDates(byDay);
        if (dates.length > 0) {
          from = dates[0];
          to = dates[dates.length - 1];
        }
      }
    }
  }

  if (from && to) {
    params['dateFrom'] = from;
    params['dateTo'] = to;
  }

  return params;
}

// ----- Comparación con el período anterior -----

export interface PreviousPeriod {
  from: string;
  to: string;
  schoolDays: number;
}

const DAY_PRESET_DAYS: Partial<Record<RangePreset, number>> = { '7d': 7, '15d': 15, '30d': 30 };

function isCountedSchoolDay(date: string, nonSchool: readonly string[]): boolean {
  return isSchoolDay(date) && !nonSchool.includes(date);
}

export function comparisonLookup(
  range: DashboardRange,
  today: string,
): { from: string; to: string } | null {
  if (range.preset === 'full') return null;
  if (!range.from || !range.to) return null;
  if (validateCustomRange(range.from, range.to) !== 'ok') return null;
  if (range.from > today) return null;
  const end = range.to > today ? today : range.to;
  return { from: addDays(end, -365), to: end };
}

export function previousPeriod(
  range: DashboardRange,
  today: string,
  nonSchool: readonly string[],
  lookupFrom: string,
  yearStart: string | null,
): PreviousPeriod | null {
  const from = range.from;
  const to = range.to;
  if (!from || !to) return null;
  if (validateCustomRange(from, to) !== 'ok') return null;

  const end = to > today ? today : to;
  if (from > today || from > end) return null;
  if (from < lookupFrom) return null;

  let schoolDays = 0;
  for (let date = from; date <= end; date = addDays(date, 1)) {
    if (isCountedSchoolDay(date, nonSchool)) schoolDays += 1;
  }
  if (schoolDays === 0) return null;

  let date = addDays(from, -1);
  let remaining = schoolDays;
  while (remaining > 0) {
    if (date < lookupFrom) return null;
    if (isCountedSchoolDay(date, nonSchool)) {
      remaining -= 1;
      if (remaining === 0) break;
    }
    date = addDays(date, -1);
  }

  if (yearStart !== null && date < yearStart) return null;
  return { from: date, to: addDays(from, -1), schoolDays };
}

export interface ComparisonWords {
  kpi: string;
  current: string;
  previous: string;
}

export function comparisonWords(
  range: DashboardRange,
  schoolDays: number,
  mobile: boolean,
): ComparisonWords {
  const days = DAY_PRESET_DAYS[range.preset];
  if (days) {
    return {
      kpi: mobile ? `vs. ${days} días antes` : `vs. ${days} días anteriores`,
      current: `estos ${days} días`,
      previous: `en los ${days} anteriores`,
    };
  }

  if (range.preset === 'today' || range.preset === 'yesterday') {
    return {
      kpi: 'vs. el día hábil anterior',
      current: range.preset === 'today' ? 'hoy' : 'ayer',
      previous: 'el día hábil anterior',
    };
  }

  const current = range.preset === 'quarter' ? 'en este trimestre' : 'en este período';
  if (schoolDays === 1) {
    return { kpi: 'vs. el día hábil anterior', current, previous: 'el día hábil anterior' };
  }
  return {
    kpi: mobile
      ? `vs. ${schoolDays} días hábiles antes`
      : `vs. los ${schoolDays} días hábiles anteriores`,
    current,
    previous: `en los ${schoolDays} días hábiles anteriores`,
  };
}

export interface Delta {
  direction: 'up' | 'down' | 'equal';
  text: string;
}

export function delta(current: unknown, previous: unknown): Delta {
  const difference = count(current) - count(previous);
  if (difference > 0) return { direction: 'up', text: `+${difference}` };
  if (difference < 0) return { direction: 'down', text: `−${-difference}` };
  return { direction: 'equal', text: 'Sin cambio' };
}

export interface DoubledItem {
  course: string;
  type: 'F' | 'AT';
  current: number;
  previous: number;
  title: string;
  detail: string;
}

const ABSENCE_WORDS = {
  F: { one: 'falta', many: 'faltas' },
  AT: { one: 'atraso', many: 'atrasos' },
} as const;

export function doubledItems(
  current: Summary,
  previous: Summary,
  words: ComparisonWords,
): DoubledItem[] {
  if (count(previous.totalAbsences) + count(previous.totalTardies) === 0) return [];

  const before = new Map((previous.byCourse ?? []).map((course) => [course.course, course]));
  const items: DoubledItem[] = [];

  for (const course of current.byCourse ?? []) {
    const previousCourse = before.get(course.course);
    const pairs: ['F' | 'AT', number, number][] = [
      ['F', count(course.totalAbsences), count(previousCourse?.totalAbsences)],
      ['AT', count(course.totalTardies), count(previousCourse?.totalTardies)],
    ];

    for (const [type, now, then] of pairs) {
      if (now <= 0 || now < 2 * then) continue;
      const nouns = ABSENCE_WORDS[type];
      items.push({
        course: course.course,
        type,
        current: now,
        previous: then,
        title:
          then === 0
            ? `${course.course} subió sus ${nouns.many}`
            : `${course.course} duplicó sus ${nouns.many}`,
        detail: `${now} ${now === 1 ? nouns.one : nouns.many} ${words.current}; ${
          then === 0 ? 'ninguno' : then
        } ${words.previous}`,
      });
    }
  }

  items.sort((a, b) => {
    if (a.current !== b.current) return b.current - a.current;
    if (a.course !== b.course) return a.course < b.course ? -1 : 1;
    if (a.type === b.type) return 0;
    return a.type === 'F' ? -1 : 1;
  });

  return items;
}

export function courseIdByName(courses: readonly Course[], name: string): number | null {
  const matches = courses.filter((course) => course.name === name);
  return matches.length === 1 ? (matches[0]?.id ?? null) : null;
}

// ----- Faltas sin justificar de hace más de 3 días -----

export function oldUnjustifiedCutoff(today: string): string {
  return addDays(today, -4);
}

export function longDate(date: string, today: string): string {
  const parsed = parseDate(date);
  const text = `${parsed.getDate()} de ${MONTHS_ES[parsed.getMonth()]}`;
  return parsed.getFullYear() === parseDate(today).getFullYear()
    ? text
    : `${text} de ${parsed.getFullYear()}`;
}

export interface PendingStudent {
  enrollmentId: number;
  studentName: string;
  course: string;
  count: number;
  oldest: string;
  detail: string;
}

export interface OldUnjustified {
  total: number;
  oldest: string | null;
  title: string;
  detail: string;
  students: PendingStudent[];
}

export function oldUnjustified(absences: readonly Absence[], today: string): OldUnjustified {
  const rows = absences ?? [];
  const total = rows.length;

  const byEnrollment = new Map<
    number,
    { studentName: string; course: string; count: number; oldest: string }
  >();
  let oldest: string | null = null;

  for (const row of rows) {
    if (oldest === null || row.date < oldest) oldest = row.date;
    const student = byEnrollment.get(row.enrollmentId);
    if (!student) {
      byEnrollment.set(row.enrollmentId, {
        studentName: row.studentName,
        course: row.course,
        count: 1,
        oldest: row.date,
      });
      continue;
    }
    student.count += 1;
    if (row.date < student.oldest) student.oldest = row.date;
  }

  if (total === 0 || oldest === null) {
    return { total: 0, oldest: null, title: '', detail: '', students: [] };
  }

  const students = [...byEnrollment.entries()]
    .map(([enrollmentId, student]) => ({
      enrollmentId,
      studentName: student.studentName,
      course: student.course,
      count: student.count,
      oldest: student.oldest,
      detail: `${student.course} · ${student.count} ${
        student.count === 1 ? 'falta' : 'faltas'
      } · desde el ${longDate(student.oldest, today)}`,
    }))
    .sort((a, b) => {
      if (a.oldest !== b.oldest) return a.oldest < b.oldest ? -1 : 1;
      if (a.count !== b.count) return b.count - a.count;
      if (a.studentName === b.studentName) return 0;
      return a.studentName < b.studentName ? -1 : 1;
    });

  return {
    total,
    oldest,
    title:
      total === 1
        ? '1 falta sin justificar de hace más de 3 días'
        : `${total} faltas sin justificar de hace más de 3 días`,
    detail:
      total === 1
        ? `Es del ${longDate(oldest, today)}`
        : `La más antigua es del ${longDate(oldest, today)}`,
    students,
  };
}
