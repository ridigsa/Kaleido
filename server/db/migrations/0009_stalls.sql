-- Stall profiles. Stalls are paid outside the app, with DoSM's paper coupons
-- or by UPI, so the app keeps only what a stall sells, at what price, where
-- it is and when it is open. Students and guests read it as a list of stalls.
--
-- A stall belongs to one vendor account; its name stays the account's
-- organisation name (users.org_name), as before.

UPDATE roles
   SET description = 'Lists its stall: what it sells and at what price, where it is and when it is open'
 WHERE code = 'vendor';

CREATE TABLE stalls (
  vendor_id    uuid PRIMARY KEY REFERENCES users (id),
  kind         text NOT NULL DEFAULT 'other' CHECK (kind IN ('food', 'drinks', 'merch', 'games', 'other')),
  area         text CHECK (length(btrim(area)) BETWEEN 1 AND 60),          -- e.g. "Food court"
  stall_number text CHECK (length(btrim(stall_number)) BETWEEN 1 AND 10),  -- e.g. "14"
  description  text CHECK (length(description) <= 300),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER stalls_updated_at BEFORE UPDATE ON stalls
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Only a vendor account has a stall.
CREATE FUNCTION stalls_vendor_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.vendor_id AND role = 'vendor') THEN
    RAISE EXCEPTION 'Only a vendor account can have a stall'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stall_owner_is_vendor';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER stalls_vendor_guard BEFORE INSERT OR UPDATE OF vendor_id ON stalls
  FOR EACH ROW EXECUTE FUNCTION stalls_vendor_guard();

-- The stall's photo or logo, checked to be the image type it claims, as posters are.
CREATE TABLE stall_logos (
  vendor_id  uuid PRIMARY KEY REFERENCES stalls (vendor_id),
  mime_type  text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes      bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 1048576),   -- 1 MB
  etag       text GENERATED ALWAYS AS (encode(sha256(bytes), 'hex')) STORED,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER stall_logos_updated_at BEFORE UPDATE ON stall_logos
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One row per fest day the stall has set: closed, or open from one time to
-- another on the campus clock. A closing time earlier than the opening time
-- runs past midnight (18:00 to 01:00).
CREATE TABLE stall_hours (
  vendor_id  uuid NOT NULL REFERENCES stalls (vendor_id),
  day        date NOT NULL,
  closed     boolean NOT NULL DEFAULT false,
  opens_at   time,
  closes_at  time,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_id, day),
  CONSTRAINT stall_hours_complete CHECK (
    (closed AND opens_at IS NULL AND closes_at IS NULL)
    OR (NOT closed AND opens_at IS NOT NULL AND closes_at IS NOT NULL AND opens_at <> closes_at)
  )
);

CREATE TRIGGER stall_hours_updated_at BEFORE UPDATE ON stall_hours
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The price list. Prices are what the stall charges in cash, UPI or paper
-- coupons; nothing in the app is paid from them.
CREATE TABLE stall_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id   uuid NOT NULL REFERENCES stalls (vendor_id),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  price_paise integer NOT NULL CHECK (price_paise BETWEEN 100 AND 500000),   -- Rs 1 to Rs 5,000
  available   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- "Masala chai" and "masala chai " are the same item.
CREATE UNIQUE INDEX stall_items_name_idx ON stall_items (vendor_id, lower(btrim(name)));

CREATE TRIGGER stall_items_updated_at BEFORE UPDATE ON stall_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
