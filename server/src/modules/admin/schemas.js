// Request shapes for the admin pages.
import { z } from 'zod';
import { AUDIT_GROUP_KEYS } from './audit-groups.js';

export const auditQuery = z.object({
  group: z.enum(AUDIT_GROUP_KEYS).optional(),
  q: z.string().trim().max(100, 'Search with at most 100 letters').optional(),
  day: z.iso.date({ error: 'Give the day as YYYY-MM-DD' }).optional(),
  before: z.coerce.number().int().positive().optional(),
  // One account's own actions, as the Users page shows them.
  actor: z.uuid({ error: 'Give the account id' }).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const idParam = z.object({ id: z.uuid({ error: 'No such account' }) });

const name = (what) =>
  z
    .string({ error: `Give ${what}` })
    .trim()
    .min(2, `Give ${what} of at least 2 letters`)
    .max(80, `Keep ${what} to 80 letters`);

/** A guest, club, department or vendor account. Guests have no organisation. */
export const newAccount = z
  .object({
    kind: z.enum(['guest', 'club', 'department', 'vendor'], { error: 'Choose guest, club, department or vendor' }),
    fullName: name('a name'),
    email: z
      .string({ error: 'Give an email' })
      .trim()
      .toLowerCase()
      .max(254)
      .pipe(z.email({ error: 'Give a real email' })),
    orgName: name('the club, department or stall name').optional(),
  })
  .refine((body) => body.kind === 'guest' || body.orgName, {
    path: ['orgName'],
    message: 'Give the club, department or stall name',
  });

export const accountChange = z.object({ isActive: z.boolean({ error: 'Say whether the account is on' }) });

export const moneyQuery = z.object({
  kind: z.enum(['topups', 'events', 'coupons'], { error: 'Choose topups, events or coupons' }).optional(),
  day: z.iso.date({ error: 'Give the day as YYYY-MM-DD' }).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
