// SQL for reading a wallet and its history. Every function takes `db`: the
// pool for a single statement, or a transaction client.

export async function findWalletOfOwner(db, ownerId) {
  const { rows } = await db.query('SELECT id, balance_paise, status FROM wallets WHERE owner_id = $1', [ownerId]);
  return rows[0] ?? null;
}

/** Money out of and into one wallet, per ledger kind, with a count of each. */
export async function totalsByKind(db, walletId) {
  const { rows } = await db.query(
    `SELECT t.kind::text AS kind,
            count(*)::int AS count,
            coalesce(sum(-e.amount_paise) FILTER (WHERE e.amount_paise < 0), 0)::bigint AS out_paise, -- sum() of bigint is numeric
            coalesce(sum(e.amount_paise) FILTER (WHERE e.amount_paise > 0), 0)::bigint AS in_paise
       FROM ledger_entries e
       JOIN ledger_transactions t ON t.id = e.txn_id
      WHERE e.wallet_id = $1
      GROUP BY t.kind`,
    [walletId],
  );
  return rows;
}

// What a line of history is called. The other side of a payment is shown as
// an organisation's name or, for a person, the first name only. Kinds are
// compared as text so a kind added by a later migration needs no change here.
const PLACE = `
  CASE t.kind::text
    WHEN 'topup' THEN 'Wallet top-up'
    WHEN 'coupon_purchase' THEN coalesce(t.metadata->>'label', 'Coupon')
    WHEN 'coupon_redeem' THEN 'Coupon redeemed'
    WHEN 'event_fee' THEN coalesce(t.metadata->>'eventTitle', 'Event fee')
    WHEN 'wallet_payment' THEN coalesce(other.org_name, split_part(other.full_name, ' ', 1), 'Payment')
    ELSE coalesce(t.memo, initcap(t.kind::text))
  END`;

/**
 * One page of a wallet's history, newest first. `before` is the entry id the
 * previous page ended on; ids only grow, so pages never repeat or skip a
 * line while new payments arrive. `kinds` and `search` narrow the list.
 */
export async function listEntries(db, { walletId, kinds, search, before, limit }) {
  const { rows } = await db.query(
    `SELECT e.id AS entry_id, t.id AS txn_id, t.kind::text AS kind, e.amount_paise, e.balance_after,
            t.created_at, t.metadata->>'method' AS method, ${PLACE} AS place
       FROM ledger_entries e
       JOIN ledger_transactions t ON t.id = e.txn_id
       LEFT JOIN LATERAL (
         SELECT u.org_name, u.full_name
           FROM ledger_entries o
           JOIN wallets w ON w.id = o.wallet_id
           JOIN users u ON u.id = w.owner_id
          WHERE o.txn_id = e.txn_id AND o.wallet_id <> e.wallet_id
          LIMIT 1
       ) other ON true
      WHERE e.wallet_id = $1
        AND ($2::text[] IS NULL OR t.kind::text = ANY ($2))
        AND ($3::bigint IS NULL OR e.id < $3)
        AND ($4::text IS NULL OR ${PLACE} ILIKE $4)
      ORDER BY e.id DESC
      LIMIT $5`,
    [walletId, kinds ?? null, before ?? null, search ? `%${escapeLike(search)}%` : null, limit],
  );
  return rows;
}

// A search for "100%" should find a literal "100%", not everything.
function escapeLike(text) {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}
