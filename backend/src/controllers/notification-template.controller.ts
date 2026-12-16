import { Router } from 'express';
import { validate } from '../middleware/validate.middleware';
import { templateUpsertBody, TemplateUpsertBody } from '../schemas/notification-template.schema';
import * as svc from '../services/notification-template.service';

const router = Router();

router.get('/', async (req, res) => {
  res.json(await svc.findAllForUser(req.user!.id));
});

router.put('/', validate({ body: templateUpsertBody }), async (req, res) => {
  const { actionKey, template } = req.body as TemplateUpsertBody;
  res.json(await svc.upsert(req.user!.id, actionKey, template));
});

router.delete('/:actionKey', async (req, res) => {
  res.json(await svc.restoreDefault(req.user!.id, req.params.actionKey));
});

export default router;
