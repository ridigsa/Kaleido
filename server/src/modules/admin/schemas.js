// Request shapes for the admin pages.
import { z } from 'zod';
import { AUDIT_GROUP_KEYS } from './audit-groups.js';

export const auditQuery = z.object({
  group: z.enum(AUDIT_GROUP_KEYS).optional(),
  q: z.string().trim().max(100, 'Search with at most 100 letters').optional(),
  day: z.iso.date({ error: 'Give the day as YYYY-MM-DD' }).optional(),
  before: z.coerce.number().int().positive().optional(),
});
