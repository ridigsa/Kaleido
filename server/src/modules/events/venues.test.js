// Slots live inside approved room bookings made for the event by its host.
// These tests cover the booking rules, moving to a bigger room (book it, move the
// slots, cancel the old booking), room capacity changes, and who may edit.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createRoom, createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import {
  addedSlot,
  approvedBooking,
  approvedEvent,
  createOrganiser,
  eventWithSlot,
  hoursFromNow,
  registered,
  uniqueTitle,
} from './test-helpers.js';

refuseProduction('the venue test');

let api;
let closeApi;
let admin;
let club;
let otherClub;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Venue Test Admin');
  club = await createOrganiser('Venue Test Club');
  otherClub = await createOrganiser('Venue Test Department', 'department');
});

after(() => closeApi());

function addSlot(eventId, slot) {
  return api(`/events/${eventId}/slots`, { token: club.token, body: slot });
}

const venueEvent = (organiser = club) =>
  approvedEvent(api, { club: organiser, admin, fields: { title: uniqueTitle('Venue Event') } });

function moveSlot(eventId, slotId, body, organiser = club) {
  return api(`/events/${eventId}/slots/${slotId}`, { token: organiser.token, method: 'PATCH', body });
}

// A booking of the room for the event, covering the slot's own times, so the slot fits it exactly.
function bookingCovering(event, slot, roomId) {
  return approvedBooking(api, { club, admin, eventId: event.id, roomId, from: slot.startsAt, to: slot.endsAt });
}

async function fillSlot(eventId, slotId, count) {
  for (let i = 1; i <= count; i++) {
    await registered(api, await createUser('student', `Venue Attendee ${i}`), eventId, slotId);
  }
}

describe('a slot needs an approved booking made for its event', () => {
  test('a pending booking, a booking for another event, or a time outside the booking is refused', async () => {
    const eventId = await venueEvent();
    const roomId = await createRoom('Venue Rules Room', 40);
    const from = hoursFromNow(60);
    const to = hoursFromNow(64);
    const pending = await api('/bookings', {
      token: club.token,
      body: { eventId, roomId, purpose: 'Not approved yet', startsAt: from, endsAt: to, expectedHeadcount: 1 },
    });
    const othersRoom = await createRoom('Venue Others Room', 40);
    const othersEvent = await venueEvent(otherClub);
    const others = await approvedBooking(api, {
      club: otherClub,
      admin,
      eventId: othersEvent,
      roomId: othersRoom,
      from,
      to,
    });
    const myOtherEvent = await venueEvent();
    const forMyOtherEvent = await approvedBooking(api, {
      club,
      admin,
      eventId: myOtherEvent,
      roomId,
      from: hoursFromNow(66),
      to: hoursFromNow(68),
    });
    const mine = await approvedBooking(api, {
      club,
      admin,
      eventId,
      roomId: othersRoom,
      from: hoursFromNow(70),
      to: hoursFromNow(72),
    });

    const cases = [
      [pending.body.id, from, hoursFromNow(61), /approved room booking; this booking is pending/],
      [others, from, hoursFromNow(61), /for another event/],
      [forMyOtherEvent, hoursFromNow(66), hoursFromNow(67), /for another event/],
      [mine, hoursFromNow(71), hoursFromNow(73), /must fit inside its room booking/],
    ];
    for (const [bookingId, startsAt, endsAt, message] of cases) {
      const res = await addSlot(eventId, { bookingId, startsAt, endsAt });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'booking_not_usable');
      assert.match(res.body.error.message, message);
    }
  });

  test('two slots in one booking cannot overlap', async () => {
    const eventId = await venueEvent();
    const roomId = await createRoom('Venue Overlap Room', 40);
    const bookingId = await approvedBooking(api, {
      club,
      admin,
      eventId,
      roomId,
      from: hoursFromNow(80),
      to: hoursFromNow(84),
    });

    await addedSlot(api, { club, eventId, bookingId, startsAt: hoursFromNow(80), endsAt: hoursFromNow(82) });
    const res = await addSlot(eventId, { bookingId, startsAt: hoursFromNow(81), endsAt: hoursFromNow(83) });

    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'slot_overlap');
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM event_slots WHERE booking_id = $1', [bookingId]);
    assert.equal(rows[0].n, 1, 'only the first slot is there');
  });

  test('a booking that holds event slots cannot be cancelled', async () => {
    const { bookingId } = await eventWithSlot(api, { club, admin });

    const res = await api(`/bookings/${bookingId}/cancel`, { token: club.token, body: {} });

    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'booking_has_slots');
  });
});

describe('moving to a bigger room', () => {
  test('book the bigger room, move the slot, then cancel the old booking', async () => {
    const {
      event,
      slotId,
      bookingId: smallBooking,
    } = await eventWithSlot(api, {
      club,
      admin,
      capacity: 3,
      startsIn: 90,
    });
    await fillSlot(event.id, slotId, 3);
    const bigRoom = await createRoom('Venue Big Room', 300);
    const bigBooking = await bookingCovering(event, event.slots[0], bigRoom);

    const moved = await moveSlot(event.id, slotId, { bookingId: bigBooking });
    const cancelOld = await api(`/bookings/${smallBooking}/cancel`, { token: club.token, body: {} });

    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.slots[0].capacity, 300, 'the limit is now the bigger room');
    assert.equal(moved.body.slots[0].registered, 3, 'everyone keeps their seat');
    assert.equal(moved.body.slots[0].venue.roomId, bigRoom);
    assert.equal(cancelOld.status, 200, 'the empty old booking can now be cancelled');

    const { rows } = await pool.query(
      `SELECT details FROM audit_log WHERE action = 'event.slot_move' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
      [event.id],
    );
    assert.equal(rows[0].details.before.capacity, 3);
    assert.equal(rows[0].details.after.capacity, 300);
    assert.equal(rows[0].details.before.bookingId, smallBooking);
  });

  test('a room smaller than the registrations is refused, with the numbers', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin, capacity: 5, startsIn: 100 });
    await fillSlot(event.id, slotId, 3);
    const tinyRoom = await createRoom('Venue Tiny Room', 2);
    const tinyBooking = await bookingCovering(event, event.slots[0], tinyRoom);

    const res = await moveSlot(event.id, slotId, { bookingId: tinyBooking });

    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'room_too_small');
    assert.match(
      res.body.error.message,
      /^3 people are registered for this slot, but Venue Tiny Room \w+ holds only 2$/,
    );
  });

  test('times change only while nobody is registered', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin, startsIn: 110 });
    const newTime = { startsAt: hoursFromNow(111), endsAt: hoursFromNow(112) };

    const whileEmpty = await moveSlot(event.id, slotId, newTime);
    await fillSlot(event.id, slotId, 1);
    const afterRegistering = await moveSlot(event.id, slotId, {
      startsAt: hoursFromNow(110),
      endsAt: hoursFromNow(111),
    });

    assert.equal(whileEmpty.status, 200);
    assert.equal(afterRegistering.status, 409);
    assert.equal(afterRegistering.body.error.code, 'slot_time_locked');
  });
});

describe('an admin changing a room’s capacity', () => {
  test('carries through to upcoming slots, and cannot go below the registrations', async () => {
    const { event, slotId, roomId } = await eventWithSlot(api, { club, admin, capacity: 10, startsIn: 120 });
    await fillSlot(event.id, slotId, 4);

    const grow = await api(`/rooms/${roomId}`, { token: admin.token, method: 'PATCH', body: { capacity: 80 } });
    const slotAfterGrow = (await api(`/events/${event.id}`, { token: club.token })).body.slots[0];
    const shrink = await api(`/rooms/${roomId}`, { token: admin.token, method: 'PATCH', body: { capacity: 3 } });

    assert.equal(grow.status, 200);
    assert.equal(slotAfterGrow.capacity, 80);
    assert.equal(shrink.status, 409);
    assert.equal(shrink.body.error.code, 'room_too_small');
  });
});

describe('who may edit an event', () => {
  test('another organiser gets 403; an admin may edit any event', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin });

    const byOther = await api(`/events/${event.id}`, {
      token: otherClub.token,
      method: 'PATCH',
      body: { title: 'Taken' },
    });
    const moveByOther = await moveSlot(
      event.id,
      slotId,
      { startsAt: hoursFromNow(1), endsAt: hoursFromNow(2) },
      otherClub,
    );
    const byAdmin = await api(`/events/${event.id}`, {
      token: admin.token,
      method: 'PATCH',
      body: { details: 'Bring ID' },
    });

    assert.equal(byOther.status, 403);
    assert.equal(byOther.body.error.code, 'not_event_host');
    assert.equal(moveByOther.status, 403);
    assert.equal(byAdmin.status, 200);
    assert.equal(byAdmin.body.details, 'Bring ID');

    const { rows } = await pool.query(
      `SELECT details FROM audit_log WHERE action = 'event.update' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
      [event.id],
    );
    assert.deepEqual(rows[0].details, { before: { details: '' }, after: { details: 'Bring ID' } });
  });

  test('students and visitors cannot create events', async () => {
    const student = await createUser('student', 'Venue Student');
    const res = await api('/events', { token: student.token, body: { title: 'Mine' } });
    assert.equal(res.status, 403);
  });

  test('a slot with registrations cannot be removed; an empty one can', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin, startsIn: 130 });
    const roomId = await createRoom('Venue Extra Room', 30);
    const bookingId = await approvedBooking(api, {
      club,
      admin,
      eventId: event.id,
      roomId,
      from: hoursFromNow(140),
      to: hoursFromNow(142),
    });
    const added = await api(`/events/${event.id}/slots`, {
      token: club.token,
      body: { bookingId, startsAt: hoursFromNow(140), endsAt: hoursFromNow(141) },
    });
    await fillSlot(event.id, slotId, 1);

    const removeFull = await api(`/events/${event.id}/slots/${slotId}`, { token: club.token, method: 'DELETE' });
    const removeEmpty = await api(`/events/${event.id}/slots/${added.body.slots[1].id}`, {
      token: club.token,
      method: 'DELETE',
    });

    assert.equal(added.status, 201);
    assert.equal(removeFull.status, 409);
    assert.equal(removeFull.body.error.code, 'slot_has_registrations');
    assert.equal(removeEmpty.status, 200);
    assert.equal(removeEmpty.body.slots.length, 1);
  });
});
