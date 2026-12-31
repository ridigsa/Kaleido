// Which database the tests may write to. Nothing here connects to Postgres.
//
//   npm test        (or node --test test/test-database.test.js)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isTestDatabase, rebuildTestDatabase, testDatabaseUrl } from './database.js';

describe('the test database', () => {
  test('is the app database with _test added, on the same server and account', () => {
    const url = new URL(
      testDatabaseUrl({ DATABASE_URL: 'postgres://kaleido:secret@db.local:5433/kaleido?sslmode=disable' }),
    );
    assert.equal(url.pathname, '/kaleido_test');
    assert.equal(url.host, 'db.local:5433');
    assert.equal(url.username, 'kaleido');
    assert.equal(url.password, 'secret');
    assert.equal(url.searchParams.get('sslmode'), 'disable');
  });

  test('can be named outright with TEST_DATABASE_URL', () => {
    const named = 'postgres://kaleido:kaleido@localhost:5432/fest_test';
    assert.equal(
      testDatabaseUrl({ DATABASE_URL: 'postgres://kaleido:kaleido@localhost:5432/kaleido', TEST_DATABASE_URL: named }),
      named,
    );
  });

  test('says what to do when there is no database configured at all', () => {
    assert.throws(() => testDatabaseUrl({}), /DATABASE_URL is not set/);
  });

  test('must have a name ending in _test', () => {
    assert.equal(isTestDatabase('postgres://k:k@localhost:5432/kaleido_test'), true);
    assert.equal(isTestDatabase('postgres://k:k@localhost:5432/kaleido'), false);
    assert.equal(isTestDatabase('postgres://k:k@localhost:5432/kaleido_testing'), false);
    assert.equal(isTestDatabase(undefined), false);
  });

  test('is never rebuilt under another name, so the app database cannot be dropped', async () => {
    await assert.rejects(rebuildTestDatabase('postgres://k:k@localhost:5432/kaleido'), /Refusing to rebuild "kaleido"/);
    await assert.rejects(rebuildTestDatabase('postgres://k:k@localhost:5432/kaleido;drop_test'), /Refusing/);
  });
});
