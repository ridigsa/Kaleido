// Coupons: DoSM sets out offers, a buyer orders one from the wallet, and the
// coupon is made only when the buyer's phone scans the QR at the DoSM desk.
//
//   npm test   Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { DESK_CODE_WINDOW_SECONDS, deskForCode, makeDeskCode, makeDeskQr, normaliseDeskCode } from './desk-qr.js';

refuseProduction('the coupon tests');

let api;
let closeApi;
let desk;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  desk = await createUser('coupon_desk', 'Coupon Test Desk', 'Coupon Test DoSM');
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

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString();

async function newOffer(valuePaise = 10_000, label = `Test coupon ${randomUUID().slice(0, 6)}`) {
  const res = await api('/coupons/desk/offers', {
    token: desk.token,
    body: { label, valuePaise, validUntil: inDays(2) },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function funded(role, name, amountPaise) {
  const user = await createUser(role, name);
  const res = await api('/wallet/topup', {
    token: user.token,
    body: { amountPaise },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return user;
}

function order(user, offerId, key = randomUUID()) {
  return api('/coupons/orders', { token: user.token, body: { offerId }, headers: { 'Idempotency-Key': key } });
}

async function deskPayload() {
  const res = await api('/coupons/desk/qr', { token: desk.token });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.payload;
}

const collect = (user, orderId, payload) =>
  api(`/coupons/orders/${orderId}/collect`, { token: user.token, body: { payload } });

const balanceOf = async (user) => (await api('/wallet', { token: user.token })).body.balancePaise;

describe('ordering', () => {
  test('pays from the wallet into the coupon float, and the order waits for the desk', async () => {
    const offer = await newOffer(10_000);
    const student = await funded('student', 'Asha Coupon', 50_000);

    const offers = await api('/coupons/offers', { token: student.token });
    assert.ok(offers.body.offers.some((o) => o.id === offer.id && o.orderable));

    const res = await order(student, offer.id);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.status, 'ordered');
    assert.equal(res.body.order.valuePaise, 10_000);
    assert.equal(res.body.balancePaise, 40_000);
    assert.equal(await balanceOf(student), 40_000);

    const { rows: legs } = await pool.query(
      `SELECT e.amount_paise::int AS amount, w.system_code
         FROM coupon_orders c
         JOIN ledger_entries e ON e.txn_id = c.purchase_txn_id
         JOIN wallets w ON w.id = e.wallet_id
        WHERE c.id = $1 ORDER BY e.amount_paise`,
      [res.body.order.id],
    );
    assert.deepEqual(legs, [
      { amount: -10_000, system_code: null },
      { amount: 10_000, system_code: 'COUPON_FLOAT' },
    ]);

    const mine = await api('/coupons', { token: student.token });
    assert.deepEqual(
      mine.body.orders.map((o) => o.id),
      [res.body.order.id],
    );
    assert.deepEqual(mine.body.coupons, []);
  });

  test('a retry with the same key returns the first order and charges once', async () => {
    const offer = await newOffer(5_000);
    const other = await newOffer(5_000);
    const guest = await funded('visitor', 'Guest Coupon', 20_000);
    const key = randomUUID();

    const first = await order(guest, offer.id, key);
    const again = await order(guest, offer.id, key);
    assert.equal(first.status, 201);
    assert.equal(again.status, 200);
    assert.equal(again.headers.get('idempotent-replayed'), 'true');
    assert.equal(again.body.order.id, first.body.order.id);
    assert.equal(await balanceOf(guest), 15_000);

    const misuse = await order(guest, other.id, key);
    assert.equal(misuse.status, 422);
    assert.equal(misuse.body.error.code, 'idempotency_key_reused');
  });

  test('twenty orders at once spend no more than the balance', async () => {
    const offer = await newOffer(10_000);
    const student = await funded('student', 'Racing Buyer', 25_000);

    const results = await Promise.all(Array.from({ length: 20 }, () => order(student, offer.id)));
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [...Array(2).fill(201), ...Array(18).fill(409)]);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'insufficient_funds'));
    assert.equal(await balanceOf(student), 5_000);
    assert.equal((await api('/coupons', { token: student.token })).body.orders.length, 2);
  });

  test('a closed offer cannot be ordered and leaves the list', async () => {
    const offer = await newOffer(5_000);
    const student = await funded('student', 'Late Buyer', 10_000);

    const closed = await api(`/coupons/desk/offers/${offer.id}`, {
      token: desk.token,
      method: 'PATCH',
      body: { isOpen: false },
    });
    assert.equal(closed.status, 200);
    assert.equal(closed.body.orderable, false);

    const res = await order(student, offer.id);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'offer_closed');
    assert.equal(await balanceOf(student), 10_000);
    const offers = await api('/coupons/offers', { token: student.token });
    assert.ok(!offers.body.offers.some((o) => o.id === offer.id));
  });

  test('an offer must end in the future and stay within Rs 10 to Rs 2,000', async () => {
    const past = await api('/coupons/desk/offers', {
      token: desk.token,
      body: { label: 'Yesterday', valuePaise: 5_000, validUntil: inDays(-1) },
    });
    assert.equal(past.status, 400);
    const tooBig = await api('/coupons/desk/offers', {
      token: desk.token,
      body: { label: 'Huge', valuePaise: 300_000, validUntil: inDays(1) },
    });
    assert.equal(tooBig.status, 400);
  });
});

describe('collecting at the desk', () => {
  test('scanning the desk QR makes one coupon, even when scanned five times at once', async () => {
    const offer = await newOffer(10_000);
    const student = await funded('student', 'Meera Collector', 20_000);
    const ordered = (await order(student, offer.id)).body.order;
    const payload = await deskPayload();

    const results = await Promise.all(Array.from({ length: 5 }, () => collect(student, ordered.id, payload)));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 200, 201]);
    const couponIds = new Set(results.map((r) => r.body.order.couponId));
    assert.equal(couponIds.size, 1);
    assert.ok(results.every((r) => r.body.order.status === 'collected'));

    const { rows } = await pool.query('SELECT count(*)::int AS n FROM coupons WHERE holder_id = $1', [student.id]);
    assert.equal(rows[0].n, 1);

    const mine = await api('/coupons', { token: student.token });
    assert.deepEqual(mine.body.orders, []);
    assert.equal(mine.body.coupons.length, 1);
    assert.equal(mine.body.coupons[0].status, 'active');
    assert.equal(mine.body.coupons[0].valuePaise, 10_000);
    assert.match(mine.body.coupons[0].code, /^CPN-[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    // The desk sees who collected, by first name only.
    const seen = await api('/coupons/desk/collections', { token: desk.token });
    const line = seen.body.collections.find((c) => c.orderId === ordered.id);
    assert.deepEqual(line.holder, { firstName: 'Meera' });

    // The coupon is spendable like any other.
    const qr = await api('/qr', { token: student.token, body: { kind: 'coupon', couponId: mine.body.coupons[0].id } });
    assert.equal(qr.status, 201, JSON.stringify(qr.body));
  });

  test('a forged, edited, stale or borrowed QR hands nothing over', async () => {
    const offer = await newOffer(5_000);
    const student = await funded('student', 'Forger Test', 10_000);
    const ordered = (await order(student, offer.id)).body.order;
    const payload = await deskPayload();

    const edited = payload.slice(0, -2) + (payload.endsWith('AA') ? 'BB' : 'AA');
    const forged = await collect(student, ordered.id, edited);
    assert.equal(forged.status, 400);
    assert.equal(forged.body.error.code, 'desk_qr_invalid');

    // A payment QR is not a desk QR.
    const paymentQr = await api('/qr', { token: student.token, body: { kind: 'wallet_payment', amountPaise: 100 } });
    assert.equal((await collect(student, ordered.id, paymentQr.body.payload)).body.error.code, 'desk_qr_invalid');

    const stale = await collect(student, ordered.id, makeDeskQr(desk.id, Date.now() - 60_000).payload);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'desk_qr_expired');

    // Correctly signed, but for an account that is not a coupon desk.
    const notADesk = await collect(student, ordered.id, makeDeskQr(student.id).payload);
    assert.equal(notADesk.status, 400);
    assert.equal(notADesk.body.error.code, 'desk_qr_invalid');

    const someoneElse = await funded('student', 'Not The Buyer', 1_000);
    assert.equal((await collect(someoneElse, ordered.id, payload)).status, 404);

    const still = await api('/coupons', { token: student.token });
    assert.equal(still.body.orders[0].status, 'ordered');
    assert.deepEqual(still.body.coupons, []);

    const { rows } = await pool.query(
      `SELECT details->>'reason' AS reason FROM audit_log
        WHERE action = 'coupon.collect_rejected' AND entity_id = $1 ORDER BY id`,
      [ordered.id],
    );
    assert.deepEqual(
      rows.map((r) => r.reason),
      ['desk_qr_invalid', 'desk_qr_invalid', 'desk_qr_expired', 'desk_qr_invalid'],
    );
  });

  test('a desk account that was switched off can no longer hand coupons over', async () => {
    const offer = await newOffer(5_000);
    const student = await funded('student', 'Closed Desk Test', 10_000);
    const ordered = (await order(student, offer.id)).body.order;
    const oldDesk = await createUser('coupon_desk', 'Old Desk', 'Old DoSM Desk');
    const payload = (await api('/coupons/desk/qr', { token: oldDesk.token })).body.payload;
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [oldDesk.id]);

    const res = await collect(student, ordered.id, payload);
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'desk_qr_invalid');
  });
});

describe('typing the desk code when the camera fails', () => {
  const typeCode = (user, orderId, code) =>
    api(`/coupons/orders/${orderId}/collect`, { token: user.token, body: { code } });

  test('the code under the desk QR collects the order, typed loosely', async () => {
    const offer = await newOffer(5_000);
    const student = await funded('student', 'Kiran Typist', 10_000);
    const ordered = (await order(student, offer.id)).body.order;

    const screen = await api('/coupons/desk/qr', { token: desk.token });
    assert.match(screen.body.code, /^[0-9A-HJKMNP-TV-Z]{6}$/);
    assert.ok(Date.parse(screen.body.codeChangesAt) > Date.now());
    assert.ok(Date.parse(screen.body.codeChangesAt) <= Date.now() + DESK_CODE_WINDOW_SECONDS * 1000);

    // Lower case, a space in the middle, O for 0 and l for 1 all read the same.
    const sloppy = `${screen.body.code.slice(0, 3)} ${screen.body.code.slice(3)}`
      .toLowerCase()
      .replace(/0/g, 'o')
      .replace(/1/g, 'l');
    const res = await typeCode(student, ordered.id, sloppy);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.status, 'collected');

    const seen = await api('/coupons/desk/collections', { token: desk.token });
    assert.ok(seen.body.collections.some((c) => c.orderId === ordered.id));
    assert.equal((await typeCode(student, ordered.id, screen.body.code)).status, 200);
  });

  test('the code just replaced still works; older, wrong or switched-off codes do not', async () => {
    const offer = await newOffer(5_000);
    const student = await funded('student', 'Code Checker', 20_000);
    const first = (await order(student, offer.id)).body.order;
    const second = (await order(student, offer.id)).body.order;

    // Read off the screen a moment before it changed.
    const justReplaced = makeDeskCode(desk.id, Date.now() - DESK_CODE_WINDOW_SECONDS * 1000).code;
    assert.equal((await typeCode(student, first.id, justReplaced)).status, 201);

    const twoAgo = makeDeskCode(desk.id, Date.now() - 2 * DESK_CODE_WINDOW_SECONDS * 1000).code;
    const old = await typeCode(student, second.id, twoAgo);
    assert.equal(old.status, 400);
    assert.equal(old.body.error.code, 'desk_code_wrong');

    // Right shape, but no desk shows it: a student's "code".
    assert.equal(
      (await typeCode(student, second.id, makeDeskCode(student.id).code)).body.error.code,
      'desk_code_wrong',
    );
    assert.equal((await typeCode(student, second.id, 'hello!')).body.error.code, 'desk_code_wrong');

    const oldDesk = await createUser('coupon_desk', 'Gone Desk', 'Gone DoSM Desk');
    const itsCode = (await api('/coupons/desk/qr', { token: oldDesk.token })).body.code;
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [oldDesk.id]);
    assert.equal((await typeCode(student, second.id, itsCode)).body.error.code, 'desk_code_wrong');

    const still = await api('/coupons', { token: student.token });
    assert.deepEqual(
      still.body.orders.map((o) => o.id),
      [second.id],
    );

    const { rows } = await pool.query(
      `SELECT details->>'reason' AS reason, details->>'by' AS by FROM audit_log
        WHERE action = 'coupon.collect_rejected' AND entity_id = $1 ORDER BY id`,
      [second.id],
    );
    assert.deepEqual(rows, Array(4).fill({ reason: 'desk_code_wrong', by: 'code' }));
  });

  test('a collect sends the scanned QR or the typed code, never both or neither', async () => {
    const offer = await newOffer(5_000);
    const student = await funded('student', 'Body Checker', 10_000);
    const ordered = (await order(student, offer.id)).body.order;
    const { payload, code } = (await api('/coupons/desk/qr', { token: desk.token })).body;

    for (const body of [{ payload, code }, {}, { code: '   ' }]) {
      const res = await api(`/coupons/orders/${ordered.id}/collect`, { token: student.token, body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, 'validation_failed');
    }
  });

  test('a code maps to the desk that shows it, and only for two windows', () => {
    const now = Date.parse('2026-12-31T10:00:30Z');
    const a = randomUUID();
    const b = randomUUID();
    const { code } = makeDeskCode(b, now);
    assert.equal(deskForCode(code, [a, b], now), b);
    assert.equal(deskForCode(code, [a, b], now + DESK_CODE_WINDOW_SECONDS * 1000), b);
    assert.equal(deskForCode(code, [a, b], now + 2 * DESK_CODE_WINDOW_SECONDS * 1000), null);
    assert.equal(deskForCode(code, [a], now), null);
    assert.equal(normaliseDeskCode(' ab-c0 i l '), 'ABC011');
  });
});

describe('who may do what', () => {
  test('only the desk issues; only students and guests order', async () => {
    const student = await funded('student', 'Role Test', 10_000);
    const club = await createUser('club', 'Coupon Test Club Lead', 'Coupon Test Club');
    const stall = await createUser('vendor', 'Coupon Test Stall Owner', 'Coupon Test Stall');
    const offer = await newOffer(5_000);

    assert.equal((await api('/coupons/desk/qr', { token: student.token })).status, 403);
    assert.equal(
      (
        await api('/coupons/desk/offers', {
          token: club.token,
          body: { label: 'x', valuePaise: 5_000, validUntil: inDays(1) },
        })
      ).status,
      403,
    );
    assert.equal((await order(desk, offer.id)).status, 403);
    assert.equal((await order(club, offer.id)).status, 403);
    assert.equal((await api('/coupons/offers', { token: stall.token })).status, 403);
    // The desk can see the events, like everyone else.
    assert.equal((await api('/events', { token: desk.token })).status, 200);
  });

  test('the database keeps a collected order final and its price fixed', async () => {
    const offer = await newOffer(5_000);
    const student = await funded('student', 'Guard Test', 10_000);
    const ordered = (await order(student, offer.id)).body.order;

    await assert.rejects(
      pool.query('UPDATE coupon_orders SET value_paise = 1 WHERE id = $1', [ordered.id]),
      /cannot be edited/,
    );
    await collect(student, ordered.id, await deskPayload());
    await assert.rejects(
      pool.query(`UPDATE coupon_orders SET collected_at = now() WHERE id = $1`, [ordered.id]),
      /already collected/,
    );
    await assert.rejects(pool.query('DELETE FROM coupon_orders WHERE id = $1', [ordered.id]));
  });
});
