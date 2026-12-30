import { Router } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { pool, query, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError, parseOr400 } from '../lib/errors.js';
import { publicUser } from '../lib/users.js';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/passwords.js';
import { signAccessToken } from '../auth/tokens.js';
import { permissionsFor } from '../auth/permissions.js';
import { authenticateBeforePasswordChange } from '../middleware/auth.js';

export const authRouter = Router();

const loginBody = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(1).max(200),
});

export const PASSWORD_RULES = Object.freeze({ minLength: 10, maxLength: 200 });

const changePasswordBody = z
  .object({
    currentPassword: z.string().min(1).max(PASSWORD_RULES.maxLength),
    newPassword: z
      .string()
      .min(PASSWORD_RULES.minLength, `Use at least ${PASSWORD_RULES.minLength} characters`)
      .max(PASSWORD_RULES.maxLength),
  })
  .refine((body) => body.newPassword !== body.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password different from the current one',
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
  handler: (req, res, next) => {
    next(
      new HttpError(429, 'Too many failed sign-in attempts. Try again in a few minutes.', {
        code: 'too_many_attempts',
      }),
    );
  },
});

// Counts wrong current passwords per account, so a stolen session can't be
// used to guess the password at full speed.
const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `password-change|${req.user.id}`,
  handler: (req, res, next) => {
    next(new HttpError(429, 'Too many wrong passwords. Try again in a few minutes.', { code: 'too_many_attempts' }));
  },
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = parseOr400(loginBody, req.body);

  const { rows } = await query(
    `SELECT id, email, full_name, role, org_name, org_type, student_id, faculty_adviser, is_active, token_version,
            must_change_password, password_hash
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

authRouter.get('/me', authenticateBeforePasswordChange, (req, res) => {
  res.json({ user: publicUser(req.user), permissions: permissionsFor(req.user.role) });
});

// Revokes every token issued to this user, on every device.
authRouter.post('/logout-all', authenticateBeforePasswordChange, async (req, res) => {
  await query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.user.id]);
  await audit(pool, { actor: req.user, action: 'auth.logout_all', entityType: 'user', entityId: req.user.id, req });
  res.status(204).end();
});

// Replaces the password, clears must_change_password and signs out every
// other session (token_version + 1). Returns a fresh token for this device.
authRouter.post('/change-password', authenticateBeforePasswordChange, passwordChangeLimiter, async (req, res) => {
  const { currentPassword, newPassword } = parseOr400(changePasswordBody, req.body);

  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await verifyPassword(currentPassword, rows[0].password_hash))) {
    await audit(pool, {
      actor: req.user,
      action: 'auth.password_change_failed',
      entityType: 'user',
      entityId: req.user.id,
      details: { reason: 'wrong_current_password' },
      req,
    });
    throw new HttpError(400, 'Your current password is not correct', { code: 'wrong_current_password' });
  }

  // Hashing is slow on purpose, so it happens before the transaction opens.
  const passwordHash = await hashPassword(newPassword);
  const user = await withTransaction(async (client) => {
    const { rows: updated } = await client.query(
      `UPDATE users
          SET password_hash = $2, must_change_password = false, token_version = token_version + 1
        WHERE id = $1
        RETURNING id, email, full_name, role, org_name, org_type, student_id, faculty_adviser, token_version,
                  must_change_password`,
      [req.user.id, passwordHash],
    );
    await audit(client, {
      actor: req.user,
      action: 'auth.password_change',
      entityType: 'user',
      entityId: req.user.id,
      details: { wasRequired: req.user.must_change_password },
      req,
    });
    return updated[0];
  });

  res.json({ token: signAccessToken(user), user: publicUser(user), permissions: permissionsFor(user.role) });
});
