// Announcements: admins post short notices for everyone or one group; each
// person reads the ones showing for them; only a scheduled one can be
// changed and only a showing one ended; every change is audited.
//
//   npm test        Postgres must be up (npm run db:up)
//
// The test files that run after this one share its database, so everything
// it posts is ended when it finishes, and nothing it posts runs for more than an hour.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { endShowing } from './repository.js';

refuseProduction('the announcements test');

const MINUTE = 60_000;
const inMinutes = (minutes) => new Date(Date.now() + minutes * MINUTE).toISOString();

let api;
let closeApi;
let admin;
let readers; // one account of each role, by role

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Announcements Test Admin');
  readers = {
    student: await createUser('student', 'Announcements Student'),
    visitor: await createUser('visitor', 'Announcements Guest'),
    club: await createUser('club', 'Announcements Club', 'Announcements Test Club'),
    department: await createUser('club', 'Announcements Dept', 'Announcements Test Dept', { orgType: 'department' }),
    coupon_desk: await createUser('coupon_desk', 'Announcements Desk', 'Announcements DoSM'),
    vendor: await createUser('vendor', 'Announcements Vendor', 'Announcements Stall'),
    admin: await createUser('admin', 'Announcements Other Admin'),
  };
});

after(async () => {
  // End whatever this file posted, even one a refused account got through,
  // so nothing a test wrote shows to the files that run after this one.
  const accounts = [admin, ...Object.values(readers ?? {})].filter(Boolean).map((account) => account.id);
  await pool.query(
    `UPDATE announcements SET starts_at = least(starts_at, now() - interval '1 second'), ends_at = now()
      WHERE posted_by = ANY ($1::uuid[]) AND ends_at > now()`,
    [accounts],
  );
  await closeApi();
});

const post = (fields = {}, token = admin.token) =>
  api('/announcements', {
    token,
    body: {
      title: `Test notice ${randomUUID().slice(0, 6)}`,
      body: 'Gate 2 is closed for the evening; use Gate 1.',
      audience: 'everyone',
      startsAt: inMinutes(-1),
      endsAt: inMinutes(30),
      ...fields,
    },
  });
const posted = async (fields) => {
  const res = await post(fields);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const showingFor = async (user) => {
  const res = await api('/announcements', { token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.announcements;
};
const sees = async (user, id) => (await showingFor(user)).some((a) => a.id === id);
const editAnnouncement = (id, fields, token = admin.token) =>
  api(`/announcements/${id}`, { method: 'PATCH', token, body: fields });
const endAnnouncement = (id, token = admin.token) => api(`/announcements/${id}/end`, { token, method: 'POST' });
const auditRows = async (id) =>
  (await pool.query('SELECT action, actor_id, details FROM audit_log WHERE entity_id = $1 ORDER BY id', [String(id)]))
    .rows;

describe('posting and reading', () => {
  test('a posted announcement shows at once for its group, audited', async () => {
    const notice = await posted({ audience: 'students', title: 'Quiz moved to Hall B' });
    assert.equal(notice.status, 'showing');
    assert.equal(notice.audience, 'students');
    assert.deepEqual(notice.postedBy, { id: admin.id, name: 'Announcements Test Admin' });

    const forStudent = (await showingFor(readers.student)).find((a) => a.id === notice.id);
    // The strip gets what it shows, and nothing about who posted it.
    assert.deepEqual(forStudent, {
      id: notice.id,
      title: 'Quiz moved to Hall B',
      body: notice.body,
      endsAt: notice.endsAt,
    });

    const [row] = await auditRows(notice.id);
    assert.equal(row.action, 'announcement.create');
    assert.equal(row.actor_id, admin.id);
    assert.deepEqual(Object.keys(row.details).toSorted(), ['audience', 'endsAt', 'startsAt', 'title']);
    assert.equal(row.details.title, 'Quiz moved to Hall B');
    assert.equal(row.details.audience, 'students');
    assert.equal(Date.parse(row.details.endsAt), Date.parse(notice.endsAt));
  });

  test('each group sees what is for it and for everyone, and nothing else', async () => {
    const notices = {};
    for (const audience of ['everyone', 'students', 'guests', 'organisers', 'vendors']) {
      notices[audience] = (await posted({ audience })).id;
    }
    const expected = {
      student: ['everyone', 'students'],
      visitor: ['everyone', 'guests'],
      club: ['everyone', 'organisers'],
      department: ['everyone', 'organisers'],
      coupon_desk: ['everyone', 'organisers'], // DoSM is a department
      vendor: ['everyone', 'vendors'],
      admin: ['everyone'],
    };
    for (const [role, audiences] of Object.entries(expected)) {
      const seen = new Set((await showingFor(readers[role])).map((a) => a.id));
      const mine = Object.entries(notices)
        .filter(([, id]) => seen.has(id))
        .map(([audience]) => audience);
      assert.deepEqual(mine, audiences, role);
    }
  });

  test('a scheduled one shows when it starts, not before', async () => {
    const later = await posted({ startsAt: inMinutes(20), endsAt: inMinutes(50) });
    assert.equal(later.status, 'scheduled');
    assert.equal(await sees(readers.student, later.id), false);

    // Move its start into the past, as the clock would.
    await pool.query(`UPDATE announcements SET starts_at = now() - interval '1 minute' WHERE id = $1`, [later.id]);
    assert.equal(await sees(readers.student, later.id), true);
  });

  test('admins list every announcement with its status, the latest to start first', async () => {
    const showing = await posted({});
    const scheduled = await posted({ startsAt: inMinutes(40), endsAt: inMinutes(55) });
    const res = await api('/announcements/all', { token: admin.token });
    assert.equal(res.status, 200);
    const byId = new Map(res.body.announcements.map((a) => [a.id, a]));
    assert.equal(byId.get(showing.id).status, 'showing');
    assert.equal(byId.get(scheduled.id).status, 'scheduled');
    const starts = res.body.announcements.map((a) => Date.parse(a.startsAt));
    assert.deepEqual(
      starts,
      starts.toSorted((a, b) => b - a),
    );
  });
});

describe('changing and ending', () => {
  test('a scheduled one can be changed, audited; one showing cannot', async () => {
    const later = await posted({ startsAt: inMinutes(20), endsAt: inMinutes(50) });
    const fields = {
      title: 'Prize giving at 9',
      body: 'Prize giving moves to 21:00 on the main stage.',
      audience: 'guests',
      startsAt: inMinutes(25),
      endsAt: inMinutes(55),
    };
    const res = await editAnnouncement(later.id, fields);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.title, 'Prize giving at 9');
    assert.equal(res.body.audience, 'guests');
    assert.equal(res.body.status, 'scheduled');
    assert.equal((await auditRows(later.id)).at(-1).action, 'announcement.update');

    const live = await posted({});
    const refused = await editAnnouncement(live.id, { ...fields, startsAt: inMinutes(-1) });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'not_scheduled');
    assert.equal((await auditRows(live.id)).length, 1, 'nothing recorded for a refused change');
  });

  test('End now takes one off the strip at once, audited, and only once', async () => {
    const live = await posted({ audience: 'students' });
    const res = await endAnnouncement(live.id);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, 'ended');
    assert.ok(Date.parse(res.body.endsAt) <= Date.now());
    assert.equal(await sees(readers.student, live.id), false);
    assert.equal((await auditRows(live.id)).at(-1).action, 'announcement.end');

    const again = await endAnnouncement(live.id);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'not_showing');
    // An ended one can't be changed either.
    const edited = await editAnnouncement(live.id, {
      title: 'x',
      body: 'y',
      audience: 'everyone',
      startsAt: inMinutes(5),
      endsAt: inMinutes(10),
    });
    assert.equal(edited.status, 409);

    const scheduled = await posted({ startsAt: inMinutes(20), endsAt: inMinutes(50) });
    assert.equal((await endAnnouncement(scheduled.id)).status, 409);
    assert.equal((await endAnnouncement(randomUUID())).status, 404);
  });

  test('two admins ending one at once: one ends it, the other is told', async () => {
    const other = readers.admin;
    for (let round = 0; round < 30; round++) {
      const live = await posted({});
      const statuses = (await Promise.all([endAnnouncement(live.id), endAnnouncement(live.id, other.token)]))
        .map((res) => res.status)
        .toSorted();
      assert.deepEqual(statuses, [200, 409], `round ${round}`);
      assert.equal((await auditRows(live.id)).filter((row) => row.action === 'announcement.end').length, 1);
    }
  });

  test('an End now that began first but waited behind another is refused', async () => {
    // The order that let both through before: the second admin's transaction
    // starts first, the first admin's takes the row, and the second waits.
    const live = await posted({});
    const first = await pool.connect();
    const second = await pool.connect();
    try {
      await second.query('BEGIN');
      await second.query('SELECT now()');
      await new Promise((resolve) => setTimeout(resolve, 20));
      await first.query('BEGIN');
      assert.equal(await endShowing(first, live.id), true);
      const waiting = endShowing(second, live.id);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await first.query('COMMIT');
      assert.equal(await waiting, false);
      await second.query('ROLLBACK');
    } finally {
      await first.query('ROLLBACK').catch(() => {});
      await second.query('ROLLBACK').catch(() => {});
      first.release();
      second.release();
    }
  });
});

describe('what is refused', () => {
  test('bad fields', async () => {
    const cases = [
      { title: 'x'.repeat(61) },
      { title: '   ' },
      { body: 'x'.repeat(281) },
      { audience: 'admins' },
      { startsAt: inMinutes(10), endsAt: inMinutes(5) },
      { startsAt: '2027-02-14T18:00:00' }, // no time zone
    ];
    for (const fields of cases) assert.equal((await post(fields)).status, 400, JSON.stringify(fields));

    const past = await post({ startsAt: inMinutes(-60), endsAt: inMinutes(-1) });
    assert.equal(past.status, 400);
    assert.equal(past.body.error.code, 'ends_in_past');
  });

  test('only admins post, list, change or end; everyone signed in reads', async () => {
    const live = await posted({});
    for (const role of ['student', 'visitor', 'club', 'coupon_desk', 'vendor']) {
      const { token } = readers[role];
      assert.equal((await post({}, token)).status, 403, role);
      assert.equal((await api('/announcements/all', { token })).status, 403, role);
      assert.equal((await editAnnouncement(live.id, {}, token)).status, 403, role);
      assert.equal((await endAnnouncement(live.id, token)).status, 403, role);
    }
    assert.equal((await api('/announcements')).status, 401);
  });
});
