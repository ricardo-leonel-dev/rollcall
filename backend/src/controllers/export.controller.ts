import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import * as svc from '../services/export.service';
import { getSigners } from '../services/user.service';
import { clientInfo } from '../middleware/client-info';
import { validate } from '../middleware/validate.middleware';
import { exportQuery, ExportRequest } from '../schemas/export.schema';

const router = Router();

router.use(requireInstitution);

router.get('/excel', requirePermission('export','read'), validate({ query: exportQuery }), async (req, res) => {
  if (!req.institutionId) {
    res.status(400).json({ error: 'Institución requerida' });
    return;
  }

  const request = req.query as unknown as ExportRequest;

  if (req.courseIds) {
    const unauthorized = request.courseIds.filter(id => !req.courseIds!.includes(id));
    if (unauthorized.length > 0) {
      res.status(404).json({ error: 'Curso no encontrado' });
      return;
    }
  }

  const signers = await getSigners(req.institutionId);
  const ocrResp = await svc.exportExcel(req.institutionId, request, signers, req.user!.id, clientInfo(req));

  const contentType = ocrResp.headers.get('content-type') || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const disposition = ocrResp.headers.get('content-disposition') || 'attachment; filename="asistencia.xlsx"';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', disposition);

  const buf = Buffer.from(await ocrResp.arrayBuffer());
  res.send(buf);
});

export default router;
