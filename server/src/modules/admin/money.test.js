// Money for admins: what came in, by kind and by day; where it sits now and
// whether that adds up to everything topped up; and every top-up, event fee
// and coupon order across all accounts, with the payer's first name only.
//
//   npm test        Postgres must be up (npm run db:up)
//
// Other test files move money at the same time, so the fest-wide figures are
// checked as "at least", and this file finds its own rows by starting a page
// just after them.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { createOrganiser, eventWithSlot, registered, topUp, uniqueTitle } from '../events/test-helpers.js';
import { summariseMoney } from './service.js';

refuseProduction('the money test');

const TOP_UP = 100_000; // Rs 1,000
const FEE = 15_000; // Rs 150
const COUPON = 10_000; // Rs 100

let api;
let closeApi;
let admin;
let club;
let desk;
let payer;
let eventTitle;
let couponLabel;
let mine; // this file's ledger entry ids: { topup, event_fee, coupon_purchase }
let startedWith; // GET /admin/money before this file moved any money

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Money Test Admin');
  club = await createOrganiser('Money Test Club');
  desk = await createUser('coupon_desk', 'Money Test Desk', 'Money Test DoSM');
  payer = await createUser('student', 'Meenakshi Varadarajan Money Test');
  startedWith = (await api('/admin/money', { token: admin.token })).body;

  await topUp(api, payer, TOP_UP);

  eventTitle = uniqueTitle('Money Test Event');
  const { event, slotId } = await eventWithSlot(api, { club, admin, event: { title: eventTitle, feePaise: FEE } });
  await registered(api, payer, event.id, slotId);

  couponLabel = uniqueTitle('Money Test Coupon');
  const offer = await api('/coupons/desk/offers', {
    token: desk.token,
    body: { label: couponLabel, valuePaise: COUPON, validUntil: new Date(Date.now() + 2 * 86_400_000).toISOString() },
  });
  assert.equal(offer.status, 201, JSON.stringify(offer.body));
  const ordered = await api('/coupons/orders', {
    token: payer.token,
    body: { offerId: offer.body.id },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  assert.equal(ordered.status, 201, JSON.stringify(ordered.body));

  const { rows } = await pool.query(
    `SELECT t.kind::text AS kind, e.id
       FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.txn_id
      WHERE t.initiated_by = $1 AND e.amount_paise > 0`,
    [payer.id],
  );
  mine = Object.fromEntries(rows.map((row) => [row.kind, row.id]));
});

after(async () => {
  await pool.query(`UPDATE coupon_offers SET is_open = false WHERE is_open AND created_by = $1`, [desk.id]);
  await closeApi();
});

const money = (token = admin.token) => api('/admin/money', { token });
const transactions = (query = {}, token = admin.token) =>
  api(`/admin/money/transactions?${new URLSearchParams(query)}`, { token });
// A page that starts just after this file's newest row.
const fromMine = (query = {}) => transactions({ before: Math.max(...Object.values(mine)) + 1, ...query });
const campusDay = (date) => new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

describe('transactions', () => {
  test('every top-up, event fee and coupon order, newest first, with the first name and what for', async () => {
    const res = await fromMine();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = res.body.transactions;
    const byId = (id) => rows.find((row) => row.id === id);

    assert.deepEqual(byId(mine.topup), {
      id: mine.topup,
      at: byId(mine.topup).at,
      kind: 'topup',
      payer: 'Meenakshi',
      for: null,
      amountPaise: TOP_UP,
    });
    assert.deepEqual(
      { kind: byId(mine.event_fee).kind, payer: byId(mine.event_fee).payer, for: byId(mine.event_fee).for },
      { kind: 'event_fee', payer: 'Meenakshi', for: eventTitle },
    );
    assert.equal(byId(mine.event_fee).amountPaise, FEE);
    assert.deepEqual(
      { kind: byId(mine.coupon_purchase).kind, for: byId(mine.coupon_purchase).for },
      { kind: 'coupon_purchase', for: couponLabel },
    );
    assert.equal(byId(mine.coupon_purchase).amountPaise, COUPON);

    // Newest first, and nothing but the three kinds the page follows.
    assert.deepEqual(
      rows.map((row) => row.id),
      rows.map((row) => row.id).toSorted((a, b) => b - a),
    );
    assert.ok(rows.every((row) => ['topup', 'event_fee', 'coupon_purchase'].includes(row.kind)));
    // The payer's surname and email never leave the server.
    assert.ok(!JSON.stringify(rows).includes('Varadarajan'));
    assert.ok(!JSON.stringify(rows).includes(payer.email));
  });

  test('narrowed to one kind', async () => {
    const fees = (await fromMine({ kind: 'events' })).body.transactions;
    assert.ok(fees.some((row) => row.id === mine.event_fee));
    assert.ok(fees.every((row) => row.kind === 'event_fee'));

    const coupons = (await fromMine({ kind: 'coupons' })).body.transactions;
    assert.ok(coupons.some((row) => row.id === mine.coupon_purchase));
    assert.ok(coupons.every((row) => row.kind === 'coupon_purchase'));

    const topUps = (await fromMine({ kind: 'topups' })).body.transactions;
    assert.ok(topUps.some((row) => row.id === mine.topup));
    assert.ok(topUps.every((row) => row.kind === 'topup'));
  });

  test('narrowed to one campus day', async () => {
    const today = campusDay(Date.now());
    const sameDay = (await fromMine({ day: today })).body.transactions;
    assert.ok(sameDay.some((row) => row.id === mine.topup));
    assert.ok(sameDay.every((row) => campusDay(row.at) === today));

    const yesterday = campusDay(Date.now() - 86_400_000);
    const before = (await fromMine({ day: yesterday })).body.transactions;
    assert.ok(!before.some((row) => Object.values(mine).includes(row.id)));
    assert.ok(before.every((row) => campusDay(row.at) === yesterday));
  });

  test('pages follow on without repeating or skipping a row', async () => {
    const first = (await fromMine({ limit: 2 })).body;
    assert.equal(first.transactions.length, 2);
    assert.equal(first.nextCursor, first.transactions[1].id);
    const second = (await transactions({ before: first.nextCursor, limit: 2 })).body;
    assert.ok(second.transactions.every((row) => row.id < first.nextCursor));

    // Together they are the first four rows of one bigger page.
    const four = (await fromMine({ limit: 4 })).body.transactions;
    assert.deepEqual(
      [...first.transactions, ...second.transactions].map((row) => row.id),
      four.map((row) => row.id),
    );
  });
});

describe('totals and where the money sits', () => {
  test('counts what came in, by kind and by day', async () => {
    const res = await money();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { totals, byDay } = res.body;

    assert.ok(totals.topUpsPaise >= startedWith.totals.topUpsPaise + TOP_UP);
    assert.ok(totals.eventFeesPaise >= startedWith.totals.eventFeesPaise + FEE);
    assert.ok(totals.couponsPaise >= startedWith.totals.couponsPaise + COUPON);

    // Oldest day first, and the days add up to the totals.
    assert.deepEqual(
      byDay.map((row) => row.day),
      byDay.map((row) => row.day).toSorted(),
    );
    for (const key of ['topUpsPaise', 'eventFeesPaise', 'couponsPaise']) {
      assert.equal(
        byDay.reduce((sum, row) => sum + row[key], 0),
        totals[key],
        key,
      );
    }
    const today = byDay.find((row) => row.day === campusDay(Date.now()));
    assert.ok(today.topUpsPaise >= TOP_UP && today.eventFeesPaise >= FEE && today.couponsPaise >= COUPON);
  });

  test('wallets, event fees and coupons sold add up to everything topped up', async () => {
    const { sits, totals } = (await money()).body;
    assert.equal(sits.toppedUpPaise, totals.topUpsPaise);
    assert.equal(sits.walletsPaise + sits.festFeesPaise + sits.couponFloatPaise, sits.toppedUpPaise);
    assert.equal(sits.addsUp, true);
  });

  test("says so when they don't", () => {
    const byDay = [{ day: '2026-12-31', top_ups: 100_000, event_fees: 15_000, coupons: 10_000 }];
    const balanced = { wallets: 75_000, fest_fees: 15_000, coupon_float: 10_000 };
    assert.equal(summariseMoney(byDay, balanced).sits.addsUp, true);
    assert.equal(summariseMoney(byDay, { ...balanced, wallets: 74_999 }).sits.addsUp, false);
    assert.equal(summariseMoney(byDay, { ...balanced, fest_fees: 15_001 }).sits.addsUp, false);
  });
});

describe('who may look', () => {
  test('admins only', async () => {
    const student = await createUser('student', 'Money Test Student');
    for (const token of [student.token, club.token, desk.token]) {
      assert.equal((await money(token)).status, 403);
      assert.equal((await transactions({}, token)).status, 403);
    }
    assert.equal((await api('/admin/money')).status, 401);
  });

  test('refuses filters it does not know', async () => {
    for (const query of [{ kind: 'stalls' }, { day: '31-12-2026' }, { limit: 51 }, { before: 'abc' }]) {
      assert.equal((await transactions(query)).status, 400, JSON.stringify(query));
    }
  });
});
