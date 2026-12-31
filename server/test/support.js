// Shared setup for the tests in this folder: run the real API in-process on a
// free local port, and create throwaway accounts and rooms to test with.
// Test accounts have emails ending in @race.kaleido.test. Everything goes to
// the test database (test/database.js), which npm test rebuilds before each run.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/passwords.js';
import { signAccessToken } from '../src/auth/tokens.js';
import { pool } from '../src/db.js';
import { logger } from '../src/lib/logger.js';
import { databaseName, isTestDatabase } from './database.js';

export { pool };

// Nothing a test writes may reach the database the app and the demo use.
if (!isTestDatabase(process.env.DATABASE_URL)) {
  const name = process.env.DATABASE_URL ? databaseName(process.env.DATABASE_URL) : 'none';
  console.error(
    `The tests write data, so they run only against a test database (its name ends in _test), not "${name}". ` +
      'Run them with npm test in server/ (add a file to run just that one), which builds the test database first.',
  );
  process.exit(1);
}

// The API logs a line per request; across hundreds of test requests that
// would bury the test report. Set LOG_LEVEL to see the logs.
if (!process.env.LOG_LEVEL) logger.level = 'silent';

/** The tests write accounts, payments and bookings, so never against production. */
export function refuseProduction(name) {
  if (process.env.NODE_ENV === 'production') {
    console.error(`Refusing to run ${name} while NODE_ENV=production: it writes test data.`);
    process.exit(1);
  }
}

/**
 * Starts createApp() on 127.0.0.1 with a free port, with `options.logger` if
 * given. Returns api(path, options) for real HTTP calls ({ status, body,
 * headers } back), the server's `origin` for paths outside /api, and close()
 * to stop the server and the database pool. `body` is sent as JSON; `raw` is a
 * Buffer sent as it is, with the Content-Type given in `headers`. JSON
 * responses come back parsed, anything else as a Buffer.
 */
export async function startApi({ logger: appLogger } = {}) {
  const server = createApp({ logger: appLogger }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const baseUrl = `${origin}/api`;

  async function api(path, { token, body, raw, method = body || raw ? 'POST' : 'GET', headers = {} } = {}) {
    const res = await fetch(baseUrl + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(raw ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: raw ?? (body && JSON.stringify(body)),
    });
    return { status: res.status, body: await readBody(res), headers: res.headers };
  }

  async function readBody(res) {
    if (res.status === 204 || res.status === 304) return null;
    if (res.headers.get('content-type')?.includes('application/json')) return res.json();
    return Buffer.from(await res.arrayBuffer());
  }

  async function close() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }

  return { api, origin, close };
}

// One hash for every test account. Nobody knows the password: tests sign
// access tokens directly instead of logging in.
let passwordHash;

/**
 * Inserts a user with the given role and returns { id, email, token }. Clubs
 * default to org_type club. Pass options.password to sign in with it later,
 * and options.mustChangePassword to start the account with that flag on.
 */
export async function createUser(role, fullName, orgName = null, options = {}) {
  const { orgType = role === 'club' ? 'club' : null, mustChangePassword = false, password } = options;
  passwordHash ??= hashPassword(randomUUID());
  const email = `${role}-${randomUUID()}@race.kaleido.test`;
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, full_name, role, org_name, org_type, must_change_password)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, role, token_version`,
    [
      email,
      password === undefined ? await passwordHash : await hashPassword(password),
      fullName,
      role,
      orgName,
      orgType,
      mustChangePassword,
    ],
  );
  return { id: rows[0].id, email, token: signAccessToken(rows[0]) };
}

/** Inserts a room with a unique name and returns its id. */
export async function createRoom(label, capacity = 500) {
  const { rows } = await pool.query(
    `INSERT INTO rooms (name, kind, capacity) VALUES ($1, 'auditorium', $2) RETURNING id`,
    [`${label} ${randomUUID().slice(0, 8)}`, capacity],
  );
  return rows[0].id;
}

/**
 * An event the club asked to host and an admin approved, made through the
 * API, so the club can book rooms for it. `fields` go into the request
 * (feePaise, studentPasses, ...). Returns the event id.
 */
export async function approvedEvent(api, { club, admin, fields = {} }) {
  const request = await api('/events', {
    token: club.token,
    body: { title: `Test Event ${randomUUID().slice(0, 8)}`, ...fields },
  });
  if (request.status !== 201) throw new Error(`event request failed: ${JSON.stringify(request.body)}`);
  const review = await api(`/events/${request.body.id}/review`, {
    token: admin.token,
    body: { decision: 'approve' },
  });
  if (review.status !== 200) throw new Error(`event approval failed: ${JSON.stringify(review.body)}`);
  return request.body.id;
}
