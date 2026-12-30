-- Event approval. Every event, free or paid, starts as a request that an
-- admin approves, or rejects with a note. Only an approved event can have a
-- room booked for it and slots added, so attendees never see one that wasn't
-- approved. The steps: the club requests the event, an admin reviews it, the
-- club books a room for it, the club adds slots in that booking.
--
-- Events made before this migration were approved before the rule existed,
-- and bookings made before it name no event; both keep working as they are.

CREATE TYPE event_review_status AS ENUM ('pending', 'approved', 'rejected');

ALTER TABLE events
  ADD COLUMN event_type          text NOT NULL DEFAULT 'other',
  -- The day and time the club would like; the room booking fixes the real one.
  ADD COLUMN preferred_starts_at timestamptz,
  ADD COLUMN review_status       event_review_status NOT NULL DEFAULT 'approved',
  ADD COLUMN reviewed_by         uuid REFERENCES users (id),
  ADD COLUMN reviewed_at         timestamptz,
  ADD COLUMN review_note         text CHECK (length(review_note) <= 500),
  ADD CONSTRAINT event_type_known
    CHECK (event_type IN ('competition', 'workshop', 'performance', 'talk', 'exhibition', 'other')),
  -- The club is told why.
  ADD CONSTRAINT event_rejection_has_note
    CHECK (review_status <> 'rejected' OR length(btrim(coalesce(review_note, ''))) > 0);

-- Existing events took 'approved' above; every new one starts as a request.
ALTER TABLE events ALTER COLUMN review_status SET DEFAULT 'pending';

CREATE INDEX events_pending_idx ON events (created_at) WHERE review_status = 'pending';

-- pending -> approved or rejected, once, by an admin. The decision and its
-- note never change afterwards. An admin approves an event with its fee, so
-- the fee is fixed from then on.
CREATE FUNCTION events_review_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.review_status <> 'pending' OR num_nonnulls(NEW.reviewed_by, NEW.reviewed_at, NEW.review_note) > 0 THEN
      RAISE EXCEPTION 'A new event starts as a request; an admin approves or rejects it afterwards'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_review_starts_pending';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.review_status IS DISTINCT FROM OLD.review_status THEN
    IF OLD.review_status <> 'pending' THEN
      RAISE EXCEPTION 'This event was already %, and that is final', OLD.review_status
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_review_final';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.reviewed_by AND role = 'admin') THEN
      RAISE EXCEPTION 'Only an admin can approve or reject an event'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'event_reviewer_is_admin';
    END IF;
    NEW.reviewed_at := now();
  ELSIF (NEW.reviewed_by, NEW.reviewed_at, NEW.review_note)
        IS DISTINCT FROM (OLD.reviewed_by, OLD.reviewed_at, OLD.review_note) THEN
    RAISE EXCEPTION 'An event''s review cannot be changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_review_final';
  END IF;

  IF OLD.review_status = 'approved' AND NEW.fee_paise IS DISTINCT FROM OLD.fee_paise THEN
    RAISE EXCEPTION 'An admin approved this event with its fee, so the fee can no longer change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_fee_approved';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER events_review_guard BEFORE INSERT OR UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION events_review_guard();

-- The event a room is booked for. NULL only on bookings from before this
-- migration; every new one names an approved event of the club's.
ALTER TABLE bookings ADD COLUMN event_id uuid REFERENCES events (id);

CREATE INDEX bookings_event_idx ON bookings (event_id) WHERE event_id IS NOT NULL;

CREATE FUNCTION bookings_for_approved_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  event record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.event_id IS DISTINCT FROM OLD.event_id THEN
      RAISE EXCEPTION 'A booking''s event cannot be changed; make a new request'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_event_fixed';
    END IF;
    RETURN NEW;
  END IF;

  -- No lock needed: an approval is final.
  SELECT host_id, review_status INTO event FROM events WHERE id = NEW.event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A room is booked for an approved event; name the event'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_needs_approved_event';
  END IF;
  IF event.host_id IS DISTINCT FROM NEW.requested_by THEN
    RAISE EXCEPTION 'That event is hosted by another club or department'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_needs_approved_event';
  END IF;
  IF event.review_status <> 'approved' THEN
    RAISE EXCEPTION 'A room is booked once an admin approves the event; this one is %', event.review_status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'booking_needs_approved_event';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_for_approved_event BEFORE INSERT OR UPDATE OF event_id ON bookings
  FOR EACH ROW EXECUTE FUNCTION bookings_for_approved_event();

-- Slots only for an approved event, and only in a booking made for that
-- event (or an older booking that names none). Runs before
-- event_slots_guard, which checks the booking itself: BEFORE triggers fire
-- in name order.
CREATE FUNCTION event_slots_approved_event() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  status    event_review_status;
  for_event uuid;
BEGIN
  SELECT review_status INTO status FROM events WHERE id = NEW.event_id;
  IF status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Slots are added once an admin approves the event; this one is %', coalesce(status::text, 'missing')
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_needs_approval';
  END IF;
  SELECT event_id INTO for_event FROM bookings WHERE id = NEW.booking_id;
  IF for_event IS NOT NULL AND for_event <> NEW.event_id THEN
    RAISE EXCEPTION 'That room booking is for another event'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'event_slot_needs_booking';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER event_slots_approved_event BEFORE INSERT OR UPDATE OF booking_id ON event_slots
  FOR EACH ROW EXECUTE FUNCTION event_slots_approved_event();
