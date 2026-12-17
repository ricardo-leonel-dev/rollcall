import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  QuarterCreate,
  QuarterListQuery,
  QuarterUpdate,
  quarterCreate,
  quarterListQuery,
  quarterUpdate,
} from '../schemas/quarter.schema';
import * as svc from '../services/quarter.service';

const router = Router();
const R = 'academic_years';

router.use(requireInstitution);

router.get('/',        requirePermission(R,'read'),   validate({ query: quarterListQuery }), async (req, res) => {
  const { academic_year_id } = req.query as unknown as QuarterListQuery;
  res.json(await svc.findAllForYear(req.institutionId!, academic_year_id));
});
router.post('/',       requirePermission(R,'create'), validate({ body: quarterCreate }), async (req, res) => {
  res.status(201).json(await svc.create(req.institutionId!, req.body as QuarterCreate));
});
router.put('/:id',     requirePermission(R,'update'), validate({ params: idParams, body: quarterUpdate }), async (req, res) => {
  res.json(await svc.update(req.institutionId!, (req.params as unknown as IdParams).id, req.body as QuarterUpdate));
});
router.delete('/:id',  requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, (req.params as unknown as IdParams).id, req.user!.id); res.status(204).send(); });

export default router;
