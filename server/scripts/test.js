// Runs the server tests against their own database, never the one in
// DATABASE_URL that the app and the demo use (see test/database.js).
// It rebuilds the test database from db/migrations, then runs the tests,
// one file after another, with DATABASE_URL pointed at it.
//
//   npm test                          every server test
//   npm test -- test/rooms.test.js    one file (or several)
//
// One run at a time: each run starts by dropping the test database.
import { spawn } from 'node:child_process';
import { databaseName, rebuildTestDatabase, testDatabaseUrl } from '../test/database.js';

const EVERY_TEST = ['test/*.test.js', 'src/**/*.test.js'];

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run the tests while NODE_ENV=production.');
  process.exit(1);
}

const url = testDatabaseUrl();
try {
  const applied = await rebuildTestDatabase(url);
  console.log(`Test database ${databaseName(url)} rebuilt with ${applied.length} migrations.`);
} catch (err) {
  console.error(`Could not build the test database ${databaseName(url)}: ${err.message}`);
  console.error('Is Postgres up? Start it with npm run db:up.');
  process.exit(1);
}

const files = process.argv.slice(2);
const child = spawn(process.execPath, ['--test', '--test-concurrency=1', ...(files.length ? files : EVERY_TEST)], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
