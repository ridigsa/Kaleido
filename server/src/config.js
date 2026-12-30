const env = process.env;

function required(name) {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing ${name}. Copy server/.env.example to server/.env and fill it in.`);
  }
  return value;
}

const isProduction = env.NODE_ENV === 'production';

export const config = Object.freeze({
  isProduction,
  port: Number(env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL'),
  pgPoolMax: Number(env.PG_POOL_MAX ?? 20),
  clientOrigin: env.CLIENT_ORIGIN ?? 'http://localhost:5173',
  trustProxy: Number(env.TRUST_PROXY ?? 0),
  logLevel: env.LOG_LEVEL ?? 'info',
  jwt: Object.freeze({
    secret: required('JWT_SECRET'),
    expiresIn: env.JWT_EXPIRES_IN ?? '8h',
    issuer: 'kaleido',
    audience: 'kaleido-api',
  }),
  qr: Object.freeze({
    // Signs the QR codes shown at stalls. Optional in development (a separate
    // key is then derived from JWT_SECRET); required in production.
    secret: env.QR_SECRET || null,
    ttlSeconds: Number(env.QR_TTL_SECONDS ?? 120),
  }),
});

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];
if (!LOG_LEVELS.includes(config.logLevel)) {
  throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}.`);
}

if (config.jwt.secret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long.');
}
if (isProduction && /change-me/i.test(config.jwt.secret)) {
  throw new Error('JWT_SECRET still holds the example value. Set a real secret before running in production.');
}

if (config.qr.secret !== null && config.qr.secret.length < 32) {
  throw new Error('QR_SECRET must be at least 32 characters long.');
}
if (isProduction && (config.qr.secret === null || /change-me/i.test(config.qr.secret))) {
  throw new Error('Set QR_SECRET to its own long random value before running in production.');
}
if (!Number.isInteger(config.qr.ttlSeconds) || config.qr.ttlSeconds < 30 || config.qr.ttlSeconds > 600) {
  throw new Error('QR_TTL_SECONDS must be a whole number from 30 to 600.');
}
