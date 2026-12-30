// SQL for coupon offers, orders and coupons. Every function takes the pool or
// a transaction client as `db`, and returns rows as Postgres gives them.

const OFFER_COLUMNS = `o.id, o.label, o.value_paise, o.valid_until, o.is_open, o.created_at,
  (o.is_open AND o.valid_until > now()) AS orderable`;

/** Offers people can order now, soonest to expire first. */
export async function listOpenOffers(db) {
  const { rows } = await db.query(
    `SELECT ${OFFER_COLUMNS}
       FROM coupon_offers o
      WHERE o.is_open AND o.valid_until > now()
      ORDER BY o.value_paise, o.label`,
  );
  return rows;
}

/** Every offer, with how many orders are waiting and how many were collected. */
export async function listAllOffers(db) {
  const { rows } = await db.query(
    `SELECT ${OFFER_COLUMNS},
            count(c.id) FILTER (WHERE c.status = 'ordered')::int   AS waiting,
            count(c.id) FILTER (WHERE c.status = 'collected')::int AS collected
       FROM coupon_offers o
       LEFT JOIN coupon_orders c ON c.offer_id = o.id
      GROUP BY o.id
      ORDER BY o.is_open DESC, o.valid_until DESC, o.label`,
  );
  return rows;
}

export async function findOffer(db, id) {
  const { rows } = await db.query(`SELECT ${OFFER_COLUMNS} FROM coupon_offers o WHERE o.id = $1`, [id]);
  return rows[0] ?? null;
}

export async function insertOffer(db, { label, valuePaise, validUntil, createdBy }) {
  const { rows } = await db.query(
    `INSERT INTO coupon_offers (label, value_paise, valid_until, created_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [label, valuePaise, validUntil, createdBy],
  );
  return findOffer(db, rows[0].id);
}

export async function setOfferOpen(db, id, isOpen) {
  const { rowCount } = await db.query('UPDATE coupon_offers SET is_open = $2 WHERE id = $1', [id, isOpen]);
  return rowCount === 1 ? findOffer(db, id) : null;
}

export async function findWallet(db, ownerId) {
  const { rows } = await db.query('SELECT id, status FROM wallets WHERE owner_id = $1', [ownerId]);
  return rows[0] ?? null;
}

/**
 * The ledger header for an order, or nothing when this user already used the
 * key: the unique index makes a second copy of the request wait for the first
 * to commit, then skip.
 */
export async function insertPurchase(db, { userId, idempotencyKey, offer }) {
  const { rows } = await db.query(
    `INSERT INTO ledger_transactions (kind, idempotency_key, initiated_by, memo, metadata)
     VALUES ('coupon_purchase', $1, $2, 'Coupon ordered', $3)
     ON CONFLICT ON CONSTRAINT ledger_idempotency_unique DO NOTHING
     RETURNING id`,
    [idempotencyKey, userId, { label: offer.label, offerId: offer.id }],
  );
  return rows[0] ?? null;
}

/** The ledger transaction this user made with this key, and its order if it was one. */
export async function findPurchaseByKey(db, { userId, idempotencyKey }) {
  const { rows } = await db.query(
    `SELECT t.id AS txn_id, t.kind, c.id AS order_id, c.offer_id, e.balance_after
       FROM ledger_transactions t
       LEFT JOIN coupon_orders c ON c.purchase_txn_id = t.id
       LEFT JOIN wallets w ON w.owner_id = $1
       LEFT JOIN ledger_entries e ON e.txn_id = t.id AND e.wallet_id = w.id
      WHERE t.initiated_by = $1 AND t.idempotency_key = $2`,
    [userId, idempotencyKey],
  );
  return rows[0] ?? null;
}

export async function insertOrder(db, { offer, holderId, txnId }) {
  const { rows } = await db.query(
    `INSERT INTO coupon_orders (offer_id, holder_id, label, value_paise, expires_at, purchase_txn_id)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [offer.id, holderId, offer.label, offer.value_paise, offer.valid_until, txnId],
  );
  return rows[0].id;
}

const ORDER_COLUMNS = `c.id, c.offer_id, c.holder_id, c.label, c.value_paise, c.expires_at, c.status,
  c.coupon_id, c.collected_at, c.created_at, c.purchase_txn_id`;

export async function findOrder(db, id) {
  const { rows } = await db.query(`SELECT ${ORDER_COLUMNS} FROM coupon_orders c WHERE c.id = $1`, [id]);
  return rows[0] ?? null;
}

/** Locks one of the holder's orders for the rest of the transaction. */
export async function lockOrderOfHolder(db, { orderId, holderId }) {
  const { rows } = await db.query(
    `SELECT ${ORDER_COLUMNS} FROM coupon_orders c WHERE c.id = $1 AND c.holder_id = $2 FOR UPDATE`,
    [orderId, holderId],
  );
  return rows[0] ?? null;
}

/** Every desk account still allowed to hand coupons over: a typed code may be from any of them. */
export async function listActiveDeskIds(db) {
  const { rows } = await db.query(`SELECT id FROM users WHERE role = 'coupon_desk' AND is_active ORDER BY id`);
  return rows.map((row) => row.id);
}

/** A desk account that is still allowed to hand coupons over. */
export async function findActiveDesk(db, id) {
  const { rows } = await db.query(
    `SELECT id, coalesce(org_name, full_name) AS name
       FROM users
      WHERE id = $1 AND role = 'coupon_desk' AND is_active`,
    [id],
  );
  return rows[0] ?? null;
}

export async function insertCoupon(db, { code, order }) {
  const { rows } = await db.query(
    `INSERT INTO coupons (code, holder_id, value_paise, label, purchase_txn_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [code, order.holder_id, order.value_paise, order.label, order.purchase_txn_id, order.expires_at],
  );
  return rows[0].id;
}

export async function markCollected(db, { orderId, couponId, deskId }) {
  await db.query(
    `UPDATE coupon_orders
        SET status = 'collected', coupon_id = $2, collected_by = $3, collected_at = now()
      WHERE id = $1`,
    [orderId, couponId, deskId],
  );
}

/** The holder's orders still waiting at the desk, oldest first. */
export async function listWaitingOrders(db, holderId) {
  const { rows } = await db.query(
    `SELECT ${ORDER_COLUMNS} FROM coupon_orders c
      WHERE c.holder_id = $1 AND c.status = 'ordered'
      ORDER BY c.created_at`,
    [holderId],
  );
  return rows;
}

/** The holder's coupons, newest first, with the stall that took each used one. */
export async function listCoupons(db, holderId) {
  const { rows } = await db.query(
    `SELECT k.id, k.code, k.label, k.value_paise, k.status, k.expires_at, k.redeemed_at, k.created_at,
            (k.expires_at IS NULL OR k.expires_at > now()) AS live,
            coalesce(v.org_name, v.full_name) AS redeemed_by_name
       FROM coupons k
       LEFT JOIN users v ON v.id = k.redeemed_by
      WHERE k.holder_id = $1
      ORDER BY k.created_at DESC
      LIMIT 200`,
    [holderId],
  );
  return rows;
}

/** What this desk handed over in the last 12 hours, newest first. Holders by first name only. */
export async function listDeskCollections(db, deskId) {
  const { rows } = await db.query(
    `SELECT c.id, c.label, c.value_paise, c.collected_at,
            split_part(btrim(u.full_name), ' ', 1) AS holder_first_name
       FROM coupon_orders c
       JOIN users u ON u.id = c.holder_id
      WHERE c.collected_by = $1 AND c.collected_at > now() - interval '12 hours'
      ORDER BY c.collected_at DESC
      LIMIT 50`,
    [deskId],
  );
  return rows;
}
