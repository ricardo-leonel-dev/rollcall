import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import * as svc from '../services/dashboard.service';
import { dashboardSummaryQuery, DashboardSummaryQuery } from '../schemas/dashboard.schema';

const router = Router();

router.use(requireInstitution);

router.get('/summary', requirePermission('dashboard','read'), validate({ query: dashboardSummaryQuery }), async (req, res) => {
  const query = req.query as unknown as DashboardSummaryQuery;
  res.json(await svc.getSummary(req.institutionId!, req.courseIds ?? null, query.course_id, query.academic_year_id, query.date_from, query.date_to));
});

export default router;
