import { EntityManager } from 'typeorm';
import { AppDataSource } from '../data-source';
import { notWithdrawnSql } from './enrollment-withdrawal';

export const SLOT_MINUTES = [10, 15, 20, 30, 45, 60] as const;

const INSTITUTION_NOT_FOUND = 'Institución no encontrada';

export type ConflictType = 'guardian' | 'agenda' | 'creator' | 'inspector';

const CONFLICT_MESSAGES: Record<Exclude<ConflictType, 'creator'>, string> = {
  guardian: 'Ya existe una citación pendiente para este representante en un horario cercano',
  agenda: 'Tu agenda ya tiene una citación pendiente en un horario cercano',
  inspector: 'Otro inspector de este curso ya tiene una citación pendiente en un horario cercano',
};

export interface SlotRequest {
  institutionId: number;
  courseIds: number[] | null;   // the caller's scope
  callerId: number | null;
  enrollmentId: number;         // gives the course and the year being cited
  guardianId: number;
  date: string;
  time: string;
  excludeId?: number;           // the citation being moved
  creator?: { id: number; name: string }; // who created the citation being moved, when it is not the caller
}

interface BlockerRow {
  id: number;
  date: string;
  time: string;
  courseId: number;
  studentName: string | null;
  courseName: string | null;
  guardianName: string | null;
  guardianPhone: string | null;
}

// The slot length is a column of institutions read and written with raw SQL:
// mapping it on the entity would add it to every /api/institutions answer.
export async function getSlotMinutes(institutionId: number, em: EntityManager = AppDataSource.manager): Promise<number> {
  const rows = await em.query(`SELECT citation_slot_minutes FROM institutions WHERE id = $1`, [institutionId]);
  if (rows.length === 0) {
    throw Object.assign(new Error(INSTITUTION_NOT_FOUND), { status: 404 });
  }
  return Number(rows[0].citation_slot_minutes);
}

export async function updateSlotMinutes(institutionId: number, slotMinutes: number): Promise<number> {
  const found = await AppDataSource.query(`SELECT id FROM institutions WHERE id = $1`, [institutionId]);
  if (found.length === 0) {
    throw Object.assign(new Error(INSTITUTION_NOT_FOUND), { status: 404 });
  }
  await AppDataSource.query(
    `UPDATE institutions SET citation_slot_minutes = $2, updated_at = NOW() WHERE id = $1`,
    [institutionId, slotMinutes],
  );
  return slotMinutes;
}

// A citation that still holds its slot: live, pending and of a student that
// is not withdrawn. Shared with the agenda so the check and what the agenda
// shows can never drift apart.
export const blockerSql = (alias: string) =>
  `${alias}.deleted_at IS NULL AND ${alias}.status = 'pending' AND ${notWithdrawnSql(alias, 'enrollment_id')}`;

// The institution's active year, at most one (uq_one_active_year_per_institution).
// Without one it is NULL and every comparison with it matches nothing.
export const activeYearSql = (alias: string) =>
  `(SELECT ay.id FROM academic_years ay WHERE ay.institution_id = ${alias}.institution_id AND ay.is_active AND ay.deleted_at IS NULL)`;

// Two citations clash when they start on the same date less than one slot
// apart. Date and time carry no time zone, so 23:50 and 00:05 never clash.
export const clashSql = (alias: string, dateParam: string, timeParam: string, slotParam: string) =>
  `${alias}.date = ${dateParam} AND ABS(EXTRACT(EPOCH FROM (${alias}.time - ${timeParam}::time))) < ${slotParam} * 60`;

// The caller's own agenda. A caller scoped to courses sees the citations of
// those courses; one who sees every course sees only what they created. A
// caller with no scope and no id matches nothing.
export const callerAgendaSql = (opts: { courseIdsParam: string | null; callerIdParam: string | null }) =>
  `v.academic_year_id = ${activeYearSql('c')}`
  + (opts.courseIdsParam !== null
    ? ` AND v.course_id = ANY(${opts.courseIdsParam})`
    : opts.callerIdParam !== null
      ? ` AND c.created_by_user_id = ${opts.callerIdParam}`
      : ' AND FALSE');

// Another inspector of the course being cited: a user of the institution,
// active and not deleted, assigned to that course in the active year and
// whose role can create citations. Their agenda holds the pending citations
// of the active year in any of their assigned courses, whoever created them.
// It starts from the cited course, so agendas never chain.
export const otherInspectorSql = (opts: { courseParam: string; callerIdParam: string }) =>
  `v.academic_year_id = ${activeYearSql('c')}
  AND EXISTS (
    SELECT 1
    FROM   user_courses cited
    JOIN   users u             ON u.id = cited.user_id AND u.institution_id = c.institution_id
                              AND u.is_active AND u.deleted_at IS NULL
    JOIN   role_permissions rp ON rp.role_id = u.role_id AND rp.resource = 'citaciones' AND rp.can_create
    JOIN   user_courses busy   ON busy.user_id = cited.user_id
                              AND busy.academic_year_id = cited.academic_year_id
    WHERE  cited.course_id = ${opts.courseParam} AND cited.academic_year_id = v.academic_year_id
      AND  busy.course_id = v.course_id
      AND  u.id IS DISTINCT FROM ${opts.callerIdParam})`;

// The earliest citation of the institution that holds the slot and satisfies
// `extraSql`. The guardian is a LEFT JOIN: a citation whose guardian was
// removed still holds the slot.
async function findBlocker(
  em: EntityManager,
  params: unknown[],
  extraSql: string,
  extraParams: unknown[],
): Promise<BlockerRow | null> {
  const rows = await em.query(
    `SELECT c.id, c.date::text AS "date", c.time::text AS "time",
            v.course_id AS "courseId", v.full_name AS "studentName", v.course AS "courseName",
            g.name AS "guardianName", g.phone AS "guardianPhone"
       FROM citations c
       JOIN v_enrollments_detail v ON v.enrollment_id = c.enrollment_id
       LEFT JOIN guardians g ON g.id = c.guardian_id
      WHERE c.institution_id = $1
        AND ${blockerSql('c')}
        AND ${clashSql('c', '$2', '$3', '$4')}
        AND ($5::integer IS NULL OR c.id <> $5)
        AND ${extraSql}
      ORDER BY c.time ASC, c.id ASC
      LIMIT 1`,
    [...params, ...extraParams],
  );
  return rows.length > 0 ? rows[0] : null;
}

// The citation in the way. The detail (student, guardian, phone and course)
// is only given for a course the caller can access.
function conflictOf(type: ConflictType, row: BlockerRow, courseIds: number[] | null) {
  const detail = courseIds === null || courseIds.includes(Number(row.courseId));
  return detail
    ? {
      type,
      id: Number(row.id),
      date: row.date,
      time: row.time,
      studentName: row.studentName,
      guardianName: row.guardianName,
      guardianPhone: row.guardianPhone,
      courseName: row.courseName,
    }
    : { type, id: Number(row.id), date: row.date, time: row.time };
}

// The refusal names the agenda that is busy.
function refuse(type: Exclude<ConflictType, 'creator'>, row: BlockerRow, courseIds: number[] | null): never {
  throw Object.assign(new Error(CONFLICT_MESSAGES[type]), { status: 409, conflict: conflictOf(type, row, courseIds) });
}

// The creator's agenda belongs to another user: the refusal names them.
function refuseCreator(row: BlockerRow, creator: { id: number; name: string }, courseIds: number[] | null): never {
  throw Object.assign(
    new Error(`${creator.name}, que creó esta citación, ya tiene otra pendiente en un horario cercano`),
    { status: 409, conflict: conflictOf('creator', row, courseIds) },
  );
}

// Throws the 409 when the slot is busy. The order of the lookups is the
// precedence of the answer: guardian, the caller's agenda, another inspector.
export async function assertSlotFree(em: EntityManager, slot: SlotRequest): Promise<void> {
  // One lock per institution and date, taken before the lookups: every check
  // compares citations of one institution and one date, so it covers the
  // guardian, the caller's agenda and the other inspectors'. It is
  // transaction-scoped, so the request that waited reads what the winner
  // committed. Nothing is locked after it.
  await em.query(
    `SELECT pg_advisory_xact_lock($1::int, $2::date - DATE '2000-01-01')`,
    [slot.institutionId, slot.date],
  );

  const slotMinutes = await getSlotMinutes(slot.institutionId, em);
  const params = [slot.institutionId, slot.date, slot.time, slotMinutes, slot.excludeId ?? null];

  // The guardian's agenda covers the whole institution and every year.
  const guardianRow = await findBlocker(em, params, 'c.guardian_id = $6', [slot.guardianId]);
  if (guardianRow) refuse('guardian', guardianRow, slot.courseIds);

  // A citation of a non-active year is in no agenda and blocks none.
  const [enrollment] = await em.query(
    `SELECT course_id, academic_year_id FROM enrollments WHERE id = $1`,
    [slot.enrollmentId],
  );
  if (!enrollment) return;
  const [activeYear] = await em.query(
    `SELECT id FROM academic_years WHERE institution_id = $1 AND is_active AND deleted_at IS NULL`,
    [slot.institutionId],
  );
  if (!activeYear || Number(enrollment.academic_year_id) !== Number(activeYear.id)) return;

  // The caller's agenda: the citations of the active year in the courses the
  // caller is scoped to, or the ones they created when they see every course.
  // Moving another user's citation, that user's agenda is checked instead.
  if (!(slot.creator && slot.courseIds === null)) {
    const agendaRow = await findBlocker(
      em,
      params,
      callerAgendaSql({
        courseIdsParam: slot.courseIds === null ? null : '$6::integer[]',
        callerIdParam: slot.courseIds === null && slot.callerId !== null ? '$6' : null,
      }),
      slot.courseIds !== null ? [slot.courseIds] : slot.callerId !== null ? [slot.callerId] : [],
    );
    if (agendaRow) refuse('agenda', agendaRow, slot.courseIds);
  }

  // The agenda of the one who created the citation being moved: what they
  // created in the active year, as long as they see every course. A creator
  // scoped to courses keeps an agenda of those courses, not of what they
  // created, so there is none to check here.
  if (slot.creator) {
    const creatorRow = await findBlocker(
      em,
      params,
      `${callerAgendaSql({ courseIdsParam: null, callerIdParam: '$6' })}
       AND NOT EXISTS (SELECT 1 FROM user_courses uc WHERE uc.user_id = $6 AND uc.academic_year_id = v.academic_year_id)`,
      [slot.creator.id],
    );
    if (creatorRow) refuseCreator(creatorRow, slot.creator, slot.courseIds);
  }

  const inspectorRow = await findBlocker(
    em,
    params,
    otherInspectorSql({ courseParam: '$6', callerIdParam: '$7' }),
    [Number(enrollment.course_id), slot.callerId],
  );
  if (inspectorRow) refuse('inspector', inspectorRow, slot.courseIds);
}
