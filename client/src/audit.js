// The audit log in plain words, shared by the Audit log and Users pages.
import { formatRupees } from './format.js';

export const AUDIT_GROUPS = [
  ['signin', 'Sign-ins'],
  ['accounts', 'Accounts'],
  ['money', 'Money'],
  ['events', 'Events'],
  ['rooms', 'Rooms'],
  ['coupons', 'Coupons'],
  ['stalls', 'Stalls'],
  ['announcements', 'Announcements'],
];
export const groupLabel = { ...Object.fromEntries(AUDIT_GROUPS), other: 'Other' };

const SIGN_IN_FAILURES = {
  unknown_email: 'no such account',
  bad_password: 'wrong password',
  inactive: 'account switched off',
};

/** What an audit row records, in plain words. Unknown actions show their code. */
export function describeAction({ action, details = {}, subject, room }) {
  const event = subject ?? 'an event';
  const place = room ?? 'a room';
  const roomName = subject ?? 'a room';
  const coupon = subject ?? 'a coupon';
  const item = subject ?? 'an item';
  const notice = subject ?? details.title ?? 'an announcement';
  const money = (paise) => formatRupees(paise ?? 0, { zero: '₹0' });
  switch (action) {
    case 'auth.login':
      return 'Signed in';
    case 'auth.login_failed':
      return `Failed to sign in: ${SIGN_IN_FAILURES[details.reason] ?? 'refused'}`;
    case 'auth.logout_all':
      return 'Signed out everywhere';
    case 'auth.password_change':
      return details.wasRequired ? 'Set their own password at first sign-in' : 'Changed their password';
    case 'auth.password_change_failed':
      return 'Gave the wrong current password when changing it';
    case 'user.create':
      return subject ? `Added the account of ${subject}` : 'Added an account';
    case 'user.switch_off':
      return subject ? `Switched off the account of ${subject}` : 'Switched off an account';
    case 'user.switch_on':
      return subject ? `Switched on the account of ${subject}` : 'Switched on an account';
    case 'wallet.topup':
      return `Topped up ${money(details.amountPaise)}`;
    case 'event.fee_paid':
      return `Paid ${money(details.feePaise)} to register for ${event}`;
    case 'event.create':
      return `Asked to hold ${event}`;
    case 'event.approve':
      return `Approved ${event}`;
    case 'event.reject':
      return `Turned down ${event}`;
    case 'event.update':
      return `Changed ${event}`;
    case 'event.poster':
      return `Changed the poster of ${event}`;
    case 'event.slot_add':
      return `Added a slot to ${event}`;
    case 'event.slot_update':
      return `Changed a slot of ${event}`;
    case 'event.slot_move':
      return `Moved a slot of ${event} to another booking`;
    case 'event.slot_remove':
      return `Removed a slot of ${event}`;
    case 'pass.reissue':
      return `Issued a new QR for a pass to ${event}`;
    case 'checkin.accept':
      return `Checked someone in to ${event}`;
    case 'checkin.reject':
      return 'Turned a pass away at the gate';
    case 'booking.request':
      return `Asked to book ${place} for ${event}`;
    case 'booking.approve':
      return `Approved the booking of ${place} for ${event}`;
    case 'booking.approve_conflict':
      return `Could not approve the booking of ${place}: it clashes with another`;
    case 'booking.reject':
      return `Turned down the booking of ${place} for ${event}`;
    case 'booking.cancel':
      return `Cancelled the booking of ${place} for ${event}`;
    case 'room.create':
      return subject ? `Added the room ${subject}` : 'Added a room';
    case 'room.update':
      if (details.isActive === false) return `Switched off ${roomName}`;
      if (details.isActive === true) return `Switched on ${roomName}`;
      return subject ? `Changed the room ${subject}` : 'Changed a room';
    case 'coupon.offer_create':
      return `Created the coupon offer ${coupon}`;
    case 'coupon.offer_open':
      return `Opened ${coupon} for orders`;
    case 'coupon.offer_close':
      return `Closed ${coupon} to orders`;
    case 'coupon.order':
      return `Ordered ${coupon} for ${money(details.valuePaise)}`;
    case 'coupon.collect':
      return `Collected ${coupon} at the DoSM desk`;
    case 'coupon.collect_rejected':
      return 'Could not collect a coupon at the DoSM desk';
    case 'stall.update':
      return 'Changed their stall details';
    case 'stall.hours':
      return "Changed their stall's hours";
    case 'stall.logo':
      return 'Changed their stall logo';
    case 'stall.item_add':
      return `Added ${item} to their menu`;
    case 'stall.item_change':
      return `Changed ${item} on their menu`;
    case 'stall.item_remove':
      return `Took ${item} off their menu`;
    case 'announcement.create':
      return `Posted the announcement “${notice}”`;
    case 'announcement.update':
      return `Edited the announcement “${notice}”`;
    case 'announcement.end':
      return `Ended the announcement “${notice}”`;
    default:
      return action;
  }
}
