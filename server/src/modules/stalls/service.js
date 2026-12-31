// A vendor's stall: its details, opening hours on each fest day and its
// price list. Stalls are paid outside the app (DoSM's paper coupons or UPI),
// so nothing here moves money; the prices are for buyers to read.
//
// Fest days are the days with event slots still to come, the same days the
// Events page offers, so a stall sets its hours for the days the fest runs.
import { pool, withTransaction } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { listEventDays } from '../events/repository.js';
import { detectPosterType } from '../events/poster.js';
import * as repo from './repository.js';
import { ITEM_LIMITS } from './schemas.js';

const FEST_DAYS_SHOWN = 14;

const itemNotFound = () => new NotFoundError('Your price list has no such item', { code: 'item_not_found' });

/** The vendor's stall page: details, today's hours, each fest day's hours and the price list. */
export async function myStall({ user }, db = pool) {
  await repo.ensureStall(db, user.id);
  const [stall, festDays, today, items] = await Promise.all([
    repo.findStall(db, user.id),
    listEventDays(db, { limit: FEST_DAYS_SHOWN }),
    repo.festToday(db),
    repo.listItems(db, user.id),
  ]);
  const days = festDays.map(({ day }) => day);
  const hours = await repo.hoursFor(db, user.id, [...new Set([today, ...days])]);
  const byDay = new Map(hours.map((row) => [row.day, row]));
  return {
    stall,
    today: { day: today, hours: byDay.get(today) ?? null },
    days: days.map((day) => ({ day, hours: byDay.get(day) ?? null })),
    items,
  };
}

export async function updateDetails({ user, details, req }) {
  return withTransaction(async (client) => {
    await repo.ensureStall(client, user.id);
    await repo.updateStall(client, user.id, details);
    await audit(client, {
      actor: user,
      action: 'stall.update',
      entityType: 'stall',
      entityId: user.id,
      details: { kind: details.kind, area: details.area, stallNumber: details.stallNumber },
      req,
    });
    return myStall({ user }, client);
  });
}

/** Sets the hours for fest days only, so a typo can't fill some other date. */
export async function saveHours({ user, hours, req }) {
  return withTransaction(async (client) => {
    const festDays = new Set((await listEventDays(client, { limit: FEST_DAYS_SHOWN })).map(({ day }) => day));
    const others = hours.filter(({ day }) => !festDays.has(day)).map(({ day }) => day);
    if (others.length > 0) {
      throw new ValidationError(`Not a fest day: ${others.join(', ')}`, {
        code: 'not_a_fest_day',
        details: { days: others },
      });
    }
    await repo.ensureStall(client, user.id);
    await repo.saveHours(client, user.id, hours);
    await audit(client, {
      actor: user,
      action: 'stall.hours',
      entityType: 'stall',
      entityId: user.id,
      details: { days: hours.map(({ day }) => day) },
      req,
    });
    return myStall({ user }, client);
  });
}

export async function addItem({ user, item, req }) {
  return withTransaction(async (client) => {
    await repo.ensureStall(client, user.id);
    // The stall row is locked, so two adds at once can't both slip under the cap.
    await repo.findStall(client, user.id, { lock: true });
    if ((await repo.countItems(client, user.id)) >= ITEM_LIMITS.perStall) {
      throw new ConflictError(`A price list holds ${ITEM_LIMITS.perStall} items at most. Remove one first.`, {
        code: 'price_list_full',
      });
    }
    const added = await repo.insertItem(client, user.id, item);
    await audit(client, {
      actor: user,
      action: 'stall.item_add',
      entityType: 'stall_item',
      entityId: added.id,
      details: { name: added.name, pricePaise: added.price_paise },
      req,
    });
    return added;
  });
}

export async function changeItem({ user, itemId, change, req }) {
  return withTransaction(async (client) => {
    const changed = await repo.updateItem(client, user.id, itemId, change);
    if (!changed) throw itemNotFound();
    await audit(client, {
      actor: user,
      action: 'stall.item_change',
      entityType: 'stall_item',
      entityId: itemId,
      details: change,
      req,
    });
    return changed;
  });
}

export async function removeItem({ user, itemId, req }) {
  return withTransaction(async (client) => {
    const removed = await repo.deleteItem(client, user.id, itemId);
    if (!removed) throw itemNotFound();
    await audit(client, {
      actor: user,
      action: 'stall.item_remove',
      entityType: 'stall_item',
      entityId: itemId,
      details: { name: removed.name, pricePaise: removed.price_paise },
      req,
    });
  });
}

/** Stores the stall's photo or logo after checking the bytes are the declared image type. */
export async function saveLogo({ user, declaredType, bytes, req }) {
  const actualType = Buffer.isBuffer(bytes) && bytes.length > 0 ? detectPosterType(bytes) : null;
  if (!actualType || actualType !== declaredType) {
    throw new ValidationError('Upload the picture as a JPEG, PNG or WebP image, sent with its own Content-Type', {
      code: 'logo_type',
      details: { declaredType: declaredType ?? null, detectedType: actualType },
    });
  }
  return withTransaction(async (client) => {
    await repo.ensureStall(client, user.id);
    await repo.saveLogo(client, user.id, { mimeType: actualType, bytes });
    await audit(client, {
      actor: user,
      action: 'stall.logo',
      entityType: 'stall',
      entityId: user.id,
      details: { mimeType: actualType, bytes: bytes.length },
      req,
    });
    return myStall({ user }, client);
  });
}

/**
 * The stalls for students and guests: each one's place, today's hours and
 * the fest days' hours it has set, and only the items it marks available.
 */
export async function listStalls() {
  const [stalls, festDays, today] = await Promise.all([
    repo.listStalls(pool),
    listEventDays(pool, { limit: FEST_DAYS_SHOWN }),
    repo.festToday(pool),
  ]);
  const ids = stalls.map((stall) => stall.vendor_id);
  const days = [...new Set([today, ...festDays.map(({ day }) => day)])].sort();
  const [items, hours] = await Promise.all([repo.availableItemsOf(pool, ids), repo.hoursOf(pool, ids, days)]);
  const group = (rows) => Map.groupBy(rows, (row) => row.vendor_id);
  const itemsBy = group(items);
  const hoursBy = group(hours);
  return {
    today,
    stalls: stalls.map((stall) => ({
      stall,
      items: itemsBy.get(stall.vendor_id) ?? [],
      hours: hoursBy.get(stall.vendor_id) ?? [],
    })),
  };
}

export async function getLogo({ stallId }) {
  const logo = await repo.findLogo(pool, stallId);
  if (!logo) throw new NotFoundError('This stall has no picture', { code: 'logo_not_found' });
  return logo;
}
