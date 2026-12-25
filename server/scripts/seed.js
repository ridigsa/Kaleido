// Creates one demo account per role and a set of bookable rooms. Safe to
// run again: existing accounts and rooms are reset to the values below.
import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { hashPassword } from '../src/auth/passwords.js';

export const DEMO_USERS = [
  { email: 'student@kaleido.test', fullName: 'Demo Student', role: 'student', orgName: null },
  { email: 'club@kaleido.test', fullName: 'Dramatics Club Lead', role: 'club', orgName: 'Dramatics Club' },
  { email: 'vendor@kaleido.test', fullName: 'Chai Corner Owner', role: 'vendor', orgName: 'Chai Corner Stall' },
  { email: 'admin@kaleido.test', fullName: 'Fest Admin', role: 'admin', orgName: null },
];

export const DEMO_ROOMS = [
  { name: 'Main Auditorium', building: 'Academic Block A', kind: 'auditorium', capacity: 800, amenities: ['stage', 'sound', 'projector', 'ac'] },
  { name: 'Open Air Theatre', building: 'Central Lawns', kind: 'open_air', capacity: 1500, amenities: ['stage', 'sound', 'lights'] },
  { name: 'Seminar Hall 1', building: 'Academic Block B', kind: 'seminar_hall', capacity: 150, amenities: ['projector', 'sound', 'ac'] },
  { name: 'Seminar Hall 2', building: 'Academic Block B', kind: 'seminar_hall', capacity: 120, amenities: ['projector', 'ac'] },
  { name: 'Lecture Room 101', building: 'Lecture Hall Complex', kind: 'classroom', capacity: 60, amenities: ['projector', 'whiteboard'] },
  { name: 'Computer Lab 2', building: 'Academic Block C', kind: 'lab', capacity: 40, amenities: ['computers', 'projector', 'ac'] },
];

export async function seed(client) {
  const password = process.env.SEED_PASSWORD || 'Kaleido@2026';
  for (const user of DEMO_USERS) {
    const passwordHash = await hashPassword(password);
    await client.query(
      `INSERT INTO users (email, password_hash, full_name, role, org_name)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             full_name     = EXCLUDED.full_name,
             role          = EXCLUDED.role,
             org_name      = EXCLUDED.org_name,
             is_active     = true`,
      [user.email, passwordHash, user.fullName, user.role, user.orgName],
    );
    console.log(`  ${user.role.padEnd(8)} ${user.email}`);
  }
  for (const room of DEMO_ROOMS) {
    await client.query(
      `INSERT INTO rooms (name, building, kind, capacity, amenities)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (name) DO UPDATE
         SET building  = EXCLUDED.building,
             kind      = EXCLUDED.kind,
             capacity  = EXCLUDED.capacity,
             amenities = EXCLUDED.amenities,
             is_active = true`,
      [room.name, room.building, room.kind, room.capacity, room.amenities],
    );
  }
  console.log(`  ${DEMO_ROOMS.length} rooms`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    console.log('Seeding demo users and rooms:');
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
