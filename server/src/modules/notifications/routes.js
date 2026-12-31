// HTTP wiring only: paths and who may call them. Everyone reads only their own.
//
// GET  /api/notifications        newest first, 30 at a time (?unread=true, ?before=<id>)
// GET  /api/notifications/count  how many are unread, and how many came this week
// POST /api/notifications/read   mark some read ({ ids }) or all of them ({ all: true })

import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import * as controller from './controller.js';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate, requirePermission('notification:read'));

notificationsRouter.get('/', controller.list);
notificationsRouter.get('/count', controller.count);
notificationsRouter.post('/read', controller.markRead);
