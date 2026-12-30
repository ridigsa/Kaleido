import { Router } from 'express';
import { z } from 'zod';
import { parseOr400 } from '../lib/errors.js';
import { idempotencyKeyFrom } from '../lib/idempotency.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import * as wallet from '../modules/wallet/controller.js';
import { TOPUP_LIMITS, TOPUP_METHODS, topUp } from '../services/wallet.js';

export const walletRouter = Router();

walletRouter.use(authenticate);

// GET /api/wallet               balance, spending by category, number of top-ups
// GET /api/wallet/transactions  ?filter=all|topups|payments|coupons&q=&before=&limit=
walletRouter.get('/', requirePermission('wallet:use'), wallet.getWallet);
walletRouter.get('/transactions', requirePermission('wallet:use'), wallet.listTransactions);

const topupBody = z.object({
  amountPaise: z
    .number()
    .int('amountPaise must be a whole number of paise')
    .min(TOPUP_LIMITS.minPaise, `Minimum top-up is Rs ${TOPUP_LIMITS.minPaise / 100}`)
    .max(TOPUP_LIMITS.maxPaise, `Maximum top-up is Rs ${TOPUP_LIMITS.maxPaise / 100}`),
  method: z.enum(TOPUP_METHODS).default('upi'),
});

// POST /api/wallet/topup
// Headers: Authorization: Bearer <token>, Idempotency-Key: <uuid>
// Body:    { "amountPaise": 50000, "method": "upi" }
// 201 on a new top-up; 200 with Idempotent-Replayed: true when the key was seen before.
walletRouter.post('/topup', requirePermission('wallet:topup'), async (req, res) => {
  const idempotencyKey = idempotencyKeyFrom(req, 'top-up');
  const { amountPaise, method } = parseOr400(topupBody, req.body);

  const result = await topUp({ user: req.user, amountPaise, method, idempotencyKey, req });

  res.set('Idempotent-Replayed', String(result.replayed));
  res.status(result.replayed ? 200 : 201).json(result);
});
