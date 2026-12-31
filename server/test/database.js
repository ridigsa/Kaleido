// The tests write accounts, payments, bookings and announcements, so they get
// a database of their own and never touch the one the app and the demo use.
// It sits on the same Postgres server: DATABASE_URL with "_test" added to the
// database's name (kaleido becomes kaleido_test), or TEST_DATABASE_URL when
// that is set. scripts/test.js rebuilds it from db/migrations before each run.
import pg from 'pg';
import { migrate } from '../scripts/migrate.js';

const SAFE_NAME = /^[a-z0-9_]+$/;

/** The test database's URL. */
export function testDatabaseUrl(env = process.env) {
  if (env.TEST_DATABASE_URL) return env.TEST_DATABASE_URL;
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set: copy server/.env.example to server/.env');
  const url = new URL(env.DATABASE_URL);
  url.pathname = `/${databaseName(env.DATABASE_URL)}_test`;
  return url.toString();
}

/** The name of the database a URL points at. */
export function databaseName(url) {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

/** Only a database whose name ends in _test may be written by the tests. */
export function isTestDatabase(url) {
  return Boolean(url) && databaseName(url).endsWith('_test');
}

/**
 * Drops the test database if it exists, creates it again and applies every
 * migration, so each run starts from an empty, current schema. Anything still
 * connected to it (an earlier run that was stopped) is disconnected.
 */
export async function rebuildTestDatabase(url, { log = () => {} } = {}) {
  const name = databaseName(url);
  if (!isTestDatabase(url) || !SAFE_NAME.test(name)) {
    throw new Error(
      `Refusing to rebuild "${name}": the test database's name ends in _test and has only a-z, 0-9 and _`,
    );
  }

  // DROP and CREATE DATABASE have to be sent from another database on the server.
  const maintenance = new URL(url);
  maintenance.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: maintenance.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await migrate(client, { log });
  } finally {
    await client.end();
  }
}
