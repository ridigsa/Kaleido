-- =====================================================================
-- Kaleido: campus fest platform. PostgreSQL 15+ schema.
--
-- Conventions
--   * Money is integer paise (bigint): 100 paise = 1 INR. Never floats.
--   * Primary keys are UUIDs, except high-volume append-only logs which
--     use identity bigints.
--   * The rules that protect money and rooms are enforced here, in the
--     database, so no code path and no race condition can skip them:
--       - a wallet balance only moves when a ledger entry is inserted
--       - every ledger transaction sums to zero (double entry)
--       - a user wallet can never go below zero (no double spend)
--       - the ledger, check-ins and audit log are append-only
--       - two approved bookings can never overlap in the same room
--       - a booking is approved only by an admin reviewing a pending request
--       - a redeemed or voided coupon can never become spendable again
--       - a payment QR is redeemed at most once, and never after it expires
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS citext;      -- case-insensitive emails
CREATE EXTENSION IF NOT EXISTS btree_gist;  -- room_id = in the booking exclusion constraint


-- ---------------------------------------------------------------------
-- Shared trigger functions
-- ---------------------------------------------------------------------

CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Attached to tables whose rows must never be changed or removed.
CREATE FUNCTION reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;


-- ---------------------------------------------------------------------
-- Roles and users
-- ---------------------------------------------------------------------

CREATE TABLE roles (
  code        text PRIMARY KEY CHECK (code ~ '^[a-z_]+$'),
  name        text NOT NULL,
  description text NOT NULL
);

INSERT INTO roles (code, name, description) VALUES
  ('student', 'Student / Attendee', 'Tops up a wallet, buys coupons, holds passes and attends events'),
  ('club',    'Club / Organiser',   'Requests rooms, invites guests and issues event passes'),
  ('vendor',  'Vendor / Stall',     'Scans coupons and wallet payments at a stall'),
  ('admin',   'Administrator',      'Approves bookings, manages users and watches the live dashboard');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext NOT NULL UNIQUE,
  password_hash text NOT NULL,
  full_name     text NOT NULL CHECK (length(btrim(full_name)) > 0),
  role          text NOT NULL REFERENCES roles (code),
  org_name      text,                               -- club name or stall name
  phone         text,
  is_active     boolean NOT NULL DEFAULT true,
  token_version integer NOT NULL DEFAULT 0,         -- bump to revoke every token issued to this user
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX users_role_idx ON users (role);

CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---------------------------------------------------------------------
-- Wallets
--
-- Every user gets one wallet (created by trigger). Platform wallets have
-- a system_code instead of an owner:
--   MOCK_GATEWAY  where top-ups come from; the only wallet allowed to go
--                 negative, its balance is minus all money ever loaded
--   COUPON_FLOAT  holds the value of coupons that are sold but unredeemed
-- ---------------------------------------------------------------------

CREATE TYPE wallet_status AS ENUM ('active', 'frozen');

CREATE TABLE wallets (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       uuid UNIQUE REFERENCES users (id) ON DELETE RESTRICT,
  system_code    text UNIQUE CHECK (system_code ~ '^[A-Z_]+$'),
  balance_paise  bigint NOT NULL DEFAULT 0,
  allow_negative boolean NOT NULL DEFAULT false,
  status         wallet_status NOT NULL DEFAULT 'active',
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wallet_owner_or_system  CHECK ((owner_id IS NULL) <> (system_code IS NULL)),
  CONSTRAINT wallet_negative_system  CHECK (NOT allow_negative OR system_code IS NOT NULL),
  CONSTRAINT wallet_no_overdraft     CHECK (allow_negative OR balance_paise >= 0)
);

CREATE FUNCTION wallets_guard_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.balance_paise <> 0 THEN
    RAISE EXCEPTION 'wallets start at zero; fund them through the ledger'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- A direct UPDATE runs this trigger at depth 1. The ledger trigger's
  -- UPDATE runs it at depth 2, and that is the only path allowed to move money.
  IF TG_OP = 'UPDATE' AND NEW.balance_paise <> OLD.balance_paise AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'wallet balances change only by inserting ledger_entries'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER wallets_guard_balance BEFORE INSERT OR UPDATE ON wallets
  FOR EACH ROW EXECUTE FUNCTION wallets_guard_balance();
CREATE TRIGGER wallets_no_delete BEFORE DELETE ON wallets
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER wallets_updated_at BEFORE UPDATE ON wallets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE FUNCTION users_create_wallet() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO wallets (owner_id) VALUES (NEW.id);
  RETURN NULL;
END;
$$;

CREATE TRIGGER users_create_wallet AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION users_create_wallet();

INSERT INTO wallets (system_code, allow_negative) VALUES
  ('MOCK_GATEWAY', true),
  ('COUPON_FLOAT', false);


-- ---------------------------------------------------------------------
-- Ledger (append-only, double entry)
--
-- A ledger transaction is one business event (a top-up, a coupon sale, a
-- redemption). Its entries are the legs: negative amounts debit a wallet,
-- positive amounts credit one, and the legs must sum to zero by COMMIT.
--
-- Inserting an entry moves the wallet balance in the same statement. The
-- UPDATE takes a row lock on the wallet, so concurrent spends against one
-- wallet run one after another, and wallet_no_overdraft rejects any spend
-- the balance cannot cover. A second redemption of the same money fails
-- and rolls back the whole transaction.
--
-- To avoid deadlocks, insert the legs of a transaction in wallet id order.
--
-- Every transaction carries an idempotency key. The client creates one per
-- payment attempt and resends it on retry; the unique constraint means a
-- retry after a dropped connection, or a double tap, can never post the
-- same money twice. Keys are unique per initiating user, so one user
-- cannot collide with (or probe) another user's keys.
-- ---------------------------------------------------------------------

CREATE TYPE ledger_kind AS ENUM (
  'topup',            -- MOCK_GATEWAY  -> user wallet
  'coupon_purchase',  -- user wallet   -> COUPON_FLOAT
  'coupon_redeem',    -- COUPON_FLOAT  -> vendor wallet
  'wallet_payment',   -- user wallet   -> vendor wallet (scan to pay)
  'refund',           -- reverses an earlier transaction
  'adjustment'        -- admin correction, always with a memo
);

CREATE TABLE ledger_transactions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            ledger_kind NOT NULL,
  idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_.:-]{8,100}$'),
  initiated_by    uuid REFERENCES users (id),       -- NULL only for platform jobs
  reverses_txn_id uuid REFERENCES ledger_transactions (id),
  memo            text,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ledger_idempotency_unique UNIQUE NULLS NOT DISTINCT (initiated_by, idempotency_key),
  CONSTRAINT ledger_refund_has_origin CHECK (kind <> 'refund' OR reverses_txn_id IS NOT NULL),
  CONSTRAINT ledger_adjustment_has_memo CHECK (kind <> 'adjustment' OR length(btrim(memo)) > 0)
);

CREATE INDEX ledger_transactions_created_idx ON ledger_transactions (created_at DESC);
CREATE INDEX ledger_transactions_kind_idx ON ledger_transactions (kind, created_at DESC);

CREATE TABLE ledger_entries (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  txn_id        uuid NOT NULL REFERENCES ledger_transactions (id),
  wallet_id     uuid NOT NULL REFERENCES wallets (id),
  amount_paise  bigint NOT NULL CHECK (amount_paise <> 0),  -- + credit, - debit
  balance_after bigint NOT NULL,                            -- filled in by trigger
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ledger_entries_wallet_idx ON ledger_entries (wallet_id, id DESC);
CREATE INDEX ledger_entries_txn_idx ON ledger_entries (txn_id);

CREATE FUNCTION ledger_apply_entry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_balance bigint;
  v_status  wallet_status;
BEGIN
  UPDATE wallets
     SET balance_paise = balance_paise + NEW.amount_paise
   WHERE id = NEW.wallet_id
  RETURNING balance_paise, status INTO v_balance, v_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet % does not exist', NEW.wallet_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_status = 'frozen' AND NEW.amount_paise < 0 THEN
    RAISE EXCEPTION 'wallet % is frozen', NEW.wallet_id
      USING ERRCODE = 'restrict_violation';
  END IF;

  NEW.balance_after := v_balance;
  RETURN NEW;
END;
$$;

CREATE TRIGGER ledger_entries_apply BEFORE INSERT ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_apply_entry();

-- Deferred to COMMIT so all legs can be inserted first. TG_ARGV[0] names
-- the column holding the transaction id on the table the trigger is on.
CREATE FUNCTION ledger_assert_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_txn  uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  v_sum  bigint;
  v_legs integer;
BEGIN
  SELECT coalesce(sum(amount_paise), 0), count(*)
    INTO v_sum, v_legs
    FROM ledger_entries
   WHERE txn_id = v_txn;

  IF v_legs < 2 OR v_sum <> 0 THEN
    RAISE EXCEPTION 'ledger transaction % is unbalanced (legs=%, sum=%)', v_txn, v_legs, v_sum
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER ledger_transactions_balanced
  AFTER INSERT ON ledger_transactions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_assert_balanced('id');

CREATE CONSTRAINT TRIGGER ledger_entries_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_assert_balanced('txn_id');

CREATE TRIGGER ledger_transactions_append_only BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER ledger_transactions_no_truncate BEFORE TRUNCATE ON ledger_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();


-- ---------------------------------------------------------------------
-- Coupons
--
-- A prepaid, single-use voucher bought from the wallet. To spend one, the
-- holder shows a short-lived QR (see qr_tokens below) at the stall.
-- Redemption is a conditional UPDATE ... WHERE status = 'active', so even
-- two valid QRs for the same coupon, scanned at once, cannot both spend it.
-- ---------------------------------------------------------------------

CREATE TYPE coupon_status AS ENUM ('active', 'redeemed', 'void');

CREATE TABLE coupons (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE,                 -- short code printed under the QR
  holder_id       uuid NOT NULL REFERENCES users (id),
  value_paise     bigint NOT NULL CHECK (value_paise > 0),
  vendor_id       uuid REFERENCES users (id),           -- NULL = valid at any stall
  label           text,                                 -- e.g. 'Food court Rs 100'
  status          coupon_status NOT NULL DEFAULT 'active',
  purchase_txn_id uuid NOT NULL UNIQUE REFERENCES ledger_transactions (id),
  redeem_txn_id   uuid UNIQUE REFERENCES ledger_transactions (id),
  redeemed_by     uuid REFERENCES users (id),           -- the vendor who scanned it
  redeemed_at     timestamptz,
  expires_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coupon_redemption_complete CHECK (
    (status = 'redeemed') = (redeem_txn_id IS NOT NULL AND redeemed_by IS NOT NULL AND redeemed_at IS NOT NULL)
  )
);

CREATE INDEX coupons_holder_idx ON coupons (holder_id, created_at DESC);
CREATE INDEX coupons_redeemed_by_idx ON coupons (redeemed_by, redeemed_at DESC) WHERE redeemed_by IS NOT NULL;

CREATE FUNCTION coupons_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'active' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'coupon % is already % and cannot change state', OLD.code, OLD.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.value_paise <> OLD.value_paise
     OR NEW.code <> OLD.code
     OR NEW.purchase_txn_id <> OLD.purchase_txn_id THEN
    RAISE EXCEPTION 'coupon value, code and purchase record cannot be edited'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER coupons_guard BEFORE UPDATE ON coupons
  FOR EACH ROW EXECUTE FUNCTION coupons_guard();
CREATE TRIGGER coupons_no_delete BEFORE DELETE ON coupons
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER coupons_updated_at BEFORE UPDATE ON coupons
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---------------------------------------------------------------------
-- QR tokens (scan to pay)
--
-- The holder asks the server for a QR to show at a stall. Each QR is one
-- row here and pays for one thing, once, within a short window:
--   wallet_payment  amount_paise from the holder's wallet to the vendor
--   coupon          one of the holder's coupons, to the vendor
--
-- The QR text is KLD1.<nonce>.<expiry>.<signature>. The server signs it
-- with a key the database never sees and stores only sha256(nonce), so
-- neither a forged QR nor a copy of this table can be turned into a payment.
--
-- Redemption claims the row with one conditional UPDATE (used_at IS NULL
-- AND expires_at > now()) inside the same database transaction that posts
-- the ledger entries. If two stalls scan the same QR at once, the second
-- UPDATE waits for the first and then matches nothing. If the payment fails
-- (not enough balance), the claim rolls back with it and the QR stays usable.
-- ---------------------------------------------------------------------

CREATE TYPE qr_kind AS ENUM ('wallet_payment', 'coupon');

CREATE TABLE qr_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind          qr_kind NOT NULL,
  holder_id     uuid NOT NULL REFERENCES users (id),
  amount_paise  bigint NOT NULL CHECK (amount_paise > 0),  -- coupon QRs copy the coupon value
  coupon_id     uuid REFERENCES coupons (id),
  vendor_id     uuid REFERENCES users (id),                -- NULL = any stall may redeem
  nonce_hash    bytea NOT NULL UNIQUE CHECK (octet_length(nonce_hash) = 32),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  used_by       uuid REFERENCES users (id),                -- the vendor who redeemed it
  -- Checked at COMMIT, so the claim can name the ledger transaction that the
  -- same database transaction inserts right after it.
  redeem_txn_id uuid UNIQUE REFERENCES ledger_transactions (id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT qr_kind_matches_target CHECK ((kind = 'coupon') = (coupon_id IS NOT NULL)),
  CONSTRAINT qr_short_lived CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes'),
  CONSTRAINT qr_use_recorded CHECK (
    (used_at IS NULL AND used_by IS NULL AND redeem_txn_id IS NULL)
    OR (used_at IS NOT NULL AND used_by IS NOT NULL AND redeem_txn_id IS NOT NULL)
  )
);

CREATE INDEX qr_tokens_holder_idx ON qr_tokens (holder_id, created_at DESC);
CREATE INDEX qr_tokens_used_by_idx ON qr_tokens (used_by, used_at DESC) WHERE used_by IS NOT NULL;

-- The only change a token may ever see is being marked used, once, before
-- it expires, by a vendor (the one it was made for, if any).
CREATE FUNCTION qr_tokens_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'This QR has already been used'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.kind, NEW.holder_id, NEW.amount_paise, NEW.coupon_id, NEW.vendor_id,
      NEW.nonce_hash, NEW.created_at, NEW.expires_at)
     IS DISTINCT FROM
     (OLD.kind, OLD.holder_id, OLD.amount_paise, OLD.coupon_id, OLD.vendor_id,
      OLD.nonce_hash, OLD.created_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'A QR can only be marked used, never edited'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.used_at IS NOT NULL THEN
    IF NEW.used_at >= OLD.expires_at THEN
      RAISE EXCEPTION 'This QR has expired'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.vendor_id IS NOT NULL AND NEW.used_by IS DISTINCT FROM OLD.vendor_id THEN
      RAISE EXCEPTION 'This QR can only be redeemed at the stall it was made for'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.used_by AND role = 'vendor') THEN
      RAISE EXCEPTION 'Only a vendor can redeem a QR'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER qr_tokens_guard BEFORE UPDATE ON qr_tokens
  FOR EACH ROW EXECUTE FUNCTION qr_tokens_guard();
CREATE TRIGGER qr_tokens_no_delete BEFORE DELETE ON qr_tokens
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER qr_tokens_no_truncate BEFORE TRUNCATE ON qr_tokens
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();


-- ---------------------------------------------------------------------
-- Rooms and bookings
-- ---------------------------------------------------------------------

CREATE TYPE room_kind AS ENUM ('auditorium', 'seminar_hall', 'classroom', 'lab', 'open_air', 'other');

CREATE TABLE rooms (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE CHECK (length(btrim(name)) > 0),
  building   text,
  kind       room_kind NOT NULL DEFAULT 'other',
  capacity   integer NOT NULL CHECK (capacity > 0),
  amenities  text[] NOT NULL DEFAULT '{}',              -- projector, sound, stage, ac ...
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER rooms_updated_at BEFORE UPDATE ON rooms
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A club requests a slot (pending); an admin approves or rejects it. The
-- club, or an admin, can cancel a pending or approved booking before it
-- starts, which frees the slot. rejected and cancelled are final.
CREATE TYPE booking_status AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

CREATE TABLE bookings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id            uuid NOT NULL REFERENCES rooms (id),
  requested_by       uuid NOT NULL REFERENCES users (id),
  title              text NOT NULL CHECK (length(btrim(title)) > 0),
  purpose            text NOT NULL,
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  -- NULL for an inverted slot, so booking_time_order reports it instead of
  -- the range constructor failing with a generic error.
  slot               tstzrange GENERATED ALWAYS AS (
                       CASE WHEN ends_at > starts_at THEN tstzrange(starts_at, ends_at, '[)') END
                     ) STORED,
  expected_headcount integer NOT NULL CHECK (expected_headcount > 0),
  requirements       text[] NOT NULL DEFAULT '{}',      -- mics, projector, extra chairs ...
  notes              text,
  status             booking_status NOT NULL DEFAULT 'pending',
  reviewed_by        uuid REFERENCES users (id),
  reviewed_at        timestamptz,
  review_note        text,
  cancelled_by       uuid REFERENCES users (id),
  cancelled_at       timestamptz,
  cancel_reason      text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT booking_time_order CHECK (ends_at > starts_at),
  CONSTRAINT booking_review_recorded CHECK (
    status NOT IN ('approved', 'rejected') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CONSTRAINT booking_cancel_recorded CHECK (
    (status = 'cancelled') = (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL)
  ),
  -- Many clubs may request the same slot; only one request can be approved.
  -- Two admins approving overlapping requests at the same instant still
  -- cannot both succeed: the second approval waits for the first, then fails.
  CONSTRAINT booking_no_overlap EXCLUDE USING gist (room_id WITH =, slot WITH &&)
    WHERE (status = 'approved')
);

CREATE INDEX bookings_room_slot_idx ON bookings USING gist (room_id, slot);
CREATE INDEX bookings_status_idx ON bookings (status, starts_at);
CREATE INDEX bookings_requested_by_idx ON bookings (requested_by, created_at DESC);

-- Every booking starts as a pending request with no review or cancellation
-- recorded, so the only way to an approved booking is an admin's review.
-- Status then moves only forward: pending -> approved | rejected | cancelled,
-- approved -> cancelled. Only an admin can approve or reject. The room, the
-- time and the requester never change; a different slot is a new request.
CREATE FUNCTION bookings_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending'
       OR num_nonnulls(NEW.reviewed_by, NEW.reviewed_at, NEW.review_note,
                       NEW.cancelled_by, NEW.cancelled_at, NEW.cancel_reason) > 0 THEN
      RAISE EXCEPTION 'A new booking must start as a pending request; an admin approves or rejects it afterwards'
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.room_id, NEW.requested_by, NEW.starts_at, NEW.ends_at)
     IS DISTINCT FROM (OLD.room_id, OLD.requested_by, OLD.starts_at, OLD.ends_at) THEN
    RAISE EXCEPTION 'A booking''s room, time and requester cannot be changed; make a new request'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('rejected', 'cancelled') THEN
      RAISE EXCEPTION 'This booking is already % and cannot change', OLD.status
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.status = 'approved' AND NEW.status <> 'cancelled' THEN
      RAISE EXCEPTION 'An approved booking can only be cancelled'
        USING ERRCODE = 'restrict_violation';
    END IF;
    IF NEW.status IN ('approved', 'rejected')
       AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.reviewed_by AND role = 'admin') THEN
      RAISE EXCEPTION 'Only an admin can approve or reject a booking'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER bookings_guard BEFORE INSERT OR UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION bookings_guard();
CREATE TRIGGER bookings_no_delete BEFORE DELETE ON bookings
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---------------------------------------------------------------------
-- Guests (performers, speakers, judges, chief guests)
-- ---------------------------------------------------------------------

CREATE TYPE guest_kind AS ENUM ('performer', 'speaker', 'judge', 'chief_guest', 'other');
CREATE TYPE invitation_status AS ENUM ('draft', 'invited', 'accepted', 'declined', 'cancelled');

CREATE TABLE guests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name         text NOT NULL CHECK (length(btrim(full_name)) > 0),
  kind              guest_kind NOT NULL DEFAULT 'other',
  organization      text,
  email             citext,
  phone             text,
  invited_by        uuid NOT NULL REFERENCES users (id),
  booking_id        uuid REFERENCES bookings (id),      -- the slot they appear in
  invitation_status invitation_status NOT NULL DEFAULT 'draft',
  invited_at        timestamptz,
  responded_at      timestamptz,
  -- schedule and logistics
  arrival_at        timestamptz,
  departure_at      timestamptz,
  accommodation     text,
  transport         text,
  poc_user_id       uuid REFERENCES users (id),         -- organiser looking after this guest
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guest_stay_order CHECK (departure_at IS NULL OR arrival_at IS NULL OR departure_at > arrival_at)
);

CREATE INDEX guests_invited_by_idx ON guests (invited_by);
CREATE INDEX guests_booking_idx ON guests (booking_id);

CREATE TRIGGER guests_updated_at BEFORE UPDATE ON guests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---------------------------------------------------------------------
-- Passes (QR entry passes for attendees and guests)
-- ---------------------------------------------------------------------

CREATE TYPE pass_kind AS ENUM ('attendee', 'guest', 'performer', 'staff', 'vip');
CREATE TYPE pass_status AS ENUM ('active', 'revoked');

CREATE TABLE passes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text NOT NULL UNIQUE,
  kind          pass_kind NOT NULL,
  user_id       uuid REFERENCES users (id),
  guest_id      uuid REFERENCES guests (id),
  booking_id    uuid REFERENCES bookings (id),          -- NULL = whole fest
  valid_from    timestamptz NOT NULL,
  valid_until   timestamptz NOT NULL,
  status        pass_status NOT NULL DEFAULT 'active',
  qr_nonce      text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', ''),
  issued_by     uuid NOT NULL REFERENCES users (id),
  revoked_by    uuid REFERENCES users (id),
  revoked_at    timestamptz,
  revoke_reason text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pass_one_holder CHECK ((user_id IS NULL) <> (guest_id IS NULL)),
  CONSTRAINT pass_validity CHECK (valid_until > valid_from),
  CONSTRAINT pass_revocation_recorded CHECK (
    (status = 'revoked') = (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
  )
);

-- One live pass per holder per event (or per holder for the whole fest).
CREATE UNIQUE INDEX passes_one_active_per_holder
  ON passes (user_id, guest_id, booking_id) NULLS NOT DISTINCT
  WHERE status = 'active';
CREATE INDEX passes_user_idx ON passes (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX passes_guest_idx ON passes (guest_id) WHERE guest_id IS NOT NULL;

CREATE TRIGGER passes_updated_at BEFORE UPDATE ON passes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ---------------------------------------------------------------------
-- Check-ins (append-only scan log)
--
-- Gate scanners may be offline. Each device creates client_scan_id when it
-- scans and replays its queue when the network returns; the UNIQUE key
-- turns a replayed scan into a no-op instead of a second entry.
-- ---------------------------------------------------------------------

CREATE TYPE scan_direction AS ENUM ('in', 'out');

CREATE TABLE check_ins (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pass_id        uuid NOT NULL REFERENCES passes (id),
  direction      scan_direction NOT NULL DEFAULT 'in',
  gate           text NOT NULL,                       -- 'Main Gate', 'Auditorium A' ...
  scanned_by     uuid NOT NULL REFERENCES users (id),
  client_scan_id uuid NOT NULL UNIQUE,
  scanned_at     timestamptz NOT NULL,                -- device clock at the moment of scan
  received_at    timestamptz NOT NULL DEFAULT now()   -- server clock when it arrived
);

CREATE INDEX check_ins_pass_idx ON check_ins (pass_id, scanned_at DESC);
CREATE INDEX check_ins_scanned_at_idx ON check_ins (scanned_at);

CREATE TRIGGER check_ins_append_only BEFORE UPDATE OR DELETE ON check_ins
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER check_ins_no_truncate BEFORE TRUNCATE ON check_ins
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();


-- ---------------------------------------------------------------------
-- Audit log (append-only)
-- ---------------------------------------------------------------------

CREATE TABLE audit_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id    uuid REFERENCES users (id),
  actor_role  text,
  action      text NOT NULL,                          -- 'auth.login', 'booking.approve' ...
  entity_type text,
  entity_id   text,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip          inet,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id, created_at DESC);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id);

CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
