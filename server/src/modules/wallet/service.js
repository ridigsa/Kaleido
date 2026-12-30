import { pool } from '../../db.js';
import { NotFoundError } from '../../lib/errors.js';
import * as repo from './repository.js';

// How each kind of ledger transaction is grouped on the wallet page. The user
// thinks in "merch, workshops, coupons"; stall payments are the merch.
const CATEGORY_OF_KIND = Object.freeze({
  topup: 'topups',
  wallet_payment: 'merch',
  event_fee: 'workshops',
  coupon_purchase: 'coupons',
  coupon_redeem: 'coupons',
});

// The page's filter chips, as the ledger kinds each one shows.
const KINDS_OF_FILTER = Object.freeze({
  topups: ['topup'],
  payments: ['wallet_payment', 'event_fee'],
  coupons: ['coupon_purchase', 'coupon_redeem'],
});

/** Balance, what was spent on what, and how often the wallet was topped up. */
export async function getWallet({ user }) {
  const wallet = await walletOf(user);
  const spending = { merch: 0, workshops: 0, coupons: 0 };
  let topUps = 0;
  let receivedPaise = 0;
  for (const row of await repo.totalsByKind(pool, wallet.id)) {
    const category = CATEGORY_OF_KIND[row.kind];
    if (category in spending) spending[category] += row.out_paise;
    if (row.kind === 'topup') topUps = row.count;
    else receivedPaise += row.in_paise;
  }
  return {
    balancePaise: wallet.balance_paise,
    status: wallet.status,
    spentPaise: spending.merch + spending.workshops + spending.coupons,
    receivedPaise, // what a stall has been paid
    topUps,
    spending,
  };
}

/** One page of the signed-in user's own history, newest first. */
export async function listTransactions({ user, filter, q, before, limit }) {
  const wallet = await walletOf(user);
  const rows = await repo.listEntries(pool, {
    walletId: wallet.id,
    kinds: KINDS_OF_FILTER[filter],
    search: q,
    before,
    limit,
  });
  return {
    transactions: rows.map((row) => ({
      id: row.entry_id,
      transactionId: row.txn_id,
      kind: row.kind,
      category: CATEGORY_OF_KIND[row.kind] ?? 'other',
      amountPaise: row.amount_paise, // + money in, - money out
      balanceAfterPaise: row.balance_after,
      place: row.place,
      method: row.method ?? undefined,
      createdAt: row.created_at,
    })),
    // Pass as `before` for the next page; null when this is the last one.
    nextBefore: rows.length === limit ? rows.at(-1).entry_id : null,
  };
}

async function walletOf(user) {
  const wallet = await repo.findWalletOfOwner(pool, user.id);
  if (!wallet) throw new NotFoundError('This account has no wallet', { code: 'wallet_not_found' });
  return wallet;
}
