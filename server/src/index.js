import { createApp } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';
import { logger } from './lib/logger.js';
import { createShutdown } from './lib/shutdown.js';

const app = createApp();

const server = app.listen(config.port, (err) => {
  if (err) throw err;
  logger.info({ url: `http://localhost:${config.port}` }, 'Kaleido API listening');
});

const shutdown = createShutdown({ server, pool, log: logger });

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    shutdown(signal).then(
      (clean) => process.exit(clean ? 0 : 1),
      (err) => {
        logger.error({ err }, 'shutdown failed');
        process.exit(1);
      },
    );
  });
}
