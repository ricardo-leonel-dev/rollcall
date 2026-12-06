import { Router } from 'express';
import * as svc from '../services/permission.service';

const router = Router();

// The caller's own effective permissions — the JWT is the only credential it
// needs, so a role without roles:read can still ask what it may do.
router.get('/me', async (req, res) => res.json(await svc.getEffectivePermissions(req.user!.roleId, req.user!.roleName)));

export default router;
