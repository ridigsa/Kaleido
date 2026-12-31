// Users for admins: every account with its student ID and organisation type,
// adding guest, club, department and vendor accounts with a first password,
// and switching accounts off and back on.
//
//   npm test        Postgres must be up (npm run db:up)
//
// The test database holds admin accounts from the other test files, so the
// last-admin rule is tried inside a transaction that switches the others off
// and is then rolled back.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { newFirstPassword, switchAccountWith } from './service.js';

refuseProduction('the users test');

let api;
let closeApi;
let admin;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Users Test Admin');
});

after(() => closeApi());

const uniqueEmail = (label) => `${label}-${randomUUID()}@users.kaleido.test`;
const addAccount = (body, token = admin.token) => api('/admin/users', { token, body });
const switchAccount = (id, isActive, token = admin.token) =>
  api(`/admin/users/${id}`, { method: 'PATCH', token, body: { isActive } });
const signIn = (email, password) => api('/auth/login', { body: { email, password } });
const auditFor = async (id, action) =>
  (
    await pool.query('SELECT actor_id, details FROM audit_log WHERE entity_id = $1 AND action = $2', [
      String(id),
      action,
    ])
  ).rows;

describe('the account list', () => {
  test("shows each account's student ID and whether an organiser is a club or a department", async () => {
    const student = await createUser('student', 'Users List Student');
    const studentId = `USERS${randomUUID().slice(0, 8).toUpperCase()}`;
    await pool.query('UPDATE users SET student_id = $2 WHERE id = $1', [student.id, studentId]);
    const department = await createUser('club', 'Users List Dept', 'Department of Users', { orgType: 'department' });

    const res = await api('/admin/users', { token: admin.token });
    assert.equal(res.status, 200);
    const find = (id) => res.body.users.find((user) => user.id === id);
    assert.equal(find(student.id).studentId, studentId);
    assert.equal(find(department.id).orgType, 'department');
    assert.equal(find(department.id).orgName, 'Department of Users');
    assert.deepEqual(Object.keys(find(student.id)).sort(), [
      'balancePaise',
      'createdAt',
      'email',
      'fullName',
      'id',
      'isActive',
      'lastLoginAt',
      'orgName',
      'orgType',
      'role',
      'studentId',
    ]);
  });
});

describe('adding an account', () => {
  test('gives a first password, once, that must be changed at the first sign-in', async () => {
    const email = uniqueEmail('guest');
    const res = await addAccount({
      kind: 'guest',
      fullName: 'Asha Guest',
      email: email.toUpperCase(),
      orgName: 'Ignored',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(res.body.firstPassword, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    assert.equal(res.body.user.email, email);
    assert.equal(res.body.user.role, 'visitor');
    assert.equal(res.body.user.orgName, null);
    assert.equal(res.body.user.isActive, true);
    assert.equal(res.body.user.balancePaise, 0);

    const signedIn = await signIn(email, res.body.firstPassword);
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.user.mustChangePassword, true);

    const [row] = await auditFor(res.body.user.id, 'user.create');
    assert.equal(row.actor_id, admin.id);
    assert.deepEqual(row.details, { role: 'visitor', orgType: null, email });
    // The password is never written down: not in the log, not in the list.
    assert.ok(!JSON.stringify(row.details).includes(res.body.firstPassword));
    const list = await api('/admin/users', { token: admin.token });
    assert.ok(!JSON.stringify(list.body).includes(res.body.firstPassword));
  });

  test('makes clubs, departments and vendors with their organisation', async () => {
    const made = {};
    for (const kind of ['club', 'department', 'vendor']) {
      const res = await addAccount({
        kind,
        fullName: `Users ${kind} lead`,
        email: uniqueEmail(kind),
        orgName: `Users ${kind}`,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      made[kind] = res.body.user;
    }
    assert.deepEqual([made.club.role, made.club.orgType, made.club.orgName], ['club', 'club', 'Users club']);
    assert.deepEqual(
      [made.department.role, made.department.orgType, made.department.orgName],
      ['club', 'department', 'Users department'],
    );
    assert.deepEqual([made.vendor.role, made.vendor.orgType], ['vendor', null]);
  });

  test('needs an organisation for all but guests, a real email and one not taken', async () => {
    const club = await addAccount({ kind: 'club', fullName: 'No Org Lead', email: uniqueEmail('club') });
    assert.equal(club.status, 400);
    assert.equal(club.body.error.details[0].path, 'orgName');
    assert.equal((await addAccount({ kind: 'guest', fullName: 'Bad Email', email: 'not-an-email' })).status, 400);
    assert.equal((await addAccount({ kind: 'admin', fullName: 'New Admin', email: uniqueEmail('admin') })).status, 400);
    assert.equal(
      (await addAccount({ kind: 'student', fullName: 'New Student', email: uniqueEmail('st') })).status,
      400,
    );

    const email = uniqueEmail('twice');
    assert.equal((await addAccount({ kind: 'guest', fullName: 'First One', email })).status, 201);
    const again = await addAccount({ kind: 'guest', fullName: 'Second One', email });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'email_taken');
  });

  test('first passwords differ and come from the unambiguous letters', () => {
    const passwords = new Set(Array.from({ length: 200 }, () => newFirstPassword()));
    assert.equal(passwords.size, 200);
    for (const password of passwords) assert.doesNotMatch(password, /[01ilo]/);
  });
});

describe('switching an account off and on', () => {
  test('off ends its sessions and refuses sign-in; on lets it sign in again, each recorded once', async () => {
    const email = uniqueEmail('switch');
    const added = await addAccount({ kind: 'guest', fullName: 'Switch Guest', email });
    const { id } = added.body.user;
    const session = await signIn(email, added.body.firstPassword);
    assert.equal((await api('/auth/me', { token: session.body.token })).status, 200);

    const off = await switchAccount(id, false);
    assert.equal(off.status, 200);
    assert.equal(off.body.isActive, false);
    assert.equal((await api('/auth/me', { token: session.body.token })).status, 401);
    assert.equal((await signIn(email, added.body.firstPassword)).status, 401);
    // Already off: nothing more to record.
    assert.equal((await switchAccount(id, false)).status, 200);
    assert.equal((await auditFor(id, 'user.switch_off')).length, 1);

    const on = await switchAccount(id, true);
    assert.equal(on.body.isActive, true);
    assert.equal((await signIn(email, added.body.firstPassword)).status, 200);
    // The session from before stays ended.
    assert.equal((await api('/auth/me', { token: session.body.token })).status, 401);
    const [row] = await auditFor(id, 'user.switch_on');
    assert.deepEqual(row.details, { role: 'visitor', email });
  });

  test("an admin can't switch off their own account", async () => {
    const res = await switchAccount(admin.id, false);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'own_account');
    assert.equal((await api('/auth/me', { token: admin.token })).status, 200);
  });

  test('the last admin account that is on stays on', async () => {
    const other = await createUser('admin', 'Users Second Admin');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Only these two admins are on, for the length of this transaction.
      await client.query(
        `UPDATE users SET is_active = false WHERE role = 'admin' AND is_active AND id NOT IN ($1, $2)`,
        [admin.id, other.id],
      );
      const actor = { id: admin.id, role: 'admin' };
      const off = await switchAccountWith(client, actor, other.id, false);
      assert.equal(off.is_active, false);
      await assert.rejects(switchAccountWith(client, { id: other.id, role: 'admin' }, admin.id, false), {
        status: 409,
        code: 'last_admin',
        message: 'Users Test Admin is the last admin, so their account stays on',
      });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    assert.equal((await api('/auth/me', { token: other.token })).status, 200);
  });

  test('two admins switching each other off at once never deadlock or fail', async () => {
    for (let round = 0; round < 5; round++) {
      const one = await createUser('admin', `Users Race One ${round}`);
      const two = await createUser('admin', `Users Race Two ${round}`);
      const results = await Promise.all([
        switchAccount(two.id, false, one.token),
        switchAccount(one.id, false, two.token),
      ]);
      const statuses = results.map((res) => res.status);
      // Each goes through, or finds its own session already ended by the other.
      assert.ok(
        statuses.every((status) => status === 200 || status === 401),
        JSON.stringify(results.map((res) => res.body)),
      );
      assert.ok(statuses.includes(200));
    }
  });

  test('is for admins only, and needs a real account and a yes or no', async () => {
    const club = await createUser('club', 'Users Club', 'Users Club Org');
    const student = await createUser('student', 'Users Student');
    assert.equal((await api('/admin/users', { token: club.token })).status, 403);
    assert.equal(
      (await addAccount({ kind: 'guest', fullName: 'Sneaky', email: uniqueEmail('x') }, club.token)).status,
      403,
    );
    assert.equal((await switchAccount(student.id, false, club.token)).status, 403);
    assert.equal((await switchAccount(randomUUID(), false)).status, 404);
    assert.equal((await switchAccount('not-an-id', false)).status, 400);
    assert.equal(
      (await api(`/admin/users/${student.id}`, { method: 'PATCH', token: admin.token, body: {} })).status,
      400,
    );
  });
});
