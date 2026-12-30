// Registering for slots: the seat limit under 20 parallel requests, the
// user's own rules (several slots, clashing events, never the same slot
// twice), who gets a pass, the 95% warning, and the attendee's schedule.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import {
  approvedBooking,
  createOrganiser,
  eventWithSlot,
  hoursFromNow,
  registerFor,
  registered,
  topUp,
} from './test-helpers.js';

refuseProduction('the registration test');

const PARALLEL = 20;

let api;
let closeApi;
let admin;
let club;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Registration Test Admin');
  club = await createOrganiser('Registration Test Club');
});

after(() => closeApi());

const students = (count, label) =>
  Promise.all(Array.from({ length: count }, (_, i) => createUser('student', `${label} ${i + 1}`)));

describe('the seat limit', () => {
  test(`${PARALLEL} people take the last seat at once: exactly one gets it`, async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin, capacity: 3 });
    for (const early of await students(2, 'Early Bird')) await registered(api, early, event.id, slotId);
    const racers = await students(PARALLEL, 'Racer');

    const results = await Promise.all(racers.map((racer) => registerFor(api, racer, event.id, slotId)));

    const statuses = results.map((res) => res.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1, `one seat, one winner: ${statuses}`);
    assert.ok(results.filter((res) => res.status !== 201).every((res) => res.body.error.code === 'slot_full'));
    const { rows } = await pool.query(
      `SELECT s.registered_count, (SELECT count(*)::int FROM registrations r WHERE r.slot_id = s.id) AS rows
         FROM event_slots s WHERE s.id = $1`,
      [slotId],
    );
    assert.deepEqual(rows[0], { registered_count: 3, rows: 3 }, 'the counter matches the registrations');
  });

  test('attendees see only that a slot is full; the host sees the numbers', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin, capacity: 1 });
    const [attendee] = await students(1, 'Full Slot Student');
    await registered(api, attendee, event.id, slotId);

    const asAttendee = await api(`/events/${event.id}`, { token: attendee.token });
    const asHost = await api(`/events/${event.id}`, { token: club.token });

    assert.deepEqual(Object.keys(asAttendee.body.slots[0]).sort(), [
      'endsAt',
      'hasEnded',
      'id',
      'isFull',
      'isRegistered',
      'number',
      'startsAt',
      'venue',
    ]);
    assert.equal(asAttendee.body.slots[0].isFull, true);
    assert.equal(asAttendee.body.slots[0].isRegistered, true);
    assert.equal(asHost.body.slots[0].registered, 1);
    assert.equal(asHost.body.slots[0].capacity, 1);
  });
});

describe('the 95% warning', () => {
  test('appears for the host once a slot is 95% full, and not before', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin, capacity: 20 });
    const people = await students(19, 'Warning Student');
    for (const person of people.slice(0, 18)) await registered(api, person, event.id, slotId);

    const at18 = (await api(`/events/${event.id}`, { token: club.token })).body.slots[0];
    await registered(api, people[18], event.id, slotId);
    const at19 = (await api(`/events/${event.id}`, { token: club.token })).body.slots[0];

    assert.equal(at18.nearlyFull, false, '18/20 is 90%');
    assert.equal(at18.warning, null);
    assert.equal(at19.nearlyFull, true, '19/20 is 95%');
    assert.equal(at19.warning, 'Slot 1 is 19/20 full. Consider booking a bigger room.');
  });
});

describe('your registration rules', () => {
  test('the same slot twice is refused, but two slots of one event are fine', async () => {
    const roomId = (await eventWithSlot(api, { club, admin })).roomId;
    const bookingId = await approvedBooking(api, { club, admin, roomId, from: hoursFromNow(30), to: hoursFromNow(34) });
    const created = await api('/events', {
      token: club.token,
      body: {
        title: 'Two Slot Workshop',
        slots: [
          { bookingId, startsAt: hoursFromNow(30), endsAt: hoursFromNow(31) },
          { bookingId, startsAt: hoursFromNow(32), endsAt: hoursFromNow(33) },
        ],
      },
    });
    const [first, second] = created.body.slots.map((slot) => slot.id);
    const [attendee] = await students(1, 'Two Slot Student');

    const one = await registerFor(api, attendee, created.body.id, first);
    const again = await registerFor(api, attendee, created.body.id, first);
    const two = await registerFor(api, attendee, created.body.id, second);

    assert.equal(one.status, 201);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'already_registered');
    assert.equal(two.status, 201);
  });

  test('two events at the same time are fine', async () => {
    const a = await eventWithSlot(api, { club, admin, startsIn: 40 });
    const b = await eventWithSlot(api, { club, admin, startsIn: 40 });
    const [attendee] = await students(1, 'Clash Student');

    assert.equal((await registerFor(api, attendee, a.event.id, a.slotId)).status, 201);
    assert.equal((await registerFor(api, attendee, b.event.id, b.slotId)).status, 201);
  });

  test('only students and visitors register', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin });
    const vendor = await createUser('vendor', 'Registration Vendor', 'Stall');

    for (const user of [vendor, club, admin]) {
      const res = await registerFor(api, user, event.id, slotId);
      assert.equal(res.status, 403);
    }
  });

  test('a slot id under the wrong event is not found', async () => {
    const a = await eventWithSlot(api, { club, admin });
    const b = await eventWithSlot(api, { club, admin });
    const [attendee] = await students(1, 'Wrong Event Student');

    const res = await registerFor(api, attendee, a.event.id, b.slotId);

    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'slot_not_found');
  });
});

describe('who gets a pass', () => {
  async function passFor(role, event) {
    const { event: created, slotId } = await eventWithSlot(api, { club, admin, event });
    const user = await createUser(role, `Pass Rule ${role}`);
    if (event.feePaise > 0) await topUp(api, user, event.feePaise);
    return (await registered(api, user, created.id, slotId)).pass;
  }

  test('visitors always; students on paid events always; students on free events only if turned on', async () => {
    assert.ok(await passFor('visitor', { feePaise: 0, studentPasses: false }), 'visitor, free event');
    assert.ok(await passFor('visitor', { feePaise: 5000 }), 'visitor, paid event');
    assert.ok(await passFor('student', { feePaise: 5000, studentPasses: false }), 'student, paid event');
    assert.ok(await passFor('student', { feePaise: 0, studentPasses: true }), 'student, free event, passes on');
    assert.equal(await passFor('student', { feePaise: 0, studentPasses: false }), null, 'student, free, passes off');
  });

  test('the fee and the pass setting lock once anyone has registered', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin });
    const before = await api(`/events/${event.id}`, { token: club.token, method: 'PATCH', body: { feePaise: 2000 } });
    const [attendee] = await students(1, 'Lock Student');
    await topUp(api, attendee, 2000);
    await registered(api, attendee, event.id, slotId);

    const fee = await api(`/events/${event.id}`, { token: club.token, method: 'PATCH', body: { feePaise: 0 } });
    const passes = await api(`/events/${event.id}`, {
      token: club.token,
      method: 'PATCH',
      body: { studentPasses: true },
    });
    const title = await api(`/events/${event.id}`, { token: club.token, method: 'PATCH', body: { title: 'New Name' } });

    assert.equal(before.status, 200, 'free to change before anyone registers');
    assert.equal(fee.status, 409);
    assert.equal(fee.body.error.code, 'event_settings_locked');
    assert.equal(passes.status, 409);
    assert.equal(title.status, 200, 'the title can still change');
    assert.equal(title.body.settingsLocked, true);
  });
});

describe('my schedule', () => {
  test('lists my registrations in time order across the fest days, with passes', async () => {
    const later = await eventWithSlot(api, { club, admin, startsIn: 50 });
    const sooner = await eventWithSlot(api, { club, admin, startsIn: 26 });
    const visitor = await createUser('visitor', 'Schedule Visitor');
    await registered(api, visitor, later.event.id, later.slotId);
    await registered(api, visitor, sooner.event.id, sooner.slotId);

    const res = await api('/events/schedule', { token: visitor.token });

    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.registrations.map((r) => r.event.id),
      [sooner.event.id, later.event.id],
    );
    assert.ok(
      res.body.registrations.every((r) => r.pass?.token),
      'each visitor registration has a pass',
    );
  });
});
