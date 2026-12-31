// The admin pages: the day at a glance on Home, and every account on Users.
import { pool } from '../../db.js';
import * as repo from './repository.js';

export function listUsers() {
  return repo.listUsers(pool);
}

/**
 * Today at the fest: the slots starting today, what is under way, today's
 * check-ins by hour, what waits for an admin's decision and the money that
 * moved today.
 */
export async function home() {
  const [slots, counts, hours, waiting, money] = await Promise.all([
    repo.todaysSlots(pool),
    repo.todaysCounts(pool),
    repo.checkInsByHour(pool),
    repo.waitingForReview(pool),
    repo.moneyToday(pool),
  ]);
  return { slots, counts, hours: fillHours(hours, counts.hour_now), waiting, money };
}

/**
 * Every hour from the first check-in today up to the current hour, the
 * quiet ones as 0, so the bars read as a timeline with no gaps.
 */
export function fillHours(rows, hourNow) {
  if (rows.length === 0) return [];
  const byHour = new Map(rows.map((row) => [row.hour, row.checked_in]));
  const last = Math.max(hourNow, rows.at(-1).hour);
  const hours = [];
  for (let hour = rows[0].hour; hour <= last; hour++) hours.push({ hour, checkedIn: byHour.get(hour) ?? 0 });
  return hours;
}
