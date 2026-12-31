// Notifications: who gets one when an event or booking is decided, a slot
// moves or a slot nearly fills; that a change which fails tells nobody; and
// that each person reads, pages and marks read only their own.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createRoom, createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import {
  approvedBooking,
  approvedEvent,
  createOrganiser,
  eventWithSlot,
  hoursFromNow,
  registered,
  registerFor,
  uniqueTitle,
} from '../events/test-helpers.js';
import { notify } from './service.js';

refuseProduction('the notifications test');

let api;
let closeApi;
let admin;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Notify Test Admin');
});

after(() => closeApi());

/** Every notification of this person, newest first, straight from the table. */
async function notificationsOf(user) {
  const { rows } = await pool.query(
    'SELECT kind, details, link, read_at FROM notifications WHERE user_id = $1 ORDER BY id DESC',
    [user.id],
  );
  return rows;
}

const kindsOf = async (user) => (await notificationsOf(user)).map((row) => row.kind);

function requestEvent(club, title = uniqueTitle('Notify Event')) {
  return api('/events', { token: club.token, body: { title } });
}

const review = (eventId, body) => api(`/events/${eventId}/review`, { token: admin.token, body });

function requestBooking(club, { eventId, roomId, from, to }) {
  return api('/bookings', {
    token: club.token,
    body: { eventId, roomId, purpose: 'Notify test booking', startsAt: from, endsAt: to, expectedHeadcount: 1 },
  });
}

describe('an event request decided', () => {
  test('approving it tells the club that asked, with a link to the event', async () => {
    const club = await createOrganiser('Notify Approve Club');
    const title = uniqueTitle('Street Play Night');
    const { body: event } = await requestEvent(club, title);

    assert.deepEqual(await notificationsOf(club), [], 'asking tells nobody anything yet');
    assert.equal((await review(event.id, { decision: 'approve' })).status, 200);

    assert.deepEqual(await notificationsOf(club), [
      {
        kind: 'event_approved',
        details: { eventId: event.id, eventTitle: title, note: null },
        link: `/manage/${event.id}`,
        read_at: null,
      },
    ]);
    assert.deepEqual(await notificationsOf(admin), [], 'the admin who decided gets nothing');
  });

  test('turning it down tells the club, with the note; a second decision is refused and tells nobody', async () => {
    const club = await createOrganiser('Notify Reject Club', 'department');
    const { body: event } = await requestEvent(club);
    await review(event.id, { decision: 'reject', note: 'Clashes with the main stage show' });

    const [rejected] = await notificationsOf(club);
    assert.equal(rejected.kind, 'event_rejected');
    assert.equal(rejected.details.note, 'Clashes with the main stage show');

    assert.equal((await review(event.id, { decision: 'approve' })).status, 409);
    assert.deepEqual(await kindsOf(club), ['event_rejected']);
  });

  test('an event an admin creates for a club tells the club it is approved', async () => {
    const club = await createOrganiser('Notify Hosted Club');
    const res = await api('/events', {
      token: admin.token,
      body: { title: uniqueTitle('Admin Made'), hostId: club.id },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(await kindsOf(club), ['event_approved']);
  });
});

describe('a room booking decided', () => {
  test('approving tells the club which room and when; turning down carries the note', async () => {
    const club = await createOrganiser('Notify Booking Club');
    const eventId = await approvedEvent(api, { club, admin });
    const roomId = await createRoom('Notify Auditorium', 300);
    const from = hoursFromNow(30);
    const to = hoursFromNow(32);
    const { body: booking } = await requestBooking(club, { eventId, roomId, from, to });
    await api(`/bookings/${booking.id}/approve`, { token: admin.token, body: {} });

    const [approved] = await notificationsOf(club);
    assert.equal(approved.kind, 'booking_approved');
    assert.equal(approved.link, `/manage/${eventId}`);
    assert.equal(approved.details.bookingId, booking.id);
    assert.equal(approved.details.eventId, eventId);
    assert.equal(approved.details.room, booking.room.name);
    assert.equal(Date.parse(approved.details.startsAt), Date.parse(from));
    assert.equal(Date.parse(approved.details.endsAt), Date.parse(to));

    const { body: second } = await requestBooking(club, {
      eventId,
      roomId,
      from: hoursFromNow(40),
      to: hoursFromNow(41),
    });
    await api(`/bookings/${second.id}/reject`, { token: admin.token, body: { note: 'The room is being repaired' } });
    const [rejected] = await notificationsOf(club);
    assert.equal(rejected.kind, 'booking_rejected');
    assert.equal(rejected.details.note, 'The room is being repaired');
  });

  test('an approval refused because the room is taken tells nobody', async () => {
    const first = await createOrganiser('Notify First Club');
    const second = await createOrganiser('Notify Second Club');
    const roomId = await createRoom('Notify Shared Room', 100);
    const from = hoursFromNow(50);
    const to = hoursFromNow(52);
    const { body: a } = await requestBooking(first, {
      eventId: await approvedEvent(api, { club: first, admin }),
      roomId,
      from,
      to,
    });
    const { body: b } = await requestBooking(second, {
      eventId: await approvedEvent(api, { club: second, admin }),
      roomId,
      from,
      to,
    });
    assert.equal((await api(`/bookings/${a.id}/approve`, { token: admin.token, body: {} })).status, 200);
    const clash = await api(`/bookings/${b.id}/approve`, { token: admin.token, body: {} });
    assert.equal(clash.status, 409);

    assert.deepEqual(await kindsOf(second), ['event_approved'], 'only its event approval, no booking news');
  });
});

describe('a slot moved to another room', () => {
  test('tells everyone registered for it where it is now, and nobody else', async () => {
    const club = await createOrganiser('Notify Move Club');
    const { event, slotId } = await eventWithSlot(api, { club, admin, capacity: 40, startsIn: 70 });
    const slot = event.slots[0];
    const ana = await createUser('student', 'Notify Ana');
    const guest = await createUser('visitor', 'Notify Guest');
    const bystander = await createUser('student', 'Notify Bystander');
    await registered(api, ana, event.id, slotId);
    await registered(api, guest, event.id, slotId);

    const bigRoom = await createRoom('Notify Big Hall', 300);
    const bigBooking = await approvedBooking(api, {
      club,
      admin,
      eventId: event.id,
      roomId: bigRoom,
      from: slot.startsAt,
      to: slot.endsAt,
    });
    const clubBefore = await kindsOf(club);
    const moved = await api(`/events/${event.id}/slots/${slotId}`, {
      token: club.token,
      method: 'PATCH',
      body: { bookingId: bigBooking },
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const newRoom = moved.body.slots[0].venue.name;

    for (const person of [ana, guest]) {
      const [note] = await notificationsOf(person);
      assert.equal(note.kind, 'slot_moved');
      assert.equal(note.link, `/events/${event.id}`);
      assert.equal(note.details.eventTitle, event.title);
      assert.equal(note.details.room, newRoom);
      assert.equal(note.details.before.room, slot.venue.name);
      assert.equal(Date.parse(note.details.startsAt), Date.parse(slot.startsAt));
    }
    assert.deepEqual(await notificationsOf(bystander), []);
    assert.deepEqual(await kindsOf(club), clubBefore, 'the club that moved it gets nothing new');
  });
});

describe('a slot nearly full', () => {
  test('tells the host once, on the registration that reaches 95%, and never on a refused one', async () => {
    const club = await createOrganiser('Notify Full Club');
    const { event, slotId } = await eventWithSlot(api, { club, admin, capacity: 20, startsIn: 80 });
    const nearlyFull = async () => (await kindsOf(club)).filter((kind) => kind === 'slot_nearly_full').length;

    for (let i = 1; i <= 18; i++)
      await registered(api, await createUser('student', `Notify Seat ${i}`), event.id, slotId);
    assert.equal(await nearlyFull(), 0, '18 of 20 is 90%');

    await registered(api, await createUser('student', 'Notify Seat 19'), event.id, slotId);
    assert.equal(await nearlyFull(), 1, '19 of 20 is 95%');
    const [note] = await notificationsOf(club);
    assert.deepEqual(
      { ...note.details, startsAt: Date.parse(note.details.startsAt) },
      {
        eventId: event.id,
        eventTitle: event.title,
        slotId,
        startsAt: Date.parse(event.slots[0].startsAt),
        registered: 19,
        capacity: 20,
      },
    );
    assert.equal(note.link, `/manage/${event.id}`);

    await registered(api, await createUser('student', 'Notify Seat 20'), event.id, slotId);
    const full = await registerFor(api, await createUser('student', 'Notify Seat 21'), event.id, slotId);
    assert.equal(full.status, 409);
    assert.equal(await nearlyFull(), 1, 'the last seat and the refused one tell nobody again');
  });

  test('registrations arriving together still tell the host only once', async () => {
    const club = await createOrganiser('Notify Rush Club');
    const { event, slotId } = await eventWithSlot(api, { club, admin, capacity: 20, startsIn: 90 });
    for (let i = 1; i <= 16; i++)
      await registered(api, await createUser('student', `Notify Rush ${i}`), event.id, slotId);
    const late = await Promise.all([1, 2, 3, 4].map((i) => createUser('student', `Notify Late ${i}`)));

    const results = await Promise.all(late.map((student) => registerFor(api, student, event.id, slotId)));
    assert.deepEqual(
      results.map((res) => res.status),
      [201, 201, 201, 201],
    );
    const told = (await notificationsOf(club)).filter((note) => note.kind === 'slot_nearly_full');
    assert.equal(told.length, 1);
    assert.equal(told[0].details.registered, 19, 'on the 19th of 20, whichever request that was');
  });
});

describe('reading your own notifications', () => {
  let student;
  let other;

  before(async () => {
    student = await createUser('student', 'Notify Reader');
    other = await createUser('student', 'Notify Other Reader');
    for (let i = 1; i <= 35; i++) {
      await notify(pool, {
        userIds: [student.id],
        kind: 'event_approved',
        details: { eventId: null, eventTitle: `Reader Event ${i}`, note: null },
        link: '/events',
      });
    }
    await notify(pool, {
      userIds: [other.id],
      kind: 'event_approved',
      details: { eventTitle: 'Not yours' },
      link: '/',
    });
    // One from last month, which still counts as unread but not as this week.
    await pool.query(
      `INSERT INTO notifications (user_id, kind, details, created_at)
       VALUES ($1, 'event_approved', '{"eventTitle": "Long ago"}', now() - interval '30 days')`,
      [student.id],
    );
  });

  const get = (user, query = '') => api(`/notifications${query}`, { token: user.token });
  const markRead = (user, body) => api('/notifications/read', { token: user.token, body });

  test('newest first, 30 at a time, and the next page picks up where the last stopped', async () => {
    const first = await get(student);
    assert.equal(first.status, 200);
    assert.equal(first.body.notifications.length, 30);
    assert.equal(first.body.notifications[0].details.eventTitle, 'Long ago', 'the newest row written');
    assert.equal(first.body.notifications[1].details.eventTitle, 'Reader Event 35');
    assert.deepEqual(Object.keys(first.body.notifications[1]).sort(), [
      'createdAt',
      'details',
      'id',
      'kind',
      'link',
      'readAt',
    ]);

    const second = await get(student, `?before=${first.body.nextBefore}`);
    assert.equal(second.body.notifications.length, 6);
    assert.equal(second.body.notifications.at(-1).details.eventTitle, 'Reader Event 1');
    assert.equal(second.body.nextBefore, null);

    const titles = [...first.body.notifications, ...second.body.notifications].map((n) => n.details.eventTitle);
    assert.ok(!titles.includes('Not yours'));
    assert.equal(new Set(titles).size, 36);
  });

  test('the counts, and marking one or all read, touch only your own', async () => {
    assert.deepEqual((await api('/notifications/count', { token: student.token })).body, { unread: 36, thisWeek: 35 });

    const { body: page } = await get(student, '?limit=2');
    const [newest, next] = page.notifications;
    const theirs = (await get(other)).body.notifications[0];

    const one = await markRead(student, { ids: [newest.id, theirs.id] });
    assert.equal(one.status, 200);
    assert.deepEqual(one.body, { unread: 35, thisWeek: 35 });
    assert.equal((await get(other)).body.notifications[0].readAt, null, "someone else's stays unread");

    const unread = await get(student, '?unread=true&limit=100');
    assert.equal(unread.body.notifications.length, 35);
    assert.equal(unread.body.notifications[0].id, next.id);

    assert.deepEqual((await markRead(student, { all: true })).body, { unread: 0, thisWeek: 35 });
    assert.equal((await get(student, '?unread=true')).body.notifications.length, 0);
    assert.notEqual((await get(student, '?limit=1')).body.notifications[0].readAt, null);
    assert.deepEqual((await api('/notifications/count', { token: other.token })).body, { unread: 1, thisWeek: 1 });
  });

  test('requests that make no sense are refused', async () => {
    for (const body of [{}, { ids: [] }, { ids: ['first'] }, { all: false }, { ids: [1], all: true }]) {
      assert.equal((await markRead(student, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await get(student, '?limit=0')).status, 400);
    assert.equal((await get(student, '?before=soon')).status, 400);
  });
});

describe('who gets notifications', () => {
  test('admins, vendors and DoSM have none to read, and notify() skips them', async () => {
    const others = [admin, await createUser('vendor', 'Notify Vendor'), await createUser('coupon_desk', 'Notify DoSM')];
    for (const user of others) {
      assert.equal((await api('/notifications', { token: user.token })).status, 403);
      assert.equal((await api('/notifications/count', { token: user.token })).status, 403);
    }
    const club = await createOrganiser('Notify Club Reader');
    const written = await notify(pool, {
      userIds: [...others.map((user) => user.id), club.id, club.id],
      kind: 'event_approved',
      details: { eventTitle: 'For whom' },
      link: '/',
    });
    assert.equal(written, 1, 'only the club, once');
    assert.throws(() => notify(pool, { userIds: [club.id], kind: 'party', details: {}, link: '/' }), /Unknown/);
  });

  test('a notification can only be marked read, once, and never removed', async () => {
    const student = await createUser('student', 'Notify Guarded');
    await notify(pool, {
      userIds: [student.id],
      kind: 'event_approved',
      details: { eventTitle: 'Guarded' },
      link: '/',
    });
    const { rows } = await pool.query('SELECT id FROM notifications WHERE user_id = $1', [student.id]);
    const id = rows[0].id;

    await assert.rejects(
      pool.query(`UPDATE notifications SET details = '{"eventTitle": "Changed"}' WHERE id = $1`, [id]),
      /only be marked read/,
    );
    await pool.query('UPDATE notifications SET read_at = now() WHERE id = $1', [id]);
    await assert.rejects(pool.query('UPDATE notifications SET read_at = now() WHERE id = $1', [id]), /once/);
    await assert.rejects(pool.query('DELETE FROM notifications WHERE id = $1', [id]), /not allowed/);
  });
});
