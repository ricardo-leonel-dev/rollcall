import { AppDataSource } from '../data-source';
import { EntityManager, In, IsNull } from 'typeorm';
import { Citation } from '../entities/Citation';
import { CitationCitationReason } from '../entities/CitationCitationReason';
import { CitationAttachment } from '../entities/CitationAttachment';
import { CitationNotice } from '../entities/CitationNotice';
import { CitationReason } from '../entities/CitationReason';
import { Enrollment } from '../entities/Enrollment';
import { notWithdrawnSql, visibleRecordSql, assertEnrollmentNotWithdrawn, lockRecordOfEnrollment, lockEnrollmentForNewRecord } from './enrollment-withdrawal';
import { rosterNumberCte, rosterNumberJoin } from './roster-number';
import { recordEvents, localDay } from './domain-event.service';
import { assertSlotFree } from './citation-slot';
import type { CitationCreate, CitationUpdate, CitationReschedule, ManualOutcome } from '../schemas/citation.schema';
import fs from 'fs';

const repo = () => AppDataSource.getRepository(Citation);
const ccrRepo = () => AppDataSource.getRepository(CitationCitationReason);

// The name of a user who notified, over the alias nu: users are soft-deleted,
// so the row still carries the name and no deleted_at filter applies.
export const NOTIFIER_NAME_SQL = `COALESCE(NULLIF(nu.full_name, ''), nu.username)`;

export interface CitationNoticeItem {
  id: number;
  notifiedAt: Date;
  notifiedByUserId: number | null;
  notifiedByName: string | null;
}
export const attachmentUrl = (fileName: string) => `/api/uploads/citaciones/${fileName}`;

export const CITATION_NOTICES_SQL = `COALESCE((
  SELECT json_agg(json_build_object(
           'id', n.id, 'notifiedAt', n.notified_at, 'notifiedByUserId', n.notified_by_user_id,
           'notifiedByName', ${NOTIFIER_NAME_SQL}
         ) ORDER BY n.notified_at DESC, n.id DESC)
    FROM citation_notices n
    LEFT JOIN users nu ON nu.id = n.notified_by_user_id
   WHERE n.citation_id = c.id
), '[]')`;

// The other end of a reschedule, over the alias c: the citation c replaced
// (rescheduledFrom) and the one that replaced c (rescheduledTo). Null when
// there is none, when it was deleted, or when its date falls outside the
// window its enrollment's withdrawal leaves visible.
const citationLinkSql = (condition: string) => `(
  SELECT json_build_object('id', lk.id, 'date', lk.date::text, 'time', lk.time::text)
    FROM citations lk
   WHERE ${condition}
     AND lk.deleted_at IS NULL AND ${visibleRecordSql('lk.enrollment_id', 'lk.date')}
)`;
export const CITATION_RESCHEDULED_FROM_SQL = citationLinkSql('lk.id = c.rescheduled_from_id');
export const CITATION_RESCHEDULED_TO_SQL = citationLinkSql('lk.rescheduled_from_id = c.id');

const CITATION_FIELDS_SQL = `
  c.id, c.date::text AS "date", c.time::text AS "time", c.guardian_id AS "guardianId",
  c.status, c.outcome, c.observations, c.closed_at AS "closedAt", c.closed_by_user_id AS "closedByUserId",
  c.created_by_user_id AS "createdByUserId", c.created_at AS "createdAt",
  COALESCE((
    SELECT json_agg(ccr.citation_reason_id)
    FROM citation_citation_reasons ccr
    WHERE ccr.citation_id = c.id
  ), '[]') AS "reasonIds",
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
  ${CITATION_RESCHEDULED_TO_SQL} AS "rescheduledTo"
`;

async function assertEnrollmentInScope(
  institutionId: number,
  courseIds: number[] | null,
  enrollmentId: number,
  em: EntityManager = AppDataSource.manager,
): Promise<Enrollment> {
  const enrollment = await em.getRepository(Enrollment).findOne({ where: { id: enrollmentId, institutionId } });
  if (!enrollment || (courseIds !== null && !courseIds.includes(enrollment.courseId))) {
    throw Object.assign(new Error('Matrícula no encontrada'), { status: 404 });
  }
  return enrollment;
}

async function assertReasonIds(institutionId: number, reasonIds: number[], em: EntityManager = AppDataSource.manager): Promise<number[]> {
  const ids = [...new Set(reasonIds)];
  const found = await em.getRepository(CitationReason).find({
    where: { id: In(ids), institutionId, deletedAt: IsNull() },
  });
  if (found.length !== ids.length) {
    throw Object.assign(new Error('Uno o más motivos no existen'), { status: 404 });
  }
  return ids;
}

// '07:00' and '07:00:00' are the same moment, so a request that resends
// the stored time is not a change.
function momentChanged(storedDate: string, storedTime: string, nextDate: string, nextTime: string): boolean {
  const time = (value: string) => (String(value).length === 5 ? `${value}:00` : String(value));
  const date = (value: string) => String(value).slice(0, 10);
  return date(storedDate) !== date(nextDate) || time(storedTime) !== time(nextTime);
}

async function findOwned(institutionId: number, courseIds: number[] | null, id: number): Promise<Citation> {
  const c = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!c) throw Object.assign(new Error('Citación no encontrada'), { status: 404 });
  if (courseIds !== null) await assertEnrollmentInScope(institutionId, courseIds, c.enrollmentId);
  return c;
}

type CitationSnapshot = {
  id: number;
  enrollmentId: number;
  guardianId: number | null;
  date: string;
  time: string;
  status: string;
  outcome: string | null;
  observations: string | null;
  reasonIds: number[];
};

// The snapshot is read from the row itself: the stored values are the
// canonical ones, so an edit that repeats the current value is not read as a
// change ('07:55' and '07:55:00' are the same moment). The reasons come
// sorted, so the order of the request does not make a relinking look like a
// change.
async function citationState(em: EntityManager, id: number): Promise<CitationSnapshot> {
  const [row] = await em.query(
    `SELECT c.id, c.enrollment_id AS "enrollmentId", c.guardian_id AS "guardianId",
            c.date::text AS date, c.time::text AS time, c.status, c.outcome, c.observations,
            COALESCE((
              SELECT json_agg(ccr.citation_reason_id ORDER BY ccr.citation_reason_id)
              FROM citation_citation_reasons ccr WHERE ccr.citation_id = c.id
            ), '[]') AS "reasonIds"
       FROM citations c WHERE c.id = $1`,
    [id],
  );
  return {
    id: Number(row.id),
    enrollmentId: Number(row.enrollmentId),
    guardianId: row.guardianId === null ? null : Number(row.guardianId),
    date: row.date,
    time: row.time,
    status: row.status,
    outcome: row.outcome ?? null,
    observations: row.observations ?? null,
    reasonIds: (row.reasonIds as unknown[]).map(Number),
  };
}

// Only the fields the snapshot carries count as a change: the audit trail
// says what the edit touched, so a request that repeats the same values
// leaves the citation exactly as it was for the trail.
function citationChanged(before: CitationSnapshot, after: CitationSnapshot): boolean {
  return before.id !== after.id
    || before.enrollmentId !== after.enrollmentId
    || before.guardianId !== after.guardianId
    || before.date !== after.date
    || before.time !== after.time
    || before.status !== after.status
    || before.outcome !== after.outcome
    || before.observations !== after.observations
    || before.reasonIds.length !== after.reasonIds.length
    || before.reasonIds.some((reasonId, i) => reasonId !== after.reasonIds[i]);
}

export async function findRoster(institutionId: number, courseIds: number[] | null, courseId: number, academicYearId: number) {
  if (courseIds !== null && !courseIds.includes(courseId)) {
    throw Object.assign(new Error('Curso no encontrado'), { status: 404 });
  }
  const sql = `${rosterNumberCte({
    institutionId: '$1',
    scope: ['m.course_id = $2', 'm.academic_year_id = $3'],
  })}
    SELECT
      v.enrollment_id AS "enrollmentId",
      rn.roster_position AS "rosterNumber",
      v.full_name AS "studentName",
      v.guardian_id AS "guardianId",
      v.guardian_name AS "guardianName",
      v.guardian_phone AS "guardianPhone",
      v.whatsapp_link AS "whatsappLink",
      COALESCE((
        SELECT json_agg(json_build_object(
          'id', c.id, 'date', c.date, 'time', c.time, 'guardianId', c.guardian_id,
          'status', c.status, 'outcome', c.outcome, 'observations', c.observations,
          'closedAt', c.closed_at, 'closedByUserId', c.closed_by_user_id,
          'createdByUserId', c.created_by_user_id, 'createdAt', c.created_at,
          'reasonIds', COALESCE((
            SELECT json_agg(ccr.citation_reason_id)
            FROM citation_citation_reasons ccr WHERE ccr.citation_id = c.id
          ), '[]'),
          'attachments', COALESCE((
            SELECT json_agg(json_build_object(
              'id', att.id, 'fileName', att.file_name, 'originalName', att.original_name,
              'mimeType', att.mime_type, 'createdAt', att.created_at
            ) ORDER BY att.created_at ASC)
            FROM citation_attachments att WHERE att.citation_id = c.id
          ), '[]'),
          'notices', ${CITATION_NOTICES_SQL},
          'rescheduledFrom', ${CITATION_RESCHEDULED_FROM_SQL},
          'rescheduledTo', ${CITATION_RESCHEDULED_TO_SQL}
        ) ORDER BY c.date DESC)
        FROM citations c
        WHERE c.enrollment_id = v.enrollment_id AND c.deleted_at IS NULL
      ), '[]') AS citations
    FROM v_enrollments_detail v
    ${rosterNumberJoin('v.enrollment_id')}
    WHERE v.institution_id = $1 AND v.course_id = $2 AND v.academic_year_id = $3
      AND ${notWithdrawnSql('v', 'enrollment_id')}
    ORDER BY rn.roster_position
  `;
  const rows = await AppDataSource.query(sql, [institutionId, courseId, academicYearId]);
  return rows.map((r: any) => ({
    ...r,
    citations: r.citations.map((c: any) => ({
      ...c,
      attachments: c.attachments.map((a: any) => ({ ...a, url: attachmentUrl(a.fileName) })),
    })),
  }));
}

export async function findByEnrollment(institutionId: number, courseIds: number[] | null, enrollmentId: number, status?: string) {
  await assertEnrollmentInScope(institutionId, courseIds, enrollmentId);

  const conditions = [
    'c.enrollment_id = $1',
    'c.deleted_at IS NULL',
    visibleRecordSql('c.enrollment_id', 'c.date'),
  ];
  const params: any[] = [enrollmentId];
  if (status) { conditions.push(`c.status = $2`); params.push(status); }

  const rows = await AppDataSource.query(
    `SELECT ${CITATION_FIELDS_SQL} FROM citations c WHERE ${conditions.join(' AND ')} ORDER BY c.date DESC`,
    params
  );
  return rows.map((r: any) => ({
    ...r,
    attachments: r.attachments.map((a: any) => ({ ...a, url: attachmentUrl(a.fileName) })),
  }));
}

export async function create(institutionId: number, courseIds: number[] | null, data: CitationCreate, createdByUserId: number | null = null) {
  const enrollment = await assertEnrollmentInScope(institutionId, courseIds, data.enrollmentId);

  return AppDataSource.transaction(async (em) => {
    // Checked behind the enrollment lock the withdrawal check takes. A
    // rejection throws, rolling the transaction back.
    await lockEnrollmentForNewRecord(data.enrollmentId, em);
    if (enrollment.guardianId === null) {
      throw Object.assign(new Error('La matrícula no tiene representante asignado'), { status: 400 });
    }
    await assertSlotFree(em, {
      institutionId,
      courseIds,
      callerId: createdByUserId,
      enrollmentId: data.enrollmentId,
      guardianId: enrollment.guardianId,
      date: data.date,
      time: data.time,
    });
    const reasonIds = await assertReasonIds(institutionId, data.reasonIds, em);

    const c = em.create(Citation, {
      institutionId,
      enrollmentId: data.enrollmentId,
      guardianId: enrollment.guardianId,
      date: data.date,
      time: data.time,
      outcome: null,
      observations: data.observations ?? null,
      createdByUserId,
    });
    const saved = await em.save(c);
    for (const reasonId of reasonIds) {
      await em.save(em.create(CitationCitationReason, { citationId: saved.id, citationReasonId: reasonId }));
    }

    // The citation and the audit event that describes it are written on the
    // same transaction: the event exists if and only if the citation was
    // created, and a failing event insert rolls the citation back.
    const after = await citationState(em, saved.id);
    await recordEvents(em, [{
      institutionId,
      eventType: 'CitationCreated',
      entityType: 'citation',
      entityId: saved.id,
      actorUserId: createdByUserId,
      payload: { before: null, after },
    }]);

    return saved;
  });
}

export async function update(institutionId: number, courseIds: number[] | null, id: number, data: CitationUpdate, actorUserId: number | null = null) {
  const newDate = data.date;
  const newTime = data.time;
  const newObservations = data.observations;

  // The row and its reasons are read and written through the transaction's
  // manager, so the audit event and the edit share one fate: a failing event
  // insert rolls the edit and the relinking back. The row lock serializes
  // concurrent edits: each one reads the "before" the previous one left.
  return AppDataSource.transaction(async (em) => {
    // Course scope first (a 404), then the enrollment lock and the citation;
    // the withdrawal check runs under the enrollment lock, so the edit and its event never land on a
    // withdrawn enrollment. A rejection throws, rolling the transaction back.
    const current = await lockRecordOfEnrollment(
      em, Citation, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!current) throw Object.assign(new Error('Citación no encontrada'), { status: 404 });

    if (current.guardianId === null) {
      throw Object.assign(new Error('Esta citación no tiene representante asignado y no puede editarse'), { status: 400 });
    }

    // The date and time of the edit come from the locked row, so the check
    // runs against the values the edit starts from. Only a real change of
    // the moment of a pending citation is checked: an edit that repeats the
    // current moment, or that only touches the reasons or the observations,
    // always goes through, even on a citation that already clashes.
    const nextDate = newDate ?? current.date;
    const nextTime = newTime ?? current.time;
    if (current.outcome !== null && nextDate !== current.date && nextDate > localDay()) {
      throw Object.assign(new Error('No se puede mover a una fecha futura una citación que ya tiene resultado'), { status: 409 });
    }
    if (current.status === 'pending' && momentChanged(current.date, current.time, nextDate, nextTime)) {
      await assertSlotFree(em, {
        institutionId,
        courseIds,
        callerId: actorUserId,
        enrollmentId: current.enrollmentId,
        guardianId: current.guardianId,
        date: nextDate,
        time: nextTime,
        excludeId: current.id,
      });
    }

    const reasonIds = data.reasonIds !== undefined ? await assertReasonIds(institutionId, data.reasonIds, em) : undefined;

    const before = await citationState(em, id);

    if (newDate !== undefined) current.date = newDate;
    if (newTime !== undefined) current.time = newTime;
    if (newObservations !== undefined) current.observations = newObservations;

    await em.save(current);

    if (reasonIds !== undefined) {
      await em.delete(CitationCitationReason, { citationId: id });
      for (const reasonId of reasonIds) {
        await em.save(em.create(CitationCitationReason, { citationId: id, citationReasonId: reasonId }));
      }
    }

    const after = await citationState(em, id);

    // An edit that leaves the snapshot as it was leaves no audit trail: the
    // event says what changed, and nothing changed.
    if (citationChanged(before, after)) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'CitationUpdated',
        entityType: 'citation',
        entityId: id,
        actorUserId,
        payload: { before, after },
      }]);
    }

    return current;
  });
}

function assertOutcomeDay(date: string): void {
  if (date > localDay()) {
    throw Object.assign(new Error('No se puede registrar el resultado antes de la fecha de la citación'), { status: 409 });
  }
}

export async function close(institutionId: number, courseIds: number[] | null, id: number, closedByUserId: number | null, outcome: ManualOutcome) {
  // The row is read and written through the transaction's manager, so the
  // audit event and the closing share one fate: a failing event insert rolls
  // the closing back. The row lock serializes concurrent closings: only the
  // first one finds the citation open.
  return AppDataSource.transaction(async (em) => {
    // Course scope first (a 404), then the enrollment lock and the citation;
    // the withdrawal check runs under the enrollment lock, so the closing and its event never land on a
    // withdrawn enrollment. A rejection throws, rolling the transaction back.
    const current = await lockRecordOfEnrollment(
      em, Citation, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!current) throw Object.assign(new Error('Citación no encontrada'), { status: 404 });

    if (current.status === 'closed') {
      throw Object.assign(new Error('La citación ya está cerrada'), { status: 409 });
    }

    assertOutcomeDay(current.date);

    const before = await citationState(em, id);

    current.status = 'closed';
    current.outcome = outcome;
    current.closedAt = new Date();
    current.closedByUserId = closedByUserId;

    await em.save(current);

    const after = await citationState(em, id);

    await recordEvents(em, [{
      institutionId,
      eventType: 'CitationClosed',
      entityType: 'citation',
      entityId: id,
      actorUserId: closedByUserId,
      payload: { before, after },
    }]);

    return current;
  });
}

export async function reschedule(
  institutionId: number,
  courseIds: number[] | null,
  id: number,
  data: CitationReschedule,
  actorUserId: number | null,
): Promise<Citation> {
  // The original, its replacement and the two audit events share one
  // transaction: a reschedule exists if and only if all four were written.
  // The row lock serializes concurrent reschedules of one citation: only the
  // first one finds it open.
  return AppDataSource.transaction(async (em) => {
    const current = await lockRecordOfEnrollment(
      em, Citation, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!current) throw Object.assign(new Error('Citación no encontrada'), { status: 404 });

    if (current.status === 'closed') {
      throw Object.assign(new Error('La citación ya está cerrada'), { status: 409 });
    }
    if (current.guardianId === null) {
      throw Object.assign(new Error('Esta citación no tiene representante asignado y no puede reprogramarse'), { status: 400 });
    }
    if (!momentChanged(current.date, current.time, data.date, data.time)) {
      throw Object.assign(new Error('La nueva fecha y hora son las mismas que ya tiene la citación'), { status: 409 });
    }

    // The creator is read before the slot lock, so nothing is locked after
    // it. An inactive or deleted creator keeps no agenda, and the one who
    // reschedules becomes the creator of the replacement.
    const creatorRows = current.createdByUserId === null ? [] : await em.query(
      `SELECT nu.id, ${NOTIFIER_NAME_SQL} AS name
         FROM users nu WHERE nu.id = $1 AND nu.is_active AND nu.deleted_at IS NULL`,
      [current.createdByUserId],
    );
    const creator = creatorRows.length > 0
      ? { id: Number(creatorRows[0].id), name: String(creatorRows[0].name) }
      : null;

    await assertSlotFree(em, {
      institutionId,
      courseIds,
      callerId: actorUserId,
      enrollmentId: current.enrollmentId,
      guardianId: current.guardianId,
      date: data.date,
      time: data.time,
      excludeId: current.id,
      creator: creator && creator.id !== actorUserId ? creator : undefined,
    });

    const before = await citationState(em, id);

    current.status = 'closed';
    current.outcome = 'rescheduled';
    current.closedAt = new Date();
    current.closedByUserId = actorUserId;
    await em.save(current);

    const replacement = await em.save(em.create(Citation, {
      institutionId,
      enrollmentId: current.enrollmentId,
      guardianId: current.guardianId,
      date: data.date,
      time: data.time,
      status: 'pending',
      outcome: null,
      observations: current.observations,
      createdByUserId: creator ? creator.id : actorUserId,
      rescheduledFromId: id,
    }));

    // The reasons are copied as they are linked, even one removed from the
    // catalog since; the attachments keep their file, name, type and upload
    // date, so both citations point at the same files.
    await em.query(
      `INSERT INTO citation_citation_reasons (citation_id, citation_reason_id)
       SELECT $1, citation_reason_id FROM citation_citation_reasons WHERE citation_id = $2`,
      [replacement.id, id],
    );
    await em.query(
      `INSERT INTO citation_attachments (citation_id, file_name, original_name, mime_type, created_at)
       SELECT $1, file_name, original_name, mime_type, created_at FROM citation_attachments WHERE citation_id = $2`,
      [replacement.id, id],
    );

    const after = await citationState(em, id);
    const created = { ...(await citationState(em, replacement.id)), rescheduledFromId: id };

    await recordEvents(em, [
      {
        institutionId,
        eventType: 'CitationClosed',
        entityType: 'citation',
        entityId: id,
        actorUserId,
        payload: { before, after },
      },
      {
        institutionId,
        eventType: 'CitationCreated',
        entityType: 'citation',
        entityId: replacement.id,
        actorUserId,
        payload: { before: null, after: created },
      },
    ]);

    return replacement;
  });
}

export async function setOutcome(institutionId: number, courseIds: number[] | null, id: number, outcome: ManualOutcome, actorUserId: number | null) {
  return AppDataSource.transaction(async (em) => {
    const current = await lockRecordOfEnrollment(
      em, Citation, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!current) throw Object.assign(new Error('Citación no encontrada'), { status: 404 });

    if (current.status !== 'closed') {
      throw Object.assign(new Error('La citación todavía no está cerrada'), { status: 409 });
    }

    // A rescheduled citation keeps its outcome while its replacement stands:
    // correcting it would leave the replacement and the outcome telling
    // different stories. Deleting the replacement frees the outcome.
    if (current.outcome === 'rescheduled') {
      const replacement = await em.query(
        `SELECT 1 FROM citations WHERE rescheduled_from_id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (replacement.length > 0) {
        throw Object.assign(new Error('La citación se reprogramó: elimine la nueva citación para corregir su resultado'), { status: 409 });
      }
    }

    assertOutcomeDay(current.date);

    if (current.outcome === outcome) return current;

    const before = await citationState(em, id);

    current.outcome = outcome;
    await em.save(current);

    const after = await citationState(em, id);

    await recordEvents(em, [{
      institutionId,
      eventType: 'CitationOutcomeChanged',
      entityType: 'citation',
      entityId: id,
      actorUserId,
      payload: { before, after },
    }]);

    return current;
  });
}

export async function addNotice(
  institutionId: number,
  courseIds: number[] | null,
  id: number,
  actorUserId: number | null,
): Promise<CitationNoticeItem> {
  return AppDataSource.transaction(async (em) => {
    const current = await lockRecordOfEnrollment(
      em, Citation, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!current) throw Object.assign(new Error('Citación no encontrada'), { status: 404 });

    if (current.status === 'closed') {
      throw Object.assign(new Error('La citación ya está cerrada'), { status: 409 });
    }

    const saved = await em.save(em.create(CitationNotice, { citationId: id, notifiedByUserId: actorUserId }));
    const [row] = await em.query(
      `SELECT n.id, n.notified_at AS "notifiedAt", ${NOTIFIER_NAME_SQL} AS "notifiedByName"
         FROM citation_notices n
         LEFT JOIN users nu ON nu.id = n.notified_by_user_id
        WHERE n.id = $1`,
      [saved.id],
    );
    const item: CitationNoticeItem = {
      id: Number(row.id),
      notifiedAt: row.notifiedAt,
      notifiedByUserId: actorUserId,
      notifiedByName: row.notifiedByName ?? null,
    };

    await recordEvents(em, [{
      institutionId,
      eventType: 'CitationNoticeRecorded',
      entityType: 'citation',
      entityId: id,
      actorUserId,
      payload: {
        before: null,
        after: {
          id,
          enrollmentId: current.enrollmentId,
          date: current.date,
          noticeId: item.id,
          notifiedAt: item.notifiedAt,
          notifiedByUserId: actorUserId,
        },
      },
    }]);

    return item;
  });
}

export async function remove(institutionId: number, courseIds: number[] | null, id: number, actorUserId: number | null = null) {
  // The row is read and written through the transaction's manager, so the
  // audit event and the delete share one fate: a failing event insert rolls
  // the delete back. The row lock serializes concurrent deletes and keeps the
  // snapshot in step with the state the delete removed.
  await AppDataSource.transaction(async (em) => {
    // Course scope first (a 404), then the enrollment lock and the citation;
    // the withdrawal check runs under the enrollment lock, so the delete and its event never land on a
    // withdrawn enrollment. A rejection throws, rolling the transaction back.
    const current = await lockRecordOfEnrollment(
      em, Citation, { id, institutionId, deletedAt: IsNull() },
      (enrollmentId) => assertEnrollmentInScope(institutionId, courseIds, enrollmentId, em),
    );
    if (!current) throw Object.assign(new Error('Citación no encontrada'), { status: 404 });

    const before = await citationState(em, id);

    await em.update(Citation, { id }, { deletedAt: new Date(), isActive: false });

    await recordEvents(em, [{
      institutionId,
      eventType: 'CitationDeleted',
      entityType: 'citation',
      entityId: id,
      actorUserId,
      payload: { before, after: null },
    }]);
  });
}

export async function addAttachments(institutionId: number, courseIds: number[] | null, citationId: number, files: Express.Multer.File[]) {
  let saved: CitationAttachment[];
  try {
    const c = await findOwned(institutionId, courseIds, citationId);
    saved = await AppDataSource.transaction(async (em) => {
      await assertEnrollmentNotWithdrawn(c.enrollmentId, em);
      const rows = files.map(f => em.create(CitationAttachment, {
        citationId,
        fileName: f.filename,
        originalName: f.originalname,
        mimeType: f.mimetype,
      }));
      return em.save(rows);
    });
  } catch (err) {
    // The upload is already on disk; a refused write must not leave it there.
    await Promise.allSettled(files.map(f => fs.promises.unlink(f.path)));
    throw err;
  }
  return saved.map(a => ({ ...a, url: attachmentUrl(a.fileName) }));
}

export async function removeAttachment(institutionId: number, courseIds: number[] | null, citationId: number, attachmentId: number) {
  const c = await findOwned(institutionId, courseIds, citationId);
  // The file stays on disk: a reschedule shares it with the citation that
  // replaced this one, and the original keeps listing it.
  await AppDataSource.transaction(async (em) => {
    await assertEnrollmentNotWithdrawn(c.enrollmentId, em);
    const found = await em.findOne(CitationAttachment, { where: { id: attachmentId, citationId } });
    if (!found) throw Object.assign(new Error('Adjunto no encontrado'), { status: 404 });
    await em.remove(found);
  });
}
