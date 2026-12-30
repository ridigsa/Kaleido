// Coupon offers, orders and the hand-over at the DoSM desk.
//
// Ordering moves the money from the buyer's wallet to COUPON_FLOAT at once,
// in one transaction with the order row and its audit line. The coupon itself
// is made only when the buyer's phone scans the desk's QR; from then on it is
// spent like any other coupon, through a coupon QR at a stall.
import { randomBytes } from 'node:crypto';
import { pool, withTransaction } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { HttpError, NotFoundError } from '../../lib/errors.js';
import { insertLegs, systemWalletId } from '../../lib/ledger.js';
import { deskForCode, makeDeskCode, makeDeskQr, notADeskQr, readDeskQr, wrongDeskCode } from './desk-qr.js';
import * as repo from './repository.js';

const offerNotFound = () => new NotFoundError('Coupon offer not found', { code: 'offer_not_found' });

export const listOpenOffers = () => repo.listOpenOffers(pool);
export const listAllOffers = () => repo.listAllOffers(pool);

export async function createOffer({ user, label, valuePaise, validUntil, req }) {
  if (Date.parse(validUntil) <= Date.now()) {
    throw new HttpError(400, 'validUntil must be in the future', { code: 'valid_until_past' });
  }
  return withTransaction(async (client) => {
    const offer = await repo.insertOffer(client, { label, valuePaise, validUntil, createdBy: user.id });
    await audit(client, {
      actor: user,
      action: 'coupon.offer_create',
      entityType: 'coupon_offer',
      entityId: offer.id,
      details: { label, valuePaise, validUntil },
      req,
    });
    return offer;
  });
}

/** Opens or closes an offer for new orders. Orders already paid for are not touched. */
export async function setOfferOpen({ user, id, isOpen, req }) {
  return withTransaction(async (client) => {
    const offer = await repo.setOfferOpen(client, id, isOpen);
    if (!offer) throw offerNotFound();
    await audit(client, {
      actor: user,
      action: isOpen ? 'coupon.offer_open' : 'coupon.offer_close',
      entityType: 'coupon_offer',
      entityId: id,
      req,
    });
    return offer;
  });
}

/**
 * Orders one coupon from an open offer, paid from the wallet. The
 * idempotency key works as for a top-up: a retry with the same key returns
 * the first order instead of paying again, and a key reused for a different
 * offer is refused.
 */
export async function orderCoupon({ user, offerId, idempotencyKey, req }) {
  return withTransaction(async (client) => {
    const wallet = await repo.findWallet(client, user.id);
    if (!wallet) throw new NotFoundError('This account has no wallet', { code: 'wallet_not_found' });
    const offer = await repo.findOffer(client, offerId);
    if (!offer) throw offerNotFound();

    const txn = await repo.insertPurchase(client, { userId: user.id, idempotencyKey, offer });
    // The key was used before: answer as the first time, even if the offer has closed since.
    if (!txn) return replay(client, { user, offerId, idempotencyKey });

    if (!offer.orderable) {
      throw new HttpError(409, 'This coupon is no longer on offer', { code: 'offer_closed' });
    }
    if (wallet.status !== 'active') throw new HttpError(409, 'The wallet is frozen', { code: 'wallet_frozen' });

    // wallet_no_overdraft refuses this, and rolls everything back, if the balance can't cover it.
    const floatId = await systemWalletId(client, 'COUPON_FLOAT');
    const legs = await insertLegs(client, txn.id, [
      { walletId: wallet.id, amountPaise: -offer.value_paise },
      { walletId: floatId, amountPaise: offer.value_paise },
    ]);
    const debit = legs.find((leg) => leg.wallet_id === wallet.id);
    const orderId = await repo.insertOrder(client, { offer, holderId: user.id, txnId: txn.id });

    await audit(client, {
      actor: user,
      action: 'coupon.order',
      entityType: 'coupon_order',
      entityId: orderId,
      details: { offerId, valuePaise: offer.value_paise, transactionId: txn.id },
      req,
    });
    return { replayed: false, order: await repo.findOrder(client, orderId), balancePaise: debit.balance_after };
  });
}

async function replay(client, { user, offerId, idempotencyKey }) {
  const found = await repo.findPurchaseByKey(client, { userId: user.id, idempotencyKey });
  if (!found?.order_id || found.offer_id !== offerId) {
    throw new HttpError(422, 'This idempotency key was already used for a different request', {
      code: 'idempotency_key_reused',
    });
  }
  return { replayed: true, order: await repo.findOrder(client, found.order_id), balancePaise: found.balance_after };
}

// Crockford base32 without I, L, O and U, so a code read aloud can't be misheard.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function newCouponCode() {
  const chars = [...randomBytes(8)].map((byte) => CODE_ALPHABET[byte % 32]).join('');
  return `CPN-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** The desk a scanned QR or a typed code proves the buyer is standing at. */
async function deskFrom({ payload, code }) {
  if (payload !== undefined) return readDeskQr(payload).deskId;
  const deskId = deskForCode(code, await repo.listActiveDeskIds(pool));
  if (!deskId) throw wrongDeskCode();
  return deskId;
}

/**
 * Hands an ordered coupon over: the buyer's phone has scanned the desk's QR,
 * or the buyer typed the code under it. The order row is locked first, so two
 * scans at once make one coupon, and the later one (or a retry) gets the same
 * answer back.
 */
export async function collectOrder({ user, orderId, payload, code, req }) {
  try {
    const deskId = await deskFrom({ payload, code });
    return await withTransaction(async (client) => {
      const desk = await repo.findActiveDesk(client, deskId);
      if (!desk) throw payload === undefined ? wrongDeskCode() : notADeskQr();
      const order = await repo.lockOrderOfHolder(client, { orderId, holderId: user.id });
      if (!order) throw new NotFoundError('Coupon order not found', { code: 'order_not_found' });
      if (order.status === 'collected') return { replayed: true, order };

      const couponId = await repo.insertCoupon(client, { code: newCouponCode(), order });
      await repo.markCollected(client, { orderId, couponId, deskId });
      await audit(client, {
        actor: user,
        action: 'coupon.collect',
        entityType: 'coupon_order',
        entityId: orderId,
        details: { couponId, deskId, valuePaise: order.value_paise },
        req,
      });
      return { replayed: false, order: await repo.findOrder(client, orderId) };
    });
  } catch (err) {
    // Forged or stale desk QRs and wrong codes are worth seeing in the audit
    // log, so the row is written outside the transaction that was rolled back.
    if (err instanceof HttpError && /^desk_(qr|code)_/.test(err.code)) {
      await audit(pool, {
        actor: user,
        action: 'coupon.collect_rejected',
        entityType: 'coupon_order',
        entityId: orderId,
        details: { reason: err.code, by: payload === undefined ? 'code' : 'qr' },
        req,
      }).catch(() => {});
    }
    throw err;
  }
}

/** The signed-in buyer's orders still waiting at the desk, and their coupons. */
export async function myCoupons({ user }) {
  const [orders, coupons] = await Promise.all([repo.listWaitingOrders(pool, user.id), repo.listCoupons(pool, user.id)]);
  return { orders, coupons };
}

export const deskQr = ({ user }) => ({ ...makeDeskQr(user.id), ...makeDeskCode(user.id) });
export const deskCollections = ({ user }) => repo.listDeskCollections(pool, user.id);
