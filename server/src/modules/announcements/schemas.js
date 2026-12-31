// Request shapes for announcements.
import { z } from 'zod';
import { isoDateTime } from '../../lib/validation.js';
import { AUDIENCES } from './service.js';

export const idParam = z.object({ id: z.uuid({ error: 'No such announcement' }) });

export const announcementBody = z
  .object({
    title: z.string({ error: 'Give a title' }).trim().min(1, 'Give a title').max(60, 'Keep the title to 60 characters'),
    body: z
      .string({ error: 'Give the text' })
      .trim()
      .min(1, 'Give the text')
      .max(280, 'Keep the text to 280 characters'),
    audience: z.enum(AUDIENCES, { error: 'Choose who sees it' }),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
  })
  .refine((body) => Date.parse(body.endsAt) > Date.parse(body.startsAt), {
    path: ['endsAt'],
    message: 'End it after it starts',
  });
