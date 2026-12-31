// The fest day as the schedule shows it: 09:00 to 02:00 the next morning, on
// the campus clock (IST). A slot that starts after midnight but before 05:00
// belongs to the night before, so a midnight jam sits with that evening.
import { festDayKey } from './format.js';

export const DAY_START_HOUR = 9;
export const DAY_HOURS = 17; // 09:00 to 02:00
const NIGHT_ENDS_HOUR = 5;
const HOUR = 3_600_000;

/** YYYY-MM-DD of the fest day a slot starting at `startsAt` belongs to. */
export function festNightKey(startsAt) {
  return festDayKey(new Date(Date.parse(startsAt) - NIGHT_ENDS_HOUR * HOUR));
}

/** 09:00 IST on that day, as a timestamp. */
export function dayStart(dayKey) {
  return Date.parse(`${dayKey}T${String(DAY_START_HOUR).padStart(2, '0')}:00:00+05:30`);
}

/** Hours from the day's 09:00 to the slot's start and end, kept inside the day. */
export function placeOnDay(dayKey, startsAt, endsAt) {
  const base = dayStart(dayKey);
  const clamp = (hours) => Math.min(Math.max(hours, 0), DAY_HOURS);
  const from = clamp((Date.parse(startsAt) - base) / HOUR);
  return { from, to: Math.max(clamp((Date.parse(endsAt) - base) / HOUR), from) };
}

/**
 * Puts blocks that overlap in time side by side. `items` must be sorted by
 * `from`. Returns each item with its lane, and how many lanes the day needs.
 */
export function assignLanes(items) {
  const laneEnds = [];
  const placed = items.map((item) => {
    let lane = laneEnds.findIndex((end) => end <= item.from);
    if (lane === -1) lane = laneEnds.push(item.to) - 1;
    else laneEnds[lane] = item.to;
    return { ...item, lane };
  });
  return { placed, lanes: Math.max(1, laneEnds.length) };
}

/** What a pass is for its holder right now. Passes can't be cancelled; a few old ones were withdrawn. */
export function passState(registration) {
  const { pass, slot } = registration;
  if (!pass) return 'none';
  if (pass.status === 'revoked') return 'withdrawn';
  if (pass.lastCheckedInAt) return 'used';
  if (slot.hasEnded) return 'ended';
  return 'ready';
}
