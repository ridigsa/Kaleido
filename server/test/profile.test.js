// Profile details: a student's ID number and a club's faculty adviser come
// back with the signed-in user, the database keeps each on the right kind of
// account, and nobody can change them through the API.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from './support.js';

refuseProduction('the profile test');

let api;
let closeApi;

before(async () => {
  ({ api, close: closeApi } = await startApi());
});

after(() => closeApi());

const uniqueId = () => `T${randomUUID().slice(0, 8).toUpperCase()}`;

async function setColumn(userId, column, value) {
  await pool.query(`UPDATE users SET ${column} = $2 WHERE id = $1`, [userId, value]);
}

describe('profile details', () => {
  test("a student's ID number comes back with the signed-in user", async () => {
    const student = await createUser('student', 'Profile Student');
    const studentId = uniqueId();
    await setColumn(student.id, 'student_id', studentId);

    const me = await api('/auth/me', { token: student.token });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.studentId, studentId);
    assert.equal(me.body.user.facultyAdviser, null);
  });

  test("a club's faculty adviser comes back with the signed-in user", async () => {
    const club = await createUser('club', 'Profile Club Lead', 'Profile Club');
    await setColumn(club.id, 'faculty_adviser', 'Test Adviser');

    const me = await api('/auth/me', { token: club.token });
    assert.equal(me.body.user.facultyAdviser, 'Test Adviser');
    assert.equal(me.body.user.studentId, null);
  });

  test('only students have an ID number, and only clubs a faculty adviser', async () => {
    const visitor = await createUser('visitor', 'Profile Visitor');
    const student = await createUser('student', 'Profile Student Two');

    await assert.rejects(setColumn(visitor.id, 'student_id', uniqueId()), {
      constraint: 'users_student_id_for_students',
    });
    await assert.rejects(setColumn(student.id, 'faculty_adviser', 'Someone'), {
      constraint: 'users_faculty_adviser_for_organisers',
    });
  });

  test('two students cannot share an ID number, whatever its letter case', async () => {
    const first = await createUser('student', 'Profile Student Three');
    const second = await createUser('student', 'Profile Student Four');
    const studentId = uniqueId();
    await setColumn(first.id, 'student_id', studentId);

    await assert.rejects(setColumn(second.id, 'student_id', studentId.toLowerCase()), {
      constraint: 'users_student_id_key',
    });
  });

  test('there is no way to change them through the API', async () => {
    const student = await createUser('student', 'Profile Student Five');
    const studentId = uniqueId();
    await setColumn(student.id, 'student_id', studentId);

    for (const method of ['PATCH', 'PUT']) {
      const res = await api('/auth/me', { method, token: student.token, body: { studentId: 'CHANGED' } });
      assert.equal(res.status, 404, `${method} /auth/me`);
    }
    const me = await api('/auth/me', { token: student.token });
    assert.equal(me.body.user.studentId, studentId);
  });
});
