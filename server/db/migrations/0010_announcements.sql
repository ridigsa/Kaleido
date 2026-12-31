-- Announcements: short notices an admin posts for everyone or for one group.
-- A live one shows as a strip at the top of the page each person lands on
-- after signing in. It is scheduled before it starts, showing until it ends,
-- and ended after; only a scheduled one can be edited, and ending a showing
-- one early moves its end to now. Nothing is ever deleted.
--
-- Who sees it:
--   everyone    every account
--   students    students
--   guests      guests (the visitor role)
--   organisers  clubs and departments, DoSM included
--   vendors     stalls

CREATE TABLE announcements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title      text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 60),
  body       text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 280),
  audience   text NOT NULL CHECK (audience IN ('everyone', 'students', 'guests', 'organisers', 'vendors')),
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  posted_by  uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT announcement_ends_after_start CHECK (ends_at > starts_at)
);

-- The live ones: ended announcements pile up, so the strip reads from the end.
CREATE INDEX announcements_ends_idx ON announcements (ends_at, starts_at);

CREATE TRIGGER announcements_updated_at BEFORE UPDATE ON announcements
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER announcements_no_delete BEFORE DELETE ON announcements
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
