-- Paid events. The entry fee comes out of the attendee's wallet when they
-- register, in the same transaction as the seat: a full slot or a short
-- balance undoes both. The money goes to FEST_FEES, which the students' union
-- settles with clubs and departments outside the app. There are no refunds;
-- a registration, paid or free, is final.

-- user wallet -> FEST_FEES. Compared as text below, since a value added to an
-- enum can't be used in the transaction that adds it.
ALTER TYPE ledger_kind ADD VALUE IF NOT EXISTS 'event_fee';

INSERT INTO wallets (system_code, allow_negative) VALUES ('FEST_FEES', false);

-- What this registration cost, and the payment that covered it. The fee is
-- copied from the event by the trigger below, never taken from the caller.
-- One payment covers one registration.
ALTER TABLE registrations
  ADD COLUMN fee_paise  bigint NOT NULL DEFAULT 0 CHECK (fee_paise >= 0),
  ADD COLUMN fee_txn_id uuid UNIQUE REFERENCES ledger_transactions (id),
  ADD CONSTRAINT registration_fee_has_payment CHECK ((fee_paise = 0) = (fee_txn_id IS NULL));

-- Runs after registrations_decide_pass (BEFORE triggers fire in name order),
-- which holds the event row FOR SHARE, so the fee can't change under it.
-- A paid registration must point at an event_fee transaction by this
-- attendee that takes exactly the fee from their wallet into FEST_FEES.
CREATE FUNCTION registrations_fee_paid() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  fee  bigint;
  paid boolean;
BEGIN
  SELECT e.fee_paise INTO fee
    FROM event_slots s JOIN events e ON e.id = s.event_id
   WHERE s.id = NEW.slot_id;
  NEW.fee_paise := coalesce(fee, 0);

  IF NEW.fee_paise = 0 THEN
    IF NEW.fee_txn_id IS NOT NULL THEN
      RAISE EXCEPTION 'This event is free, so there is nothing to pay'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'registration_fee_paid';
    END IF;
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM ledger_transactions t
     WHERE t.id = NEW.fee_txn_id
       AND t.kind::text = 'event_fee'
       AND t.initiated_by = NEW.user_id
       AND EXISTS (SELECT 1 FROM ledger_entries e JOIN wallets w ON w.id = e.wallet_id
                    WHERE e.txn_id = t.id AND w.owner_id = NEW.user_id AND e.amount_paise = -NEW.fee_paise)
       AND EXISTS (SELECT 1 FROM ledger_entries e JOIN wallets w ON w.id = e.wallet_id
                    WHERE e.txn_id = t.id AND w.system_code = 'FEST_FEES' AND e.amount_paise = NEW.fee_paise)
  ) INTO paid;

  IF NOT paid THEN
    RAISE EXCEPTION 'The entry fee of Rs % must be paid from your wallet to register', NEW.fee_paise / 100.0
      USING ERRCODE = 'check_violation', CONSTRAINT = 'registration_fee_paid';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER registrations_fee_paid BEFORE INSERT ON registrations
  FOR EACH ROW EXECUTE FUNCTION registrations_fee_paid();
