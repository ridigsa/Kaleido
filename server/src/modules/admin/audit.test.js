// The audit log for admins: newest first, 50 at a time, by group, person and
// day, each row naming what it was about; and today's counts.
//
//   npm test        Postgres must be up (npm run db:up)
//
// Other test files write to the same log at the same time, so each test
// narrows the log to a person only it uses, and today's figures are checked
// as "at least" what this file added.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createRoom, createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { approvedBooking, approvedEvent, createOrganiser, hoursFromNow, uniqueTitle } from '../events/test-helpers.js';
import { AUDIT_GROUP_KEYS } from './audit-groups.js';
import { fillGroups } from './service.js';

refuseProduction('the audit log test');

const campusDay = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
const DAY = 24 * 60 * 60 * 1000;

let api;
let closeApi;
let admin;
let adminName;
let club;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  adminName = `Audit Admin ${randomUUID().slice(0, 8)}`;
  admin = await createUser('admin', adminName);
  club = await createOrganiser('Audit Test Club');
});

after(() => closeApi());

const log = (query = '') => api(`/admin/audit${query}`, { token: admin.token });
const failedSignIn = (email) => api('/auth/login', { body: { email, password: 'not the password' } });

describe('the audit log', () => {
  test('lists the newest first, each with who did it and what it was about, without IP or browser', async () => {
    const title = uniqueTitle('Audit Night');
    const eventId = await approvedEvent(api, { club, admin, fields: { title } });
    const room = await api('/rooms', {
      token: admin.token,
      body: { name: `Audit Room ${randomUUID().slice(0, 8)}`, kind: 'seminar_hall', capacity: 40 },
    });
    assert.equal(room.status, 201);
    await approvedBooking(api, {
      club,
      admin,
      eventId,
      roomId: room.body.id,
      from: hoursFromNow(30),
      to: hoursFromNow(32),
    });

    const res = await log(`?q=${encodeURIComponent(adminName)}`);
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.entries.map((entry) => entry.action),
      ['booking.approve', 'room.create', 'event.approve'],
    );
    const [approval, created, review] = res.body.entries;
    assert.deepEqual(approval.actor, {
      id: admin.id,
      name: adminName,
      email: admin.email,
      role: 'admin',
      orgType: null,
    });
    assert.equal(approval.group, 'rooms');
    assert.equal(approval.subject, title);
    assert.equal(approval.room, room.body.name);
    assert.equal(created.subject, room.body.name);
    assert.equal(created.room, null);
    assert.equal(review.group, 'events');
    assert.equal(review.subject, title);
    assert.ok(approval.id > created.id && created.id > review.id);
    assert.ok(Date.parse(approval.at) >= Date.parse(review.at));
    for (const entry of res.body.entries) {
      assert.deepEqual(Object.keys(entry).sort(), [
        'action',
        'actor',
        'at',
        'details',
        'group',
        'id',
        'room',
        'subject',
      ]);
    }
    assert.equal(res.body.nextCursor, null);
  });

  test('a failed sign-in has nobody signed in, and is found by the email tried', async () => {
    const email = `nobody-${randomUUID()}@audit.kaleido.test`;
    assert.equal((await failedSignIn(email)).status, 401);

    const res = await log(`?q=${encodeURIComponent(email)}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.entries.length, 1);
    const [entry] = res.body.entries;
    assert.equal(entry.action, 'auth.login_failed');
    assert.equal(entry.group, 'signin');
    assert.equal(entry.actor, null);
    assert.equal(entry.details.email, email);
  });

  test('narrows by group and by campus day', async () => {
    const name = `Audit Groups ${randomUUID().slice(0, 8)}`;
    const someone = await createUser('admin', name);
    const roomId = await createRoom('Audit Group Room');
    assert.equal(
      (await api(`/rooms/${roomId}`, { method: 'PATCH', token: someone.token, body: { capacity: 41 } })).status,
      200,
    );
    const wrongPassword = await api('/auth/change-password', {
      token: someone.token,
      body: { currentPassword: 'not the password', newPassword: 'Another-pass-2026' },
    });
    assert.equal(wrongPassword.status, 400);
    assert.equal((await api('/auth/logout-all', { token: someone.token, body: {} })).status, 204);
    const q = `q=${encodeURIComponent(name)}`;

    const all = await log(`?${q}`);
    assert.deepEqual(
      all.body.entries.map((entry) => [entry.action, entry.group]),
      [
        ['auth.logout_all', 'signin'],
        ['auth.password_change_failed', 'accounts'],
        ['room.update', 'rooms'],
      ],
    );
    assert.deepEqual(
      (await log(`?${q}&group=rooms`)).body.entries.map((entry) => entry.action),
      ['room.update'],
    );
    assert.deepEqual((await log(`?${q}&group=coupons`)).body.entries, []);

    const today = campusDay(new Date());
    assert.equal((await log(`?${q}&day=${today}`)).body.entries.length, 3);
    assert.deepEqual((await log(`?${q}&day=${campusDay(new Date(Date.now() - DAY))}`)).body.entries, []);
  });

  test('comes 50 at a time, the next page starting after the last row shown', async () => {
    const name = `Audit Pages ${randomUUID().slice(0, 8)}`;
    const someone = await createUser('admin', name);
    // The log is append-only; adding rows straight to it is the quick way to fill two pages.
    await pool.query(
      `INSERT INTO audit_log (actor_id, actor_role, action, entity_type, details)
       SELECT $1, 'admin', 'room.update', 'room', jsonb_build_object('n', n) FROM generate_series(1, 53) AS n`,
      [someone.id],
    );
    const q = `q=${encodeURIComponent(name)}`;

    const first = await log(`?${q}`);
    assert.equal(first.body.entries.length, 50);
    assert.equal(first.body.entries[0].details.n, 53);
    assert.equal(first.body.nextCursor, first.body.entries.at(-1).id);

    const second = await log(`?${q}&before=${first.body.nextCursor}`);
    assert.deepEqual(
      second.body.entries.map((entry) => entry.details.n),
      [3, 2, 1],
    );
    assert.equal(second.body.nextCursor, null);
  });

  test("narrows to one account's own actions, as many as asked for", async () => {
    const someone = await createUser('admin', 'Audit Actor');
    const sameName = await createUser('admin', 'Audit Actor');
    for (const capacity of [42, 43, 44]) {
      const roomId = await createRoom('Audit Actor Room');
      await api(`/rooms/${roomId}`, { method: 'PATCH', token: someone.token, body: { capacity } });
    }
    const roomId = await createRoom('Audit Actor Room');
    await api(`/rooms/${roomId}`, { method: 'PATCH', token: sameName.token, body: { capacity: 45 } });

    const res = await log(`?actor=${someone.id}&limit=2`);
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.entries.map((entry) => [entry.actor.id, entry.details.capacity]),
      [
        [someone.id, 44],
        [someone.id, 43],
      ],
    );
    assert.equal(res.body.nextCursor, res.body.entries[1].id);
    assert.equal((await log(`?actor=${someone.id}`)).body.entries.length, 3);
    assert.equal((await log('?actor=someone')).status, 400);
    assert.equal((await log('?limit=51')).status, 400);
  });

  test('takes the search literally, so % and _ match only themselves', async () => {
    const res = await log(`?q=${encodeURIComponent('%_%')}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.entries, []);
  });
});

describe("today's audit figures", () => {
  test('count actions, people and failed sign-ins, with every group and the latest failed sign-ins', async () => {
    const before = (await api('/admin/audit/today', { token: admin.token })).body;
    const email = `today-${randomUUID()}@audit.kaleido.test`;
    await failedSignIn(email);

    const res = await api('/admin/audit/today', { token: admin.token });
    assert.equal(res.status, 200);
    const today = res.body;
    assert.ok(today.actions >= before.actions + 1);
    assert.ok(today.people >= 1);
    assert.ok(today.failedSignIns >= before.failedSignIns + 1);
    assert.ok(today.failedSignIns < today.actions);
    assert.deepEqual(today.byGroup.map((row) => row.group).slice(0, AUDIT_GROUP_KEYS.length), AUDIT_GROUP_KEYS);
    const signIns = (body) => body.byGroup.find((row) => row.group === 'signin').count;
    assert.ok(signIns(today) >= signIns(before) + 1);

    const latest = today.latestFailedSignIns;
    assert.ok(latest.length >= 1 && latest.length <= 10);
    for (const row of latest) assert.deepEqual(Object.keys(row).sort(), ['at', 'email', 'id']);
    assert.deepEqual(
      latest.map((row) => row.id),
      latest.map((row) => row.id).toSorted((a, b) => b - a),
    );
    // Other files sign in wrongly too; ours shows unless ten came after it.
    const ours = latest.some((row) => row.email === email);
    assert.ok(ours || today.failedSignIns - before.failedSignIns > 10);
  });

  test('every group is listed in order, 0 where quiet, and other only when something fell there', () => {
    assert.deepEqual(fillGroups([{ group: 'rooms', count: 4 }]), [
      { group: 'signin', count: 0 },
      { group: 'accounts', count: 0 },
      { group: 'money', count: 0 },
      { group: 'events', count: 0 },
      { group: 'rooms', count: 4 },
      { group: 'coupons', count: 0 },
      { group: 'stalls', count: 0 },
      { group: 'announcements', count: 0 },
    ]);
    assert.deepEqual(fillGroups([{ group: 'other', count: 2 }]).at(-1), { group: 'other', count: 2 });
  });
});

describe('who may read the audit log', () => {
  test('admins only, with a known group and a real day', async () => {
    const student = await createUser('student', 'Audit Student');
    for (const path of ['/admin/audit', '/admin/audit/today']) {
      assert.equal((await api(path, { token: club.token })).status, 403);
      assert.equal((await api(path, { token: student.token })).status, 403);
      assert.equal((await api(path)).status, 401);
    }
    assert.equal((await log('?group=parties')).status, 400);
    assert.equal((await log('?day=yesterday')).status, 400);
    assert.equal((await log('?before=abc')).status, 400);
  });
});
