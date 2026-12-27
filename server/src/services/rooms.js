import { pool, withTransaction } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';

export const ROOM_KINDS = Object.freeze(['auditorium', 'seminar_hall', 'classroom', 'lab', 'open_air', 'other']);

const ROOM_COLUMNS = 'r.id, r.name, r.building, r.kind, r.capacity, r.amenities, r.is_active';

function toRoom(row) {
  const room = {
    id: row.id,
    name: row.name,
    building: row.building,
    kind: row.kind,
    capacity: row.capacity,
    amenities: row.amenities,
    isActive: row.is_active,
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
       RETURNING id, name, building, kind, capacity, amenities, is_active`,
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

export async function updateRoom({ admin, roomId, changes, req }) {
  const fields = Object.keys(changes).filter((key) => key in UPDATABLE);
  if (fields.length === 0) throw new HttpError(400, 'Nothing to change', { code: 'validation_failed' });

  return withTransaction(async (client) => {
    const assignments = fields.map((key, i) => `${UPDATABLE[key]} = $${i + 2}`);
    const { rows } = await client.query(
      `UPDATE rooms SET ${assignments.join(', ')} WHERE id = $1
       RETURNING id, name, building, kind, capacity, amenities, is_active`,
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

async function findRoom(db, roomId) {
  const { rows } = await db.query(`SELECT ${ROOM_COLUMNS} FROM rooms r WHERE r.id = $1`, [roomId]);
  if (!rows[0]) throw roomNotFound();
  return rows[0];
}

export const roomNotFound = () => new HttpError(404, 'Room not found', { code: 'room_not_found' });
