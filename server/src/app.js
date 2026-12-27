import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { query } from './db.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { walletRouter } from './routes/wallet.js';
import { qrRouter } from './routes/qr.js';
import { roomsRouter } from './routes/rooms.js';
import { bookingsRouter } from './routes/bookings.js';
import { checkInsRouter, eventsRouter, passesRouter } from './modules/events/routes.js';
import { errorHandler, notFound } from './middleware/error.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(cors({ origin: config.clientOrigin }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', async (req, res) => {
    await query('SELECT 1');
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/wallet', walletRouter);
  app.use('/api/qr', qrRouter);
  app.use('/api/rooms', roomsRouter);
  app.use('/api/bookings', bookingsRouter);
  app.use('/api/events', eventsRouter);
  app.use('/api/passes', passesRouter);
  app.use('/api/check-ins', checkInsRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
