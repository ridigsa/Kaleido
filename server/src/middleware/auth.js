import { query } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { verifyAccessToken } from '../auth/tokens.js';
import { PERMISSIONS, ROLES, roleHasPermission } from '../auth/permissions.js';

/**
 * Requires a valid bearer token and loads the user it belongs to into
 * req.user. The role is read from the database, not trusted from the token,
 * so deactivating a user, changing their role or bumping token_version
 * takes effect on their very next request.
 */
export async function authenticate(req, res, next) {
  const [scheme, token] = (req.get('authorization') ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw new HttpError(401, 'Sign in to continue', { code: 'unauthenticated' });
  }

  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch {
    throw new HttpError(401, 'Your session is invalid or has expired', { code: 'invalid_token' });
  }

  const { rows } = await query(
    `SELECT id, email, full_name, role, org_name, is_active, token_version
       FROM users WHERE id = $1`,
    [claims.sub],
  );
  const user = rows[0];
  if (!user || !user.is_active || user.token_version !== claims.tv) {
    throw new HttpError(401, 'Your session is no longer valid', { code: 'session_revoked' });
  }

  req.user = user;
  next();
}

/** Allows the request only if req.user has one of the given roles. Use after authenticate. */
export function requireRole(...roles) {
  for (const role of roles) {
    if (!ROLES.includes(role)) throw new Error(`requireRole: unknown role "${role}"`);
  }
  return function roleGuard(req, res, next) {
    if (!req.user) throw new HttpError(401, 'Sign in to continue', { code: 'unauthenticated' });
    if (!roles.includes(req.user.role)) {
      throw new HttpError(403, 'Your role is not allowed to do this', { code: 'forbidden' });
    }
    next();
  };
}

/** Allows the request only if req.user's role holds the permission. Use after authenticate. */
export function requirePermission(permission) {
  if (!(permission in PERMISSIONS)) throw new Error(`requirePermission: unknown permission "${permission}"`);
  return function permissionGuard(req, res, next) {
    if (!req.user) throw new HttpError(401, 'Sign in to continue', { code: 'unauthenticated' });
    if (!roleHasPermission(req.user.role, permission)) {
      throw new HttpError(403, 'Your role is not allowed to do this', { code: 'forbidden' });
    }
    next();
  };
}
