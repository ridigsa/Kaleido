# Security and failure note

How Kaleido handles fraud, concurrency, crowd-peak load and network drops; the details and diagrams are in the [architecture doc](ARCHITECTURE.md). **The main idea:** every rule that protects money, seats and rooms is enforced by PostgreSQL itself, with constraints, triggers and row locks, so a bug in the API, two requests racing or hand-typed SQL can't break them. The API checks first only to give clearer messages.

## Fraud

| Attack | What stops it |
| --- | --- |
| Double spending | Money moves only through an append-only, zero-sum ledger. A wallet's `CHECK (balance >= 0)`, under a row lock, refuses the second of two payments racing for the last rupees. |
| Replayed payments | Top-ups and coupon orders carry an idempotency key, unique per user. A replay returns the first result and is not charged again. |
| Forged or copied passes | Pass QRs are HMAC-SHA256 signed and checked in constant time. A reissue kills the old code, and a pass checks in once per event per day (`UNIQUE`). |
| Remote coupon collection | The DoSM desk QR is signed and lasts 30 seconds, so a forwarded photo arrives expired. An order makes exactly one coupon, however many scans arrive. |
| Skipped approval | Triggers make every event and booking a pending request that only an admin can approve. An exclusion constraint stops approved bookings overlapping in a room. |
| Account takeover | scrypt password hashes; JWTs with the algorithm, issuer and audience pinned; the role read from the database on every request. Sign-ins are limited to 10 per 15 minutes per IP and email. "Sign out everywhere" revokes every token, and first passwords must be changed. |
| Hidden tracks | Sign-ins, approvals, payments, check-ins and admin actions go to an append-only audit log. |

## Concurrency

The last seat, the last rupee, the same room, the same coupon: each race is settled by one statement or a row lock, so requests running together get the same answers as they would one by one. A transaction aborted for a deadlock or a serialization failure is retried up to three times, then answered with `503 try_again`. `npm run test:race` fires 20 parallel collections, orders and approvals per round, and `npm run test:overlap` has two admins approve overlapping bookings at once. With the overdraft check removed on purpose, 20 payments cleared a ₹50 balance; without the overlap constraint, a room was booked twice. The tests caught both.

## Crowd-peak load

- **Stateless API:** several copies can run behind a load balancer that probes `/health` and `/ready`; restarts let running requests finish.
- **Short busy paths:** a seat is one insert, counted by a trigger under the slot's row lock. A check-in is a signature check, a few indexed reads and one insert.
- **Nothing blocks:** password hashing runs on Node's thread pool, and each instance holds at most 20 database connections. The bell asks once a minute, and admin pages load only when first opened.
- **Honest limits:** no load test at fest scale yet. Rate limits are per instance, so several copies need a shared store. Paid registrations queue briefly on one `FEST_FEES` wallet row.

## Network drops

- **Safe retries:** a top-up or coupon order retried after a lost response reuses its idempotency key. The client retries reads only after network or server errors, and never retries a payment.
- **Camera fallbacks:** a typed backup code at the gate, and a six-character code under the desk QR.
- **Traceable failures:** every error a user sees carries a request id that matches a line in the server log.
- **Not covered yet:** a pass that isn't already on screen can't be shown offline.
