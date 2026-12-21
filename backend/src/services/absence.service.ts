import { EntityManager, IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Absence } from '../entities/Absence';
import { Enrollment } from '../entities/Enrollment';
import { JustificationAbsence } from '../entities/JustificationAbsence';
import { Justification } from '../entities/Justification';
import { recordEvents } from './domain-event.service';
import type { DomainEventInput } from './domain-event.service';
import { justificationSnapshot } from './justification.service';
import { visibleRecordSql, assertEnrollmentNotWithdrawn, lockRecordOfEnrollment, lockEnrollmentForNewRecord } from './enrollment-withdrawal';
import { rosterNumberCte, rosterNumberJoin } from './roster-number';
import { businessDaysInRange } from './business-days';
import type { AbsenceCreate, AbsenceUpdate } from '../schemas/absence.schema';

const repo = () => AppDataSource.getRepository(Absence);

// Deleting an absence shouldn't leave a justification silently pointing at
// a row that no longer exists — drop the link, and if that was the last
// absence backing a justification, the justification is meaningless on its
// own and gets soft-deleted too.
//
// The cascade does not write the audit events itself: it returns them and
// the caller records them in the same batch as the AbsenceDeleted, so the
// whole action keeps its one-statement budget and the events roll back
// with the transaction that wrote them.
export async function cascadeSoftDeleteAbsence(
  em: EntityManager,
  absenceId: number,
  institutionId: number,
  actorUserId: number | null,
): Promise<DomainEventInput[]> {
  const events: DomainEventInput[] = [];
  const links = await em.find(JustificationAbsence, { where: { absenceId } });
  if (links.length) {
    // Sorted, so the justifications are always locked in the same order.
    const justificationIds = [...new Set(links.map(l => l.justificationId))].sort((a, b) => a - b);
    // The justification is locked before its links are read, so its "before"
    // snapshot is the one the row held when the delete reached it. The order
    // (enrollment, absence, justification) is the one the justification
    // itself takes, so the two never wait on each other.
    const locked: Array<{ justification: Justification; beforeIds: number[] }> = [];
    for (const justificationId of justificationIds) {
      const justification = await em.findOne(Justification, {
        where: { id: justificationId, institutionId, deletedAt: IsNull() },
        lock: { mode: 'pessimistic_write' },
      });
      if (!justification) continue;
      const justificationLinks = await em.find(JustificationAbsence, { where: { justificationId } });
      const beforeIds = justificationLinks.map(l => l.absenceId).sort((a, b) => a - b);
      locked.push({ justification, beforeIds });
    }

    await em.delete(JustificationAbsence, { absenceId });

    for (const { justification, beforeIds } of locked) {
      const afterIds = beforeIds.filter(id => id !== absenceId);
      if (afterIds.length === 0) {
        await em.update(Justification, { id: justification.id }, { deletedAt: new Date(), isActive: false });
        events.push({
          institutionId,
          eventType: 'JustificationDeleted',
          entityType: 'justification',
          entityId: justification.id,
          actorUserId,
          payload: { before: justificationSnapshot(justification, beforeIds), after: null },
        });
      } else {
        events.push({
          institutionId,
          eventType: 'JustificationUpdated',
          entityType: 'justification',
          entityId: justification.id,
          actorUserId,
          payload: {
            before: justificationSnapshot(justification, beforeIds),
            after: justificationSnapshot(justification, afterIds),
          },
        });
      }
    }
  }
  await em.update(Absence, { id: absenceId }, { deletedAt: new Date(), isActive: false });
  return events;
}

interface AbsenceFilters {
  enrollmentId?: number;
  courseId?: number;
  academicYearId?: number;
  dateFrom?: string;
  dateTo?: string;
  type?: string;
  isJustified?: string;
}

export async function findAll(institutionId: number, courseIds: number[] | null, filters: AbsenceFilters) {
  const conditions: string[] = [
    'a.deleted_at IS NULL',
    'm.deleted_at IS NULL',
    'a.institution_id = $1',
    visibleRecordSql('a.enrollment_id', 'a.date'),
  ];
  // The classes the listing covers. They narrow the cohort of the roster
  // numbers, without touching the numbering of any of them.
  const scope: string[] = [];
  const params: any[] = [institutionId];
  let i = 2;
  let dateFromIdx: number | undefined;

  if (courseIds !== null) {
    const idx = i++;
    conditions.push(`m.course_id = ANY($${idx})`);
    scope.push(`m.course_id = ANY($${idx})`);
    params.push(courseIds);
  }
  if (filters.enrollmentId)   { conditions.push(`a.enrollment_id = $${i++}`);   params.push(filters.enrollmentId); }
  if (filters.courseId) {
    const idx = i++;
    conditions.push(`m.course_id = $${idx}`);
    scope.push(`m.course_id = $${idx}`);
    params.push(filters.courseId);
  }
  if (filters.academicYearId) {
    const idx = i++;
    conditions.push(`m.academic_year_id = $${idx}`);
    scope.push(`m.academic_year_id = $${idx}`);
    params.push(filters.academicYearId);
  }
  if (filters.dateFrom)       { dateFromIdx = i; conditions.push(`a.date >= $${i++}`); params.push(filters.dateFrom); }
  if (filters.dateTo)         { conditions.push(`a.date <= $${i++}`);            params.push(filters.dateTo); }
  if (filters.type)           { conditions.push(`a.type = $${i++}`);             params.push(filters.type.toUpperCase()); }

  const justifiedFilter =
    filters.isJustified === 'true'  ? 'AND EXISTS (SELECT 1 FROM justification_absences ja WHERE ja.absence_id = a.id)' :
    filters.isJustified === 'false' ? 'AND NOT EXISTS (SELECT 1 FROM justification_absences ja WHERE ja.absence_id = a.id)' :
    '';

  const sql = `${rosterNumberCte({
    institutionId: '$1',
    visibleAt: dateFromIdx ? `$${dateFromIdx}::date` : `'-infinity'::date`,
    scope,
  })}
    SELECT
      a.id, a.enrollment_id AS "enrollmentId", a.date::text AS date, a.type,
      a.notes, a.photo_source AS "photoSource", a.is_active AS "isActive",
      a.notified_at AS "notifiedAt", a.notified_by_user_id AS "notifiedByUserId",
      COALESCE(NULLIF(nu.full_name, ''), nu.username) AS "notifiedByName",
      e.name AS "studentName", rn.roster_position AS "rosterNumber",
      c.name AS course, al.name AS "academicYear",
      g.phone AS "guardianPhone", g.whatsapp_link AS "whatsappLink",
      EXISTS (SELECT 1 FROM justification_absences ja WHERE ja.absence_id = a.id) AS "isJustified",
      (SELECT j.reason
         FROM justification_absences ja
         JOIN justifications j ON j.id = ja.justification_id
        WHERE ja.absence_id = a.id
        ORDER BY j.id
        LIMIT 1) AS "justificationReason"
    FROM absences a
    JOIN enrollments m       ON m.id = a.enrollment_id
    JOIN students e          ON e.id = m.student_id
    JOIN courses c           ON c.id = m.course_id
    JOIN academic_years al   ON al.id = m.academic_year_id
    LEFT JOIN guardians g    ON g.id = m.guardian_id
    LEFT JOIN users nu       ON nu.id = a.notified_by_user_id AND nu.deleted_at IS NULL
    ${rosterNumberJoin('m.id')}
    WHERE ${conditions.join(' AND ')}
    ${justifiedFilter}
    ORDER BY a.date DESC, e.name
  `;
  return AppDataSource.query(sql, params);
}

async function assertEnrollmentInScope(institutionId: number, courseIds: number[] | null, enrollmentId: number, em: EntityManager = AppDataSource.manager): Promise<Enrollment> {
  const enrollment = await em.getRepository(Enrollment).findOne({ where: { id: enrollmentId, institutionId } });
  if (!enrollment || (courseIds !== null && !courseIds.includes(enrollment.courseId))) {
    throw Object.assign(new Error('Matrícula no encontrada'), { status: 404 });
  }
  return enrollment;
}

export async function findById(institutionId: number, courseIds: number[] | null, id: number) {
  const a = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!a) throw Object.assign(new Error('Ausencia no encontrada'), { status: 404 });
  if (courseIds !== null) await assertEnrollmentInScope(institutionId, courseIds, a.enrollmentId);
  return a;
}

// The audit snapshot carries the business fields only — the technical ones
// (createdAt/updatedAt/isActive/deletedAt) would change the meaning of the
// record on every later read.
function absenceSnapshot(a: {
  id: number; enrollmentId: number; date: string; type: string; notes: string | null;
}) {
  return {
    id: a.id,
    enrollmentId: a.enrollmentId,
    date: a.date,
    type: a.type,
    notes: a.notes ?? null,
  };
}

export async function createRange(institutionId: number, courseIds: number[] | null, data: AbsenceCreate, createdByUserId: number | null = null): Promise<{
  created: number;
  skipped: number;
  skippedDetails: Array<{ date: string; existingType: 'F' | 'AT'; conflict: boolean }>;
}> {
  await assertEnrollmentInScope(institutionId, courseIds, data.enrollmentId);
  // The whole read-then-write runs on one transaction behind the enrollment
  // lock the withdrawal check takes, so a withdrawal cannot land between the
  // check and the insert.
  return AppDataSource.transaction(async (em) => {
    await lockEnrollmentForNewRecord(data.enrollmentId, em);

    const days = businessDaysInRange(data.dateFrom, data.dateTo);
    if (!days.length) {
      throw Object.assign(new Error('El rango no contiene días hábiles'), { status: 400 });
    }

    const existingRows = await em.query(
      `SELECT date::text AS date, type FROM absences WHERE enrollment_id = $1 AND date = ANY($2) AND deleted_at IS NULL`,
      [data.enrollmentId, days]
    );
    const existingTypeByDate = new Map<string, 'F' | 'AT'>(
      existingRows.map((r: { date: string; type: 'F' | 'AT' }) => [r.date, r.type])
    );
    const existingDates = new Set(existingTypeByDate.keys());
    const toCreate = days.filter(d => !existingDates.has(d));
    const skippedDetails = days
      .filter(d => existingDates.has(d))
      .map(date => {
        const existingType = existingTypeByDate.get(date)!;
        return { date, existingType, conflict: existingType !== data.type };
      });

    // Separate toCreate into: rows that were soft-deleted (restore them) vs truly new (insert).
    // Without this, the unconditional UNIQUE(enrollment_id, date) constraint would reject the
    // INSERT even though the prior row was logically deleted.
    const softDeletedRows = toCreate.length
      ? await em.query(
          `SELECT id, date::text AS date FROM absences
           WHERE enrollment_id = $1 AND date = ANY($2) AND deleted_at IS NOT NULL`,
          [data.enrollmentId, toCreate]
        )
      : [];
    const softDeletedByDate = new Map<string, number>(
      softDeletedRows.map((r: { id: number; date: string }) => [r.date, r.id])
    );
    const toRestore = toCreate.filter(d => softDeletedByDate.has(d));
    const toInsert  = toCreate.filter(d => !softDeletedByDate.has(d));

    if (toRestore.length || toInsert.length) {
      const events: DomainEventInput[] = [];
      for (const date of toRestore) {
        const id = softDeletedByDate.get(date)!;
        await em.update(Absence, { id }, {
          type: data.type,
          notes: data.notes ?? null,
          deletedAt: null as unknown as Date,
          isActive: true,
          // The notice belonged to the deleted record: a restored absence
          // comes back not notified.
          notifiedAt: null,
          notifiedByUserId: null,
          updatedAt: new Date(),
          createdByUserId,
        });
        events.push({
          institutionId,
          eventType: 'AbsenceRecorded',
          entityType: 'absence',
          entityId: id,
          actorUserId: createdByUserId,
          payload: {
            before: null,
            after: absenceSnapshot({
              id,
              enrollmentId: data.enrollmentId,
              date,
              type: data.type,
              notes: data.notes ?? null,
            }),
            restored: true,
          },
        });
      }
      for (const date of toInsert) {
        const a = em.create(Absence, {
          institutionId,
          enrollmentId: data.enrollmentId,
          date,
          type: data.type,
          notes: data.notes ?? null,
          createdByUserId,
        });
        await em.save(a);
        events.push({
          institutionId,
          eventType: 'AbsenceRecorded',
          entityType: 'absence',
          entityId: a.id,
          actorUserId: createdByUserId,
          payload: {
            before: null,
            after: absenceSnapshot(a),
            restored: false,
          },
        });
      }
      await recordEvents(em, events);
    }

    return {
      created: toCreate.length,
      skipped: days.length - toCreate.length,
      skippedDetails,
    };
  });
}

type AbsenceSnapshot = ReturnType<typeof absenceSnapshot>;

// Only the fields the snapshot carries count as a change: photo_source is
// editable but is not part of the audit snapshot, so touching it alone leaves
// the absence exactly as it was for the audit trail.
function absenceChanged(before: AbsenceSnapshot, after: AbsenceSnapshot): boolean {
  return before.id !== after.id
    || before.enrollmentId !== after.enrollmentId
    || before.date !== after.date
    || before.type !== after.type
    || before.notes !== after.notes;
}

export async function update(institutionId: number, courseIds: number[] | null, id: number, data: AbsenceUpdate, actorUserId: number | null = null) {
  // The row is read and written through the transaction's manager, so the
  // audit event and the edit share one fate: a failing event insert rolls
  // the edit back.
  return AppDataSource.transaction(async (em) => {
    // Enrollment first, then the absence: the first read only learns the
    // enrollment, the second one is taken under the enrollment lock. The
    // absence row itself is not locked: the conditioned write below rejects
    // an edit made by someone else in between instead of applying over it.
    const where = { id, institutionId, deletedAt: IsNull() };
    const seen = await em.findOne(Absence, { where });
    if (!seen) throw Object.assign(new Error('Ausencia no encontrada'), { status: 404 });
    // Course scope before the lock and the withdrawal check: a record outside
    // the caller's courses is a 404, whatever its enrollment's state.
    if (courseIds !== null) await assertEnrollmentInScope(institutionId, courseIds, seen.enrollmentId, em);
    await assertEnrollmentNotWithdrawn(seen.enrollmentId, em);
    const a = await em.findOne(Absence, { where });
    if (!a) throw Object.assign(new Error('Ausencia no encontrada'), { status: 404 });

    const before = absenceSnapshot(a);

    if (data.date)                      a.date        = data.date;
    if (data.type)                      a.type        = data.type;
    if (data.notes !== undefined)       a.notes       = data.notes;
    if (data.photoSource !== undefined) a.photoSource = data.photoSource;

    const after = absenceSnapshot(a);

    // Optimistic concurrency: the write only lands if the row still holds the
    // values just read, so an edit made by someone else in between is never
    // overwritten nor recorded under a stale "before".
    const result = await em.createQueryBuilder()
      .update(Absence)
      .set({ date: a.date, type: a.type, notes: a.notes, photoSource: a.photoSource })
      .where('id = :id AND deleted_at IS NULL', { id })
      .andWhere('date = :beforeDate AND type = :beforeType AND notes IS NOT DISTINCT FROM :beforeNotes', {
        beforeDate: before.date, beforeType: before.type, beforeNotes: before.notes,
      })
      .execute();
    if (!result.affected) {
      throw Object.assign(new Error('La falta fue modificada por otra persona, recarga'), { status: 409 });
    }

    if (absenceChanged(before, after)) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'AbsenceUpdated',
        entityType: 'absence',
        entityId: a.id,
        actorUserId,
        payload: { before, after },
      }]);
    }

    return em.findOneOrFail(Absence, { where: { id } });
  });
}

// The audit snapshot of the notice: it carries the enrollment on both sides
// so the event shows in the audit listing of that enrollment.
function notifiedSnapshot(a: Absence) {
  return {
    id: a.id,
    enrollmentId: a.enrollmentId,
    date: a.date,
    notified: a.notifiedAt !== null,
    notifiedAt: a.notifiedAt ? a.notifiedAt.toISOString() : null,
    notifiedByUserId: a.notifiedByUserId ?? null,
  };
}

// "Avisado por": the display name the codebase already uses for a user
// (full_name, falling back to username). A user that was deleted reads null.
async function notifiedByNameOf(em: EntityManager, userId: number | null): Promise<string | null> {
  if (userId === null) return null;
  const [row] = await em.query(
    `SELECT COALESCE(NULLIF(full_name, ''), username) AS name FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [userId],
  );
  return row?.name ?? null;
}

export async function setNotified(
  institutionId: number,
  courseIds: number[] | null,
  id: number,
  notified: boolean,
  actorUserId: number | null,
): Promise<{ id: number; notified: boolean; notifiedAt: string | null; notifiedByUserId: number | null; notifiedByName: string | null }> {
  // The state read, the write and the event share one transaction behind the
  // enrollment lock: a failing event insert rolls the change back, and two
  // concurrent toggles are serialized, so the no-op rule below holds.
  return AppDataSource.transaction(async (em) => {
    // Course scope first (a 404), then the enrollment lock and the absence;
    // the withdrawal check runs under the enrollment lock, exactly like the
    // delete.
    const a = await lockRecordOfEnrollment(
      em, Absence, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!a) throw Object.assign(new Error('Ausencia no encontrada'), { status: 404 });

    const wasNotified = a.notifiedAt !== null;
    if (wasNotified === notified) {
      // Nothing changes: the current state answers, who and when are kept and
      // no event is written.
      return {
        id: a.id,
        notified: wasNotified,
        notifiedAt: a.notifiedAt ? a.notifiedAt.toISOString() : null,
        notifiedByUserId: a.notifiedByUserId ?? null,
        notifiedByName: await notifiedByNameOf(em, a.notifiedByUserId ?? null),
      };
    }

    const before = notifiedSnapshot(a);
    await em.update(Absence, { id }, notified
      ? { notifiedAt: new Date(), notifiedByUserId: actorUserId }
      : { notifiedAt: null, notifiedByUserId: null });
    const updated = await em.findOneOrFail(Absence, { where: { id } });

    await recordEvents(em, [{
      institutionId,
      eventType: 'AbsenceNotifiedChanged',
      entityType: 'absence',
      entityId: id,
      actorUserId,
      payload: { before, after: notifiedSnapshot(updated) },
    }]);

    return {
      id: updated.id,
      notified: updated.notifiedAt !== null,
      notifiedAt: updated.notifiedAt ? updated.notifiedAt.toISOString() : null,
      notifiedByUserId: updated.notifiedByUserId ?? null,
      notifiedByName: await notifiedByNameOf(em, updated.notifiedByUserId ?? null),
    };
  });
}

export async function remove(institutionId: number, courseIds: number[] | null, id: number, actorUserId: number | null = null) {
  // The row is read and written through the transaction's manager, so the
  // audit event and the delete share one fate: a failing event insert rolls
  // the delete back. The row lock serializes concurrent deletes and keeps the
  // snapshot in step with the state the delete removed.
  await AppDataSource.transaction(async (em) => {
    // Course scope first (a 404), then the enrollment lock and the absence;
    // the withdrawal check runs under the enrollment lock, so the delete and its event never land on a
    // withdrawn enrollment. A rejection throws, rolling the transaction back.
    const a = await lockRecordOfEnrollment(
      em, Absence, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!a) throw Object.assign(new Error('Ausencia no encontrada'), { status: 404 });

    const before = absenceSnapshot(a);

    // The cascade returns the events of the justifications it touched, so
    // they travel with the AbsenceDeleted in one batch: the absence and the
    // justification it took down are one action, and they share one fate.
    const justificationEvents = await cascadeSoftDeleteAbsence(em, id, institutionId, actorUserId);
    await recordEvents(em, [
      {
        institutionId,
        eventType: 'AbsenceDeleted',
        entityType: 'absence',
        entityId: id,
        actorUserId,
        payload: { before, after: null },
      },
      ...justificationEvents,
    ]);
  });
}
