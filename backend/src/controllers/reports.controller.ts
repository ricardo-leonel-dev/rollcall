import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import * as svc from '../services/reports.service';
import { studentSummaryQuery, StudentSummaryQuery } from '../schemas/reports.schema';

const router = Router();
router.use(requireInstitution);

router.get('/student-summary', requirePermission('reports', 'read'), validate({ query: studentSummaryQuery }), async (req, res) => {
  const query = req.query as unknown as StudentSummaryQuery;

  const data = await svc.getStudentSummary(
    req.institutionId!,
    req.courseIds ?? null,
    query.course_ids,
    query.academic_year_id,
    query.date_from,
    query.date_to,
  );

  res.json(data);
});

export default router;
