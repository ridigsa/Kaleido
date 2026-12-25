import { Router } from 'express';
import { z } from 'zod';
import { parseOr400 } from '../lib/errors.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { QR_PAYMENT_LIMITS, createQr, getQrForHolder, redeemQr, verifyQr } from '../services/qr.js';

export const qrRouter = Router();

qrRouter.use(authenticate);

const createBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('wallet_payment'),
    amountPaise: z
      .number()
      .int('amountPaise must be a whole number of paise')
      .min(QR_PAYMENT_LIMITS.minPaise, `Minimum payment is Rs ${QR_PAYMENT_LIMITS.minPaise / 100}`)
      .max(QR_PAYMENT_LIMITS.maxPaise, `Maximum payment is Rs ${QR_PAYMENT_LIMITS.maxPaise / 100}`),
    vendorId: z.uuid().optional(),
  }),
  z.object({
    kind: z.literal('coupon'),
    couponId: z.uuid(),
    vendorId: z.uuid().optional(),
  }),
]);

// A real payload is about 80 characters; the cap only stops junk early.
const scanBody = z.object({ payload: z.string().min(1).max(200) });

// POST /api/qr
// Body: { "kind": "wallet_payment", "amountPaise": 12000, "vendorId"?: "<uuid>" }
//    or { "kind": "coupon", "couponId": "<uuid>" }
// 201 { id, kind, amountPaise, coupon, vendorId, createdAt, expiresAt, ttlSeconds, payload }
qrRouter.post('/', requirePermission('qr:create'), async (req, res) => {
  const body = parseOr400(createBody, req.body);
  const qr = await createQr({ user: req.user, ...body, req });
  res.status(201).json(qr);
});

// POST /api/qr/verify   Body: { "payload": "KLD1...." }
// 200 { valid: true, qr: { id, kind, amountPaise, holder, coupon, expiresAt } }. Uses nothing up.
qrRouter.post('/verify', requirePermission('qr:redeem'), async (req, res) => {
  const { payload } = parseOr400(scanBody, req.body);
  res.json(await verifyQr({ vendor: req.user, payload }));
});

// POST /api/qr/redeem   Body: { "payload": "KLD1...." }
// 201 on redemption; 200 with Idempotent-Replayed: true when this vendor already redeemed it.
qrRouter.post('/redeem', requirePermission('qr:redeem'), async (req, res) => {
  const { payload } = parseOr400(scanBody, req.body);
  const result = await redeemQr({ vendor: req.user, payload, req });
  res.set('Idempotent-Replayed', String(result.replayed));
  res.status(result.replayed ? 200 : 201).json(result);
});

// GET /api/qr/:id   The holder's own QR: active, used (and by whom) or expired.
qrRouter.get('/:id', requirePermission('qr:create'), async (req, res) => {
  const { id } = parseOr400(z.object({ id: z.uuid() }), req.params);
  res.json(await getQrForHolder({ user: req.user, id }));
});
