// SQL for events, slots, registrations, passes and check-ins. Every function
// takes `db`: the pool for a single statement, or a transaction client.

import { escapeLike } from '../../lib/sql.js';

const FEST_TIME_ZONE = 'Asia/Kolkata';

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

const EVENT_COLUMNS = `
  e.id, e.title, e.details, e.fee_paise, e.student_passes, e.created_at, e.updated_at,
  e.event_type, e.preferred_starts_at, e.review_status, e.review_note, e.reviewed_at,
  h.id AS host_id, h.full_name AS host_name, h.org_name AS host_org, h.org_type AS host_org_type,
  p.etag AS poster_etag`;

/**
 * One page of events with their first slot start, last slot end, slot count
 * and venues. `slotsBetween` keeps events with a slot in [from, to); either
 * end may be null for open. `show` is 'headliners' (a slot in a headline
 * venue), 'club' or 'department' (the host's kind), or null for all.
 * `review` keeps events with that review status, or null for any.
 *
 * Seats left and "filling fast" count only slots that have not ended.
 */
export async function listEvents(db, { search, hostId, slotsBetween, show, review, sort, limit, offset }) {
  // sort comes from a zod enum ('asc' | 'desc'), never from raw input.
  const direction = sort === 'desc' ? 'DESC' : 'ASC';
  const { rows } = await db.query(
    `SELECT ${EVENT_COLUMNS},
            s.starts_at, s.ends_at, s.slot_count, s.venues, s.headliner, s.seats_left, s.filling_fast,
            s.live_now, s.registered, s.capacity,
            count(*) OVER () AS total
       FROM events e
       JOIN users h ON h.id = e.host_id
       LEFT JOIN event_posters p ON p.event_id = e.id
       CROSS JOIN LATERAL (
         SELECT min(es.starts_at) AS starts_at, max(es.ends_at) AS ends_at, count(es.id)::int AS slot_count,
                coalesce(array_agg(DISTINCT r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS venues,
                coalesce(bool_or(r.is_headline), false) AS headliner,
                coalesce(sum(es.capacity - es.registered_count) FILTER (WHERE es.ends_at > now()), 0)::int AS seats_left,
                coalesce(bool_or(es.ends_at > now() AND es.registered_count < es.capacity
                                 AND es.registered_count * 5 >= es.capacity * 4), false) AS filling_fast,
                coalesce(bool_or(es.starts_at <= now() AND es.ends_at > now()), false) AS live_now,
                coalesce(sum(es.registered_count), 0)::int AS registered,
                coalesce(sum(es.capacity), 0)::int AS capacity
           FROM event_slots es
           JOIN bookings b ON b.id = es.booking_id
           JOIN rooms r ON r.id = b.room_id
          WHERE es.event_id = e.id
       ) s
      WHERE ($1::text IS NULL OR e.title ILIKE $1 OR h.org_name ILIKE $1)
        AND ($2::uuid IS NULL OR e.host_id = $2)
        AND (NOT $3::boolean OR EXISTS (
              SELECT 1 FROM event_slots w
               WHERE w.event_id = e.id
                 AND w.ends_at > coalesce($4::timestamptz, '-infinity')
                 AND w.starts_at < coalesce($5::timestamptz, 'infinity')))
        AND ($8::text IS NULL
             OR ($8 = 'headliners' AND s.headliner)
             OR h.org_type::text = $8)
        AND ($9::event_review_status IS NULL OR e.review_status = $9)
      ORDER BY coalesce(s.starts_at, e.preferred_starts_at) ${direction} NULLS LAST, e.title, e.id
      LIMIT $6 OFFSET $7`,
    [
      search ? `%${escapeLike(search)}%` : null,
      hostId ?? null,
      Boolean(slotsBetween),
      slotsBetween?.from ?? null,
      slotsBetween?.to ?? null,
      limit,
      offset,
      show ?? null,
      review ?? null,
    ],
  );
  return rows;
}

/** Fest days (campus clock) that still have a slot to come, with how many events each has. */
export async function listEventDays(db, { limit }) {
  const { rows } = await db.query(
    `SELECT to_char((starts_at AT TIME ZONE '${FEST_TIME_ZONE}')::date, 'YYYY-MM-DD') AS day,
            count(DISTINCT event_id)::int AS events
       FROM event_slots
      WHERE ends_at > now()
      GROUP BY 1
      ORDER BY 1
      LIMIT $1`,
    [limit],
  );
  return rows;
}

/** The event with its host and poster, or null. `lock` is 'UPDATE' or 'SHARE'. */
export async function findEvent(db, eventId, { lock } = {}) {
  const { rows } = await db.query(
    `SELECT ${EVENT_COLUMNS},
            EXISTS (SELECT 1 FROM registrations r JOIN event_slots s ON s.id = r.slot_id
                     WHERE s.event_id = e.id) AS has_registrations
       FROM events e
       JOIN users h ON h.id = e.host_id
       LEFT JOIN event_posters p ON p.event_id = e.id
      WHERE e.id = $1
      ${lock ? `FOR ${lock === 'UPDATE' ? 'UPDATE' : 'SHARE'} OF e` : ''}`,
    [eventId],
  );
  return rows[0] ?? null;
}

/** A new event, always a request waiting for an admin (the database insists). */
export async function insertEvent(
  db,
  { hostId, title, eventType, preferredStartsAt, details, feePaise, studentPasses },
) {
  const { rows } = await db.query(
    `INSERT INTO events (host_id, title, event_type, preferred_starts_at, details, fee_paise, student_passes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [hostId, title, eventType, preferredStartsAt, details, feePaise, studentPasses],
  );
  return rows[0].id;
}

/** Records an admin's decision on a pending event. The database stamps the time. */
export async function reviewEvent(db, eventId, { status, note, reviewedBy }) {
  await db.query(`UPDATE events SET review_status = $2, review_note = $3, reviewed_by = $4 WHERE id = $1`, [
    eventId,
    status,
    note ?? null,
    reviewedBy,
  ]);
}

const EVENT_FIELDS = Object.freeze({
  title: 'title',
  eventType: 'event_type',
  preferredStartsAt: 'preferred_starts_at',
  details: 'details',
  feePaise: 'fee_paise',
  studentPasses: 'student_passes',
});

/** Applies the given fields (keys of EVENT_FIELDS) to the event. */
export async function updateEvent(db, eventId, changes) {
  const fields = Object.keys(changes).filter((key) => key in EVENT_FIELDS);
  const assignments = fields.map((key, i) => `${EVENT_FIELDS[key]} = $${i + 2}`);
  await db.query(`UPDATE events SET ${assignments.join(', ')} WHERE id = $1`, [
    eventId,
    ...fields.map((key) => changes[key]),
  ]);
}

// ---------------------------------------------------------------------------
// Posters
// ---------------------------------------------------------------------------

export async function savePoster(db, { eventId, mimeType, bytes, uploadedBy }) {
  await db.query(
    `INSERT INTO event_posters (event_id, mime_type, bytes, uploaded_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (event_id) DO UPDATE
       SET mime_type = EXCLUDED.mime_type, bytes = EXCLUDED.bytes, uploaded_by = EXCLUDED.uploaded_by`,
    [eventId, mimeType, bytes, uploadedBy],
  );
}

/** The poster, with the event's host and review status so the caller can decide who sees it. */
export async function findPoster(db, eventId) {
  const { rows } = await db.query(
    `SELECT p.mime_type, p.bytes, p.etag, p.updated_at, e.host_id, e.review_status
       FROM event_posters p JOIN events e ON e.id = p.event_id
      WHERE p.event_id = $1`,
    [eventId],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

const SLOT_COLUMNS = `
  s.id, s.event_id, s.booking_id, s.starts_at, s.ends_at, s.capacity, s.registered_count,
  s.ends_at <= now() AS ended,
  r.id AS room_id, r.name AS room_name, r.building AS room_building`;

const SLOT_FROM = `
  FROM event_slots s
  JOIN bookings b ON b.id = s.booking_id
  JOIN rooms r ON r.id = b.room_id`;

/** An event's slots in time order, each saying whether viewerId registered for it. */
export async function listSlots(db, eventId, viewerId) {
  const { rows } = await db.query(
    `SELECT ${SLOT_COLUMNS},
            EXISTS (SELECT 1 FROM registrations x WHERE x.slot_id = s.id AND x.user_id = $2) AS viewer_registered
       ${SLOT_FROM}
      WHERE s.event_id = $1
      ORDER BY s.starts_at, s.id`,
    [eventId, viewerId],
  );
  return rows;
}

/** One slot of an event, with its event's host. `lock: true` holds the slot row FOR UPDATE. */
export async function findSlot(db, eventId, slotId, { lock = false } = {}) {
  const { rows } = await db.query(
    `SELECT ${SLOT_COLUMNS}, e.host_id, e.title AS event_title, e.fee_paise AS event_fee_paise
       ${SLOT_FROM}
       JOIN events e ON e.id = s.event_id
      WHERE s.id = $2 AND s.event_id = $1
      ${lock ? 'FOR UPDATE OF s' : ''}`,
    [eventId, slotId],
  );
  return rows[0] ?? null;
}

export async function insertSlot(db, eventId, { bookingId, startsAt, endsAt }) {
  const { rows } = await db.query(
    `INSERT INTO event_slots (event_id, booking_id, starts_at, ends_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [eventId, bookingId, startsAt, endsAt],
  );
  return rows[0].id;
}

/** Moves a slot to another booking and/or time. Capacity follows the room (see event_slots_guard). */
export async function updateSlot(db, slotId, { bookingId, startsAt, endsAt }) {
  await db.query(
    `UPDATE event_slots
        SET booking_id = coalesce($2, booking_id),
            starts_at  = coalesce($3, starts_at),
            ends_at    = coalesce($4, ends_at)
      WHERE id = $1`,
    [slotId, bookingId ?? null, startsAt ?? null, endsAt ?? null],
  );
}

export async function deleteSlot(db, slotId) {
  await db.query('DELETE FROM event_slots WHERE id = $1', [slotId]);
}

// ---------------------------------------------------------------------------
// Registrations and the attendee's own view
// ---------------------------------------------------------------------------

/** Registers the user. The database decides with_pass, takes the seat and issues any pass. */
/** The trigger copies the fee from the event and checks feeTxnId pays exactly that. */
export async function insertRegistration(db, slotId, userId, feeTxnId = null) {
  const { rows } = await db.query(
    `INSERT INTO registrations (slot_id, user_id, fee_txn_id) VALUES ($1, $2, $3)
     RETURNING id, slot_id, with_pass, fee_paise, created_at`,
    [slotId, userId, feeTxnId],
  );
  return rows[0];
}

/** Everyone registered for a slot. */
export async function registrantIds(db, slotId) {
  const { rows } = await db.query('SELECT user_id FROM registrations WHERE slot_id = $1', [slotId]);
  return rows.map((row) => row.user_id);
}

/** How full a slot is now. Read after a registration in the same transaction, it counts that one. */
export async function slotFill(db, slotId) {
  const { rows } = await db.query('SELECT registered_count, capacity FROM event_slots WHERE id = $1', [slotId]);
  return rows[0];
}

export async function isRegistered(db, slotId, userId) {
  const { rows } = await db.query('SELECT 1 FROM registrations WHERE slot_id = $1 AND user_id = $2', [slotId, userId]);
  return rows.length > 0;
}

export async function findWalletOfOwner(db, ownerId) {
  const { rows } = await db.query('SELECT id, status FROM wallets WHERE owner_id = $1', [ownerId]);
  return rows[0] ?? null;
}

/**
 * The ledger transaction for one attendee's fee for one slot. Its key is the
 * slot, so a second try at the same slot, even racing the first, finds the
 * key taken and gets null back instead of paying twice.
 */
export async function insertFeePayment(db, { userId, slot }) {
  const { rows } = await db.query(
    `INSERT INTO ledger_transactions (kind, idempotency_key, initiated_by, memo, metadata)
     VALUES ('event_fee', $1, $2, 'Event entry fee', $3)
     ON CONFLICT ON CONSTRAINT ledger_idempotency_unique DO NOTHING
     RETURNING id`,
    [`event-fee:${slot.id}`, userId, { eventId: slot.event_id, slotId: slot.id, eventTitle: slot.event_title }],
  );
  return rows[0]?.id ?? null;
}

const ATTENDEE_COLUMNS = `
  x.id AS registration_id, x.created_at AS registered_at, x.with_pass, x.fee_paise,
  s.id AS slot_id, s.starts_at, s.ends_at, s.ends_at <= now() AS ended,
  e.id AS event_id, e.title AS event_title,
  h.full_name AS host_name, h.org_name AS host_org,
  r.name AS room_name, r.building AS room_building,
  p.id AS pass_id, p.code AS pass_code, p.version AS pass_version, p.nonce AS pass_nonce,
  p.status AS pass_status,
  (SELECT max(c.checked_in_at) FROM check_ins c WHERE c.pass_id = p.id) AS pass_last_checked_in_at`;

const ATTENDEE_FROM = `
  FROM registrations x
  JOIN event_slots s ON s.id = x.slot_id
  JOIN events e ON e.id = s.event_id
  JOIN users h ON h.id = e.host_id
  JOIN bookings b ON b.id = s.booking_id
  JOIN rooms r ON r.id = b.room_id
  LEFT JOIN passes p ON p.registration_id = x.id`;

/** Everything the user registered for, in time order. */
export async function listSchedule(db, userId) {
  const { rows } = await db.query(
    `SELECT ${ATTENDEE_COLUMNS} ${ATTENDEE_FROM}
      WHERE x.user_id = $1
      ORDER BY s.starts_at, e.title, s.id`,
    [userId],
  );
  return rows;
}

/** One registration of the user's, with its pass if any. */
export async function findRegistration(db, registrationId, userId) {
  const { rows } = await db.query(`SELECT ${ATTENDEE_COLUMNS} ${ATTENDEE_FROM} WHERE x.id = $1 AND x.user_id = $2`, [
    registrationId,
    userId,
  ]);
  return rows[0] ?? null;
}

/** The pass, if it belongs to this user. Anyone else's pass is simply not found. */
export async function findPassOfHolder(db, passId, userId) {
  const { rows } = await db.query(`SELECT ${ATTENDEE_COLUMNS} ${ATTENDEE_FROM} WHERE p.id = $1 AND x.user_id = $2`, [
    passId,
    userId,
  ]);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Passes at the gate
// ---------------------------------------------------------------------------

/**
 * A pass by id or by code, with what the gate needs: holder, event, host,
 * slot and whether check-in is open. `lock` is 'SHARE' (check-in: a reissue
 * waits until this check-in is done) or 'UPDATE' (reissue).
 */
export async function findPassForGate(db, { passId, code }, { lock } = {}) {
  const { rows } = await db.query(
    `SELECT p.id, p.code, p.version, p.nonce, p.status, p.revoked_at, p.revoke_reason,
            u.id AS holder_id, u.full_name AS holder_name, u.role AS holder_role,
            split_part(btrim(u.full_name), ' ', 1) AS holder_first_name, u.student_id AS holder_student_id,
            s.id AS slot_id, s.starts_at, s.ends_at,
            now() < s.starts_at - interval '3 hours' AS too_early,
            now() >= s.ends_at AS ended,
            e.id AS event_id, e.title AS event_title, e.host_id
       FROM passes p
       JOIN registrations x ON x.id = p.registration_id
       JOIN users u ON u.id = x.user_id
       JOIN event_slots s ON s.id = x.slot_id
       JOIN events e ON e.id = s.event_id
      WHERE ${passId ? 'p.id = $1' : 'p.code = $1'}
      ${lock ? `FOR ${lock === 'UPDATE' ? 'UPDATE' : 'SHARE'} OF p` : ''}`,
    [passId ?? code],
  );
  return rows[0] ?? null;
}

/** A new version, nonce and code: every QR and code shown before stops working. */
export async function reissuePass(db, passId) {
  const { rows } = await db.query(
    `UPDATE passes
        SET version = version + 1, nonce = new_pass_nonce(), code = new_pass_code(), reissued_at = now()
      WHERE id = $1
      RETURNING id, version, status, reissued_at`,
    [passId],
  );
  return rows[0];
}

/**
 * Records the check-in, or returns null if this pass already checked in to
 * this event today. The UNIQUE constraint decides, so two gates scanning the
 * same pass at the same moment can't both succeed: the second waits for the
 * first to commit, then finds the row.
 */
export async function insertCheckIn(db, { passId, gate, method, checkedInBy }) {
  const { rows } = await db.query(
    `INSERT INTO check_ins (pass_id, gate, method, checked_in_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT ON CONSTRAINT check_ins_once_per_day DO NOTHING
     RETURNING id, checked_in_at, gate, method`,
    [passId, gate, method, checkedInBy],
  );
  return rows[0] ?? null;
}

/** How many passes were checked in today, on the campus calendar, at every event. */
export async function countCheckInsToday(db) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM check_ins
      WHERE checked_in_on = (now() AT TIME ZONE '${FEST_TIME_ZONE}')::date`,
  );
  return rows[0].n;
}

const OPEN_NOW = `now() >= s.starts_at - interval '3 hours' AND now() < s.ends_at`;

/**
 * Across every event: how many slots are taking check-ins now, and how many
 * of their pass holders haven't come through the gate yet.
 */
export async function openSlotTotals(db) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS slots,
            coalesce(sum(greatest(
              (SELECT count(*) FROM registrations x WHERE x.slot_id = s.id AND x.with_pass)
                - (SELECT count(DISTINCT c.pass_id) FROM check_ins c WHERE c.slot_id = s.id),
              0)), 0)::int AS still_to_come
       FROM event_slots s
      WHERE ${OPEN_NOW}`,
  );
  return rows[0];
}

/**
 * The slots taking check-ins now, soonest first: from 3 hours before they
 * start until they end. Each with its registrations, those holding a pass,
 * and the passes checked in for it. `eventId` narrows it to one event.
 */
export async function listOpenSlots(db, { eventId, limit }) {
  const { rows } = await db.query(
    `SELECT s.id AS slot_id, s.starts_at, s.ends_at, s.registered_count AS registered,
            r.name AS room_name, r.building AS room_building,
            e.id AS event_id, e.title AS event_title,
            (SELECT count(*)::int FROM registrations x WHERE x.slot_id = s.id AND x.with_pass) AS with_pass,
            (SELECT count(DISTINCT c.pass_id)::int FROM check_ins c WHERE c.slot_id = s.id) AS checked_in
       FROM event_slots s
       JOIN events e ON e.id = s.event_id
       JOIN bookings b ON b.id = s.booking_id
       JOIN rooms r ON r.id = b.room_id
      WHERE ${OPEN_NOW} AND ($1::uuid IS NULL OR e.id = $1)
      ORDER BY s.starts_at, e.title, s.id
      LIMIT $2`,
    [eventId ?? null, limit],
  );
  return rows;
}

/** Today's check-in for this pass and event (campus calendar), with who scanned it. */
export async function findTodaysCheckIn(db, passId, eventId) {
  const { rows } = await db.query(
    `SELECT c.id, c.checked_in_at, c.gate, c.method, u.full_name AS checked_in_by_name
       FROM check_ins c
       JOIN users u ON u.id = c.checked_in_by
      WHERE c.pass_id = $1 AND c.event_id = $2
        AND c.checked_in_on = (now() AT TIME ZONE '${FEST_TIME_ZONE}')::date`,
    [passId, eventId],
  );
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Who registered (the organiser's view)
// ---------------------------------------------------------------------------

// One row per registration for an event, with the attendee's first name and
// student ID only, and where their pass stands: no pass needed (none), ready,
// used (checked in), not used (the slot ended first) or, for the few passes
// withdrawn before passes stopped being cancellable, withdrawn.
const ATTENDEE_ROWS = `
  SELECT x.id, x.created_at AS registered_at,
         split_part(btrim(u.full_name), ' ', 1) AS first_name, u.student_id, u.role::text AS role,
         s.id AS slot_id, s.starts_at, s.ends_at,
         p.code AS pass_code, ci.checked_in_at,
         CASE WHEN p.id IS NULL THEN 'none'
              WHEN p.status = 'revoked' THEN 'withdrawn'
              WHEN ci.checked_in_at IS NOT NULL THEN 'used'
              WHEN s.ends_at <= now() THEN 'unused'
              ELSE 'ready' END AS pass_state
    FROM registrations x
    JOIN event_slots s ON s.id = x.slot_id
    JOIN users u ON u.id = x.user_id
    LEFT JOIN passes p ON p.registration_id = x.id
    LEFT JOIN LATERAL (
      SELECT min(c.checked_in_at) AS checked_in_at FROM check_ins c WHERE c.pass_id = p.id
    ) ci ON true
   WHERE s.event_id = $1`;

// A search matches the first name or student ID anywhere, or a whole pass code.
const ATTENDEE_FILTER = `
  WHERE ($2::uuid IS NULL OR slot_id = $2)
    AND ($3::text IS NULL OR pass_state = $3)
    AND ($4::text IS NULL OR first_name ILIKE $4 OR student_id ILIKE $4 OR pass_code = $5::text)`;

function attendeeParams(eventId, { slotId, pass, search, passCode }) {
  return [
    eventId,
    slotId ?? null,
    pass && pass !== 'all' ? pass : null,
    search ? `%${escapeLike(search)}%` : null,
    passCode ?? null,
  ];
}

const ATTENDEE_ORDER = 'ORDER BY starts_at, lower(first_name), registered_at, id';

/** One page of an event's registrations, by slot then first name, and how many match in all. */
export async function listAttendees(db, eventId, filters, { limit, offset }) {
  const params = attendeeParams(eventId, filters);
  const [page, count] = await Promise.all([
    db.query(`WITH a AS (${ATTENDEE_ROWS}) SELECT * FROM a ${ATTENDEE_FILTER} ${ATTENDEE_ORDER} LIMIT $6 OFFSET $7`, [
      ...params,
      limit,
      offset,
    ]),
    db.query(`WITH a AS (${ATTENDEE_ROWS}) SELECT count(*)::int AS n FROM a ${ATTENDEE_FILTER}`, params),
  ]);
  return { rows: page.rows, total: count.rows[0].n };
}

/** Every matching registration, for the download (capped, as a guard). */
export async function allAttendees(db, eventId, filters, cap) {
  const { rows } = await db.query(
    `WITH a AS (${ATTENDEE_ROWS}) SELECT * FROM a ${ATTENDEE_FILTER} ${ATTENDEE_ORDER} LIMIT $6`,
    [...attendeeParams(eventId, filters), cap],
  );
  return rows;
}

/** Registrations, passes held (not withdrawn) and passes checked in, for one event. */
export async function attendeeTotals(db, eventId) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS registrations,
            count(p.id) FILTER (WHERE p.status = 'active')::int AS passes,
            count(p.id) FILTER (WHERE EXISTS (SELECT 1 FROM check_ins c WHERE c.pass_id = p.id))::int AS checked_in
       FROM registrations x
       JOIN event_slots s ON s.id = x.slot_id
       LEFT JOIN passes p ON p.registration_id = x.id
      WHERE s.event_id = $1`,
    [eventId],
  );
  return rows[0];
}

/** The newest registrations and check-ins for one event, together, newest first. */
export async function latestAttendeeActivity(db, eventId, limit) {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT 'registered' AS kind, x.created_at AS at, x.id AS registration_id,
              split_part(btrim(u.full_name), ' ', 1) AS first_name, u.student_id,
              s.id AS slot_id, s.starts_at, s.ends_at
         FROM registrations x
         JOIN event_slots s ON s.id = x.slot_id
         JOIN users u ON u.id = x.user_id
        WHERE s.event_id = $1
       UNION ALL
       SELECT 'checked_in', c.checked_in_at, x.id,
              split_part(btrim(u.full_name), ' ', 1), u.student_id,
              s.id, s.starts_at, s.ends_at
         FROM check_ins c
         JOIN passes p ON p.id = c.pass_id
         JOIN registrations x ON x.id = p.registration_id
         JOIN users u ON u.id = x.user_id
         JOIN event_slots s ON s.id = c.slot_id
        WHERE c.event_id = $1
     ) activity
     ORDER BY at DESC, kind, registration_id
     LIMIT $2`,
    [eventId, limit],
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Statistics across an organiser's events ($1: the host, or null for every event)
// ---------------------------------------------------------------------------

/**
 * Per event with slots: its host, slots, seats, registrations, passes
 * checked in, and for show-up, the passes in slots that have started and how
 * many of those came. Withdrawn passes count in neither.
 */
export async function statsByEvent(db, hostId) {
  const { rows } = await db.query(
    `SELECT e.id, e.title, h.id AS host_id, coalesce(h.org_name, h.full_name) AS host_name,
            count(*)::int AS slots,
            sum(s.capacity)::int AS seats,
            sum(s.registered_count)::int AS registered,
            min(s.starts_at) AS first_starts_at,
            sum(p.came)::int AS checked_in,
            sum(p.due) FILTER (WHERE s.starts_at <= now())::int AS passes_due,
            sum(p.came) FILTER (WHERE s.starts_at <= now())::int AS came
       FROM events e
       JOIN users h ON h.id = e.host_id
       JOIN event_slots s ON s.event_id = e.id
       CROSS JOIN LATERAL (
         SELECT count(*) AS due,
                count(*) FILTER (WHERE EXISTS (SELECT 1 FROM check_ins c WHERE c.pass_id = ps.id)) AS came
           FROM registrations x
           JOIN passes ps ON ps.registration_id = x.id AND ps.status = 'active'
          WHERE x.slot_id = s.id
       ) p
      WHERE ($1::uuid IS NULL OR e.host_id = $1)
      GROUP BY e.id, e.title, h.id
      ORDER BY e.title, e.id`,
    [hostId],
  );
  return rows;
}

/** Every club, department or other account that hosts an event with slots, by name: the admin's club picker. */
export async function statsHosts(db) {
  const { rows } = await db.query(
    `SELECT h.id, coalesce(h.org_name, h.full_name) AS name, h.org_type
       FROM users h
      WHERE EXISTS (SELECT 1 FROM events e JOIN event_slots s ON s.event_id = e.id WHERE e.host_id = h.id)
      ORDER BY 2, 1`,
  );
  return rows;
}

/** New registrations per event per day on the campus clock. */
export async function registrationsByDay(db, hostId) {
  const { rows } = await db.query(
    `SELECT s.event_id, to_char(x.created_at AT TIME ZONE '${FEST_TIME_ZONE}', 'YYYY-MM-DD') AS day, count(*)::int AS n
       FROM registrations x
       JOIN event_slots s ON s.id = x.slot_id
       JOIN events e ON e.id = s.event_id
      WHERE ($1::uuid IS NULL OR e.host_id = $1)
      GROUP BY 1, 2
      ORDER BY 2, 1`,
    [hostId],
  );
  return rows;
}

/** Registrations by who (students or guests) and whether they hold a pass. */
export async function registrationsByWho(db, hostId) {
  const { rows } = await db.query(
    `SELECT count(*) FILTER (WHERE u.role = 'student')::int AS students,
            count(*) FILTER (WHERE u.role = 'visitor')::int AS guests,
            count(*) FILTER (WHERE x.with_pass)::int AS with_pass,
            count(*) FILTER (WHERE NOT x.with_pass)::int AS without_pass
       FROM registrations x
       JOIN users u ON u.id = x.user_id
       JOIN event_slots s ON s.id = x.slot_id
       JOIN events e ON e.id = s.event_id
      WHERE ($1::uuid IS NULL OR e.host_id = $1)`,
    [hostId],
  );
  return rows[0];
}

/**
 * Footfall by hour of the day on the campus clock, summed over every day:
 * check-ins at the hour they happened, registrations without a pass at their
 * slot's start hour (as footfall counts them).
 */
export async function footfallByHourOfDay(db, hostId) {
  const { rows } = await db.query(
    `SELECT hour, sum(checked_in)::int AS checked_in, sum(without_pass)::int AS without_pass
       FROM (
         SELECT extract(hour FROM c.checked_in_at AT TIME ZONE '${FEST_TIME_ZONE}')::int AS hour,
                count(*) AS checked_in, 0 AS without_pass
           FROM check_ins c
           JOIN events e ON e.id = c.event_id
          WHERE ($1::uuid IS NULL OR e.host_id = $1)
          GROUP BY 1
         UNION ALL
         SELECT extract(hour FROM s.starts_at AT TIME ZONE '${FEST_TIME_ZONE}')::int, 0, count(*)
           FROM registrations x
           JOIN event_slots s ON s.id = x.slot_id
           JOIN events e ON e.id = s.event_id
          WHERE ($1::uuid IS NULL OR e.host_id = $1) AND NOT x.with_pass
          GROUP BY 1
       ) counts
      GROUP BY hour`,
    [hostId],
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Footfall
// ---------------------------------------------------------------------------

/**
 * Per slot: pass holders who checked in (each counted once), and people
 * registered without a pass, who are counted as attending.
 */
export async function footfallBySlot(db, eventId) {
  const { rows } = await db.query(
    `SELECT s.id, s.starts_at, s.ends_at, s.capacity, s.registered_count, r.name AS room_name,
            (SELECT count(DISTINCT c.pass_id) FROM check_ins c WHERE c.slot_id = s.id)::int AS checked_in,
            (SELECT count(*) FROM registrations x WHERE x.slot_id = s.id AND NOT x.with_pass)::int AS without_pass
       ${SLOT_FROM}
      WHERE s.event_id = $1
      ORDER BY s.starts_at, s.id`,
    [eventId],
  );
  return rows;
}

/**
 * By campus-clock hour: check-ins at the hour they happened, registrations
 * without a pass at their slot's start hour. (IST is UTC+5:30, so hours
 * must be cut in IST, not UTC.)
 */
export async function footfallByHour(db, eventId) {
  const { rows } = await db.query(
    `SELECT hour, sum(checked_in)::int AS checked_in, sum(without_pass)::int AS without_pass
       FROM (
         SELECT date_trunc('hour', c.checked_in_at, '${FEST_TIME_ZONE}') AS hour, count(*) AS checked_in, 0 AS without_pass
           FROM check_ins c
          WHERE c.event_id = $1
          GROUP BY 1
         UNION ALL
         SELECT date_trunc('hour', s.starts_at, '${FEST_TIME_ZONE}'), 0, count(*)
           FROM registrations x
           JOIN event_slots s ON s.id = x.slot_id
          WHERE s.event_id = $1 AND NOT x.with_pass
          GROUP BY 1
       ) counts
      GROUP BY hour
      ORDER BY hour`,
    [eventId],
  );
  return rows;
}
