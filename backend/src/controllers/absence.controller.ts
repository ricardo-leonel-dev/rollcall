import { Router } from 'express';
import { requirePermission } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate } from '../middleware/validate.middleware';
import { idParams, IdParams } from '../schemas/common.schema';
import { absenceListQuery, absenceCreate, absenceUpdate, absenceNotifiedBody, AbsenceListQuery, AbsenceCreate, AbsenceUpdate, AbsenceNotifiedBody } from '../schemas/absence.schema';
import * as svc from '../services/absence.service';

const router = Router();
const R = 'absences';

router.use(requireInstitution);

router.get('/', requirePermission(R,'read'), validate({ query: absenceListQuery }), async (req, res) => {
  const query = req.query as unknown as AbsenceListQuery;
  res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, {
    enrollmentId:   query.enrollment_id,
    courseId:       query.course_id,
    academicYearId: query.academic_year_id,
    dateFrom:       query.date_from,
    dateTo:         query.date_to,
    type:           query.type,
    isJustified:    query.is_justified,
  }));
});

router.post('/',   requirePermission(R,'create'), validate({ body: absenceCreate }), async (req, res) => res.status(201).json(await svc.createRange(req.institutionId!, req.courseIds ?? null, req.body as AbsenceCreate, req.user?.id ?? null)));
// Two segments, so it never matches PUT /:id.
router.put('/:id/notified', requirePermission(R,'update'), validate({ params: idParams, body: absenceNotifiedBody }), async (req, res) => res.json(await svc.setNotified(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, (req.body as AbsenceNotifiedBody).notified, req.user?.id ?? null)));
router.put('/:id', requirePermission(R,'update'), validate({ params: idParams, body: absenceUpdate }), async (req, res) => res.json(await svc.update(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.body as AbsenceUpdate, req.user?.id ?? null)));
router.delete('/:id', requirePermission(R,'delete'), validate({ params: idParams }), async (req, res) => { await svc.remove(req.institutionId!, req.courseIds ?? null, (req.params as unknown as IdParams).id, req.user?.id ?? null); res.status(204).send(); });

export default router;
