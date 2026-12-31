// SQL for announcements. Each function takes `db`: the pool, or a transaction client.

// Where an announcement is in its life, on the database's clock.
const STATUS = `CASE WHEN a.starts_at > now() THEN 'scheduled' WHEN a.ends_at > now() THEN 'showing' ELSE 'ended' END`;
const COLUMNS = `a.id, a.title, a.body, a.audience, a.starts_at, a.ends_at, a.created_at,
  ${STATUS} AS status, a.posted_by, u.full_name AS posted_by_name`;

/** Every announcement, the latest to start first. */
export async function listAll(db) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM announcements a JOIN users u ON u.id = a.posted_by ORDER BY a.starts_at DESC, a.id`,
  );
  return rows;
}

export async function findOne(db, id) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM announcements a JOIN users u ON u.id = a.posted_by WHERE a.id = $1`,
    [id],
  );
  return rows[0];
}

export async function insert(db, { title, body, audience, startsAt, endsAt, postedBy }) {
  const { rows } = await db.query(
    `INSERT INTO announcements (title, body, audience, starts_at, ends_at, posted_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [title, body, audience, startsAt, endsAt, postedBy],
  );
  return rows[0].id;
}

/**
 * Changes an announcement that hasn't started yet. The check and the change
 * are one statement, so one that starts meanwhile is left alone. Returns
 * whether it changed.
 */
export async function updateScheduled(db, id, { title, body, audience, startsAt, endsAt }) {
  const { rowCount } = await db.query(
    `UPDATE announcements SET title = $2, body = $3, audience = $4, starts_at = $5, ends_at = $6
      WHERE id = $1 AND starts_at > now()`,
    [id, title, body, audience, startsAt, endsAt],
  );
  return rowCount === 1;
}

/** Ends an announcement that is showing, now. Returns whether it was showing. */
export async function endShowing(db, id) {
  // "Still showing" is checked against the clock, not now(): an End now that
  // waited behind another admin's is checked again once that one commits,
  // and its own now() (when its transaction began) can be earlier than the
  // end the other one just set, so by now() it would still look live.
  const { rowCount } = await db.query(
    `UPDATE announcements SET ends_at = now()
      WHERE id = $1 AND starts_at < now() AND ends_at > clock_timestamp()`,
    [id],
  );
  return rowCount === 1;
}

/** What is showing now for any of these audiences, the latest to start first. */
export async function showingFor(db, audiences) {
  const { rows } = await db.query(
    `SELECT id, title, body, starts_at, ends_at
       FROM announcements
      WHERE ends_at > now() AND starts_at <= now() AND audience = ANY ($1::text[])
      ORDER BY starts_at DESC, id`,
    [audiences],
  );
  return rows;
}
