import { Worker } from 'bullmq';
import { connectionOptions, VoiceAbsenceJobData } from '../queues/voice-absence.queue';
import { parseVoiceAbsence, VoiceAbsencePreview } from '../services/ai.service';
import { AppDataSource } from '../data-source';
import { logger } from '../logger';

type JobName = 'parse';

async function saveLog(params: {
  jobId: string;
  data: VoiceAbsenceJobData;
  result?: VoiceAbsencePreview;
  transcription?: string;
  processingMs: number;
  status: 'completed' | 'failed';
  errorReason?: string;
}): Promise<void> {
  const { jobId, data, result, transcription, processingMs, status, errorReason } = params;
  try {
    await AppDataSource.query(
      `INSERT INTO voice_absence_logs
        (job_id, institution_id, course_id, academic_year_id, enrollment_id,
         transcription, student_name, absence_type, date_from, date_to,
         confidence, status, error_reason, processing_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        jobId,
        data.institutionId,
        data.courseId,
        data.academicYearId,
        result?.enrollmentId ?? null,
        result?.transcription ?? transcription ?? null,
        result?.studentName ?? null,
        result?.type ?? null,
        result?.dateFrom ?? null,
        result?.dateTo ?? null,
        result?.confidence ?? null,
        status,
        errorReason ?? null,
        processingMs,
      ],
    );
  } catch (err: any) {
    logger.error({ err }, '[worker] error guardando log de voz');
  }
}

export function startVoiceAbsenceWorker(): void {
  const worker = new Worker<VoiceAbsenceJobData, VoiceAbsencePreview, JobName>(
    'voice-absence',
    async (job) => {
      const start = Date.now();
      const { audioBase64, mimeType, institutionId, courseId, academicYearId } = job.data;
      const buffer = Buffer.from(audioBase64, 'base64');
      const result = await parseVoiceAbsence(
        buffer, mimeType, institutionId, courseId, academicYearId,
        async (t) => { await job.updateData({ ...job.data, transcription: t }); },
      );
      await saveLog({ jobId: job.id!, data: job.data, result, processingMs: Date.now() - start, status: 'completed' });
      return result;
    },
    {
      connection: connectionOptions,
      concurrency: 2,
    },
  );

  worker.on('failed', async (job, err) => {
    logger.error({ err, jobId: job?.id }, '[worker] job falló');
    if (job) {
      await saveLog({
        jobId: job.id!,
        data: job.data,
        transcription: job.data.transcription,
        processingMs: Date.now() - (job.processedOn ?? Date.now()),
        status: 'failed',
        errorReason: err.message,
      });
    }
  });

  logger.info('[worker] voice-absence iniciado (concurrency: 2)');
}
