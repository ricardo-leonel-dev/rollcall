import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  enrollmentCreateBody,
  enrollmentListQuery,
  enrollmentUpdateBody,
  EnrollmentCreateBody,
  EnrollmentListQuery,
  EnrollmentUpdateBody,
} from '../schemas/enrollment.schema';
import * as svc from '../services/enrollment.service';

const router = Router();
const R = 'enrollments';

router.use(requireInstitution);

router.get('/', requirePermission(R,'read'), validate({ query: enrollmentListQuery }), async (req, res) => {
  const query = req.query as unknown as EnrollmentListQuery;
  res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, query.course_id, query.academic_year_id, query.student_id, query.course_ids));
});

router.post('/',   requirePermission(R,'create'), validate({ body: enrollmentCreateBody }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body as EnrollmentCreateBody, req.user?.id ?? null)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: enrollmentUpdateBody }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as EnrollmentUpdateBody, req.user?.id ?? null)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.user?.id ?? null); res.status(204).send(); });

export default router;
