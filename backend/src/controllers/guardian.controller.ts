import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  guardianCreateBody,
  guardianListQuery,
  guardianUpdateBody,
  GuardianCreateBody,
  GuardianListQuery,
  GuardianUpdateBody,
} from '../schemas/guardian.schema';
import * as svc from '../services/guardian.service';

const router = Router();
const R = 'guardians';

router.use(requireInstitution);

router.get('/',    requirePermission(R,'read'),   validate({ query: guardianListQuery }), async (req, res) => res.json(await svc.findAll(req.institutionId!, (req.query as unknown as GuardianListQuery).search)));
router.post('/',   requirePermission(R,'create'), validate({ body: guardianCreateBody }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.body as GuardianCreateBody)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: guardianUpdateBody }), async (req, res) => res.json(await svc.update(req.institutionId!, (req.params as unknown as IdParams).id, req.body as GuardianUpdateBody)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, (req.params as unknown as IdParams).id); res.status(204).send(); });

export default router;
