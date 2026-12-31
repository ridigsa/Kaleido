// SQL for stalls. Each function takes `db`: the pool, or a transaction client.

const FEST_TIME_ZONE = 'Asia/Kolkata';

const HOURS_COLUMNS = `to_char(h.day, 'YYYY-MM-DD') AS day, h.closed,
       to_char(h.opens_at, 'HH24:MI') AS opens_at, to_char(h.closes_at, 'HH24:MI') AS closes_at`;

/** Makes the vendor's stall row the first time it is needed. */
export async function ensureStall(db, vendorId) {
  await db.query('INSERT INTO stalls (vendor_id) VALUES ($1) ON CONFLICT (vendor_id) DO NOTHING', [vendorId]);
}

/** The stall with its name (the account's organisation name) and logo etag, or null. */
export async function findStall(db, vendorId, { lock = false } = {}) {
  const { rows } = await db.query(
    `SELECT s.vendor_id, u.org_name AS name, s.kind, s.area, s.stall_number, s.description,
            l.etag AS logo_etag
       FROM stalls s
       JOIN users u ON u.id = s.vendor_id
       LEFT JOIN stall_logos l ON l.vendor_id = s.vendor_id
      WHERE s.vendor_id = $1
      ${lock ? 'FOR UPDATE OF s' : ''}`,
    [vendorId],
  );
  return rows[0] ?? null;
}

export async function updateStall(db, vendorId, { name, kind, area, stallNumber, description }) {
  await db.query('UPDATE users SET org_name = $2 WHERE id = $1', [vendorId, name]);
  await db.query(
    `UPDATE stalls SET kind = $2, area = $3, stall_number = $4, description = $5
      WHERE vendor_id = $1`,
    [vendorId, kind, area, stallNumber, description],
  );
}

/** Today's date on the campus clock, as YYYY-MM-DD. */
export async function festToday(db) {
  const { rows } = await db.query(
    `SELECT to_char((now() AT TIME ZONE '${FEST_TIME_ZONE}')::date, 'YYYY-MM-DD') AS day`,
  );
  return rows[0].day;
}

/** Every stall of an active vendor account, by name, for the list attendees see. */
export async function listStalls(db) {
  const { rows } = await db.query(
    `SELECT s.vendor_id, u.org_name AS name, s.kind, s.area, s.stall_number, s.description,
            l.etag AS logo_etag
       FROM stalls s
       JOIN users u ON u.id = s.vendor_id AND u.is_active
       LEFT JOIN stall_logos l ON l.vendor_id = s.vendor_id
      ORDER BY lower(u.org_name) COLLATE "C", s.vendor_id`,
  );
  return rows;
}

/** The available items of the given stalls, each stall's in the order added. */
export async function availableItemsOf(db, vendorIds) {
  const { rows } = await db.query(
    `SELECT vendor_id, ${ITEM_COLUMNS} FROM stall_items
      WHERE vendor_id = ANY ($1::uuid[]) AND available
      ORDER BY created_at, id`,
    [vendorIds],
  );
  return rows;
}

/** The hours the given stalls have set for the given days. */
export async function hoursOf(db, vendorIds, days) {
  const { rows } = await db.query(
    `SELECT h.vendor_id, ${HOURS_COLUMNS}
       FROM stall_hours h
      WHERE h.vendor_id = ANY ($1::uuid[]) AND h.day = ANY ($2::date[])
      ORDER BY h.day`,
    [vendorIds, days],
  );
  return rows;
}

/** The hours the stall has set for the given days (YYYY-MM-DD). Days not set are left out. */
export async function hoursFor(db, vendorId, days) {
  const { rows } = await db.query(
    `SELECT ${HOURS_COLUMNS}
       FROM stall_hours h
      WHERE h.vendor_id = $1 AND h.day = ANY ($2::date[])
      ORDER BY h.day`,
    [vendorId, days],
  );
  return rows;
}

/** Sets each day's hours, replacing what was there for that day. */
export async function saveHours(db, vendorId, hours) {
  for (const { day, closed, opensAt, closesAt } of hours) {
    await db.query(
      `INSERT INTO stall_hours (vendor_id, day, closed, opens_at, closes_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (vendor_id, day) DO UPDATE
         SET closed = EXCLUDED.closed, opens_at = EXCLUDED.opens_at, closes_at = EXCLUDED.closes_at`,
      [vendorId, day, closed, opensAt, closesAt],
    );
  }
}

const ITEM_COLUMNS = 'id, name, price_paise, available';

/** The price list in the order the items were added. */
export async function listItems(db, vendorId, { availableOnly = false } = {}) {
  const { rows } = await db.query(
    `SELECT ${ITEM_COLUMNS} FROM stall_items
      WHERE vendor_id = $1 ${availableOnly ? 'AND available' : ''}
      ORDER BY created_at, id`,
    [vendorId],
  );
  return rows;
}

export async function countItems(db, vendorId) {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM stall_items WHERE vendor_id = $1', [vendorId]);
  return rows[0].n;
}

export async function insertItem(db, vendorId, { name, pricePaise, available }) {
  const { rows } = await db.query(
    `INSERT INTO stall_items (vendor_id, name, price_paise, available)
     VALUES ($1, $2, $3, $4)
     RETURNING ${ITEM_COLUMNS}`,
    [vendorId, name, pricePaise, available],
  );
  return rows[0];
}

/** Changes the given fields of one of this stall's items; null if it has no such item. */
export async function updateItem(db, vendorId, itemId, { name, pricePaise, available }) {
  const { rows } = await db.query(
    `UPDATE stall_items
        SET name        = coalesce($3, name),
            price_paise = coalesce($4, price_paise),
            available   = coalesce($5, available)
      WHERE id = $1 AND vendor_id = $2
      RETURNING ${ITEM_COLUMNS}`,
    [itemId, vendorId, name ?? null, pricePaise ?? null, available ?? null],
  );
  return rows[0] ?? null;
}

/** Removes one of this stall's items; the removed row, or null if it had no such item. */
export async function deleteItem(db, vendorId, itemId) {
  const { rows } = await db.query(
    `DELETE FROM stall_items WHERE id = $1 AND vendor_id = $2 RETURNING ${ITEM_COLUMNS}`,
    [itemId, vendorId],
  );
  return rows[0] ?? null;
}

export async function saveLogo(db, vendorId, { mimeType, bytes }) {
  await db.query(
    `INSERT INTO stall_logos (vendor_id, mime_type, bytes) VALUES ($1, $2, $3)
     ON CONFLICT (vendor_id) DO UPDATE SET mime_type = EXCLUDED.mime_type, bytes = EXCLUDED.bytes`,
    [vendorId, mimeType, bytes],
  );
}

export async function findLogo(db, vendorId) {
  const { rows } = await db.query('SELECT mime_type, bytes, etag, updated_at FROM stall_logos WHERE vendor_id = $1', [
    vendorId,
  ]);
  return rows[0] ?? null;
}
