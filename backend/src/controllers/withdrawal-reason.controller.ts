import { Router } from 'express';
import { requirePermission, requireAnyPermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { withdrawalReasonCreate, withdrawalReasonUpdate, WithdrawalReasonCreate, WithdrawalReasonUpdate } from '../schemas/withdrawal-reason.schema';
import * as svc from '../services/withdrawal-reason.service';

const router = Router();
const R = 'withdrawal-reasons';

router.use(requireInstitution);

router.get('/',       requireAnyPermission([{ resource: R, action: 'read' }, { resource: 'student-withdrawals', action: 'read' }, { resource: 'student-withdrawals', action: 'create' }]), async (req, res) => res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, req.query.include_inactive as string)));
router.post('/',      requirePermission(R,'create'), validate({ body: withdrawalReasonCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body as WithdrawalReasonCreate)));
router.put('/:id',    requirePermission(R,'update'), validate({ body: withdrawalReasonUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, +req.params.id, req.body as WithdrawalReasonUpdate)));
router.delete('/:id', requirePermission(R,'delete'), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, +req.params.id); res.status(204).send(); });

export default router;
