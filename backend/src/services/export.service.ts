import * as quarterService from './quarter.service';
import { recordEvents } from './domain-event.service';
import { AppDataSource } from '../data-source';
import { NO_CLIENT, ClientInfo } from '../middleware/client-info';
import { logger } from '../logger';

const EXCEL_URL = () => process.env.EXCEL_SERVICE_URL || 'http://excel-service:8002';

export interface Signer { name: string; title: string; label: string; }

export type ExportMode = 'quarter' | 'full_year' | 'custom';

export interface ExportRequest {
  courseIds: number[];
  academicYearId: number;
  mode: ExportMode;
  dateFrom: string | null;
  dateTo: string | null;
  quarterId: number | null;
  enrollmentIds: number[] | null;
}

const MODES: ExportMode[] = ['quarter', 'full_year', 'custom'];
const POSITIVE_INTEGER = /^[1-9]\d*$/;

function sent(query: Record<string, unknown>, key: string): string | null {
  const value = query[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

export function parseExportQuery(query: Record<string, unknown>): ExportRequest {
  const courseIdsRaw = sent(query, 'course_ids');
  const academicYearRaw = sent(query, 'academic_year_id');
  if (!courseIdsRaw || !academicYearRaw) {
    throw badRequest('course_ids y academic_year_id son requeridos');
  }

  const courseIds = courseIdsRaw.split(',').map(s => parseInt(s.trim(), 10));
  if (courseIds.some(id => isNaN(id))) {
    throw badRequest('course_ids debe ser una lista de enteros separados por coma');
  }

  const modeRaw = query.mode;
  if (typeof modeRaw !== 'string' || !MODES.includes(modeRaw as ExportMode)) {
    throw badRequest('mode debe ser quarter, full_year o custom');
  }
  const mode = modeRaw as ExportMode;

  const quarterRaw = sent(query, 'quarter_id');
  const dateFromRaw = sent(query, 'date_from');
  const dateToRaw = sent(query, 'date_to');

  let dateFrom: string | null = null;
  let dateTo: string | null = null;
  let quarterId: number | null = null;

  if (mode === 'quarter') {
    if (!quarterRaw) throw badRequest('quarter_id es requerido con mode=quarter');
    if (dateFromRaw || dateToRaw) throw badRequest('date_from y date_to no se pueden usar con mode=quarter');
    const parsed = parseInt(quarterRaw, 10);
    if (isNaN(parsed) || parsed <= 0) throw badRequest('quarter_id debe ser un entero positivo');
    quarterId = parsed;
  } else if (mode === 'full_year') {
    if (quarterRaw || dateFromRaw || dateToRaw) {
      throw badRequest('quarter_id, date_from y date_to no se pueden usar con mode=full_year');
    }
  } else {
    if (!dateFromRaw || !dateToRaw) throw badRequest('date_from y date_to son requeridos con mode=custom');
    if (quarterRaw) throw badRequest('quarter_id no se puede usar con mode=custom');
    dateFrom = dateFromRaw;
    dateTo = dateToRaw;
  }

  let enrollmentIds: number[] | null = null;
  if (Object.prototype.hasOwnProperty.call(query, 'enrollment_ids')) {
    const raw = query.enrollment_ids;
    const items = typeof raw === 'string' ? raw.split(',').map(s => s.trim()) : [];
    if (!items.length || items.some(item => !POSITIVE_INTEGER.test(item))) {
      throw badRequest('enrollment_ids debe ser una lista de enteros positivos');
    }
    enrollmentIds = items.map(item => parseInt(item, 10));
  }

  return {
    courseIds,
    academicYearId: Number(academicYearRaw),
    mode,
    dateFrom,
    dateTo,
    quarterId,
    enrollmentIds,
  };
}

export async function exportExcel(
  institutionId: number,
  request: ExportRequest,
  signers: Signer[] = [],
  actorUserId: number | null = null,
  client: ClientInfo = NO_CLIENT,
): Promise<Response> {
  const { courseIds, academicYearId, mode, dateFrom, dateTo, quarterId, enrollmentIds } = request;

  const params = new URLSearchParams();
  params.set('institution_id', String(institutionId));
  params.set('course_ids', courseIds.join(','));
  params.set('academic_year_id', String(academicYearId));
  if (signers.length) params.set('signers', JSON.stringify(signers));
  params.set('mode', mode);

  if (mode === 'quarter') {
    const quarter = await quarterService.findByIdForActiveYear(institutionId, quarterId as number);
    if (quarter.academicYearId !== academicYearId) {
      throw Object.assign(new Error('Trimestre no encontrado'), { status: 404 });
    }
    params.set('quarter_sequence', String(quarter.sequenceNumber));
    params.set('quarter_name', quarter.name);
  } else if (mode === 'custom') {
    params.set('date_from', dateFrom as string);
    params.set('date_to', dateTo as string);
  }

  if (enrollmentIds) params.set('enrollment_ids', enrollmentIds.join(','));

  const resp = await fetch(`${EXCEL_URL()}/export/excel?${params.toString()}`);
  if (!resp.ok) {
    const text = (await resp.text()).trim();
    if (resp.status >= 500 || !text) {
      logger.error({ status: resp.status, body: text }, '[export] excel-service');
      throw Object.assign(new Error('No se pudo generar el Excel'), { status: resp.status });
    }
    throw Object.assign(new Error(text), { status: resp.status });
  }

  // The event is written once the file exists, so a rejected export (a bad
  // filter, a quarter of another year, an excel-service error) never leaves
  // a trace. The filters are the ones the export used, without the signers:
  // those are not a filter of the report.
  await recordEvents(AppDataSource.manager, [{
    institutionId,
    eventType: 'ExcelExported',
    entityType: 'academic_year',
    entityId: academicYearId,
    actorUserId,
    payload: {
      before: null,
      after: null,
      filters: {
        courseIds: [...new Set(courseIds)].sort((a, b) => a - b),
        academicYearId,
        mode,
        dateFrom,
        dateTo,
        quarterId,
        enrollmentIds: enrollmentIds ? [...new Set(enrollmentIds)].sort((a, b) => a - b) : null,
      },
      ip: client.ip,
      userAgent: client.userAgent,
    },
  }]);

  return resp;
}
