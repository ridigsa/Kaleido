-- Notifications: one line telling someone that something of theirs changed.
-- Each is written in the same transaction as the change it reports, so a
-- change that fails or is refused tells nobody anything. Only the person it
-- is for reads it. Nothing is ever deleted, and the only change a row takes
-- is being marked read, once.
--
-- What each kind reports, and to whom:
--   slot_moved        students and guests registered for a slot whose room or time changed
--   event_approved    the club or department that asked to host the event
--   event_rejected    the same, with the admin's note
--   booking_approved  the club or department that asked for the room
--   booking_rejected  the same, with the admin's note
--   slot_nearly_full  the host of the event, once, when registrations reach 95% of the slot's capacity
--
-- details holds the values the words are made from (titles, rooms, times),
-- as they were when it happened. link is the page it points to.

CREATE TABLE notifications (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id),
  kind       text NOT NULL CHECK (kind IN ('slot_moved', 'event_approved', 'event_rejected',
                                           'booking_approved', 'booking_rejected', 'slot_nearly_full')),
  details    jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  link       text CHECK (link LIKE '/%'),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz,
  CONSTRAINT notification_read_after_created CHECK (read_at IS NULL OR read_at >= created_at)
);

-- A person's list, newest first, and their unread count.
CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);
CREATE INDEX notifications_unread_idx ON notifications (user_id) WHERE read_at IS NULL;

-- Marking read is the only change allowed: what it says, and for whom, stay as written.
CREATE FUNCTION notifications_only_mark_read() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.user_id, NEW.kind, NEW.details, NEW.link, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.user_id, OLD.kind, OLD.details, OLD.link, OLD.created_at)
     OR OLD.read_at IS NOT NULL THEN
    RAISE EXCEPTION 'A notification can only be marked read, once'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER notifications_only_mark_read BEFORE UPDATE ON notifications
  FOR EACH ROW EXECUTE FUNCTION notifications_only_mark_read();
CREATE TRIGGER notifications_no_delete BEFORE DELETE ON notifications
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
