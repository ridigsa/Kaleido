// The admin pages: the day at a glance on Home, every account on Users, and the audit log.
import { pool } from '../../db.js';
import { AUDIT_GROUP_KEYS } from './audit-groups.js';
import * as repo from './repository.js';

export const AUDIT_PAGE_SIZE = 50;
const FAILED_SIGN_INS_SHOWN = 10;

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

/**
 * One page of the audit log, newest first, and the cursor for the next: the
 * id of the last row, when there are more.
 */
export async function auditLog({ group, q, day, before }) {
  // The search is matched anywhere in a name or email, with % and _ taken literally.
  const pattern = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const rows = await repo.auditPage(pool, { group, pattern, day, before, limit: AUDIT_PAGE_SIZE + 1 });
  const page = rows.slice(0, AUDIT_PAGE_SIZE);
  return { rows: page, nextCursor: rows.length > AUDIT_PAGE_SIZE ? page.at(-1).id : null };
}

/** Today in the audit log: the counts, every group (0 where quiet) and the latest failed sign-ins. */
export async function auditToday() {
  const [counts, groups, failed] = await Promise.all([
    repo.auditTodayCounts(pool),
    repo.auditTodayByGroup(pool),
    repo.failedSignInsToday(pool, FAILED_SIGN_INS_SHOWN),
  ]);
  return { counts, byGroup: fillGroups(groups), failed };
}

/** Every group in the page's order with its count; `other` only when something fell there. */
export function fillGroups(rows) {
  const count = (group) => rows.find((row) => row.group === group)?.count ?? 0;
  const groups = AUDIT_GROUP_KEYS.map((group) => ({ group, count: count(group) }));
  if (count('other') > 0) groups.push({ group: 'other', count: count('other') });
  return groups;
}
