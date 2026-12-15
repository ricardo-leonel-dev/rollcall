import { Router, RequestHandler } from 'express';
import multer from 'multer';
import path from 'path';
import { requirePermission } from '../middleware/role.middleware';
import { createUpload, requireFile } from '../middleware/upload.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import { InstitutionCreate, InstitutionUpdate, institutionCreate, institutionUpdate } from '../schemas/institution.schema';
import * as svc from '../services/institution.service';

const router = Router();
const R = 'institutions';

const logosDir = path.join(process.cwd(), 'uploads', 'logos');
const logoStorage = multer.diskStorage({
  destination: logosDir,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${req.params.id}-${Date.now()}${ext}`);
  },
});
const uploadLogo = createUpload({
  storage: logoStorage,
  maxBytes: 2 * 1024 * 1024,
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'].includes(file.mimetype)) {
      cb(Object.assign(new Error('Solo se permiten imágenes JPG, PNG, WEBP o SVG'), { status: 400 }));
      return;
    }
    cb(null, true);
  },
});

router.get('/',    requirePermission(R,'read'),   async (_req, res) => res.json(await svc.findAll()));
router.post('/',   requirePermission(R,'create'), validate({ body: institutionCreate }), async (req, res) => res.status(201).json(await svc.create(req.body as InstitutionCreate)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: institutionUpdate }), async (req, res) => res.json(await svc.update((req.params as unknown as IdParams).id, req.body as InstitutionUpdate)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove((req.params as unknown as IdParams).id); res.status(204).send(); });

const institutionExists: RequestHandler = async (req, _res, next) => {
  try {
    await svc.findById((req.params as unknown as IdParams).id);
    next();
  } catch (err) {
    next(err);
  }
};

router.post('/:id/logo/upload', requirePermission(R,'update'), validate({ params: idParams }), institutionExists, uploadLogo.single('logo'), requireFile('logo', 'Logo requerido'), async (req, res) => {
  const logoUrl = `/api/uploads/logos/${req.file!.filename}`;
  res.json(await svc.updateLogo((req.params as unknown as IdParams).id, logoUrl));
});

export default router;
