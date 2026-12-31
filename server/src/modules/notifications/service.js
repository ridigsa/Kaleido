// Notifications: a line for someone when something of theirs changes. The
// changes themselves call notify() inside their own transaction, so a change
// that fails or is refused tells nobody anything.
import { pool } from '../../db.js';
import { PERMISSIONS } from '../../auth/permissions.js';
import * as repo from './repository.js';

export const KINDS = Object.freeze([
  'slot_moved',
  'event_approved',
  'event_rejected',
  'booking_approved',
  'booking_rejected',
  'slot_nearly_full',
]);

// Students, guests, clubs and departments. Admins have the waiting counts on
// Home; vendors and DoSM have nothing that changes under them.
const RECEIVING_ROLES = PERMISSIONS['notification:read'];

/**
 * Tells these people that something changed. `db` is the transaction making
 * the change. People whose role gets no notifications are skipped, so a
 * caller can pass whoever is affected. Returns how many were written.
 */
export function notify(db, { userIds, kind, details, link }) {
  if (!KINDS.includes(kind)) throw new Error(`Unknown notification kind ${kind}`);
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return 0;
  return repo.insertFor(db, { userIds: ids, roles: RECEIVING_ROLES, kind, details, link });
}

export const PAGE_SIZE = 30;

/** One page of the signed-in person's notifications, and where the next page starts. */
export async function listFor(user, { unreadOnly = false, before, limit = PAGE_SIZE }) {
  // One more than asked says whether there is a next page.
  const rows = await repo.listFor(pool, user.id, { unreadOnly, before, limit: limit + 1 });
  const page = rows.slice(0, limit);
  return { rows: page, nextBefore: rows.length > limit ? page.at(-1).id : null };
}

export async function countsFor(user) {
  const { unread, this_week: thisWeek } = await repo.countsFor(pool, user.id);
  return { unread, thisWeek };
}

/** Marks the given notifications of this person read, or all of them, and returns the new counts. */
export async function markRead(user, { ids, all }) {
  await repo.markRead(pool, user.id, { ids, all: all === true });
  return countsFor(user);
}
