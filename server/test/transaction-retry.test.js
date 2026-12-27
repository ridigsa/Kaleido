// withTransaction runs the whole transaction again when Postgres aborts it
// with a serialization failure (40001) or a deadlock (40P01).
//
//   node --env-file-if-exists=.env --test test/transaction-retry.test.js
//
// The errors come from Postgres itself: either raised on purpose with that
// SQLSTATE, or produced for real by two SERIALIZABLE transactions racing.
// Scratch tables live in a throwaway schema that is dropped at the end.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { pool, TRANSACTION_RETRY, withTransaction } from '../src/db.js';
import { refuseProduction } from './support.js';

refuseProduction('the transaction retry test');

const schema = `kaleido_retry_test_${randomBytes(4).toString('hex')}`;
let tableCount = 0;

before(() => pool.query(`CREATE SCHEMA ${schema}`));
after(async () => {
  await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await pool.end();
});

test('a serialization failure rolls the attempt back and runs the transaction again', async () => {
  const table = await scratchTable();
  let attempts = 0;

  const result = await withTransaction(async (client) => {
    attempts++;
    await client.query(`INSERT INTO ${table} (n) VALUES ($1)`, [attempts]);
    if (attempts === 1) await raise(client, 'serialization_failure');
    return 'committed';
  });

  assert.equal(result, 'committed');
  assert.equal(attempts, 2, 'one failed attempt, one retry');
  assert.deepEqual(await valuesIn(table), [2], "the first attempt's row was rolled back");
});

test('two serializable transactions in a write-skew race: Postgres aborts one, and its retry sees the other', async () => {
  const table = await scratchTable();
  const bothHaveRead = barrier(2);
  let attempts = 0;

  // Each one counts the rows and adds the next number. Run one after the
  // other, that gives 1 then 2. Run together, both would count 0 and add 1,
  // which SERIALIZABLE forbids by aborting one of them with 40001.
  async function addNextNumber() {
    let mine = 0;
    await withTransaction(async (client) => {
      attempts++;
      mine++;
      await client.query('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE');
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
      // The first attempts wait for each other, so both read before either writes.
      if (mine === 1) await bothHaveRead();
      await client.query(`INSERT INTO ${table} (n) VALUES ($1)`, [rows[0].n + 1]);
    });
  }

  await Promise.all([addNextNumber(), addNextNumber()]);

  assert.deepEqual(await valuesIn(table), [1, 2], 'the same result as running them one after the other');
  assert.ok(attempts >= 3, `at least one transaction was retried (${attempts} attempts for 2 transactions)`);
});

test('a deadlock that keeps happening is retried a fixed number of times, then thrown', async () => {
  let attempts = 0;

  await assert.rejects(
    withTransaction(async (client) => {
      attempts++;
      await raise(client, 'deadlock_detected');
    }),
    { code: '40P01' },
  );

  assert.equal(attempts, TRANSACTION_RETRY.maxRetries + 1);
});

test('other errors are thrown at once, without a retry', async () => {
  let attempts = 0;

  await assert.rejects(
    withTransaction(async (client) => {
      attempts++;
      await raise(client, 'unique_violation');
    }),
    { code: '23505' },
  );

  assert.equal(attempts, 1);
});

// ---------------------------------------------------------------- helpers

async function scratchTable() {
  const table = `${schema}.t${++tableCount}`;
  await pool.query(`CREATE TABLE ${table} (n int NOT NULL)`);
  return table;
}

async function valuesIn(table) {
  const { rows } = await pool.query(`SELECT n FROM ${table} ORDER BY n`);
  return rows.map((row) => row.n);
}

// Makes Postgres raise an error with the SQLSTATE of the given condition name.
function raise(client, condition) {
  return client.query(`DO $$ BEGIN RAISE EXCEPTION 'raised by the test' USING ERRCODE = '${condition}'; END $$`);
}

// Returns a function that resolves for every caller once `parties` callers are waiting.
function barrier(parties) {
  let waiting = 0;
  let open;
  const opened = new Promise((resolve) => {
    open = resolve;
  });
  return () => {
    if (++waiting === parties) open();
    return opened;
  };
}
