import * as quarterService from './quarter.service';
import { recordEvents } from './domain-event.service';
import { AppDataSource } from '../data-source';
import { NO_CLIENT, ClientInfo } from '../middleware/client-info';
import { logger } from '../logger';
import type { ExportMode, ExportRequest } from '../schemas/export.schema';

export type { ExportMode, ExportRequest };

const EXCEL_URL = () => process.env.EXCEL_SERVICE_URL || 'http://excel-service:8002';

export interface Signer { name: string; title: string; label: string; }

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
