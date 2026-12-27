import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { roomNotFound } from './rooms.js';

export const BOOKING_STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'cancelled']);

const BOOKING_SELECT = `
  SELECT b.id, b.title, b.purpose, b.starts_at, b.ends_at, b.expected_headcount, b.requirements,
         b.notes, b.status, b.created_at, b.reviewed_by, b.reviewed_at, b.review_note,
         b.cancelled_by, b.cancelled_at, b.cancel_reason,
         r.id AS room_id, r.name AS room_name, r.building AS room_building, r.capacity AS room_capacity,
         u.id AS requester_id, u.full_name AS requester_name, u.org_name AS requester_org,
         rv.full_name AS reviewer_name, cb.full_name AS canceller_name
    FROM bookings b
    JOIN rooms r ON r.id = b.room_id
    JOIN users u ON u.id = b.requested_by
    LEFT JOIN users rv ON rv.id = b.reviewed_by
    LEFT JOIN users cb ON cb.id = b.cancelled_by`;

function toBooking(row) {
  return {
    id: row.id,
    room: { id: row.room_id, name: row.room_name, building: row.room_building, capacity: row.room_capacity },
    title: row.title,
    purpose: row.purpose,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    expectedHeadcount: row.expected_headcount,
    requirements: row.requirements,
    notes: row.notes,
    status: row.status,
    requestedBy: { id: row.requester_id, name: row.requester_name, orgName: row.requester_org },
    review: row.reviewed_at
      ? { by: { id: row.reviewed_by, name: row.reviewer_name }, at: row.reviewed_at, note: row.review_note }
      : null,
    cancellation: row.cancelled_at
      ? { by: { id: row.cancelled_by, name: row.canceller_name }, at: row.cancelled_at, reason: row.cancel_reason }
      : null,
    createdAt: row.created_at,
  };
}

async function loadBooking(db, id) {
  const { rows } = await db.query(`${BOOKING_SELECT} WHERE b.id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * A club asks for a room. The request is checked against the room (exists,
 * open, big enough) and against approved bookings, so a club learns at once
 * that a slot is taken. Competing *pending* requests are fine: an admin
 * picks one. The real guarantee is at approval time, in the database.
 */
export async function requestBooking({ club, booking, req }) {
  const { roomId, startsAt, endsAt, expectedHeadcount } = booking;

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, name, capacity, is_active, $2::timestamptz > now() AS in_future
         FROM rooms WHERE id = $1`,
      [roomId, startsAt],
    );
    const room = rows[0];
    if (!room) throw roomNotFound();
    if (!room.is_active) throw new HttpError(409, `${room.name} is not open for booking`, { code: 'room_inactive' });
    if (!room.in_future) throw new HttpError(422, 'The slot must start in the future', { code: 'booking_in_past' });
    if (expectedHeadcount > room.capacity) {
      throw new HttpError(422, `${room.name} holds ${room.capacity} people`, {
        code: 'over_capacity',
        details: { capacity: room.capacity },
      });
    }

    const clash = await findApprovedClash(client, { roomId, startsAt, endsAt });
    if (clash) {
      throw new HttpError(409, `${room.name} is already booked for part of that time`, {
        code: 'slot_taken',
        details: { conflictsWith: clash },
      });
    }

    const { rows: inserted } = await client.query(
      `INSERT INTO bookings (room_id, requested_by, title, purpose, starts_at, ends_at,
                             expected_headcount, requirements, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        roomId,
        club.id,
        booking.title,
        booking.purpose,
        startsAt,
        endsAt,
        expectedHeadcount,
        booking.requirements,
        booking.notes ?? null,
      ],
    );
    const id = inserted[0].id;

    await audit(client, {
      actor: club,
      action: 'booking.request',
      entityType: 'booking',
      entityId: id,
      details: { roomId, startsAt, endsAt, expectedHeadcount },
      req,
    });
    return toBooking(await loadBooking(client, id));
  });
}

/** Clubs see their own requests; admins see everyone's. */
export async function listBookings({ user, status, roomId, from, to, limit = 100 }) {
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };

  if (user.role !== 'admin') add('b.requested_by = ?', user.id);
  if (status) add('b.status = ?', status);
  if (roomId) add('b.room_id = ?', roomId);
  if (from) add('b.ends_at > ?', from);
  if (to) add('b.starts_at < ?', to);
  params.push(limit);

  const { rows } = await pool.query(
    `${BOOKING_SELECT}
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY b.starts_at, b.created_at
     LIMIT $${params.length}`,
    params,
  );
  return rows.map(toBooking);
}

export async function getBooking({ user, id }) {
  const row = await loadBooking(pool, id);
  if (!row || (user.role !== 'admin' && row.requester_id !== user.id)) throw bookingNotFound();
  return toBooking(row);
}

/**
 * Admin approves a pending request. The UPDATE to 'approved' is where the
 * booking_no_overlap exclusion constraint (btree_gist) applies: if any
 * approved booking for the same room overlaps this slot, Postgres refuses
 * the row. Two admins approving overlapping requests at the same moment
 * cannot both win: the second waits for the first to commit, then fails.
 */
export async function approveBooking({ admin, id, note, req }) {
  try {
    return await withTransaction(async (client) => {
      // Approvals for one room take turns. Without this, two approvals can
      // each add their row to the exclusion index before either one checks,
      // each then waits for the other, and Postgres aborts one with "deadlock
      // detected" instead of the constraint's clean 23P01. Holding the room
      // row means the second approval starts after the first has committed,
      // so its check finds the winner straight away. The constraint is still
      // what forbids the overlap; this only makes the loser fail cleanly.
      // NO KEY UPDATE does not block the KEY SHARE lock that a new booking
      // request takes on the room through its foreign key.
      await client.query(
        `SELECT 1 FROM rooms r JOIN bookings b ON b.room_id = r.id
          WHERE b.id = $1
            FOR NO KEY UPDATE OF r`,
        [id],
      );
      const { rows } = await client.query(
        `UPDATE bookings b
            SET status = 'approved', reviewed_by = $2, reviewed_at = now(), review_note = $3
          WHERE b.id = $1 AND b.status = 'pending' AND b.starts_at > now()
            AND EXISTS (SELECT 1 FROM rooms r WHERE r.id = b.room_id AND r.is_active)
          RETURNING b.id`,
        [id, admin.id, note ?? null],
      );
      if (!rows[0]) throw await whyNotReviewable(client, id, { approving: true });

      await audit(client, {
        actor: admin,
        action: 'booking.approve',
        entityType: 'booking',
        entityId: id,
        details: { note: note ?? null },
        req,
      });
      return toBooking(await loadBooking(client, id));
    });
  } catch (err) {
    if (err.constraint !== 'booking_no_overlap') throw err;

    // The transaction is rolled back; look up who holds the slot so the
    // admin can see why, and record the refused approval.
    const booking = await loadBooking(pool, id);
    const clash = await findApprovedClash(pool, {
      roomId: booking.room_id,
      startsAt: booking.starts_at,
      endsAt: booking.ends_at,
      excludeId: id,
    });
    await audit(pool, {
      actor: admin,
      action: 'booking.approve_conflict',
      entityType: 'booking',
      entityId: id,
      details: { conflictsWith: clash?.id ?? null },
      req,
    }).catch(() => {});
    throw new HttpError(409, 'Another approved booking already holds part of this slot', {
      code: 'booking_conflict',
      details: { conflictsWith: clash },
    });
  }
}

/** Admin turns down a pending request, with a reason the club will see. */
export async function rejectBooking({ admin, id, note, req }) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE bookings
          SET status = 'rejected', reviewed_by = $2, reviewed_at = now(), review_note = $3
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [id, admin.id, note],
    );
    if (!rows[0]) throw await whyNotReviewable(client, id, { approving: false });

    await audit(client, {
      actor: admin,
      action: 'booking.reject',
      entityType: 'booking',
      entityId: id,
      details: { note },
      req,
    });
    return toBooking(await loadBooking(client, id));
  });
}

/**
 * The requesting club (or an admin) withdraws a pending or approved booking
 * before it starts. Cancelling an approved booking frees the slot, so a
 * competing request can then be approved.
 */
export async function cancelBooking({ user, id, reason, req }) {
  const isAdmin = user.role === 'admin';
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE bookings
          SET status = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3
        WHERE id = $1 AND status IN ('pending', 'approved') AND starts_at > now()
          AND ($4::boolean OR requested_by = $2)
        RETURNING id`,
      [id, user.id, reason ?? null, isAdmin],
    );
    if (!rows[0]) {
      const { rows: found } = await client.query(
        'SELECT status, requested_by, starts_at > now() AS in_future FROM bookings WHERE id = $1',
        [id],
      );
      const b = found[0];
      if (!b || (!isAdmin && b.requested_by !== user.id)) throw bookingNotFound();
      if (!['pending', 'approved'].includes(b.status)) {
        throw new HttpError(409, `This booking is already ${b.status}`, {
          code: 'booking_not_cancellable',
          details: { status: b.status },
        });
      }
      if (!b.in_future) throw bookingStarted();
      throw new HttpError(409, 'This booking could not be cancelled. Try again', { code: 'booking_unavailable' });
    }

    await audit(client, {
      actor: user,
      action: 'booking.cancel',
      entityType: 'booking',
      entityId: id,
      details: { reason: reason ?? null },
      req,
    });
    return toBooking(await loadBooking(client, id));
  });
}

// The approved booking (if any) that overlaps this slot in this room.
async function findApprovedClash(db, { roomId, startsAt, endsAt, excludeId = null }) {
  const { rows } = await db.query(
    `SELECT b.id, b.title, b.starts_at, b.ends_at, coalesce(u.org_name, u.full_name) AS organiser
       FROM bookings b
       JOIN users u ON u.id = b.requested_by
      WHERE b.room_id = $1 AND b.status = 'approved'
        AND b.slot && tstzrange($2::timestamptz, $3::timestamptz, '[)')
        AND b.id IS DISTINCT FROM $4::uuid
      ORDER BY b.starts_at
      LIMIT 1`,
    [roomId, startsAt, endsAt, excludeId],
  );
  const c = rows[0];
  return c ? { id: c.id, title: c.title, startsAt: c.starts_at, endsAt: c.ends_at, organiser: c.organiser } : null;
}

// Why a conditional review UPDATE matched nothing.
async function whyNotReviewable(db, id, { approving }) {
  const { rows } = await db.query(
    `SELECT b.status, b.starts_at > now() AS in_future, r.is_active AS room_active
       FROM bookings b JOIN rooms r ON r.id = b.room_id
      WHERE b.id = $1`,
    [id],
  );
  const b = rows[0];
  if (!b) return bookingNotFound();
  if (b.status !== 'pending') {
    return new HttpError(409, `This booking is already ${b.status}`, {
      code: 'booking_not_pending',
      details: { status: b.status },
    });
  }
  if (approving && !b.in_future) return bookingStarted();
  if (approving && !b.room_active)
    return new HttpError(409, 'The room is not open for booking', { code: 'room_inactive' });
  return new HttpError(409, 'This booking could not be updated. Try again', { code: 'booking_unavailable' });
}

const bookingNotFound = () => new HttpError(404, 'Booking not found', { code: 'booking_not_found' });
const bookingStarted = () => new HttpError(409, 'This booking has already started', { code: 'booking_started' });
