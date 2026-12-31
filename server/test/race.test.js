// Race test: many requests at the same instant against one coupon order, one
// small balance and one room, checked against the HTTP responses and against
// the database.
//
//   npm run test:race                  Postgres must be up (npm run db:up)
//   RACE_ROUNDS=50 npm run test:race   more rounds, for more confidence
//
// It starts the real API (createApp) inside this process on a free local
// port, creates its own accounts (emails ending in @race.kaleido.test) and
// room, and fires real HTTP requests at it. Each scenario runs
// RACE_ROUNDS times (default 5), because a race that is lost only now and
// then is still a bug.
//
// It writes to the database in DATABASE_URL, so it refuses to run with
// NODE_ENV=production. npm run db:reset removes the accounts it creates.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { approvedEvent, createRoom, createUser, pool, refuseProduction, startApi } from './support.js';

refuseProduction('the race test');

const PARALLEL = 20;
const ROUNDS = Number(process.env.RACE_ROUNDS ?? 5);

let api; // real HTTP calls to the in-process API
let closeApi;
let buyer; // sends one order many times at once
let lowBuyer; // holds a small balance that 20 orders race for
let desk; // the DoSM desk: sets out the offers and shows the desk QR
let offer; // a Rs 25 coupon
let smallOffer; // a Rs 10 coupon
const clubs = []; // request the rooms
let admin; // approves bookings
let room; // the room every booking request competes for

before(async () => {
  ({ api, close: closeApi } = await startApi());
  buyer = await createUser('student', 'Race Test Buyer');
  lowBuyer = await createUser('student', 'Race Test Low Balance');
  desk = await createUser('coupon_desk', 'Race Test Desk', 'Race DoSM');
  offer = await newOffer('Race coupon', 2_500);
  smallOffer = await newOffer('Race small coupon', 1_000);
  for (let i = 1; i <= 2; i++) {
    clubs.push(await createUser('club', `Race Test Club ${i} Lead`, `Race Club ${i}`));
  }
  admin = await createUser('admin', 'Race Test Admin');
  room = await createRoom('Race Test Room');
  // Each club books the room for an approved event of its own.
  for (const club of clubs) club.eventId = await approvedEvent(api, { club, admin });
});

// The offers are shared by everyone, so they are closed rather than left in the demo's list.
after(async () => {
  await pool.query('UPDATE coupon_offers SET is_open = false WHERE id = ANY($1::uuid[])', [[offer.id, smallOffer.id]]);
  await closeApi();
});

describe(`${PARALLEL} parallel tries at one coupon`, () => {
  for (let round = 1; round <= ROUNDS; round++) {
    test(`round ${round}: the buyer's phone scans the desk QR ${PARALLEL} times at once, one coupon is made`, async (t) => {
      // A new buyer each round: collecting is rate limited per account.
      const collector = await createUser('student', `Race Test Collector ${round}`);
      await topUp(collector, 2_500);
      const ordered = await order(collector, offer.id);
      assert.equal(ordered.status, 201, JSON.stringify(ordered.body));
      const payload = (await api('/coupons/desk/qr', { token: desk.token })).body.payload;

      const results = await Promise.all(
        Array.from({ length: PARALLEL }, () =>
          api(`/coupons/orders/${ordered.body.order.id}/collect`, { token: collector.token, body: { payload } }),
        ),
      );

      assert.deepEqual(tally(results), { '201': 1, '200 replayed': PARALLEL - 1 });
      const couponIds = new Set(results.map((r) => r.body.order.couponId));
      assert.equal(couponIds.size, 1, 'every response names the same coupon');
      const { rows } = await pool.query(
        'SELECT count(*)::int AS n FROM coupons WHERE purchase_txn_id = (SELECT purchase_txn_id FROM coupon_orders WHERE id = $1)',
        [ordered.body.order.id],
      );
      assert.equal(rows[0].n, 1, 'one coupon for the order');
      t.diagnostic(`1 collection, ${PARALLEL - 1} replays of coupon ${[...couponIds][0]}`);
    });

    test(`round ${round}: one order sent ${PARALLEL} times at once with one key, it is paid once and the rest are replays`, async (t) => {
      await topUp(buyer, 2_500);
      const before = await balanceOf(buyer.id);
      const key = randomUUID();

      const results = await Promise.all(Array.from({ length: PARALLEL }, () => order(buyer, offer.id, key)));

      assert.deepEqual(tally(results), { '201': 1, '200 replayed': PARALLEL - 1 });
      const orderIds = new Set(results.map((r) => r.body.order.id));
      assert.equal(orderIds.size, 1, 'every response names the same order');
      assert.equal(await balanceOf(buyer.id), before - 2_500, 'buyer debited exactly once');
      t.diagnostic(`1 order, ${PARALLEL - 1} replays of order ${[...orderIds][0]}`);
    });
  }
});

describe(`${PARALLEL} parallel debits on a low balance`, () => {
  const AMOUNT = 1_000; // Rs 10 per coupon

  for (let round = 1; round <= ROUNDS; round++) {
    test(`round ${round}: ${PARALLEL} orders of Rs 10 race for about Rs 50, balance never goes negative`, async (t) => {
      await topUp(lowBuyer, 5_000);
      const start = await balanceOf(lowBuyer.id);
      const canPay = Math.min(PARALLEL, Math.floor(start / AMOUNT));
      const walletId = await walletIdOf(lowBuyer.id);
      const fromEntry = await lastEntryId(walletId);

      // Every order has its own key, so each is a separate purchase. Only the
      // ledger, under a row lock, can stop the ones the balance cannot cover.
      const results = await Promise.all(Array.from({ length: PARALLEL }, () => order(lowBuyer, smallOffer.id)));

      assert.deepEqual(tally(results), {
        ...(canPay > 0 && { 201: canPay }),
        ...(canPay < PARALLEL && { '409 insufficient_funds': PARALLEL - canPay }),
      });

      const end = await balanceOf(lowBuyer.id);
      assert.ok(end >= 0, `final balance ${end} is not negative`);
      assert.equal(end, start - canPay * AMOUNT, 'balance fell by exactly the orders that succeeded');

      // balance_after is the balance right after each ledger entry was applied,
      // so these rows are every value this wallet held during the burst.
      const { rows } = await pool.query(
        `SELECT count(*)::int AS entries, min(balance_after) AS lowest
           FROM ledger_entries WHERE wallet_id = $1 AND id > $2`,
        [walletId, fromEntry],
      );
      assert.equal(rows[0].entries, canPay, 'one debit entry per successful order');
      assert.ok((rows[0].lowest ?? start) >= 0, `lowest balance during the burst was ${rows[0].lowest}`);
      assert.equal(end, await ledgerSum(walletId), 'wallet balance equals the sum of its ledger entries');
      t.diagnostic(
        `start Rs ${start / 100}: ${canPay} paid, ${PARALLEL - canPay} refused, lowest Rs ${(rows[0].lowest ?? start) / 100}, end Rs ${end / 100}`,
      );
    });
  }
});

describe(`${PARALLEL} parallel approvals of bookings for one room`, () => {
  const MINUTE = 60_000;
  // Each round books a different day, starting a week from now, in the test's own room.
  const dayStart = (round) => {
    const d = new Date(Date.now() + (7 + round) * 24 * 60 * MINUTE);
    d.setUTCHours(4, 0, 0, 0);
    return d.getTime();
  };
  const at = (ms) => new Date(ms).toISOString();

  for (let round = 1; round <= ROUNDS; round++) {
    test(`round ${round}: ${PARALLEL} overlapping requests approved at once, exactly one is approved`, async (t) => {
      // Request i runs from start + 5i minutes for two hours, so every pair overlaps.
      const start = dayStart(round);
      const ids = [];
      for (let i = 0; i < PARALLEL; i++) {
        const booking = await requestRoom(
          clubs[i % clubs.length],
          at(start + i * 5 * MINUTE),
          at(start + (120 + i * 5) * MINUTE),
        );
        ids.push(booking.id);
      }

      const results = await Promise.all(
        ids.map((id) => api(`/bookings/${id}/approve`, { token: admin.token, body: {} })),
      );

      assert.deepEqual(tally(results), { '200': 1, '409 booking_conflict': PARALLEL - 1 });
      const winner = ids[results.findIndex((r) => r.status === 200)];
      for (const r of results) {
        if (r.status === 409)
          assert.equal(r.body.error.details.conflictsWith.id, winner, 'each refusal names the winner');
      }

      const { rows } = await pool.query(
        'SELECT status, count(*)::int AS n FROM bookings WHERE id = ANY($1::uuid[]) GROUP BY status ORDER BY status',
        [ids],
      );
      // Enum order: pending sorts before approved.
      assert.deepEqual(
        rows,
        [
          { status: 'pending', n: PARALLEL - 1 },
          { status: 'approved', n: 1 },
        ],
        'one approved, the rest still pending',
      );
      assert.equal(await overlappingApprovedPairs(), 0, 'no two approved bookings overlap in the room');
      t.diagnostic(`1 approved, ${PARALLEL - 1} refused by the exclusion constraint and left pending`);
    });

    test(`round ${round}: ${PARALLEL} back-to-back requests approved at once, all are approved`, async (t) => {
      // Half-hour slots end to end: [s, s+30), [s+30, s+60), ... touch but never overlap.
      const start = dayStart(round) + 10 * 60 * MINUTE;
      const ids = [];
      for (let i = 0; i < PARALLEL; i++) {
        const booking = await requestRoom(
          clubs[i % clubs.length],
          at(start + i * 30 * MINUTE),
          at(start + (i + 1) * 30 * MINUTE),
        );
        ids.push(booking.id);
      }

      const results = await Promise.all(
        ids.map((id) => api(`/bookings/${id}/approve`, { token: admin.token, body: {} })),
      );

      assert.deepEqual(tally(results), { 200: PARALLEL });
      assert.equal(await overlappingApprovedPairs(), 0, 'no two approved bookings overlap in the room');
      t.diagnostic(`all ${PARALLEL} adjacent slots approved: the constraint blocks overlaps, not neighbours`);
    });
  }
});

// ---------------------------------------------------------------- helpers

async function topUp(user, amountPaise) {
  const res = await api('/wallet/topup', {
    token: user.token,
    body: { amountPaise },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  assert.equal(res.status, 201, `top-up failed: ${JSON.stringify(res.body)}`);
}

async function newOffer(label, valuePaise) {
  const res = await api('/coupons/desk/offers', {
    token: desk.token,
    body: { label, valuePaise, validUntil: new Date(Date.now() + 86_400_000).toISOString() },
  });
  assert.equal(res.status, 201, `offer failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function order(user, offerId, key = randomUUID()) {
  return api('/coupons/orders', { token: user.token, body: { offerId }, headers: { 'Idempotency-Key': key } });
}

async function requestRoom(club, startsAt, endsAt) {
  const res = await api('/bookings', {
    token: club.token,
    body: { eventId: club.eventId, roomId: room, purpose: 'Race test event', startsAt, endsAt, expectedHeadcount: 100 },
  });
  assert.equal(res.status, 201, `booking request failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function overlappingApprovedPairs() {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n
       FROM bookings a JOIN bookings b ON a.room_id = b.room_id AND a.id < b.id
      WHERE a.room_id = $1 AND a.status = 'approved' AND b.status = 'approved' AND a.slot && b.slot`,
    [room],
  );
  return rows[0].n;
}

// Counts responses by outcome: { 201: 1, '200 replayed': 19 }.
// Any unexpected status (a 500, a different error) shows up as its own key.
function tally(results) {
  const counts = {};
  for (const { status, body } of results) {
    const key =
      status === 200 && body.replayed
        ? '200 replayed'
        : status < 300
          ? String(status)
          : `${status} ${body.error?.code}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

async function balanceOf(userId) {
  const { rows } = await pool.query('SELECT balance_paise FROM wallets WHERE owner_id = $1', [userId]);
  return rows[0].balance_paise;
}

async function walletIdOf(userId) {
  const { rows } = await pool.query('SELECT id FROM wallets WHERE owner_id = $1', [userId]);
  return rows[0].id;
}

async function lastEntryId(walletId) {
  const { rows } = await pool.query('SELECT coalesce(max(id), 0) AS id FROM ledger_entries WHERE wallet_id = $1', [
    walletId,
  ]);
  return rows[0].id;
}

async function ledgerSum(walletId) {
  const { rows } = await pool.query(
    'SELECT coalesce(sum(amount_paise), 0)::bigint AS s FROM ledger_entries WHERE wallet_id = $1',
    [walletId],
  );
  return rows[0].s;
}
