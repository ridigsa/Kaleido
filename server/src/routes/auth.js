import { Router } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { pool, query } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError, parseOr400 } from '../lib/errors.js';
import { publicUser } from '../lib/users.js';
import { getDummyHash, verifyPassword } from '../auth/passwords.js';
import { signAccessToken } from '../auth/tokens.js';
import { permissionsFor } from '../auth/permissions.js';
import { authenticate } from '../middleware/auth.js';

export const authRouter = Router();

const loginBody = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(200),
});

// Counts failed attempts per (IP, email). A whole campus shares a few NAT
// IPs, so limiting by IP alone would lock out everyone during the rush.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email ?? '').toLowerCase()}`,
  handler: (req, res) => {
    res.status(429).json({
      error: { code: 'too_many_attempts', message: 'Too many failed sign-in attempts. Try again in a few minutes.' },
    });
  },
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = parseOr400(loginBody, req.body);

  const { rows } = await query(
    `SELECT id, email, full_name, role, org_name, is_active, token_version, password_hash
       FROM users WHERE email = $1`,
    [email],
  );
  const user = rows[0];
  const passwordOk = await verifyPassword(password, user?.password_hash ?? (await getDummyHash()));

  if (!user || !passwordOk || !user.is_active) {
    await audit(pool, {
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: user?.id,
      details: { email, reason: !user ? 'unknown_email' : !passwordOk ? 'bad_password' : 'inactive' },
      req,
    });
    throw new HttpError(401, 'Email or password is incorrect', { code: 'invalid_credentials' });
  }

  await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  await audit(pool, { actor: user, action: 'auth.login', entityType: 'user', entityId: user.id, req });

  res.json({
    token: signAccessToken(user),
    user: publicUser(user),
    permissions: permissionsFor(user.role),
  });
});

authRouter.get('/me', authenticate, (req, res) => {
  res.json({ user: publicUser(req.user), permissions: permissionsFor(req.user.role) });
});

// Revokes every token issued to this user, on every device.
authRouter.post('/logout-all', authenticate, async (req, res) => {
  await query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.user.id]);
  await audit(pool, { actor: req.user, action: 'auth.logout_all', entityType: 'user', entityId: req.user.id, req });
  res.status(204).end();
});
