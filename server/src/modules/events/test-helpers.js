// Shared setup for the events tests: approved room bookings, events with
// slots, and registrations, all made through the real API.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { approvedEvent, createRoom, createUser } from '../../../test/support.js';

export { approvedEvent };

const HOUR = 3_600_000;

/** An ISO time this many hours from now (fractions allowed). */
export const hoursFromNow = (hours) => new Date(Date.now() + hours * HOUR).toISOString();

export const uniqueTitle = (label) => `${label} ${randomUUID().slice(0, 8)}`;

/** A club or department account, with its org name (unique per run). */
export async function createOrganiser(label, orgType = 'club') {
  const orgName = uniqueTitle(label);
  return { ...(await createUser('club', `${label} Lead`, orgName, { orgType })), orgName };
}

/** The club requests the room for its approved event and the admin approves it. Returns the booking id. */
export async function approvedBooking(api, { club, admin, eventId, roomId, from, to }) {
  const request = await api('/bookings', {
    token: club.token,
    body: { eventId, roomId, purpose: 'Event test booking', startsAt: from, endsAt: to, expectedHeadcount: 1 },
  });
  assert.equal(request.status, 201, JSON.stringify(request.body));
  const approval = await api(`/bookings/${request.body.id}/approve`, { token: admin.token, body: {} });
  assert.equal(approval.status, 200, JSON.stringify(approval.body));
  return request.body.id;
}

/** Adds a slot to the event and returns the event page. */
export async function addedSlot(api, { club, eventId, bookingId, startsAt, endsAt }) {
  const res = await api(`/events/${eventId}/slots`, { token: club.token, body: { bookingId, startsAt, endsAt } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

/**
 * An approved event (`event` holds its fields), a fresh room of the given
 * capacity booked for it from `startsIn` hours from now for 4 hours, and one
 * 2-hour slot at the start of that booking. The default start (1 hour away)
 * puts the slot inside its check-in window, which opens 3 hours before.
 */
export async function eventWithSlot(api, { club, admin, capacity = 50, startsIn = 1, event = {} }) {
  const eventId = await approvedEvent(api, { club, admin, fields: { title: uniqueTitle('Test Event'), ...event } });
  const roomId = await createRoom('Event Test Room', capacity);
  const bookingId = await approvedBooking(api, {
    club,
    admin,
    eventId,
    roomId,
    from: hoursFromNow(startsIn),
    to: hoursFromNow(startsIn + 4),
  });
  const page = await addedSlot(api, {
    club,
    eventId,
    bookingId,
    startsAt: hoursFromNow(startsIn),
    endsAt: hoursFromNow(startsIn + 2),
  });
  return { event: page, slotId: page.slots[0].id, bookingId, roomId };
}

/** Loads money into the user's wallet, enough for a paid event's fee. */
export async function topUp(api, user, amountPaise) {
  const res = await api('/wallet/topup', {
    token: user.token,
    body: { amountPaise },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
}

export function registerFor(api, user, eventId, slotId) {
  return api(`/events/${eventId}/slots/${slotId}/register`, { token: user.token, method: 'POST' });
}

/** Registers and returns the registration (with its pass, if one was issued). */
export async function registered(api, user, eventId, slotId) {
  const res = await registerFor(api, user, eventId, slotId);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}
