import pg from 'pg';
import { config } from './config.js';

// bigint columns (paise, identity ids) come back as JS numbers instead of
// strings. 2^53 paise is far beyond anything a fest will hold.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.pgPoolMax,
});

pool.on('error', (err) => {
  console.error('Postgres pool error on an idle client:', err.message);
});

export function query(text, params) {
  return pool.query(text, params);
}

/**
 * Runs fn(client) inside BEGIN/COMMIT on one pooled connection, rolling back
 * if fn throws. Deferred constraints (balanced ledger) are checked at COMMIT.
 */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
