// HTTP wiring only: paths and who may call them.
//
// GET   /api/announcements          what is showing now for the signed-in person
// GET   /api/announcements/all      every announcement, with its status (admins)
// POST  /api/announcements          post one (admins)
// PATCH /api/announcements/:id      change one that hasn't started (admins)
// POST  /api/announcements/:id/end  end one that is showing, now (admins)

import { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import * as controller from './controller.js';

export const announcementsRouter = Router();
announcementsRouter.use(authenticate);

announcementsRouter.get('/', controller.showing);
announcementsRouter.get('/all', requirePermission('announce:manage'), controller.listAll);
announcementsRouter.post('/', requirePermission('announce:manage'), controller.create);
announcementsRouter.patch('/:id', requirePermission('announce:manage'), controller.edit);
announcementsRouter.post('/:id/end', requirePermission('announce:manage'), controller.end);
