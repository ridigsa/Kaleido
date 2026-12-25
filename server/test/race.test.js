// Race test: many requests at the same instant against one QR and one small
// balance, checked against the HTTP responses and against the ledger.
//
//   npm run test:race                  Postgres must be up (npm run db:up)
//   RACE_ROUNDS=50 npm run test:race   more rounds, for more confidence
//
// It starts the real API (createApp) inside this process on a free local
// port, creates its own payer and stall accounts (emails ending in
// @race.kaleido.test), and fires real HTTP requests at it. Each scenario runs
// RACE_ROUNDS times (default 5), because a race that is lost only now and
// then is still a bug.
//
// It writes to the database in DATABASE_URL, so it refuses to run with
// NODE_ENV=production. npm run db:reset removes the accounts it creates.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/passwords.js';
import { signAccessToken } from '../src/auth/tokens.js';
import { pool } from '../src/db.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run the race test while NODE_ENV=production: it writes test accounts and payments.');
  process.exit(1);
}

const PARALLEL = 20;
const ROUNDS = Number(process.env.RACE_ROUNDS ?? 5);

let server;
let baseUrl;
let payer; // pays the single QR that everyone races for
let lowPayer; // holds a small balance that 20 payments race for
const stalls = []; // PARALLEL vendor accounts, one per concurrent request

before(async () => {
  server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  // Nobody knows this password; the test signs access tokens directly.
  const passwordHash = await hashPassword(randomUUID());
  payer = await createUser('student', 'Race Test Payer', null, passwordHash);
  lowPayer = await createUser('student', 'Race Test Low Balance', null, passwordHash);
  for (let i = 1; i <= PARALLEL; i++) {
    stalls.push(await createUser('vendor', `Race Test Stall ${i} Owner`, `Race Stall ${i}`, passwordHash));
  }
});

after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

describe(`${PARALLEL} parallel redeems of the same QR`, () => {
  for (let round = 1; round <= ROUNDS; round++) {
    test(`round ${round}: ${PARALLEL} different stalls scan it at once, exactly one redeems it`, async (t) => {
      await topUp(payer, 10_000);
      const payerBefore = await balanceOf(payer.id);
      const stallsBefore = await Promise.all(stalls.map((s) => balanceOf(s.id)));
      const qr = await createQr(payer, 2_500);

      const results = await Promise.all(stalls.map((stall) => redeem(stall, qr.payload)));

      assert.deepEqual(tally(results), { 201: 1, '409 qr_already_used': PARALLEL - 1 });
      const winner = results.findIndex((r) => r.status === 201);

      const token = await tokenRow(qr.id);
      assert.equal(token.used_by, stalls[winner].id, 'the QR records the stall that won');
      assert.equal(await ledgerTxnCount(qr.id), 1, 'one ledger transaction for the QR');
      assert.equal(await balanceOf(payer.id), payerBefore - 2_500, 'payer debited exactly once');
      const stallsAfter = await Promise.all(stalls.map((s) => balanceOf(s.id)));
      stallsAfter.forEach((balance, i) => {
        assert.equal(balance - stallsBefore[i], i === winner ? 2_500 : 0, `credit to stall ${i + 1}`);
      });
      t.diagnostic(`Race Stall ${winner + 1} won; ${PARALLEL - 1} others got qr_already_used`);
    });

    test(`round ${round}: one stall sends it ${PARALLEL} times at once, it is redeemed once and the rest are replays`, async (t) => {
      await topUp(payer, 10_000);
      const stall = stalls[round % PARALLEL];
      const payerBefore = await balanceOf(payer.id);
      const stallBefore = await balanceOf(stall.id);
      const qr = await createQr(payer, 2_500);

      const results = await Promise.all(Array.from({ length: PARALLEL }, () => redeem(stall, qr.payload)));

      assert.deepEqual(tally(results), { 201: 1, '200 replayed': PARALLEL - 1 });
      const txnIds = new Set(results.map((r) => r.body.redemption?.transactionId));
      assert.equal(txnIds.size, 1, 'every response names the same ledger transaction');
      assert.equal(await ledgerTxnCount(qr.id), 1, 'one ledger transaction for the QR');
      assert.equal(await balanceOf(payer.id), payerBefore - 2_500, 'payer debited exactly once');
      assert.equal(await balanceOf(stall.id), stallBefore + 2_500, 'stall credited exactly once');
      t.diagnostic(`1 redemption, ${PARALLEL - 1} replays of transaction ${[...txnIds][0]}`);
    });
  }
});

describe(`${PARALLEL} parallel debits on a low balance`, () => {
  const AMOUNT = 1_000; // Rs 10 per payment

  for (let round = 1; round <= ROUNDS; round++) {
    test(`round ${round}: ${PARALLEL} payments of Rs 10 race for about Rs 50, balance never goes negative`, async (t) => {
      await topUp(lowPayer, 5_000);
      const start = await balanceOf(lowPayer.id);
      const canPay = Math.min(PARALLEL, Math.floor(start / AMOUNT));
      const walletId = await walletIdOf(lowPayer.id);
      const fromEntry = await lastEntryId(walletId);

      // Each QR on its own is affordable, so all 20 are issued. Only the
      // ledger, at redemption, can stop the ones the balance cannot cover.
      const qrs = [];
      for (let i = 0; i < PARALLEL; i++) qrs.push(await createQr(lowPayer, AMOUNT));

      const results = await Promise.all(qrs.map((qr, i) => redeem(stalls[i], qr.payload)));

      assert.deepEqual(tally(results), {
        ...(canPay > 0 && { 201: canPay }),
        ...(canPay < PARALLEL && { '409 insufficient_funds': PARALLEL - canPay }),
      });

      const end = await balanceOf(lowPayer.id);
      assert.ok(end >= 0, `final balance ${end} is not negative`);
      assert.equal(end, start - canPay * AMOUNT, 'balance fell by exactly the payments that succeeded');

      // balance_after is the balance right after each ledger entry was applied,
      // so these rows are every value this wallet held during the burst.
      const { rows } = await pool.query(
        `SELECT count(*)::int AS entries, min(balance_after) AS lowest
           FROM ledger_entries WHERE wallet_id = $1 AND id > $2`,
        [walletId, fromEntry],
      );
      assert.equal(rows[0].entries, canPay, 'one debit entry per successful payment');
      assert.ok((rows[0].lowest ?? start) >= 0, `lowest balance during the burst was ${rows[0].lowest}`);
      assert.equal(end, await ledgerSum(walletId), 'wallet balance equals the sum of its ledger entries');

      const unused = await pool.query(
        'SELECT count(*)::int AS n FROM qr_tokens WHERE id = ANY($1::uuid[]) AND used_at IS NULL',
        [qrs.map((qr) => qr.id)],
      );
      assert.equal(unused.rows[0].n, PARALLEL - canPay, 'refused payments left their QRs unused');
      t.diagnostic(`start Rs ${start / 100}: ${canPay} paid, ${PARALLEL - canPay} refused, lowest Rs ${(rows[0].lowest ?? start) / 100}, end Rs ${end / 100}`);
    });
  }
});

// ---------------------------------------------------------------- helpers

async function createUser(role, fullName, orgName, passwordHash) {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, full_name, role, org_name)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, role, token_version`,
    [`${role}-${randomUUID()}@race.kaleido.test`, passwordHash, fullName, role, orgName],
  );
  return { id: rows[0].id, token: signAccessToken(rows[0]) };
}

async function api(path, { token, body, headers = {} }) {
  const res = await fetch(baseUrl + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function topUp(user, amountPaise) {
  const res = await api('/wallet/topup', {
    token: user.token,
    body: { amountPaise },
    headers: { 'Idempotency-Key': randomUUID() },
  });
  assert.equal(res.status, 201, `top-up failed: ${JSON.stringify(res.body)}`);
}

async function createQr(user, amountPaise) {
  const res = await api('/qr', { token: user.token, body: { kind: 'wallet_payment', amountPaise } });
  assert.equal(res.status, 201, `QR creation failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function redeem(stall, payload) {
  return api('/qr/redeem', { token: stall.token, body: { payload } });
}

// Counts responses by outcome: { 201: 1, '409 qr_already_used': 19 }.
// Any unexpected status (a 500, a different error) shows up as its own key.
function tally(results) {
  const counts = {};
  for (const { status, body } of results) {
    const key = status === 201 ? '201' : status === 200 && body.replayed ? '200 replayed' : `${status} ${body.error?.code}`;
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
  const { rows } = await pool.query('SELECT coalesce(max(id), 0) AS id FROM ledger_entries WHERE wallet_id = $1', [walletId]);
  return rows[0].id;
}

async function ledgerSum(walletId) {
  const { rows } = await pool.query('SELECT coalesce(sum(amount_paise), 0)::bigint AS s FROM ledger_entries WHERE wallet_id = $1', [walletId]);
  return rows[0].s;
}

async function ledgerTxnCount(qrId) {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM ledger_transactions WHERE idempotency_key = $1', [`qr:${qrId}`]);
  return rows[0].n;
}

async function tokenRow(qrId) {
  const { rows } = await pool.query('SELECT * FROM qr_tokens WHERE id = $1', [qrId]);
  return rows[0];
}
