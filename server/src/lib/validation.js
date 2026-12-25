import { z } from 'zod';

/**
 * An ISO 8601 date-time that names its time zone, such as
 * 2027-02-14T18:00:00+05:30 or 2027-02-14T12:30:00Z. A time without a zone
 * is ambiguous (whose 6 pm?), so it is refused rather than guessed.
 */
export const isoDateTime = z.iso.datetime({
  offset: true,
  error: 'Use an ISO 8601 time with a time zone, for example 2027-02-14T18:00:00+05:30',
});

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
