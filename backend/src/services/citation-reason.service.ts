import { IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { CitationReason } from '../entities/CitationReason';
import { CitationReasonCreate, CitationReasonUpdate } from '../schemas/citation-reason.schema';
import { visibleRecordSql } from './enrollment-withdrawal';

export interface ReasonUsageCount {
  reasonId: number;
  reasonName: string;
  count: number;
}

const repo = () => AppDataSource.getRepository(CitationReason);

async function findOwned(institutionId: number, id: number): Promise<CitationReason> {
  const r = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!r) throw Object.assign(new Error('Motivo de citación no encontrado'), { status: 404 });
  return r;
}

export async function findAll(institutionId: number, _courseIds: number[] | null) {
  return repo().find({ where: { institutionId, deletedAt: IsNull() }, order: { name: 'ASC' } });
}

// Every active reason is listed, even unused; a deleted or inactive one only
// when it was used in the year. The reasons come out in the order of findAll.
// A citation counts only when it is visible: the citations of a withdrawn
// enrollment outside the window of its withdrawal are hidden everywhere else
// (citation.service.ts, dashboard, reports), so they do not add to the counts.
export async function getUsage(
  institutionId: number,
  courseIds: number[] | null,
  academicYearId: number,
): Promise<ReasonUsageCount[]> {
  const params: unknown[] = [institutionId, academicYearId];
  const filters = ['e.academic_year_id = $2'];
  if (courseIds !== null) {
    params.push(courseIds);
    filters.push(`e.course_id = ANY($${params.length})`);
  }

  const rows = await AppDataSource.query(
    `WITH counts AS (
       SELECT ccr.citation_reason_id AS reason_id, COUNT(*)::int AS count
         FROM citation_citation_reasons ccr
         JOIN citations c ON c.id = ccr.citation_id AND c.deleted_at IS NULL
         JOIN enrollments e ON e.id = c.enrollment_id
        WHERE c.institution_id = $1
          AND ${filters.join('\n          AND ')}
          AND ${visibleRecordSql('c.enrollment_id', 'c.date')}
        GROUP BY ccr.citation_reason_id
     )
     SELECT r.id AS "reasonId", r.name AS "reasonName", COALESCE(c.count, 0) AS count
       FROM citation_reasons r
       LEFT JOIN counts c ON c.reason_id = r.id
      WHERE r.institution_id = $1
        AND ((r.deleted_at IS NULL AND r.is_active) OR c.count IS NOT NULL)
      ORDER BY r.name ASC`,
    params,
  );

  return rows.map((r: any) => ({
    reasonId: Number(r.reasonId),
    reasonName: r.reasonName,
    count: Number(r.count),
  }));
}

export async function create(institutionId: number, _courseIds: number[] | null, data: CitationReasonCreate) {
  const r = repo().create({
    institutionId,
    name: data.name,
    severity: data.severity,
    description: data.description,
    isActive: true,
  });
  return repo().save(r);
}

export async function update(institutionId: number, _courseIds: number[] | null, id: number, data: CitationReasonUpdate) {
  const r = await findOwned(institutionId, id);
  if (data.name !== undefined) r.name = data.name;
  if (data.severity !== undefined) r.severity = data.severity;
  if (data.description !== undefined) r.description = data.description;
  return repo().save(r);
}

export async function remove(institutionId: number, _courseIds: number[] | null, id: number): Promise<void> {
  await findOwned(institutionId, id);
  await repo().update({ id }, { deletedAt: new Date(), isActive: false });
}
