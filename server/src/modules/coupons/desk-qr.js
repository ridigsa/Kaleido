// The QR on the DoSM desk's screen. A student's phone scans it to prove they
// are standing at the desk, and their ordered coupon is handed over.
//
//   KLC1.<desk account id>.<expiry>.<signature>
//
// Unlike a payment QR it is not single use: a queue of people scan the same
// code. It lives for DESK_QR_TTL_SECONDS and the desk screen fetches a new one
// before then, so a photo of it sent to someone off campus is useless by the
// time it arrives. Its key is derived separately from the payment QR key, so
// neither can stand in for the other.
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { config } from '../../config.js';
import { HttpError } from '../../lib/errors.js';

export const DESK_QR_TTL_SECONDS = 30;

const VERSION = 'KLC1';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const FORMAT = new RegExp(`^KLC1\\.(${UUID})\\.(\\d{10})\\.([A-Za-z0-9_-]{43})$`);

const signingKey = Buffer.from(
  hkdfSync('sha256', config.qr.secret || config.jwt.secret, 'kaleido', 'coupon-desk-qr-signing-v1', 32),
);

const sign = (body) => createHmac('sha256', signingKey).update(body).digest('base64url');

/** A fresh desk QR for this desk account, valid for DESK_QR_TTL_SECONDS from `now`. */
export function makeDeskQr(deskId, now = Date.now()) {
  const expiresAtUnix = Math.floor(now / 1000) + DESK_QR_TTL_SECONDS;
  const body = `${VERSION}.${deskId}.${expiresAtUnix}`;
  return {
    payload: `${body}.${sign(body)}`,
    expiresAt: new Date(expiresAtUnix * 1000).toISOString(),
    ttlSeconds: DESK_QR_TTL_SECONDS,
  };
}

/**
 * The desk account a scanned QR names, once its signature and expiry check
 * out. Whether that account is still a working desk is for the caller to ask
 * the database.
 */
export function readDeskQr(payload, now = Date.now()) {
  const match = typeof payload === 'string' ? FORMAT.exec(payload.trim()) : null;
  if (!match) throw notADeskQr();
  const [, deskId, expiry, signature] = match;
  const expected = Buffer.from(sign(`${VERSION}.${deskId}.${expiry}`));
  if (!timingSafeEqual(expected, Buffer.from(signature))) throw notADeskQr();
  if (Number(expiry) * 1000 <= now) {
    throw new HttpError(409, 'That desk QR has expired. Scan the one on the desk screen now', {
      code: 'desk_qr_expired',
    });
  }
  return { deskId };
}

export function notADeskQr() {
  return new HttpError(400, 'This is not the QR from the DoSM coupon desk', { code: 'desk_qr_invalid' });
}
