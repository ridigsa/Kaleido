// HTTP wiring only: paths and who may call them. Admins only.
//
// GET /api/admin/home    today at the fest: slots, check-ins by hour, what waits for review, money today
// GET /api/admin/users   every account with its balance

import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import * as controller from './controller.js';

export const adminRouter = Router();
adminRouter.use(authenticate);

adminRouter.get('/home', requirePermission('dashboard:view'), controller.home);
adminRouter.get('/users', requirePermission('user:manage'), controller.listUsers);
