import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { config } from '../../config.js';

// The text inside a pass QR:
//
//   KLP1.<pass id>.<version>.<expiry>.<nonce>.<signature>
//
//   KLP1       format version
//   pass id    the passes row (UUID)
//   version    goes up by one on every reissue; an older QR names an old version
//   expiry     unix seconds, the end of the slot the pass is for
//   nonce      32 hex digits, replaced on every reissue
//   signature  HMAC-SHA256 over everything before it, base64url (43 chars)
//
// Nothing here is secret except the signature key, which lives only in the
// server's environment. The token is rebuilt from the passes row each time
// the holder opens the pass, so the same pass version always shows the same
// QR and nothing extra needs storing.
const PREFIX = 'KLP1';
const FORMAT =
  /^KLP1\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([1-9]\d{0,8})\.(\d{10})\.([0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/;

// Derived for passes only, so a pass signature can never stand in for a
// payment QR or a login token, even though all three keys come from the
// same configured secrets.
const signingKey = Buffer.from(
  hkdfSync('sha256', config.qr.secret ?? config.jwt.secret, 'kaleido', 'pass-token-signing-v1', 32),
);

function sign(body) {
  return createHmac('sha256', signingKey).update(body).digest('base64url');
}

/** The signed QR text for one version of a pass. */
export function signPassToken({ passId, version, nonce, expiresAt }) {
  const expiry = Math.floor(expiresAt.getTime() / 1000);
  const body = `${PREFIX}.${passId}.${version}.${expiry}.${nonce}`;
  return `${body}.${sign(body)}`;
}

/**
 * Checks a scanned token's format and signature. Returns what it claims
 * ({ passId, version, nonce, expiresAt }), or null for anything forged,
 * edited or truncated. Whether that version is still the current one is
 * for the database to say.
 */
export function readPassToken(token) {
  const match = typeof token === 'string' ? FORMAT.exec(token.trim()) : null;
  if (!match) return null;

  const [, passId, version, expiry, nonce, signature] = match;
  const expected = Buffer.from(sign(`${PREFIX}.${passId}.${version}.${expiry}.${nonce}`));
  // Both are exactly 43 ASCII characters, which timingSafeEqual requires.
  if (!timingSafeEqual(expected, Buffer.from(signature))) return null;

  return { passId, version: Number(version), nonce, expiresAt: new Date(Number(expiry) * 1000) };
}

/** Compares a token's nonce with the stored one without leaking how much matched. */
export function sameNonce(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
