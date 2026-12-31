# Security and failure note

How Kaleido handles fraud, concurrency, crowd-peak load and network drops. The details, with diagrams, are in the [architecture doc](ARCHITECTURE.md); the rules themselves are in [`server/db/migrations/`](../server/db/migrations/).

**The main idea:** every rule that protects money, seats and rooms is enforced by PostgreSQL itself, through constraints, triggers and row locks. A bug in a route, two requests racing, or someone typing SQL by hand still can't break them. The API checks the same rules first so people get clear messages, but the database has the final word.

## Fraud

| Attack | What stops it |
| --- | --- |
| Spending money twice | A balance moves only when a ledger entry is inserted, and every ledger transaction sums to zero. User wallets have `CHECK (balance >= 0)` under a row lock, so two payments racing for the last rupees run one after the other and the second is refused. The ledger is append-only. |
| Replaying a payment | Every top-up and coupon order carries an idempotency key that is unique per user in the database. A replay returns the first result instead of charging again. |
| Forged or copied passes | A pass QR is HMAC-SHA256 signed and compared in constant time. Issuing a new QR bumps the pass's version, so the old code stops working. A pass checks in at most once per event per day (`UNIQUE`). |
| Collecting a coupon without being at the DoSM desk | The desk shows a signed QR that lasts 30 seconds and is renewed every 20, so a forwarded photo has expired by the time it arrives. An order is collected under a row lock and makes exactly one coupon, however many scans arrive at once. |
| Skipping approval | Triggers make every new event and booking start as a pending request, and only an admin may approve or reject it, even through hand-written SQL. Two approved bookings can never overlap in one room (an exclusion constraint). |
| Stolen or guessed accounts | Passwords are hashed with scrypt. JWTs have the algorithm pinned and are checked for issuer and audience, and the role is read from the database on every request. "Sign out everywhere" revokes every token. Failed sign-ins are limited per IP and email (10 per 15 minutes), typed pass codes per account, and new accounts must change their first password. |
| Covering tracks | Sign-ins, approvals, payments, check-ins and admin actions go to an append-only audit log. The DoSM desk sees an attendee's first name only, and organisers see a first name and student ID. |

## Concurrency

The races that matter (the last seat, the last rupee, the same room, the same coupon) are each settled by a single statement or a row lock in Postgres. Running them at once never gives a different answer from running them one by one.
- **Deadlocks and serialization failures:** when Postgres aborts a transaction this way, the whole transaction is retried up to three times. If it still fails, the client gets a clean `503 try_again`.
- **Tests:** `npm run test:race` fires 20 parallel collections, orders and approvals in every round, and `npm run test:overlap` makes two admins approve overlapping bookings at the same instant. Each rule was also removed on purpose to watch the tests fail: with the overdraft check gone, all 20 payments cleared a ₹50 balance, and with the overlap constraint gone, one room was booked twice.

## Crowd-peak load

**What the design does:**
- **The API keeps no session state.** It can run as several copies behind a load balancer, with `/health` and `/ready` probes for it to use.
- **Shutdown is graceful.** On a restart, requests already running are allowed to finish before the process exits.
- **The busiest steps are short.**
  - Taking a seat is one insert; a trigger counts it, under the slot's row lock.
  - A check-in is a signature check, a few indexed reads and one insert.
  - Lists page by id (keyset paging), so a page costs the same however deep it is.
- **Password hashing runs on Node's worker threads.** A burst of sign-ins at the gate doesn't stall other requests.
- **Each instance holds at most 20 database connections** (`PG_POOL_MAX`).
- **Clients ask for updates on a timer** (the notification count once a minute) instead of holding sockets open.
- **The client loads less up front.** Organiser and admin pages are fetched only when first opened.

**Honest limits:**
- **No load test yet.** Nothing has been run at fest scale.
- **Rate limits are per instance.** The counters live in each instance's memory, so with several copies they would need a shared store.
- **Paid registrations queue on one wallet.** They take turns on the single `FEST_FEES` row, holding it for milliseconds each. Splitting that wallet per event is the fix if it ever becomes a bottleneck.

## Network drops

- **Retries are safe.** A top-up or coupon order retried after a lost response reuses its idempotency key, so it can't charge twice. The client retries reads only after network or server errors, never after a refusal, and never retries a payment on its own.
- **Cameras can fail.** Every QR has a typed fallback: the pass's backup code at the gate, and the six-character code under the desk QR.
- **Failures are traceable.** Every error the user sees carries a request id that matches a line in the server log.
- **Not covered yet:** a pass needs a connection to load. One that isn't already open on screen can't be shown offline yet.
