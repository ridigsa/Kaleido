import { Router } from 'express';
import { z } from 'zod';
import { HttpError, parseOr400 } from '../lib/errors.js';
import { DAY, isoDateTime } from '../lib/validation.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import {
  ROOM_KINDS,
  campusToday,
  createRoom,
  getRoomSchedule,
  getTimetable,
  listRooms,
  updateRoom,
} from '../services/rooms.js';

export const roomsRouter = Router();

roomsRouter.use(authenticate);

const MAX_SCHEDULE_RANGE = 62 * DAY;

const listQuery = z
  .object({
    startsAt: isoDateTime.optional(),
    endsAt: isoDateTime.optional(),
    minCapacity: z.coerce.number().int().min(1).max(100_000).optional(),
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .refine((q) => Boolean(q.startsAt) === Boolean(q.endsAt), {
    error: 'Give both startsAt and endsAt, or neither',
    path: ['endsAt'],
  })
  .refine((q) => !q.startsAt || Date.parse(q.endsAt) > Date.parse(q.startsAt), {
    error: 'endsAt must be after startsAt',
    path: ['endsAt'],
  });

const scheduleQuery = z
  .object({ from: isoDateTime.optional(), to: isoDateTime.optional() })
  .transform((q) => {
    const from = q.from ? new Date(q.from) : new Date();
    const to = q.to ? new Date(q.to) : new Date(from.getTime() + 7 * DAY);
    return { from, to };
  })
  .refine((q) => q.to > q.from, { error: 'to must be after from', path: ['to'] })
  .refine((q) => q.to - q.from <= MAX_SCHEDULE_RANGE, { error: 'Ask for at most 62 days at a time', path: ['to'] });

const amenities = z.array(z.string().trim().toLowerCase().min(1).max(40)).max(30);

const roomBody = z.object({
  name: z.string().trim().min(2).max(80),
  building: z.string().trim().min(1).max(80).optional(),
  kind: z.enum(ROOM_KINDS).default('other'),
  capacity: z.number().int().min(1).max(100_000),
  amenities: amenities.default([]),
});

const roomPatch = z
  .object({
    name: z.string().trim().min(2).max(80),
    building: z.string().trim().min(1).max(80).nullable(),
    kind: z.enum(ROOM_KINDS),
    capacity: z.number().int().min(1).max(100_000),
    amenities,
    isActive: z.boolean(),
  })
  .partial()
  .strict();

const idParam = z.object({ id: z.uuid() });

const timetableQuery = z.object({ day: z.iso.date({ error: 'Give the day as YYYY-MM-DD' }).optional() });

// GET /api/rooms?startsAt=&endsAt=&minCapacity=
// With a slot, each room carries available (no approved overlap) and pendingRequests.
roomsRouter.get('/', requirePermission('room:read'), async (req, res) => {
  const q = parseOr400(listQuery, req.query);
  if (q.includeInactive === 'true' && req.user.role !== 'admin') {
    throw new HttpError(403, 'Only admins can list closed rooms', { code: 'forbidden' });
  }
  const rooms = await listRooms({
    startsAt: q.startsAt ?? null,
    endsAt: q.endsAt ?? null,
    minCapacity: q.minCapacity ?? 1,
    includeInactive: q.includeInactive === 'true',
  });
  res.json({ rooms });
});

// GET /api/rooms/timetable?day=YYYY-MM-DD   One campus day (today by default) across every booked room. Admins.
roomsRouter.get('/timetable', requirePermission('room:manage'), async (req, res) => {
  const { day } = parseOr400(timetableQuery, req.query);
  res.json(await getTimetable({ day: day ?? campusToday() }));
});

// GET /api/rooms/:id/schedule?from=&to=   Approved bookings; defaults to the next 7 days.
roomsRouter.get('/:id/schedule', requirePermission('room:read'), async (req, res) => {
  const { id } = parseOr400(idParam, req.params);
  const { from, to } = parseOr400(scheduleQuery, req.query);
  res.json(await getRoomSchedule({ roomId: id, from, to }));
});

// POST /api/rooms   { name, building?, kind?, capacity, amenities? }
roomsRouter.post('/', requirePermission('room:manage'), async (req, res) => {
  const room = parseOr400(roomBody, req.body);
  res.status(201).json(await createRoom({ admin: req.user, room, req }));
});

// PATCH /api/rooms/:id   any of { name, building, kind, capacity, amenities, isActive }
roomsRouter.patch('/:id', requirePermission('room:manage'), async (req, res) => {
  const { id } = parseOr400(idParam, req.params);
  const changes = parseOr400(roomPatch, req.body);
  res.json(await updateRoom({ admin: req.user, roomId: id, changes, req }));
});
