// HTTP wiring only: paths and who may call them. Admins only.
//
// GET   /api/admin/home          today at the fest: slots, check-ins by hour, what waits for review, money today
// GET   /api/admin/users         every account with its balance
// POST  /api/admin/users         add a guest, club, department or vendor account with a first password
// PATCH /api/admin/users/:id     switch an account off or back on
// GET   /api/admin/audit         the audit log, 50 at a time, by group, person, account and day
// GET   /api/admin/audit/today   today's actions, people, groups and failed sign-ins

import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import * as controller from './controller.js';

export const adminRouter = Router();
adminRouter.use(authenticate);

adminRouter.get('/home', requirePermission('dashboard:view'), controller.home);
adminRouter.get('/users', requirePermission('user:manage'), controller.listUsers);
adminRouter.post('/users', requirePermission('user:manage'), controller.createAccount);
adminRouter.patch('/users/:id', requirePermission('user:manage'), controller.changeAccount);
adminRouter.get('/audit', requirePermission('audit:read'), controller.auditLog);
adminRouter.get('/audit/today', requirePermission('audit:read'), controller.auditToday);
