import { Router } from 'express';
import multer from 'multer';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { voiceAbsenceQueue } from '../queues/voice-absence.queue';
import { photoAbsenceQueue } from '../queues/photo-absence.queue';
import { createUpload } from '../middleware/upload.middleware';

const router = Router();
const upload = createUpload({ storage: multer.memoryStorage(), maxBytes: 25 * 1024 * 1024 });

router.use(requireInstitution);

router.post('/voice-absence', requirePermission('absences', 'create'),
  upload.single('audio'),
  async (req, res) => {
    if (!req.file) { res.status(400).json({ error: 'Audio requerido' }); return; }

    const courseId       = req.body.course_id       ? +req.body.course_id       : undefined;
    const academicYearId = req.body.academic_year_id ? +req.body.academic_year_id : undefined;

    if (!courseId || !academicYearId) {
      res.status(400).json({ error: 'Debes seleccionar un curso antes de registrar una inasistencia por voz' });
      return;
    }

    const job = await voiceAbsenceQueue.add('parse' as const, {
      audioBase64:   req.file.buffer.toString('base64'),
      mimeType:      req.file.mimetype,
      institutionId: req.institutionId!,
      courseId,
      academicYearId,
    });

    res.status(202).json({ jobId: job.id });
  }
);

router.post('/photo-absence', requirePermission('absences', 'create'),
  upload.single('image'),
  async (req, res) => {
    if (!req.file) { res.status(400).json({ error: 'Imagen requerida' }); return; }

    const courseId       = req.body.course_id        ? +req.body.course_id        : undefined;
    const academicYearId = req.body.academic_year_id  ? +req.body.academic_year_id  : undefined;

    if (!courseId || !academicYearId) {
      res.status(400).json({ error: 'Debes seleccionar un curso antes de procesar una foto' });
      return;
    }

    const job = await photoAbsenceQueue.add('parse' as const, {
      imageBase64:   req.file.buffer.toString('base64'),
      mimeType:      req.file.mimetype,
      institutionId: req.institutionId!,
      courseId,
      academicYearId,
      date:          req.body.date || undefined,
    });

    res.status(202).json({ jobId: job.id });
  }
);

export default router;
