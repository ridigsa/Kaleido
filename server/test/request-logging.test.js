// Request ids, the request log and the error log.
//
//   node --env-file-if-exists=.env --test test/request-logging.test.js
//
// The API runs in-process with a logger that keeps every line in memory, so
// the tests can read exactly what would have gone to stdout.

import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { createLogger } from '../src/lib/logger.js';
import { errorHandler, notFound } from '../src/middleware/error.js';
import { requestId } from '../src/middleware/request-id.js';
import { logRequests } from '../src/middleware/request-log.js';
import { createRoom, createUser, refuseProduction, startApi } from './support.js';

refuseProduction('the request logging test');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let api;
let origin;
let closeApi;
const log = memoryLog();

before(async () => {
  ({ api, origin, close: closeApi } = await startApi({ logger: log.logger }));
});
after(() => closeApi());

describe('request ids', () => {
  test('every response carries an id; a short, plain incoming id is kept', async () => {
    const generated = await fetch(`${origin}/health`);
    assert.match(generated.headers.get('x-request-id'), UUID);

    const kept = await fetch(`${origin}/health`, { headers: { 'X-Request-Id': 'edge-7f3a.9:2' } });
    assert.equal(kept.headers.get('x-request-id'), 'edge-7f3a.9:2');
  });

  test('an incoming id with markup or of excessive length is replaced', async () => {
    for (const unsafe of ['<script>alert(1)</script>', 'two words', 'x'.repeat(129)]) {
      const res = await fetch(`${origin}/health`, { headers: { 'X-Request-Id': unsafe } });
      assert.match(res.headers.get('x-request-id'), UUID, `replaced ${unsafe.slice(0, 20)}`);
    }
  });

  test('an error body names the same id as the response header', async () => {
    const missing = await api('/no-such-route');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.requestId, missing.headers.get('x-request-id'));

    const unauthenticated = await api('/wallet', { token: 'not-a-token' });
    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticated.body.error.requestId, unauthenticated.headers.get('x-request-id'));
  });
});

describe('the request log', () => {
  test('one line per request: who, the route pattern, the status and the time taken', async () => {
    const club = await createUser('club', 'Logging Test Club Lead', 'Logging Club');
    const roomId = await createRoom('Logging Test Room');

    const ok = await api(`/rooms/${roomId}/schedule`, { token: club.token });
    assert.equal(ok.status, 200);
    const line = await requestLine(ok);
    assert.equal(line.level, 'info');
    assert.equal(line.userId, club.id);
    assert.equal(line.role, 'club');
    assert.equal(line.method, 'GET');
    assert.equal(line.route, '/api/rooms/:id/schedule', 'the pattern, not the URL with the id in it');
    assert.equal(line.status, 200);
    assert.equal(typeof line.durationMs, 'number');
    assert.match(line.time, /^\d{4}-\d\d-\d\dT/, 'ISO time');

    // Express forgets the router's prefix when an error leaves it; the route must still be whole.
    const failed = await api(`/bookings/${randomUUID()}`, { token: club.token });
    assert.equal(failed.status, 404);
    assert.equal((await requestLine(failed)).route, '/api/bookings/:id');
  });

  test('a refused request is logged once, at warn, with its code and the rule behind it', async () => {
    const admin = await createUser('admin', 'Logging Test Admin');
    const name = `Logging Test Hall ${randomUUID().slice(0, 8)}`;
    await api('/rooms', { token: admin.token, body: { name, capacity: 50 } });

    const duplicate = await api('/rooms', { token: admin.token, body: { name, capacity: 50 } });
    assert.equal(duplicate.status, 409);
    await requestLine(duplicate);

    const lines = log.linesFor(duplicate.headers.get('x-request-id'));
    const refused = lines.filter((line) => line.msg === 'request refused');
    assert.equal(refused.length, 1, 'logged exactly once');
    assert.equal(refused[0].level, 'warn');
    assert.equal(refused[0].code, 'room_name_taken');
    assert.equal(refused[0].userId, admin.id);
    assert.equal(refused[0].cause.code, '23505');
    assert.equal(refused[0].cause.constraint, 'rooms_name_key');
    assert.equal(lines.length, 2, 'the refusal and the request line, nothing else');
  });

  test('probe requests are logged at debug, so they stay out of the info log', async () => {
    const res = await fetch(`${origin}/health`);
    const line = await requestLine(res);
    assert.equal(line.route, '/health');
    assert.equal(line.level, 'debug');
  });
});

describe('the error log', () => {
  let server;
  let failingApi;

  before(async () => {
    // The real middleware around two routes that fail the way a bug or a
    // database under load would, which the API itself cannot be made to do.
    const app = express();
    app.use(requestId(log.logger));
    app.use(logRequests);
    app.get('/bug', () => {
      const reset = Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
      throw new Error('Could not read the wallet', { cause: reset });
    });
    app.get('/busy', () => {
      throw Object.assign(new Error('could not serialize access due to concurrent update'), { code: '40001' });
    });
    app.use(notFound);
    app.use(errorHandler);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    failingApi = (path) => fetch(base + path);
  });
  after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });

  test('an unexpected error is logged once with its stack and cause; the client sees neither', async () => {
    const res = await failingApi('/bug');
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.deepEqual(body, {
      error: {
        code: 'internal',
        message: 'Something went wrong on our side',
        requestId: res.headers.get('x-request-id'),
      },
    });

    await requestLine(res);
    const failures = log.linesFor(res.headers.get('x-request-id')).filter((line) => line.msg === 'request failed');
    assert.equal(failures.length, 1, 'logged exactly once');
    assert.equal(failures[0].level, 'error');
    assert.equal(failures[0].err.cause.message, 'Could not read the wallet');
    assert.equal(failures[0].err.cause.cause.code, 'ECONNRESET', 'the whole chain of causes');
    assert.match(failures[0].err.cause.stack, /request-logging\.test\.js/);
  });

  test('a serialization failure that outlasts the retries is a 503 the client can retry', async () => {
    const res = await failingApi('/busy');
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.code, 'try_again');
  });
});

test('passwords, tokens, QR payloads and pass codes never reach the log', async () => {
  const password = `Pw-${randomUUID()}`;
  const student = await createUser('student', 'Logging Test Student', null, { password });
  const admin = await createUser('admin', 'Logging Test Gate Admin');
  const club = await createUser('club', 'Logging Test Club', 'Logging Club');
  const before = log.raw.length;

  const login = await api('/auth/login', { body: { email: student.email, password } });
  assert.equal(login.status, 200);
  const wrongPassword = `Wrong-${randomUUID()}`;
  assert.equal((await api('/auth/login', { body: { email: student.email, password: wrongPassword } })).status, 401);
  // The JSON parser quotes the first characters of a body it cannot read.
  const broken = await api('/auth/login', { raw: Buffer.from(password), headers: jsonType });
  assert.equal(broken.status, 400);

  const newPassword = `New-${randomUUID()}`;
  const change = await api('/auth/change-password', {
    token: login.body.token,
    body: { currentPassword: wrongPassword, newPassword },
  });
  assert.equal(change.status, 400);

  const payload = `KLC1.${randomBytes(24).toString('base64url')}`;
  const collect = await api(`/coupons/orders/${randomUUID()}/collect`, { token: student.token, body: { payload } });
  assert.ok(collect.status >= 400);

  const passToken = `KLP1.${randomBytes(24).toString('base64url')}`;
  const checkIn = await api('/check-ins', { token: admin.token, body: { token: passToken } });
  assert.ok(checkIn.status >= 400);

  const hex = randomBytes(5).toString('hex').toUpperCase();
  const passCode = `${hex.slice(0, 5)}-${hex.slice(5)}`;
  const lookup = await api(`/passes/lookup?code=${passCode}`, { token: club.token });
  assert.equal(lookup.status, 404);
  await requestLine(lookup);

  const written = log.raw.slice(before).join('');
  assert.ok(written.includes('request completed'), 'the requests were logged');
  for (const [what, secret] of Object.entries({
    password,
    'start of the password': password.slice(0, 8),
    wrongPassword,
    newPassword,
    'accessToken': login.body.token,
    'signedInToken': student.token,
    payload,
    passToken,
    passCode,
  })) {
    assert.ok(!written.includes(secret), `the ${what} is not in the log`);
  }
});

// ---------------------------------------------------------------- helpers

const jsonType = { 'Content-Type': 'application/json' };

// A logger like the API's, writing parsed lines to memory instead of stdout.
function memoryLog() {
  const raw = [];
  const lines = [];
  const logger = createLogger(
    {
      write(line) {
        raw.push(line);
        lines.push(JSON.parse(line));
      },
    },
    { level: 'debug' },
  );
  return { logger, raw, linesFor: (id) => lines.filter((line) => line.requestId === id) };
}

// The request line is written when the response ends, which can be just
// after the client has read it, so wait for it briefly.
async function requestLine(res) {
  const id = res.headers.get('x-request-id');
  for (let waited = 0; waited < 1_000; waited += 10) {
    const line = log.linesFor(id).find((entry) => entry.msg === 'request completed');
    if (line) return line;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`no request line for ${id}`);
}
