// Liveness and readiness probes, and the graceful shutdown.
//
//   node --env-file-if-exists=.env --test test/health-and-shutdown.test.js
//
// Shutdown is driven by calling it directly: Windows cannot deliver SIGTERM
// to a handler, and the order of events is the same either way.

import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { createLogger } from '../src/lib/logger.js';
import { createShutdown } from '../src/lib/shutdown.js';
import { pool, refuseProduction, startApi } from './support.js';

refuseProduction('the health and shutdown test');

describe('probes', () => {
  let origin;
  let closeApi;

  before(async () => {
    ({ origin, close: closeApi } = await startApi());
  });
  after(() => closeApi());

  test('/health says the process is up, /ready says the database answers', async () => {
    assert.deepEqual(await getJson(`${origin}/health`), { status: 200, body: { status: 'ok' } });
    assert.deepEqual(await getJson(`${origin}/ready`), { status: 200, body: { status: 'ready' } });
  });

  test('/api/health still answers as before', async () => {
    const { status, body } = await getJson(`${origin}/api/health`);
    assert.equal(status, 200);
    assert.equal(body.ok, true);
  });

  test('/ready is 503 when the database refuses or does not answer in time; /health stays 200', async () => {
    const realQuery = pool.query;
    try {
      pool.query = () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
      const refused = await getJson(`${origin}/ready`);
      assert.equal(refused.status, 503);
      assert.equal(refused.body.error.code, 'not_ready');

      pool.query = () => new Promise(() => {}); // never answers
      const startedAt = Date.now();
      const silent = await getJson(`${origin}/ready`);
      assert.equal(silent.status, 503);
      assert.ok(Date.now() - startedAt < 4_000, 'gave up after the 2 s limit');

      assert.equal((await getJson(`${origin}/health`)).status, 200, 'liveness does not depend on the database');
    } finally {
      pool.query = realQuery;
    }
  });
});

describe('graceful shutdown', () => {
  test('requests in flight finish, new connections are refused, and the pool closes last', async () => {
    const app = await slowApp();
    const shutdown = createShutdown({ server: app.server, pool: app.pool, log: quietLog });

    const inFlight = getJson(`${app.origin}/slow`);
    await app.started;

    const stopping = shutdown('SIGTERM');
    assert.equal(shutdown('SIGTERM'), stopping, 'a second signal changes nothing');
    await assert.rejects(newConnection(app.origin), { code: 'ECONNREFUSED' });
    assert.deepEqual(app.events, [], 'the pool is still open while a request runs');

    app.finishSlowRequest();
    const releasedAt = Date.now();
    assert.deepEqual(await inFlight, { status: 200, body: { finished: true } });
    assert.equal(await stopping, true, 'a clean stop');
    // Without the sweep, the now-idle keep-alive connection would hold the stop for seconds.
    assert.ok(Date.now() - releasedAt < 1_000, `stopped ${Date.now() - releasedAt} ms after the last response`);
    assert.deepEqual(app.events, ['response sent', 'pool closed']);
  });

  test('a request that outlasts the time limit has its connection closed, and the stop is reported as forced', async () => {
    const app = await slowApp();
    const shutdown = createShutdown({ server: app.server, pool: app.pool, log: quietLog, timeoutMs: 100 });

    const inFlight = getJson(`${app.origin}/slow`);
    await app.started;

    assert.equal(await shutdown('SIGTERM'), false, 'a forced stop');
    await assert.rejects(inFlight, 'its connection was closed');
    assert.deepEqual(app.events, ['pool closed']);
  });
});

// ---------------------------------------------------------------- helpers

const quietLog = createLogger(undefined, { level: 'silent' });

// A server with one route that answers only when told to, and a stand-in for
// the database pool that records when it is closed.
async function slowApp() {
  const events = [];
  let release;
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const released = new Promise((resolve) => {
    release = resolve;
  });

  const app = express();
  app.get('/slow', async (req, res) => {
    markStarted();
    await released;
    res.on('finish', () => events.push('response sent'));
    res.json({ finished: true });
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    events,
    started,
    finishSlowRequest: release,
    pool: { end: async () => events.push('pool closed') },
    origin: `http://127.0.0.1:${server.address().port}`,
  };
}

async function getJson(url) {
  const res = await fetch(url);
  return { status: res.status, body: await res.json() };
}

// Opens a brand-new TCP connection, never reusing a kept-alive one.
function newConnection(origin) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${origin}/slow`, { agent: false }, resolve);
    req.on('error', reject);
  });
}
