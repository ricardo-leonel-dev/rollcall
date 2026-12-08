import * as quarterService from './quarter.service';
import { recordEvents } from './domain-event.service';
import { AppDataSource } from '../data-source';
import { NO_CLIENT, ClientInfo } from '../middleware/client-info';

const EXCEL_URL = () => process.env.EXCEL_SERVICE_URL || 'http://excel-service:8002';

export interface Signer { name: string; title: string; label: string; }

export async function exportExcel(
  institutionId: number,
  courseIds: number[],
  academicYearId: number,
  dateFrom: string,
  dateTo: string,
  signers: Signer[] = [],
  quarterId?: number,
  actorUserId: number | null = null,
  client: ClientInfo = NO_CLIENT,
): Promise<Response> {
  const signersParam = signers.length
    ? '&signers=' + encodeURIComponent(JSON.stringify(signers))
    : '';

  let quarterParam = '';
  if (quarterId !== undefined) {
    const quarter = await quarterService.findByIdForActiveYear(institutionId, quarterId);
    if (quarter.academicYearId !== academicYearId) {
      throw Object.assign(new Error('Trimestre no encontrado'), { status: 404 });
    }
    quarterParam = `&quarter_sequence=${quarter.sequenceNumber}&quarter_name=${encodeURIComponent(quarter.name)}`;
  }

  const url = `${EXCEL_URL()}/export/excel?institution_id=${institutionId}&course_ids=${courseIds.join(',')}&academic_year_id=${academicYearId}&date_from=${dateFrom}&date_to=${dateTo}${signersParam}${quarterParam}`;
  const resp = await fetch(url);
  if (!resp.ok) {
    const text = await resp.text();
    throw Object.assign(new Error(`Error en excel-service: ${text}`), { status: resp.status });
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
        dateFrom,
        dateTo,
        quarterId: quarterId ?? null,
      },
      ip: client.ip,
      userAgent: client.userAgent,
    },
  }]);

  return resp;
}
