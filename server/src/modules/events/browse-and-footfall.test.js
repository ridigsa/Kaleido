// The event list (search, date filter, sort, paging), posters, and footfall
// with who may see it.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createUser, refuseProduction, startApi } from '../../../test/support.js';
import { createOrganiser, eventWithSlot, hoursFromNow, registered, uniqueTitle } from './test-helpers.js';

refuseProduction('the browse and footfall test');

let api;
let closeApi;
let admin;
let club;
let student;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Browse Test Admin');
  club = await createOrganiser('Browse Test Club');
  student = await createUser('student', 'Browse Test Student');
});

after(() => closeApi());

const listEvents = (query, token = student.token) => api(`/events?${new URLSearchParams(query)}`, { token });

describe('the event list', () => {
  // Three events with one shared word in their titles, 150, 170 and 190 hours away.
  const word = uniqueTitle('Quiz').replace(' ', '');
  const events = [];

  before(async () => {
    for (const [startsIn, name] of [
      [170, 'Middle'],
      [150, 'First'],
      [190, 'Last'],
    ]) {
      const created = await eventWithSlot(api, { club, admin, startsIn, event: { title: `${word} ${name}` } });
      events.push({ name, id: created.event.id });
    }
  });

  const idOf = (name) => events.find((e) => e.name === name).id;

  test('search by title, sorted soonest first or latest first', async () => {
    const asc = await listEvents({ q: word.toLowerCase() });
    const desc = await listEvents({ q: word, sort: 'desc' });

    assert.equal(asc.status, 200);
    assert.deepEqual(
      asc.body.events.map((e) => e.id),
      ['First', 'Middle', 'Last'].map(idOf),
    );
    assert.deepEqual(
      desc.body.events.map((e) => e.id),
      ['Last', 'Middle', 'First'].map(idOf),
    );
    assert.equal(asc.body.total, 3);
  });

  test('search by the host’s club or department name', async () => {
    const otherClub = await createOrganiser('Browse Photography Society');
    const { event } = await eventWithSlot(api, { club: otherClub, admin, startsIn: 200 });

    const res = await listEvents({ q: 'photography society' });

    assert.ok(res.body.events.some((e) => e.id === event.id && e.host.orgType === 'club'));
  });

  test('filter by date', async () => {
    const res = await listEvents({ q: word, from: hoursFromNow(160), to: hoursFromNow(180) });
    assert.deepEqual(
      res.body.events.map((e) => e.id),
      [idOf('Middle')],
    );
  });

  test('pages', async () => {
    const page1 = await listEvents({ q: word, pageSize: 2 });
    const page2 = await listEvents({ q: word, pageSize: 2, page: 2 });

    assert.deepEqual(
      page1.body.events.map((e) => e.id),
      ['First', 'Middle'].map(idOf),
    );
    assert.deepEqual(
      page2.body.events.map((e) => e.id),
      [idOf('Last')],
    );
    assert.equal(page2.body.total, 3);
  });

  test('search text is matched literally, not as a pattern', async () => {
    const res = await listEvents({ q: '%' });
    assert.equal(res.body.total, 0, 'a % in the search does not match everything');
  });
});

describe('posters', () => {
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('a tiny test image')]);

  function upload(eventId, bytes, contentType, organiser = club) {
    return api(`/events/${eventId}/poster`, {
      token: organiser.token,
      method: 'PUT',
      raw: bytes,
      headers: { 'Content-Type': contentType },
    });
  }

  test('an image is stored and served back with its type', async () => {
    const { event } = await eventWithSlot(api, { club, admin });

    const saved = await upload(event.id, PNG, 'image/png');
    const served = await api(`/events/${event.id}/poster`, { token: student.token });

    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.match(saved.body.posterUrl, new RegExp(`^/api/events/${event.id}/poster\\?v=`));
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.deepEqual(served.body, PNG);
  });

  test('a file that is not the image it claims to be, or too big, or from another organiser, is refused', async () => {
    const { event } = await eventWithSlot(api, { club, admin });
    const other = await createOrganiser('Browse Poster Thief');

    const script = await upload(event.id, Buffer.from('<script>alert(1)</script>'), 'image/png');
    const pdf = await upload(event.id, Buffer.from('%PDF-1.7'), 'application/pdf');
    const tooBig = await upload(event.id, Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]), 'image/png');
    const notHost = await upload(event.id, PNG, 'image/png', other);

    assert.equal(script.status, 400);
    assert.equal(script.body.error.code, 'poster_type');
    assert.equal(pdf.status, 400);
    assert.equal(tooBig.status, 413);
    assert.equal(notHost.status, 403);
  });
});

describe('footfall', () => {
  test('counts checked-in pass holders plus everyone registered without a pass', async () => {
    // A free event with student passes off: students register without passes,
    // visitors always get one.
    const { event, slotId } = await eventWithSlot(api, { club, admin });
    for (const name of ['Walk-in A', 'Walk-in B']) {
      await registered(api, await createUser('student', name), event.id, slotId);
    }
    const arrived = await registered(api, await createUser('visitor', 'Arrived Visitor'), event.id, slotId);
    await registered(api, await createUser('visitor', 'No-show Visitor'), event.id, slotId);
    const scan = await api('/check-ins', { token: club.token, body: { token: arrived.pass.token, gate: 'Main Gate' } });
    assert.equal(scan.status, 201);

    const res = await api(`/events/${event.id}/footfall`, { token: club.token });

    assert.equal(res.status, 200);
    assert.deepEqual(res.body.total, { checkedIn: 1, registeredWithoutPass: 2, footfall: 3 });
    assert.equal(res.body.bySlot[0].registered, 4);
    assert.equal(sumOf(res.body.byHour, 'footfall'), 3, 'the hours add up to the total');
  });

  test('only the host and admins see it', async () => {
    const { event } = await eventWithSlot(api, { club, admin });
    const otherClub = await createOrganiser('Browse Rival Club');
    const visitor = await createUser('visitor', 'Browse Visitor');

    assert.equal((await api(`/events/${event.id}/footfall`, { token: admin.token })).status, 200);
    for (const user of [otherClub, student, visitor]) {
      assert.equal((await api(`/events/${event.id}/footfall`, { token: user.token })).status, 403);
    }
  });
});

const sumOf = (items, key) => items.reduce((total, item) => total + item[key], 0);
