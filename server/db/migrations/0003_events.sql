-- =====================================================================
-- 0003: events, slots, registrations, passes and check-ins.
--
-- A club or department hosts an event. The event runs in one or more slots,
-- and every slot sits inside an approved room booking held by the host, so
-- the room booking rules (no two approved bookings overlap in a room) also
-- keep two events out of the same room at the same time.
--
-- Students and visitors register for a slot; there is no approval step. A
-- slot holds as many people as its room, enforced by a counter with a CHECK,
-- so 20 people taking the last seat at once leaves exactly one of them in.
--
-- Who gets a pass (a signed QR checked at the door):
--   visitor                     always
--   student, paid event         always
--   student, free event         only if the organiser turned student_passes on
-- A pass checks in at most once per event per fest day (Asia/Kolkata).
--
-- Errors raised by the triggers below carry a constraint name (USING
-- CONSTRAINT), which the API maps to a specific error code. Their messages
-- are written for people and are shown as they are.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Replace the sketch tables from 0001. guests, passes and check_ins were
-- drafted before the events design and were never used by the API. Stop
-- rather than drop anything that somebody has started to fill.
-- ---------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM check_ins) OR EXISTS (SELECT 1 FROM passes) OR EXISTS (SELECT 1 FROM guests) THEN
    RAISE EXCEPTION 'guests, passes or check_ins hold rows. This migration replaces those tables; move the rows out first';
  END IF;
END;
$$;

DROP TABLE check_ins;
DROP TABLE passes;
DROP TABLE guests;
DROP TYPE scan_direction;
DROP TYPE pass_kind;
DROP TYPE pass_status;
DROP TYPE guest_kind;
DROP TYPE invitation_status;


-- ---------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------

CREATE TABLE events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id        uuid NOT NULL REFERENCES users (id),       -- the club or department running it
  title          text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  details        text NOT NULL DEFAULT '' CHECK (length(details) <= 5000),
  -- Shown to attendees, never collected here. 0 means free.
  fee_paise      bigint NOT NULL DEFAULT 0 CHECK (fee_paise >= 0),
  -- Free events only: should registered students get a pass too?
  student_passes boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX events_host_idx ON events (host_id);

-- The host is a club or department and never changes. The fee and the
-- student-pass setting decide who gets a pass, so they freeze once anyone
-- has registered: an event can't turn paid after free registrations that
-- came without passes. Registration holds the event row FOR SHARE, so a
-- change made at the same moment waits for it and then sees it.
CREATE FUNCTION events_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.host_id IS DISTINCT FROM OLD.host_id THEN
    RAISE EXCEPTION 'An event''s host cannot be changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_host_fixed';
  END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.host_id AND role = 'club') THEN
    RAISE EXCEPTION 'Events are hosted by a club or department account'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_host_is_organiser';
  END IF;
  IF TG_OP = 'UPDATE'
     AND (NEW.fee_paise, NEW.student_passes) IS DISTINCT FROM (OLD.fee_paise, OLD.student_passes)
     AND EXISTS (SELECT 1 FROM registrations r JOIN event_slots s ON s.id = r.slot_id WHERE s.event_id = NEW.id) THEN
    RAISE EXCEPTION 'People have already registered, so the fee and the student pass setting can no longer change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_settings_locked';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER events_guard BEFORE INSERT OR UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION events_guard();
CREATE TRIGGER events_updated_at BEFORE UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE event_posters (
  event_id    uuid PRIMARY KEY REFERENCES events (id),
  mime_type   text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes       bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 1048576),   -- 1 MB
  etag        text GENERATED ALWAYS AS (encode(sha256(bytes), 'hex')) STORED,
  uploaded_by uuid NOT NULL REFERENCES users (id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER event_posters_updated_at BEFORE UPDATE ON event_posters
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---------------------------------------------------------------------
-- Event slots
-- ---------------------------------------------------------------------

CREATE TABLE event_slots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         uuid NOT NULL REFERENCES events (id),
  booking_id       uuid NOT NULL REFERENCES bookings (id),  -- the approved room booking it runs in
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  -- NULL for an inverted slot, so event_slot_time_order reports it.
  span             tstzrange GENERATED ALWAYS AS (
                     CASE WHEN ends_at > starts_at THEN tstzrange(starts_at, ends_at, '[)') END
                   ) STORED,
  capacity         integer NOT NULL CHECK (capacity > 0),   -- the booked room's capacity, kept in step
  registered_count integer NOT NULL DEFAULT 0 CHECK (registered_count >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT event_slot_time_order CHECK (ends_at > starts_at),
  -- The registration limit. Each registration adds 1 to registered_count;
  -- the 21st person for a 20-seat slot is refused here, however many
  -- register at the same moment.
  CONSTRAINT event_slot_not_overfull CHECK (registered_count <= capacity),
  -- Slots sharing a booking (and so a room) never overlap.
  CONSTRAINT event_slot_no_overlap EXCLUDE USING gist (booking_id WITH =, span WITH &&)
);

CREATE INDEX event_slots_event_idx ON event_slots (event_id, starts_at);
CREATE INDEX event_slots_starts_idx ON event_slots (starts_at);

-- Keeps every slot inside an approved booking held by the event's host, and
-- its capacity equal to that booking's room.
--   * A new slot, or one moved to another booking or time, is checked
--     against the booking, which is held FOR SHARE so it can't be cancelled
--     in the same instant (bookings_keep_event_slots then sees the slot).
--   * Capacity always comes from the room; nobody sets it by hand.
--   * A move (or a room shrinking) that leaves more people registered than
--     the room holds is refused with the numbers.
--   * registered_count is written only by the registrations trigger.
--   * Times change only while nobody is registered for the slot.
CREATE FUNCTION event_slots_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  host       uuid;
  booking    record;
  room_seats integer;
  room_name  text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.registered_count := 0;
  ELSE
    IF NEW.event_id IS DISTINCT FROM OLD.event_id THEN
      RAISE EXCEPTION 'A slot cannot move to another event'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_event_fixed';
    END IF;
    IF NEW.registered_count IS DISTINCT FROM OLD.registered_count AND pg_trigger_depth() < 2 THEN
      RAISE EXCEPTION 'registered_count is kept by the registrations table and cannot be set directly'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_count_derived';
    END IF;
    IF (NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (OLD.starts_at, OLD.ends_at) AND OLD.registered_count > 0 THEN
      RAISE EXCEPTION '% people have registered for this slot, so its time can no longer change', OLD.registered_count
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_time_locked';
    END IF;
  END IF;

  IF TG_OP = 'INSERT'
     OR (NEW.booking_id, NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (OLD.booking_id, OLD.starts_at, OLD.ends_at) THEN
    SELECT host_id INTO host FROM events WHERE id = NEW.event_id;
    SELECT b.status, b.requested_by, b.slot, b.starts_at, b.ends_at INTO booking
      FROM bookings b WHERE b.id = NEW.booking_id
       FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That room booking does not exist'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_needs_booking';
    END IF;
    IF booking.status <> 'approved' THEN
      RAISE EXCEPTION 'Event slots go in an approved room booking; this booking is %', booking.status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_needs_booking';
    END IF;
    IF booking.requested_by IS DISTINCT FROM host THEN
      RAISE EXCEPTION 'That room booking belongs to another organiser'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_needs_booking';
    END IF;
    -- span (a generated column) isn't computed yet in a BEFORE trigger. An
    -- inverted slot is left to event_slot_time_order.
    IF NEW.ends_at > NEW.starts_at AND NOT booking.slot @> tstzrange(NEW.starts_at, NEW.ends_at, '[)') THEN
      RAISE EXCEPTION 'The slot must fit inside its room booking, which runs from % to %',
        to_char(booking.starts_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI'),
        to_char(booking.ends_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI')
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_needs_booking';
    END IF;
  END IF;

  SELECT r.capacity, r.name INTO room_seats, room_name
    FROM bookings b JOIN rooms r ON r.id = b.room_id
   WHERE b.id = NEW.booking_id;
  NEW.capacity := room_seats;

  -- More people than seats after a move or a room change. (More people
  -- after a registration is the plain "slot is full" CHECK instead.)
  IF NEW.registered_count > NEW.capacity
     AND (TG_OP = 'INSERT' OR NEW.registered_count = OLD.registered_count) THEN
    RAISE EXCEPTION '% people are registered for this slot, but % holds only %',
      NEW.registered_count, room_name, NEW.capacity
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_room_too_small';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER event_slots_guard BEFORE INSERT OR UPDATE ON event_slots
  FOR EACH ROW EXECUTE FUNCTION event_slots_guard();
CREATE TRIGGER event_slots_updated_at BEFORE UPDATE ON event_slots
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- An admin correcting a room's capacity carries through to every slot in
-- that room that hasn't ended. Finished slots keep the capacity they ran with.
CREATE FUNCTION rooms_sync_event_slots() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE event_slots s
     SET capacity = NEW.capacity
    FROM bookings b
   WHERE b.id = s.booking_id AND b.room_id = NEW.id AND s.ends_at > now();
  RETURN NULL;
END;
$$;

CREATE TRIGGER rooms_sync_event_slots AFTER UPDATE OF capacity ON rooms
  FOR EACH ROW WHEN (NEW.capacity IS DISTINCT FROM OLD.capacity)
  EXECUTE FUNCTION rooms_sync_event_slots();

-- A booking with event slots in it can't be cancelled, so no event is left
-- without a room. To change venue: book the new room, move the slots, then
-- cancel the old booking.
CREATE FUNCTION bookings_keep_event_slots() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  slot_count integer;
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    SELECT count(*) INTO slot_count FROM event_slots WHERE booking_id = NEW.id;
    IF slot_count > 0 THEN
      RAISE EXCEPTION 'This booking still holds % event slot(s). Move them to another booking first', slot_count
        USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_has_event_slots';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_keep_event_slots BEFORE UPDATE OF status ON bookings
  FOR EACH ROW EXECUTE FUNCTION bookings_keep_event_slots();


-- ---------------------------------------------------------------------
-- Registrations
-- ---------------------------------------------------------------------

CREATE TABLE registrations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_id    uuid NOT NULL REFERENCES event_slots (id),
  user_id    uuid NOT NULL REFERENCES users (id),
  -- Set by the trigger below from the attendee's role and the event, never
  -- by the caller.
  with_pass  boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Different slots, and events at the same time, are fine. The same slot
  -- twice is not.
  CONSTRAINT registrations_one_per_slot UNIQUE (slot_id, user_id)
);

CREATE INDEX registrations_user_idx ON registrations (user_id);

-- The event row is held FOR SHARE until this registration commits, so the
-- fee and student-pass setting it was decided on can't change under it.
CREATE FUNCTION registrations_decide_pass() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  attendee_role text;
  ev            record;
BEGIN
  SELECT role INTO attendee_role FROM users WHERE id = NEW.user_id;
  IF attendee_role IS DISTINCT FROM 'student' AND attendee_role IS DISTINCT FROM 'visitor' THEN
    RAISE EXCEPTION 'Only students and visitors register for events'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'registration_attendee_role';
  END IF;

  SELECT e.fee_paise, e.student_passes INTO ev
    FROM event_slots s JOIN events e ON e.id = s.event_id
   WHERE s.id = NEW.slot_id
     FOR SHARE OF e;
  -- An unknown slot is left to the foreign key to report.
  NEW.with_pass := attendee_role = 'visitor' OR coalesce(ev.fee_paise > 0 OR ev.student_passes, false);
  RETURN NEW;
END;
$$;

-- Takes the seat (the slot's CHECK refuses it when the slot is full) and
-- issues the pass, in the same statement as the registration itself.
CREATE FUNCTION registrations_take_seat() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE event_slots SET registered_count = registered_count + 1 WHERE id = NEW.slot_id;
  IF NEW.with_pass THEN
    INSERT INTO passes (registration_id) VALUES (NEW.id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER registrations_decide_pass BEFORE INSERT ON registrations
  FOR EACH ROW EXECUTE FUNCTION registrations_decide_pass();
CREATE TRIGGER registrations_take_seat AFTER INSERT ON registrations
  FOR EACH ROW EXECUTE FUNCTION registrations_take_seat();
-- Cancelling a registration is not part of this release.
CREATE TRIGGER registrations_append_only BEFORE UPDATE OR DELETE ON registrations
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER registrations_no_truncate BEFORE TRUNCATE ON registrations
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();


-- ---------------------------------------------------------------------
-- Passes
--
-- The QR on a pass is KLP1.<pass id>.<version>.<expiry>.<nonce>.<signature>,
-- signed by the server (see pass-token.js). The database holds the version
-- and nonce the current QR must carry. Reissuing a pass bumps the version
-- and draws a new nonce and code, so every earlier QR stops working.
-- Revoking is final.
-- ---------------------------------------------------------------------

-- The code printed under the QR, for gate staff to type when a QR won't
-- scan: 10 hex digits from a random UUID, shown as XXXXX-XXXXX.
CREATE FUNCTION new_pass_code() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT upper(substr(h, 1, 5) || '-' || substr(h, 6, 5))
    FROM replace(gen_random_uuid()::text, '-', '') AS h
$$;

CREATE FUNCTION new_pass_nonce() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT replace(gen_random_uuid()::text, '-', '')
$$;

CREATE TYPE pass_status AS ENUM ('active', 'revoked');

CREATE TABLE passes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL UNIQUE REFERENCES registrations (id),
  code            text NOT NULL UNIQUE DEFAULT new_pass_code(),
  version         integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  nonce           text NOT NULL DEFAULT new_pass_nonce(),
  status          pass_status NOT NULL DEFAULT 'active',
  reissued_at     timestamptz,
  revoked_by      uuid REFERENCES users (id),
  revoked_at      timestamptz,
  revoke_reason   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pass_revocation_recorded CHECK (
    (status = 'revoked') = (revoked_by IS NOT NULL AND revoked_at IS NOT NULL)
  )
);

CREATE FUNCTION passes_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'revoked' THEN
    RAISE EXCEPTION 'This pass has been revoked, which is final'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pass_revoked_final';
  END IF;
  IF NEW.registration_id IS DISTINCT FROM OLD.registration_id THEN
    RAISE EXCEPTION 'A pass cannot move to another registration'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pass_registration_fixed';
  END IF;
  -- A reissue goes up by one and changes the nonce; nothing else may
  -- touch the version, or an old QR could become valid again.
  IF NEW.version IS DISTINCT FROM OLD.version
     AND (NEW.version <> OLD.version + 1 OR NEW.nonce = OLD.nonce) THEN
    RAISE EXCEPTION 'A pass version only goes up by one, with a new nonce'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pass_version_forward';
  END IF;
  IF NEW.nonce IS DISTINCT FROM OLD.nonce AND NEW.version = OLD.version THEN
    RAISE EXCEPTION 'A new nonce needs a new version'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'pass_version_forward';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER passes_guard BEFORE UPDATE ON passes
  FOR EACH ROW EXECUTE FUNCTION passes_guard();
CREATE TRIGGER passes_no_delete BEFORE DELETE ON passes
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER passes_updated_at BEFORE UPDATE ON passes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---------------------------------------------------------------------
-- Check-ins (append-only)
-- ---------------------------------------------------------------------

CREATE TYPE check_in_method AS ENUM ('qr', 'code');

CREATE TABLE check_ins (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pass_id       uuid NOT NULL REFERENCES passes (id),
  -- Copied from the pass by the trigger below, for the footfall queries.
  event_id      uuid NOT NULL REFERENCES events (id),
  slot_id       uuid NOT NULL REFERENCES event_slots (id),
  gate          text NOT NULL CHECK (length(btrim(gate)) BETWEEN 1 AND 80),
  method        check_in_method NOT NULL,
  checked_in_by uuid NOT NULL REFERENCES users (id),
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  -- The fest day, on the campus clock.
  checked_in_on date GENERATED ALWAYS AS ((checked_in_at AT TIME ZONE 'Asia/Kolkata')::date) STORED,
  -- Once per pass, per event, per day. Twenty gates scanning the same QR at
  -- once leave exactly one row.
  CONSTRAINT check_ins_once_per_day UNIQUE (pass_id, event_id, checked_in_on)
);

CREATE INDEX check_ins_event_idx ON check_ins (event_id, checked_in_at);

-- Fills in the event and slot from the pass, and refuses a revoked pass even
-- if a caller skipped the checks in the API.
CREATE FUNCTION check_ins_from_pass() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  pass record;
BEGIN
  SELECT p.status, s.id AS slot_id, s.event_id INTO pass
    FROM passes p
    JOIN registrations r ON r.id = p.registration_id
    JOIN event_slots s ON s.id = r.slot_id
   WHERE p.id = NEW.pass_id;
  IF FOUND AND pass.status <> 'active' THEN
    RAISE EXCEPTION 'This pass has been revoked'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'check_in_pass_active';
  END IF;
  NEW.event_id := pass.event_id;
  NEW.slot_id := pass.slot_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER check_ins_from_pass BEFORE INSERT ON check_ins
  FOR EACH ROW EXECUTE FUNCTION check_ins_from_pass();
CREATE TRIGGER check_ins_append_only BEFORE UPDATE OR DELETE ON check_ins
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER check_ins_no_truncate BEFORE TRUNCATE ON check_ins
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();

