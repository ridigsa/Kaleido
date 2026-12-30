// Paid events: the entry fee moves from the attendee's wallet to FEST_FEES in
// the same transaction as the seat. A full slot or a short balance undoes
// both; nobody pays twice for one slot, even with many tries at once; and
// the database refuses a paid registration without a matching payment.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { createOrganiser, eventWithSlot, registerFor, registered } from './test-helpers.js';

refuseProduction('the paid events test');

const PARALLEL = 20;
const FEE = 15_000; // Rs 150

let api;
let closeApi;
let admin;
let club;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Paid Events Test Admin');
  club = await createOrganiser('Paid Events Test Club');
});

after(() => closeApi());

async function funded(role, name, amountPaise) {
  const user = await createUser(role, name);
  if (amountPaise > 0) {
    const res = await api('/wallet/topup', {
      token: user.token,
      body: { amountPaise },
      headers: { 'Idempotency-Key': randomUUID() },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  return user;
}

const balanceOf = async (user) => (await api('/wallet', { token: user.token })).body.balancePaise;

// What FEST_FEES took in for one slot. The wallet is shared with every other
// test running at the same time, so its balance alone would not do.
async function feesFor(slotId) {
  const { rows } = await pool.query(
    `SELECT coalesce(sum(e.amount_paise), 0)::bigint AS paid
       FROM ledger_entries e
       JOIN wallets w ON w.id = e.wallet_id AND w.system_code = 'FEST_FEES'
       JOIN ledger_transactions t ON t.id = e.txn_id
      WHERE t.metadata->>'slotId' = $1`,
    [slotId],
  );
  return rows[0].paid;
}

async function seatsTaken(slotId) {
  const { rows } = await pool.query('SELECT registered_count FROM event_slots WHERE id = $1', [slotId]);
  return rows[0].registered_count;
}

const paidEvent = (capacity = 50) => eventWithSlot(api, { club, admin, capacity, event: { feePaise: FEE } });

describe('paying the entry fee', () => {
  test('registering takes the fee from the wallet into FEST_FEES, with the seat and a pass', async () => {
    const { event, slotId } = await paidEvent();
    const student = await funded('student', 'Paying Student', 50_000);

    const registration = await registered(api, student, event.id, slotId);
    assert.equal(registration.feePaise, FEE);
    assert.ok(registration.pass, 'a paid event always gives a pass');
    assert.equal(await balanceOf(student), 50_000 - FEE);
    assert.equal(await feesFor(slotId), FEE);

    // The wallet history names the event, under workshops.
    const history = await api('/wallet/transactions?filter=payments', { token: student.token });
    assert.deepEqual(
      history.body.transactions.map(({ kind, category, amountPaise, place }) => ({
        kind,
        category,
        amountPaise,
        place,
      })),
      [{ kind: 'event_fee', category: 'workshops', amountPaise: -FEE, place: event.title }],
    );
    assert.equal((await api('/wallet', { token: student.token })).body.spending.workshops, FEE);
  });

  test('a guest pays the same way', async () => {
    const { event, slotId } = await paidEvent();
    const guest = await funded('visitor', 'Paying Guest', 20_000);
    assert.equal((await registered(api, guest, event.id, slotId)).feePaise, FEE);
    assert.equal(await balanceOf(guest), 20_000 - FEE);
  });

  test('too little balance: no seat, no registration, no money moved', async () => {
    const { event, slotId } = await paidEvent();
    const short = await funded('student', 'Short Student', FEE - 1);

    const res = await registerFor(api, short, event.id, slotId);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'insufficient_funds');
    assert.equal(await balanceOf(short), FEE - 1);
    assert.equal(await seatsTaken(slotId), 0);
    assert.equal(await feesFor(slotId), 0);
  });

  test('a full slot takes no money', async () => {
    const { event, slotId } = await paidEvent(1);
    await registered(api, await funded('student', 'First In', FEE), event.id, slotId);
    const late = await funded('student', 'Too Late', 50_000);

    const res = await registerFor(api, late, event.id, slotId);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'slot_full');
    assert.equal(await balanceOf(late), 50_000);
  });

  test('free events take no money and leave no ledger line', async () => {
    const { event, slotId } = await eventWithSlot(api, { club, admin });
    const student = await funded('student', 'Free Student', 10_000);
    assert.equal((await registered(api, student, event.id, slotId)).feePaise, 0);
    assert.equal(await balanceOf(student), 10_000);
  });
});

describe('under load', () => {
  test(`${PARALLEL} tries at once by one person: one seat, one fee`, async () => {
    const { event, slotId } = await paidEvent();
    const student = await funded('student', 'Double Tapper', 50_000);

    const results = await Promise.all(
      Array.from({ length: PARALLEL }, () => registerFor(api, student, event.id, slotId)),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [201, ...Array(PARALLEL - 1).fill(409)]);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'already_registered'));
    assert.equal(await balanceOf(student), 50_000 - FEE);
    assert.equal(await seatsTaken(slotId), 1);
  });

  test(`${PARALLEL} people race for 3 paid seats: exactly 3 pay`, async () => {
    const { event, slotId } = await paidEvent(3);
    const racers = await Promise.all(
      Array.from({ length: PARALLEL }, (_, i) => funded('student', `Paid Racer ${i + 1}`, 20_000)),
    );

    const results = await Promise.all(racers.map((racer) => registerFor(api, racer, event.id, slotId)));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 201, 201, ...Array(PARALLEL - 3).fill(409)]);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'slot_full'));

    const balances = await Promise.all(racers.map(balanceOf));
    assert.equal(balances.filter((b) => b === 20_000 - FEE).length, 3);
    assert.equal(balances.filter((b) => b === 20_000).length, PARALLEL - 3);
    assert.equal(await feesFor(slotId), 3 * FEE);
    assert.equal(await seatsTaken(slotId), 3);
  });
});

describe('the database rules', () => {
  test('a paid registration needs a payment of exactly the fee, by the attendee, to FEST_FEES', async () => {
    const { slotId } = await paidEvent();
    const student = await funded('student', 'SQL Sneak', 50_000);

    // No payment at all.
    await assert.rejects(
      pool.query('INSERT INTO registrations (slot_id, user_id) VALUES ($1, $2)', [slotId, student.id]),
      (err) => err.constraint === 'registration_fee_paid',
    );

    // Someone else's fee payment, made through the API for another slot.
    const other = await paidEvent();
    const payer = await funded('student', 'Real Payer', 50_000);
    await registered(api, payer, other.event.id, other.slotId);
    const { rows } = await pool.query('SELECT fee_txn_id FROM registrations WHERE user_id = $1', [payer.id]);
    await assert.rejects(
      pool.query('INSERT INTO registrations (slot_id, user_id, fee_txn_id) VALUES ($1, $2, $3)', [
        slotId,
        student.id,
        rows[0].fee_txn_id,
      ]),
      (err) => err.constraint === 'registration_fee_paid' || err.constraint === 'registrations_fee_txn_id_key',
    );
    assert.equal(await seatsTaken(slotId), 0);
  });

  test('the fee an admin approved cannot change, so what people paid stays the fee', async () => {
    const { event, slotId } = await paidEvent();
    await registered(api, await funded('student', 'Early Payer', 50_000), event.id, slotId);
    const res = await api(`/events/${event.id}`, { token: club.token, method: 'PATCH', body: { feePaise: 1_000 } });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'event_fee_locked');
  });
});
