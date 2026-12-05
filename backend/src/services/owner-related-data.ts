import { EntityManager } from 'typeorm';

// A quarter that still carries the values it was created with — no start
// date, no end date and no description — has not been touched by anyone, so
// it is not related data of its academic year: the delete of the year takes
// it along instead of being blocked by it.
export const QUARTER_TOUCHED_SQL =
  "q.start_date IS NOT NULL OR q.end_date IS NOT NULL OR btrim(coalesce(q.description, '')) <> ''";

export type DeletableOwner = 'academicYear' | 'course';

// The kinds of related data, in the order they are reported.
export const RELATED_DATA_LABELS = {
  enrollments: 'matrículas',
  quarters: 'trimestres',
  links: 'asignaciones curso-año',
  assignments: 'asignaciones de usuarios',
} as const;

export function relatedDataMessage(owner: DeletableOwner, kinds: string[]): string {
  const subject = owner === 'academicYear' ? 'El año lectivo' : 'El curso';
  return `${subject} tiene datos relacionados (${kinds.join(', ')}): no se puede borrar`;
}

interface RelatedDataRow {
  enrollments: boolean;
  quarters?: boolean;
  links: boolean;
  assignments: boolean;
}

// Rejects (409) the delete of an academic year or a course that still has
// related data. The caller holds the owner FOR UPDATE and its live quarters
// locked: every writer of those rows locks the owner (or the quarter) before
// it writes, so nothing can be added between this check and the delete.
// The check runs as a statement after those locks, so a writer that committed
// while the delete waited is visible here.
export async function assertOwnerHasNoRelatedData(
  em: EntityManager, owner: DeletableOwner, id: number,
): Promise<void> {
  // No institution filter: the ids are global serials, and a row of any
  // institution pointing at the owner must block the delete.
  const [row] = owner === 'academicYear'
    ? await em.query(
        `SELECT EXISTS (SELECT 1 FROM enrollments WHERE academic_year_id = $1 AND deleted_at IS NULL) AS enrollments,
                EXISTS (SELECT 1 FROM quarters q WHERE q.academic_year_id = $1 AND q.deleted_at IS NULL
                          AND (${QUARTER_TOUCHED_SQL})) AS quarters,
                EXISTS (SELECT 1 FROM course_academic_years WHERE academic_year_id = $1 AND deleted_at IS NULL) AS links,
                EXISTS (SELECT 1 FROM user_courses uc JOIN users u ON u.id = uc.user_id
                         WHERE uc.academic_year_id = $1 AND u.deleted_at IS NULL) AS assignments`,
        [id],
      )
    : await em.query(
        `SELECT EXISTS (SELECT 1 FROM enrollments WHERE course_id = $1 AND deleted_at IS NULL) AS enrollments,
                EXISTS (SELECT 1 FROM course_academic_years WHERE course_id = $1 AND deleted_at IS NULL) AS links,
                EXISTS (SELECT 1 FROM user_courses uc JOIN users u ON u.id = uc.user_id
                         WHERE uc.course_id = $1 AND u.deleted_at IS NULL) AS assignments`,
        [id],
      );

  const data = row as RelatedDataRow;
  const kinds: string[] = [];
  if (data.enrollments) kinds.push(RELATED_DATA_LABELS.enrollments);
  if (data.quarters) kinds.push(RELATED_DATA_LABELS.quarters);
  if (data.links) kinds.push(RELATED_DATA_LABELS.links);
  if (data.assignments) kinds.push(RELATED_DATA_LABELS.assignments);
  if (kinds.length) throw Object.assign(new Error(relatedDataMessage(owner, kinds)), { status: 409 });
}
