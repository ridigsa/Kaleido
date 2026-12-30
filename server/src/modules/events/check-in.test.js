// Passes at the gate: signed QR tokens, revoke and reissue, the once-a-day
// check-in rule under 20 parallel scans, the code fallback, and who may scan.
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
let admin;
let club; // hosts the event and scans at its gates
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

function checkIn(token, { scanner = club, gate = 'Main Gate' } = {}) {
  return api('/check-ins', { token: scanner.token, body: { token, gate } });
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

  test('checks in once, and a second scan says when and where it already did', async () => {
    const { pass } = await freshPass();

    const first = await checkIn(pass.token, { gate: 'North Gate' });
    const second = await checkIn(pass.token, { gate: 'South Gate' });

    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.checkIn.gate, 'North Gate');
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'already_checked_in');
    assert.match(second.body.error.message, /^Already checked in at \d\d:\d\d by North Gate$/);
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
      [club.id],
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

describe('revoke and reissue', () => {
  test('a revoked pass is refused at the gate, and revoking is final', async () => {
    const { pass } = await freshPass();

    const revoke = await api(`/passes/${pass.id}/revoke`, { token: club.token, body: { reason: 'Shared online' } });
    const scan = await checkIn(pass.token);
    const reissue = await api(`/passes/${pass.id}/reissue`, { token: club.token, method: 'POST' });

    assert.equal(revoke.status, 200);
    assert.equal(revoke.body.pass.status, 'revoked');
    assert.equal(scan.status, 409);
    assert.equal(scan.body.error.code, 'pass_revoked');
    assert.equal(reissue.status, 409, 'a revoked pass cannot be brought back');
    assert.equal((await lastRejection(pass.id)).reason, 'revoked');
  });

  test('after a reissue the old QR and code fail and the new QR works', async () => {
    const { holder, pass } = await freshPass();

    const reissue = await api(`/passes/${pass.id}/reissue`, { token: club.token, method: 'POST' });
    assert.equal(reissue.status, 200);
    assert.equal(reissue.body.pass.version, pass.version + 1);

    const oldScan = await checkIn(pass.token);
    assert.equal(oldScan.status, 409);
    assert.equal(oldScan.body.error.code, 'pass_superseded');

    const oldCode = await api('/check-ins/by-code', { token: club.token, body: { code: pass.code, gate: 'Desk' } });
    assert.equal(oldCode.status, 404, 'the old code is gone too');

    const fresh = await api(`/passes/${pass.id}`, { token: holder.token });
    assert.notEqual(fresh.body.pass.token, pass.token);
    assert.equal((await checkIn(fresh.body.pass.token)).status, 201);
  });
});

describe('the code under the QR', () => {
  test('gate staff look a pass up by code and check it in, in any case and without the dash', async () => {
    const { holder, pass } = await freshPass();
    const typed = pass.code.replace('-', '').toLowerCase();

    const lookup = await api(`/passes/lookup?code=${typed}`, { token: club.token });
    const byCode = await api('/check-ins/by-code', { token: club.token, body: { code: typed, gate: 'Help Desk' } });
    const again = await api(`/passes/lookup?code=${pass.code}`, { token: club.token });

    assert.equal(lookup.status, 200);
    assert.equal(lookup.body.pass.holder.id, holder.id);
    assert.equal(lookup.body.checkedInToday, null);
    assert.equal(byCode.status, 201);
    assert.equal(byCode.body.checkIn.method, 'code');
    assert.equal(again.body.checkedInToday.gate, 'Help Desk');
  });
});

describe('who may check people in', () => {
  test('students, visitors and vendors are refused (403)', async () => {
    const { pass } = await freshPass();
    const student = await createUser('student', 'Check-in Test Student');
    const vendor = await createUser('vendor', 'Check-in Test Vendor', 'Test Stall');

    for (const scanner of [student, visitor, vendor]) {
      const res = await checkIn(pass.token, { scanner });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'forbidden');
    }
  });

  test('another club cannot check in or look up passes for this event', async () => {
    const { pass } = await freshPass();

    const scan = await checkIn(pass.token, { scanner: otherClub });
    const lookup = await api(`/passes/lookup?code=${pass.code}`, { token: otherClub.token });
    const revoke = await api(`/passes/${pass.id}/revoke`, { token: otherClub.token, body: { reason: 'Not mine' } });

    assert.equal(scan.status, 403);
    assert.equal(scan.body.error.code, 'not_your_event');
    assert.equal(lookup.status, 404);
    assert.equal(revoke.status, 404);
  });

  test('an admin can check in at any event', async () => {
    const { pass } = await freshPass();
    assert.equal((await checkIn(pass.token, { scanner: admin })).status, 201);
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
