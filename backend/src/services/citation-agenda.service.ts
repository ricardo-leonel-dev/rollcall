import { AppDataSource } from '../data-source';
import { getSlotMinutes, blockerSql, activeYearSql, callerAgendaSql, otherInspectorSql } from './citation-slot';
import { visibleRecordSql } from './enrollment-withdrawal';
import { assertEnrollmentInScope } from './enrollment-scope';
import { attachmentUrl, CITATION_NOTICES_SQL, CITATION_RESCHEDULED_FROM_SQL, CITATION_RESCHEDULED_TO_SQL } from './citation.service';
import type { CitationNoticeItem } from './citation.service';
import type { CitationAgendaQuery } from '../schemas/citation.schema';

export interface BusyHour {
  date: string;
  time: string;
  citationId: number | null;
}

export interface AgendaCitation {
  id: number;
  date: string;
  time: string;
  status: string;
  outcome: string | null;
  enrollmentId: number;
  studentName: string;
  courseId: number;
  courseName: string;
  academicYearId: number;
  academicYearName: string;
  guardianId: number | null;
  guardianName: string | null;
  guardianPhone: string | null;
  whatsappLink: string | null;
  severity: string | null;
  reasons: Array<{ id: number; name: string; severity: string }>;
  observations: string | null;
  attachments: Array<Record<string, unknown>>;
  createdByUserId: number | null;
  createdAt: Date;
  closedAt: Date | null;
  closedByUserId: number | null;
  notices: CitationNoticeItem[];
  rescheduledFrom: { id: number; date: string; time: string } | null;
  rescheduledTo: { id: number; date: string; time: string } | null;
  blocks: boolean;
}

// The citations of the active year in the courses the caller can access,
// both ends of the range included, ordered by date, time and id.
async function findCitations(
  institutionId: number,
  courseIds: number[] | null,
  callerId: number | null,
  query: CitationAgendaQuery,
): Promise<AgendaCitation[]> {
  const params: unknown[] = [institutionId, query.date_from, query.date_to];
  let scopeParam: string | null = null;
  if (courseIds !== null) {
    params.push(courseIds);
    scopeParam = `$${params.length}::integer[]`;
  } else if (callerId !== null) {
    params.push(callerId);
    scopeParam = `$${params.length}`;
  }

  const rows = await AppDataSource.query(
    `SELECT c.id, c.date::text AS "date", c.time::text AS "time", c.status, c.outcome,
            c.enrollment_id AS "enrollmentId", v.full_name AS "studentName",
            v.course_id AS "courseId", v.course AS "courseName",
            v.academic_year_id AS "academicYearId", v.academic_year AS "academicYearName",
            c.guardian_id AS "guardianId", g.name AS "guardianName", g.phone AS "guardianPhone",
            g.whatsapp_link AS "whatsappLink",
            c.observations,
            c.created_by_user_id AS "createdByUserId", c.created_at AS "createdAt",
            c.closed_at AS "closedAt", c.closed_by_user_id AS "closedByUserId",
            COALESCE((
              SELECT json_agg(json_build_object('id', r.id, 'name', r.name, 'severity', r.severity)
                              ORDER BY (CASE r.severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END), r.name)
                FROM citation_citation_reasons ccr
                JOIN citation_reasons r ON r.id = ccr.citation_reason_id
               WHERE ccr.citation_id = c.id
            ), '[]') AS "reasons",
            (SELECT r.severity
               FROM citation_citation_reasons ccr
               JOIN citation_reasons r ON r.id = ccr.citation_reason_id
              WHERE ccr.citation_id = c.id
              ORDER BY (CASE r.severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END), r.name
              LIMIT 1) AS "severity",
            COALESCE((
              SELECT json_agg(json_build_object(
                       'id', att.id, 'fileName', att.file_name, 'originalName', att.original_name,
                       'mimeType', att.mime_type, 'createdAt', att.created_at
                     ) ORDER BY att.created_at ASC)
                FROM citation_attachments att
               WHERE att.citation_id = c.id
            ), '[]') AS "attachments",
            ${CITATION_NOTICES_SQL} AS "notices",
            ${CITATION_RESCHEDULED_FROM_SQL} AS "rescheduledFrom",
            ${CITATION_RESCHEDULED_TO_SQL} AS "rescheduledTo",
            COALESCE(${blockerSql('c')} AND ${callerAgendaSql({
              courseIdsParam: courseIds !== null ? scopeParam : null,
              callerIdParam: courseIds === null && callerId !== null ? scopeParam : null,
            })}, FALSE) AS "blocks"
       FROM citations c
       JOIN v_enrollments_detail v ON v.enrollment_id = c.enrollment_id
       LEFT JOIN guardians g ON g.id = c.guardian_id
      WHERE c.institution_id = $1
        AND c.date >= $2 AND c.date <= $3
        AND v.academic_year_id = ${activeYearSql('c')}
        AND c.deleted_at IS NULL
        AND ${visibleRecordSql('c.enrollment_id', 'c.date')}
        ${courseIds !== null ? `AND v.course_id = ANY(${scopeParam})` : ''}
      ORDER BY c.date ASC, c.time ASC, c.id ASC`,
    params,
  );

  return rows.map((row: any) => ({
    ...row,
    attachments: row.attachments.map((attachment: any) => ({
      ...attachment,
      url: attachmentUrl(attachment.fileName),
    })),
  }));
}

// The hours the guardian of the chosen enrollment is busy at. The course of
// each citation only decides whether its id may be shown; it never leaves
// the service. Not limited to the active year.
async function findGuardianBusy(
  institutionId: number,
  courseIds: number[] | null,
  guardianId: number | null,
  query: CitationAgendaQuery,
): Promise<BusyHour[]> {
  if (guardianId === null) return [];
  const rows = await AppDataSource.query(
    `SELECT c.id, c.date::text AS "date", c.time::text AS "time", v.course_id AS "courseId"
       FROM citations c
       JOIN v_enrollments_detail v ON v.enrollment_id = c.enrollment_id
      WHERE c.institution_id = $1
        AND c.guardian_id = $2
        AND c.date >= $3 AND c.date <= $4
        AND ${blockerSql('c')}
      ORDER BY c.date ASC, c.time ASC, c.id ASC`,
    [institutionId, guardianId, query.date_from, query.date_to],
  );
  return rows.map((row: any) => toBusyHour(row, courseIds));
}

// The hours the other inspectors of the chosen enrollment's course are busy
// at. An enrollment of a non-active year is in no agenda.
async function findInspectorBusy(
  institutionId: number,
  courseIds: number[] | null,
  callerId: number | null,
  enrollment: { courseId: number; academicYearId: number },
  query: CitationAgendaQuery,
): Promise<BusyHour[]> {
  const [activeYear] = await AppDataSource.query(
    `SELECT id FROM academic_years WHERE institution_id = $1 AND is_active AND deleted_at IS NULL`,
    [institutionId],
  );
  if (!activeYear || Number(enrollment.academicYearId) !== Number(activeYear.id)) return [];

  const rows = await AppDataSource.query(
    `SELECT c.id, c.date::text AS "date", c.time::text AS "time", v.course_id AS "courseId"
       FROM citations c
       JOIN v_enrollments_detail v ON v.enrollment_id = c.enrollment_id
      WHERE c.institution_id = $1
        AND c.date >= $2 AND c.date <= $3
        AND ${blockerSql('c')}
        AND ${otherInspectorSql({ courseParam: '$4', callerIdParam: '$5' })}
      ORDER BY c.date ASC, c.time ASC, c.id ASC`,
    [institutionId, query.date_from, query.date_to, enrollment.courseId, callerId],
  );
  return rows.map((row: any) => toBusyHour(row, courseIds));
}

// The id of a citation is only shown to a caller who can see its course.
function toBusyHour(row: any, courseIds: number[] | null): BusyHour {
  return {
    date: row.date,
    time: row.time,
    citationId: courseIds === null || courseIds.includes(Number(row.courseId)) ? Number(row.id) : null,
  };
}

export async function findAgenda(
  institutionId: number,
  courseIds: number[] | null,
  callerId: number | null,
  query: CitationAgendaQuery,
): Promise<{
  slotMinutes: number;
  citations: AgendaCitation[];
  guardianBusy: BusyHour[] | null;
  inspectorBusy: BusyHour[] | null;
}> {
  const slotMinutes = await getSlotMinutes(institutionId);
  // A caller never learns whether an enrollment it cannot see exists.
  const enrollment = query.enrollment_id === undefined
    ? null
    : await assertEnrollmentInScope(institutionId, courseIds, query.enrollment_id);

  const citations = await findCitations(institutionId, courseIds, callerId, query);
  const guardianBusy = enrollment === null
    ? null
    : await findGuardianBusy(institutionId, courseIds, enrollment.guardianId, query);
  const inspectorBusy = enrollment === null
    ? null
    : await findInspectorBusy(institutionId, courseIds, callerId, enrollment, query);
  return { slotMinutes, citations, guardianBusy, inspectorBusy };
}
