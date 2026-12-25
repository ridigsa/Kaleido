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
  jwt: Object.freeze({
    secret: required('JWT_SECRET'),
    expiresIn: env.JWT_EXPIRES_IN ?? '8h',
    issuer: 'kaleido',
    audience: 'kaleido-api',
  }),
});

if (config.jwt.secret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters long.');
}
if (isProduction && /change-me/i.test(config.jwt.secret)) {
  throw new Error('JWT_SECRET still holds the example value. Set a real secret before running in production.');
}
