// Brings the database up to date with the numbered SQL files in
// db/migrations. Each file runs once, in number order, inside its own
// transaction, and is recorded in schema_migrations with a checksum.
//
// The runner refuses to touch the database when its history doesn't match
// the files: an applied migration was edited, renamed or deleted, or a new
// file was numbered below one that is already applied. Every database built
// from this repository then has the same history.
//
//   npm run db:migrate
import pg from 'pg';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../db/migrations/', import.meta.url));

const FILE_NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/;

// pg_advisory_lock takes any number; every runner just has to use the same one.
const LOCK_KEY = 7_102_026;

export class MigrationError extends Error {}

/** Reads every migration file in `dir`, sorted by version. */
export async function readMigrations(dir = MIGRATIONS_DIR) {
  const files = (await readdir(dir)).filter((file) => file.endsWith('.sql'));
  const migrations = [];
  for (const file of files) {
    const match = FILE_NAME.exec(file);
    if (!match) {
      throw new MigrationError(`${file}: migration files are named like 0002_add_guest_rsvp.sql`);
    }
    // Hash with Unix line endings, so a copy saved with Windows ones still matches.
    const sql = (await readFile(path.join(dir, file), 'utf8')).replace(/\r\n/g, '\n');
    migrations.push({ version: Number(match[1]), name: match[2], file, sql, checksum: sha256(sql) });
  }
  migrations.sort((a, b) => a.version - b.version);
  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i].version === migrations[i - 1].version) {
      throw new MigrationError(`${migrations[i - 1].file} and ${migrations[i].file} have the same number`);
    }
  }
  return migrations;
}

/**
 * Applies every pending migration and returns the files it applied. `client`
 * must be a single connected pg.Client: the lock and each migration's
 * transaction belong to one connection.
 */
export async function migrate(client, { dir = MIGRATIONS_DIR, log = console.log } = {}) {
  const migrations = await readMigrations(dir);

  // A second runner started at the same time waits here, then finds nothing to do.
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
  try {
    await refuseUntrackedDatabase(client);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    integer PRIMARY KEY,
        name       text NOT NULL,
        checksum   text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows: applied } = await client.query(
      'SELECT version, name, checksum FROM schema_migrations ORDER BY version',
    );

    const pending = pendingMigrations(migrations, applied);
    for (const migration of pending) {
      log(`Applying ${migration.file}`);
      await applyMigration(client, migration);
    }
    return pending.map((migration) => migration.file);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
  }
}

// The migration and its schema_migrations row commit together or not at all.
async function applyMigration(client, migration) {
  await client.query('BEGIN');
  try {
    await client.query(migration.sql);
    await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
      migration.version,
      migration.name,
      migration.checksum,
    ]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw new MigrationError(`${migration.file} failed and was rolled back: ${err.message}`, { cause: err });
  }
}

// Checks the database's history against the files and returns the ones not yet applied.
function pendingMigrations(migrations, applied) {
  const byVersion = new Map(migrations.map((migration) => [migration.version, migration]));
  for (const row of applied) {
    const appliedAs = `${String(row.version).padStart(4, '0')}_${row.name}.sql`;
    const migration = byVersion.get(row.version);
    if (!migration) {
      throw new MigrationError(`${appliedAs} was applied to this database, but the file is missing`);
    }
    if (migration.name !== row.name) {
      throw new MigrationError(`${appliedAs} was applied under that name; rename ${migration.file} back`);
    }
    if (migration.checksum !== row.checksum) {
      throw new MigrationError(
        `${migration.file} was changed after it was applied. Never edit an applied migration: ` +
          'undo the edit and put the change in a new migration.',
      );
    }
  }

  const appliedVersions = new Set(applied.map((row) => row.version));
  const latest = applied.at(-1)?.version ?? 0;
  const pending = migrations.filter((migration) => !appliedVersions.has(migration.version));
  const tooLow = pending.find((migration) => migration.version < latest);
  if (tooLow) {
    throw new MigrationError(
      `${tooLow.file} is numbered below ${String(latest).padStart(4, '0')}, which is already applied. ` +
        'Give it the next free number.',
    );
  }
  return pending;
}

// A database built before migrations existed has tables but no history, so
// 0001 would fail halfway with "already exists". Say what to do instead.
async function refuseUntrackedDatabase(client) {
  const { rows } = await client.query(`
    SELECT to_regclass('public.schema_migrations') IS NOT NULL AS tracked,
           EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public') AS has_tables`);
  if (!rows[0].tracked && rows[0].has_tables) {
    throw new MigrationError(
      'This database has tables but no schema_migrations table: it was built before migrations. ' +
        'In development, run npm run db:reset to rebuild it (this deletes all data).',
    );
  }
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const applied = await migrate(client);
    console.log(applied.length ? `Applied ${applied.length} migration(s).` : 'Database is up to date.');
  } catch (err) {
    console.error(err instanceof MigrationError ? err.message : `Migration failed: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
