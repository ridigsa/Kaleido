import { z } from 'zod';

export const WALLET_LIMITS = Object.freeze({ pageSize: 30, maxPageSize: 100 });

export const transactionsQuery = z
  .object({
    // The filter chips on the wallet page.
    filter: z.enum(['all', 'topups', 'payments', 'coupons']).default('all'),
    q: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((value) => value || undefined),
    // The entry id the previous page ended on.
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(WALLET_LIMITS.maxPageSize).default(WALLET_LIMITS.pageSize),
  })
  .strict();
