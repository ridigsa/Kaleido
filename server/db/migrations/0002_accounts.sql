-- =====================================================================
-- 0002: visitors, departments, and the first-login password change
-- =====================================================================

-- Visitors from outside the college. The team that verifies fest visitors
-- loads their accounts with the email each visitor registered and a default
-- password, so a visitor account starts with must_change_password on.
INSERT INTO roles (code, name, description) VALUES
  ('visitor', 'Visitor', 'Verified fest visitor: browses events, registers and shows passes at the gate');

UPDATE roles
   SET name = 'Club or department',
       description = 'Organiser: books rooms, runs events and checks people in at the gate'
 WHERE code = 'club';

-- Clubs and departments organise events with the same permissions. org_type
-- says which one an organiser account is, so the event list can show it.
CREATE TYPE org_type AS ENUM ('club', 'department');

ALTER TABLE users ADD COLUMN org_type org_type;
UPDATE users SET org_type = 'club' WHERE role = 'club';
ALTER TABLE users ADD CONSTRAINT users_org_type_for_organisers
  CHECK ((role = 'club') = (org_type IS NOT NULL));

-- Set when an account is created with a password someone else chose (the
-- visitors' default password). Until the owner picks their own, the API only
-- lets them see their account, change the password and sign out.
ALTER TABLE users ADD COLUMN must_change_password boolean NOT NULL DEFAULT false;
