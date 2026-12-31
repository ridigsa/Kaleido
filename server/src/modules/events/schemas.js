import { z } from 'zod';
import { isoDateTime } from '../../lib/validation.js';

export const EVENT_LIMITS = Object.freeze({
  maxFeePaise: 10_000_000, // Rs 1,00,000
  pageSize: 20,
  maxPageSize: 50,
});

/** What kind of event a club asks to host. */
export const EVENT_TYPES = Object.freeze(['competition', 'workshop', 'performance', 'talk', 'exhibition', 'other']);
export const REVIEW_STATUSES = Object.freeze(['pending', 'approved', 'rejected']);

const title = z.string().trim().min(1).max(120);
const eventType = z.enum(EVENT_TYPES);
// The day and time the club would like. The room booking sets the real times.
const preferredStartsAt = isoDateTime.nullable();
const details = z.string().trim().max(5000);
const feePaise = z.number().int('feePaise is a whole number of paise').min(0).max(EVENT_LIMITS.maxFeePaise);

const endsAfterStart = (slot) => Date.parse(slot.endsAt) > Date.parse(slot.startsAt);
const endsAfterStartError = { error: 'endsAt must be after startsAt', path: ['endsAt'] };

const slotInput = z
  .object({ bookingId: z.uuid(), startsAt: isoDateTime, endsAt: isoDateTime })
  .strict()
  .refine(endsAfterStart, endsAfterStartError);

export const eventParams = z.object({ id: z.uuid() });

// An admin's statistics for one club or department.
export const statsQuery = z.object({ host: z.uuid({ error: 'Pick a club or department' }).optional() });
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
    // Event requests by review status: the host's own with mine, or any club's for an admin.
    review: z.enum(REVIEW_STATUSES).optional(),
  })
  .refine((q) => !q.from || !q.to || Date.parse(q.to) > Date.parse(q.from), {
    error: 'to must be after from',
    path: ['to'],
  });

// An event request. Slots come later: once an admin approves the event, the
// club books a room for it and adds slots inside that booking.
export const createEventBody = z
  .object({
    title,
    eventType: eventType.default('other'),
    preferredStartsAt: preferredStartsAt.default(null),
    details: details.default(''),
    feePaise: feePaise.default(0),
    studentPasses: z.boolean().default(false),
    // Admins create events on behalf of a club or department.
    hostId: z.uuid().optional(),
  })
  .strict();

export const updateEventBody = z
  .object({ title, eventType, preferredStartsAt, details, feePaise, studentPasses: z.boolean() })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { error: 'Nothing to change' });

// An admin's decision on an event request. A rejection tells the club why.
export const reviewEventBody = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), note: z.string().trim().max(500).optional() }).strict(),
  z
    .object({ decision: z.literal('reject'), note: z.string().trim().min(3, 'Give the club a reason').max(500) })
    .strict(),
]);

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
const PASS_CODE_SHAPE = /^[0-9A-F]{5}-?[0-9A-F]{5}$/i;
const toPassCode = (code) => {
  const upper = code.toUpperCase();
  return upper.includes('-') ? upper : `${upper.slice(0, 5)}-${upper.slice(5)}`;
};
const passCode = z
  .string()
  .trim()
  .regex(PASS_CODE_SHAPE, 'A pass code is 10 letters and digits, like 3F9A2-7C41B')
  .transform(toPassCode);

// The gate's name is optional: the fest runs one gate desk, so it defaults.
const gate = z.string().trim().min(1).max(80).default('Main gate');

export const lookupPassQuery = z.object({ code: passCode });

// A real token is about 130 characters; the cap only stops junk early.
export const checkInBody = z.object({ token: z.string().min(1).max(300), gate }).strict();
export const checkInByCodeBody = z.object({ code: passCode, gate }).strict();

export const gateTodayQuery = z.object({ eventId: z.uuid().optional() }).strict();

// Who registered for an event, for its organisers. `pass` narrows by where
// the pass stands; `q` matches a first name or student ID, or a whole pass code.
export const ATTENDEE_PASS_FILTERS = Object.freeze(['all', 'ready', 'used', 'unused', 'none']);
export const ATTENDEE_LIMITS = Object.freeze({ pageSize: 50, maxPageSize: 200, download: 10_000 });

const attendeeFilters = {
  slotId: z.uuid().optional(),
  pass: z.enum(ATTENDEE_PASS_FILTERS).default('all'),
  q: z.string().trim().max(80).optional(),
};
const withSearch = ({ q, ...filters }) => ({
  ...filters,
  search: q || undefined,
  passCode: q && PASS_CODE_SHAPE.test(q) ? toPassCode(q) : undefined,
});

export const attendeesQuery = z
  .object({
    ...attendeeFilters,
    page: z.coerce.number().int().min(1).max(1000).default(1),
    pageSize: z.coerce.number().int().min(1).max(ATTENDEE_LIMITS.maxPageSize).default(ATTENDEE_LIMITS.pageSize),
  })
  .strict()
  .transform(withSearch);
export const attendeesDownloadQuery = z.object(attendeeFilters).strict().transform(withSearch);
