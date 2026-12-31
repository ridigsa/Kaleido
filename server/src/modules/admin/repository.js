// SQL for the admin pages. Each function takes `db`: the pool, or a transaction client.

const FEST_TIME_ZONE = 'Asia/Kolkata';
// Today on the campus clock, and the moments it starts and ends.
const TODAY = `(now() AT TIME ZONE '${FEST_TIME_ZONE}')::date`;
const TODAY_STARTS = `(${TODAY}::timestamp AT TIME ZONE '${FEST_TIME_ZONE}')`;
const TODAY_ENDS = `((${TODAY} + 1)::timestamp AT TIME ZONE '${FEST_TIME_ZONE}')`;

/** Every account, oldest first, with its wallet balance. */
export async function listUsers(db) {
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.full_name, u.role, u.org_name, u.is_active,
            u.last_login_at, u.created_at, w.balance_paise
       FROM users u
       LEFT JOIN wallets w ON w.owner_id = u.id
      ORDER BY u.created_at`,
  );
  return rows;
}

/**
 * Every slot starting today on the campus clock, in time order, each with
 * its event, host, room, registrations, passes and check-ins.
 * `live` is true while the slot is under way.
 */
export async function todaysSlots(db) {
  const { rows } = await db.query(
    `SELECT s.id AS slot_id, s.starts_at, s.ends_at, s.capacity, s.registered_count AS registered,
            e.id AS event_id, e.title AS event_title, h.org_name AS host_name,
            r.name AS room_name, r.building AS room_building,
            (SELECT count(*)::int FROM registrations x WHERE x.slot_id = s.id AND x.with_pass) AS with_pass,
            (SELECT count(DISTINCT c.pass_id)::int FROM check_ins c WHERE c.slot_id = s.id) AS checked_in,
            (now() >= s.starts_at AND now() < s.ends_at) AS live
       FROM event_slots s
       JOIN events e ON e.id = s.event_id
       JOIN users h ON h.id = e.host_id
       JOIN bookings b ON b.id = s.booking_id
       JOIN rooms r ON r.id = b.room_id
      WHERE s.starts_at >= ${TODAY_STARTS} AND s.starts_at < ${TODAY_ENDS}
      ORDER BY s.starts_at, e.title, s.id`,
  );
  return rows;
}

/** How many slots are under way now, today's check-ins, and the hour on the campus clock. */
export async function todaysCounts(db) {
  const { rows } = await db.query(
    `SELECT (SELECT count(*)::int FROM event_slots
              WHERE now() >= starts_at AND now() < ends_at) AS live_now,
            (SELECT count(*)::int FROM check_ins WHERE checked_in_on = ${TODAY}) AS checked_in_today,
            extract(hour FROM now() AT TIME ZONE '${FEST_TIME_ZONE}')::int AS hour_now`,
  );
  return rows[0];
}

/** Today's check-ins at every gate, by hour of the campus clock. Hours with none are left out. */
export async function checkInsByHour(db) {
  const { rows } = await db.query(
    `SELECT extract(hour FROM checked_in_at AT TIME ZONE '${FEST_TIME_ZONE}')::int AS hour,
            count(*)::int AS checked_in
       FROM check_ins
      WHERE checked_in_on = ${TODAY}
      GROUP BY 1
      ORDER BY 1`,
  );
  return rows;
}

/** Event requests and room bookings waiting for an admin, with when the oldest of each came in. */
export async function waitingForReview(db) {
  const { rows } = await db.query(
    `SELECT (SELECT count(*)::int FROM events WHERE review_status = 'pending') AS event_requests,
            (SELECT min(created_at) FROM events WHERE review_status = 'pending') AS oldest_event_request,
            (SELECT count(*)::int FROM bookings WHERE status = 'pending') AS bookings,
            (SELECT min(created_at) FROM bookings WHERE status = 'pending') AS oldest_booking`,
  );
  return rows[0];
}

/**
 * Money that moved today, by kind: top-ups, event fees and coupon orders.
 * A transaction's amount is the sum of its credits.
 */
export async function moneyToday(db) {
  const { rows } = await db.query(
    `SELECT t.kind::text AS kind, sum(e.amount_paise)::bigint AS paise
       FROM ledger_transactions t
       JOIN ledger_entries e ON e.txn_id = t.id AND e.amount_paise > 0
      WHERE t.created_at >= ${TODAY_STARTS} AND t.created_at < ${TODAY_ENDS}
        AND t.kind IN ('topup', 'event_fee', 'coupon_purchase')
      GROUP BY t.kind`,
  );
  return rows;
}
