// SQL for notifications. Each function takes `db`: the pool, or a transaction client.

const COLUMNS = 'n.id, n.kind, n.details, n.link, n.created_at, n.read_at';

/**
 * Adds one notification for each of these people whose role receives them;
 * anyone else in the list is skipped.
 */
export async function insertFor(db, { userIds, roles, kind, details, link }) {
  const { rowCount } = await db.query(
    `INSERT INTO notifications (user_id, kind, details, link)
     SELECT u.id, $3, $4, $5 FROM users u
      WHERE u.id = ANY($1::uuid[]) AND u.role = ANY($2::text[])`,
    [userIds, roles, kind, details, link],
  );
  return rowCount;
}

/** A person's notifications, newest first: `limit` of them, older than `before` when given. */
export async function listFor(db, userId, { unreadOnly, before, limit }) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM notifications n
      WHERE n.user_id = $1
        AND ($2::boolean IS NOT TRUE OR n.read_at IS NULL)
        AND ($3::bigint IS NULL OR n.id < $3)
      ORDER BY n.id DESC
      LIMIT $4`,
    [userId, unreadOnly, before ?? null, limit],
  );
  return rows;
}

/** How many are unread, and how many came in the last seven days. */
export async function countsFor(db, userId) {
  const { rows } = await db.query(
    `SELECT count(*) FILTER (WHERE read_at IS NULL)::int AS unread,
            count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS this_week
       FROM notifications WHERE user_id = $1`,
    [userId],
  );
  return rows[0];
}

/** Marks some of a person's unread notifications read, or all of them; others' are left alone. */
export async function markRead(db, userId, { ids, all }) {
  await db.query(
    `UPDATE notifications SET read_at = now()
      WHERE user_id = $1 AND read_at IS NULL AND ($2::boolean OR id = ANY($3::bigint[]))`,
    [userId, all, ids ?? []],
  );
}
