import { Router } from 'express';
import { requirePermission, requireAnyPermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import { citationReasonCreate, citationReasonUpdate, citationReasonUsageQuery, CitationReasonCreate, CitationReasonUpdate, CitationReasonUsageQuery } from '../schemas/citation-reason.schema';
import * as svc from '../services/citation-reason.service';

const router = Router();
const R = 'citation-reasons';

router.use(requireInstitution);

router.get('/',       requireAnyPermission([{ resource: 'citaciones', action: 'read' }, { resource: 'citaciones', action: 'create' }, { resource: R, action: 'read' }]), async (req, res) => res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null)));
router.get('/usage',  requireAnyPermission([{ resource: 'citaciones', action: 'read' }, { resource: 'citaciones', action: 'create' }, { resource: R, action: 'read' }]), validate({ query: citationReasonUsageQuery }), async (req, res) => res.json(await svc.getUsage(req.institutionId!, req.courseIds ?? null, (req.query as unknown as CitationReasonUsageQuery).academic_year_id)));
router.post('/',      requirePermission(R,'create'), validate({ body: citationReasonCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body as CitationReasonCreate)));
router.put('/:id',    requirePermission(R,'update'), validate({ params: idParams, body: citationReasonUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as CitationReasonUpdate)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id); res.status(204).send(); });

export default router;
