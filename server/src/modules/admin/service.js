// The admin pages: the day at a glance on Home, every account on Users, the audit log and the fest's money.
import { randomInt } from 'node:crypto';
import { hashPassword } from '../../auth/passwords.js';
import { pool, withTransaction } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { AUDIT_GROUP_KEYS } from './audit-groups.js';
import * as repo from './repository.js';

export const AUDIT_PAGE_SIZE = 50;
const FAILED_SIGN_INS_SHOWN = 10;

export function listUsers() {
  return repo.listUsers(pool);
}

// What each kind of account an admin can add is, as a role and organisation type.
export const ACCOUNT_KINDS = {
  guest: { role: 'visitor', orgType: null },
  club: { role: 'club', orgType: 'club' },
  department: { role: 'club', orgType: 'department' },
  vendor: { role: 'vendor', orgType: null },
};

// Letters and digits that can't be mistaken for one another when read aloud or copied.
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** A first password like "k7mq-x3rt-9wbe": 12 random characters, about 59 bits. */
export function newFirstPassword() {
  const pick = () => PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return Array.from({ length: 3 }, () => Array.from({ length: 4 }, pick).join('')).join('-');
}

/**
 * Adds a guest, club, department or vendor account with a first password,
 * returned once and never stored as text: the owner must change it at their
 * first sign-in. The audit row records the role and email, not the password.
 */
export async function createAccount(actor, { kind, fullName, email, orgName }, req) {
  const { role, orgType } = ACCOUNT_KINDS[kind];
  const firstPassword = newFirstPassword();
  const passwordHash = await hashPassword(firstPassword);
  const account = await withTransaction(async (client) => {
    const id = await repo.insertAccount(client, {
      email,
      passwordHash,
      fullName,
      role,
      orgName: kind === 'guest' ? null : orgName,
      orgType,
    });
    await audit(client, {
      actor,
      action: 'user.create',
      entityType: 'user',
      entityId: id,
      details: { role, orgType, email },
      req,
    });
    return repo.findAccount(client, id);
  });
  return { account, firstPassword };
}

/**
 * Switches an account on or off. An admin can't switch off their own
 * account, or the last admin account that is on: the admin accounts are
 * locked first, so two admins switching each other off can't both succeed.
 * Switching off ends the account's sessions. Nothing is recorded when the
 * account is already that way.
 */
export async function switchAccount(actor, id, isActive, req) {
  if (!isActive && id === actor.id) {
    throw new HttpError(409, "You can't switch off your own account", { code: 'own_account' });
  }
  return withTransaction((client) => switchAccountWith(client, actor, id, isActive, req));
}

/** The switch itself, inside the caller's transaction. */
export async function switchAccountWith(client, actor, id, isActive, req) {
  const before = await repo.findAccount(client, id);
  if (!before) throw new NotFoundError('No such account');
  // An account's role never changes, so it can be read before the locks.
  if (!isActive && before.role === 'admin') {
    const admins = await repo.lockActiveAdmins(client);
    if (admins.includes(id) && admins.length === 1) {
      throw new HttpError(409, `${before.full_name} is the last admin, so their account stays on`, {
        code: 'last_admin',
      });
    }
  }
  const current = await repo.findAccount(client, id);
  if (current.is_active === isActive) return current;
  await repo.setActive(client, id, isActive);
  await audit(client, {
    actor,
    action: isActive ? 'user.switch_on' : 'user.switch_off',
    entityType: 'user',
    entityId: id,
    details: { role: current.role, email: current.email },
    req,
  });
  return repo.findAccount(client, id);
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
 * id of the last row, when there are more. `actor` narrows it to one
 * account's own actions, as the Users page shows them.
 */
export async function auditLog({ group, q, day, before, actor, limit = AUDIT_PAGE_SIZE }) {
  // The search is matched anywhere in a name or email, with % and _ taken literally.
  const pattern = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
  const rows = await repo.auditPage(pool, { group, pattern, day, before, actorId: actor, limit: limit + 1 });
  const page = rows.slice(0, limit);
  return { rows: page, nextCursor: rows.length > limit ? page.at(-1).id : null };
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

export const MONEY_PAGE_SIZE = 50;

// The Money page's filter chips, as the ledger kinds each one shows.
export const MONEY_FILTERS = Object.freeze({
  topups: ['topup'],
  events: ['event_fee'],
  coupons: ['coupon_purchase'],
});
const ALL_MONEY_KINDS = Object.values(MONEY_FILTERS).flat();

/**
 * Where the fest's money came from, by day, and where it sits now. Read in
 * one snapshot, so a top-up landing mid-read can't make the totals and the
 * balances disagree.
 */
export async function money() {
  const { byDay, balances } = await withTransaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return { byDay: await repo.moneyByDay(client), balances: await repo.moneyBalances(client) };
  });
  return summariseMoney(byDay, balances);
}

/**
 * The totals, the days and the balances, and whether they add up: money only
 * enters through a top-up, and event fees and coupons are paid from wallets,
 * so what sits in wallets, FEST_FEES and COUPON_FLOAT is everything ever
 * topped up. Anything else means money moved some other way.
 */
export function summariseMoney(byDay, balances) {
  const days = byDay.map((row) => ({
    day: row.day,
    topUpsPaise: row.top_ups,
    eventFeesPaise: row.event_fees,
    couponsPaise: row.coupons,
  }));
  const total = (key) => days.reduce((sum, day) => sum + day[key], 0);
  const totals = {
    topUpsPaise: total('topUpsPaise'),
    eventFeesPaise: total('eventFeesPaise'),
    couponsPaise: total('couponsPaise'),
  };
  const held = balances.wallets + balances.fest_fees + balances.coupon_float;
  return {
    totals,
    byDay: days,
    sits: {
      walletsPaise: balances.wallets,
      festFeesPaise: balances.fest_fees,
      couponFloatPaise: balances.coupon_float,
      toppedUpPaise: totals.topUpsPaise,
      addsUp: held === totals.topUpsPaise,
    },
  };
}

/** One page of money transactions across every account, newest first. */
export async function moneyTransactions({ kind, day, before, limit = MONEY_PAGE_SIZE }) {
  const rows = await repo.moneyPage(pool, {
    kinds: kind ? MONEY_FILTERS[kind] : ALL_MONEY_KINDS,
    day,
    before,
    limit: limit + 1,
  });
  const page = rows.slice(0, limit);
  return { rows: page, nextCursor: rows.length > limit ? page.at(-1).id : null };
}
