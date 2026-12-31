import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { query } from './db.js';
import { logger } from './lib/logger.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './modules/admin/routes.js';
import { announcementsRouter } from './modules/announcements/routes.js';
import { notificationsRouter } from './modules/notifications/routes.js';
import { walletRouter } from './routes/wallet.js';
import { roomsRouter } from './routes/rooms.js';
import { bookingsRouter } from './routes/bookings.js';
import { couponsRouter } from './modules/coupons/routes.js';
import { checkInsRouter, eventsRouter, passesRouter } from './modules/events/routes.js';
import { stallRouter, stallsRouter } from './modules/stalls/routes.js';
import { errorHandler, notFound } from './middleware/error.js';
import { requestId } from './middleware/request-id.js';
import { logRequests, rememberMountPath } from './middleware/request-log.js';

const API_ROUTERS = [
  ['/api/auth', authRouter],
  ['/api/admin', adminRouter],
  ['/api/announcements', announcementsRouter],
  ['/api/notifications', notificationsRouter],
  ['/api/wallet', walletRouter],
  ['/api/coupons', couponsRouter],
  ['/api/rooms', roomsRouter],
  ['/api/bookings', bookingsRouter],
  ['/api/events', eventsRouter],
  ['/api/passes', passesRouter],
  ['/api/check-ins', checkInsRouter],
  ['/api/stall', stallRouter],
  ['/api/stalls', stallsRouter],
];

/** Builds the API. Tests pass their own `logger` to read what it logs. */
export function createApp({ logger: appLogger = logger } = {}) {
  const app = express();

  app.set('trust proxy', config.trustProxy);
  // First, so every response, even a failure in the middleware below, has an id and a log line.
  app.use(requestId(appLogger));
  app.use(logRequests);
  app.use(helmet());
  // The browser may read the id from a response, so an error shown to a user can be traced.
  app.use(cors({ origin: config.clientOrigin, exposedHeaders: ['X-Request-Id'] }));
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter);
  app.get('/api/health', async (req, res) => {
    await query('SELECT 1');
    res.json({ ok: true, time: new Date().toISOString() });
  });

  for (const [path, router] of API_ROUTERS) app.use(path, rememberMountPath, router);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
