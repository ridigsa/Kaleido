// HTTP wiring only: paths, who may call them, rate limits and body parsers.

import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../../lib/errors.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import * as controller from './controller.js';
import { POSTER_MAX_BYTES, POSTER_TYPES } from './poster.js';

// Limits per signed-in account. Scanning QRs is quick work at a busy gate;
// typed codes are short enough to guess, so they get a much lower limit.
function perAccountLimit(name, limit, message) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `${name}|${req.user.id}`,
    handler: (req, res, next) => next(new HttpError(429, message, { code: 'too_many_requests' })),
  });
}

const scanLimit = perAccountLimit('check-in', 120, 'Too many scans from this account. Wait a minute and try again.');
const codeLimit = perAccountLimit('pass-code', 30, 'Too many pass codes tried. Wait a minute and try again.');

// The poster arrives as the raw image bytes, sent with its own Content-Type.
const posterBody = express.raw({ type: POSTER_TYPES, limit: POSTER_MAX_BYTES });

export const eventsRouter = Router();
eventsRouter.use(authenticate);

eventsRouter.get('/', requirePermission('event:read'), controller.listEvents);
eventsRouter.post('/', requirePermission('event:manage'), controller.createEvent);
// Before /:id, which would otherwise read "schedule", "days" or "stats" as an event id.
eventsRouter.get('/schedule', requirePermission('event:register'), controller.mySchedule);
eventsRouter.get('/days', requirePermission('event:read'), controller.listEventDays);
// Across the organiser's events (every event, for an admin).
eventsRouter.get('/stats', requirePermission('event:manage'), controller.eventStats);
eventsRouter.get('/:id', requirePermission('event:read'), controller.getEvent);
eventsRouter.patch('/:id', requirePermission('event:manage'), controller.updateEvent);
// { decision: 'approve' | 'reject', note }   a rejection needs the note
eventsRouter.post('/:id/review', requirePermission('event:review'), controller.reviewEvent);
eventsRouter.get('/:id/poster', requirePermission('event:read'), controller.getPoster);
eventsRouter.put('/:id/poster', requirePermission('event:manage'), posterBody, controller.savePoster);
eventsRouter.get('/:id/footfall', requirePermission('event:manage'), controller.footfall);
// Who registered, for the event's host and admins: a page at a time, as a CSV, and the latest.
eventsRouter.get('/:id/registrations', requirePermission('event:manage'), controller.listAttendees);
eventsRouter.get('/:id/registrations.csv', requirePermission('event:manage'), controller.downloadAttendees);
eventsRouter.get('/:id/activity', requirePermission('event:manage'), controller.attendeeActivity);
eventsRouter.post('/:id/slots', requirePermission('event:manage'), controller.addSlot);
eventsRouter.patch('/:id/slots/:slotId', requirePermission('event:manage'), controller.updateSlot);
eventsRouter.delete('/:id/slots/:slotId', requirePermission('event:manage'), controller.removeSlot);
eventsRouter.post('/:id/slots/:slotId/register', requirePermission('event:register'), controller.register);

export const passesRouter = Router();
passesRouter.use(authenticate);

// Before /:id, which would otherwise read "lookup" as a pass id.
passesRouter.get('/lookup', requirePermission('pass:manage'), codeLimit, controller.lookupPass);
passesRouter.get('/:id', requirePermission('event:register'), controller.myPass);
// No revoke: a pass, like a registration, can't be cancelled. Reissuing
// replaces a lost or leaked QR.
passesRouter.post('/:id/reissue', requirePermission('pass:manage'), controller.reissuePass);

// The gate: admins only.
export const checkInsRouter = Router();
checkInsRouter.use(authenticate, requirePermission('checkin:scan'));

checkInsRouter.get('/today', controller.gateToday);
checkInsRouter.post('/', scanLimit, controller.checkIn);
checkInsRouter.post('/by-code', codeLimit, controller.checkInByCode);
