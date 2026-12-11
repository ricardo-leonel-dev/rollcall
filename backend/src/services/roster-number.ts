import { AppDataSource } from '../data-source';
import { notWithdrawnSql, visibleRecordSql } from './enrollment-withdrawal';

// The roster number is the position of the student in the class list of their
// course and academic year. It is counted over the cohort — the students the
// listing shows — and not over the rows that survive the filters of the
// listing, so a listing narrowed to one course, to one student or to one
// period keeps the numbering of the whole class.
//
// The cohort is materialized on purpose: the window function has to be
// computed once, over every student of the class, before the filters of the
// listing narrow the result down.
export interface RosterCohort {
  // The parameter that holds the institution the roster belongs to.
  institutionId: string;
  // The day the students of the cohort are visible at. A listing that covers
  // a period passes the first day of the period: a record of the period is
  // only visible when its enrollment is visible at that day, so the cohort of
  // the period holds every student the listing shows. A listing without a
  // period passes the day before any withdrawal, and its cohort holds every
  // student that is not withdrawn for the whole year.
  visibleAt?: string;
  // Extra conditions on the cohort, written on the enrollment alias `m`.
  // They narrow the cohort to the classes the listing is about; the
  // numbering of a class does not depend on the other classes.
  scope?: string[];
}

// The CTE that numbers the cohort. The rows it returns are joined to the
// listing by the enrollment, so a listing reads the number of the class the
// enrollment belongs to.
export function rosterNumberCte(cohort: RosterCohort): string {
  const visibility = cohort.visibleAt
    ? visibleRecordSql('m.id', cohort.visibleAt)
    : notWithdrawnSql('m', 'id');
  const scope = (cohort.scope ?? []).map(c => `     AND ${c}`).join('\n');

  return `WITH roster_positions AS MATERIALIZED (
  SELECT m.id AS enrollment_id,
         ROW_NUMBER() OVER (
           PARTITION BY m.course_id, m.academic_year_id
           ORDER BY e.name, e.id
         )::integer AS roster_position
    FROM enrollments m
    JOIN students e ON e.id = m.student_id
   WHERE m.deleted_at IS NULL
     AND e.deleted_at IS NULL
     AND m.institution_id = ${cohort.institutionId}
${scope}
     AND ${visibility}
)`;
}

// The join that brings the number of the class to the rows of the listing.
// It is a left join so a row the cohort does not cover keeps its place in
// the listing instead of disappearing from it.
export function rosterNumberJoin(enrollmentIdExpr: string): string {
  return `LEFT JOIN roster_positions rn ON rn.enrollment_id = ${enrollmentIdExpr}`;
}

// The number of a single enrollment: the position of its student in the
// class list of the course and the academic year of the enrollment. It is
// null when the enrollment is not part of the class the cohort covers — a
// student withdrawn for the whole year keeps no place in the list.
export async function rosterNumberOf(institutionId: number, enrollmentId: number): Promise<number | null> {
  const rows = await AppDataSource.query(
    `${rosterNumberCte({
      institutionId: '$1',
      scope: [
        'm.course_id = (SELECT course_id FROM enrollments WHERE id = $2)',
        'm.academic_year_id = (SELECT academic_year_id FROM enrollments WHERE id = $2)',
      ],
    })}
     SELECT rp.roster_position
       FROM roster_positions rp
      WHERE rp.enrollment_id = $2`,
    [institutionId, enrollmentId],
  );
  return rows.length ? Number(rows[0].roster_position) : null;
}
