-- Coupons are ordered in the app and handed over at the DoSM desk.
--
-- The Department of Sponsorship and Marketing (DoSM) is the only body that
-- issues coupons. It sets out what can be ordered (coupon_offers). A student
-- or guest orders one from the wallet: the money moves to COUPON_FLOAT at
-- once and the order waits. At the DoSM desk their phone scans the desk's
-- QR, and only then is the coupon made and spendable. The coupon reuses the
-- order's purchase transaction, so one order can never become two coupons.

INSERT INTO roles (code, name, description) VALUES
  ('coupon_desk', 'Coupon desk', 'Sets out the coupons on offer and hands ordered coupons over at its desk (DoSM)');

CREATE TABLE coupon_offers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label       text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  value_paise bigint NOT NULL CHECK (value_paise BETWEEN 1000 AND 200000),  -- Rs 10 to Rs 2,000
  valid_until timestamptz NOT NULL,   -- the last moment to order, and the coupon's expiry
  is_open     boolean NOT NULL DEFAULT true,
  created_by  uuid NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX coupon_offers_open_idx ON coupon_offers (valid_until) WHERE is_open;

CREATE TRIGGER coupon_offers_updated_at BEFORE UPDATE ON coupon_offers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER coupon_offers_no_delete BEFORE DELETE ON coupon_offers
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

CREATE TYPE coupon_order_status AS ENUM ('ordered', 'collected');

CREATE TABLE coupon_orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id        uuid NOT NULL REFERENCES coupon_offers (id),
  holder_id       uuid NOT NULL REFERENCES users (id),
  -- Copied from the offer when ordered, so later changes to it don't reach paid orders.
  label           text NOT NULL,
  value_paise     bigint NOT NULL CHECK (value_paise > 0),
  expires_at      timestamptz NOT NULL,
  status          coupon_order_status NOT NULL DEFAULT 'ordered',
  purchase_txn_id uuid NOT NULL UNIQUE REFERENCES ledger_transactions (id),
  coupon_id       uuid UNIQUE REFERENCES coupons (id),
  collected_by    uuid REFERENCES users (id),   -- the desk account whose QR was scanned
  collected_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT coupon_order_collection_complete CHECK (
    (status = 'collected') = (coupon_id IS NOT NULL AND collected_by IS NOT NULL AND collected_at IS NOT NULL)
  )
);

CREATE INDEX coupon_orders_holder_idx ON coupon_orders (holder_id, created_at DESC);
CREATE INDEX coupon_orders_desk_idx ON coupon_orders (collected_by, collected_at DESC) WHERE collected_by IS NOT NULL;

-- A collected order is final, and what was paid for never changes.
CREATE FUNCTION coupon_orders_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'collected' THEN
    RAISE EXCEPTION 'coupon order % was already collected', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.offer_id, NEW.holder_id, NEW.label, NEW.value_paise, NEW.expires_at, NEW.purchase_txn_id)
     IS DISTINCT FROM
     (OLD.offer_id, OLD.holder_id, OLD.label, OLD.value_paise, OLD.expires_at, OLD.purchase_txn_id) THEN
    RAISE EXCEPTION 'what a coupon order paid for cannot be edited'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER coupon_orders_guard BEFORE UPDATE ON coupon_orders
  FOR EACH ROW EXECUTE FUNCTION coupon_orders_guard();
CREATE TRIGGER coupon_orders_updated_at BEFORE UPDATE ON coupon_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER coupon_orders_no_delete BEFORE DELETE ON coupon_orders
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();
