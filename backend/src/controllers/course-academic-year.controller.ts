import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  CourseAcademicYearCreate,
  CourseAcademicYearListQuery,
  CourseAcademicYearUpdate,
  courseAcademicYearCreate,
  courseAcademicYearListQuery,
  courseAcademicYearUpdate,
} from '../schemas/course-academic-year.schema';
import * as svc from '../services/course-academic-year.service';

const router = Router();
const R = 'courses';

router.use(requireInstitution);

router.get('/', requirePermission(R,'read'), validate({ query: courseAcademicYearListQuery }), async (req, res) => {
  const query = req.query as unknown as CourseAcademicYearListQuery;
  res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, query.course_id, query.academic_year_id));
});

router.post('/',   requirePermission(R,'create'), validate({ body: courseAcademicYearCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.courseIds ?? null, req.body as CourseAcademicYearCreate)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: courseAcademicYearUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as CourseAcademicYearUpdate)));

export default router;
