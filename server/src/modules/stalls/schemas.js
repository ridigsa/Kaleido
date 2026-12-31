import { z } from 'zod';

export const STALL_KINDS = Object.freeze(['food', 'drinks', 'merch', 'games', 'other']);

// Rs 1 to Rs 5,000, as the database allows; a stall lists at most 60 items.
export const ITEM_LIMITS = Object.freeze({ minPaise: 100, maxPaise: 500_000, perStall: 60 });

const blankToNull = (max, message) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((text) => text || null)
    .nullable();

export const stallDetails = z
  .object({
    name: z.string().trim().min(1, 'Give the stall a name').max(60, 'Keep the name to 60 characters'),
    kind: z.enum(STALL_KINDS),
    area: blankToNull(60, 'Keep the area to 60 characters'),
    stallNumber: blankToNull(10, 'Keep the stall number to 10 characters'),
    description: blankToNull(300, 'Keep the description to 300 characters'),
  })
  .strict();

const day = z.iso.date();
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Give a time as HH:MM');

const dayHours = z
  .object({
    day,
    closed: z.boolean(),
    opensAt: clock.nullable(),
    closesAt: clock.nullable(),
  })
  .strict()
  .superRefine((hours, ctx) => {
    if (hours.closed) {
      if (hours.opensAt !== null || hours.closesAt !== null) {
        ctx.addIssue({ code: 'custom', message: 'A closed day has no opening times', path: ['opensAt'] });
      }
    } else if (hours.opensAt === null || hours.closesAt === null) {
      ctx.addIssue({ code: 'custom', message: 'Give an opening and a closing time, or mark the day closed' });
    } else if (hours.opensAt === hours.closesAt) {
      ctx.addIssue({ code: 'custom', message: 'Opening and closing times are the same', path: ['closesAt'] });
    }
  });

export const hoursBody = z
  .object({
    hours: z
      .array(dayHours)
      .min(1)
      .max(31)
      .refine((list) => new Set(list.map((hours) => hours.day)).size === list.length, 'Each day once'),
  })
  .strict();

const itemName = z.string().trim().min(1, 'Give the item a name').max(60, 'Keep the name to 60 characters');
const price = z
  .number()
  .int('pricePaise must be a whole number of paise')
  .min(ITEM_LIMITS.minPaise, 'The lowest price is Rs 1')
  .max(ITEM_LIMITS.maxPaise, 'The highest price is Rs 5,000');

export const newItem = z.object({ name: itemName, pricePaise: price, available: z.boolean().default(true) }).strict();

export const itemChange = z
  .object({ name: itemName.optional(), pricePaise: price.optional(), available: z.boolean().optional() })
  .strict()
  .refine((change) => Object.keys(change).length > 0, 'Send name, pricePaise or available');

export const itemParams = z.object({ id: z.uuid() });
export const stallParams = z.object({ id: z.uuid() });
