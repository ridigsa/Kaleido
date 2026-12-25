# Kaleido

One platform to run a campus fest. Rooms and auditoriums, wallets and coupons, guests and passes, venue check-ins and a live admin view, for students, clubs, vendors and admins.

Built on the PERN stack: **PostgreSQL**, **Express**, **React** (Vite) and **Node.js**.

## Status

| Phase | What it covers | State |
| --- | --- | --- |
| 1. Foundation | Database schema, JWT login, role-based access, seed data | Done |
| 2. Wallet top-up | Mock payment top-up through the ledger, with idempotency keys | Done |
| 3. QR payments | Signed, expiring, single-use QRs that vendors verify and redeem | Done |

## Quick start

Prerequisites: Node.js 22.9 or newer, npm, and Docker Desktop (for Postgres).

```bash
# 1. Install dependencies for the server and the client
npm install

# 2. Create the server config (then put a long random value in JWT_SECRET)
cp server/.env.example server/.env

# 3. Start Postgres. The schema is applied automatically the first time.
npm run db:up

# 4. Create the demo accounts
npm run seed

# 5. Run the API (http://localhost:4000) and the web app (http://localhost:5173)
npm run dev
```

Open http://localhost:5173 and use one of the demo account buttons.

To wipe the database and start clean at any time: `npm run db:reset` (drops all data, re-applies `schema.sql`, re-seeds).

### Demo accounts

Every account uses the password set in `SEED_PASSWORD` in `server/.env` (default `Kaleido@2026`).

| Role | Email |
| --- | --- |
| Student / attendee | `student@kaleido.test` |
| Club / organiser | `club@kaleido.test` |
| Vendor / stall | `vendor@kaleido.test` |
| Admin | `admin@kaleido.test` |

## Scripts

Run from the repository root.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with auto-reload and the Vite dev server, side by side |
| `npm run db:up` / `db:down` | Start / stop the Postgres container |
| `npm run db:reset` | Drop everything, re-apply the schema, re-seed (dev only) |
| `npm run seed` | Create or reset the demo accounts (safe to re-run) |
| `npm run test:race` | Fire parallel redeems and payments at the API and check that none double-spends (see below) |
| `npm run build` | Production build of the client into `client/dist` |

## Project layout

```
docker-compose.yml        Postgres 17 for local development
server/
  db/schema.sql           The whole database: tables, constraints, triggers
  scripts/seed.js         Demo users, one per role
  scripts/db-reset.js     Drop, re-apply schema, re-seed
  test/race.test.js       Concurrency test: parallel redeems and debits
  src/
    index.js              Starts the HTTP server
    app.js                Express app: middleware and routes
    config.js             Reads and checks environment variables
    db.js                 Postgres pool and withTransaction helper
    auth/                 Password hashing, JWT, role/permission matrix
    middleware/           authenticate, requireRole, requirePermission, errors
    routes/               auth (login, me, logout-all), admin, wallet (top-up), qr
    services/             Business logic that spans tables (top-up, QR payments)
    lib/ledger.js         Posts ledger legs in deadlock-safe order
    lib/qr.js             Signs and checks the text inside payment QRs
client/
  src/api.js              fetch wrapper that attaches the token
  src/auth.jsx            Auth context: login, logout, current user
  src/pages/              Login and Home
```

## Roles and permissions

Every route checks the caller's role on the server. The full matrix lives in [`server/src/auth/permissions.js`](server/src/auth/permissions.js).

| Permission | Student | Club | Vendor | Admin |
| --- | :-: | :-: | :-: | :-: |
| Use wallet, see own history | ✓ | ✓ | ✓ | |
| Top up wallet | ✓ | ✓ | | |
| Buy coupons | ✓ | | | |
| Show a QR to pay (from the wallet or with a coupon) | ✓ | ✓ | | |
| Verify and redeem payment QRs at a stall | | | ✓ | |
| View rooms and availability | ✓ | ✓ | ✓ | ✓ |
| Request a room booking | | ✓ | | |
| Approve / reject bookings, manage rooms | | | | ✓ |
| Manage guests, issue passes, scan check-ins | | ✓ | | ✓ |
| Dashboard, users, audit log | | | | ✓ |

## API (so far)

All responses are JSON. Errors look like `{ "error": { "code": "...", "message": "..." } }`.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | anyone | API and database are up |
| `POST` | `/api/auth/login` | anyone | `{ email, password }` → `{ token, user, permissions }` |
| `GET` | `/api/auth/me` | signed in | Current user and their permissions |
| `POST` | `/api/auth/logout-all` | signed in | Revoke every token for this user on every device |
| `GET` | `/api/admin/users` | admin | All users with wallet balances |
| `POST` | `/api/wallet/topup` | student, club | Load money from the mock gateway (see below) |
| `POST` | `/api/qr` | student, club | Create a single-use payment QR (see below) |
| `GET` | `/api/qr/:id` | the QR's holder | Is my QR still active, used (and where) or expired? |
| `POST` | `/api/qr/verify` | vendor | Check a scanned QR and see what it pays, without using it |
| `POST` | `/api/qr/redeem` | vendor | Redeem a scanned QR: money moves and the QR is used up |

Send the token as `Authorization: Bearer <token>`.

### Wallet top-up

No real money moves. The "gateway" is a platform wallet (`MOCK_GATEWAY`) that is allowed to go negative, and every top-up always succeeds.

```http
POST /api/wallet/topup
Authorization: Bearer <token>
Idempotency-Key: 3f1c9a52-6a1e-4c55-9d2f-8f0f3b1f7e21
Content-Type: application/json

{ "amountPaise": 50000, "method": "upi" }
```

- `amountPaise`: whole paise, from 1,000 (₹10) to 500,000 (₹5,000) per top-up.
- `method`: `upi` (default), `card` or `netbanking`. Recorded for display only.
- `Idempotency-Key` is **required**: 8 to 100 characters of letters, digits, `_ . : -`. Generate a new UUID for each top-up the user starts, and send the same one again if you retry it.

Response `201 Created`:

```json
{
  "replayed": false,
  "transaction": { "id": "…", "kind": "topup", "amountPaise": 50000, "method": "upi", "gatewayRef": "MOCK-4F2A9C01B7DE", "createdAt": "…" },
  "balancePaise": 50000
}
```

Sending a key this user has already used returns the **original** result with `200 OK`, `"replayed": true` and the header `Idempotent-Replayed: true`, and moves no money. Reusing a key for a different amount returns `422 idempotency_key_reused`.

The ledger header, both ledger legs (gateway debit, wallet credit), the balance change and the audit row are written in one database transaction, so a failure at any step leaves nothing behind and the same key can be retried.

### QR payments

The payer's phone shows a QR. The stall scans it, checks what it pays, then redeems it. Each QR pays for one thing, once, and expires after `QR_TTL_SECONDS` (default 120).

**1. Payer creates a QR** (student or club):

```http
POST /api/qr
Authorization: Bearer <token>
Content-Type: application/json

{ "kind": "wallet_payment", "amountPaise": 12000 }
```

- `kind: "wallet_payment"` pays `amountPaise` (₹1 to ₹5,000) from the wallet. It is refused up front if the balance can't cover it.
- `kind: "coupon"` with `couponId` spends one of the payer's active coupons, for its full value.
- `vendorId` (optional) means only that stall can redeem the QR. A coupon bought for one stall always gives a QR bound to that stall.

Response `201 Created`. Draw `payload` as the QR image on the client.

```json
{
  "id": "…", "kind": "wallet_payment", "amountPaise": 12000, "coupon": null, "vendorId": null,
  "createdAt": "…", "expiresAt": "…", "ttlSeconds": 120,
  "payload": "KLD1.q8Zr0bXJ2mVn4kT1sYc7aw.1798227346.Xb1…43 chars…"
}
```

**2. Stall verifies it** (vendor): `POST /api/qr/verify` with `{ "payload": "KLD1…" }` returns the amount, the payer's name and the coupon (if any). Nothing is used up.

**3. Stall redeems it** (vendor): `POST /api/qr/redeem` with the same body. It returns `201` with the ledger transaction id and the stall's new balance. If the same stall sends it again (for example after losing the response), it gets the original result with `200`, `"replayed": true` and `Idempotent-Replayed: true`, and no money moves.

The payer can poll `GET /api/qr/:id` to see when the QR has been paid.

| Error | When |
| --- | --- |
| `400 qr_invalid` | Not a Kaleido QR: forged, edited, truncated, signed with another key, or never issued |
| `409 qr_already_used` | Someone already redeemed it |
| `410 qr_expired` | Past its expiry |
| `403 qr_wrong_vendor` | It was made for a different stall |
| `409 insufficient_funds` / `wallet_frozen` / `holder_inactive` | The payer can't pay right now. The QR is **not** used up and still works once fixed |
| `409 coupon_not_active` | The coupon was already spent (for example through another QR), voided or expired |

**What is inside the QR:** `KLD1.<nonce>.<expiry>.<signature>`, about 80 characters.
- The nonce is 16 random bytes.
- The expiry is in unix seconds.
- The signature is HMAC-SHA256 over the rest, with `QR_SECRET`. In development, when `QR_SECRET` is unset, a separate key is derived from `JWT_SECRET`.
- The database stores only `sha256(nonce)`. Neither a forged QR nor a copy of the `qr_tokens` table can produce a payable QR.
- Expiry and single use are decided by the database, on its own clock.

**How redemption is atomic:** one database transaction does all of the following:

1. Claims the QR with a single conditional update: `UPDATE qr_tokens SET used_at = now() … WHERE nonce_hash = $1 AND used_at IS NULL AND expires_at > now()`, which also checks the stall and that the payer is active.
2. Writes the ledger transaction. For a coupon it also flips the coupon to `redeemed`.
3. Posts both legs:
   - wallet payment: payer → stall;
   - coupon: `COUPON_FLOAT` → stall.
4. Writes the audit row.

If two stalls scan the same QR at the same moment, the second update waits for the first and then matches nothing. If the payment fails, for example because the balance is too low, the claim rolls back with it.

## Race test

`npm run test:race` checks that the money rules still hold when many requests arrive at once. Postgres must be running; the API does not need to be. The script starts the API inside its own process on a free port and sends real HTTP requests to it.

| Scenario | What it fires | What it asserts |
| --- | --- | --- |
| One QR, many stalls | 20 different stalls redeem the same QR at the same moment | Exactly one `201` and 19 `409 qr_already_used`. One ledger transaction. The payer is debited once and only the winning stall is credited |
| One QR, one stall | The same stall sends the same QR 20 times at once | Exactly one `201` and 19 `200` replays, all naming the same transaction. Money moves once |
| Low balance | 20 payments of ₹10, each with its own QR, against a ₹50 balance | Exactly 5 succeed and 15 get `409 insufficient_funds`. The balance never goes below zero at any point, checked against `balance_after` on every ledger entry. The balance equals the ledger sum, and the refused QRs stay unused |

Each scenario runs 5 rounds by default, because a race that is lost only sometimes is still a bug. For more rounds, set `RACE_ROUNDS`, for example `RACE_ROUNDS=50 npm run test:race`. Any unexpected response, such as a `500`, shows up in the failure diff.

The test has been checked against deliberately broken code:
- With the single-use check removed from both the code and the database, one QR was redeemed 4 times, and the test failed.
- With the `wallet_no_overdraft` constraint dropped, all 20 payments went through against ₹50, and the test failed.

The script creates its own accounts, with emails ending in `@race.kaleido.test`, in the database named by `DATABASE_URL`. `npm run db:reset` removes them. It refuses to run when `NODE_ENV=production`.

## How the data stays correct

The rules that protect money and rooms are enforced inside PostgreSQL ([`server/db/schema.sql`](server/db/schema.sql)), so no bug in a route and no race between two requests can break them.

**Wallets and the ledger**
- A wallet balance changes only when a row is inserted into `ledger_entries`. A trigger applies the amount to the wallet. A direct `UPDATE` of a balance is rejected.
- Double-entry bookkeeping: every ledger transaction must have at least two legs that sum to zero, checked when the transaction commits.
- `CHECK (balance >= 0)` on user wallets. The balance update locks the wallet row, so two payments racing for the same money run one after the other and the second is rejected (no double spend).
- Every ledger transaction must carry an idempotency key, unique per user (`UNIQUE (initiated_by, idempotency_key)`). A payment retried after a network drop, or a double tap, cannot post twice. When identical requests arrive together, the second waits on the unique index until the first commits, then returns the first one's result.
- The ledger is append-only: `UPDATE`, `DELETE` and `TRUNCATE` are blocked by triggers.

**Payment QRs and coupons**
- A QR is checked against its HMAC signature before the database is asked anything. The signing key never reaches the database, which stores only a hash of each QR's nonce.
- Redeeming marks the QR used in the same transaction that moves the money. Either both happen or neither does, and two simultaneous scans cannot both succeed.
- Triggers on `qr_tokens` enforce the following, whatever code runs against the table:
  - a used QR can never be unused;
  - its amount, holder and expiry can't be edited;
  - it can't be marked used after expiry, by a non-vendor, or by a stall other than the one it was made for;
  - rows can't be deleted.
- A QR can live at most 15 minutes (`CHECK` constraint).
- Every redemption, and every rejected one (forged, reused, expired, unpaid), is written to the audit log. The audit log never contains the QR text.
- A coupon is spent by a conditional update (`WHERE status = 'active'`), so even two valid QRs for one coupon can't both spend it. A redeemed or voided coupon can never become active again, and its value and code cannot be edited.

**Bookings**
- An exclusion constraint makes two *approved* bookings for the same room with overlapping times impossible, even if two admins approve at the same instant. Competing *pending* requests are allowed, so clubs can ask for the same slot and an admin picks one.

**Passes and check-ins**
- One active pass per holder per event.
- Each scan carries a `client_scan_id` created on the scanning device, so scans queued offline and replayed later are not counted twice. The check-in log is append-only.

**Accounts and sessions**
- Passwords are hashed with scrypt on Node's worker thread pool, so a burst of logins doesn't block other requests.
- JWTs are HS256 with the algorithm pinned, plus issuer and audience checks. The user's role is read from the database on every request, not trusted from the token.
- `token_version` revokes every outstanding token for a user at once (`/api/auth/logout-all`). Deactivating a user locks them out on their next request.
- Failed logins are rate-limited per IP *and* email, so one shared campus IP doesn't lock everyone out. An unknown email takes as long to reject as a wrong password.
- Sign-ins, failed sign-ins and session revocations are written to an append-only `audit_log`, which later phases extend to bookings, payments and check-ins.

## Database tables

`roles`, `users`, `wallets`, `ledger_transactions`, `ledger_entries`, `coupons`, `qr_tokens`, `rooms`, `bookings`, `guests`, `passes`, `check_ins`, `audit_log`. Money is always stored as integer paise (₹1 = 100 paise).
