// Creates one demo account per role. Safe to run again: existing accounts
// get their name, role and password reset to the values below.
import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { hashPassword } from '../src/auth/passwords.js';

export const DEMO_USERS = [
  { email: 'student@kaleido.test', fullName: 'Demo Student', role: 'student', orgName: null },
  { email: 'club@kaleido.test', fullName: 'Dramatics Club Lead', role: 'club', orgName: 'Dramatics Club' },
  { email: 'vendor@kaleido.test', fullName: 'Chai Corner Owner', role: 'vendor', orgName: 'Chai Corner Stall' },
  { email: 'admin@kaleido.test', fullName: 'Fest Admin', role: 'admin', orgName: null },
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
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    console.log('Seeding demo users:');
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
