import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  studentCreateBody,
  studentListQuery,
  studentUpdateBody,
  StudentCreateBody,
  StudentListQuery,
  StudentUpdateBody,
} from '../schemas/student.schema';
import * as svc from '../services/student.service';

const router = Router();
const R = 'students';

router.use(requireInstitution);

router.get('/',    requirePermission(R,'read'),   validate({ query: studentListQuery }), async (req, res) => {
  const query = req.query as unknown as StudentListQuery;
  res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, query.search, query.academic_year_id));
});
router.post('/',   requirePermission(R,'create'), validate({ body: studentCreateBody }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.body as StudentCreateBody)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: studentUpdateBody }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as StudentUpdateBody)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.user?.id ?? null); res.status(204).send(); });

export default router;
