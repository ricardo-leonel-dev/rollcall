import { Router } from 'express';
import multer from 'multer';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import * as svc from '../services/import.service';
import { clientInfo } from '../middleware/client-info';
import { createUpload } from '../middleware/upload.middleware';

const router = Router();
const upload = createUpload({ storage: multer.memoryStorage(), maxBytes: 20 * 1024 * 1024 });

router.use(requireInstitution);

router.post('/roster', requirePermission('import','create'),
  upload.single('file'),
  async (req, res) => {
    if (!req.file) { res.status(400).json({ error: 'Archivo requerido' }); return; }
    const result = await svc.importRoster(req.institutionId!, req.file.buffer, req.user?.id ?? null, req.file.originalname, clientInfo(req));
    res.json(result);
  }
);

export default router;
