// Passes at the gate: signed QR tokens, reissue, the once-a-day check-in rule
// under 20 parallel scans, the code fallback, who may scan (admins only), and
// what the gate sees of today.
//
//   npm test        Postgres must be up (npm run db:up)

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createUser, pool, refuseProduction, startApi } from '../../../test/support.js';
import { signPassToken } from './pass-token.js';
import { createOrganiser, eventWithSlot, registered } from './test-helpers.js';

refuseProduction('the check-in test');

const PARALLEL = 20;

let api;
let closeApi;
let admin; // runs the gate
let club; // hosts the event; looks up and reissues its passes
let otherClub;
let visitor; // visitors always get a pass
let event;
let slotId;

before(async () => {
  ({ api, close: closeApi } = await startApi());
  admin = await createUser('admin', 'Check-in Test Admin');
  club = await createOrganiser('Check-in Test Club');
  otherClub = await createOrganiser('Check-in Other Club');
  visitor = await createUser('visitor', 'Check-in Test Visitor');
  ({ event, slotId } = await eventWithSlot(api, { club, admin }));
});

after(() => closeApi());

/** A new visitor registered for the event, with their pass. */
async function freshPass() {
  const holder = await createUser('visitor', 'Check-in Pass Holder');
  const registration = await registered(api, holder, event.id, slotId);
  assert.ok(registration.pass?.token, 'visitors get a pass with a QR token');
  return { holder, pass: registration.pass };
}

function checkIn(token, { scanner = admin, gate } = {}) {
  return api('/check-ins', { token: scanner.token, body: { token, ...(gate && { gate }) } });
}

async function lastRejection(passId) {
  const { rows } = await pool.query(
    `SELECT details FROM audit_log WHERE action = 'checkin.reject' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
    [passId],
  );
  return rows[0]?.details;
}

describe('a valid pass', () => {
  test("shows as used in the holder's schedule once checked in", async () => {
    const { holder, pass } = await freshPass();
    const mine = async () =>
      (await api('/events/schedule', { token: holder.token })).body.registrations.find((r) => r.pass?.id === pass.id);

    assert.equal((await mine()).pass.lastCheckedInAt, null, 'not scanned yet');
    const scan = await checkIn(pass.token);
    assert.equal(scan.status, 201, JSON.stringify(scan.body));
    assert.equal((await mine()).pass.lastCheckedInAt, scan.body.checkIn.at);
  });

  test('checks in once, and a second scan says when it already did', async () => {
    const { pass } = await freshPass();

    const first = await checkIn(pass.token);
    const second = await checkIn(pass.token);

    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.checkIn.gate, 'Main gate', 'a scan without a gate name gets the default');
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'already_checked_in');
    assert.match(second.body.error.message, /^Already checked in at \d\d:\d\d$/);
    assert.equal((await lastRejection(pass.id)).reason, 'already_checked_in');
  });

  test(`${PARALLEL} gates scanning the same pass at once: exactly one check-in`, async () => {
    const { pass } = await freshPass();

    const results = await Promise.all(
      Array.from({ length: PARALLEL }, (_, i) => checkIn(pass.token, { gate: `Gate ${i + 1}` })),
    );

    const statuses = results.map((res) => res.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1, `exactly one success, got ${statuses}`);
    assert.ok(
      results.filter((res) => res.status !== 201).every((res) => res.body.error.code === 'already_checked_in'),
      'every other scan is told it already checked in',
    );
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM check_ins WHERE pass_id = $1', [pass.id]);
    assert.equal(rows[0].n, 1, 'one row in check_ins');
  });
});

describe('a bad token', () => {
  test('a forged or edited token is refused and the failed signature is audited', async () => {
    const { pass } = await freshPass();
    const parts = pass.token.split('.');
    const lastChar = parts[5].at(-1) === 'A' ? 'B' : 'A';
    const badSignature = [...parts.slice(0, 5), parts[5].slice(0, -1) + lastChar].join('.');
    const otherVersion = [parts[0], parts[1], '7', ...parts.slice(3)].join('.');

    for (const token of [badSignature, otherVersion, 'KLP1.not-a-pass', '']) {
      const res = await checkIn(token);
      assert.equal(res.status, 400, `refused: ${token}`);
      assert.ok(['pass_invalid', 'validation_failed'].includes(res.body.error.code));
    }

    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM audit_log
        WHERE action = 'checkin.reject' AND actor_id = $1 AND details->>'reason' = 'bad_signature'`,
      [admin.id],
    );
    assert.ok(rows[0].n >= 3, 'each failed signature check is in the audit log');
  });

  test('an expired token is refused even with a genuine signature', async () => {
    const { pass } = await freshPass();
    const { rows } = await pool.query('SELECT version, nonce FROM passes WHERE id = $1', [pass.id]);
    const expired = signPassToken({
      passId: pass.id,
      version: rows[0].version,
      nonce: rows[0].nonce,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const res = await checkIn(expired);

    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'pass_expired');
  });
});

describe('reissue', () => {
  test('there is no cancelling a pass', async () => {
    const { pass } = await freshPass();
    for (const user of [club, admin]) {
      const res = await api(`/passes/${pass.id}/revoke`, { token: user.token, body: { reason: 'Shared online' } });
      assert.equal(res.status, 404);
    }
    assert.equal((await checkIn(pass.token)).status, 201, 'the pass still works');
  });

  test('after the host reissues it, the old QR and code fail and the new QR works', async () => {
    const { holder, pass } = await freshPass();

    const reissue = await api(`/passes/${pass.id}/reissue`, { token: club.token, method: 'POST' });
    assert.equal(reissue.status, 200);
    assert.equal(reissue.body.pass.version, pass.version + 1);

    const oldScan = await checkIn(pass.token);
    assert.equal(oldScan.status, 409);
    assert.equal(oldScan.body.error.code, 'pass_superseded');

    const oldCode = await api('/check-ins/by-code', { token: admin.token, body: { code: pass.code } });
    assert.equal(oldCode.status, 404, 'the old code is gone too');

    const fresh = await api(`/passes/${pass.id}`, { token: holder.token });
    assert.notEqual(fresh.body.pass.token, pass.token);
    assert.equal((await checkIn(fresh.body.pass.token)).status, 201);
  });
});

describe('the code under the QR', () => {
  test('the gate looks a pass up by code and checks it in, in any case and without the dash', async () => {
    const { holder, pass } = await freshPass();
    const typed = pass.code.replace('-', '').toLowerCase();

    const lookup = await api(`/passes/lookup?code=${typed}`, { token: admin.token });
    const byCode = await api('/check-ins/by-code', { token: admin.token, body: { code: typed, gate: 'Help Desk' } });
    const again = await api(`/passes/lookup?code=${pass.code}`, { token: admin.token });

    assert.equal(lookup.status, 200);
    assert.deepEqual(lookup.body.pass.holder, { id: holder.id, name: 'Check-in Pass Holder', role: 'visitor' });
    assert.equal(lookup.body.checkedInToday, null);
    assert.equal(byCode.status, 201);
    assert.equal(byCode.body.checkIn.method, 'code');
    assert.equal(again.body.checkedInToday.gate, 'Help Desk');
  });

  test('the host club looks up its own passes, and sees first name and ID only', async () => {
    const withPasses = await eventWithSlot(api, { club, admin, event: { studentPasses: true } });
    const student = await createUser('student', 'Meera Iyer');
    const studentId = `CI${student.id.slice(0, 8).toUpperCase()}`;
    await pool.query('UPDATE users SET student_id = $2 WHERE id = $1', [student.id, studentId]);
    const { pass } = await registered(api, student, withPasses.event.id, withPasses.slotId);

    const lookup = await api(`/passes/lookup?code=${pass.code}`, { token: club.token });

    assert.equal(lookup.status, 200);
    assert.deepEqual(lookup.body.pass.holder, { id: student.id, firstName: 'Meera', studentId, role: 'student' });
    assert.ok(!JSON.stringify(lookup.body).includes('Iyer'), 'no surname');
  });
});

describe('who may check people in', () => {
  test('only admins: the host club, students, visitors and vendors are refused (403)', async () => {
    const { pass } = await freshPass();
    const student = await createUser('student', 'Check-in Test Student');
    const vendor = await createUser('vendor', 'Check-in Test Vendor', 'Test Stall');

    for (const scanner of [club, student, visitor, vendor]) {
      const res = await checkIn(pass.token, { scanner });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'forbidden');
      const typed = await api('/check-ins/by-code', { token: scanner.token, body: { code: pass.code } });
      assert.equal(typed.status, 403);
    }
    assert.equal((await api('/check-ins/today', { token: club.token })).status, 403);
    assert.equal((await checkIn(pass.token)).status, 201, 'an admin checks it in');
  });

  test('another club cannot look up or reissue passes for this event', async () => {
    const { pass } = await freshPass();

    const lookup = await api(`/passes/lookup?code=${pass.code}`, { token: otherClub.token });
    const reissue = await api(`/passes/${pass.id}/reissue`, { token: otherClub.token, method: 'POST' });

    assert.equal(lookup.status, 404);
    assert.equal(reissue.status, 404);
  });

  test('check-in opens 3 hours before the slot starts', async () => {
    const later = await eventWithSlot(api, { club, admin, startsIn: 5 });
    const holder = await createUser('visitor', 'Check-in Early Visitor');
    const { pass } = await registered(api, holder, later.event.id, later.slotId);

    const res = await checkIn(pass.token);

    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'check_in_not_open');
  });
});

describe("the gate's day", () => {
  test('counts check-ins today and lists the slots open now, with their passes checked in', async () => {
    // Narrowed to this event: earlier test runs leave many slots open.
    const open = async () => {
      const res = await api(`/check-ins/today?eventId=${event.id}`, { token: admin.token });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return { ...res.body, slot: res.body.openSlots.find((s) => s.id === slotId) };
    };
    const { pass } = await freshPass();
    const before = await open();

    assert.ok(before.slot, 'a slot starting within the hour is open');
    assert.equal(before.slot.event.title, event.title);
    assert.ok(before.slot.registered >= before.slot.withPass && before.slot.withPass >= before.slot.checkedIn);

    assert.equal((await checkIn(pass.token)).status, 201);
    const after = await open();
    assert.equal(after.slot.checkedIn, before.slot.checkedIn + 1);
    assert.ok(after.checkedInToday >= before.checkedInToday + 1);

    assert.ok(after.openSlotCount >= after.openSlots.length);
    // Still to come counts every open slot, so at least this event's pass holders not yet in.
    const waiting = after.openSlots.reduce((sum, s) => sum + Math.max(s.withPass - s.checkedIn, 0), 0);
    assert.ok(Number.isInteger(after.stillToCome) && after.stillToCome >= waiting);

    // A slot whose check-in hasn't opened yet isn't listed.
    const later = await eventWithSlot(api, { club, admin, startsIn: 5 });
    const notYet = await api(`/check-ins/today?eventId=${later.event.id}`, { token: admin.token });
    assert.deepEqual(notYet.body.openSlots, []);
    assert.equal((await api('/check-ins/today?eventId=nope', { token: admin.token })).status, 400);
  });
});

describe('a pass belongs to its holder', () => {
  test("another attendee asking for someone's pass gets 404", async () => {
    const { holder, pass } = await freshPass();
    const stranger = await createUser('student', 'Check-in Nosy Student');

    const own = await api(`/passes/${pass.id}`, { token: holder.token });
    const other = await api(`/passes/${pass.id}`, { token: stranger.token });

    assert.equal(own.status, 200);
    assert.equal(other.status, 404);
    assert.equal(other.body.error.code, 'pass_not_found');
    assert.equal(JSON.stringify(other.body).includes(pass.code), false, 'nothing about the pass leaks');
  });
});
