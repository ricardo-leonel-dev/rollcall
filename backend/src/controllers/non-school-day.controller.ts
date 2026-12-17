import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  nonSchoolDayCreate,
  nonSchoolDayListQuery,
  NonSchoolDayCreate,
  NonSchoolDayListQuery,
} from '../schemas/non-school-day.schema';
import * as svc from '../services/non-school-day.service';

const router = Router();
const R = 'non-school-days';

router.use(requireInstitution);

router.get('/',       validate({ query: nonSchoolDayListQuery }), async (req, res) => res.json(await svc.findAll(req.institutionId!, req.query as unknown as NonSchoolDayListQuery)));
router.post('/',      requirePermission(R,'create'), validate({ body: nonSchoolDayCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.body as NonSchoolDayCreate, req.user!.id)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, (req.params as unknown as IdParams).id, req.user!.id); res.status(204).send(); });

export default router;
