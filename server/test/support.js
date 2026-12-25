// Shared setup for the tests in this folder: run the real API in-process on a
// free local port, and create throwaway accounts and rooms to test with.
// Test accounts have emails ending in @race.kaleido.test; npm run db:reset
// removes them along with everything else.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/passwords.js';
import { signAccessToken } from '../src/auth/tokens.js';
import { pool } from '../src/db.js';

export { pool };

/** The tests write accounts, payments and bookings, so never against production. */
export function refuseProduction(name) {
  if (process.env.NODE_ENV === 'production') {
    console.error(`Refusing to run ${name} while NODE_ENV=production: it writes test data.`);
    process.exit(1);
  }
}

/**
 * Starts createApp() on 127.0.0.1 with a free port. Returns api(path, options)
 * for real HTTP calls ({ status, body } back) and close() to stop the server
 * and the database pool.
 */
export async function startApi() {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  async function api(path, { token, body, headers = {} } = {}) {
    const res = await fetch(baseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  async function close() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }

  return { api, close };
}

// One hash for every test account. Nobody knows the password: tests sign
// access tokens directly instead of logging in.
let passwordHash;

/** Inserts a user with the given role and returns { id, token }. */
export async function createUser(role, fullName, orgName = null) {
  passwordHash ??= hashPassword(randomUUID());
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, full_name, role, org_name)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, role, token_version`,
    [`${role}-${randomUUID()}@race.kaleido.test`, await passwordHash, fullName, role, orgName],
  );
  return { id: rows[0].id, token: signAccessToken(rows[0]) };
}

/** Inserts a room with a unique name and returns its id. */
export async function createRoom(label, capacity = 500) {
  const { rows } = await pool.query(
    `INSERT INTO rooms (name, kind, capacity) VALUES ($1, 'auditorium', $2) RETURNING id`,
    [`${label} ${randomUUID().slice(0, 8)}`, capacity],
  );
  return rows[0].id;
}
