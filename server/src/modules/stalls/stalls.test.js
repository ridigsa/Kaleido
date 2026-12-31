// A vendor's stall profile: details, opening hours on fest days, the price
// list, the picture, and who may change or see them.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { festDay } from '../events/stats.js';
import { createOrganiser, eventWithSlot, hoursFromNow } from '../events/test-helpers.js';

refuseProduction('the stall test');

let api;
let closeApi;
let vendor;
let otherVendor;
let student;
let feastDay; // a fest day: it has an event slot still to come

before(async () => {
  ({ api, close: closeApi } = await startApi());
  vendor = await createUser('vendor', 'Stall Test Owner', 'Stall Test Corner');
  otherVendor = await createUser('vendor', 'Stall Other Owner', 'Stall Other Corner');
  student = await createUser('student', 'Stall Test Student');
  const admin = await createUser('admin', 'Stall Test Admin');
  const club = await createOrganiser('Stall Test Club');
  await eventWithSlot(api, { club, admin, startsIn: 2 });
  feastDay = festDay(new Date(hoursFromNow(2)));
});

after(() => closeApi());

const myStall = async (user = vendor) => {
  const res = await api('/stall', { token: user.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};

const addItem = (body, user = vendor) => api('/stall/items', { token: user.token, body });

describe('stall details', () => {
  test('a stall is made the first time its vendor looks, named after the account', async () => {
    const page = await myStall(otherVendor);
    assert.deepEqual(page.stall, {
      id: otherVendor.id,
      name: 'Stall Other Corner',
      kind: 'other',
      area: null,
      stallNumber: null,
      description: null,
      logoUrl: null,
    });
    assert.deepEqual(page.items, []);
    assert.equal(page.today.day, festDay(new Date()));
    const day = page.days.find((entry) => entry.day === feastDay);
    assert.deepEqual(day, { day: feastDay, hours: null }, 'the fest day is offered, not yet set');
  });

  test('details are saved trimmed, a blank field as none, and the account takes the new name', async () => {
    const res = await api('/stall', {
      method: 'PUT',
      token: vendor.token,
      body: { name: '  Chai Point ', kind: 'drinks', area: 'Food court', stallNumber: ' 14 ', description: '  ' },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.stall, {
      id: vendor.id,
      name: 'Chai Point',
      kind: 'drinks',
      area: 'Food court',
      stallNumber: '14',
      description: null,
      logoUrl: null,
    });
    const { rows } = await pool.query('SELECT org_name FROM users WHERE id = $1', [vendor.id]);
    assert.equal(rows[0].org_name, 'Chai Point');
    const audited = await pool.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'stall.update' AND entity_id = $1`,
      [vendor.id],
    );
    assert.equal(audited.rows[0].n, 1);

    const bad = [
      { name: '', kind: 'food', area: null, stallNumber: null, description: null },
      { name: 'Chai Point', kind: 'jewellery', area: null, stallNumber: null, description: null },
      { name: 'Chai Point', kind: 'food', area: null, stallNumber: '12345678901', description: null },
      { name: 'Chai Point', kind: 'food' },
    ];
    for (const body of bad) {
      const refused = await api('/stall', { method: 'PUT', token: vendor.token, body });
      assert.equal(refused.status, 400, JSON.stringify(body));
    }
  });
});

describe('opening hours', () => {
  const saveHours = (hours, user = vendor) =>
    api('/stall/hours', { method: 'PUT', token: user.token, body: { hours } });

  test('each fest day is open from one time to another, past midnight too, or closed', async () => {
    const open = await saveHours([{ day: feastDay, closed: false, opensAt: '18:00', closesAt: '01:00' }]);
    assert.equal(open.status, 200, JSON.stringify(open.body));
    const day = open.body.days.find((entry) => entry.day === feastDay);
    assert.deepEqual(day.hours, { closed: false, opensAt: '18:00', closesAt: '01:00' });

    const closed = await saveHours([{ day: feastDay, closed: true, opensAt: null, closesAt: null }]);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.deepEqual(closed.body.days.find((entry) => entry.day === feastDay).hours, {
      closed: true,
      opensAt: null,
      closesAt: null,
    });
    if (feastDay === closed.body.today.day) {
      assert.deepEqual(closed.body.today.hours, { closed: true, opensAt: null, closesAt: null });
    }
  });

  test('a day that is not a fest day is refused, and nothing in that request is saved', async () => {
    await saveHours([{ day: feastDay, closed: false, opensAt: '10:00', closesAt: '22:00' }]);
    const res = await saveHours([
      { day: feastDay, closed: false, opensAt: '09:00', closesAt: '21:00' },
      { day: '2099-01-01', closed: false, opensAt: '10:00', closesAt: '22:00' },
    ]);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'not_a_fest_day');
    const page = await myStall();
    assert.deepEqual(page.days.find((entry) => entry.day === feastDay).hours, {
      closed: false,
      opensAt: '10:00',
      closesAt: '22:00',
    });
  });

  test('half-filled, empty or repeated days are refused, and the database holds the same rule', async () => {
    const bad = [
      [{ day: feastDay, closed: false, opensAt: '10:00', closesAt: null }],
      [{ day: feastDay, closed: false, opensAt: '10:00', closesAt: '10:00' }],
      [{ day: feastDay, closed: true, opensAt: '10:00', closesAt: '22:00' }],
      [{ day: feastDay, closed: false, opensAt: '25:00', closesAt: '22:00' }],
      [
        { day: feastDay, closed: true, opensAt: null, closesAt: null },
        { day: feastDay, closed: false, opensAt: '10:00', closesAt: '22:00' },
      ],
      [],
    ];
    for (const hours of bad) {
      const res = await saveHours(hours);
      assert.equal(res.status, 400, JSON.stringify(hours));
    }
    await assert.rejects(
      pool.query(`INSERT INTO stall_hours (vendor_id, day, closed) VALUES ($1, '2099-01-02', false)`, [vendor.id]),
      { constraint: 'stall_hours_complete' },
    );
  });
});

describe('price list', () => {
  test('items are added in order, changed, marked unavailable and removed', async () => {
    const chai = await addItem({ name: 'Masala chai', pricePaise: 2_000 });
    assert.equal(chai.status, 201, JSON.stringify(chai.body));
    assert.deepEqual(Object.keys(chai.body).sort(), ['available', 'id', 'name', 'pricePaise']);
    const bun = await addItem({ name: 'Bun maska', pricePaise: 3_000, available: false });
    assert.equal(bun.status, 201);

    const changed = await api(`/stall/items/${chai.body.id}`, {
      method: 'PATCH',
      token: vendor.token,
      body: { pricePaise: 2_500, available: false },
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.deepEqual(changed.body, { id: chai.body.id, name: 'Masala chai', pricePaise: 2_500, available: false });

    let page = await myStall();
    assert.deepEqual(
      page.items.map((item) => [item.name, item.pricePaise, item.available]),
      [
        ['Masala chai', 2_500, false],
        ['Bun maska', 3_000, false],
      ],
    );

    const removed = await api(`/stall/items/${bun.body.id}`, { method: 'DELETE', token: vendor.token });
    assert.equal(removed.status, 204);
    const again = await api(`/stall/items/${bun.body.id}`, { method: 'DELETE', token: vendor.token });
    assert.equal(again.status, 404);
    assert.equal(again.body.error.code, 'item_not_found');
    page = await myStall();
    assert.deepEqual(
      page.items.map((item) => item.name),
      ['Masala chai'],
    );
  });

  test('the same name twice, whatever its case and spaces, or a price out of range is refused', async () => {
    await addItem({ name: 'Cutting chai', pricePaise: 1_500 });
    const twice = await addItem({ name: '  cutting CHAI ', pricePaise: 1_000 });
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error.code, 'item_exists');

    for (const body of [
      { name: 'Free sample', pricePaise: 0 },
      { name: 'Half rupee', pricePaise: 50 },
      { name: 'Gold chai', pricePaise: 500_100 },
      { name: 'Paise chai', pricePaise: 12.5 },
      { name: '', pricePaise: 1_000 },
      { name: 'Priced in text', pricePaise: '1000' },
    ]) {
      const res = await addItem(body);
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    const empty = await api('/stall/items/00000000-0000-4000-8000-000000000000', {
      method: 'PATCH',
      token: vendor.token,
      body: {},
    });
    assert.equal(empty.status, 400, 'a change with nothing in it');
  });

  test("a stall can't see, change or remove another stall's items", async () => {
    const tea = await addItem({ name: 'Lemon tea', pricePaise: 2_000 });
    const change = await api(`/stall/items/${tea.body.id}`, {
      method: 'PATCH',
      token: otherVendor.token,
      body: { pricePaise: 100 },
    });
    assert.equal(change.status, 404);
    const remove = await api(`/stall/items/${tea.body.id}`, { method: 'DELETE', token: otherVendor.token });
    assert.equal(remove.status, 404);
    assert.ok(!(await myStall(otherVendor)).items.some((item) => item.id === tea.body.id));
    const mine = (await myStall()).items.find((item) => item.id === tea.body.id);
    assert.equal(mine.pricePaise, 2_000);
  });

  test('a price list holds 60 items, even when the last few are added at once', async () => {
    const owner = await createUser('vendor', 'Stall Busy Owner', 'Stall Busy Corner');
    for (let i = 1; i <= 57; i += 1) {
      const res = await addItem({ name: `Item ${i}`, pricePaise: 1_000 }, owner);
      assert.equal(res.status, 201);
    }
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => addItem({ name: `Rush ${i}`, pricePaise: 1_000 }, owner)),
    );
    const statuses = results.map((res) => res.status).sort();
    assert.deepEqual(statuses, [201, 201, 201, 409, 409, 409]);
    assert.ok(results.filter((res) => res.status === 409).every((res) => res.body.error.code === 'price_list_full'));
    assert.equal((await myStall(owner)).items.length, 60);
  });
});

describe('picture and access', () => {
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('a tiny stall logo')]);
  const upload = (bytes, type, user = vendor) =>
    api('/stall/logo', { method: 'PUT', token: user.token, raw: bytes, headers: { 'Content-Type': type } });

  test('a picture must really be an image, and anyone signed in can load it', async () => {
    const none = await api(`/stalls/${otherVendor.id}/logo`, { token: student.token });
    assert.equal(none.status, 404);

    const saved = await upload(PNG, 'image/png');
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.match(saved.body.stall.logoUrl, new RegExp(`^/api/stalls/${vendor.id}/logo\\?v=[0-9a-f]{16}$`));

    const served = await api(saved.body.stall.logoUrl.replace(/^\/api/, ''), { token: student.token });
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.deepEqual(served.body, PNG);

    const script = await upload(Buffer.from('<script>alert(1)</script>'), 'image/png');
    assert.equal(script.status, 400);
    assert.equal(script.body.error.code, 'logo_type');
    const signedOut = await api(saved.body.stall.logoUrl.replace(/^\/api/, ''), { token: 'not-a-token' });
    assert.equal(signedOut.status, 401);
  });

  test('only vendors manage a stall, and only a vendor account can own one', async () => {
    const club = await createOrganiser('Stall Nosy Club');
    for (const user of [student, club]) {
      assert.equal((await api('/stall', { token: user.token })).status, 403);
      assert.equal((await addItem({ name: 'Not mine', pricePaise: 1_000 }, user)).status, 403);
    }
    assert.equal((await api('/stall', { token: 'not-a-token' })).status, 401);
    await assert.rejects(pool.query('INSERT INTO stalls (vendor_id) VALUES ($1)', [student.id]), {
      constraint: 'stall_owner_is_vendor',
    });
  });
});

describe('the list of stalls', () => {
  test('attendees see each stall’s place, hours and available items, and nothing about its owner', async () => {
    const owner = await createUser('vendor', 'Stall Listed Owner', 'Stall Listed Corner');
    const put = (path, body) => api(path, { method: 'PUT', token: owner.token, body });
    assert.equal(
      (
        await put('/stall', {
          name: 'Stall Listed Corner',
          kind: 'food',
          area: 'Food court',
          stallNumber: '9',
          description: 'Momos',
        })
      ).status,
      200,
    );
    await put('/stall/hours', { hours: [{ day: feastDay, closed: false, opensAt: '12:00', closesAt: '01:00' }] });
    const momos = await addItem({ name: 'Veg momos', pricePaise: 6_000 }, owner);
    await addItem({ name: 'Sold out soup', pricePaise: 9_000, available: false }, owner);

    const res = await api('/stalls', { token: student.token });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.today, festDay(new Date()));
    const listed = res.body.stalls.find((stall) => stall.id === owner.id);
    assert.deepEqual(listed, {
      id: owner.id,
      name: 'Stall Listed Corner',
      kind: 'food',
      area: 'Food court',
      stallNumber: '9',
      description: 'Momos',
      logoUrl: null,
      todayHours: feastDay === res.body.today ? { closed: false, opensAt: '12:00', closesAt: '01:00' } : null,
      hours: [{ day: feastDay, closed: false, opensAt: '12:00', closesAt: '01:00' }],
      items: [{ id: momos.body.id, name: 'Veg momos', pricePaise: 6_000 }],
    });
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes('Stall Listed Owner') && !text.includes(owner.email), 'no owner name or email');

    const names = res.body.stalls.map((stall) => stall.name.toLowerCase());
    assert.deepEqual(
      names,
      [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      'by name',
    );
  });

  test('a switched-off vendor account’s stall is left out, and everyone signed in may look', async () => {
    const gone = await createUser('vendor', 'Stall Gone Owner', 'Stall Gone Corner');
    await myStall(gone);
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [gone.id]);

    const visitor = await createUser('visitor', 'Stall Test Visitor');
    const res = await api('/stalls', { token: visitor.token });
    assert.equal(res.status, 200);
    assert.ok(!res.body.stalls.some((stall) => stall.id === gone.id));
    assert.ok(res.body.stalls.some((stall) => stall.id === vendor.id));

    const club = await createOrganiser('Stall Looking Club');
    assert.equal((await api('/stalls', { token: club.token })).status, 200);
    assert.equal((await api('/stalls', { token: 'not-a-token' })).status, 401);
  });
});
