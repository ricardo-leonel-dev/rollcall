import { Router } from 'express';
import { requirePermission, requireSuperadmin } from '../middleware/role.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import {
  roleCreateBody,
  roleIdParams,
  rolePermissionsBody,
  roleUpdateBody,
  RoleCreateBody,
  RoleIdParams,
  RolePermissionsBody,
  RoleUpdateBody,
} from '../schemas/role.schema';
import * as svc from '../services/role.service';

const router = Router();
const R = 'roles';

const SUPERADMIN_ONLY = requireSuperadmin('Solo un superadmin puede modificar roles y permisos');

router.get('/',       requirePermission(R,'read'),   async (_req, res) => res.json(await svc.findAll()));
router.post('/',      SUPERADMIN_ONLY,              validate({ body: roleCreateBody }), async (req, res) => res.status(201).json(await svc.create(req.body as RoleCreateBody)));
router.put('/:id',    SUPERADMIN_ONLY,              validate({ params: idParams, body: roleUpdateBody }), async (req, res) => res.json(await svc.update((req.params as unknown as IdParams).id, req.body as RoleUpdateBody)));
router.delete('/:id', SUPERADMIN_ONLY,              validate({ params: idParams }), async (req, res) => { await svc.remove((req.params as unknown as IdParams).id); res.status(204).send(); });

router.get('/permissions/:roleId', requirePermission(R,'read'), validate({ params: roleIdParams }), async (req, res) => res.json(await svc.getPermissions((req.params as unknown as RoleIdParams).roleId)));
router.put('/permissions/:roleId', SUPERADMIN_ONLY,            validate({ params: roleIdParams, body: rolePermissionsBody }), async (req, res) => res.json(await svc.updatePermissions((req.params as unknown as RoleIdParams).roleId, req.body as RolePermissionsBody)));

export default router;
