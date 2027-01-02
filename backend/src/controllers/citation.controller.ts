import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { createUpload, requireFiles } from '../middleware/upload.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, attachmentParams, IdParams, AttachmentParams } from '../schemas/common.schema';
import { citationListQuery, citationCreate, citationUpdate, citationReschedule, citationSettingsUpdate, citationAgendaQuery, citationOutcomeBody, CitationListQuery, CitationCreate, CitationUpdate, CitationReschedule, CitationSettingsUpdate, CitationAgendaQuery, ManualOutcome } from '../schemas/citation.schema';
import * as agendaSvc from '../services/citation-agenda.service';
import * as svc from '../services/citation.service';
import { getSlotMinutes, updateSlotMinutes } from '../services/citation-slot';

const router = Router();
const R = 'citaciones';

const attachmentsDir = path.join(process.cwd(), 'uploads', 'citaciones');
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

router.get('/', requirePermission(R,'read'), validate({ query: citationListQuery }), async (req, res) => {
  const query = req.query as unknown as CitationListQuery;

  if (query.course_id !== undefined) {
    res.json(await svc.findRoster(req.institutionId!, req.courseIds ?? null, query.course_id, query.academic_year_id as number));
    return;
  }
  res.json(await svc.findByEnrollment(req.institutionId!, req.courseIds ?? null, query.enrollment_id as number, query.status));
});

// Declared before `PUT /:id`: otherwise the literal path would be read as
// an id and the request refused by the params validation.
router.get('/agenda', requirePermission(R,'read'), validate({ query: citationAgendaQuery }), async (req, res) => {
  res.json(await agendaSvc.findAgenda(req.institutionId!, req.courseIds ?? null, req.user?.id ?? null, req.query as unknown as CitationAgendaQuery));
});
router.get('/settings', requirePermission(R,'read'), async (req, res) => {
  res.json({ slotMinutes: await getSlotMinutes(req.institutionId!) });
});
router.put('/settings', requirePermission('citation-reasons','update'), validate({ body: citationSettingsUpdate }), async (req, res) => {
  res.json({ slotMinutes: await updateSlotMinutes(req.institutionId!, (req.body as CitationSettingsUpdate).slotMinutes) });
});

router.post('/',   requirePermission(R,'create'), validate({ body: citationCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body as CitationCreate, req.user?.id ?? null)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: citationUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as CitationUpdate, req.user?.id ?? null)));
router.put('/:id/close', requirePermission(R,'update'), validate({ params: idParams, body: citationOutcomeBody }), async (req, res) => res.json(await svc.close(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.user?.id ?? null, (req.body as { outcome: ManualOutcome }).outcome)));
router.post('/:id/reschedule', requirePermission(R,'update'), validate({ params: idParams, body: citationReschedule }), async (req, res) => res.status(201).json(await svc.reschedule(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as CitationReschedule, req.user?.id ?? null)));
router.put('/:id/outcome', requirePermission(R,'update'), validate({ params: idParams, body: citationOutcomeBody }), async (req, res) => res.json(await svc.setOutcome(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, (req.body as { outcome: ManualOutcome }).outcome, req.user?.id ?? null)));
router.post('/:id/notices', requirePermission(R,'update'), validate({ params: idParams }), async (req, res) => res.status(201).json(await svc.addNotice(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.user?.id ?? null)));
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
