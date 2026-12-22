import { Request, Response, NextFunction, Router } from 'express';
import { requirePermission, requireSuperadmin } from '../middleware/role.middleware';
import { requireInstitution } from '../middleware/institution.middleware';
import { validate, RequestValidationError } from '../middleware/validate.middleware';
import * as svc from '../services/domain-event.service';
import {
  auditEventQuery,
  platformAuditEventQuery,
  platformAuditEventSummaryQuery,
  INVALID_QUERY,
  AuditEventQuery,
  PlatformAuditEventSummaryQuery,
} from '../schemas/audit-event.schema';

const router = Router();
const R = 'audit-events';

// The audit trail is institution-wide and is not filtered by course, so a
// caller scoped to a few courses cannot read it — the answer would be
// incomplete by construction.
//
// The enrollment filter is the exception: it answers for one enrollment
// only, and the enrollment's own scope decides whether the caller may see
// it. Without the filter the listing stays institution-wide.
function requireInstitutionWide(req: Request, res: Response, next: NextFunction): void {
  if (req.query.enrollment_id !== undefined) { next(); return; }
  if (req.courseIds !== null && req.courseIds !== undefined) {
    res.status(403).json({ error: 'El historial de auditoría requiere acceso a toda la institución' });
    return;
  }
  next();
}

// The scope decides which listing answers. Without it, the institution one
// answers; with 'platform', the events that belong to no institution do.
function platformScope(req: Request, _res: Response, next: NextFunction): void {
  const scope = req.query.scope;

  if (scope === undefined) { next('route'); return; }

  // A repeated or non-string scope is a bad query value, like any other.
  if (typeof scope !== 'string' || scope !== 'platform') {
    next(new RequestValidationError([{ location: 'query', path: 'scope', message: INVALID_QUERY }]));
    return;
  }

  next();
}

// The platform view reads the events that have no institution: a superadmin's
// login, and the attempts whose username matches no user. Those events have
// no tenant to file them under, so only the superadmin reads them — a role
// permission cannot open that door.
const PLATFORM_ONLY = requireSuperadmin('Solo un superadmin puede ver los eventos de plataforma');

router.get('/', platformScope, PLATFORM_ONLY, validate({ query: platformAuditEventQuery }), async (req, res) => {
  res.json(await svc.findPlatform(req.query as unknown as AuditEventQuery));
});

// The counts of the same view, for the same filters: it has no page to walk,
// so the paging parameters of the listing do not reach it.
router.get('/summary', PLATFORM_ONLY, validate({ query: platformAuditEventSummaryQuery }), async (req, res) => {
  res.json(await svc.findPlatformSummary(req.query as unknown as PlatformAuditEventSummaryQuery));
});

// The institution listing needs an institution: a superadmin that did not
// choose one gets the same 400 as before, instead of the platform view by
// accident.
router.get('/', requireInstitution, requirePermission(R,'read'), requireInstitutionWide, validate({ query: auditEventQuery }), async (req, res) => {
  res.json(await svc.findAll(req.institutionId!, req.courseIds ?? null, req.query as unknown as AuditEventQuery));
});

export default router;
