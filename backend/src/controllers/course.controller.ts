import { Router } from 'express';
import { requirePermission, requireSuperadmin } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import { CourseCreate, CourseUpdate, courseCreate, courseUpdate } from '../schemas/course.schema';
import * as svc from '../services/course.service';

const router = Router();
const R = 'courses';

// Deleting a course is a platform-level write: no role may delegate it
// through role_permissions, so the guard reads the verified role name.
const DELETE_ONLY_SUPERADMIN = requireSuperadmin('Solo un superadmin puede borrar cursos');

router.use(requireInstitution);

router.get('/',    requirePermission(R,'read'),   async (req, res) => res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null)));
router.post('/',   requirePermission(R,'create'), validate({ body: courseCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.body as CourseCreate)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: courseUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as CourseUpdate)));
router.delete('/:id', DELETE_ONLY_SUPERADMIN, validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id); res.status(204).send(); });

export default router;
