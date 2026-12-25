import { randomBytes } from 'node:crypto';
import { withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { insertLegs, systemWalletId } from '../lib/ledger.js';

export const TOPUP_LIMITS = Object.freeze({ minPaise: 1_000, maxPaise: 500_000 }); // Rs 10 to Rs 5,000
export const TOPUP_METHODS = Object.freeze(['upi', 'card', 'netbanking']);

/**
 * Loads money from the mock payment gateway into the user's wallet.
 *
 * Everything happens in one database transaction: the ledger header, the two
 * legs (gateway debit, wallet credit), the balance change made by the ledger
 * trigger, and the audit row. Either all of it commits or none of it does.
 *
 * The idempotency key makes retries safe. If this user already used the key,
 * nothing new is written and the original result is returned, so a client
 * that lost the response can simply send the same request again. Two copies
 * of the request arriving at the same moment are also safe: the second
 * INSERT waits on the unique index until the first commits, then sees the
 * conflict and returns the first one's result.
 */
export async function topUp({ user, amountPaise, method, idempotencyKey, req }) {
  return withTransaction(async (client) => {
    const { rows: walletRows } = await client.query(
      'SELECT id, status FROM wallets WHERE owner_id = $1',
      [user.id],
    );
    const wallet = walletRows[0];
    if (!wallet) throw new HttpError(404, 'This account has no wallet', { code: 'wallet_not_found' });

    const gatewayRef = `MOCK-${randomBytes(6).toString('hex').toUpperCase()}`;
    const { rows: txnRows } = await client.query(
      `INSERT INTO ledger_transactions (kind, idempotency_key, initiated_by, memo, metadata)
       VALUES ('topup', $1, $2, 'Wallet top-up (mock gateway)', $3)
       ON CONFLICT ON CONSTRAINT ledger_idempotency_unique DO NOTHING
       RETURNING id, created_at`,
      [idempotencyKey, user.id, { method, gatewayRef }],
    );

    if (txnRows.length === 0) {
      return replay(client, { user, walletId: wallet.id, amountPaise, idempotencyKey });
    }

    const txn = txnRows[0];
    const gatewayWalletId = await systemWalletId(client, 'MOCK_GATEWAY');
    const legs = await insertLegs(client, txn.id, [
      { walletId: gatewayWalletId, amountPaise: -amountPaise },
      { walletId: wallet.id, amountPaise },
    ]);
    const credit = legs.find((leg) => leg.wallet_id === wallet.id);

    await audit(client, {
      actor: user,
      action: 'wallet.topup',
      entityType: 'ledger_transaction',
      entityId: txn.id,
      details: { amountPaise, method, gatewayRef },
      req,
    });

    return {
      replayed: false,
      transaction: {
        id: txn.id,
        kind: 'topup',
        amountPaise,
        method,
        gatewayRef,
        createdAt: txn.created_at,
      },
      balancePaise: credit.balance_after,
    };
  });
}

// The key was used before by this user. Return what that request returned,
// as long as this request is the same one; reusing a key for a different
// amount or a different kind of payment is a client bug, not a retry.
async function replay(client, { user, walletId, amountPaise, idempotencyKey }) {
  const { rows } = await client.query(
    `SELECT t.id, t.kind, t.metadata, t.created_at, e.amount_paise, e.balance_after
       FROM ledger_transactions t
       LEFT JOIN ledger_entries e ON e.txn_id = t.id AND e.wallet_id = $3
      WHERE t.initiated_by = $1 AND t.idempotency_key = $2`,
    [user.id, idempotencyKey, walletId],
  );
  const original = rows[0];
  if (!original || original.kind !== 'topup' || original.amount_paise !== amountPaise) {
    throw new HttpError(422, 'This idempotency key was already used for a different request', {
      code: 'idempotency_key_reused',
    });
  }
  return {
    replayed: true,
    transaction: {
      id: original.id,
      kind: 'topup',
      amountPaise: original.amount_paise,
      method: original.metadata.method,
      gatewayRef: original.metadata.gatewayRef,
      createdAt: original.created_at,
    },
    balancePaise: original.balance_after,
  };
}
