// HTTP wiring only: paths and who may call them. Admins only.
//
// GET /api/admin/home    today at the fest: slots, check-ins by hour, what waits for review, money today
// GET /api/admin/users   every account with its balance
// GET /api/admin/audit   the audit log, 50 at a time, by group, person and day
// GET /api/admin/audit/today   today's actions, people, groups and failed sign-ins

import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import * as controller from './controller.js';

export const adminRouter = Router();
adminRouter.use(authenticate);

adminRouter.get('/home', requirePermission('dashboard:view'), controller.home);
adminRouter.get('/users', requirePermission('user:manage'), controller.listUsers);
adminRouter.get('/audit', requirePermission('audit:read'), controller.auditLog);
adminRouter.get('/audit/today', requirePermission('audit:read'), controller.auditToday);
