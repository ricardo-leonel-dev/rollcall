import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import {
  enrollmentIdParams,
  historyRangeQuery,
  EnrollmentIdParams,
  HistoryRangeQuery,
} from '../schemas/student-history.schema';
import * as svc from '../services/student-history.service';

const router = Router();
const R = 'students';

router.use(requireInstitution);

router.get('/:enrollmentId/summary',  requirePermission(R,'read'), validate({ params: enrollmentIdParams, query: historyRangeQuery }), async (req, res) => res.json(await svc.getSummary(req.institutionId!, req.courseIds ?? null, (req.params as unknown as EnrollmentIdParams).enrollmentId, { dateFrom: (req.query as unknown as HistoryRangeQuery).date_from, dateTo: (req.query as unknown as HistoryRangeQuery).date_to })));
router.get('/:enrollmentId/timeline', requirePermission(R,'read'), validate({ params: enrollmentIdParams, query: historyRangeQuery }), async (req, res) => res.json(await svc.getTimeline(req.institutionId!, req.courseIds ?? null, (req.params as unknown as EnrollmentIdParams).enrollmentId, { dateFrom: (req.query as unknown as HistoryRangeQuery).date_from, dateTo: (req.query as unknown as HistoryRangeQuery).date_to })));

export default router;
