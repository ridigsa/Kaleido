import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { ConflictError, HttpError } from '../lib/errors.js';

export const ROOM_KINDS = Object.freeze(['auditorium', 'seminar_hall', 'classroom', 'lab', 'open_air', 'other']);

const ROOM_COLUMNS = 'r.id, r.name, r.building, r.kind, r.capacity, r.amenities, r.is_active, r.is_headline';
const RETURNED = 'id, name, building, kind, capacity, amenities, is_active, is_headline';
const FEST_TIME_ZONE = 'Asia/Kolkata';
// The moment a campus day (YYYY-MM-DD) starts: midnight on the campus clock.
const DAY_STARTS = (param) => `(${param}::date::timestamp AT TIME ZONE '${FEST_TIME_ZONE}')`;

function toRoom(row) {
  const room = {
    id: row.id,
    name: row.name,
    building: row.building,
    kind: row.kind,
    capacity: row.capacity,
    amenities: row.amenities,
    isActive: row.is_active,
    // The main auditorium and the library lawn stage: the Events page leads with them.
    isHeadline: row.is_headline,
  };
  if (row.available !== undefined && row.available !== null) {
    room.available = row.available;
    room.pendingRequests = row.pending_requests;
  }
  return room;
}

/**
 * Rooms, smallest suitable first when a headcount is given. With a slot
 * (startsAt and endsAt), each room also says whether it is free then:
 * available is false if an approved booking overlaps the slot, and
 * pendingRequests counts the requests competing for it.
 */
export async function listRooms({ startsAt = null, endsAt = null, minCapacity = 1, includeInactive = false }) {
  const { rows } = await pool.query(
    `SELECT ${ROOM_COLUMNS},
            CASE WHEN $1::timestamptz IS NULL THEN NULL ELSE NOT EXISTS (
              SELECT 1 FROM bookings b
               WHERE b.room_id = r.id AND b.status = 'approved'
                 AND b.slot && tstzrange($1::timestamptz, $2::timestamptz, '[)')
            ) END AS available,
            CASE WHEN $1::timestamptz IS NULL THEN NULL ELSE (
              SELECT count(*)::int FROM bookings b
               WHERE b.room_id = r.id AND b.status = 'pending'
                 AND b.slot && tstzrange($1::timestamptz, $2::timestamptz, '[)')
            ) END AS pending_requests
       FROM rooms r
      WHERE ($3::boolean OR r.is_active) AND r.capacity >= $4
      ORDER BY r.capacity, r.name`,
    [startsAt, endsAt, includeInactive, minCapacity],
  );
  return rows.map(toRoom);
}

/** Approved bookings in one room between from and to: the room's public timetable. */
export async function getRoomSchedule({ roomId, from, to }) {
  const room = await findRoom(pool, roomId);
  const { rows } = await pool.query(
    `SELECT b.id, b.title, b.starts_at, b.ends_at, coalesce(u.org_name, u.full_name) AS organiser
       FROM bookings b
       JOIN users u ON u.id = b.requested_by
      WHERE b.room_id = $1 AND b.status = 'approved'
        AND b.slot && tstzrange($2::timestamptz, $3::timestamptz, '[)')
      ORDER BY b.starts_at`,
    [roomId, from, to],
  );
  return {
    room: toRoom(room),
    from,
    to,
    bookings: rows.map((b) => ({
      id: b.id,
      title: b.title,
      startsAt: b.starts_at,
      endsAt: b.ends_at,
      organiser: b.organiser,
    })),
  };
}

export async function createRoom({ admin, room, req }) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO rooms (name, building, kind, capacity, amenities)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${RETURNED}`,
      [room.name, room.building ?? null, room.kind, room.capacity, room.amenities],
    );
    await audit(client, {
      actor: admin,
      action: 'room.create',
      entityType: 'room',
      entityId: rows[0].id,
      details: room,
      req,
    });
    return toRoom(rows[0]);
  });
}

const UPDATABLE = {
  name: 'name',
  building: 'building',
  kind: 'kind',
  capacity: 'capacity',
  amenities: 'amenities',
  isActive: 'is_active',
};

/**
 * Changes a room. Switching it off is refused while it has approved bookings
 * still to come, and the refusal names them. The room row is locked first,
 * as approving a booking locks it, so an approval and a switch-off at the
 * same moment run one after the other: whichever comes second sees the
 * first. Pending requests for a switched-off room can no longer be approved.
 */
export async function updateRoom({ admin, roomId, changes, req }) {
  const fields = Object.keys(changes).filter((key) => key in UPDATABLE);
  if (fields.length === 0) throw new HttpError(400, 'Nothing to change', { code: 'validation_failed' });

  return withTransaction(async (client) => {
    if (changes.isActive === false) {
      const room = await findRoom(client, roomId, { lock: true });
      const ahead = await bookingsAhead(client, roomId);
      if (room.is_active && ahead.length > 0) throw roomHasBookings(room, ahead);
    }
    const assignments = fields.map((key, i) => `${UPDATABLE[key]} = $${i + 2}`);
    const { rows } = await client.query(
      `UPDATE rooms SET ${assignments.join(', ')} WHERE id = $1
       RETURNING ${RETURNED}`,
      [roomId, ...fields.map((key) => changes[key])],
    );
    if (!rows[0]) throw roomNotFound();
    await audit(client, {
      actor: admin,
      action: 'room.update',
      entityType: 'room',
      entityId: roomId,
      details: changes,
      req,
    });
    return toRoom(rows[0]);
  });
}

async function findRoom(db, roomId, { lock = false } = {}) {
  const { rows } = await db.query(
    `SELECT ${ROOM_COLUMNS} FROM rooms r WHERE r.id = $1 ${lock ? 'FOR NO KEY UPDATE' : ''}`,
    [roomId],
  );
  if (!rows[0]) throw roomNotFound();
  return rows[0];
}

/** The room's approved bookings that haven't ended, soonest first. */
async function bookingsAhead(db, roomId) {
  const { rows } = await db.query(
    `SELECT id, title, starts_at, ends_at FROM bookings
      WHERE room_id = $1 AND status = 'approved' AND ends_at > now()
      ORDER BY starts_at, id`,
    [roomId],
  );
  return rows;
}

const SHOWN_IN_MESSAGE = 3;
const whenFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: FEST_TIME_ZONE,
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function roomHasBookings(room, ahead) {
  const named = ahead.slice(0, SHOWN_IN_MESSAGE).map((b) => `${b.title} (${whenFormat.format(b.starts_at)})`);
  const more = ahead.length > SHOWN_IN_MESSAGE ? ` and ${ahead.length - SHOWN_IN_MESSAGE} more` : '';
  const count = ahead.length === 1 ? '1 booking' : `${ahead.length} bookings`;
  return new ConflictError(
    `${room.name} can't be switched off: it has ${count} still to come: ${named.join(', ')}${more}`,
    {
      code: 'room_has_bookings',
      details: {
        bookings: ahead.map((b) => ({ id: b.id, title: b.title, startsAt: b.starts_at, endsAt: b.ends_at })),
      },
    },
  );
}

/**
 * One campus day across every room: the rooms with approved bookings that
 * day (by name), each with those bookings and the event each is for; and,
 * for today whatever day is asked, how many rooms are booked and how many
 * open rooms are free right now.
 */
export async function getTimetable({ day }) {
  const [bookings, today] = await Promise.all([
    pool.query(
      `SELECT ${ROOM_COLUMNS},
              b.id AS booking_id, b.title, b.starts_at, b.ends_at, e.id AS event_id, e.title AS event_title,
              coalesce(u.org_name, u.full_name) AS organiser
         FROM bookings b
         JOIN rooms r ON r.id = b.room_id
         JOIN users u ON u.id = b.requested_by
         LEFT JOIN events e ON e.id = b.event_id
        WHERE b.status = 'approved'
          AND b.slot && tstzrange(${DAY_STARTS('$1')}, ${DAY_STARTS('$1')} + interval '1 day', '[)')
        ORDER BY r.name, r.id, b.starts_at`,
      [day],
    ),
    pool.query(
      `SELECT (SELECT count(DISTINCT b.room_id)::int FROM bookings b
                WHERE b.status = 'approved'
                  AND b.slot && tstzrange(${DAY_STARTS('$1')}, ${DAY_STARTS('$1')} + interval '1 day', '[)')
              ) AS booked_rooms,
              (SELECT count(*)::int FROM rooms r
                WHERE r.is_active AND NOT EXISTS (
                  SELECT 1 FROM bookings b WHERE b.room_id = r.id AND b.status = 'approved' AND b.slot @> now()
                )) AS free_now`,
      [campusToday()],
    ),
  ]);

  const rooms = [];
  for (const row of bookings.rows) {
    if (rooms.at(-1)?.id !== row.id) rooms.push({ ...toRoom(row), bookings: [] });
    rooms.at(-1).bookings.push({
      id: row.booking_id,
      title: row.title,
      eventId: row.event_id,
      eventTitle: row.event_title,
      organiser: row.organiser,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
    });
  }
  return {
    day,
    rooms,
    today: { bookedRooms: today.rows[0].booked_rooms, freeNow: today.rows[0].free_now },
  };
}

const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: FEST_TIME_ZONE });
/** Today on the campus clock, as YYYY-MM-DD. */
export const campusToday = (now = new Date()) => dayKey.format(now);

export const roomNotFound = () => new HttpError(404, 'Room not found', { code: 'room_not_found' });
