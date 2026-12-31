// Who registered, for an event's organisers: first name and student ID only,
// where each pass stands, filters, pages, the CSV download, the totals and
// latest activity, and who may see any of it.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { attendeesFileName, csvField, festStamp } from './attendees-csv.js';
import { addedSlot, createOrganiser, eventWithSlot, hoursFromNow, registered } from './test-helpers.js';

refuseProduction('the registrations test');

let api;
let closeApi;
let admin;
let club;
let otherClub;
let event;
let slot1;
let slot2;
let meera; // a student: no pass, since the event gives students none
let arjun; // a visitor, checked in
let zoya; // a visitor in the second slot, not in yet
let zoyaPass;
let meeraStudentId;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Registrations Test Admin');
  club = await createOrganiser('Registrations Test Club');
  otherClub = await createOrganiser('Registrations Other Club');

  let bookingId;
  ({ event, slotId: slot1, bookingId } = await eventWithSlot(api, { club, admin, event: { studentPasses: false } }));
  const page = await addedSlot(api, {
    club,
    eventId: event.id,
    bookingId,
    // Inside the booking (1 to 5 hours from now), after the first slot.
    startsAt: hoursFromNow(3.1),
    endsAt: hoursFromNow(4.9),
  });
  slot2 = page.slots.find((slot) => slot.id !== slot1).id;

  meera = await createUser('student', 'Meera Iyer');
  meeraStudentId = `RT${randomUUID().slice(0, 8).toUpperCase()}`;
  await pool.query('UPDATE users SET student_id = $2 WHERE id = $1', [meera.id, meeraStudentId]);
  arjun = await createUser('visitor', 'Arjun Rao Kumar');
  zoya = await createUser('visitor', 'Zoya Sheikh');

  await registered(api, meera, event.id, slot1);
  const arjunPass = (await registered(api, arjun, event.id, slot1)).pass;
  zoyaPass = (await registered(api, zoya, event.id, slot2)).pass;
  const scan = await api('/check-ins', { token: admin.token, body: { token: arjunPass.token } });
  assert.equal(scan.status, 201, JSON.stringify(scan.body));
});

after(() => closeApi());

const list = async (query = '', user = club) => {
  const res = await api(`/events/${event.id}/registrations${query}`, { token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const names = (body) => body.registrations.map((r) => r.firstName);

describe('the registrations list', () => {
  test('gives the host and admins each registration with first name and student ID only', async () => {
    for (const user of [club, admin]) {
      const body = await list('', user);
      assert.deepEqual(names(body), ['Arjun', 'Meera', 'Zoya'], 'by slot, then first name');
      assert.equal(body.total, 3);

      const [a, m, z] = body.registrations;
      assert.deepEqual(Object.keys(m).sort(), [
        'checkedInAt',
        'firstName',
        'id',
        'pass',
        'registeredAt',
        'role',
        'slot',
        'studentId',
      ]);
      assert.deepEqual(
        { firstName: m.firstName, studentId: m.studentId, role: m.role, pass: m.pass, checkedInAt: m.checkedInAt },
        { firstName: 'Meera', studentId: meeraStudentId, role: 'student', pass: 'none', checkedInAt: null },
      );
      assert.equal(m.slot.id, slot1);
      assert.equal(a.studentId, null, 'guests have no student ID');
      assert.equal(a.pass, 'used');
      assert.ok(Date.parse(a.checkedInAt) <= Date.now());
      assert.equal(z.pass, 'ready');
      assert.equal(z.slot.id, slot2);

      const text = JSON.stringify(body);
      for (const hidden of ['Iyer', 'Rao', 'Kumar', 'Sheikh', '@', zoyaPass.code, 'balance']) {
        assert.equal(text.includes(hidden), false, `${hidden} is not shown`);
      }
    }
  });

  test('narrows by slot, by pass, and by first name, student ID or whole pass code', async () => {
    assert.deepEqual(names(await list(`?slotId=${slot2}`)), ['Zoya']);
    assert.deepEqual(names(await list('?pass=used')), ['Arjun']);
    assert.deepEqual(names(await list('?pass=ready')), ['Zoya']);
    assert.deepEqual(names(await list('?pass=none')), ['Meera']);
    assert.deepEqual(names(await list('?pass=unused')), []);
    assert.deepEqual(names(await list('?q=mee')), ['Meera']);
    assert.deepEqual(names(await list(`?q=${meeraStudentId.slice(2, 7).toLowerCase()}`)), ['Meera']);
    assert.deepEqual(names(await list(`?q=${zoyaPass.code.replace('-', '').toLowerCase()}`)), ['Zoya']);
    assert.deepEqual(names(await list(`?q=${zoyaPass.code.slice(0, 5)}`)), [], 'part of a code finds nobody');
    assert.deepEqual(names(await list('?q=Iyer')), [], 'surnames are not searchable');
    assert.deepEqual(names(await list('?q=%25')), [], 'a % is taken literally');
    assert.deepEqual(names(await list(`?slotId=${slot1}&pass=used&q=arj`)), ['Arjun']);

    for (const bad of ['?pass=cancelled', '?slotId=nope', '?pageSize=500', '?email=x']) {
      const res = await api(`/events/${event.id}/registrations${bad}`, { token: club.token });
      assert.equal(res.status, 400, bad);
    }
  });

  test('pages follow on from each other without repeats', async () => {
    const first = await list('?pageSize=2');
    const second = await list('?pageSize=2&page=2');
    assert.deepEqual([first.total, first.nextPage, second.nextPage], [3, 2, null]);
    assert.deepEqual([...names(first), ...names(second)], ['Arjun', 'Meera', 'Zoya']);
  });
});

describe('totals and the latest activity', () => {
  test('count registrations, passes and check-ins, and list the newest first', async () => {
    const res = await api(`/events/${event.id}/activity`, { token: club.token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.totals, { registrations: 3, passes: 2, checkedIn: 1 });

    const latest = res.body.latest;
    assert.deepEqual(
      latest.map((item) => `${item.kind} ${item.firstName}`),
      ['checkedIn Arjun', 'registered Zoya', 'registered Arjun', 'registered Meera'],
    );
    assert.equal(latest.find((item) => item.firstName === 'Meera').studentId, meeraStudentId);
    assert.equal(JSON.stringify(res.body).includes('Iyer'), false);
  });
});

describe('the download', () => {
  test('is the same rows as CSV, filters and all', async () => {
    const res = await api(`/events/${event.id}/registrations.csv`, { token: club.token });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/csv; charset=utf-8/);
    assert.match(
      res.headers.get('content-disposition'),
      /^attachment; filename="?test-event-[a-z0-9]+-registrations\.csv"?$/,
    );

    const text = res.body.toString('utf8');
    assert.equal(text.charCodeAt(0), 0xfeff, 'starts with a byte-order mark for Excel');
    const lines = text.slice(1).trimEnd().split('\r\n');
    assert.equal(lines[0], 'First name,Student ID,Slot,Registered at,Pass,Checked in at');
    assert.equal(lines.length, 4);
    assert.match(
      lines[1],
      /^Arjun,Guest,\d{4}-\d\d-\d\d \d\d:\d\d–\d\d:\d\d,\d{4}-\d\d-\d\d \d\d:\d\d,Used,\d{4}-\d\d-\d\d \d\d:\d\d$/,
    );
    assert.match(lines[2], new RegExp(`^Meera,${meeraStudentId},.*,No pass needed,$`));
    assert.match(lines[3], /^Zoya,Guest,.*,Ready,$/);
    assert.equal(text.includes('Iyer'), false);

    const used = await api(`/events/${event.id}/registrations.csv?pass=used`, { token: admin.token });
    assert.equal(used.body.toString('utf8').trimEnd().split('\r\n').length, 2);
  });

  test('quotes what needs it and defuses spreadsheet formulas', () => {
    assert.equal(csvField('Meera'), 'Meera');
    assert.equal(csvField('Rao, Kumar'), '"Rao, Kumar"');
    assert.equal(csvField('Say "hi"'), '"Say ""hi"""');
    assert.equal(csvField('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvField('+91'), "'+91");
    assert.equal(csvField('@me'), "'@me");
    assert.equal(csvField(null), '');
    assert.equal(festStamp(new Date('2027-01-15T12:30:00.000Z')), '2027-01-15 18:00');
    assert.equal(attendeesFileName('Street Play Night!'), 'street-play-night-registrations.csv');
    assert.equal(attendeesFileName('ನಾಟಕ'), 'event-registrations.csv');
  });
});

describe('who may see it', () => {
  test('only the host and admins; anyone else is refused', async () => {
    const student = await createUser('student', 'Registrations Nosy Student');
    const vendor = await createUser('vendor', 'Registrations Nosy Vendor');
    for (const path of ['/registrations', '/registrations.csv', '/activity']) {
      const other = await api(`/events/${event.id}${path}`, { token: otherClub.token });
      assert.equal(other.status, 403, `another club: ${path}`);
      assert.equal(other.body.error.code, 'not_event_host');
      for (const user of [student, meera, vendor]) {
        assert.equal((await api(`/events/${event.id}${path}`, { token: user.token })).status, 403, path);
      }
      assert.equal((await api(`/events/${randomUUID()}${path}`, { token: admin.token })).status, 404, path);
    }
  });
});
