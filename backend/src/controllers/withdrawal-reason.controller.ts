import { Router } from 'express';
import { requirePermission, requireAnyPermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import { withdrawalReasonCreate, withdrawalReasonUpdate, withdrawalReasonListQuery, WithdrawalReasonCreate, WithdrawalReasonUpdate, WithdrawalReasonListQuery } from '../schemas/withdrawal-reason.schema';
import * as svc from '../services/withdrawal-reason.service';

const router = Router();
const R = 'withdrawal-reasons';

router.use(requireInstitution);

router.get('/',       requireAnyPermission([{ resource: R, action: 'read' }, { resource: 'student-withdrawals', action: 'read' }, { resource: 'student-withdrawals', action: 'create' }]), validate({ query: withdrawalReasonListQuery }), async (req, res) => res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, (req.query as unknown as WithdrawalReasonListQuery).include_inactive)));
router.post('/',      requirePermission(R,'create'), validate({ body: withdrawalReasonCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body as WithdrawalReasonCreate)));
router.put('/:id',    requirePermission(R,'update'), validate({ params: idParams, body: withdrawalReasonUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as WithdrawalReasonUpdate)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id); res.status(204).send(); });

export default router;
