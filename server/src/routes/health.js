import { Router } from 'express';
import { pingDatabase } from '../db.js';
import { HttpError } from '../lib/errors.js';

const READY_TIMEOUT_MS = 2_000;

export const healthRouter = Router();

// Liveness: the process is up and answering HTTP. It does not touch the
// database, so a database outage does not get a working API restarted.
healthRouter.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Readiness: this instance can do real work, which needs the database. A
// load balancer sends traffic here only while this says yes.
healthRouter.get('/ready', async (req, res) => {
  try {
    await pingDatabase(READY_TIMEOUT_MS);
  } catch (err) {
    throw new HttpError(503, 'The database is not reachable', { code: 'not_ready', cause: err });
  }
  res.json({ status: 'ready' });
});
