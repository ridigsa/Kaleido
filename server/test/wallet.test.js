// The wallet page's API: who has a wallet, the balance and spending summary,
// and the history with its filters, search and pages.
//
//   npm test   Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, refuseProduction, startApi } from './support.js';

refuseProduction('the wallet tests');

let api;
let closeApi;

before(async () => {
  ({ api, close: closeApi } = await startApi());
});

after(() => closeApi());

describe('who has a wallet', () => {
  test('a guest can top up and read the balance', async () => {
    const guest = await createUser('visitor', 'Wallet Test Guest');
    assert.equal((await topUp(guest, 60_000)).status, 201);

    const res = await api('/wallet', { token: guest.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.balancePaise, 60_000);
    assert.equal(res.body.topUps, 1);
  });

  test('clubs and departments have no wallet to use: they are paid outside the app', async () => {
    const club = await createUser('club', 'Wallet Test Club Lead', 'Wallet Test Club');
    assert.equal((await api('/wallet', { token: club.token })).status, 403);
    assert.equal((await api('/wallet/transactions', { token: club.token })).status, 403);
    assert.equal((await topUp(club, 10_000)).status, 403);
  });

  test('a guest can make a payment QR, which needs the qr:create permission', async () => {
    const guest = await createUser('visitor', 'Wallet Test Guest Payer');
    await topUp(guest, 10_000);
    const res = await api('/qr', { token: guest.token, body: { kind: 'wallet_payment', amountPaise: 2_000 } });
    assert.equal(res.status, 201);
  });
});

describe('summary and history', () => {
  let student;
  let other;
  let chaiStall;
  let merchStall;
  const chaiName = `Chai Point ${randomUUID().slice(0, 6)}`;
  const merchName = `Fest Merch ${randomUUID().slice(0, 6)}`;

  before(async () => {
    student = await createUser('student', 'Riya Sharma');
    other = await createUser('student', 'Someone Else');
    chaiStall = await createUser('vendor', 'Chai Owner', chaiName);
    merchStall = await createUser('vendor', 'Merch Owner', merchName);

    await topUp(student, 50_000);
    await pay(student, chaiStall, 12_000);
    await pay(student, merchStall, 30_000);
    await topUp(other, 20_000);
    await pay(other, chaiStall, 5_000);
  });

  test('the summary has the balance, spending by category and the number of top-ups', async () => {
    const res = await api('/wallet', { token: student.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      balancePaise: 8_000,
      status: 'active',
      spentPaise: 42_000,
      receivedPaise: 0,
      topUps: 1,
      spending: { merch: 42_000, workshops: 0, coupons: 0 },
    });
  });

  test('history is newest first, signed, with the stall named and the balance after each line', async () => {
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
      { kind: 'wallet_payment', category: 'merch', amountPaise: -30_000, balanceAfterPaise: 8_000, place: merchName },
      { kind: 'wallet_payment', category: 'merch', amountPaise: -12_000, balanceAfterPaise: 38_000, place: chaiName },
      { kind: 'topup', category: 'topups', amountPaise: 50_000, balanceAfterPaise: 50_000, place: 'Wallet top-up' },
    ]);
    assert.equal(res.body.transactions[2].method, 'upi');
    assert.equal(res.body.nextBefore, null);
  });

  test('a user only ever sees their own wallet', async () => {
    const mine = await api('/wallet/transactions', { token: other.token });
    assert.deepEqual(
      mine.body.transactions.map((line) => line.amountPaise),
      [-5_000, 20_000],
    );
    // There is no wallet id to ask for: query strings that try are refused.
    const probe = await api(`/wallet/transactions?walletId=${randomUUID()}`, { token: other.token });
    assert.equal(probe.status, 400);
  });

  test('a stall sees the payer by first name only', async () => {
    const res = await api('/wallet/transactions', { token: chaiStall.token });
    assert.deepEqual(
      res.body.transactions.map((line) => [line.place, line.amountPaise]),
      [
        ['Someone', 5_000],
        ['Riya', 12_000],
      ],
    );
    assert.equal((await api('/wallet', { token: chaiStall.token })).body.receivedPaise, 17_000);
  });

  test('scanning a QR, a stall learns the first name, the amount and the time, nothing more', async () => {
    const payer = await createUser('student', 'Riya Sharma');
    const stall = await createUser('vendor', 'Privacy Owner', `Privacy Stall ${randomUUID().slice(0, 6)}`);
    await topUp(payer, 5_000);
    const qr = await api('/qr', { token: payer.token, body: { kind: 'wallet_payment', amountPaise: 2_500 } });

    const checked = await api('/qr/verify', { token: stall.token, body: { payload: qr.body.payload } });
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    assert.deepEqual(Object.keys(checked.body.qr).sort(), [
      'amountPaise',
      'coupon',
      'expiresAt',
      'holder',
      'id',
      'kind',
    ]);
    assert.deepEqual(checked.body.qr.holder, { firstName: 'Riya' });
    assert.equal(checked.body.qr.amountPaise, 2_500);

    const paid = await api('/qr/redeem', { token: stall.token, body: { payload: qr.body.payload } });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.deepEqual(paid.body.redemption.holder, { firstName: 'Riya' });
    assert.ok(Date.parse(paid.body.redemption.redeemedAt) <= Date.now());

    // Nowhere in either answer: the surname, the email or the account id.
    for (const body of [checked.body, paid.body]) {
      const text = JSON.stringify(body);
      assert.ok(!text.includes('Sharma'), text);
      assert.ok(!text.includes(payer.email), text);
      assert.ok(!text.includes(payer.id), text);
    }
  });

  test('filters pick top-ups or payments', async () => {
    const topups = await api('/wallet/transactions?filter=topups', { token: student.token });
    assert.deepEqual(
      topups.body.transactions.map((line) => line.kind),
      ['topup'],
    );
    const payments = await api('/wallet/transactions?filter=payments', { token: student.token });
    assert.deepEqual(
      payments.body.transactions.map((line) => line.amountPaise),
      [-30_000, -12_000],
    );
    const coupons = await api('/wallet/transactions?filter=coupons', { token: student.token });
    assert.deepEqual(coupons.body.transactions, []);
  });

  test('search matches the place, case-insensitively, and wildcards are taken literally', async () => {
    const chai = await api(`/wallet/transactions?q=${encodeURIComponent('chai point')}`, { token: student.token });
    assert.deepEqual(
      chai.body.transactions.map((line) => line.place),
      [chaiName],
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

async function pay(payer, stall, amountPaise) {
  const qr = await api('/qr', { token: payer.token, body: { kind: 'wallet_payment', amountPaise } });
  assert.equal(qr.status, 201, JSON.stringify(qr.body));
  const res = await api('/qr/redeem', { token: stall.token, body: { payload: qr.body.payload } });
  assert.equal(res.status, 201, JSON.stringify(res.body));
}
