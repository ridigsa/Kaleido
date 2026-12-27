// The migration runner: order, checksums, rollback and locking.
//
//   node --env-file-if-exists=.env test/migrate.test.js
//
// Every test builds its own throwaway database next to the one in
// DATABASE_URL and drops it afterwards, so development data is never
// touched. Most tests use small made-up migrations in a temporary folder;
// the first one runs the real migrations in db/migrations.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import { MIGRATIONS_DIR, MigrationError, migrate } from '../scripts/migrate.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run the migration test while NODE_ENV=production: it creates databases.');
  process.exit(1);
}

const quiet = { log: () => {} };

test('builds an empty database from the real migrations, then has nothing left to do', async () => {
  await withDatabase(async (client) => {
    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql')).sort();

    assert.deepEqual(await migrate(client, quiet), files);

    const { rows } = await client.query('SELECT version FROM schema_migrations ORDER BY version');
    assert.equal(rows.length, files.length, 'one schema_migrations row per file');
    const { rows: rules } = await client.query(
      `SELECT conname FROM pg_constraint WHERE conname IN ('booking_no_overlap', 'wallet_no_overdraft') ORDER BY conname`,
    );
    assert.deepEqual(
      rules.map((rule) => rule.conname),
      ['booking_no_overlap', 'wallet_no_overdraft'],
    );

    assert.deepEqual(await migrate(client, quiet), [], 'a second run applies nothing');
  });
});

test('refuses to run when an applied migration was edited, and applies nothing', async () => {
  await withMigrations(async (dir, client) => {
    await writeFile(path.join(dir, '0001_create_a.sql'), 'CREATE TABLE a (id int);\n');
    await migrate(client, { dir, ...quiet });

    await writeFile(path.join(dir, '0001_create_a.sql'), 'CREATE TABLE a (id bigint);\n');
    await writeFile(path.join(dir, '0002_create_b.sql'), 'CREATE TABLE b (id int);\n');

    await assert.rejects(migrate(client, { dir, ...quiet }), {
      message: /0001_create_a\.sql was changed after it was applied/,
    });
    assert.equal(await tableExists(client, 'b'), false, '0002 was not applied');
  });
});

test('accepts an applied migration saved again with Windows line endings', async () => {
  await withMigrations(async (dir, client) => {
    await writeFile(path.join(dir, '0001_create_a.sql'), 'CREATE TABLE a (id int);\nSELECT 1;\n');
    await migrate(client, { dir, ...quiet });

    await writeFile(path.join(dir, '0001_create_a.sql'), 'CREATE TABLE a (id int);\r\nSELECT 1;\r\n');
    assert.deepEqual(await migrate(client, { dir, ...quiet }), []);
  });
});

test('a migration that fails partway is rolled back, and the ones before it stay', async () => {
  await withMigrations(async (dir, client) => {
    await writeFile(path.join(dir, '0001_create_a.sql'), 'CREATE TABLE a (id int);\n');
    await writeFile(path.join(dir, '0002_broken.sql'), 'CREATE TABLE b (id int);\nSELECT 1 / 0;\n');

    await assert.rejects(migrate(client, { dir, ...quiet }), (err) => {
      assert.ok(err instanceof MigrationError);
      assert.match(err.message, /0002_broken\.sql failed and was rolled back: division by zero/);
      return true;
    });
    assert.equal(await tableExists(client, 'a'), true, '0001 stays applied');
    assert.equal(await tableExists(client, 'b'), false, "0002's first statement was rolled back too");
    assert.deepEqual(await appliedVersions(client), [1]);

    // 0002 never applied, so fixing it in place is allowed.
    await writeFile(path.join(dir, '0002_broken.sql'), 'CREATE TABLE b (id int);\n');
    assert.deepEqual(await migrate(client, { dir, ...quiet }), ['0002_broken.sql']);
  });
});

test('refuses a new migration numbered below one that is already applied', async () => {
  await withMigrations(async (dir, client) => {
    await writeFile(path.join(dir, '0001_create_a.sql'), 'CREATE TABLE a (id int);\n');
    await writeFile(path.join(dir, '0003_create_c.sql'), 'CREATE TABLE c (id int);\n');
    await migrate(client, { dir, ...quiet });

    await writeFile(path.join(dir, '0002_create_b.sql'), 'CREATE TABLE b (id int);\n');
    await assert.rejects(migrate(client, { dir, ...quiet }), {
      message: /0002_create_b\.sql is numbered below 0003, which is already applied/,
    });
    assert.equal(await tableExists(client, 'b'), false);
  });
});

test('refuses to run when an applied migration file is missing or renamed', async () => {
  await withMigrations(async (dir, client) => {
    await writeFile(path.join(dir, '0001_create_a.sql'), 'CREATE TABLE a (id int);\n');
    await writeFile(path.join(dir, '0002_create_b.sql'), 'CREATE TABLE b (id int);\n');
    await migrate(client, { dir, ...quiet });

    await rm(path.join(dir, '0002_create_b.sql'));
    await assert.rejects(migrate(client, { dir, ...quiet }), {
      message: /0002_create_b\.sql was applied to this database, but the file is missing/,
    });

    await writeFile(path.join(dir, '0002_make_b.sql'), 'CREATE TABLE b (id int);\n');
    await assert.rejects(migrate(client, { dir, ...quiet }), {
      message: /0002_create_b\.sql was applied under that name; rename 0002_make_b\.sql back/,
    });
  });
});

test('refuses a database that was built before migrations existed', async () => {
  await withMigrations(async (dir, client) => {
    await client.query('CREATE TABLE users (id int)');
    await writeFile(path.join(dir, '0001_create_users.sql'), 'CREATE TABLE users (id int);\n');

    await assert.rejects(migrate(client, { dir, ...quiet }), { message: /npm run db:reset/ });
    assert.equal(await tableExists(client, 'schema_migrations'), false, 'nothing was written');
  });
});

test('two runners started at once apply each migration exactly once', async () => {
  await withMigrations(async (dir, first, url) => {
    // The sleep keeps the first runner busy while the second one arrives.
    await writeFile(path.join(dir, '0001_slow.sql'), 'CREATE TABLE a (id int);\nSELECT pg_sleep(0.3);\n');
    await writeFile(path.join(dir, '0002_create_b.sql'), 'CREATE TABLE b (id int);\n');

    const second = new pg.Client({ connectionString: url });
    await second.connect();
    try {
      const results = await Promise.all([migrate(first, { dir, ...quiet }), migrate(second, { dir, ...quiet })]);

      assert.deepEqual(
        results.flat().sort(),
        ['0001_slow.sql', '0002_create_b.sql'],
        'each file applied by one runner',
      );
      assert.ok(
        results.some((files) => files.length === 0),
        'the other runner found nothing to do',
      );
      assert.deepEqual(await appliedVersions(first), [1, 2]);
    } finally {
      await second.end();
    }
  });
});

test('refuses badly named and duplicate-numbered files', async () => {
  await withMigrations(async (dir, client) => {
    await writeFile(path.join(dir, '2_oops.sql'), 'SELECT 1;\n');
    await assert.rejects(migrate(client, { dir, ...quiet }), {
      message: /2_oops\.sql: migration files are named like/,
    });

    await rm(path.join(dir, '2_oops.sql'));
    await writeFile(path.join(dir, '0001_one.sql'), 'SELECT 1;\n');
    await writeFile(path.join(dir, '0001_two.sql'), 'SELECT 2;\n');
    await assert.rejects(migrate(client, { dir, ...quiet }), { message: /have the same number/ });
  });
});

// ---------------------------------------------------------------- helpers

// Creates an empty database, hands `fn` a connected client and the database's URL, then drops it.
async function withDatabase(fn) {
  const name = `kaleido_migrate_test_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = urlFor(name);
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
    await fn(client, url);
  } finally {
    await client.end().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
  }
}

// withDatabase plus an empty temporary migrations folder.
async function withMigrations(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kaleido-migrations-'));
  try {
    await withDatabase((client, url) => fn(dir, client, url));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// DATABASE_URL pointed at another database on the same server.
function urlFor(database) {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${database}`;
  return url.toString();
}

async function tableExists(client, table) {
  const { rows } = await client.query('SELECT to_regclass($1) IS NOT NULL AS exists', [`public.${table}`]);
  return rows[0].exists;
}

async function appliedVersions(client) {
  const { rows } = await client.query('SELECT version FROM schema_migrations ORDER BY version');
  return rows.map((row) => row.version);
}
