// Creates one demo account per role, the campus rooms and a few demo events.
// Safe to run again: existing accounts and rooms are reset to the values
// below, and demo events that already exist are left as they are.
import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { hashPassword } from '../src/auth/passwords.js';
import { seedDemoEvents } from './demo-events.js';

// The demo visitor starts the way real visitors will: with a password chosen
// by someone else, which must be changed at first sign-in.
export const DEMO_USERS = [
  { email: 'student@kaleido.test', fullName: 'Demo Student', role: 'student', studentId: 'DEMO26BTECH0001' },
  { email: 'visitor@kaleido.test', fullName: 'Demo Visitor', role: 'visitor', mustChangePassword: true },
  {
    email: 'club@kaleido.test',
    fullName: 'Dramatics Club Lead',
    role: 'club',
    orgName: 'Dramatics Club',
    orgType: 'club',
    facultyAdviser: 'Demo Faculty Adviser',
  },
  {
    email: 'department@kaleido.test',
    fullName: 'CSE Department Coordinator',
    role: 'club',
    orgName: 'Department of Computer Science',
    orgType: 'department',
    facultyAdviser: 'Demo Faculty Adviser',
  },
  { email: 'vendor@kaleido.test', fullName: 'Chai Corner Owner', role: 'vendor', orgName: 'Chai Corner Stall' },
  // More stalls for the Stalls list; they have no demo sign-in button.
  { email: 'momos@kaleido.test', fullName: 'Momo Point Owner', role: 'vendor', orgName: 'Momo Point' },
  { email: 'merch@kaleido.test', fullName: 'Fest Merch Lead', role: 'vendor', orgName: 'Kaleido Merch' },
  { email: 'games@kaleido.test', fullName: 'Game Zone Lead', role: 'vendor', orgName: 'Ring Toss and Darts' },
  { email: 'admin@kaleido.test', fullName: 'Fest Admin', role: 'admin' },
  {
    email: 'dosm@kaleido.test',
    fullName: 'DoSM Coupon Desk',
    role: 'coupon_desk',
    orgName: 'Department of Sponsorship and Marketing',
  },
];

// What DoSM has on offer in the demo. Valid for 30 days from seeding.
export const DEMO_COUPON_OFFERS = [
  { label: 'Snack coupon', valuePaise: 5_000 },
  { label: 'Food court coupon', valuePaise: 10_000 },
  { label: 'Merch coupon', valuePaise: 20_000 },
];

// Placeholder stalls and menus until the real ones are known: prices in
// rupees, and the hours each stall keeps on every fest day.
export const DEMO_STALLS = [
  {
    email: 'vendor@kaleido.test',
    kind: 'drinks',
    area: 'Food court',
    stallNumber: '4',
    description: 'Tea, coffee and something to go with them, all day.',
    hours: ['08:00', '23:00'],
    items: [
      ['Masala chai', 20],
      ['Filter coffee', 30],
      ['Lemon iced tea', 40],
      ['Bun maska', 35],
      ['Samosa (2)', 30],
    ],
  },
  {
    email: 'momos@kaleido.test',
    kind: 'food',
    area: 'Food court',
    stallNumber: '7',
    description: 'Steamed and fried momos, and thukpa for the cold nights.',
    hours: ['12:00', '01:00'],
    items: [
      ['Veg momos (6)', 60],
      ['Chicken momos (6)', 80],
      ['Fried momos (6)', 90],
      ['Thukpa', 100],
    ],
  },
  {
    email: 'merch@kaleido.test',
    kind: 'merch',
    area: 'Main lawn',
    stallNumber: '1',
    description: 'This year’s fest T-shirts, hoodies and stickers.',
    hours: ['10:00', '20:00'],
    items: [
      ['Fest T-shirt', 450],
      ['Hoodie', 900],
      ['Tote bag', 200],
      ['Sticker pack', 50],
    ],
  },
  {
    email: 'games@kaleido.test',
    kind: 'games',
    area: 'Near the OAT',
    stallNumber: '3',
    description: 'Ring toss and darts, with small prizes.',
    hours: ['16:00', '22:00'],
    items: [
      ['Ring toss (5 rings)', 30],
      ['Darts (3 throws)', 40],
      ['Lucky draw ticket', 20],
    ],
  },
];

// F101, F102 ... F109
const numbered = (block, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${block}${from + i}`);

const CLASSROOMS = [
  ...numbered('F', 101, 109),
  ...numbered('F', 201, 208),
  ...numbered('G', 101, 109),
  ...numbered('G', 201, 209),
  ...numbered('I', 111, 114),
  ...numbered('I', 210, 213),
  'J114',
  'J115',
  'J119',
  'J120',
  'J121',
  'J211',
  'J214',
  'J217',
  'J218',
  'J219',
  'J220',
];

// The campus rooms clubs can book. Capacities are placeholders by type
// until the real numbers are known; an admin can correct any room with
// PATCH /api/rooms/:id.
export const CAMPUS_ROOMS = [
  ...CLASSROOMS.map((name) => ({ name, kind: 'classroom', capacity: 60 })),
  { name: 'Auditorium', kind: 'auditorium', capacity: 800, headline: true },
  { name: 'Auditorium Foyer', kind: 'other', capacity: 200 },
  { name: 'OAT', kind: 'open_air', capacity: 1500 },
  { name: 'OAT Stage', kind: 'open_air', capacity: 500 },
  { name: 'Library Lawns Stage', kind: 'open_air', capacity: 500, headline: true },
  { name: 'Music Room', kind: 'other', capacity: 40 },
  { name: 'Art Room', kind: 'other', capacity: 40 },
  { name: 'ELAS Room', kind: 'other', capacity: 40 },
  { name: 'Photog Room', kind: 'other', capacity: 40 },
  { name: 'Dramatics Room', kind: 'other', capacity: 40 },
  { name: 'Dance Room', kind: 'other', capacity: 40 },
];

export async function seed(client) {
  const password = process.env.SEED_PASSWORD || 'Kaleido@2026';
  for (const user of DEMO_USERS) {
    const passwordHash = await hashPassword(password);
    await client.query(
      `INSERT INTO users (email, password_hash, full_name, role, org_name, org_type, must_change_password,
                          student_id, faculty_adviser)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (email) DO UPDATE
         SET password_hash        = EXCLUDED.password_hash,
             full_name            = EXCLUDED.full_name,
             role                 = EXCLUDED.role,
             org_name             = EXCLUDED.org_name,
             org_type             = EXCLUDED.org_type,
             must_change_password = EXCLUDED.must_change_password,
             student_id           = EXCLUDED.student_id,
             faculty_adviser      = EXCLUDED.faculty_adviser,
             is_active            = true`,
      [
        user.email,
        passwordHash,
        user.fullName,
        user.role,
        user.orgName ?? null,
        user.orgType ?? null,
        user.mustChangePassword ?? false,
        user.studentId ?? null,
        user.facultyAdviser ?? null,
      ],
    );
    console.log(`  ${user.role.padEnd(11)} ${user.email}`);
  }
  for (const room of CAMPUS_ROOMS) {
    await client.query(
      `INSERT INTO rooms (name, building, kind, capacity, amenities, is_headline)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (name) DO UPDATE
         SET building    = EXCLUDED.building,
             kind        = EXCLUDED.kind,
             capacity    = EXCLUDED.capacity,
             amenities   = EXCLUDED.amenities,
             is_headline = EXCLUDED.is_headline,
             is_active   = true`,
      [room.name, room.building ?? null, room.kind, room.capacity, room.amenities ?? [], room.headline ?? false],
    );
  }
  console.log(`  ${CAMPUS_ROOMS.length} rooms`);
  // Offers are added once; one with the same name is left as it is.
  for (const offer of DEMO_COUPON_OFFERS) {
    await client.query(
      `INSERT INTO coupon_offers (label, value_paise, valid_until, created_by)
       SELECT $1, $2, now() + interval '30 days', id FROM users
        WHERE email = 'dosm@kaleido.test' AND NOT EXISTS (SELECT 1 FROM coupon_offers WHERE label = $1)`,
      [offer.label, offer.valuePaise],
    );
  }
  console.log(`  ${DEMO_COUPON_OFFERS.length} coupon offers`);
  await seedDemoEvents(client);
  await seedDemoStalls(client);
}

// Each demo stall's details, its hours on today and every fest day still to
// come, and its price list. A stall that already has items or hours keeps
// them, so a vendor's own changes survive a re-seed.
async function seedDemoStalls(client) {
  const { rows: days } = await client.query(
    `SELECT DISTINCT to_char((starts_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day
       FROM event_slots WHERE ends_at > now()
     UNION
     SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD')`,
  );
  for (const stall of DEMO_STALLS) {
    const { rows } = await client.query('SELECT id FROM users WHERE email = $1', [stall.email]);
    const vendorId = rows[0].id;
    await client.query(
      `INSERT INTO stalls (vendor_id, kind, area, stall_number, description) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (vendor_id) DO NOTHING`,
      [vendorId, stall.kind, stall.area, stall.stallNumber, stall.description],
    );
    for (const { day } of days) {
      await client.query(
        `INSERT INTO stall_hours (vendor_id, day, opens_at, closes_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (vendor_id, day) DO NOTHING`,
        [vendorId, day, ...stall.hours],
      );
    }
    const { rows: listed } = await client.query('SELECT 1 FROM stall_items WHERE vendor_id = $1 LIMIT 1', [vendorId]);
    if (listed.length > 0) continue;
    for (const [name, rupees] of stall.items) {
      // clock_timestamp, not now(): now() is the same all through one transaction,
      // and the price list is shown in the order items were added.
      await client.query(
        'INSERT INTO stall_items (vendor_id, name, price_paise, created_at) VALUES ($1, $2, $3, clock_timestamp())',
        [vendorId, name, rupees * 100],
      );
    }
  }
  console.log(`  ${DEMO_STALLS.length} stalls`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    console.log('Seeding demo users, rooms and events:');
    await client.query('BEGIN');
    await seed(client);
    await client.query('COMMIT');
    console.log('Done. The password for every account is SEED_PASSWORD from server/.env.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
