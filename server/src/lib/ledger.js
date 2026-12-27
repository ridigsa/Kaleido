/**
 * Inserts the legs of a ledger transaction. The ledger_entries trigger moves
 * each wallet balance and locks the wallet row, so legs go in wallet id order:
 * two transactions touching the same wallets then always lock them in the same
 * order and cannot deadlock. Returns the legs with the balance after each one.
 */
export async function insertLegs(client, txnId, legs) {
  const ordered = [...legs].sort((a, b) => (a.walletId < b.walletId ? -1 : a.walletId > b.walletId ? 1 : 0));
  const results = [];
  for (const leg of ordered) {
    const { rows } = await client.query(
      `INSERT INTO ledger_entries (txn_id, wallet_id, amount_paise)
       VALUES ($1, $2, $3)
       RETURNING wallet_id, amount_paise, balance_after`,
      [txnId, leg.walletId, leg.amountPaise],
    );
    results.push(rows[0]);
  }
  return results;
}

/** Id of a platform wallet such as MOCK_GATEWAY. */
export async function systemWalletId(client, code) {
  const { rows } = await client.query('SELECT id FROM wallets WHERE system_code = $1', [code]);
  if (!rows[0]) throw new Error(`System wallet ${code} is missing; were the migrations applied (npm run db:migrate)?`);
  return rows[0].id;
}
