import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import * as svc from '../services/user.service';

const router = Router();
const R = 'users';

router.get('/', requireInstitution, requirePermission(R,'read'), async (req, res) => {
  const academicYearId = req.query.academic_year_id ? +req.query.academic_year_id : undefined;
  res.json(await svc.findAll(req.institutionId!, academicYearId));
});

router.post('/', requirePermission(R,'create'), async (req, res) => {
  const isActorSuperAdmin = req.user!.roleName === 'superadmin';
  const targetInstitutionId = isActorSuperAdmin
    ? (req.body.institutionId ?? null)
    : req.institutionId!;
  res.status(201).json(await svc.create(isActorSuperAdmin, targetInstitutionId, req.body, req.user!.id));
});

router.put('/:id', requireInstitution, requirePermission(R,'update'), async (req, res) => {
  const isActorSuperAdmin = req.user!.roleName === 'superadmin';
  res.json(await svc.update(req.institutionId!, isActorSuperAdmin, +req.params.id, req.body, req.user!.id));
});

router.delete('/:id', requireInstitution, requirePermission(R,'delete'), async (req, res) => {
  await svc.remove(req.institutionId!, +req.params.id, req.user!.id);
  res.status(204).send();
});

router.put('/:id/courses', requireInstitution, requirePermission(R,'update'), async (req, res) => {
  await svc.setCourses(req.institutionId!, +req.params.id, +req.body.academicYearId, req.body.courseIds ?? [], req.user!.id);
  res.json({ message: 'Cursos actualizados' });
});

router.put('/:id/modules', requireInstitution, requirePermission(R,'update'), async (req, res) => {
  await svc.setModules(req.institutionId!, +req.params.id, req.body.moduleKeys ?? [], req.user!.id);
  res.json({ message: 'Módulos actualizados' });
});

export default router;
