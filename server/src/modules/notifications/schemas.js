// Request shapes for notifications.
import { z } from 'zod';

const notificationId = z.coerce.number({ error: 'No such notification' }).int().positive().max(Number.MAX_SAFE_INTEGER);

export const listQuery = z.object({
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  before: notificationId.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

// Either some notifications by id, or all of them.
export const readBody = z.union(
  [z.object({ ids: z.array(notificationId).min(1).max(100) }).strict(), z.object({ all: z.literal(true) }).strict()],
  { error: 'Say which notifications to mark read, or all of them' },
);
