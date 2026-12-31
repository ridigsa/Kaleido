// Event statistics across an organiser's events: per event, by day, who
// came, footfall by hour, the headline numbers, and who may see them.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createUser, refuseProduction, startApi } from '../../../test/support.js';
import { daySpan, festDay, summariseStats } from './stats.js';
import { createOrganiser, eventWithSlot, registered } from './test-helpers.js';

refuseProduction('the statistics test');

let api;
let closeApi;
let admin;
let club;
let otherClub;
let open; // free, no student passes, 50 seats, starts in an hour
let workshop; // student passes, 10 seats, starts in 5 hours
let otherEvent;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Stats Test Admin');
  club = await createOrganiser('Stats Test Club');
  otherClub = await createOrganiser('Stats Other Club');

  open = await eventWithSlot(api, { club, admin, capacity: 50, event: { studentPasses: false } });
  workshop = await eventWithSlot(api, { club, admin, capacity: 10, startsIn: 5, event: { studentPasses: true } });
  otherEvent = await eventWithSlot(api, { club: otherClub, admin });

  const join = async (role, name, { event, slotId }) => registered(api, await createUser(role, name), event.id, slotId);
  await join('student', 'Stats Student One', open); // no pass needed
  const arrived = await join('visitor', 'Stats Guest One', open);
  await join('visitor', 'Stats Guest Two', open);
  await join('student', 'Stats Student Two', workshop);
  await join('visitor', 'Stats Guest Three', workshop);
  await join('visitor', 'Stats Other Guest', otherEvent);

  const scan = await api('/check-ins', { token: admin.token, body: { token: arrived.pass.token } });
  assert.equal(scan.status, 201, JSON.stringify(scan.body));
});

after(() => closeApi());

const stats = async (user = club, query = '') => {
  const res = await api(`/events/stats${query}`, { token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};

describe("an organiser's statistics", () => {
  test('cover only their own events, sorted by seats filled', async () => {
    const body = await stats();

    assert.deepEqual(
      body.byEvent.map((e) => [e.title, e.slots, e.seats, e.registered, e.filledPercent, e.checkedIn]),
      [
        [workshop.event.title, 1, 10, 2, 20, 0],
        [open.event.title, 1, 50, 3, 6, 1],
      ],
    );
    assert.equal(body.byEvent[1].firstSlotDay, festDay(new Date(open.event.slots[0].startsAt)));
    assert.equal(body.byEvent[0].showUp, null, 'no slot has started, so no show-up yet');
    assert.equal(JSON.stringify(body).includes(otherEvent.event.id), false, "another club's event is left out");
    assert.equal(JSON.stringify(body).includes('Paise'), false, 'no money here');
  });

  test('give the headline numbers, who came and footfall by hour', async () => {
    const body = await stats();
    assert.deepEqual(body.totals.registrations, 5);
    assert.deepEqual(body.totals.checkedIn, 1);
    assert.equal(body.totals.showUpPercent, null);
    assert.deepEqual(body.who, { students: 2, guests: 3, withPass: 4, withoutPass: 1 });

    // One check-in at the hour it happened; one registration without a pass at its slot's start hour.
    const hourOf = (iso) =>
      Number(
        new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(
          new Date(iso),
        ),
      );
    const total = body.byHour.reduce(
      (sum, h) => ({ in: sum.in + h.checkedIn, nopass: sum.nopass + h.registeredWithoutPass }),
      { in: 0, nopass: 0 },
    );
    assert.deepEqual(total, { in: 1, nopass: 1 });
    assert.equal(body.byHour.find((h) => h.registeredWithoutPass === 1).hour, hourOf(open.event.slots[0].startsAt));
    assert.ok(body.byHour.some((h) => h.hour === body.totals.busiestHour));
  });

  test('count new registrations per event per campus day', async () => {
    const { byDay } = await stats();
    const today = festDay(new Date());
    assert.equal(byDay.days.at(-1), today);
    const countsToday = Object.fromEntries(byDay.events.map((e) => [e.id, e.counts.at(-1)]));
    assert.deepEqual(countsToday, { [open.event.id]: 3, [workshop.event.id]: 2 });
    for (const e of byDay.events) assert.equal(e.counts.length, byDay.days.length);
  });

  test('cover every event for an admin, each with its club', async () => {
    const body = await stats(admin);
    const byId = new Map(body.byEvent.map((e) => [e.id, e]));
    for (const id of [open.event.id, workshop.event.id, otherEvent.event.id]) assert.ok(byId.has(id));
    assert.deepEqual(byId.get(open.event.id).host, { id: club.id, name: club.orgName });
    assert.deepEqual(byId.get(otherEvent.event.id).host, { id: otherClub.id, name: otherClub.orgName });
    // Still sorted by seats filled across every club.
    const filled = body.byEvent.map((e) => e.filledPercent);
    assert.deepEqual(
      filled,
      filled.toSorted((x, y) => y - x),
    );
  });

  test("give an admin the whole fest's line and the clubs to pick from", async () => {
    const body = await stats(admin);
    assert.equal(body.byDay.total.length, body.byDay.days.length);
    body.byDay.days.forEach((day, i) =>
      assert.equal(
        body.byDay.total[i],
        body.byDay.events.reduce((sum, e) => sum + e.counts[i], 0),
        day,
      ),
    );
    // At least this file's six registrations today, from every club.
    assert.ok(body.byDay.total.at(-1) >= 6);

    const hosts = new Map(body.hosts.map((h) => [h.id, h]));
    assert.deepEqual(hosts.get(club.id), { id: club.id, name: club.orgName, orgType: 'club' });
    assert.ok(hosts.has(otherClub.id));
    assert.ok(!hosts.has(admin.id), 'an account with no events is not offered');
    const names = body.hosts.map((h) => h.name);
    assert.deepEqual(
      names,
      names.toSorted((x, y) => (x < y ? -1 : x > y ? 1 : 0)),
    );
  });

  test('narrow to one club for an admin', async () => {
    const body = await stats(admin, `?host=${club.id}`);
    assert.deepEqual(body.byEvent.map((e) => e.id).toSorted(), [open.event.id, workshop.event.id].toSorted());
    assert.deepEqual(body.totals.registrations, 5);
    assert.deepEqual(body.who, { students: 2, guests: 3, withPass: 4, withoutPass: 1 });
    assert.equal(body.byDay.total.at(-1), 5);
    assert.ok(
      body.hosts.some((h) => h.id === otherClub.id),
      'the picker keeps every club',
    );

    assert.equal((await api('/events/stats?host=not-a-club', { token: admin.token })).status, 400);
  });

  test('keep a club to its own events, whatever host it asks for', async () => {
    const body = await stats(club, `?host=${otherClub.id}`);
    assert.deepEqual(body.byEvent.map((e) => e.id).toSorted(), [open.event.id, workshop.event.id].toSorted());
    assert.equal(JSON.stringify(body).includes(otherEvent.event.id), false);
    assert.equal(body.hosts, undefined, 'clubs get no club list');
  });

  test('are refused to attendees and stalls', async () => {
    for (const role of ['student', 'visitor', 'vendor']) {
      const user = await createUser(role, `Stats Nosy ${role}`);
      assert.equal((await api('/events/stats', { token: user.token })).status, 403, role);
    }
  });
});

describe('the summary maths', () => {
  const event = (id, extra) => ({
    id,
    title: id,
    slots: 1,
    seats: 100,
    registered: 50,
    checked_in: 0,
    first_starts_at: new Date('2027-01-15T12:30:00Z'),
    passes_due: 0,
    came: 0,
    ...extra,
  });
  const empty = { students: 0, guests: 0, with_pass: 0, without_pass: 0 };

  test('show-up is those who came of the passes in started slots, over every event', () => {
    const { totals, byEvent } = summariseStats({
      events: [event('a', { passes_due: 40, came: 30 }), event('b', { passes_due: 10, came: 2 }), event('c')],
      byDay: [],
      who: empty,
      hours: [],
    });
    assert.deepEqual(
      byEvent.map((e) => [e.id, e.showUp]),
      [
        ['a', { came: 30, due: 40, percent: 75 }],
        ['b', { came: 2, due: 10, percent: 20 }],
        ['c', null],
      ],
    );
    assert.equal(totals.showUpPercent, 64, '32 of 50');
  });

  test('the busiest hour counts both parts of footfall, in the fest day’s order on a tie', () => {
    const { byHour, totals } = summariseStats({
      events: [],
      byDay: [],
      who: empty,
      hours: [
        { hour: 1, checked_in: 3, without_pass: 2 },
        { hour: 18, checked_in: 1, without_pass: 4 },
        { hour: 10, checked_in: 2, without_pass: 0 },
      ],
    });
    assert.deepEqual(
      byHour.map((h) => h.hour),
      [10, 18, 1],
    );
    assert.equal(totals.busiestHour, 18);
  });

  test('days run without gaps, the latest 30 at most', () => {
    assert.deepEqual(daySpan(['2027-01-16', '2027-01-14']), ['2027-01-14', '2027-01-15', '2027-01-16']);
    const long = daySpan(['2026-11-01', '2027-01-16']);
    assert.equal(long.length, 30);
    assert.equal(long[0], '2026-12-18');
    assert.equal(long.at(-1), '2027-01-16');
    assert.deepEqual(daySpan([]), []);
  });
});
