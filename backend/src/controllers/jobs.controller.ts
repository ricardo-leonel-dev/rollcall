import { Router } from 'express';
import { voiceAbsenceQueue } from '../queues/voice-absence.queue';
import { photoAbsenceQueue } from '../queues/photo-absence.queue';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { AppDataSource } from '../data-source';
import {
  jobConfirmBody,
  jobConfirmParams,
  jobIdParams,
  voiceLogsQuery,
  JobConfirmBody,
  JobConfirmParams,
  JobIdParams,
  VoiceLogsQuery,
} from '../schemas/jobs.schema';

const router = Router();

router.use(requireInstitution);

router.get('/voice-logs', requirePermission('absences', 'read'), validate({ query: voiceLogsQuery }), async (req, res) => {
  const query = req.query as unknown as VoiceLogsQuery;

  const filters: string[] = ['institution_id = $1'];
  const values: unknown[] = [req.institutionId];
  let i = 2;

  if (query.course_id !== undefined)        { filters.push(`course_id = $${i++}`);        values.push(query.course_id); }
  if (query.academic_year_id !== undefined) { filters.push(`academic_year_id = $${i++}`); values.push(query.academic_year_id); }
  if (query.date_from !== undefined)        { filters.push(`created_at >= $${i++}`);      values.push(query.date_from); }
  if (query.date_to !== undefined)          { filters.push(`created_at <= $${i++}`);      values.push(query.date_to); }

  const where = filters.join(' AND ');

  const [rows, countResult] = await Promise.all([
    AppDataSource.query(
      `SELECT id, job_id, enrollment_id, transcription, student_name,
              absence_type, date_from, date_to, confidence,
              status, error_reason, confirmed, processing_ms, created_at
       FROM voice_absence_logs
       WHERE ${where}
       ORDER BY created_at DESC
       LIMIT $${i} OFFSET $${i + 1}`,
      [...values, query.limit, query.offset],
    ),
    AppDataSource.query(
      `SELECT COUNT(*) FROM voice_absence_logs WHERE ${where}`,
      values,
    ),
  ]);

  res.json({ data: rows, total: Number(countResult[0].count) });
});

function jobInScope(
  data: { institutionId?: unknown; courseId?: unknown } | undefined,
  institutionId: number,
  courseIds: number[] | null,
): boolean {
  if (typeof data?.institutionId !== 'number' || data.institutionId !== institutionId) return false;
  return courseIds === null || courseIds.includes(data.courseId as number);
}

router.get('/:id', requirePermission('absences', 'read'), validate({ params: jobIdParams }), async (req, res) => {
  const { id } = req.params as unknown as JobIdParams;
  const inScope = <T extends { data?: { institutionId?: unknown; courseId?: unknown } }>(job: T | undefined) =>
    job && jobInScope(job.data, req.institutionId!, req.courseIds ?? null) ? job : undefined;
  const job = inScope(await voiceAbsenceQueue.getJob(id))
           ?? inScope(await photoAbsenceQueue.getJob(id));
  if (!job) { res.status(404).json({ error: 'Job no encontrado' }); return; }

  const state = await job.getState();

  if (state === 'completed') {
    res.json({ status: 'completed', result: job.returnvalue });
    return;
  }
  if (state === 'failed') {
    res.status(422).json({ status: 'failed', error: job.failedReason ?? 'Error desconocido' });
    return;
  }
  res.json({ status: state });
});

router.patch('/:jobId/confirm', requirePermission('absences', 'create'), validate({ params: jobConfirmParams, body: jobConfirmBody }), async (req, res) => {
  const { jobId } = req.params as unknown as JobConfirmParams;
  const { confirmed, absenceId } = req.body as JobConfirmBody;

  await AppDataSource.query(
    `UPDATE voice_absence_logs
     SET confirmed = $1, absence_id = $2
     WHERE job_id = $3 AND institution_id = $4`,
    [confirmed, absenceId ?? null, jobId, req.institutionId],
  );

  res.json({ ok: true });
});

export default router;
