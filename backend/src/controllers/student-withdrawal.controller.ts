import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  studentIdParams,
  withdrawalCreateBody,
  withdrawalListQuery,
  withdrawalStatsQuery,
  withdrawalVisibilityBody,
  StudentIdParams,
  WithdrawalCreateBody,
  WithdrawalListQuery,
  WithdrawalStatsQuery,
  WithdrawalVisibilityBody,
} from '../schemas/student-withdrawal.schema';
import * as svc from '../services/student-withdrawal.service';

const router = Router();
const R = 'student-withdrawals';

router.use(requireInstitution);

router.get('/',                            requirePermission(R,'read'),   validate({ query: withdrawalListQuery }), async (req, res) => res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, req.query as unknown as WithdrawalListQuery)));
router.get('/stats',                       requirePermission(R,'read'),   validate({ query: withdrawalStatsQuery }), async (req, res) => res.json(await svc.getStats(req.institutionId!, req.courseIds ?? null, req.query as unknown as WithdrawalStatsQuery)));
router.get('/students/:studentId/history', requirePermission(R,'read'),   validate({ params: studentIdParams }), async (req, res) => res.json(await svc.findStudentHistory(req.institutionId!, req.courseIds ?? null, (req.params as unknown as StudentIdParams).studentId)));
router.post('/',                           requirePermission(R,'create'), validate({ body: withdrawalCreateBody }), async (req, res) => res.status(201).json(await svc.withdraw(req.institutionId!, req.courseIds ?? null, req.user?.id ?? null, req.body as WithdrawalCreateBody)));
router.patch('/:id',                       requirePermission(R,'update'), validate({ params: idParams, body: withdrawalVisibilityBody }), async (req, res) => res.json(await svc.updateStatsVisibility(req.institutionId!, req.courseIds ?? null, req.user?.id ?? null, (req.params as unknown as IdParams).id, req.body as WithdrawalVisibilityBody)));
router.post('/:id/revert',                 requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => res.json(await svc.revert(req.institutionId!, req.courseIds ?? null, req.user?.id ?? null, (req.params as unknown as IdParams).id)));

export default router;
