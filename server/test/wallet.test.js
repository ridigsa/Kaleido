// The wallet page's API: who has a wallet, the balance and spending summary,
// and the history with its filters, search and pages. A wallet pays for paid
// events and coupons; stalls are paid outside the app.
//
//   npm test   Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createOrganiser, eventWithSlot, registered } from '../src/modules/events/test-helpers.js';
import { createUser, pool, refuseProduction, startApi } from './support.js';

refuseProduction('the wallet tests');

let api;
let closeApi;

before(async () => {
  ({ api, close: closeApi } = await startApi());
});

// Offers are shared by everyone, so the test ones are closed afterwards
// rather than left in the demo's list.
after(async () => {
  await pool.query(
    `UPDATE coupon_offers SET is_open = false
      WHERE is_open AND created_by IN (SELECT id FROM users WHERE email LIKE '%@race.kaleido.test')`,
  );
  await closeApi();
});

describe('who has a wallet', () => {
  test('a guest can top up and read the balance', async () => {
    const guest = await createUser('visitor', 'Wallet Test Guest');
    assert.equal((await topUp(guest, 60_000)).status, 201);

    const res = await api('/wallet', { token: guest.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.balancePaise, 60_000);
    assert.equal(res.body.topUps, 1);
  });

  test('clubs, departments and stalls have no wallet to use: they are paid outside the app', async () => {
    const club = await createUser('club', 'Wallet Test Club Lead', 'Wallet Test Club');
    const stall = await createUser('vendor', 'Wallet Test Stall Owner', 'Wallet Test Stall');
    for (const user of [club, stall]) {
      assert.equal((await api('/wallet', { token: user.token })).status, 403);
      assert.equal((await api('/wallet/transactions', { token: user.token })).status, 403);
      assert.equal((await topUp(user, 10_000)).status, 403);
    }
  });

  test('there is no paying a stall from the wallet', async () => {
    const student = await createUser('student', 'Wallet Test No Stall Pay');
    await topUp(student, 10_000);
    const res = await api('/qr', { token: student.token, body: { kind: 'wallet_payment', amountPaise: 2_000 } });
    assert.equal(res.status, 404);
  });
});

describe('summary and history', () => {
  let student;
  let other;
  const couponLabel = `Chai Point coupon ${randomUUID().slice(0, 6)}`;
  const eventTitle = `Fest Workshop ${randomUUID().slice(0, 6)}`;

  before(async () => {
    const desk = await createUser('coupon_desk', 'Wallet Test Desk', 'Wallet Test DoSM');
    const admin = await createUser('admin', 'Wallet Test Admin');
    const club = await createOrganiser('Wallet Test Club');
    const offer = await api('/coupons/desk/offers', {
      token: desk.token,
      body: { label: couponLabel, valuePaise: 12_000, validUntil: new Date(Date.now() + 86_400_000).toISOString() },
    });
    assert.equal(offer.status, 201, JSON.stringify(offer.body));
    const { event, slotId } = await eventWithSlot(api, {
      club,
      admin,
      event: { title: eventTitle, feePaise: 30_000 },
    });

    student = await createUser('student', 'Riya Sharma');
    other = await createUser('student', 'Someone Else');
    await topUp(student, 50_000);
    await orderCoupon(student, offer.body.id);
    await registered(api, student, event.id, slotId);
    await topUp(other, 20_000);
    await orderCoupon(other, offer.body.id);
  });

  test('the summary has the balance, spending by category and the number of top-ups', async () => {
    const res = await api('/wallet', { token: student.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      balancePaise: 8_000,
      status: 'active',
      spentPaise: 42_000,
      topUps: 1,
      spending: { events: 30_000, coupons: 12_000 },
    });
  });

  test('history is newest first, signed, with what was paid for and the balance after each line', async () => {
    const res = await api('/wallet/transactions', { token: student.token });
    assert.equal(res.status, 200);
    const lines = res.body.transactions.map(({ kind, category, amountPaise, balanceAfterPaise, place }) => ({
      kind,
      category,
      amountPaise,
      balanceAfterPaise,
      place,
    }));
    assert.deepEqual(lines, [
      { kind: 'event_fee', category: 'events', amountPaise: -30_000, balanceAfterPaise: 8_000, place: eventTitle },
      {
        kind: 'coupon_purchase',
        category: 'coupons',
        amountPaise: -12_000,
        balanceAfterPaise: 38_000,
        place: couponLabel,
      },
      { kind: 'topup', category: 'topups', amountPaise: 50_000, balanceAfterPaise: 50_000, place: 'Wallet top-up' },
    ]);
    assert.equal(res.body.transactions[2].method, 'upi');
    assert.equal(res.body.nextBefore, null);
  });

  test('a user only ever sees their own wallet', async () => {
    const mine = await api('/wallet/transactions', { token: other.token });
    assert.deepEqual(
      mine.body.transactions.map((line) => line.amountPaise),
      [-12_000, 20_000],
    );
    // There is no wallet id to ask for: query strings that try are refused.
    const probe = await api(`/wallet/transactions?walletId=${randomUUID()}`, { token: other.token });
    assert.equal(probe.status, 400);
  });

  test('filters pick top-ups, event fees or coupons', async () => {
    const pick = async (filter) =>
      (await api(`/wallet/transactions?filter=${filter}`, { token: student.token })).body.transactions.map(
        (line) => line.kind,
      );
    assert.deepEqual(await pick('topups'), ['topup']);
    assert.deepEqual(await pick('events'), ['event_fee']);
    assert.deepEqual(await pick('coupons'), ['coupon_purchase']);
  });

  test('search matches the place, case-insensitively, and wildcards are taken literally', async () => {
    const chai = await api(`/wallet/transactions?q=${encodeURIComponent('chai point')}`, { token: student.token });
    assert.deepEqual(
      chai.body.transactions.map((line) => line.place),
      [couponLabel],
    );
    const percent = await api(`/wallet/transactions?q=${encodeURIComponent('%')}`, { token: student.token });
    assert.deepEqual(percent.body.transactions, []);
  });

  test('pages follow on from each other without repeats', async () => {
    const first = await api('/wallet/transactions?limit=2', { token: student.token });
    assert.equal(first.body.transactions.length, 2);
    assert.ok(first.body.nextBefore);

    const second = await api(`/wallet/transactions?limit=2&before=${first.body.nextBefore}`, { token: student.token });
    assert.deepEqual(
      second.body.transactions.map((line) => line.kind),
      ['topup'],
    );
    assert.equal(second.body.nextBefore, null);
  });

  test('a bad filter or page size is a 400', async () => {
    assert.equal((await api('/wallet/transactions?filter=refunds', { token: student.token })).status, 400);
    assert.equal((await api('/wallet/transactions?filter=payments', { token: student.token })).status, 400);
    assert.equal((await api('/wallet/transactions?limit=500', { token: student.token })).status, 400);
  });
});

// ---------------------------------------------------------------------------

async function topUp(user, amountPaise) {
  return api('/wallet/topup', {
    token: user.token,
    body: { amountPaise },
    headers: { 'Idempotency-Key': randomUUID() },
  });
}

async function orderCoupon(user, offerId) {
  const res = await api('/coupons/orders', {
    token: user.token,
    body: { offerId },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
}
