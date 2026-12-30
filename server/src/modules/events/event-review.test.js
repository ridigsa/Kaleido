// Event approval: every event starts as a request that an admin approves, or
// rejects with a note. Only an approved event can have a room booked for it
// and slots added, so attendees only ever see approved events. The database
// holds the same rules for anything that skips the API.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createRoom, createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import {
  addedSlot,
  approvedBooking,
  approvedEvent,
  createOrganiser,
  hoursFromNow,
  registerFor,
  uniqueTitle,
} from './test-helpers.js';

refuseProduction('the event review test');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('a tiny test image')]);

let api;
let closeApi;
let admin;
let club;
let otherClub;
let student;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Review Test Admin');
  club = await createOrganiser('Review Test Club');
  otherClub = await createOrganiser('Review Test Department', 'department');
  student = await createUser('student', 'Review Test Student');
});

// The tests run against the demo database, so close the requests they leave
// waiting: the admin's queue then shows only real ones.
after(async () => {
  await pool.query(
    `UPDATE events SET review_status = 'rejected', reviewed_by = $1, review_note = 'Test request, closed by the test'
      WHERE review_status = 'pending' AND host_id = ANY($2)`,
    [admin.id, [club.id, otherClub.id]],
  );
  await closeApi();
});

function requestEvent(organiser = club, fields = {}) {
  return api('/events', { token: organiser.token, body: { title: uniqueTitle('Review Event'), ...fields } });
}

function review(eventId, body, reviewer = admin) {
  return api(`/events/${eventId}/review`, { token: reviewer.token, body });
}

function bookRoom(eventId, organiser = club, roomId) {
  return api('/bookings', {
    token: organiser.token,
    body: {
      eventId,
      roomId,
      purpose: 'Review test booking',
      startsAt: hoursFromNow(200),
      endsAt: hoursFromNow(203),
      expectedHeadcount: 10,
    },
  });
}

const listed = async (user, query) => (await api(`/events?${query}`, { token: user.token })).body.events;

describe('an event request', () => {
  test('waits for an admin: only its host and admins see it, and it gets no room or slot yet', async () => {
    const roomId = await createRoom('Review Waiting Room', 40);
    const preferredStartsAt = hoursFromNow(200);
    const res = await requestEvent(club, {
      eventType: 'workshop',
      preferredStartsAt,
      details: 'Bring a laptop',
      feePaise: 5_000,
    });
    const { id, title } = res.body;
    await api(`/events/${id}/poster`, {
      token: club.token,
      method: 'PUT',
      raw: PNG,
      headers: { 'Content-Type': 'image/png' },
    });

    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.eventType, 'workshop');
    assert.equal(Date.parse(res.body.preferredStartsAt), Date.parse(preferredStartsAt));
    assert.deepEqual(res.body.review, { status: 'pending', note: null, at: null });
    assert.deepEqual(res.body.slots, []);

    assert.equal((await api(`/events/${id}`, { token: student.token })).status, 404);
    assert.equal((await api(`/events/${id}/poster`, { token: student.token })).status, 404);
    assert.equal((await api(`/events/${id}`, { token: otherClub.token })).status, 404);
    assert.equal((await api(`/events/${id}`, { token: admin.token })).status, 200);
    assert.equal((await api(`/events/${id}/poster`, { token: club.token })).status, 200);
    assert.equal((await listed(student, `q=${encodeURIComponent(title)}`)).length, 0);
    const mine = (await listed(club, 'mine=true&pageSize=50')).find((event) => event.id === id);
    assert.equal(mine.review.status, 'pending');

    const booking = await bookRoom(id, club, roomId);
    assert.equal(booking.status, 409);
    assert.equal(booking.body.error.code, 'event_not_approved');
    assert.match(booking.body.error.message, /not approved this event yet/);
    const slot = await api(`/events/${id}/slots`, {
      token: club.token,
      body: { bookingId: randomUUID(), startsAt: hoursFromNow(200), endsAt: hoursFromNow(201) },
    });
    assert.equal(slot.status, 409);
    assert.equal(slot.body.error.code, 'event_not_approved');
  });

  test('once approved, the club books a room for it and adds a slot, and attendees can register', async () => {
    const { body: request } = await requestEvent(club, { title: uniqueTitle('Approved Talk'), eventType: 'talk' });
    const approved = await review(request.id, { decision: 'approve', note: 'Looks good' });
    const roomId = await createRoom('Review Approved Room', 40);
    const booking = await bookRoom(request.id, club, roomId);
    await api(`/bookings/${booking.body.id}/approve`, { token: admin.token, body: {} });
    const page = await addedSlot(api, {
      club,
      eventId: request.id,
      bookingId: booking.body.id,
      startsAt: hoursFromNow(200),
      endsAt: hoursFromNow(201),
    });

    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.review.status, 'approved');
    assert.equal(approved.body.review.note, 'Looks good');
    assert.ok(approved.body.review.at);
    assert.equal(booking.status, 201, JSON.stringify(booking.body));
    assert.deepEqual(booking.body.event, { id: request.id, title: request.title });
    assert.equal(booking.body.title, request.title, 'the booking is named after the event');
    assert.equal(page.slots.length, 1);

    const seen = await api(`/events/${request.id}`, { token: student.token });
    assert.equal(seen.status, 200);
    assert.equal(seen.body.review, undefined, 'attendees are not shown the review');
    assert.equal((await registerFor(api, student, request.id, page.slots[0].id)).status, 201);

    // The club's list counts the registration against the event's seats.
    const card = (await listed(club, `mine=true&q=${encodeURIComponent(request.title)}`)).find(
      (event) => event.id === request.id,
    );
    assert.deepEqual(card.seats, { registered: 1, capacity: page.slots[0].capacity });
    assert.equal(card.liveNow, false, 'its slot is still to come');
    const public_ = (await listed(student, `q=${encodeURIComponent(request.title)}`)).find((e) => e.id === request.id);
    assert.equal(public_.seats, undefined, 'attendees are not shown the totals');

    const { rows } = await pool.query(
      `SELECT action, details FROM audit_log WHERE entity_id = $1 AND action LIKE 'event.%' ORDER BY id`,
      [request.id],
    );
    assert.deepEqual(
      rows.map((row) => row.action),
      ['event.create', 'event.approve', 'event.slot_add'],
    );
    assert.equal(rows[1].details.note, 'Looks good');
  });

  test('a rejection needs a note, which the club sees, and the decision is final', async () => {
    const { body: request } = await requestEvent();

    const noNote = await review(request.id, { decision: 'reject' });
    const rejected = await review(request.id, { decision: 'reject', note: 'Clashes with the main stage show' });
    const approveAfter = await review(request.id, { decision: 'approve' });
    const booking = await bookRoom(request.id, club, await createRoom('Review Rejected Room', 40));
    const clubView = await api(`/events/${request.id}`, { token: club.token });

    assert.equal(noNote.status, 400);
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.review.status, 'rejected');
    assert.equal(approveAfter.status, 409);
    assert.equal(approveAfter.body.error.code, 'event_review_final');
    assert.equal(booking.status, 409);
    assert.equal(booking.body.error.code, 'event_not_approved');
    assert.equal(clubView.body.review.note, 'Clashes with the main stage show');
    assert.equal((await api(`/events/${request.id}`, { token: student.token })).status, 404);
  });

  test('once approved, the fee is fixed; the title can still change', async () => {
    const { body: request } = await requestEvent(club, { feePaise: 10_000 });
    const whilePending = await api(`/events/${request.id}`, {
      token: club.token,
      method: 'PATCH',
      body: { feePaise: 12_000 },
    });
    await review(request.id, { decision: 'approve' });
    const fee = await api(`/events/${request.id}`, { token: club.token, method: 'PATCH', body: { feePaise: 0 } });
    const title = await api(`/events/${request.id}`, {
      token: club.token,
      method: 'PATCH',
      body: { title: 'Renamed After Approval' },
    });

    assert.equal(whilePending.status, 200);
    assert.equal(fee.status, 409);
    assert.equal(fee.body.error.code, 'event_fee_locked');
    assert.equal(title.status, 200);
    assert.equal(title.body.feePaise, 12_000);
  });
});

describe('who reviews and who sees requests', () => {
  test('only admins approve or reject', async () => {
    const { body: request } = await requestEvent();

    const byClub = await review(request.id, { decision: 'approve' }, club);
    const byStudent = await review(request.id, { decision: 'approve' }, student);

    assert.equal(byClub.status, 403);
    assert.equal(byStudent.status, 403);
  });

  test("an admin sees every club's waiting requests; a club sees only its own", async () => {
    const tag = uniqueTitle('Queue');
    const { body: mine } = await requestEvent(club, { title: `${tag} Ours` });
    const { body: theirs } = await requestEvent(otherClub, { title: `${tag} Theirs` });

    const queue = await listed(admin, `review=pending&q=${encodeURIComponent(tag)}`);
    const clubQueue = await api('/events?review=pending', { token: club.token });
    const clubOwn = await listed(club, 'mine=true&review=pending&pageSize=50');

    const ids = queue.map((event) => event.id);
    assert.ok(ids.includes(mine.id) && ids.includes(theirs.id), 'both requests are in the queue');
    assert.ok(queue.every((event) => event.review.status === 'pending'));
    assert.equal(clubQueue.status, 403);
    assert.ok(clubOwn.some((event) => event.id === mine.id));
    assert.ok(!clubOwn.some((event) => event.id === theirs.id));
  });

  test('a club books rooms only for its own events', async () => {
    const eventId = await approvedEvent(api, { club, admin });
    const res = await bookRoom(eventId, otherClub, await createRoom('Review Others Room', 40));
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'not_event_host');
  });

  test('an event an admin creates for a club is approved at once', async () => {
    const res = await api('/events', {
      token: admin.token,
      body: { title: uniqueTitle('Admin Event'), hostId: club.id },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.review.status, 'approved');
  });
});

describe('the database holds the same rules', () => {
  const refusedBy = (constraint) => (err) => err.constraint === constraint;

  test('events start as requests; only an admin decides, once; a rejection has a note; the approved fee stays', async () => {
    const { body: pending } = await requestEvent();
    const approvedId = await approvedEvent(api, { club, admin });
    const update = (id, sql, params = []) => pool.query(`UPDATE events SET ${sql} WHERE id = $1`, [id, ...params]);

    await assert.rejects(
      pool.query(`INSERT INTO events (host_id, title, review_status) VALUES ($1, 'Sneaky', 'approved')`, [club.id]),
      refusedBy('event_review_starts_pending'),
    );
    await assert.rejects(
      update(pending.id, `review_status = 'approved', reviewed_by = $2`, [club.id]),
      refusedBy('event_reviewer_is_admin'),
    );
    await assert.rejects(
      update(pending.id, `review_status = 'rejected', reviewed_by = $2`, [admin.id]),
      refusedBy('event_rejection_has_note'),
    );
    await assert.rejects(
      update(approvedId, `review_status = 'rejected', reviewed_by = $2, review_note = 'Changed my mind'`, [admin.id]),
      refusedBy('event_review_final'),
    );
    await assert.rejects(update(approvedId, `review_note = 'Edited'`), refusedBy('event_review_final'));
    await assert.rejects(update(approvedId, `fee_paise = 100`), refusedBy('event_fee_approved'));
  });

  test('bookings name an approved event of the club and keep it; slots need an approved event', async () => {
    const { body: pending } = await requestEvent();
    const eventId = await approvedEvent(api, { club, admin });
    const otherEventId = await approvedEvent(api, { club, admin });
    const roomId = await createRoom('Review SQL Room', 40);
    const bookingId = await approvedBooking(api, {
      club,
      admin,
      eventId,
      roomId,
      from: hoursFromNow(210),
      to: hoursFromNow(212),
    });
    const insertBooking = (forEvent) =>
      pool.query(
        `INSERT INTO bookings (room_id, requested_by, title, purpose, starts_at, ends_at, expected_headcount, event_id)
         VALUES ($1, $2, 'Raw', 'Raw booking', $3, $4, 1, $5)`,
        [roomId, club.id, hoursFromNow(220), hoursFromNow(221), forEvent],
      );

    await assert.rejects(insertBooking(null), refusedBy('booking_needs_approved_event'));
    await assert.rejects(insertBooking(pending.id), refusedBy('booking_needs_approved_event'));
    await assert.rejects(
      pool.query('UPDATE bookings SET event_id = $2 WHERE id = $1', [bookingId, otherEventId]),
      refusedBy('booking_event_fixed'),
    );
    await assert.rejects(
      pool.query('INSERT INTO event_slots (event_id, booking_id, starts_at, ends_at) VALUES ($1, $2, $3, $4)', [
        pending.id,
        bookingId,
        hoursFromNow(210),
        hoursFromNow(211),
      ]),
      refusedBy('event_slot_needs_approval'),
    );
  });
});
