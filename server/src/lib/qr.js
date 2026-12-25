import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from './errors.js';

// The text inside a payment QR:
//
//   KLD1.<nonce>.<expiry>.<signature>
//
//   KLD1       format version, so a new format or key can run beside this one
//   nonce      16 random bytes, base64url (22 chars); names the qr_tokens row
//   expiry     unix seconds; lets a scanner show "expired" without a network call
//   signature  HMAC-SHA256 over everything before it, base64url (43 chars)
//
// About 80 characters, small enough for a QR that phone cameras read quickly.
// The database keeps only sha256(nonce), and the signing key lives only in
// the server's environment.
const VERSION = 'KLD1';
const FORMAT = /^KLD1\.([A-Za-z0-9_-]{22})\.(\d{10})\.([A-Za-z0-9_-]{43})$/;

// QR_SECRET when it is set. Otherwise a key derived from JWT_SECRET for this
// purpose only, so a QR signature can never stand in for a login token.
const signingKey = config.qr.secret
  ? Buffer.from(config.qr.secret, 'utf8')
  : Buffer.from(hkdfSync('sha256', config.jwt.secret, 'kaleido', 'qr-token-signing-v1', 32));

function sign(body) {
  return createHmac('sha256', signingKey).update(body).digest('base64url');
}

export function hashNonce(nonce) {
  return createHash('sha256').update(nonce).digest();
}

/** A fresh nonce: the hash goes in the database, the nonce goes in the QR. */
export function newNonce() {
  const nonce = randomBytes(16).toString('base64url');
  return { nonce, nonceHash: hashNonce(nonce) };
}

/** The signed QR text for a nonce and its expiry (unix seconds). */
export function signQr(nonce, expiresAtUnix) {
  const body = `${VERSION}.${nonce}.${expiresAtUnix}`;
  return `${body}.${sign(body)}`;
}

/**
 * Checks a scanned QR's format and signature and returns the nonce hash to
 * look up. A forged, edited or truncated QR fails here, before the database
 * is asked anything. Expiry and single use are decided by the database, on
 * its own clock, when the token row is read or claimed.
 */
export function readQr(payload) {
  const match = typeof payload === 'string' ? FORMAT.exec(payload.trim()) : null;
  if (!match) throw invalidQr();

  const [, nonce, expiry, signature] = match;
  const expected = Buffer.from(sign(`${VERSION}.${nonce}.${expiry}`));
  // Both are exactly 43 ASCII characters, which timingSafeEqual requires.
  if (!timingSafeEqual(expected, Buffer.from(signature))) throw invalidQr();

  return { nonceHash: hashNonce(nonce), expiresAt: new Date(Number(expiry) * 1000) };
}

export function invalidQr() {
  return new HttpError(400, 'This is not a valid Kaleido payment QR', { code: 'qr_invalid' });
}
