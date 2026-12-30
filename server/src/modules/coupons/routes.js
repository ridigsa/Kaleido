// HTTP wiring only: paths, who may call them and rate limits.
//
// GET   /api/coupons                     own waiting orders and coupons
// GET   /api/coupons/offers              what can be ordered now
// POST  /api/coupons/orders              order one (Idempotency-Key header), paid from the wallet
// POST  /api/coupons/orders/:id/collect  { payload } of the desk QR the phone scanned, or { code } typed from the screen
// GET   /api/coupons/desk/qr             the desk's current QR and typed code (DoSM)
// GET   /api/coupons/desk/collections    what this desk handed over lately
// GET   /api/coupons/desk/offers         every offer, with order counts
// POST  /api/coupons/desk/offers         a new offer
// PATCH /api/coupons/desk/offers/:id     { isOpen }

import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../../lib/errors.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import * as controller from './controller.js';

// A person collects a handful of coupons; many tries a minute means guessing
// (a typed desk code most of all).
const collectLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `coupon-collect|${req.user.id}`,
  handler: (req, res, next) =>
    next(
      new HttpError(429, 'Too many tries from this account. Wait a minute and try again.', {
        code: 'too_many_requests',
      }),
    ),
});

export const couponsRouter = Router();
couponsRouter.use(authenticate);

couponsRouter.get('/', requirePermission('coupon:buy'), controller.myCoupons);
couponsRouter.get('/offers', requirePermission('coupon:buy'), controller.listOpenOffers);
couponsRouter.post('/orders', requirePermission('coupon:buy'), controller.orderCoupon);
couponsRouter.post('/orders/:id/collect', requirePermission('coupon:buy'), collectLimit, controller.collectOrder);

couponsRouter.get('/desk/qr', requirePermission('coupon:issue'), controller.deskQr);
couponsRouter.get('/desk/collections', requirePermission('coupon:issue'), controller.deskCollections);
couponsRouter.get('/desk/offers', requirePermission('coupon:issue'), controller.listAllOffers);
couponsRouter.post('/desk/offers', requirePermission('coupon:issue'), controller.createOffer);
couponsRouter.patch('/desk/offers/:id', requirePermission('coupon:issue'), controller.updateOffer);
