import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { insertLegs, systemWalletId } from '../lib/ledger.js';
import { invalidQr, newNonce, readQr, signQr } from '../lib/qr.js';

export const QR_KINDS = Object.freeze(['wallet_payment', 'coupon']);
export const QR_PAYMENT_LIMITS = Object.freeze({ minPaise: 100, maxPaise: 500_000 }); // Rs 1 to Rs 5,000

const notEnoughBalance = () => new HttpError(409, 'Not enough balance in the wallet', { code: 'insufficient_funds' });
const walletFrozen = () => new HttpError(409, 'The wallet is frozen', { code: 'wallet_frozen' });
const couponNotActive = () =>
  new HttpError(409, 'This coupon has already been used, voided or has expired', { code: 'coupon_not_active' });

/**
 * Issues a single-use payment QR for the signed-in holder.
 *
 * wallet_payment: pays amountPaise from the holder's wallet.
 * coupon:         spends one of the holder's active coupons (its full value).
 * vendorId, optional: only that stall may redeem it. A coupon tied to one
 * stall always produces a QR tied to that stall.
 *
 * Nothing moves yet. The expiry is set from the database clock, the same
 * clock that later decides whether the QR has expired.
 */
export async function createQr({ user, kind, amountPaise, couponId, vendorId, req }) {
  return withTransaction(async (client) => {
    if (vendorId) await assertActiveVendor(client, vendorId);

    let amount = amountPaise;
    let coupon = null;
    let restrictTo = vendorId ?? null;

    if (kind === 'wallet_payment') {
      const { rows } = await client.query('SELECT balance_paise, status FROM wallets WHERE owner_id = $1', [user.id]);
      const wallet = rows[0];
      if (!wallet) throw new HttpError(404, 'This account has no wallet', { code: 'wallet_not_found' });
      if (wallet.status === 'frozen') throw walletFrozen();
      // Advisory, so the holder finds out now rather than at the counter. The
      // ledger checks the balance again, under a row lock, when it is redeemed.
      if (wallet.balance_paise < amount) throw notEnoughBalance();
    } else {
      const { rows } = await client.query(
        `SELECT id, code, label, value_paise, vendor_id, status,
                (expires_at IS NULL OR expires_at > now()) AS live
           FROM coupons
          WHERE id = $1 AND holder_id = $2`,
        [couponId, user.id],
      );
      coupon = rows[0];
      if (!coupon) throw new HttpError(404, 'Coupon not found', { code: 'coupon_not_found' });
      if (coupon.status !== 'active' || !coupon.live) throw couponNotActive();
      if (coupon.vendor_id) {
        if (restrictTo && restrictTo !== coupon.vendor_id) {
          throw new HttpError(422, 'This coupon can only be used at the stall it was bought for', {
            code: 'coupon_vendor_mismatch',
          });
        }
        restrictTo = coupon.vendor_id;
      }
      amount = coupon.value_paise;
    }

    const { nonce, nonceHash } = newNonce();
    const { rows } = await client.query(
      `INSERT INTO qr_tokens (kind, holder_id, amount_paise, coupon_id, vendor_id, nonce_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, date_trunc('second', now()) + make_interval(secs => $7))
       RETURNING id, created_at, expires_at, extract(epoch FROM expires_at)::bigint AS expiry`,
      [kind, user.id, amount, coupon?.id ?? null, restrictTo, nonceHash, config.qr.ttlSeconds],
    );
    const token = rows[0];

    await audit(client, {
      actor: user,
      action: 'qr.create',
      entityType: 'qr_token',
      entityId: token.id,
      details: { kind, amountPaise: amount, couponId: coupon?.id ?? null, vendorId: restrictTo },
      req,
    });

    return {
      id: token.id,
      kind,
      amountPaise: amount,
      coupon: coupon && { id: coupon.id, code: coupon.code, label: coupon.label },
      vendorId: restrictTo,
      createdAt: token.created_at,
      expiresAt: token.expires_at,
      ttlSeconds: config.qr.ttlSeconds,
      payload: signQr(nonce, token.expiry),
    };
  });
}

/** The holder polls this to see when their QR has been paid. */
export async function getQrForHolder({ user, id }) {
  const { rows } = await pool.query(
    `SELECT t.id, t.kind, t.amount_paise, t.coupon_id, t.vendor_id, t.created_at, t.expires_at,
            t.used_at, t.redeem_txn_id, t.expires_at > now() AS live,
            coalesce(v.org_name, v.full_name) AS used_by_name
       FROM qr_tokens t
       LEFT JOIN users v ON v.id = t.used_by
      WHERE t.id = $1 AND t.holder_id = $2`,
    [id, user.id],
  );
  const t = rows[0];
  if (!t) throw new HttpError(404, 'QR not found', { code: 'qr_not_found' });
  return {
    id: t.id,
    kind: t.kind,
    amountPaise: t.amount_paise,
    couponId: t.coupon_id,
    vendorId: t.vendor_id,
    status: t.used_at ? 'used' : t.live ? 'active' : 'expired',
    createdAt: t.created_at,
    expiresAt: t.expires_at,
    usedAt: t.used_at,
    usedBy: t.used_at ? { name: t.used_by_name } : null,
    transactionId: t.redeem_txn_id,
  };
}

/**
 * Vendor scans a QR and sees what it pays, without using it up. The answer
 * can change before redeem is called; redeem checks everything again.
 * A stall learns only the payer's first name, the amount and the time: never
 * their full name, email, balance or account id.
 */
export async function verifyQr({ vendor, payload }) {
  const { nonceHash } = readQr(payload);
  const token = await findToken(pool, nonceHash);
  const problem = problemWith(token, vendor);
  if (problem) throw problem;
  return {
    valid: true,
    qr: {
      id: token.id,
      kind: token.kind,
      amountPaise: token.amount_paise,
      holder: { firstName: token.holder_first_name },
      coupon: couponOf(token),
      expiresAt: token.expires_at,
    },
  };
}

/**
 * Vendor redeems a QR. One database transaction:
 *   1. claim the token: a single UPDATE that marks the nonce used only if it
 *      is still unused, unexpired, meant for this vendor and its holder is
 *      active. Of two scans racing for one QR, the second waits for the first
 *      and then matches no row.
 *   2. write the ledger transaction (and, for a coupon, flip it to redeemed)
 *   3. post the legs: payer (or COUPON_FLOAT) debit, vendor credit
 *   4. write the audit row
 * If any step fails, for example the wallet no longer covers the amount,
 * everything rolls back, including the claim, and the QR is still usable.
 *
 * Redeeming again from the same vendor (a retry after a dropped response)
 * returns the original redemption with replayed: true and moves no money.
 */
export async function redeemQr({ vendor, payload, req }) {
  let tokenId = null;
  try {
    const { nonceHash } = readQr(payload);

    return await withTransaction(async (client) => {
      const txnId = randomUUID();
      const { rows } = await client.query(
        `UPDATE qr_tokens t
            SET used_at = now(), used_by = $2, redeem_txn_id = $3
          WHERE t.nonce_hash = $1
            AND t.used_at IS NULL
            AND t.expires_at > now()
            AND (t.vendor_id IS NULL OR t.vendor_id = $2)
            AND EXISTS (SELECT 1 FROM users h WHERE h.id = t.holder_id AND h.is_active)
          RETURNING t.id, t.kind, t.holder_id, t.amount_paise, t.coupon_id`,
        [nonceHash, vendor.id, txnId],
      );
      const claimed = rows[0];

      if (!claimed) {
        const token = await findToken(client, nonceHash);
        tokenId = token?.id ?? null;
        if (token?.used_by === vendor.id) {
          return { replayed: true, redemption: redemptionOf(token), balancePaise: token.vendor_balance_after };
        }
        throw (
          problemWith(token, vendor) ??
          new HttpError(409, 'This QR could not be redeemed. Scan it again', { code: 'qr_unavailable' })
        );
      }
      tokenId = claimed.id;

      const isCoupon = claimed.kind === 'coupon';
      const { rows: walletRows } = await client.query(
        'SELECT owner_id, id, status FROM wallets WHERE owner_id = ANY($1::uuid[])',
        [[claimed.holder_id, vendor.id]],
      );
      const holderWallet = walletRows.find((w) => w.owner_id === claimed.holder_id);
      const vendorWallet = walletRows.find((w) => w.owner_id === vendor.id);
      if (!vendorWallet) throw new HttpError(409, 'This stall has no wallet', { code: 'wallet_not_found' });

      await client.query(
        `INSERT INTO ledger_transactions (id, kind, idempotency_key, initiated_by, memo, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          txnId,
          isCoupon ? 'coupon_redeem' : 'wallet_payment',
          `qr:${claimed.id}`,
          vendor.id,
          isCoupon ? 'Coupon redeemed by QR' : 'Wallet payment by QR',
          { qrTokenId: claimed.id, holderId: claimed.holder_id, couponId: claimed.coupon_id },
        ],
      );

      let sourceWalletId;
      if (isCoupon) {
        const { rowCount } = await client.query(
          `UPDATE coupons
              SET status = 'redeemed', redeem_txn_id = $2, redeemed_by = $3, redeemed_at = now()
            WHERE id = $1 AND holder_id = $4 AND status = 'active'
              AND (expires_at IS NULL OR expires_at > now())`,
          [claimed.coupon_id, txnId, vendor.id, claimed.holder_id],
        );
        if (rowCount === 0) throw couponNotActive();
        sourceWalletId = await systemWalletId(client, 'COUPON_FLOAT');
      } else {
        if (holderWallet?.status !== 'active') throw walletFrozen();
        sourceWalletId = holderWallet.id;
      }

      // wallet_no_overdraft rejects this if the payer cannot cover it.
      await insertLegs(client, txnId, [
        { walletId: sourceWalletId, amountPaise: -claimed.amount_paise },
        { walletId: vendorWallet.id, amountPaise: claimed.amount_paise },
      ]);

      await audit(client, {
        actor: vendor,
        action: 'qr.redeem',
        entityType: 'qr_token',
        entityId: claimed.id,
        details: {
          kind: claimed.kind,
          amountPaise: claimed.amount_paise,
          holderId: claimed.holder_id,
          couponId: claimed.coupon_id,
          transactionId: txnId,
        },
        req,
      });

      const token = await findToken(client, nonceHash);
      return { replayed: false, redemption: redemptionOf(token), balancePaise: token.vendor_balance_after };
    });
  } catch (err) {
    // Forged, reused, expired or unpayable QRs are worth seeing in the audit
    // log. Written outside the rolled-back transaction so the row survives.
    if (err instanceof HttpError || /^23/.test(err.code ?? '')) {
      await audit(pool, {
        actor: vendor,
        action: 'qr.redeem_rejected',
        entityType: 'qr_token',
        entityId: tokenId,
        details: { reason: err instanceof HttpError ? err.code : (err.constraint ?? err.code) },
        req,
      }).catch(() => {});
    }
    throw err;
  }
}

// One row with everything verify, redeem and replay need to know.
async function findToken(db, nonceHash) {
  const { rows } = await db.query(
    `SELECT t.id, t.kind, t.holder_id, t.amount_paise, t.coupon_id, t.vendor_id,
            t.created_at, t.expires_at, t.used_at, t.used_by, t.redeem_txn_id,
            t.expires_at > now() AS live,
            split_part(btrim(h.full_name), ' ', 1) AS holder_first_name, h.is_active AS holder_active,
            hw.balance_paise AS holder_balance, hw.status AS holder_wallet_status,
            c.code AS coupon_code, c.label AS coupon_label, c.status AS coupon_status,
            (c.expires_at IS NULL OR c.expires_at > now()) AS coupon_live,
            ve.balance_after AS vendor_balance_after
       FROM qr_tokens t
       JOIN users h ON h.id = t.holder_id
       JOIN wallets hw ON hw.owner_id = t.holder_id
       LEFT JOIN coupons c ON c.id = t.coupon_id
       LEFT JOIN wallets vw ON vw.owner_id = t.used_by
       LEFT JOIN ledger_entries ve ON ve.txn_id = t.redeem_txn_id AND ve.wallet_id = vw.id
      WHERE t.nonce_hash = $1`,
    [nonceHash],
  );
  return rows[0] ?? null;
}

// Why this vendor cannot use the token right now, or null if they can.
function problemWith(token, vendor) {
  // Signed by this server but unknown, e.g. issued before a database reset.
  if (!token) return invalidQr();
  if (token.used_at) {
    return new HttpError(409, 'This QR has already been used', {
      code: 'qr_already_used',
      details: { usedAt: token.used_at },
    });
  }
  if (!token.live) return new HttpError(410, 'This QR has expired. Ask for a fresh one', { code: 'qr_expired' });
  if (token.vendor_id && token.vendor_id !== vendor.id) {
    return new HttpError(403, 'This QR was made for a different stall', { code: 'qr_wrong_vendor' });
  }
  if (!token.holder_active) return new HttpError(409, "The payer's account is disabled", { code: 'holder_inactive' });
  if (token.kind === 'coupon') {
    if (token.coupon_status !== 'active' || !token.coupon_live) return couponNotActive();
  } else {
    if (token.holder_wallet_status !== 'active') return walletFrozen();
    if (token.holder_balance < token.amount_paise) return notEnoughBalance();
  }
  return null;
}

function couponOf(token) {
  return token.coupon_id ? { id: token.coupon_id, code: token.coupon_code, label: token.coupon_label } : null;
}

function redemptionOf(token) {
  return {
    qrId: token.id,
    kind: token.kind,
    amountPaise: token.amount_paise,
    holder: { firstName: token.holder_first_name },
    coupon: couponOf(token),
    transactionId: token.redeem_txn_id,
    redeemedAt: token.used_at,
  };
}

async function assertActiveVendor(client, vendorId) {
  const { rows } = await client.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'vendor' AND is_active`, [
    vendorId,
  ]);
  if (!rows[0]) throw new HttpError(422, 'There is no active stall with that vendorId', { code: 'vendor_not_found' });
}
