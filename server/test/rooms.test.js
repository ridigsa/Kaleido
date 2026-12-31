// Rooms for admins: the headline mark, one day's timetable across rooms,
// and switching a room off, which waits until its bookings are over.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { campusToday } from '../src/services/rooms.js';
import { approvedBooking, approvedEvent, createOrganiser, hoursFromNow } from '../src/modules/events/test-helpers.js';
import { createRoom, createUser, pool, refuseProduction, startApi } from './support.js';

refuseProduction('the rooms test');

let api;
let closeApi;
let admin;
let club;
let eventId;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Rooms Test Admin');
  club = await createOrganiser('Rooms Test Club');
  eventId = await approvedEvent(api, { club, admin, fields: { title: 'Rooms Test Night' } });
});

after(() => closeApi());

/** A booking request from the club for the room, not yet decided. Returns its id. */
async function requested(roomId, from, to) {
  const res = await api('/bookings', {
    token: club.token,
    body: { eventId, roomId, purpose: 'Rooms test', startsAt: from, endsAt: to, expectedHeadcount: 1 },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

const switchOff = (roomId) =>
  api(`/rooms/${roomId}`, { token: admin.token, method: 'PATCH', body: { isActive: false } });

const roomById = async (roomId) => {
  const res = await api('/rooms?includeInactive=true', { token: admin.token });
  assert.equal(res.status, 200);
  return res.body.rooms.find((room) => room.id === roomId);
};

describe('rooms', () => {
  test('say whether they are a headline venue', async () => {
    const headline = await createRoom('Rooms Test Stage');
    const plain = await createRoom('Rooms Test Hall');
    await pool.query('UPDATE rooms SET is_headline = true WHERE id = $1', [headline]);

    assert.equal((await roomById(headline)).isHeadline, true);
    assert.equal((await roomById(plain)).isHeadline, false);
  });
});

describe('the timetable', () => {
  test("lists one day's booked rooms, each with its approved bookings and their events", async () => {
    const roomId = await createRoom('Rooms Test Timetable');
    const from = hoursFromNow(30);
    const to = hoursFromNow(32);
    const bookingId = await approvedBooking(api, { club, admin, eventId, roomId, from, to });
    const pendingRoom = await createRoom('Rooms Test Pending');
    await requested(pendingRoom, from, to);

    const day = campusToday(new Date(from));
    const res = await api(`/rooms/timetable?day=${day}`, { token: admin.token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.day, day);

    const room = res.body.rooms.find((r) => r.id === roomId);
    assert.ok(room, 'the booked room is listed');
    assert.deepEqual(
      room.bookings.map((b) => [b.id, b.eventId, b.eventTitle, b.organiser, b.startsAt, b.endsAt]),
      [[bookingId, eventId, 'Rooms Test Night', club.orgName, from, to]],
    );
    assert.equal(
      res.body.rooms.some((r) => r.id === pendingRoom),
      false,
      'a request not yet approved is not on it',
    );

    const names = res.body.rooms.map((r) => r.name);
    assert.deepEqual(names, names.toSorted(), 'rooms by name');

    const other = await api(`/rooms/timetable?day=${campusToday(new Date(hoursFromNow(24 * 9)))}`, {
      token: admin.token,
    });
    assert.equal(
      other.body.rooms.some((r) => r.id === roomId),
      false,
      'not on another day',
    );
  });

  test("shows today by default, with today's booked and free counts", async () => {
    const res = await api('/rooms/timetable', { token: admin.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.day, campusToday());
    assert.ok(Number.isInteger(res.body.today.bookedRooms) && res.body.today.bookedRooms >= 0);
    assert.ok(Number.isInteger(res.body.today.freeNow) && res.body.today.freeNow >= 0);
  });

  test('is for admins, and wants a real day', async () => {
    assert.equal((await api('/rooms/timetable', { token: club.token })).status, 403);
    const bad = await api('/rooms/timetable?day=31-12-2026', { token: admin.token });
    assert.equal(bad.status, 400);
  });
});

describe('switching a room off', () => {
  test('is refused while it has bookings still to come, and names them', async () => {
    const roomId = await createRoom('Rooms Test Busy');
    await approvedBooking(api, { club, admin, eventId, roomId, from: hoursFromNow(5), to: hoursFromNow(7) });

    const res = await api(`/rooms/${roomId}`, {
      token: admin.token,
      method: 'PATCH',
      body: { isActive: false, capacity: 99 },
    });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error.code, 'room_has_bookings');
    assert.match(res.body.error.message, /1 booking still to come: Rooms Test Night \(/);
    assert.equal(res.body.error.details.bookings.length, 1);

    const room = await roomById(roomId);
    assert.equal(room.isActive, true, 'still open');
    assert.equal(room.capacity, 500, 'and nothing else in the request changed');
  });

  test('works for a room with nothing ahead, and it can be switched back on', async () => {
    const roomId = await createRoom('Rooms Test Quiet');
    const pendingId = await requested(roomId, hoursFromNow(6), hoursFromNow(8));

    const off = await switchOff(roomId);
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.isActive, false);
    const approve = await api(`/bookings/${pendingId}/approve`, { token: admin.token, body: {} });
    assert.equal(approve.status, 409, 'a request for a switched-off room cannot be approved');

    const on = await api(`/rooms/${roomId}`, { token: admin.token, method: 'PATCH', body: { isActive: true } });
    assert.equal(on.status, 200);
    assert.equal(on.body.isActive, true);
  });

  test('and approving a booking at the same moment: exactly one of them goes through', async () => {
    for (let i = 0; i < 6; i++) {
      const roomId = await createRoom('Rooms Test Race');
      const bookingId = await requested(roomId, hoursFromNow(10 + i * 3), hoursFromNow(11 + i * 3));

      const [approve, off] = await Promise.all([
        api(`/bookings/${bookingId}/approve`, { token: admin.token, body: {} }),
        switchOff(roomId),
      ]);
      const outcome = [approve.status, off.status].sort().join(' ');
      assert.equal(outcome, '200 409', `approve ${approve.status}, switch off ${off.status}`);

      const room = await roomById(roomId);
      const { rows } = await pool.query('SELECT status FROM bookings WHERE id = $1', [bookingId]);
      assert.equal(room.isActive, off.status !== 200);
      assert.equal(rows[0].status, approve.status === 200 ? 'approved' : 'pending');
    }
  });
});
