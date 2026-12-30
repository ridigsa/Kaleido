import pino from 'pino';
import { config } from '../config.js';

// Nothing logs request bodies, headers or URLs, which is where secrets
// travel. As a second guard, these keys are blanked wherever they appear in a
// logged object, at the top level or one level down.
const SECRET_KEYS = [
  'password',
  'currentPassword',
  'newPassword',
  'password_hash',
  'token',
  'payload',
  'authorization',
];

/**
 * Builds a logger that writes one JSON object per line. `destination` is any
 * stream with write(); by default stdout. The API uses the shared `logger`
 * below; tests build their own to read what was logged.
 */
export function createLogger(destination, { level = config.logLevel } = {}) {
  return pino(
    {
      level,
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
      redact: { paths: SECRET_KEYS.flatMap((key) => [key, `*.${key}`]), censor: '[redacted]' },
      // Keeps an error's cause as a nested object with its own fields (the
      // Postgres code and constraint), not just its message.
      serializers: { err: pino.stdSerializers.errWithCause },
    },
    destination,
  );
}

export const logger = createLogger();
