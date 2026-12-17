import { Router } from 'express';
import { requirePermission, requireSuperadmin } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import { AcademicYearCreate, AcademicYearUpdate, academicYearCreate, academicYearUpdate } from '../schemas/academic-year.schema';
import * as svc from '../services/academic-year.service';

const router = Router();
const R = 'academic_years';

// Deleting an academic year is a platform-level write: no role may delegate
// it through role_permissions, so the guard reads the verified role name.
const DELETE_ONLY_SUPERADMIN = requireSuperadmin('Solo un superadmin puede borrar años lectivos');

router.use(requireInstitution);

router.get('/',    requirePermission(R,'read'),   async (req, res) => res.json(await svc.findAll(req.institutionId!)));
router.post('/',   requirePermission(R,'create'), validate({ body: academicYearCreate }), async (req, res) => res.status(201).json(await svc.create(req.institutionId!, req.body as AcademicYearCreate)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: academicYearUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, (req.params as unknown as IdParams).id, req.body as AcademicYearUpdate)));
router.delete('/:id', DELETE_ONLY_SUPERADMIN, validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, (req.params as unknown as IdParams).id, req.user!.id); res.status(204).send(); });

export default router;
