// HTTP wiring only: paths and who may call them.
//
// GET    /api/stall              the vendor's own stall: details, hours for today and each fest day, price list
// PUT    /api/stall              { name, kind, area, stallNumber, description }
// PUT    /api/stall/hours        { hours: [{ day, closed, opensAt, closesAt }] }, fest days only
// PUT    /api/stall/logo         the raw JPEG, PNG or WebP, sent with its Content-Type
// POST   /api/stall/items        { name, pricePaise, available }
// PATCH  /api/stall/items/:id    any of name, pricePaise, available
// DELETE /api/stall/items/:id
// GET    /api/stalls             every stall for attendees: place, hours, available items and prices
// GET    /api/stalls/:id/logo    a stall's photo or logo

import express, { Router } from 'express';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { POSTER_MAX_BYTES, POSTER_TYPES } from '../events/poster.js';
import * as controller from './controller.js';

// The picture arrives as the raw image bytes, as an event poster does.
const logoBody = express.raw({ type: POSTER_TYPES, limit: POSTER_MAX_BYTES });

export const stallRouter = Router();
stallRouter.use(authenticate, requirePermission('stall:manage'));

stallRouter.get('/', controller.myStall);
stallRouter.put('/', controller.updateDetails);
stallRouter.put('/hours', controller.saveHours);
stallRouter.put('/logo', logoBody, controller.saveLogo);
stallRouter.post('/items', controller.addItem);
stallRouter.patch('/items/:id', controller.changeItem);
stallRouter.delete('/items/:id', controller.removeItem);

export const stallsRouter = Router();
stallsRouter.use(authenticate);

stallsRouter.get('/', requirePermission('stall:read'), controller.listStalls);
stallsRouter.get('/:id/logo', requirePermission('stall:read'), controller.getLogo);
