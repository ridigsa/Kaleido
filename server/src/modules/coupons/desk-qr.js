// The QR on the DoSM desk's screen. A student's phone scans it to prove they
// are standing at the desk, and their ordered coupon is handed over.
//
//   KLC1.<desk account id>.<expiry>.<signature>
//
// Unlike a payment QR it is not single use: a queue of people scan the same
// code. It lives for DESK_QR_TTL_SECONDS and the desk screen fetches a new one
// before then, so a photo of it sent to someone off campus is useless by the
// time it arrives. Its key is derived separately from the payment QR key, so
// neither can stand in for the other. Under the QR the screen also shows a
// short typed code (below) for phones whose camera won't work.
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

// The typed code under the desk QR, for a buyer whose camera won't work. It is
// the same proof of standing at the desk, as six characters a person can read
// off the screen. It changes every DESK_CODE_WINDOW_SECONDS, and the code just
// replaced still works until the next change, so one read as it changes still
// goes through. Six characters from 32 make about a billion codes, and the
// collect route allows 30 tries a minute per account, so guessing gets nowhere.
export const DESK_CODE_WINDOW_SECONDS = 60;
// Crockford's base 32: no I, L, O or U, so nothing reads as another character.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_FORMAT = /^[0-9A-HJKMNP-TV-Z]{6}$/;

const windowAt = (now) => Math.floor(now / 1000 / DESK_CODE_WINDOW_SECONDS);

// Signed with the desk QR's key; the "code." prefix keeps it apart from QR bodies,
// which start with the version. 256 is a multiple of 32, so every character is equally likely.
function codeFor(deskId, window) {
  const digest = createHmac('sha256', signingKey).update(`code.${deskId}.${window}`).digest();
  return [...digest.subarray(0, 6)].map((byte) => CODE_ALPHABET[byte % 32]).join('');
}

/** The code this desk shows now, and when it next changes. */
export function makeDeskCode(deskId, now = Date.now()) {
  const window = windowAt(now);
  return {
    code: codeFor(deskId, window),
    codeChangesAt: new Date((window + 1) * DESK_CODE_WINDOW_SECONDS * 1000).toISOString(),
  };
}

/** Upper case, without spaces or dashes, with O read as 0 and I or L as 1. */
export function normaliseDeskCode(typed) {
  return String(typed).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

/**
 * Which of these desks shows the typed code now, or showed it until the last
 * change. Null when none does: a wrong, old or made-up code.
 */
export function deskForCode(typed, deskIds, now = Date.now()) {
  const code = normaliseDeskCode(typed);
  if (!CODE_FORMAT.test(code)) return null;
  const given = Buffer.from(code);
  const window = windowAt(now);
  for (const deskId of deskIds) {
    for (const w of [window, window - 1]) {
      if (timingSafeEqual(Buffer.from(codeFor(deskId, w)), given)) return deskId;
    }
  }
  return null;
}

export function wrongDeskCode() {
  return new HttpError(400, "That code doesn't match the DoSM desk screen. Check it and type it again", {
    code: 'desk_code_wrong',
  });
}
