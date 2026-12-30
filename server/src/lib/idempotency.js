import { HttpError } from './errors.js';

// The format ledger_transactions.idempotency_key accepts.
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,100}$/;

/**
 * The request's Idempotency-Key header. Every request that moves money must
 * send one, made fresh per attempt and resent unchanged on a retry.
 */
export function idempotencyKeyFrom(req, what = 'payment') {
  const key = req.get('idempotency-key');
  if (!key) {
    throw new HttpError(400, `Send an Idempotency-Key header (for example a UUID) with every ${what}`, {
      code: 'idempotency_key_required',
    });
  }
  if (!IDEMPOTENCY_KEY.test(key)) {
    throw new HttpError(400, 'Idempotency-Key must be 8 to 100 characters of letters, digits, _ . : or -', {
      code: 'idempotency_key_invalid',
    });
  }
  return key;
}
