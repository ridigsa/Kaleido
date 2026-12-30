import { z } from 'zod';
import { isoDateTime } from '../../lib/validation.js';

export const EVENT_LIMITS = Object.freeze({
  maxSlots: 20,
  maxFeePaise: 10_000_000, // Rs 1,00,000
  pageSize: 20,
  maxPageSize: 50,
});

const title = z.string().trim().min(1).max(120);
const details = z.string().trim().max(5000);
const feePaise = z.number().int('feePaise is a whole number of paise').min(0).max(EVENT_LIMITS.maxFeePaise);

const endsAfterStart = (slot) => Date.parse(slot.endsAt) > Date.parse(slot.startsAt);
const endsAfterStartError = { error: 'endsAt must be after startsAt', path: ['endsAt'] };

const slotInput = z
  .object({ bookingId: z.uuid(), startsAt: isoDateTime, endsAt: isoDateTime })
  .strict()
  .refine(endsAfterStart, endsAfterStartError);

export const eventParams = z.object({ id: z.uuid() });
export const slotParams = z.object({ id: z.uuid(), slotId: z.uuid() });
export const passParams = z.object({ id: z.uuid() });

export const listEventsQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    from: isoDateTime.optional(),
    to: isoDateTime.optional(),
    sort: z.enum(['asc', 'desc']).default('asc'),
    // Headliners (a slot in a headline venue), or events by clubs or by departments.
    show: z.enum(['headliners', 'clubs', 'departments']).optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(EVENT_LIMITS.maxPageSize).default(EVENT_LIMITS.pageSize),
    // Organisers: only my events, past ones and ones without slots included.
    mine: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.to) > Date.parse(q.from), {
    error: 'to must be after from',
    path: ['to'],
  });

export const createEventBody = z
  .object({
    title,
    details: details.default(''),
    feePaise: feePaise.default(0),
    studentPasses: z.boolean().default(false),
    slots: z.array(slotInput).min(1, 'Add at least one slot').max(EVENT_LIMITS.maxSlots),
    // Admins create events on behalf of a club or department.
    hostId: z.uuid().optional(),
  })
  .strict();

export const updateEventBody = z
  .object({ title, details, feePaise, studentPasses: z.boolean() })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { error: 'Nothing to change' });

export const addSlotBody = slotInput;

// Move a slot to another booking (a new venue), change its time, or both.
export const updateSlotBody = z
  .object({ bookingId: z.uuid(), startsAt: isoDateTime, endsAt: isoDateTime })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { error: 'Nothing to change' })
  .refine((body) => Boolean(body.startsAt) === Boolean(body.endsAt), {
    error: 'Give both startsAt and endsAt, or neither',
    path: ['endsAt'],
  })
  .refine((body) => !body.startsAt || endsAfterStart(body), endsAfterStartError);

// Codes are shown as XXXXX-XXXXX; accept them typed in any case, with or
// without the dash.
const passCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9A-F]{5}-?[0-9A-F]{5}$/, 'A pass code is 10 letters and digits, like 3F9A2-7C41B')
  .transform((code) => (code.includes('-') ? code : `${code.slice(0, 5)}-${code.slice(5)}`));

const gate = z.string().trim().min(1).max(80);

export const lookupPassQuery = z.object({ code: passCode });

// A real token is about 130 characters; the cap only stops junk early.
export const checkInBody = z.object({ token: z.string().min(1).max(300), gate }).strict();
export const checkInByCodeBody = z.object({ code: passCode, gate }).strict();

export const revokePassBody = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) }).strict();
