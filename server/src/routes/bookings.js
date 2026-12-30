import { Router } from 'express';
import { z } from 'zod';
import { parseOr400 } from '../lib/errors.js';
import { HOUR, MINUTE, isoDateTime } from '../lib/validation.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import {
  BOOKING_STATUSES,
  approveBooking,
  cancelBooking,
  getBooking,
  listBookings,
  rejectBooking,
  requestBooking,
} from '../services/bookings.js';

export const bookingsRouter = Router();

bookingsRouter.use(authenticate);

export const BOOKING_LIMITS = Object.freeze({ minMinutes: 15, maxHours: 12, maxRequirements: 20 });

const requestBody = z
  .object({
    // The approved event the room is for.
    eventId: z.uuid(),
    roomId: z.uuid(),
    title: z.string().trim().min(1).max(120).optional(),
    purpose: z.string().trim().min(3).max(2000),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    expectedHeadcount: z.number().int().min(1).max(100_000),
    // Free text, one need per item: "projector", "2 wireless mics", "40 extra chairs"
    requirements: z
      .array(z.string().trim().min(1).max(80))
      .max(BOOKING_LIMITS.maxRequirements)
      .default([])
      // Drop repeats, ignoring case; the first spelling wins.
      .transform((items) =>
        items.filter((item, i) => items.findIndex((x) => x.toLowerCase() === item.toLowerCase()) === i),
      ),
    notes: z.string().trim().max(2000).optional(),
  })
  .superRefine((b, ctx) => {
    const length = Date.parse(b.endsAt) - Date.parse(b.startsAt);
    if (!(length > 0)) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'endsAt must be after startsAt' });
    } else if (length < BOOKING_LIMITS.minMinutes * MINUTE) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: `A booking lasts at least ${BOOKING_LIMITS.minMinutes} minutes`,
      });
    } else if (length > BOOKING_LIMITS.maxHours * HOUR) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: `A booking lasts at most ${BOOKING_LIMITS.maxHours} hours`,
      });
    }
  });

const listQuery = z.object({
  status: z.enum(BOOKING_STATUSES).optional(),
  roomId: z.uuid().optional(),
  eventId: z.uuid().optional(),
  from: isoDateTime.optional(),
  to: isoDateTime.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const idParam = z.object({ id: z.uuid() });
const approveBody = z.object({ note: z.string().trim().max(500).optional() }).default({});
const rejectBody = z.object({ note: z.string().trim().min(3, 'Give the club a reason').max(500) });
const cancelBody = z.object({ reason: z.string().trim().max(500).optional() }).default({});

// POST /api/bookings   (club)
// { eventId, roomId, title?, purpose, startsAt, endsAt, expectedHeadcount, requirements?, notes? }
// The event must be the club's own and approved by an admin; the title defaults to its name.
bookingsRouter.post('/', requirePermission('booking:request'), async (req, res) => {
  const booking = parseOr400(requestBody, req.body);
  res.status(201).json(await requestBooking({ club: req.user, booking, req }));
});

// GET /api/bookings?status=&roomId=&eventId=&from=&to=&limit=   clubs: their own; admins: all
bookingsRouter.get('/', requirePermission('booking:read'), async (req, res) => {
  const q = parseOr400(listQuery, req.query);
  res.json({ bookings: await listBookings({ user: req.user, ...q }) });
});

bookingsRouter.get('/:id', requirePermission('booking:read'), async (req, res) => {
  const { id } = parseOr400(idParam, req.params);
  res.json(await getBooking({ user: req.user, id }));
});

// POST /api/bookings/:id/approve   (admin)  { note? }
bookingsRouter.post('/:id/approve', requirePermission('booking:review'), async (req, res) => {
  const { id } = parseOr400(idParam, req.params);
  const { note } = parseOr400(approveBody, req.body ?? {});
  res.json(await approveBooking({ admin: req.user, id, note, req }));
});

// POST /api/bookings/:id/reject   (admin)  { note }
bookingsRouter.post('/:id/reject', requirePermission('booking:review'), async (req, res) => {
  const { id } = parseOr400(idParam, req.params);
  const { note } = parseOr400(rejectBody, req.body ?? {});
  res.json(await rejectBooking({ admin: req.user, id, note, req }));
});

// POST /api/bookings/:id/cancel   (the requesting club, or an admin)  { reason? }
bookingsRouter.post('/:id/cancel', requirePermission('booking:cancel'), async (req, res) => {
  const { id } = parseOr400(idParam, req.params);
  const { reason } = parseOr400(cancelBody, req.body ?? {});
  res.json(await cancelBooking({ user: req.user, id, reason, req }));
});
