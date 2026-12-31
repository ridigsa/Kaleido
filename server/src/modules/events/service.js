// Business rules for events, registrations, passes and check-ins. The hard
// guarantees (seat limits, one registration per slot, slots inside approved
// bookings, one check-in per day) live in the database (0003_events.sql);
// this layer decides who may do what and turns outcomes into clear errors.

import { pool, withTransaction } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { ConflictError, ForbiddenError, HttpError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { insertLegs, systemWalletId } from '../../lib/ledger.js';
import { notify } from '../notifications/service.js';
import { readPassToken, sameNonce, signPassToken } from './pass-token.js';
import { detectPosterType } from './poster.js';
import * as repo from './repository.js';

/** Organisers are warned once a slot is this full, so they can book a bigger room. */
export const NEARLY_FULL_PERCENT = 95;

export function isNearlyFull({ registered_count: registered, capacity }) {
  return registered * 100 >= capacity * NEARLY_FULL_PERCENT;
}

const FEST_CLOCK = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const festTime = (date) => FEST_CLOCK.format(date);

/** The host of the event, or an admin. */
export function canManage(user, hostId) {
  return user.role === 'admin' || user.id === hostId;
}

function assertCanManage(user, event) {
  if (!canManage(user, event.host_id)) {
    throw new ForbiddenError('Only the club or department hosting this event, or an admin, can do this', {
      code: 'not_event_host',
    });
  }
}

const eventNotFound = () => new NotFoundError('Event not found', { code: 'event_not_found' });

/** Approved events are public; a request still waiting, or one turned down, only its host and admins see. */
function canSee(user, event) {
  return event.review_status === 'approved' || canManage(user, event.host_id);
}
const slotNotFound = () => new NotFoundError('Slot not found', { code: 'slot_not_found' });
const passNotFound = () => new NotFoundError('Pass not found', { code: 'pass_not_found' });

// ---------------------------------------------------------------------------
// Browsing
// ---------------------------------------------------------------------------

/**
 * Attendees see approved events with a slot that hasn't ended (or any slot
 * in the chosen dates). Organisers asking for `mine` see all their own
 * events, including past ones, requests and ones without slots yet. An admin
 * asking for a `review` status without `mine` sees every club's, which is
 * the queue of requests to approve.
 */
const SHOW = { headliners: 'headliners', clubs: 'club', departments: 'department' };

export async function listEvents({ user, q, from, to, show, sort, page, pageSize, mine, review }) {
  const reviewQueue = Boolean(review) && !mine;
  if (reviewQueue && user.role !== 'admin') {
    throw new ForbiddenError("Only admins see other clubs' event requests", { code: 'forbidden' });
  }
  const allDates = mine || reviewQueue;
  const useDates = !allDates || Boolean(from || to);
  const rows = await repo.listEvents(pool, {
    search: q || null,
    hostId: mine ? user.id : null,
    slotsBetween: useDates ? { from: from ?? (allDates ? null : new Date()), to: to ?? null } : null,
    show: show ? SHOW[show] : null,
    review: review ?? (mine ? null : 'approved'),
    sort,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return { rows, total: rows[0]?.total ?? 0 };
}

/** The fest days still to come that have events, for the day filter: two weeks at most. */
export async function listEventDays() {
  return repo.listEventDays(pool, { limit: 14 });
}

/** The event page: details and slots, plus organiser-only numbers for the host and admins. */
export async function getEvent({ user, eventId }, db = pool) {
  const event = await repo.findEvent(db, eventId);
  if (!event || !canSee(user, event)) throw eventNotFound();
  const slots = await repo.listSlots(db, eventId, user.id);
  return { event, slots, organiserView: canManage(user, event.host_id) };
}

export async function getPoster({ user, eventId }) {
  const poster = await repo.findPoster(pool, eventId);
  if (!poster || !canSee(user, poster)) {
    throw new NotFoundError('This event has no poster', { code: 'poster_not_found' });
  }
  return poster;
}

// ---------------------------------------------------------------------------
// Organising
// ---------------------------------------------------------------------------

/**
 * A club or department asks to host an event. It waits for an admin, who
 * approves it or turns it down with a note; only then can the club book a
 * room for it and add slots. An admin creating an event names the host, and
 * approves it in the same step.
 */
export async function createEvent({ user, input, req }) {
  const hostId = hostFor(user, input.hostId);
  return withTransaction(async (client) => {
    const eventId = await repo.insertEvent(client, { ...input, hostId });
    await audit(client, {
      actor: user,
      action: 'event.create',
      entityType: 'event',
      entityId: eventId,
      details: {
        after: {
          hostId,
          title: input.title,
          eventType: input.eventType,
          preferredStartsAt: input.preferredStartsAt,
          feePaise: input.feePaise,
          studentPasses: input.studentPasses,
        },
      },
      req,
    });
    if (user.role === 'admin') {
      await decide(client, { user, event: { id: eventId, title: input.title, hostId }, decision: 'approve', req });
    }
    return getEvent({ user, eventId }, client);
  });
}

/**
 * An admin approves an event request, or rejects it with a note for the
 * club. The decision is final; a club turned down sends a new request.
 */
export async function reviewEvent({ user, eventId, decision, note, req }) {
  return withTransaction(async (client) => {
    const event = await repo.findEvent(client, eventId, { lock: 'UPDATE' });
    if (!event) throw eventNotFound();
    if (event.review_status !== 'pending') {
      throw new ConflictError(`This event was already ${event.review_status}, and that is final`, {
        code: 'event_review_final',
      });
    }
    await decide(client, {
      user,
      event: { id: eventId, title: event.title, hostId: event.host_id },
      decision,
      note,
      req,
    });
    return getEvent({ user, eventId }, client);
  });
}

/** For an event an admin hasn't approved (yet): no rooms, no slots. */
export function notApproved(event) {
  return new ConflictError(
    event.review_status === 'pending'
      ? 'An admin has not approved this event yet. Rooms and slots come after that'
      : 'This event was not approved, so it cannot have rooms or slots',
    { code: 'event_not_approved' },
  );
}

/** Records the decision and tells the host. */
async function decide(client, { user, event, decision, note = null, req }) {
  const status = decision === 'approve' ? 'approved' : 'rejected';
  await repo.reviewEvent(client, event.id, { status, note, reviewedBy: user.id });
  await audit(client, {
    actor: user,
    action: decision === 'approve' ? 'event.approve' : 'event.reject',
    entityType: 'event',
    entityId: event.id,
    details: { note },
    req,
  });
  await notify(client, {
    userIds: [event.hostId],
    kind: decision === 'approve' ? 'event_approved' : 'event_rejected',
    details: { eventId: event.id, eventTitle: event.title, note },
    link: `/manage/${event.id}`,
  });
}

function hostFor(user, requestedHostId) {
  if (user.role === 'admin') {
    if (!requestedHostId) {
      throw new ValidationError('Invalid request', {
        details: [{ path: 'hostId', message: 'Name the club or department hosting this event' }],
      });
    }
    return requestedHostId;
  }
  if (requestedHostId && requestedHostId !== user.id) {
    throw new ForbiddenError('Clubs and departments create events for themselves', { code: 'not_event_host' });
  }
  return user.id;
}

const EVENT_AUDIT_FIELDS = {
  title: 'title',
  eventType: 'event_type',
  preferredStartsAt: 'preferred_starts_at',
  details: 'details',
  feePaise: 'fee_paise',
  studentPasses: 'student_passes',
};

/**
 * Edits the title, type, preferred time, details, fee or student-pass
 * setting. The fee is fixed once an admin approves the event. The event row
 * is locked first, so a registration in flight finishes before the "anyone
 * registered?" check runs; the database refuses the change either way.
 */
export async function updateEvent({ user, eventId, changes, req }) {
  return withTransaction(async (client) => {
    const before = await repo.findEvent(client, eventId, { lock: 'UPDATE' });
    if (!before) throw eventNotFound();
    assertCanManage(user, before);

    if ('feePaise' in changes && changes.feePaise !== before.fee_paise && before.review_status === 'approved') {
      throw new ConflictError('An admin approved this event with its fee, so the fee can no longer change', {
        code: 'event_fee_locked',
      });
    }
    const settingsChange =
      ('feePaise' in changes && changes.feePaise !== before.fee_paise) ||
      ('studentPasses' in changes && changes.studentPasses !== before.student_passes);
    if (settingsChange && before.has_registrations) {
      throw new ConflictError(
        'People have already registered, so the fee and the student pass setting can no longer change',
        { code: 'event_settings_locked' },
      );
    }

    await repo.updateEvent(client, eventId, changes);
    await audit(client, {
      actor: user,
      action: 'event.update',
      entityType: 'event',
      entityId: eventId,
      details: {
        before: Object.fromEntries(Object.keys(changes).map((key) => [key, before[EVENT_AUDIT_FIELDS[key]]])),
        after: changes,
      },
      req,
    });
    return getEvent({ user, eventId }, client);
  });
}

/** Stores the poster after checking that the bytes really are the declared image type. */
export async function savePoster({ user, eventId, declaredType, bytes, req }) {
  const actualType = Buffer.isBuffer(bytes) && bytes.length > 0 ? detectPosterType(bytes) : null;
  if (!actualType || actualType !== declaredType) {
    throw new ValidationError('Upload the poster as a JPEG, PNG or WebP image, sent with its own Content-Type', {
      code: 'poster_type',
      details: { declaredType: declaredType ?? null, detectedType: actualType },
    });
  }

  return withTransaction(async (client) => {
    const event = await repo.findEvent(client, eventId, { lock: 'SHARE' });
    if (!event) throw eventNotFound();
    assertCanManage(user, event);
    await repo.savePoster(client, { eventId, mimeType: actualType, bytes, uploadedBy: user.id });
    await audit(client, {
      actor: user,
      action: 'event.poster',
      entityType: 'event',
      entityId: eventId,
      details: { mimeType: actualType, bytes: bytes.length },
      req,
    });
    return getEvent({ user, eventId }, client);
  });
}

/** Adds a slot inside an approved room booking made for this event. */
export async function addSlot({ user, eventId, slot, req }) {
  return withTransaction(async (client) => {
    const event = await repo.findEvent(client, eventId, { lock: 'SHARE' });
    if (!event) throw eventNotFound();
    assertCanManage(user, event);
    if (event.review_status !== 'approved') throw notApproved(event);
    const slotId = await repo.insertSlot(client, eventId, slot);
    await audit(client, {
      actor: user,
      action: 'event.slot_add',
      entityType: 'event',
      entityId: eventId,
      details: { slotId, after: slot },
      req,
    });
    return getEvent({ user, eventId }, client);
  });
}

/**
 * Moves a slot to another approved booking of the host's (a new venue),
 * changes its time, or both. The database checks the new booking, sets the
 * capacity from its room, and refuses a room too small for the people
 * already registered. The old booking stays until the organiser cancels it.
 */
export async function updateSlot({ user, eventId, slotId, changes, req }) {
  return withTransaction(async (client) => {
    const before = await repo.findSlot(client, eventId, slotId, { lock: true });
    if (!before) throw slotNotFound();
    assertCanManage(user, before);
    if (before.ended) throw new ConflictError('This slot has already ended', { code: 'slot_ended' });

    await repo.updateSlot(client, slotId, changes);
    const after = await repo.findSlot(client, eventId, slotId);
    await audit(client, {
      actor: user,
      action: changes.bookingId && changes.bookingId !== before.booking_id ? 'event.slot_move' : 'event.slot_update',
      entityType: 'event',
      entityId: eventId,
      details: { slotId, before: slotForAudit(before), after: slotForAudit(after) },
      req,
    });
    await tellRegistrantsItMoved(client, before, after);
    return getEvent({ user, eventId }, client);
  });
}

/**
 * Tells everyone registered for a slot where and when it is now, if that
 * changed. A move to another booking in the same room at the same time
 * changes nothing they would notice, so it tells nobody.
 */
async function tellRegistrantsItMoved(client, before, after) {
  const moved =
    before.room_id !== after.room_id ||
    before.starts_at.getTime() !== after.starts_at.getTime() ||
    before.ends_at.getTime() !== after.ends_at.getTime();
  if (!moved || after.registered_count === 0) return;
  await notify(client, {
    userIds: await repo.registrantIds(client, after.id),
    kind: 'slot_moved',
    details: {
      eventId: after.event_id,
      eventTitle: after.event_title,
      slotId: after.id,
      room: after.room_name,
      startsAt: after.starts_at,
      endsAt: after.ends_at,
      before: { room: before.room_name, startsAt: before.starts_at, endsAt: before.ends_at },
    },
    link: `/events/${after.event_id}`,
  });
}

function slotForAudit(slot) {
  return {
    bookingId: slot.booking_id,
    room: slot.room_name,
    capacity: slot.capacity,
    startsAt: slot.starts_at,
    endsAt: slot.ends_at,
  };
}

/** Removes a slot nobody has registered for. */
export async function removeSlot({ user, eventId, slotId, req }) {
  return withTransaction(async (client) => {
    // FOR UPDATE also makes a registration arriving now wait, then fail.
    const slot = await repo.findSlot(client, eventId, slotId, { lock: true });
    if (!slot) throw slotNotFound();
    assertCanManage(user, slot);
    if (slot.registered_count > 0) {
      throw new ConflictError(`${slot.registered_count} people have registered for this slot, so it can't be removed`, {
        code: 'slot_has_registrations',
      });
    }
    await repo.deleteSlot(client, slotId);
    await audit(client, {
      actor: user,
      action: 'event.slot_remove',
      entityType: 'event',
      entityId: eventId,
      details: { slotId, before: slotForAudit(slot) },
      req,
    });
    return getEvent({ user, eventId }, client);
  });
}

// ---------------------------------------------------------------------------
// Attending
// ---------------------------------------------------------------------------

const alreadyRegistered = () =>
  new ConflictError('You are already registered for this slot', { code: 'already_registered' });

/**
 * Registers a student or visitor for a slot. No approval: the seat is taken
 * at once, or the database refuses with slot_full / already_registered.
 * A pass comes with it when the rules in 0003 say so.
 *
 * For a paid event the fee moves from the attendee's wallet to FEST_FEES in
 * the same transaction, before the seat is taken: if the slot turns out to be
 * full, or the balance is short, nothing is paid and no seat is taken. The
 * database checks the registration points at a payment of exactly the fee.
 */
export async function register({ user, eventId, slotId, req }) {
  return withTransaction(async (client) => {
    const slot = await repo.findSlot(client, eventId, slotId);
    if (!slot) throw slotNotFound();
    if (slot.ended) throw new ConflictError('This slot has ended', { code: 'registration_closed' });
    // The usual retry after a lost response: answered before any money moves.
    if (await repo.isRegistered(client, slotId, user.id)) throw alreadyRegistered();

    const feeTxnId = slot.event_fee_paise > 0 ? await payFee(client, { user, slot, req }) : null;
    const { id } = await repo.insertRegistration(client, slotId, user.id, feeTxnId);
    await tellHostIfNearlyFull(client, slot);
    return withToken(await repo.findRegistration(client, id, user.id));
  });
}

/**
 * Tells the host when this registration is the one that takes the slot to
 * 95% full. The registration has just raised the count under the slot's row
 * lock, so registrations take turns here and only one of them crosses.
 */
async function tellHostIfNearlyFull(client, slot) {
  const { registered_count: registered, capacity } = await repo.slotFill(client, slot.id);
  const crossed =
    isNearlyFull({ registered_count: registered, capacity }) &&
    !isNearlyFull({ registered_count: registered - 1, capacity });
  if (!crossed) return;
  await notify(client, {
    userIds: [slot.host_id],
    kind: 'slot_nearly_full',
    details: {
      eventId: slot.event_id,
      eventTitle: slot.event_title,
      slotId: slot.id,
      startsAt: slot.starts_at,
      registered,
      capacity,
    },
    link: `/manage/${slot.event_id}`,
  });
}

async function payFee(client, { user, slot, req }) {
  const wallet = await repo.findWalletOfOwner(client, user.id);
  if (!wallet) throw new HttpError(409, 'You have no wallet to pay from', { code: 'wallet_not_found' });
  if (wallet.status !== 'active') throw new HttpError(409, 'The wallet is frozen', { code: 'wallet_frozen' });

  const txnId = await repo.insertFeePayment(client, { userId: user.id, slot });
  // Another request for the same slot got there first and has committed.
  if (!txnId) throw alreadyRegistered();
  // wallet_no_overdraft refuses this, as insufficient_funds, if the balance is short.
  await insertLegs(client, txnId, [
    { walletId: wallet.id, amountPaise: -slot.event_fee_paise },
    { walletId: await systemWalletId(client, 'FEST_FEES'), amountPaise: slot.event_fee_paise },
  ]);
  await audit(client, {
    actor: user,
    action: 'event.fee_paid',
    entityType: 'event_slot',
    entityId: slot.id,
    details: { eventId: slot.event_id, feePaise: slot.event_fee_paise, transactionId: txnId },
    req,
  });
  return txnId;
}

/** Everything the user registered for, soonest first, each pass with its QR token. */
export async function mySchedule({ user }) {
  return (await repo.listSchedule(pool, user.id)).map(withToken);
}

/** The holder's own pass with its QR token. Someone else's pass is "not found". */
export async function myPass({ user, passId }) {
  const row = await repo.findPassOfHolder(pool, passId, user.id);
  if (!row) throw passNotFound();
  return withToken(row);
}

// The QR is minted from the stored version and nonce, so opening the pass
// twice shows the same QR, and a reissue changes it.
function withToken(row) {
  const token =
    row.pass_id && row.pass_status === 'active'
      ? signPassToken({ passId: row.pass_id, version: row.pass_version, nonce: row.pass_nonce, expiresAt: row.ends_at })
      : null;
  return { ...row, pass_token: token };
}

// ---------------------------------------------------------------------------
// Passes and the gate
// ---------------------------------------------------------------------------

/** Gate staff look up a pass by the code printed under its QR (their own events only). */
export async function lookupPass({ user, code }) {
  const pass = await repo.findPassForGate(pool, { code });
  if (!pass || !canManage(user, pass.host_id)) throw passNotFound();
  const checkIn = await repo.findTodaysCheckIn(pool, pass.id, pass.event_id);
  return { pass, checkIn };
}

/** A new QR and code for the same registration; the old ones stop working. */
export async function reissuePass({ user, passId, req }) {
  return withTransaction(async (client) => {
    const pass = await managedPass(client, user, passId);
    const reissued = await repo.reissuePass(client, passId);
    await audit(client, {
      actor: user,
      action: 'pass.reissue',
      entityType: 'pass',
      entityId: passId,
      details: { fromVersion: pass.version, toVersion: reissued.version, eventId: pass.event_id },
      req,
    });
    return reissued;
  });
}

// A pass of the user's own events (or any, for admins), locked for change.
async function managedPass(client, user, passId) {
  const pass = await repo.findPassForGate(client, { passId }, { lock: 'UPDATE' });
  if (!pass || !canManage(user, pass.host_id)) throw passNotFound();
  if (pass.status === 'revoked') throw passRevoked();
  return pass;
}

// Passes can no longer be cancelled, but one cancelled before that change is still refused.
const passRevoked = () => new ConflictError('This pass was withdrawn', { code: 'pass_revoked' });

/** What the gate needs at a glance: today's check-ins and the slots open now (the first 50). */
export async function gateToday({ eventId }) {
  const [checkedInToday, totals, openSlots] = await Promise.all([
    repo.countCheckInsToday(pool),
    repo.openSlotTotals(pool),
    repo.listOpenSlots(pool, { eventId, limit: 50 }),
  ]);
  return { checkedInToday, openSlotCount: totals.slots, stillToCome: totals.still_to_come, openSlots };
}
const invalidPass = () => new ValidationError('This is not a valid Kaleido pass', { code: 'pass_invalid' });

/**
 * Checks in the pass in a scanned QR. The signature is checked before the
 * database is asked anything. Then, holding the pass FOR SHARE (a reissue
 * waits until this check-in is done): it must belong to one of the
 * scanner's events (any, for an admin), be active, and carry the current
 * version and nonce. Every refusal is audited.
 */
export async function checkInWithToken({ user, token, gate, req }) {
  const claims = readPassToken(token);
  if (!claims) {
    await audit(pool, {
      actor: user,
      action: 'checkin.reject',
      entityType: 'pass',
      details: { reason: 'bad_signature', gate, method: 'qr' },
      req,
    });
    throw invalidPass();
  }

  return settle(
    await withTransaction(async (client) => {
      const scan = { client, user, gate, method: 'qr', req };
      const pass = await repo.findPassForGate(client, { passId: claims.passId }, { lock: 'SHARE' });
      if (!pass) return refuse(scan, null, 'unknown_pass', invalidPass());
      if (!canManage(user, pass.host_id)) {
        return refuse(
          scan,
          pass,
          'other_organiser',
          new ForbiddenError('This pass is for an event run by another organiser', { code: 'not_your_event' }),
        );
      }
      if (pass.status === 'revoked') return refuse(scan, pass, 'revoked', passRevoked());
      if (claims.version !== pass.version || !sameNonce(claims.nonce, pass.nonce)) {
        return refuse(
          scan,
          pass,
          'superseded',
          new ConflictError('This QR has been replaced by a newer one. Ask the holder to open their pass again', {
            code: 'pass_superseded',
          }),
        );
      }
      if (claims.expiresAt <= new Date()) return refuse(scan, pass, 'expired', passExpired());
      return admit(scan, pass);
    }),
  );
}

/** The fallback when a QR won't scan: the code printed under it, typed by gate staff. */
export async function checkInWithCode({ user, code, gate, req }) {
  return settle(
    await withTransaction(async (client) => {
      const scan = { client, user, gate, method: 'code', req };
      const pass = await repo.findPassForGate(client, { code }, { lock: 'SHARE' });
      if (!pass || !canManage(user, pass.host_id)) {
        return refuse(
          scan,
          null,
          'unknown_code',
          new NotFoundError('No pass with that code', {
            code: 'pass_not_found',
          }),
        );
      }
      if (pass.status === 'revoked') return refuse(scan, pass, 'revoked', passRevoked());
      return admit(scan, pass);
    }),
  );
}

const passExpired = () => new ConflictError('This pass is for a slot that has ended', { code: 'pass_expired' });

// Check-in opens 3 hours before the slot and closes when it ends. The insert
// either records the check-in or finds today's earlier one.
async function admit(scan, pass) {
  const { client, user, gate, method, req } = scan;
  if (pass.too_early) {
    const opensAt = new Date(pass.starts_at.getTime() - 3 * 3_600_000);
    return refuse(
      scan,
      pass,
      'too_early',
      new ConflictError(`Check-in for this slot opens at ${festTime(opensAt)}`, {
        code: 'check_in_not_open',
        details: { opensAt },
      }),
    );
  }
  if (pass.ended) return refuse(scan, pass, 'expired', passExpired());

  const checkIn = await repo.insertCheckIn(client, { passId: pass.id, gate, method, checkedInBy: user.id });
  if (!checkIn) {
    const earlier = await repo.findTodaysCheckIn(client, pass.id, pass.event_id);
    return refuse(
      scan,
      pass,
      'already_checked_in',
      new ConflictError(`Already checked in at ${festTime(earlier.checked_in_at)}`, {
        code: 'already_checked_in',
        details: { checkedInAt: earlier.checked_in_at, gate: earlier.gate, checkedInBy: earlier.checked_in_by_name },
      }),
    );
  }

  await audit(client, {
    actor: user,
    action: 'checkin.accept',
    entityType: 'pass',
    entityId: pass.id,
    details: { eventId: pass.event_id, slotId: pass.slot_id, gate, method },
    req,
  });
  return { pass, checkIn };
}

// The refusal is audited inside the transaction, which then commits; the
// error is thrown afterwards by settle(), so the audit row is kept.
async function refuse({ client, user, gate, method, req }, pass, reason, error) {
  await audit(client, {
    actor: user,
    action: 'checkin.reject',
    entityType: 'pass',
    entityId: pass?.id,
    details: { reason, gate, method, eventId: pass?.event_id ?? null },
    req,
  });
  return { refused: error };
}

function settle(outcome) {
  if (outcome.refused) throw outcome.refused;
  return outcome;
}

// ---------------------------------------------------------------------------
// Footfall (host and admins only)
// ---------------------------------------------------------------------------

/** Footfall = pass holders who checked in + people registered without a pass. */
// The event, if the user hosts it or is an admin.
async function organisersEvent(user, eventId, what) {
  const event = await repo.findEvent(pool, eventId);
  if (!event) throw eventNotFound();
  if (!canManage(user, event.host_id)) {
    throw new ForbiddenError(`Only the organiser and admins can see ${what}`, { code: 'not_event_host' });
  }
  return event;
}

export async function footfall({ user, eventId }) {
  const event = await organisersEvent(user, eventId, 'footfall');
  const [slots, hours] = await Promise.all([repo.footfallBySlot(pool, eventId), repo.footfallByHour(pool, eventId)]);
  return { event, slots, hours };
}

// ---------------------------------------------------------------------------
// Who registered (the organiser's view: first name and student ID only)
// ---------------------------------------------------------------------------

const LATEST_ACTIVITY = 10;

/** One page of an event's registrations with their passes, for its host and admins. */
export async function listAttendees({ user, eventId, filters, page, pageSize }) {
  await organisersEvent(user, eventId, 'who registered');
  return repo.listAttendees(pool, eventId, filters, { limit: pageSize, offset: (page - 1) * pageSize });
}

/** Every matching registration, for the organiser's download. */
export async function attendeesForDownload({ user, eventId, filters, cap }) {
  const event = await organisersEvent(user, eventId, 'who registered');
  return { event, rows: await repo.allAttendees(pool, eventId, filters, cap) };
}

/** The event's registration and check-in totals, and the newest of each. */
export async function attendeeActivity({ user, eventId }) {
  await organisersEvent(user, eventId, 'who registered');
  const [totals, latest] = await Promise.all([
    repo.attendeeTotals(pool, eventId),
    repo.latestAttendeeActivity(pool, eventId, LATEST_ACTIVITY),
  ]);
  return { totals, latest };
}

/**
 * Statistics across the organiser's own events. An admin sees every event,
 * or one host's with `host`, and gets the hosts to pick from; anyone else's
 * `host` is ignored. No money: clubs see none.
 */
export async function eventStats({ user, host }) {
  const isAdmin = user.role === 'admin';
  const hostId = isAdmin ? (host ?? null) : user.id;
  const [events, byDay, who, hours, hosts] = await Promise.all([
    repo.statsByEvent(pool, hostId),
    repo.registrationsByDay(pool, hostId),
    repo.registrationsByWho(pool, hostId),
    repo.footfallByHourOfDay(pool, hostId),
    isAdmin ? repo.statsHosts(pool) : null,
  ]);
  return { events, byDay, who, hours, hosts };
}
