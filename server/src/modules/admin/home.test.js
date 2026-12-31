// Home for admins: today's slots with their counts, what is under way,
// check-ins by hour, what waits for review, today's money, and who may see it.
//
//   npm test        Postgres must be up (npm run db:up)
//
// Other test files write to the same database at the same time, so the
// fest-wide figures are checked as "at least" what this file added.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createRoom, createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { festDay } from '../events/stats.js';
import {
  approvedEvent,
  createOrganiser,
  eventWithSlot,
  registered,
  topUp,
  uniqueTitle,
} from '../events/test-helpers.js';
import { fillHours } from './service.js';

refuseProduction('the admin home test');

const campusHour = (date) =>
  Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(date),
  );

let api;
let closeApi;
let admin;
let club;
let soon; // starts in 3 minutes: two registered, one pass, checked in
let underWayEventId;
let underWaySlotId;

/**
 * A slot that started up to half an hour ago (never before midnight), in a
 * booking that started the day before. The API only books the future, so
 * this goes straight into the database.
 */
async function slotUnderWay(eventId) {
  const roomId = await createRoom('Home Test Room', 40);
  const {
    rows: [booking],
  } = await pool.query(
    `INSERT INTO bookings (room_id, requested_by, event_id, title, purpose, starts_at, ends_at, expected_headcount)
     VALUES ($1, $2, $3, 'Home test booking', 'Home test', now() - interval '1 day', now() + interval '3 hours', 1)
     RETURNING id`,
    [roomId, club.id, eventId],
  );
  await pool.query(`UPDATE bookings SET status = 'approved', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [
    booking.id,
    admin.id,
  ]);
  const {
    rows: [slot],
  } = await pool.query(
    `INSERT INTO event_slots (event_id, booking_id, starts_at, ends_at, capacity)
     VALUES ($1, $2,
             greatest(now() - interval '30 minutes',
                      (now() AT TIME ZONE 'Asia/Kolkata')::date::timestamp AT TIME ZONE 'Asia/Kolkata'),
             now() + interval '90 minutes', 1)
     RETURNING id`,
    [eventId, booking.id],
  );
  return slot.id;
}

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Home Test Admin');
  club = await createOrganiser('Home Test Club');

  soon = await eventWithSlot(api, { club, admin, capacity: 30, startsIn: 0.05, event: { studentPasses: false } });
  const guest = await createUser('visitor', 'Home Test Guest');
  const { pass } = await registered(api, guest, soon.event.id, soon.slotId);
  await registered(api, await createUser('student', 'Home Test Student'), soon.event.id, soon.slotId); // no pass needed
  const scan = await api('/check-ins', { token: admin.token, body: { token: pass.token } });
  assert.equal(scan.status, 201, JSON.stringify(scan.body));

  underWayEventId = await approvedEvent(api, { club, admin });
  underWaySlotId = await slotUnderWay(underWayEventId);

  const request = await api('/events', { token: club.token, body: { title: uniqueTitle('Home Test Request') } });
  assert.equal(request.status, 201, JSON.stringify(request.body));
  await topUp(api, guest, 25_000);
});

after(() => closeApi());

const home = async (user = admin) => {
  const res = await api('/admin/home', { token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};

describe('Home', () => {
  test("lists today's slots in time order, each with its counts", async () => {
    const body = await home();

    const live = body.slots.find((slot) => slot.slotId === underWaySlotId);
    assert.ok(live, 'the slot under way is listed');
    assert.equal(live.live, true);
    assert.equal(live.eventId, underWayEventId);
    assert.equal(live.hostName, club.orgName);
    assert.equal(live.seats, 40, "the room's seats");
    assert.match(live.room.name, /^Home Test Room/);
    assert.deepEqual([live.registered, live.withPass, live.checkedIn], [0, 0, 0]);

    const startsAt = (slot) => new Date(slot.startsAt).getTime();
    for (let i = 1; i < body.slots.length; i++) {
      assert.ok(startsAt(body.slots[i - 1]) <= startsAt(body.slots[i]), 'soonest first');
    }
    const today = festDay(new Date());
    assert.ok(
      body.slots.every((slot) => festDay(new Date(slot.startsAt)) === today),
      'only slots starting today',
    );

    const upcoming = body.slots.find((slot) => slot.slotId === soon.slotId);
    if (festDay(new Date(soon.event.slots[0].startsAt)) !== today) {
      assert.equal(upcoming, undefined, 'a slot starting after midnight waits for tomorrow');
      return;
    }
    assert.equal(upcoming.eventTitle, soon.event.title);
    assert.equal(upcoming.live, false, 'not started yet');
    assert.equal(upcoming.seats, 30);
    assert.deepEqual([upcoming.registered, upcoming.withPass, upcoming.checkedIn], [2, 1, 1]);
  });

  test('counts what is under way, checked in and waiting for review', async () => {
    const body = await home();
    assert.ok(body.liveNow >= 1);
    assert.ok(body.checkedInToday >= 1);
    assert.ok(body.waiting.eventRequests.count >= 1);
    assert.ok(Date.parse(body.waiting.eventRequests.oldestAt) <= Date.now());
    assert.equal(typeof body.waiting.bookings.count, 'number');

    // Every hour from the first check-in to now, the current one holding this file's check-in.
    const hours = body.checkInsByHour.map((row) => row.hour);
    assert.equal(hours.at(-1), campusHour(new Date()));
    hours.forEach((hour, i) => i > 0 && assert.equal(hour, hours[i - 1] + 1, 'no gaps'));
    assert.ok(body.checkInsByHour.at(-1).checkedIn >= 1);
  });

  test("adds up today's money by kind", async () => {
    const { moneyToday } = await home();
    assert.ok(moneyToday.topUpsPaise >= 25_000, JSON.stringify(moneyToday));
    assert.equal(typeof moneyToday.eventFeesPaise, 'number');
    assert.equal(typeof moneyToday.couponsPaise, 'number');
  });

  test('is for admins only', async () => {
    for (const user of [club, await createUser('student', 'Home Test Nosy Student')]) {
      assert.equal((await api('/admin/home', { token: user.token })).status, 403);
      assert.equal((await api('/admin/users', { token: user.token })).status, 403);
    }
    assert.equal((await api('/admin/home', { token: 'not-a-token' })).status, 401);
  });
});

describe('the hours on Home', () => {
  test('run from the first check-in to the current hour, quiet hours as 0', () => {
    assert.deepEqual(
      fillHours(
        [
          { hour: 9, checked_in: 2 },
          { hour: 11, checked_in: 1 },
        ],
        13,
      ),
      [
        { hour: 9, checkedIn: 2 },
        { hour: 10, checkedIn: 0 },
        { hour: 11, checkedIn: 1 },
        { hour: 12, checkedIn: 0 },
        { hour: 13, checkedIn: 0 },
      ],
    );
    assert.deepEqual(fillHours([], 13), [], 'no check-ins, no hours');
  });
});
