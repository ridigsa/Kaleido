// Demo events, so every page has something to show on a fresh database.
// Dates are counted from the day the seed runs (in IST), so the events are
// always upcoming. One slot starts within the hour, so the gate screen can
// be tried at once: check-in opens 3 hours before a slot.
//
// Each event goes in through the same rules as the app: its host requests a
// room booking, the demo admin approves it, then the slots are added inside
// it (the database triggers check all of that). An event that already exists
// for its host is left alone, so re-running the seed never touches
// registrations or passes; `npm run db:reset` starts over.

const HOUR = 3_600_000;

/** Midnight IST at the start of today, `days` from now. */
function festDay(days) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00+05:30`) + days * 24 * HOUR);
}
const at = (day, hours) => new Date(festDay(day).getTime() + hours * HOUR);

function nextWholeHour() {
  return new Date(Math.ceil(Date.now() / HOUR) * HOUR);
}

function demoEvents() {
  const soon = nextWholeHour();
  return [
    {
      host: 'club@kaleido.test',
      title: 'Street Play Night',
      details:
        'Three short street plays by the Dramatics Club, back to back on the lawns.\nBring a mat; seating is on the grass.',
      feePaise: 0,
      studentPasses: false,
      room: 'Library Lawns Stage',
      slots: [
        { startsAt: at(1, 18), endsAt: at(1, 20) },
        { startsAt: at(2, 18), endsAt: at(2, 20) },
      ],
    },
    {
      host: 'department@kaleido.test',
      title: 'Hack the Fest: 10-hour build',
      details:
        'Teams of up to four build anything that makes the fest better. Mentors from the department are around all day.\nLaptops and chargers are yours to bring.',
      feePaise: 20000,
      studentPasses: false,
      room: 'Auditorium',
      slots: [{ startsAt: at(2, 10), endsAt: at(2, 20) }],
    },
    {
      host: 'club@kaleido.test',
      title: 'Open Mic Evening',
      details: 'Poetry, stand-up, a song: five minutes each, sign up at the door.',
      feePaise: 0,
      studentPasses: true,
      room: 'Music Room',
      slots: [{ startsAt: soon, endsAt: new Date(soon.getTime() + 3 * HOUR) }],
    },
  ];
}

export async function seedDemoEvents(client) {
  const admin = await idOf(client, 'SELECT id FROM users WHERE email = $1', 'admin@kaleido.test');
  for (const event of demoEvents()) {
    const hostId = await idOf(client, 'SELECT id FROM users WHERE email = $1', event.host);
    const existing = await client.query('SELECT 1 FROM events WHERE host_id = $1 AND title = $2', [
      hostId,
      event.title,
    ]);
    if (existing.rowCount > 0) {
      console.log(`  event    ${event.title} (already there)`);
      continue;
    }

    const roomId = await idOf(client, 'SELECT id FROM rooms WHERE name = $1', event.room);
    const { rows } = await client.query(
      `INSERT INTO events (host_id, title, details, fee_paise, student_passes)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [hostId, event.title, event.details, event.feePaise, event.studentPasses],
    );
    for (const slot of event.slots) {
      const bookingId = await approvedBooking(client, { title: event.title, slot, hostId, roomId, admin });
      await client.query('INSERT INTO event_slots (event_id, booking_id, starts_at, ends_at) VALUES ($1, $2, $3, $4)', [
        rows[0].id,
        bookingId,
        slot.startsAt,
        slot.endsAt,
      ]);
    }
    console.log(`  event    ${event.title}`);
  }
}

// A booking for one slot, from 30 minutes before it to 30 minutes after, as
// a club would request it (the API allows at most 12 hours per booking).
async function approvedBooking(client, { title, slot, hostId, roomId, admin }) {
  const startsAt = new Date(slot.startsAt.getTime() - HOUR / 2);
  const endsAt = new Date(slot.endsAt.getTime() + HOUR / 2);
  const { rows } = await client.query(
    `INSERT INTO bookings (room_id, requested_by, title, purpose, starts_at, ends_at, expected_headcount)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [roomId, hostId, title, 'Demo event from the seed', startsAt, endsAt, 50],
  );
  await client.query(
    `UPDATE bookings SET status = 'approved', reviewed_by = $2, reviewed_at = now(), review_note = 'Demo data'
      WHERE id = $1`,
    [rows[0].id, admin],
  );
  return rows[0].id;
}

async function idOf(client, sql, value) {
  const { rows } = await client.query(sql, [value]);
  if (!rows[0]) throw new Error(`Demo events need ${value}, which is missing`);
  return rows[0].id;
}
