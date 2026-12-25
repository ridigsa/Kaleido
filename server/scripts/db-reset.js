// Drops everything in the public schema, re-applies db/schema.sql and seeds
// the demo users. Development only: this deletes all data.
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { seed } from './seed.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to reset the database while NODE_ENV=production.');
  process.exit(1);
}

const schema = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  console.log('Dropping and recreating schema "public"...');
  await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  console.log('Applying db/schema.sql...');
  await client.query(schema);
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
