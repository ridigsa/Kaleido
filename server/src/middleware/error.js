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
  // Event approval (0008). The service checks these first; the database is the backstop.
  event_slot_needs_approval: [409, 'event_not_approved', null],
  booking_needs_approved_event: [409, 'event_not_approved', null],
  event_review_final: [409, 'event_review_final', null],
  event_review_starts_pending: [409, 'not_allowed', null],
  event_reviewer_is_admin: [403, 'forbidden', null],
  event_rejection_has_note: [422, 'note_required', 'Give the club a reason for turning the event down'],
  event_fee_approved: [409, 'event_fee_locked', null],
  booking_event_fixed: [409, 'not_allowed', null],
  registration_attendee_role: [403, 'forbidden', null],
  // Only from SQL by hand: the fee is fixed from approval, before anyone can register.
  registration_fee_paid: [409, 'fee_not_paid', 'The entry fee has to be paid from your wallet to register. Try again'],
  pass_revoked_final: [409, 'pass_revoked', null],
  check_in_pass_active: [409, 'pass_revoked', null],
  // Stalls (0009)
  stall_items_name_idx: [409, 'item_exists', 'Your price list already has an item with that name'],
  stall_owner_is_vendor: [403, 'forbidden', null],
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

function send(req, res, status, code, message, details) {
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}), requestId: req.id } });
}

export function notFound(req, res) {
  send(req, res, 404, 'not_found', `No route for ${req.method} ${req.originalUrl}`);
}

/**
 * The one place an error becomes a response, and the one place it is logged.
 * Code elsewhere throws and lets the error reach here; it never logs and
 * rethrows, so each failure shows up in the log exactly once.
 */
export function errorHandler(err, req, res, _next) {
  const error = toHttpError(err);
  logError(req, error);
  send(req, res, error.status, error.code ?? 'error', error.message, error.details);
}

/** Turns whatever was thrown into an HttpError, keeping the original as its cause. */
function toHttpError(err) {
  if (err instanceof HttpError) return err;

  if (err.constraint && CONSTRAINT_ERRORS[err.constraint]) {
    const [status, code, message] = CONSTRAINT_ERRORS[err.constraint];
    return new HttpError(status, message ?? err.message, { code, cause: err });
  }

  // 23001 is raised by our own triggers (append-only tables, terminal
  // coupon states). Their messages are written for people, so pass them on.
  if (err.code === '23001') {
    return new HttpError(409, err.message, { code: 'not_allowed', cause: err });
  }

  if (err.code && PG_ERRORS[err.code]) {
    const [status, code, message] = PG_ERRORS[err.code];
    return new HttpError(status, message, { code, cause: err });
  }

  // Errors from body parsing (bad JSON, payload too large) carry a 4xx status.
  // Their type and message are all they hold, so they are not kept as a cause.
  if (err.status >= 400 && err.status < 500) {
    return new HttpError(err.status, err.expose ? err.message : 'Bad request', { code: err.type ?? 'bad_request' });
  }

  return new HttpError(500, 'Something went wrong on our side', { code: 'internal', cause: err });
}

function logError(req, error) {
  const who = { userId: req.user?.id, role: req.user?.role };
  if (error.status >= 500) {
    req.log.error({ ...who, status: error.status, err: error }, 'request failed');
    return;
  }
  // A refusal the client can act on: the code says why, and a stack trace
  // would add nothing. The cause still says which rule refused it. A JSON
  // parse error quotes the start of the body, which may be a password, so
  // its message stays out of the log.
  const reason = error.code === 'entity.parse.failed' ? undefined : error.message;
  req.log.warn(
    { ...who, status: error.status, code: error.code, reason, cause: briefly(error.cause) },
    'request refused',
  );
}

function briefly(cause) {
  if (!cause) return undefined;
  return { code: cause.code, constraint: cause.constraint, message: cause.message };
}
