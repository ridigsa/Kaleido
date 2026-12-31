// SQL for the admin pages. Each function takes `db`: the pool, or a transaction client.
import { AUDIT_GROUPS } from './audit-groups.js';

const FEST_TIME_ZONE = 'Asia/Kolkata';
// Today on the campus clock, and the moments it starts and ends.
const TODAY = `(now() AT TIME ZONE '${FEST_TIME_ZONE}')::date`;
const TODAY_STARTS = `(${TODAY}::timestamp AT TIME ZONE '${FEST_TIME_ZONE}')`;
const TODAY_ENDS = `((${TODAY} + 1)::timestamp AT TIME ZONE '${FEST_TIME_ZONE}')`;

const ACCOUNT_COLUMNS = `u.id, u.email, u.full_name, u.role, u.org_name, u.org_type, u.student_id, u.is_active,
  u.last_login_at, u.created_at, w.balance_paise`;

/** Every account, oldest first, with its wallet balance. */
export async function listUsers(db) {
  const { rows } = await db.query(
    `SELECT ${ACCOUNT_COLUMNS}
       FROM users u
       LEFT JOIN wallets w ON w.owner_id = u.id
      ORDER BY u.created_at, u.id`,
  );
  return rows;
}

/** One account as the list shows it, or undefined. */
export async function findAccount(db, id) {
  const { rows } = await db.query(
    `SELECT ${ACCOUNT_COLUMNS} FROM users u LEFT JOIN wallets w ON w.owner_id = u.id WHERE u.id = $1`,
    [id],
  );
  return rows[0];
}

/**
 * Locks every admin account that is on, in id order. Two admins switching
 * each other off at once both take these locks in the same order, so one
 * waits for the other instead of deadlocking, and then sees its result.
 */
export async function lockActiveAdmins(db) {
  const { rows } = await db.query(`SELECT id FROM users WHERE role = 'admin' AND is_active ORDER BY id FOR UPDATE`);
  return rows.map((row) => row.id);
}

/**
 * Switches an account on or off. Switching off also ends every session it
 * has: its tokens carry the old token_version.
 */
export async function setActive(db, id, isActive) {
  await db.query(
    `UPDATE users
        SET is_active = $2,
            token_version = token_version + CASE WHEN $2 THEN 0 ELSE 1 END
      WHERE id = $1`,
    [id, isActive],
  );
}

/** A new account that must choose its own password at first sign-in. Its wallet comes from a trigger. */
export async function insertAccount(db, { email, passwordHash, fullName, role, orgName, orgType }) {
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, full_name, role, org_name, org_type, must_change_password)
     VALUES ($1, $2, $3, $4, $5, $6, true)
     RETURNING id`,
    [email, passwordHash, fullName, role, orgName, orgType],
  );
  return rows[0].id;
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

// The group of `column` as SQL. Built from the constants above, never from a request.
const groupOf = (column) =>
  `CASE ${AUDIT_GROUPS.map(([key, { actions = [], prefixes = [] }]) => {
    const tests = [
      ...actions.map((action) => `${column} = '${action}'`),
      ...prefixes.map((prefix) => `starts_with(${column}, '${prefix}')`),
    ];
    return `WHEN ${tests.join(' OR ')} THEN '${key}'`;
  }).join(' ')} ELSE 'other' END`;

// The moment a campus day (YYYY-MM-DD) starts.
const DAY_STARTS = (param) => `(${param}::date::timestamp AT TIME ZONE '${FEST_TIME_ZONE}')`;

/**
 * One page of the audit log, newest first: `limit` rows older than `before`
 * (an audit id), narrowed by group, by a person (`pattern`, an ILIKE pattern
 * on the actor's name or email, or the email a failed sign-in tried; or
 * `actorId`, one account's own actions) and by campus day. Each row names what it was about where that can be looked up:
 * the event, room, account, coupon offer or stall. IP addresses and browsers
 * are left out.
 */
export async function auditPage(db, { group, pattern, day, before, limit, actorId }) {
  const { rows } = await db.query(
    `SELECT a.id, a.created_at, a.action, a.group, a.actor_id, a.actor_role, a.details,
            u.full_name AS actor_name, u.email AS actor_email, u.org_type AS actor_org_type,
            subject.name AS subject, subject.room AS room
       FROM (
         SELECT l.id, l.created_at, l.action, l.actor_id, l.actor_role, l.entity_type, l.entity_id, l.details,
                ${groupOf('l.action')} AS "group"
           FROM audit_log l
           LEFT JOIN users who ON who.id = l.actor_id
          WHERE ($1::text IS NULL OR ${groupOf('l.action')} = $1)
            AND ($2::text IS NULL OR who.full_name ILIKE $2 OR who.email ILIKE $2 OR l.details->>'email' ILIKE $2)
            AND ($3::date IS NULL
                 OR (l.created_at >= ${DAY_STARTS('$3')} AND l.created_at < ${DAY_STARTS('$3')} + interval '1 day'))
            AND ($4::bigint IS NULL OR l.id < $4)
            AND ($6::uuid IS NULL OR l.actor_id = $6)
          ORDER BY l.id DESC
          LIMIT $5
       ) a
       LEFT JOIN users u ON u.id = a.actor_id
       LEFT JOIN LATERAL (
         SELECT CASE a.entity_type
                  WHEN 'event' THEN (SELECT title FROM events WHERE id = a.entity_id::uuid)
                  WHEN 'event_slot' THEN (SELECT title FROM events WHERE id = (a.details->>'eventId')::uuid)
                  WHEN 'pass' THEN (SELECT title FROM events WHERE id = (a.details->>'eventId')::uuid)
                  WHEN 'booking' THEN (SELECT e.title FROM bookings b JOIN events e ON e.id = b.event_id
                                        WHERE b.id = a.entity_id::uuid)
                  WHEN 'room' THEN (SELECT name FROM rooms WHERE id = a.entity_id::uuid)
                  WHEN 'user' THEN (SELECT full_name FROM users WHERE id = a.entity_id::uuid)
                  WHEN 'coupon_offer' THEN (SELECT label FROM coupon_offers WHERE id = a.entity_id::uuid)
                  WHEN 'coupon_order' THEN (SELECT label FROM coupon_orders WHERE id = a.entity_id::uuid)
                  WHEN 'stall' THEN (SELECT org_name FROM users WHERE id = a.entity_id::uuid)
                  WHEN 'announcement' THEN (SELECT title FROM announcements WHERE id = a.entity_id::uuid)
                  WHEN 'stall_item' THEN coalesce((SELECT name FROM stall_items WHERE id = a.entity_id::uuid),
                                                  a.details->>'name')
                END AS name,
                CASE a.entity_type
                  WHEN 'booking' THEN (SELECT r.name FROM bookings b JOIN rooms r ON r.id = b.room_id
                                        WHERE b.id = a.entity_id::uuid)
                END AS room
       ) subject ON true
      ORDER BY a.id DESC`,
    [group ?? null, pattern ?? null, day ?? null, before ?? null, limit, actorId ?? null],
  );
  return rows;
}

/** Today in the audit log: how many actions, by how many people, how many failed sign-ins. */
export async function auditTodayCounts(db) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS actions,
            count(DISTINCT actor_id)::int AS people,
            (count(*) FILTER (WHERE action = 'auth.login_failed'))::int AS failed_sign_ins
       FROM audit_log
      WHERE created_at >= ${TODAY_STARTS} AND created_at < ${TODAY_ENDS}`,
  );
  return rows[0];
}

/** Today's actions counted by group. Groups with none are left out. */
export async function auditTodayByGroup(db) {
  const { rows } = await db.query(
    `SELECT ${groupOf('action')} AS "group", count(*)::int AS count
       FROM audit_log
      WHERE created_at >= ${TODAY_STARTS} AND created_at < ${TODAY_ENDS}
      GROUP BY 1`,
  );
  return rows;
}

/** Today's latest failed sign-ins: the email tried and when. */
export async function failedSignInsToday(db, limit) {
  const { rows } = await db.query(
    `SELECT id, created_at, details->>'email' AS email
       FROM audit_log
      WHERE action = 'auth.login_failed'
        AND created_at >= ${TODAY_STARTS} AND created_at < ${TODAY_ENDS}
      ORDER BY id DESC
      LIMIT $1`,
    [limit],
  );
  return rows;
}

// The money the Money page follows: what is added to wallets and the two
// things a wallet pays for. Each has one credit leg, so a transaction's
// amount is that leg. Kinds are compared as text, as on the wallet page.
const MONEY_KINDS = `('topup', 'event_fee', 'coupon_purchase')`;
const CAMPUS_DAY = (column) => `(${column} AT TIME ZONE '${FEST_TIME_ZONE}')::date`;

/** Money in, by campus day and kind, oldest day first. Days with none are left out. */
export async function moneyByDay(db) {
  const { rows } = await db.query(
    `SELECT ${CAMPUS_DAY('t.created_at')}::text AS day,
            coalesce(sum(e.amount_paise) FILTER (WHERE t.kind::text = 'topup'), 0)::bigint AS top_ups,
            coalesce(sum(e.amount_paise) FILTER (WHERE t.kind::text = 'event_fee'), 0)::bigint AS event_fees,
            coalesce(sum(e.amount_paise) FILTER (WHERE t.kind::text = 'coupon_purchase'), 0)::bigint AS coupons
       FROM ledger_transactions t
       JOIN ledger_entries e ON e.txn_id = t.id AND e.amount_paise > 0
      WHERE t.kind::text IN ${MONEY_KINDS}
      GROUP BY 1
      ORDER BY 1`,
  );
  return rows;
}

/**
 * Where the money sits now: everything still in people's wallets, the event
 * fees held in FEST_FEES for the students' union, and coupons sold in
 * COUPON_FLOAT.
 */
export async function moneyBalances(db) {
  const { rows } = await db.query(
    `SELECT (SELECT coalesce(sum(balance_paise), 0)::bigint FROM wallets WHERE owner_id IS NOT NULL) AS wallets,
            (SELECT balance_paise FROM wallets WHERE system_code = 'FEST_FEES') AS fest_fees,
            (SELECT balance_paise FROM wallets WHERE system_code = 'COUPON_FLOAT') AS coupon_float`,
  );
  return rows[0];
}

/**
 * One page of money transactions across every account, newest first: `limit`
 * rows whose credit leg is older than `before` (a ledger entry id; ids only
 * grow, so pages never repeat or skip a row while new money arrives),
 * narrowed to `kinds` and to one campus day. The payer is named by first
 * name only.
 */
export async function moneyPage(db, { kinds, day, before, limit }) {
  const { rows } = await db.query(
    `SELECT e.id, t.kind::text AS kind, t.created_at, e.amount_paise,
            nullif(split_part(btrim(u.full_name), ' ', 1), '') AS payer_first_name,
            CASE t.kind::text
              WHEN 'event_fee' THEN t.metadata->>'eventTitle'
              WHEN 'coupon_purchase' THEN t.metadata->>'label'
            END AS what_for
       FROM ledger_entries e
       JOIN ledger_transactions t ON t.id = e.txn_id
       LEFT JOIN users u ON u.id = t.initiated_by
      WHERE e.amount_paise > 0
        AND t.kind::text = ANY ($1::text[])
        AND ($2::date IS NULL OR (t.created_at >= ${DAY_STARTS('$2')} AND t.created_at < ${DAY_STARTS('($2::date + 1)')}))
        AND ($3::bigint IS NULL OR e.id < $3)
      ORDER BY e.id DESC
      LIMIT $4`,
    [kinds, day ?? null, before ?? null, limit],
  );
  return rows;
}
