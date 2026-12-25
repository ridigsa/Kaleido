import jwt from 'jsonwebtoken';
import { config } from '../config.js';

const { secret, expiresIn, issuer, audience } = config.jwt;

export function signAccessToken(user) {
  return jwt.sign({ role: user.role, tv: user.token_version }, secret, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn,
    issuer,
    audience,
  });
}

/** Throws if the token is malformed, forged, expired or meant for another audience. */
export function verifyAccessToken(token) {
  return jwt.verify(token, secret, {
    algorithms: ['HS256'], // pinned, so a token cannot pick its own algorithm
    issuer,
    audience,
  });
}
