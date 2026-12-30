import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { log } from './lib/request-context.js';

// bigint columns (paise, identity ids) come back as JS numbers instead of
// strings. 2^53 paise is far beyond anything a fest will hold.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.pgPoolMax,
});

pool.on('error', (err) => {
  logger.error({ err }, 'Postgres pool error on an idle client');
});

export function query(text, params) {
  return pool.query(text, params);
}

/** Resolves once the database answers a trivial query; rejects if that takes longer than timeoutMs. */
export function pingDatabase(timeoutMs) {
  let timer;
  const tooSlow = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`The database did not answer within ${timeoutMs} ms`)), timeoutMs);
  });
  return Promise.race([pool.query('SELECT 1'), tooSlow]).finally(() => clearTimeout(timer));
}

// Postgres aborts a transaction with one of these when another transaction
// got in its way. The same work usually succeeds when run again.
const RETRYABLE_CODES = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
]);

// Up to 3 more attempts after the first, waiting about 20, 40 and 80 ms.
export const TRANSACTION_RETRY = Object.freeze({ maxRetries: 3, baseDelayMs: 20 });

/**
 * Runs fn(client) inside BEGIN/COMMIT on one pooled connection, rolling back
 * if fn throws. Deferred constraints (balanced ledger) are checked at COMMIT.
 *
 * If Postgres aborts the transaction with a serialization failure or a
 * deadlock, at any statement or at COMMIT, the whole transaction runs again
 * after a short random wait, up to TRANSACTION_RETRY.maxRetries times; after
 * that the error is thrown. So fn may run more than once and must only do
 * database work through `client`: anything else (sending a message, calling
 * another service) belongs after withTransaction returns.
 */
export async function withTransaction(fn) {
  for (let retry = 0; ; retry++) {
    try {
      return await runInTransaction(fn);
    } catch (err) {
      if (!RETRYABLE_CODES.has(err.code) || retry >= TRANSACTION_RETRY.maxRetries) throw err;
      const delayMs = retryDelayMs(retry);
      log().warn({ code: err.code, retry: retry + 1, delayMs: Math.round(delayMs) }, 'transaction aborted, retrying');
      await sleep(delayMs);
    }
  }
}

async function runInTransaction(fn) {
  const client = await pool.connect();
  let rollbackError;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch((failure) => {
      rollbackError = failure;
    });
    throw err;
  } finally {
    // A connection that could not roll back is in an unknown state, so it is
    // closed instead of being handed to the next request.
    client.release(rollbackError);
  }
}

// Each wait is picked at random between half and all of 20, 40, 80 ms, so two
// transactions that collided do not retry in step and collide again.
function retryDelayMs(retry) {
  const ceiling = TRANSACTION_RETRY.baseDelayMs * 2 ** retry;
  return ceiling / 2 + Math.random() * (ceiling / 2);
}
