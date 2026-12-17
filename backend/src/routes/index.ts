import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { institutionMiddleware } from '../middleware/institution.middleware';

import authRouter            from '../controllers/auth.controller';
import academicYearRouter    from '../controllers/academic-year.controller';
import quarterRouter         from '../controllers/quarter.controller';
import courseRouter          from '../controllers/course.controller';
import courseAYRouter        from '../controllers/course-academic-year.controller';
import guardianRouter        from '../controllers/guardian.controller';
import studentRouter         from '../controllers/student.controller';
import studentHistoryRouter  from '../controllers/student-history.controller';
import enrollmentRouter      from '../controllers/enrollment.controller';
import absenceRouter         from '../controllers/absence.controller';
import justificationRouter   from '../controllers/justification.controller';
import roleRouter            from '../controllers/role.controller';
import permissionRouter      from '../controllers/permission.controller';
import userRouter            from '../controllers/user.controller';
import dashboardRouter       from '../controllers/dashboard.controller';
import importRouter          from '../controllers/import.controller';
import exportRouter          from '../controllers/export.controller';
import reportsRouter         from '../controllers/reports.controller';
import institutionRouter     from '../controllers/institution.controller';
import aiRouter              from '../controllers/ai.controller';
import jobsRouter            from '../controllers/jobs.controller';
import notificationTemplateRouter from '../controllers/notification-template.controller';
import citationReasonRouter    from '../controllers/citation-reason.controller';
import citationRouter           from '../controllers/citation.controller';
import withdrawalReasonRouter   from '../controllers/withdrawal-reason.controller';
import nonSchoolDayRouter       from '../controllers/non-school-day.controller';
import studentWithdrawalRouter from '../controllers/student-withdrawal.controller';
import auditEventRouter       from '../controllers/audit-event.controller';

const router = Router();

// Health (no auth)
router.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Auth (login is public)
router.use('/auth', authRouter);

// All protected routes require JWT + a resolved institution context
router.use(authMiddleware);
router.use(institutionMiddleware);

router.use('/academic-years',       academicYearRouter);
router.use('/quarters',             quarterRouter);
router.use('/courses',              courseRouter);
router.use('/course-academic-year', courseAYRouter);
router.use('/guardians',            guardianRouter);
router.use('/students',             studentRouter);
router.use('/student-history',      studentHistoryRouter);
router.use('/enrollments',          enrollmentRouter);
router.use('/absences',             absenceRouter);
router.use('/justifications',       justificationRouter);
router.use('/roles',                roleRouter);  // includes /roles/permissions/:roleId
router.use('/permissions',          permissionRouter);  // includes /permissions/me
router.use('/users',                userRouter);
router.use('/dashboard',            dashboardRouter);
router.use('/import',               importRouter);
router.use('/export',               exportRouter);
router.use('/reports',              reportsRouter);
router.use('/institutions',         institutionRouter);
router.use('/ai',                   aiRouter);
router.use('/jobs',                 jobsRouter);
router.use('/notification-templates', notificationTemplateRouter);
router.use('/citation-reasons',      citationReasonRouter);
router.use('/citations',             citationRouter);
router.use('/withdrawal-reasons',    withdrawalReasonRouter);
router.use('/non-school-days',      nonSchoolDayRouter);
router.use('/student-withdrawals',   studentWithdrawalRouter);
router.use('/audit-events',         auditEventRouter);

export default router;
