// First-login password change. Visitors get their first password from
// another student body, so the account starts with must_change_password on.
// Until the password is changed, every route except /me, /change-password
// and /logout-all answers 403 password_change_required.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from './support.js';

refuseProduction('the password change test');

const FIRST_PASSWORD = 'handed-out-1';
const NEW_PASSWORD = 'my-own-secret-2';

let api;
let closeApi;

before(async () => {
  ({ api, close: closeApi } = await startApi());
});

after(() => closeApi());

/** A student who must change the handed-out password, already signed in. */
async function flaggedStudent() {
  const user = await createUser('student', 'Password Test Student', null, {
    mustChangePassword: true,
    password: FIRST_PASSWORD,
  });
  const login = await api('/auth/login', { body: { email: user.email, password: FIRST_PASSWORD } });
  assert.equal(login.status, 200);
  return { ...user, token: login.body.token, loginBody: login.body };
}

function changePassword(token, currentPassword, newPassword) {
  return api('/auth/change-password', { token, body: { currentPassword, newPassword } });
}

async function auditActions(userId) {
  const { rows } = await pool.query(
    `SELECT action, details FROM audit_log WHERE entity_type = 'user' AND entity_id = $1 ORDER BY id`,
    [userId],
  );
  return rows;
}

describe('while the password must be changed', () => {
  test('login succeeds and says the password must be changed', async () => {
    const { loginBody } = await flaggedStudent();
    assert.equal(loginBody.user.mustChangePassword, true);
  });

  test('every other route is refused with password_change_required', async () => {
    const { token } = await flaggedStudent();

    const rooms = await api('/rooms', { token });
    const topUp = await api('/wallet/topup', {
      token,
      body: { amountPaise: 10_000 },
      headers: { 'Idempotency-Key': randomUUID() },
    });

    for (const res of [rooms, topUp]) {
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'password_change_required');
    }
  });

  test('/me and /logout-all still work', async () => {
    const { token } = await flaggedStudent();

    const me = await api('/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.mustChangePassword, true);

    const logout = await api('/auth/logout-all', { token, method: 'POST' });
    assert.equal(logout.status, 204);
    assert.equal((await api('/auth/me', { token })).body.error.code, 'session_revoked');
  });
});

describe('changing the password', () => {
  test('a wrong current password is refused, audited, and changes nothing', async () => {
    const { id, token } = await flaggedStudent();

    const res = await changePassword(token, 'not-the-password', NEW_PASSWORD);

    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'wrong_current_password');
    assert.equal((await api('/auth/me', { token })).body.user.mustChangePassword, true, 'still flagged');
    assert.equal((await auditActions(id)).at(-1).action, 'auth.password_change_failed');
  });

  test('the new password must be long enough and different from the current one', async () => {
    const { token } = await flaggedStudent();

    const tooShort = await changePassword(token, FIRST_PASSWORD, 'short');
    const unchanged = await changePassword(token, FIRST_PASSWORD, FIRST_PASSWORD);

    for (const res of [tooShort, unchanged]) {
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, 'validation_failed');
      assert.equal(res.body.error.details[0].path, 'newPassword');
    }
  });

  test('success clears the flag, revokes old tokens and returns a working new one', async () => {
    const { id, email, token: oldToken } = await flaggedStudent();

    const res = await changePassword(oldToken, FIRST_PASSWORD, NEW_PASSWORD);

    assert.equal(res.status, 200);
    assert.equal(res.body.user.mustChangePassword, false);
    const newToken = res.body.token;

    const withOld = await api('/rooms', { token: oldToken });
    assert.equal(withOld.status, 401);
    assert.equal(withOld.body.error.code, 'session_revoked', 'the token from before the change is dead');
    assert.equal((await api('/rooms', { token: newToken })).status, 200, 'the new token opens the app');

    const oldLogin = await api('/auth/login', { body: { email, password: FIRST_PASSWORD } });
    const newLogin = await api('/auth/login', { body: { email, password: NEW_PASSWORD } });
    assert.equal(oldLogin.status, 401);
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.body.user.mustChangePassword, false);

    const change = (await auditActions(id)).find((row) => row.action === 'auth.password_change');
    assert.deepEqual(change.details, { wasRequired: true });
  });

  test('five wrong current passwords lock out a sixth try for this account', async () => {
    const { token } = await flaggedStudent();

    for (let i = 0; i < 5; i++) {
      assert.equal((await changePassword(token, `wrong-guess-${i}`, NEW_PASSWORD)).status, 400);
    }
    const sixth = await changePassword(token, FIRST_PASSWORD, NEW_PASSWORD);

    assert.equal(sixth.status, 429, 'refused even with the right password');
    assert.equal(sixth.body.error.code, 'too_many_attempts');
  });
});
