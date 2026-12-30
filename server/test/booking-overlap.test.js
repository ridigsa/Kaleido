// Two admins approve two overlapping room bookings at the same moment.
// Exactly one approval may succeed; the other must fail.
//
//   npm run test:overlap                     Postgres must be up (npm run db:up)
//   OVERLAP_ROUNDS=50 npm run test:overlap   more rounds of part 1
//
// Part 1 goes through the HTTP API, the way two admins pressing Approve at
// once would. HTTP timing alone can't promise that the two database
// transactions really overlap, so part 2 makes them overlap for certain. On
// two database connections it starts the second approval while the first is
// still uncommitted, checks that Postgres makes the second one wait, then
// commits the first and checks that the second is refused by the
// booking_no_overlap exclusion constraint. In a last case the first is rolled
// back instead, and the waiting approval then goes through: it really was
// waiting on the first one's outcome.

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { approvedEvent, createRoom, createUser, pool, refuseProduction, startApi } from './support.js';

refuseProduction('the overlap test');

const ROUNDS = Number(process.env.OVERLAP_ROUNDS ?? 10);
const HOUR = 3_600_000;

let api;
let closeApi;
let room;
let clubA;
let clubB;
let adminA;
let adminB;
let day = 0; // every case books a fresh day in the test's own room

before(async () => {
  ({ api, close: closeApi } = await startApi());
  room = await createRoom('Overlap Test Room');
  clubA = await createUser('club', 'Overlap Test Club A Lead', 'Overlap Club A');
  clubB = await createUser('club', 'Overlap Test Club B Lead', 'Overlap Club B');
  adminA = await createUser('admin', 'Overlap Test Admin A');
  adminB = await createUser('admin', 'Overlap Test Admin B');
  // Each club books the room for an approved event of its own.
  clubA.eventId = await approvedEvent(api, { club: clubA, admin: adminA });
  clubB.eventId = await approvedEvent(api, { club: clubB, admin: adminB });
});

after(() => closeApi());

describe('two admins approve two overlapping requests through the API at the same moment', () => {
  for (let round = 1; round <= ROUNDS; round++) {
    test(`round ${round}: one approval succeeds, the other fails with booking_conflict`, async (t) => {
      const [a, b] = await overlappingPair();

      const [resA, resB] = await Promise.all([approve(adminA, a.id), approve(adminB, b.id)]);

      assert.deepEqual([resA.status, resB.status].sort(), [200, 409], 'exactly one approval succeeds');
      const [won, lost, refusal] = resA.status === 200 ? [a, b, resB] : [b, a, resA];
      assert.equal(refusal.body.error.code, 'booking_conflict');
      assert.equal(refusal.body.error.details.conflictsWith.id, won.id, 'the refusal names the booking that won');
      assert.equal(await statusOf(won.id), 'approved');
      assert.equal(await statusOf(lost.id), 'pending', 'the refused request stays pending, nothing is lost');
      t.diagnostic(`${won === a ? 'Admin A' : 'Admin B'} won; the other got 409 booking_conflict`);
    });
  }
});

describe('the same two approvals on two database connections, forced to overlap', () => {
  // The statement approveBooking runs, without its room and audit details.
  const APPROVE = `UPDATE bookings SET status = 'approved', reviewed_by = $2, reviewed_at = now()
                    WHERE id = $1 AND status = 'pending' AND starts_at > now()`;
  let first;
  let second;
  let secondPid;

  before(async () => {
    first = new pg.Client({ connectionString: process.env.DATABASE_URL });
    second = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await Promise.all([first.connect(), second.connect()]);
    secondPid = (await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  });

  after(() => Promise.all([first.end(), second.end()]));

  test('the second approval waits for the first, then fails when the first commits', async (t) => {
    const [a, b] = await overlappingPair();
    try {
      await first.query('BEGIN');
      await first.query(APPROVE, [a.id, adminA.id]); // approved, not yet committed

      await second.query('BEGIN');
      const secondApproval = track(second.query(APPROVE, [b.id, adminB.id]));
      const wait = await waitUntilBlocked(secondPid);
      assert.equal(secondApproval.done, false, 'the second approval has not finished');

      await first.query('COMMIT');
      const outcome = await secondApproval.result;

      assert.equal(outcome.error?.code, '23P01', 'the second approval fails with an exclusion violation');
      assert.equal(outcome.error?.constraint, 'booking_no_overlap');
      await second.query('ROLLBACK');
      assert.equal(await statusOf(a.id), 'approved');
      assert.equal(await statusOf(b.id), 'pending');
      t.diagnostic(
        `second approval waited ${wait.ms} ms (${wait.type}: ${wait.event}), then: ${outcome.error.message}`,
      );
    } finally {
      await rollbackBoth();
    }
  });

  test('if the first is rolled back instead, the waiting approval goes through', async (t) => {
    const [a, b] = await overlappingPair();
    try {
      await first.query('BEGIN');
      await first.query(APPROVE, [a.id, adminA.id]);

      await second.query('BEGIN');
      const secondApproval = track(second.query(APPROVE, [b.id, adminB.id]));
      const wait = await waitUntilBlocked(secondPid);

      await first.query('ROLLBACK');
      const outcome = await secondApproval.result;

      assert.equal(outcome.error, undefined, `the second approval succeeds (${outcome.error?.message})`);
      assert.equal(outcome.rowCount, 1);
      await second.query('COMMIT');
      assert.equal(await statusOf(a.id), 'pending');
      assert.equal(await statusOf(b.id), 'approved');
      t.diagnostic(`second approval waited ${wait.ms} ms, then went through once the first rolled back`);
    } finally {
      await rollbackBoth();
    }
  });

  // Leaves both connections outside any transaction, even after a failed assertion.
  async function rollbackBoth() {
    await first.query('ROLLBACK').catch(() => {});
    await second.query('ROLLBACK').catch(() => {});
  }
});

// ---------------------------------------------------------------- helpers

// Two requests for the test room on a fresh day: 10:00-12:00 from club A and
// 11:00-13:00 from club B. They overlap from 11:00 to 12:00.
async function overlappingPair() {
  day += 1;
  const midnight = new Date(Date.now() + (30 + day) * 24 * HOUR);
  midnight.setUTCHours(0, 0, 0, 0);
  const at = (hour) => new Date(midnight.getTime() + hour * HOUR).toISOString();
  return [await requestRoom(clubA, at(10), at(12)), await requestRoom(clubB, at(11), at(13))];
}

async function requestRoom(club, startsAt, endsAt) {
  const res = await api('/bookings', {
    token: club.token,
    body: {
      eventId: club.eventId,
      roomId: room,
      purpose: 'Overlap test event',
      startsAt,
      endsAt,
      expectedHeadcount: 100,
    },
  });
  assert.equal(res.status, 201, `booking request failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function approve(admin, bookingId) {
  return api(`/bookings/${bookingId}/approve`, { token: admin.token, body: {} });
}

async function statusOf(bookingId) {
  const { rows } = await pool.query('SELECT status FROM bookings WHERE id = $1', [bookingId]);
  return rows[0].status;
}

// Lets the test ask whether a query has finished without awaiting it.
function track(queryPromise) {
  const tracked = { done: false };
  tracked.result = queryPromise.then(
    (res) => {
      tracked.done = true;
      return { rowCount: res.rowCount };
    },
    (error) => {
      tracked.done = true;
      return { error };
    },
  );
  return tracked;
}

// Polls pg_stat_activity until the backend is waiting on a lock.
async function waitUntilBlocked(pid, timeoutMs = 5_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { rows } = await pool.query('SELECT wait_event_type, wait_event FROM pg_stat_activity WHERE pid = $1', [pid]);
    if (rows[0]?.wait_event_type === 'Lock') {
      return { type: rows[0].wait_event_type, event: rows[0].wait_event, ms: Date.now() - started };
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`the second approval never waited on a lock within ${timeoutMs} ms`);
}
