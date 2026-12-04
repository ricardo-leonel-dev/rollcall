import { Router } from 'express';
import { requirePermission, requireSuperadmin } from '../middleware/role.middleware';
import * as svc from '../services/role.service';

const router = Router();
const R = 'roles';

const SUPERADMIN_ONLY = requireSuperadmin('Solo un superadmin puede modificar roles y permisos');

router.get('/',       requirePermission(R,'read'),   async (_req, res) => res.json(await svc.findAll()));
router.post('/',      SUPERADMIN_ONLY,              async (req, res) => res.status(201).json(await svc.create(req.body)));
router.put('/:id',    SUPERADMIN_ONLY,              async (req, res) => res.json(await svc.update(+req.params.id, req.body)));
router.delete('/:id', SUPERADMIN_ONLY,              async (req, res) => { await svc.remove(+req.params.id); res.status(204).send(); });

router.get('/permissions/:roleId', requirePermission(R,'read'), async (req, res) => res.json(await svc.getPermissions(+req.params.roleId)));
router.put('/permissions/:roleId', SUPERADMIN_ONLY,            async (req, res) => res.json(await svc.updatePermissions(+req.params.roleId, req.body)));

export default router;
