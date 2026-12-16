import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  userCreateBody,
  userCoursesBody,
  userListQuery,
  userModulesBody,
  userUpdateBody,
  UserCreateBody,
  UserCoursesBody,
  UserListQuery,
  UserModulesBody,
  UserUpdateBody,
} from '../schemas/user.schema';
import * as svc from '../services/user.service';

const router = Router();
const R = 'users';

router.get('/', requireInstitution, requirePermission(R,'read'), validate({ query: userListQuery }), async (req, res) => {
  const { academic_year_id: academicYearId } = req.query as unknown as UserListQuery;
  res.json(await svc.findAll(req.institutionId!, academicYearId));
});

router.post('/', requirePermission(R,'create'), validate({ body: userCreateBody }), async (req, res) => {
  const body = req.body as UserCreateBody;
  const isActorSuperAdmin = req.user!.roleName === 'superadmin';
  const targetInstitutionId = isActorSuperAdmin
    ? (body.institutionId ?? null)
    : req.institutionId!;
  res.status(201).json(await svc.create(isActorSuperAdmin, targetInstitutionId, body, req.user!.id));
});

router.put('/:id', requireInstitution, requirePermission(R,'update'), validate({ params: idParams, body: userUpdateBody }), async (req, res) => {
  const { id } = req.params as unknown as IdParams;
  const isActorSuperAdmin = req.user!.roleName === 'superadmin';
  res.json(await svc.update(req.institutionId!, isActorSuperAdmin, id, req.body as UserUpdateBody, req.user!.id));
});

router.delete('/:id', requireInstitution, requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => {
  const { id } = req.params as unknown as IdParams;
  await svc.remove(req.institutionId!, id, req.user!.id);
  res.status(204).send();
});

router.put('/:id/courses', requireInstitution, requirePermission(R,'update'), validate({ params: idParams, body: userCoursesBody }), async (req, res) => {
  const { id } = req.params as unknown as IdParams;
  const { academicYearId, courseIds } = req.body as UserCoursesBody;
  await svc.setCourses(req.institutionId!, id, academicYearId, courseIds, req.user!.id);
  res.json({ message: 'Cursos actualizados' });
});

router.put('/:id/modules', requireInstitution, requirePermission(R,'update'), validate({ params: idParams, body: userModulesBody }), async (req, res) => {
  const { id } = req.params as unknown as IdParams;
  const { moduleKeys } = req.body as UserModulesBody;
  await svc.setModules(req.institutionId!, id, moduleKeys, req.user!.id);
  res.json({ message: 'Módulos actualizados' });
});

export default router;
