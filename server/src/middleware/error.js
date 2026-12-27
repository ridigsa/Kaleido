import { HttpError } from '../lib/errors.js';

// Constraint names from the migrations that deserve a specific message. A
// null message passes on the database's own: the triggers in 0003 raise
// errors written for people, with the numbers in them.
const CONSTRAINT_ERRORS = {
  wallet_no_overdraft: [409, 'insufficient_funds', 'Not enough balance in the wallet'],
  booking_no_overlap: [409, 'booking_conflict', 'The room is already booked for an overlapping time slot'],
  users_email_key: [409, 'email_taken', 'An account with that email already exists'],
  rooms_name_key: [409, 'room_name_taken', 'A room with that name already exists'],
  registrations_one_per_slot: [409, 'already_registered', 'You are already registered for this slot'],
  event_slot_not_overfull: [409, 'slot_full', 'This slot is full'],
  event_slot_no_overlap: [409, 'slot_overlap', 'Another slot in the same room booking overlaps that time'],
  event_slot_room_too_small: [409, 'room_too_small', null],
  event_slot_needs_booking: [409, 'booking_not_usable', null],
  event_slot_time_locked: [409, 'slot_time_locked', null],
  event_settings_locked: [409, 'event_settings_locked', null],
  booking_has_event_slots: [409, 'booking_has_slots', null],
  event_host_is_organiser: [422, 'host_not_organiser', null],
  registration_attendee_role: [403, 'forbidden', null],
  pass_revoked_final: [409, 'pass_revoked', null],
  check_in_pass_active: [409, 'pass_revoked', null],
};

// Postgres SQLSTATE codes mapped to HTTP responses.
const PG_ERRORS = {
  '23505': [409, 'duplicate', 'That record already exists'],
  '23P01': [409, 'conflict', 'That conflicts with an existing record'],
  '23503': [409, 'missing_reference', 'A referenced record does not exist'],
  '23514': [422, 'rule_violation', 'That breaks a data rule'],
  '22P02': [400, 'bad_input', 'A value has the wrong format'],
  // Only reached once withTransaction has used up its retries.
  '40001': [503, 'try_again', 'The server was busy with a conflicting change. Try again.'],
  '40P01': [503, 'try_again', 'The server was busy with a conflicting change. Try again.'],
};

function send(res, status, code, message, details) {
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
}

export function notFound(req, res) {
  send(res, 404, 'not_found', `No route for ${req.method} ${req.originalUrl}`);
}

export function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return send(res, err.status, err.code ?? 'error', err.message, err.details);
  }

  if (err.constraint && CONSTRAINT_ERRORS[err.constraint]) {
    const [status, code, message] = CONSTRAINT_ERRORS[err.constraint];
    return send(res, status, code, message ?? err.message);
  }

  // 23001 is raised by our own triggers (append-only tables, terminal
  // coupon states). Their messages are written for people, so pass them on.
  if (err.code === '23001') {
    return send(res, 409, 'not_allowed', err.message);
  }

  if (err.code && PG_ERRORS[err.code]) {
    const [status, code, message] = PG_ERRORS[err.code];
    return send(res, status, code, message);
  }

  // Errors from body parsing (bad JSON, payload too large) carry a 4xx status.
  if (err.status >= 400 && err.status < 500) {
    return send(res, err.status, err.type ?? 'bad_request', err.expose ? err.message : 'Bad request');
  }

  console.error(`[${req.method} ${req.originalUrl}]`, err);
  return send(res, 500, 'internal', 'Something went wrong on our side');
}
