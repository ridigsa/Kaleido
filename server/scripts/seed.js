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
