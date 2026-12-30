// Parses each coupon request, calls the service and shapes the JSON that goes
// back. Only the fields listed here leave the server.

import { parseOr400 } from '../../lib/errors.js';
import { idempotencyKeyFrom } from '../../lib/idempotency.js';
import * as schemas from './schemas.js';
import * as service from './service.js';

export async function listOpenOffers(req, res) {
  res.json({ offers: (await service.listOpenOffers()).map(toOffer) });
}

export async function listAllOffers(req, res) {
  res.json({ offers: (await service.listAllOffers()).map(toOffer) });
}

export async function createOffer(req, res) {
  const body = parseOr400(schemas.newOffer, req.body);
  res.status(201).json(toOffer(await service.createOffer({ user: req.user, ...body, req })));
}

export async function updateOffer(req, res) {
  const { id } = parseOr400(schemas.idParam, req.params);
  const { isOpen } = parseOr400(schemas.offerChange, req.body);
  res.json(toOffer(await service.setOfferOpen({ user: req.user, id, isOpen, req })));
}

export async function orderCoupon(req, res) {
  const idempotencyKey = idempotencyKeyFrom(req, 'coupon order');
  const { offerId } = parseOr400(schemas.orderBody, req.body);
  const result = await service.orderCoupon({ user: req.user, offerId, idempotencyKey, req });
  res.set('Idempotent-Replayed', String(result.replayed));
  res
    .status(result.replayed ? 200 : 201)
    .json({ replayed: result.replayed, order: toOrder(result.order), balancePaise: result.balancePaise });
}

export async function collectOrder(req, res) {
  const { id } = parseOr400(schemas.idParam, req.params);
  const { payload, code } = parseOr400(schemas.collectBody, req.body);
  const result = await service.collectOrder({ user: req.user, orderId: id, payload, code, req });
  res.set('Idempotent-Replayed', String(result.replayed));
  res.status(result.replayed ? 200 : 201).json({ replayed: result.replayed, order: toOrder(result.order) });
}

export async function myCoupons(req, res) {
  const { orders, coupons } = await service.myCoupons({ user: req.user });
  res.json({ orders: orders.map(toOrder), coupons: coupons.map(toCoupon) });
}

export async function deskQr(req, res) {
  // A desk QR must never be served from a cache: an old one has expired.
  res.set('Cache-Control', 'no-store');
  res.json(service.deskQr({ user: req.user }));
}

export async function deskCollections(req, res) {
  const rows = await service.deskCollections({ user: req.user });
  res.json({
    collections: rows.map((row) => ({
      orderId: row.id,
      label: row.label,
      valuePaise: row.value_paise,
      holder: { firstName: row.holder_first_name },
      collectedAt: row.collected_at,
    })),
  });
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

function toOffer(row) {
  return {
    id: row.id,
    label: row.label,
    valuePaise: row.value_paise,
    validUntil: row.valid_until,
    isOpen: row.is_open,
    orderable: row.orderable,
    // Only the desk's list counts orders.
    ...(row.waiting === undefined ? {} : { waiting: row.waiting, collected: row.collected }),
  };
}

function toOrder(row) {
  return {
    id: row.id,
    offerId: row.offer_id,
    label: row.label,
    valuePaise: row.value_paise,
    expiresAt: row.expires_at,
    status: row.status,
    couponId: row.coupon_id,
    orderedAt: row.created_at,
    collectedAt: row.collected_at,
  };
}

function toCoupon(row) {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    valuePaise: row.value_paise,
    // An active coupon past its expiry can't be spent, so it reads as expired.
    status: row.status === 'active' && !row.live ? 'expired' : row.status,
    expiresAt: row.expires_at,
    receivedAt: row.created_at,
    redeemedAt: row.redeemed_at,
    redeemedBy: row.redeemed_by_name ? { name: row.redeemed_by_name } : null,
  };
}
