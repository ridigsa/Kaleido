// Drops everything in the public schema, rebuilds it from db/migrations and
// seeds the demo users, rooms and events. Development only: this deletes all data.
import pg from 'pg';
import { migrate } from './migrate.js';
import { seed } from './seed.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to reset the database while NODE_ENV=production.');
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  console.log('Dropping and recreating schema "public"...');
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  console.log('Applying migrations:');
  await migrate(client, { log: (line) => console.log(`  ${line}`) });
  console.log('Seeding demo users and rooms:');
  await client.query('BEGIN');
  await seed(client);
  await client.query('COMMIT');
  console.log('Database reset complete.');
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('Reset failed:', err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
