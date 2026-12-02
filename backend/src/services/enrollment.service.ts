import { EntityManager, In, IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Enrollment } from '../entities/Enrollment';
import { Student } from '../entities/Student';
import { Course } from '../entities/Course';
import { AcademicYear } from '../entities/AcademicYear';
import { Guardian } from '../entities/Guardian';
import { recordEvents } from './domain-event.service';
import { notWithdrawnSql, assertEnrollmentNotWithdrawn } from './enrollment-withdrawal';
import { rosterNumberCte, rosterNumberJoin } from './roster-number';

const repo = () => AppDataSource.getRepository(Enrollment);

export const ENROLLMENT_HAS_RECORDS_MESSAGE =
  'La matrícula tiene faltas, atrasos, justificaciones, citaciones o un retiro registrados: no se puede borrar, use Retirar';
export const ENROLLMENTS_HAVE_RECORDS_MESSAGE =
  'Alguna de sus matrículas tiene faltas, atrasos, justificaciones, citaciones o un retiro registrados: no se puede borrar, retire esas matrículas';

// An enrollment has records when any absence or tardy, justification or
// citation not deleted points at it, or any withdrawal (active or reverted).
// The caller holds the enrollments locked: every record creation locks its
// enrollment first, so none can land between this check and the delete.
async function assertEnrollmentsHaveNoRecords(em: EntityManager, ids: number[], message: string): Promise<void> {
  if (!ids.length) return;
  const rows = await em.query(
    `SELECT 1 FROM enrollments e
      WHERE e.id = ANY($1)
        AND (EXISTS (SELECT 1 FROM absences a WHERE a.enrollment_id = e.id AND a.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM justifications j WHERE j.enrollment_id = e.id AND j.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM citations c WHERE c.enrollment_id = e.id AND c.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM student_withdrawals w WHERE w.enrollment_id = e.id))
      LIMIT 1`,
    [ids],
  );
  if (rows.length) throw Object.assign(new Error(message), { status: 409 });
}

// Soft-deletes enrollments the caller holds locked and found empty, with one
// EnrollmentDeleted event each on the same transaction.
async function softDeleteEnrollments(
  em: EntityManager, institutionId: number, enrollments: Enrollment[], actorUserId: number | null,
): Promise<void> {
  if (!enrollments.length) return;
  const ids = enrollments.map((e) => e.id);
  await em.update(Enrollment, { id: In(ids) }, { deletedAt: new Date(), isActive: false });
  await recordEvents(em, enrollments.map((e) => ({
    institutionId,
    eventType: 'EnrollmentDeleted' as const,
    entityType: 'enrollment',
    entityId: e.id,
    actorUserId,
    payload: { before: enrollmentSnapshot(e), after: null },
  })));
}

const OWNERS = {
  academicYear: { table: 'academic_years', column: 'academic_year_id', notFound: 'Academic year not found' },
  course: { table: 'courses', column: 'course_id', notFound: 'Course not found' },
  student: { table: 'students', column: 'student_id', notFound: 'Student not found' },
} as const;

// Locks the row of an enrollment's owner (a student, a course, an academic
// year) and rejects it (404) when it is gone: the row is read in its latest
// version under the lock. The delete of an owner takes FOR UPDATE; a new
// enrollment takes FOR SHARE, so creations don't wait for each other.
export async function lockOwner(
  em: EntityManager, owner: keyof typeof OWNERS, id: number, institutionId: number, mode: 'UPDATE' | 'SHARE',
): Promise<void> {
  const { table, notFound } = OWNERS[owner];
  const [row] = await em.query(
    `SELECT deleted_at FROM ${table} WHERE id = $1 AND institution_id = $2 FOR ${mode}`,
    [id, institutionId],
  );
  if (!row || row.deleted_at !== null) throw Object.assign(new Error(notFound), { status: 404 });
}

// Deletes the live enrollments of a student, a course or an academic year,
// for the delete of that owner. The owner's row is locked first: a new
// enrollment locks its owners before it is written, so it either lands
// before this lock (and is found below, empty, and deleted with the rest) or
// waits and then finds the owner gone. The enrollments are locked next with a
// single statement in id order, so two deletes sharing enrollments (a
// student and their course) take the locks in the same order and one waits
// for the other instead of deadlocking. Any enrollment with records rejects
// the whole delete.
export async function removeEmptyEnrollmentsOf(
  em: EntityManager,
  institutionId: number,
  owner: { studentId: number } | { courseId: number } | { academicYearId: number },
  actorUserId: number | null,
): Promise<void> {
  const [kind, value]: [keyof typeof OWNERS, number] = 'studentId' in owner ? ['student', owner.studentId]
    : 'courseId' in owner ? ['course', owner.courseId]
    : ['academicYear', owner.academicYearId];
  await lockOwner(em, kind, value, institutionId, 'UPDATE');
  const column = OWNERS[kind].column;
  const locked: Array<{ id: number }> = await em.query(
    `SELECT id FROM enrollments
      WHERE ${column} = $1 AND institution_id = $2 AND deleted_at IS NULL
      ORDER BY id FOR UPDATE`,
    [value, institutionId],
  );
  const ids = locked.map((r) => Number(r.id));
  await assertEnrollmentsHaveNoRecords(em, ids, ENROLLMENTS_HAVE_RECORDS_MESSAGE);
  const enrollments = ids.length ? await em.find(Enrollment, { where: { id: In(ids) }, order: { id: 'ASC' } }) : [];
  await softDeleteEnrollments(em, institutionId, enrollments, actorUserId);
}

async function assertOwnership(institutionId: number, courseIds: number[] | null, data: {
  studentId?: number; courseId?: number; academicYearId?: number; guardianId?: number | null;
}, em: EntityManager = AppDataSource.manager) {
  if (data.studentId !== undefined) {
    const s = await em.getRepository(Student).findOne({ where: { id: data.studentId, institutionId } });
    if (!s) throw Object.assign(new Error('Student not found'), { status: 404 });
  }
  if (data.courseId !== undefined) {
    if (courseIds !== null && !courseIds.includes(data.courseId)) {
      throw Object.assign(new Error('Course not found'), { status: 404 });
    }
    const c = await em.getRepository(Course).findOne({ where: { id: data.courseId, institutionId } });
    if (!c) throw Object.assign(new Error('Course not found'), { status: 404 });
  }
  if (data.academicYearId !== undefined) {
    const ay = await em.getRepository(AcademicYear).findOne({ where: { id: data.academicYearId, institutionId } });
    if (!ay) throw Object.assign(new Error('Academic year not found'), { status: 404 });
  }
  if (data.guardianId) {
    const g = await em.getRepository(Guardian).findOne({ where: { id: data.guardianId, institutionId } });
    if (!g) throw Object.assign(new Error('Guardian not found'), { status: 404 });
  }
}

export async function findAll(institutionId: number, courseIds: number[] | null, courseId?: number, academicYearId?: number, studentId?: number, courseIdsFilter?: number[]) {
  const conditions: string[] = ['v.institution_id = $1', notWithdrawnSql('v', 'enrollment_id')];
  const params: any[] = [institutionId];
  // The cohort is narrowed to the classes the listing is about, so a request
  // does not number every enrollment of the institution. The student is not
  // part of the scope: the number belongs to the class, so a listing
  // narrowed to one student keeps the number of that class.
  const scope: string[] = [];
  let i = 2;
  if (courseIds !== null) {
    const p = `$${i++}`;
    conditions.push(`v.course_id = ANY(${p})`);
    scope.push(`m.course_id = ANY(${p})`);
    params.push(courseIds);
  }
  if (courseId) {
    const p = `$${i++}`;
    conditions.push(`v.course_id = ${p}`);
    scope.push(`m.course_id = ${p}`);
    params.push(courseId);
  }
  if (academicYearId) {
    const p = `$${i++}`;
    conditions.push(`v.academic_year_id = ${p}`);
    scope.push(`m.academic_year_id = ${p}`);
    params.push(academicYearId);
  }
  if (studentId)      { conditions.push(`v.student_id = $${i++}`);       params.push(studentId); }
  if (courseIdsFilter && courseIdsFilter.length) {
    const p = `$${i++}`;
    conditions.push(`v.course_id = ANY(${p})`);
    scope.push(`m.course_id = ANY(${p})`);
    params.push(courseIdsFilter);
  }

  return AppDataSource.query(
    `${rosterNumberCte({ institutionId: '$1', scope })}
     SELECT
       v.enrollment_id   AS "enrollmentId",
       v.academic_year_id AS "academicYearId",
       v.academic_year   AS "academicYear",
       v.course_id       AS "courseId",
       v.course,
       v.teacher,
       v.student_id      AS "studentId",
       rn.roster_number  AS "rosterNumber",
       v.id_number       AS "idNumber",
       v.full_name       AS "fullName",
       v.gender,
       v.birth_date      AS "birthDate",
       v.age,
       v.student_phone   AS "studentPhone",
       v.student_email   AS "studentEmail",
       v.guardian_id     AS "guardianId",
       v.guardian_name   AS "guardianName",
       v.guardian_phone  AS "guardianPhone",
       v.whatsapp_link   AS "whatsappLink",
       v.guardian_email  AS "guardianEmail",
       v.guardian_id_number AS "guardianIdNumber",
       v.is_active       AS "isActive"
     FROM v_enrollments_detail v
     ${rosterNumberJoin('v.enrollment_id')}
     WHERE ${conditions.join(' AND ')}
     ORDER BY v.academic_year_id DESC, v.course, rn.roster_number, v.full_name`,
    params
  );
}

export async function findById(institutionId: number, courseIds: number[] | null, id: number) {
  const e = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!e || (courseIds !== null && !courseIds.includes(e.courseId))) {
    throw Object.assign(new Error('Enrollment not found'), { status: 404 });
  }
  return e;
}

// The audit snapshot carries the business fields only — the technical ones
// (createdAt/updatedAt/deletedAt) would change the meaning of the record on
// every later read.
export function enrollmentSnapshot(e: {
  id: number; studentId: number; courseId: number; academicYearId: number;
  guardianId: number | null; rosterNumber: number | null;
  studentPhone: string | null; studentEmail: string | null; isActive: boolean;
}) {
  return {
    id: e.id,
    studentId: e.studentId,
    courseId: e.courseId,
    academicYearId: e.academicYearId,
    guardianId: e.guardianId ?? null,
    rosterNumber: e.rosterNumber ?? null,
    studentPhone: e.studentPhone ?? null,
    studentEmail: e.studentEmail ?? null,
    isActive: e.isActive,
  };
}

export async function create(institutionId: number, courseIds: number[] | null, data: {
  studentId: number; courseId: number; academicYearId: number;
  guardianId?: number; rosterNumber?: number;
  studentPhone?: string; studentEmail?: string;
}, createdByUserId: number | null = null) {
  await assertOwnership(institutionId, courseIds, data);
  // The enrollment and the audit event that describes it are written on the
  // same transaction: the event exists if and only if the enrollment was
  // created, and a failing event insert rolls the enrollment back.
  return AppDataSource.transaction(async (em) => {
    // The owners are locked in a fixed order (academic year, course,
    // student) and read again under the lock: an owner deleted since the
    // check above is a 404, and a delete of an owner started now waits until
    // this enrollment is committed, then deletes it with the owner's others.
    // A missing id is left to the insert, as before.
    const owners: Array<[keyof typeof OWNERS, number | undefined]> = [
      ['academicYear', data.academicYearId], ['course', data.courseId], ['student', data.studentId],
    ];
    for (const [owner, id] of owners) {
      if (id !== undefined && id !== null) await lockOwner(em, owner, id, institutionId, 'SHARE');
    }
    if (!data.rosterNumber) {
      const [row] = await em.query(
        `SELECT COALESCE(MAX(roster_number), 0) + 1 AS next
           FROM enrollments
          WHERE course_id = $1 AND academic_year_id = $2 AND deleted_at IS NULL`,
        [data.courseId, data.academicYearId]
      );
      data.rosterNumber = Number(row.next);
    }
    const e = em.create(Enrollment, {
      studentId: data.studentId,
      courseId: data.courseId,
      academicYearId: data.academicYearId,
      guardianId: data.guardianId ?? null,
      rosterNumber: data.rosterNumber,
      studentPhone: data.studentPhone ?? null,
      studentEmail: data.studentEmail ?? null,
      institutionId,
      createdByUserId,
    });
    const saved = await em.save(e);

    await recordEvents(em, [{
      institutionId,
      eventType: 'EnrollmentCreated',
      entityType: 'enrollment',
      entityId: saved.id,
      actorUserId: createdByUserId,
      payload: { before: null, after: enrollmentSnapshot(saved) },
    }]);

    return saved;
  });
}

type EnrollmentSnapshot = ReturnType<typeof enrollmentSnapshot>;

// Only the fields the snapshot carries count as a change: the audit trail
// says what the edit touched, so a request that repeats the same values
// leaves the enrollment exactly as it was for the trail.
function enrollmentChanged(before: EnrollmentSnapshot, after: EnrollmentSnapshot): boolean {
  return before.id !== after.id
    || before.studentId !== after.studentId
    || before.courseId !== after.courseId
    || before.academicYearId !== after.academicYearId
    || before.guardianId !== after.guardianId
    || before.rosterNumber !== after.rosterNumber
    || before.studentPhone !== after.studentPhone
    || before.studentEmail !== after.studentEmail
    || before.isActive !== after.isActive;
}

export async function update(institutionId: number, courseIds: number[] | null, id: number, data: Partial<{
  guardianId: number; rosterNumber: number;
  studentPhone: string; studentEmail: string; isActive: boolean;
}>, actorUserId: number | null = null) {
  // Course-scope check: an enrollment outside the caller's courses is a 404.
  await findById(institutionId, courseIds, id);

  // The row is read and written through the transaction's manager, so the
  // audit event and the edit share one fate: a failing event insert rolls
  // the edit back. The row lock serializes concurrent edits: each one reads
  // the "before" the previous one left.
  return AppDataSource.transaction(async (em) => {
    const current = await em.findOne(Enrollment, {
      where: { id, institutionId, deletedAt: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!current) throw Object.assign(new Error('Enrollment not found'), { status: 404 });

    // Checked under the row lock: a withdrawal committed before the lock is
    // seen here, so the edit and its event never land on a withdrawn
    // enrollment. A rejection throws, rolling the transaction back.
    await assertEnrollmentNotWithdrawn(id, em);
    if (data.guardianId !== undefined) {
      await assertOwnership(institutionId, courseIds, { guardianId: data.guardianId }, em);
    }

    const before = enrollmentSnapshot(current);

    if (data.guardianId !== undefined) current.guardianId = data.guardianId;
    if (data.rosterNumber !== undefined) current.rosterNumber = data.rosterNumber;
    if (data.studentPhone !== undefined) current.studentPhone = data.studentPhone;
    if (data.studentEmail !== undefined) current.studentEmail = data.studentEmail;
    if (data.isActive !== undefined) current.isActive = data.isActive;

    const after = enrollmentSnapshot(current);

    await em.save(current);

    // An edit that leaves the snapshot as it was leaves no audit trail: the
    // event says what changed, and nothing changed.
    if (enrollmentChanged(before, after)) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'EnrollmentUpdated',
        entityType: 'enrollment',
        entityId: id,
        actorUserId,
        payload: { before, after },
      }]);
    }

    return current;
  });
}

export async function remove(institutionId: number, courseIds: number[] | null, id: number, actorUserId: number | null = null) {
  await findById(institutionId, courseIds, id);
  // The row is read and written through the transaction's manager, so the
  // audit event and the delete share one fate: a failing event insert rolls
  // the delete back. The row lock serializes concurrent deletes and keeps the
  // snapshot in step with the state the delete removed.
  await AppDataSource.transaction(async (em) => {
    const current = await em.findOne(Enrollment, {
      where: { id, institutionId, deletedAt: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!current) throw Object.assign(new Error('Enrollment not found'), { status: 404 });

    // Checked under the row lock: a withdrawal committed before the lock is
    // seen here, so the delete and its event never land on a withdrawn
    // enrollment. A rejection throws, rolling the transaction back.
    await assertEnrollmentNotWithdrawn(id, em);

    // Also under the row lock: a record created before the lock is seen
    // here, and one created after it waits and then finds the enrollment
    // gone.
    await assertEnrollmentsHaveNoRecords(em, [id], ENROLLMENT_HAS_RECORDS_MESSAGE);

    await softDeleteEnrollments(em, institutionId, [current], actorUserId);
  });
}
