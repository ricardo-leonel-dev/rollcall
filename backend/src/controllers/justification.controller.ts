import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { createUpload, requireFiles } from '../middleware/upload.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, attachmentParams, IdParams, AttachmentParams } from '../schemas/common.schema';
import { justificationListQuery, justificationCreate, justificationUpdate, JustificationListQuery, JustificationCreate, JustificationUpdate } from '../schemas/justification.schema';
import * as svc from '../services/justification.service';

const router = Router();
const R = 'justifications';

const attachmentsDir = path.join(process.cwd(), 'uploads', 'justifications');
const attachmentStorage = multer.diskStorage({
  destination: attachmentsDir,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${req.params.id}-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
  },
});
const ALLOWED_MIME = [
  'image/jpeg', 'image/png', 'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];
const uploadAttachments = createUpload({
  storage: attachmentStorage,
  maxBytes: 8 * 1024 * 1024,
  maxFiles: 5,
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      cb(Object.assign(new Error('Solo se permiten imágenes (JPG/PNG/WEBP), PDF o Word (.doc/.docx)'), { status: 400 }));
      return;
    }
    cb(null, true);
  },
});

router.use(requireInstitution);

router.get('/', requirePermission(R,'read'), validate({ query: justificationListQuery }), async (req, res) => {
  const query = req.query as unknown as JustificationListQuery;
  res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, query.enrollment_id, query.course_id, query.academic_year_id, query.date_from, query.date_to));
});

router.post('/',   requirePermission(R,'create'), validate({ body: justificationCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body as JustificationCreate, req.user?.id ?? null)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: justificationUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as JustificationUpdate, req.user?.id ?? null)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.user?.id ?? null); res.status(204).send(); });

router.post('/:id/attachments', requirePermission(R,'create'), validate({ params: idParams }), uploadAttachments.array('files', 5), requireFiles('files', 'Debe adjuntar al menos un archivo'), async (req, res) => {
  const result = await svc.addAttachments(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.files as Express.Multer.File[]);
  res.status(201).json(result);
});

router.delete('/:id/attachments/:attachmentId', requirePermission(R,'delete'), validate({ params: attachmentParams }), async (req, res) => {
  const { id, attachmentId } = req.params as unknown as AttachmentParams;
  await svc.removeAttachment(req.institutionId!, req.courseIds ?? null, id, attachmentId);
  res.status(204).send();
});

export default router;
