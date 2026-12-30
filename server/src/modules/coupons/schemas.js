import { z } from 'zod';
import { isoDateTime } from '../../lib/validation.js';

export const OFFER_LIMITS = Object.freeze({ minPaise: 1_000, maxPaise: 200_000 }); // Rs 10 to Rs 2,000

export const idParam = z.object({ id: z.uuid() });

export const orderBody = z.object({ offerId: z.uuid() }).strict();

// Either the desk QR the phone scanned or the code typed from the desk screen.
// A real desk QR is about 100 characters; the caps only stop junk early.
export const collectBody = z
  .object({
    payload: z.string().min(1).max(200).optional(),
    code: z.string().trim().min(1, 'Type the code from the desk screen').max(20).optional(),
  })
  .strict()
  .refine((body) => (body.payload === undefined) !== (body.code === undefined), {
    message: 'Send the scanned desk QR as payload, or the code from the desk screen as code, not both',
  });

export const newOffer = z
  .object({
    label: z.string().trim().min(1, 'Give the coupon a name').max(80),
    valuePaise: z
      .number()
      .int('valuePaise must be a whole number of paise')
      .min(OFFER_LIMITS.minPaise, `The smallest coupon is Rs ${OFFER_LIMITS.minPaise / 100}`)
      .max(OFFER_LIMITS.maxPaise, `The largest coupon is Rs ${OFFER_LIMITS.maxPaise / 100}`),
    validUntil: isoDateTime,
  })
  .strict();

export const offerChange = z.object({ isOpen: z.boolean() }).strict();
