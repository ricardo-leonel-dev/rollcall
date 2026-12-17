import { Router } from 'express';
import multer from 'multer';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { voiceAbsenceQueue } from '../queues/voice-absence.queue';
import { photoAbsenceQueue } from '../queues/photo-absence.queue';
import { createUpload, requireFile } from '../middleware/upload.middleware';
import * as courseService from '../services/course.service';
import { photoAbsenceBody, voiceAbsenceBody, PhotoAbsenceBody, VoiceAbsenceBody } from '../schemas/ai.schema';

const router = Router();
const upload = createUpload({ storage: multer.memoryStorage(), maxBytes: 25 * 1024 * 1024 });

router.use(requireInstitution);

router.post('/voice-absence', requirePermission('absences', 'create'),
  upload.single('audio'),
  requireFile('audio', 'Audio requerido'),
  validate({ body: voiceAbsenceBody }),
  async (req, res) => {
    const body = req.body as VoiceAbsenceBody;

    await courseService.findById(req.institutionId!, req.courseIds ?? null, body.course_id);

    const job = await voiceAbsenceQueue.add('parse' as const, {
      audioBase64:   req.file!.buffer.toString('base64'),
      mimeType:      req.file!.mimetype,
      institutionId: req.institutionId!,
      courseId:      body.course_id,
      academicYearId: body.academic_year_id,
    });

    res.status(202).json({ jobId: job.id });
  }
);

router.post('/photo-absence', requirePermission('absences', 'create'),
  upload.single('image'),
  requireFile('image', 'Imagen requerida'),
  validate({ body: photoAbsenceBody }),
  async (req, res) => {
    const body = req.body as PhotoAbsenceBody;

    await courseService.findById(req.institutionId!, req.courseIds ?? null, body.course_id);

    const job = await photoAbsenceQueue.add('parse' as const, {
      imageBase64:   req.file!.buffer.toString('base64'),
      mimeType:      req.file!.mimetype,
      institutionId: req.institutionId!,
      courseId:      body.course_id,
      academicYearId: body.academic_year_id,
      date:          body.date,
    });

    res.status(202).json({ jobId: job.id });
  }
);

export default router;
