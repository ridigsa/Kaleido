# Kaleido

One platform to run a campus fest. Rooms and auditoriums, wallets and coupons, events with registration, passes and gate check-ins, and a live admin view, for students, visitors, clubs and departments, vendors and admins.

Built on the PERN stack: **PostgreSQL**, **Express**, **React** (Vite) and **Node.js**.

## Status

| Phase | What it covers | State |
| --- | --- | --- |
| 1. Foundation | Database schema, JWT login, role-based access, seed data | Done |
| 2. Wallet top-up | Mock payment top-up through the ledger, with idempotency keys | Done |
| 3. QR payments | Signed, expiring, single-use QRs that vendors verify and redeem | Done |
| 4. Rooms and bookings | Room search, booking requests, admin approval, no double booking | Done |
| 5. Accounts | Visitor accounts, departments as organisers, password change required at first sign-in | Done |
| 6. Events (API) | Events in approved room bookings, slot registration with seat limits, signed passes, gate check-in, footfall | Done |
| 7. Event pages | Event list and page, my schedule with pass QR, room bookings, organiser forms, footfall, gate screen | Done |
| 8. Wallet and admin pages | Top-up and QR payment screens, vendor scanner, admin dashboard | In progress: wallet page done |

## Quick start

Prerequisites: Node.js 22.9 or newer, npm, and Docker Desktop (for Postgres).

```bash
# 1. Install dependencies for the server and the client
npm install

# 2. Create the server config (then put a long random value in JWT_SECRET)
cp server/.env.example server/.env

# 3. Start Postgres and build the database from the migrations
npm run db:up
npm run db:migrate

# 4. Create the demo accounts
npm run seed

# 5. Run the API (http://localhost:4000) and the web app (http://localhost:5173)
npm run dev
```

Open http://localhost:5173 and use one of the demo account buttons.

To wipe the database and start clean at any time: `npm run db:reset` (drops all data, re-applies every migration, re-seeds).

### Demo accounts

Every account uses the password set in `SEED_PASSWORD` in `server/.env` (default `Kaleido@2026`).

| Role | Email |
| --- | --- |
| Student / attendee | `student@kaleido.test` |
| Visitor (must change the password at first sign-in) | `visitor@kaleido.test` |
| Club / organiser (Dramatics Club) | `club@kaleido.test` |
| Department / organiser (Department of Computer Science) | `department@kaleido.test` |
| Vendor / stall | `vendor@kaleido.test` |
| Admin | `admin@kaleido.test` |
| Coupon desk (DoSM, the Department of Sponsorship and Marketing) | `dosm@kaleido.test` |

Visitors are people from outside who paid for fest entry. Another student body registers them and hands out their first password, so the platform has no sign-up page. Each visitor account starts with `must_change_password` on, and the API refuses everything except `/api/auth/me`, `/api/auth/change-password` and `/api/auth/logout-all` until a new password is chosen. Running `npm run seed` again resets the demo visitor to that state.

The seed also creates the 65 campus rooms that can be booked:

| Rooms | Kind | Capacity |
| --- | --- | --- |
| F101–F109, F201–F208, G101–G109, G201–G209, I111–I114, I210–I213, J114, J115, J119–J121, J211, J214, J217–J220 | classroom | 60 |
| Auditorium | auditorium | 800 |
| Auditorium Foyer | other | 200 |
| OAT | open air | 1,500 |
| OAT Stage, Library Lawns Stage | open air | 500 |
| Music Room, Art Room, ELAS Room, Photog Room, Dramatics Room, Dance Room | other | 40 |

The capacities are placeholders by type until the real numbers are known. An admin can correct any room with `PATCH /api/rooms/:id`.

## Scripts

Run from the repository root.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with auto-reload and the Vite dev server, side by side |
| `npm run db:up` / `db:down` | Start / stop the Postgres container |
| `npm run db:migrate` | Apply any migrations not yet applied (see "Changing the database") |
| `npm run db:reset` | Drop everything, re-apply every migration, re-seed (dev only) |
| `npm run seed` | Create or reset the demo accounts and rooms, and add three demo events dated from today (safe to re-run; events that already exist are left alone) |
| `npm test` | Run the server tests, then the client tests |
| `npm run test:server` | Every server test below, plus the migration, first-login password and events tests (`server/src/modules/events/*.test.js`), one file after another, against the real database |
| `npm run test:client` | The page tests (Vitest and Testing Library, with `fetch` replaced by a fake API in `client/src/test/fake-api.jsx`) |
| `npm run test:race` | Fire parallel redeems, payments and approvals at the API and check that nothing is spent or booked twice (see below) |
| `npm run test:overlap` | Two admins approve two overlapping bookings at the same moment; exactly one may win (see below) |
| `npm run lint` | ESLint and a Prettier check over `server/` (both must pass) |
| `npm run format` | Rewrite `server/` in the Prettier style |
| `npm run build` | Production build of the client into `client/dist` |

## Project layout

```
docker-compose.yml        Postgres 17 for local development
docs/ARCHITECTURE.md      Diagrams (system, data, flows) and the reasons behind each design choice
docs/psql-booking-demo.md Walkthrough: watch the overlap rule work by hand in psql
server/
  db/migrations/          Numbered SQL migrations: tables, constraints, triggers
  scripts/seed.js         Demo users (one per role) and the campus rooms
  scripts/migrate.js      Applies pending migrations; refuses if applied ones changed
  scripts/db-reset.js     Drop, re-apply every migration, re-seed
  test/race.test.js       Concurrency test: parallel redeems, debits and approvals
  test/booking-overlap.test.js  Two admins approving overlapping bookings at once
  test/migrate.test.js    Migration runner: order, checksums, rollback, locking
  test/transaction-retry.test.js  withTransaction retries 40001 and 40P01
  test/request-logging.test.js    Request ids, the request and error logs, no secrets in them
  test/health-and-shutdown.test.js  /health, /ready and the graceful shutdown
  test/support.js         Shared test setup: in-process API, test users and rooms
  src/
    index.js              Starts the HTTP server; drains and closes it on SIGTERM
    app.js                Express app: middleware and routes
    config.js             Reads and checks environment variables
    db.js                 Postgres pool, withTransaction (with retries), database ping
    auth/                 Password hashing, JWT, role/permission matrix
    middleware/           Request id, request log, authenticate, requireRole, requirePermission, errors
    routes/               health (/health, /ready), auth (login, me, logout-all), admin, wallet (top-up, balance, history), qr, rooms, bookings
    services/             Business logic that spans tables (top-up, QR payments, rooms, bookings)
    lib/ledger.js         Posts ledger legs in deadlock-safe order
    lib/qr.js             Signs and checks the text inside payment QRs
    lib/validation.js     Shared input rules (date-times must carry a time zone)
    lib/logger.js         JSON logger (pino) with secret keys redacted
    lib/request-context.js  The current request's id and logger (AsyncLocalStorage)
    lib/shutdown.js       Graceful shutdown: stop accepting, drain, close the pool
    modules/events/       Events, slots, registrations, passes, check-ins, footfall:
                          routes -> controller -> service -> repository, with its tests
client/
  vite.config.js          Dev proxy for /api, and the Vitest setup
  src/main.jsx            Mounts the app with the router, query cache and auth
  src/App.jsx             Routes; organiser pages load only when first opened
  src/api.js              fetch wrapper: attaches the token, turns error bodies into ApiError
  src/query-client.js     TanStack Query cache: retries only network and server errors
  src/auth.jsx            Auth context: sign in, sign out, current user, permissions
  src/format.js           Rupees, and dates and times on the campus clock (IST)
  src/theme.js            Light or dark: the system setting until switched, kept in the browser
  src/styles.css          Colour tokens for both themes, then the styles for every screen
  src/components/         Layout (side panel, top bar), page header, cards and stat cards,
                          icons, loading/empty/error states, form fields, poster,
                          event and slot fields, footfall tables, camera scanner
  public/maps/            The two campus maps, as JPEGs made from the Journalism Club PDFs
  src/pages/              One file per screen (see "Web app" below), tests beside them
  src/test/               Fake API, fixtures and test setup
```

## Roles and permissions

Every route checks the caller's role on the server. The full matrix lives in [`server/src/auth/permissions.js`](server/src/auth/permissions.js). Clubs and departments share the **Club** role, since they do the same things; `users.org_type` (`club` or `department`) records which one an organiser is. Clubs and departments have no wallet: the students' union funds them outside the app. DoSM, the Department of Sponsorship and Marketing, has its own **Coupon desk** role: it is the only body that issues coupons.

| Permission | Student | Visitor | Club | Vendor | Admin | DoSM |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| Use wallet, see own history | ✓ | ✓ | | ✓ | | |
| Top up wallet | ✓ | ✓ | | | | |
| Order coupons from the wallet, collect them at the DoSM desk | ✓ | ✓ | | | | |
| Show a QR to pay (from the wallet or with a coupon) | ✓ | ✓ | | | | |
| Verify and redeem payment QRs at a stall | | | | ✓ | | |
| Set out coupon offers, show the desk QR, see collections | | | | | | ✓ |
| View rooms and availability | ✓ | | ✓ | ✓ | ✓ | |
| Request events, and room bookings for the approved ones | | | ✓ | | | |
| See and cancel bookings (clubs: their own; admins: all) | | | ✓ | | ✓ | |
| Approve / reject bookings, manage rooms | | | | | ✓ | |
| Approve / reject event requests | | | | | ✓ | |
| Browse events, open event pages and posters | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Register for event slots, see my schedule and passes | ✓ | ✓ | | | | |
| Edit events and posters; once approved, add slots and see footfall (clubs: their own; admins: all) | | | ✓ | | ✓ | |
| Revoke and reissue passes; check people in (clubs: at their own events; admins: all) | | | ✓ | | ✓ | |
| Dashboard, users, audit log | | | | | ✓ | |

## Web app

A side panel on the left lists the pages for the kind of account signed in, in the order set in `client/src/components/Layout.jsx`. The panel also hides any page the role lacks the permission for. The server checks every request again, so the panel is a convenience, not the guard. On phones the panel becomes a tab bar along the bottom, with shorter names for the long ones (Schedule, Map, Desk, Requests), and Log out moves to the Profile page. A student's seven tabs fit on a 375 px phone with slightly smaller words.

| Account | Side panel |
| --- | --- |
| Student | Events, My schedule, My QR, Wallet, Coupons, Campus map, Profile |
| Visitor | Events, My passes, Coupons, Transactions, Campus map, Profile |
| Club or department | My events, Event requests, Gate check-in, Events, Profile |
| Vendor | Wallet, Events, Profile |
| Coupon desk (DoSM) | Coupon desk, Events, Profile |
| Admin | Bookings, Manage events, Gate check-in, Users, Events, Profile |

The top bar shows today's date on the campus clock, a dark-mode switch and the signed-in person, which links to Profile. Dark mode follows the system setting until it is switched; the choice is kept in the browser. The look comes from five greens (`#0F2A1D`, `#375534`, `#6B9071`, `#AEC3B0`, `#E3EED4`) on an ombre background, set as colour tokens at the top of `client/src/styles.css`.

| Page | Path | Who | What it does |
| --- | --- | --- | --- |
| Events | `/events` | Everyone | Search, chips for each fest day still to come and for the kind (headliners, clubs, departments), and a switch to group by club. Headliners (a slot in the main auditorium or on the library lawn) get their own row first. Each tile shows seats left, Filling fast or Full. A click opens the event in a drawer to register; the filters and the open event are kept in the URL |
| Event page | `/events/:id` | Everyone | Poster, slots and seats left; attendees register for a slot. For a paid event the fee is shown as paid from the wallet, and Register asks once more ("Pay ₹150 and register") before any money moves; too little balance links to the wallet. Organisers see registered/capacity and the 95% warning |
| My schedule | `/schedule` | Students, visitors | A timeline for each fest day from 09:00 to 02:00 (a slot after midnight sits with the evening before), the next event with an Open pass button, and every registration with its pass: Ready, Used, Ended or Cancelled. A pass opens full screen as a QR with its typed code. Registrations can't be cancelled |
| My events / Manage events | `/manage` | Clubs, admins | Live now, seats filled and registrations across the club's events. Each event is a tile with its poster, date, room and where it is: Waiting for approval, Not approved, Draft (approved, no slots), Published, Live or Done. Picking a tile opens it below (`?event=` in the URL): description, poster upload, a table of slots (time, room, capacity, registered, Edit, Remove) with Add a slot, and beside it each slot's check-ins against registrations with the 95% full notes. A Mine / All clubs switch shows every club's upcoming events, read-only. Admins see the requests waiting for them first, then every upcoming event, and manage any of them the same way |
| Event requests | `/requests` | Clubs | Pending, approved and rejected counts; a form to request an event (name, type, details, fee, student passes, an optional preferred day and time, and an optional poster, uploaded once the request is in); how it works (apply, an admin approves, book a room); each request with its date and status, the admin's note on a rejection and Book a room once approved; the room bookings still to come. `/manage/new` opens it too |
| Manage event | `/manage/:id` | Clubs, admins | Where the request stands: an admin approves it here, or turns it down with a note the club then sees. Edit details and upload a poster; once approved, book a room, add, move or remove slots, and see footfall by slot and by hour. The fee is fixed once approved |
| Gate | `/gate` | Clubs, admins | Check people in by camera or typed code; look up a pass to cancel it or issue a new QR |
| Room bookings | `/bookings` | Clubs, admins | Clubs see and cancel their requests (linked from Event requests); admins approve or reject pending ones |
| Request a room | `/bookings/new` | Clubs | Pick one of your approved events, a time (an event's preferred time fills in) and a headcount, see the free rooms, send a request |
| My QR (visitors: My passes) | `/qr` | Students, visitors | Pay a stall: pick an amount (₹1 to ₹5,000), make a one-time QR and show it; it counts down its two minutes and turns to Used (with the stall's name) or Expired on its own, and the balance updates once a stall scans it. The next pass large, with its backup code, and every pass with its state; a pass opens full screen. Too little balance links to the wallet |
| Wallet (visitors: Transactions) | `/wallet` | Students, visitors, vendors | Balance, money spent and number of top-ups (a stall sees money received instead). Top up by ₹100, ₹200, ₹500, ₹1,000 or any whole amount from ₹10 to ₹5,000; a retry after a failed attempt reuses its idempotency key, so the money can't be added twice. Spending by category (merch, workshops, coupons) and the full history: filter by top-ups, payments or coupons, search by place, signed amounts, older lines on demand |
| Coupons | `/coupons` | Students, visitors | Active coupons, used ones and what the active ones are worth. Orders waiting at the DoSM desk come first, each with a Collect button that opens the camera to scan the desk screen's QR; any other QR in view is ignored. If the camera won't work, the six-character code under the desk QR can be typed instead. Each active coupon shows its value, last day and code, and Show QR makes a one-time QR to spend it at a stall, which turns Used on its own. Order from the open offers: a click asks to confirm the price, then pays from the wallet, and a retry reuses its idempotency key. Too little balance links to the wallet. Used and expired coupons are listed last. No refunds |
| Coupon desk | `/desk` | DoSM | The desk QR, large, renewed every 20 seconds (each lasts 30) with a countdown, and under it a six-character code to type for a phone whose camera won't work; what was handed over in the last 12 hours with the buyer's first name, refreshed every 5 seconds; each offer with its waiting and collected counts, a button to close or reopen it, and a form for a new one (name, ₹10 to ₹2,000, order-by date and time on the campus clock). Closed and ended offers fold away under their own heading |
| Campus map | `/map` | Everyone | The campus and academic-block maps drawn by the Journalism Club, each with a full-size link |
| Profile | `/profile` | Everyone | Name, email and club or department; for students and guests, who sees what of them (a stall: first name, amount and time; the DoSM desk: first name; an event's organisers at the gate: full name); change password; log out, or sign out on every device; what the role can do. `/account` opens it too |
| Users | `/users` | Admins | Every account with its role, wallet balance and last sign-in, and counts of students and guests |

Every screen has a loading, an empty and an error state. An error shows the server's message and its `code`, plus the request ID when the server sends one, so a failure can be found in the server log.

### Try the event flow

After `npm run seed`, three approved demo events are listed. Open Mic Evening starts within the hour, and check-in opens 3 hours before a slot, so its gate is open straight away.

1. Sign in as the student, open Open Mic Evening and register. On My schedule, Up next has an Open pass button that shows the pass QR and its code.
2. In another browser (or a private window), sign in as the club and open **Gate**. Name the gate, then type the student's code. The card turns green: "Admitted".
3. Type the same code again. The card turns red and says when and at which gate the pass was already used.
4. Under "Look up a pass", find the code and issue a new QR. The old code now gives "No such pass", and the student's schedule shows the new one.
5. Open **My events** and pick Open Mic Evening to see the check-in beside its slots; **Hour by hour** opens the full footfall tables.

The camera needs a secure page: `localhost` in development, or HTTPS when deployed. Without it the gate screen says so, and typed codes still work.

### Try the approval flow

The seed also adds two requests from the club: Robotics Showcase waits for approval, and Midnight Bonfire Jam was turned down with a note.

1. Sign in as the club and open **Event requests**. Give it a name, a type, a fee and a preferred day, and send it. It joins Your requests as Waiting for approval, and the Pending count goes up.
2. Sign in as the admin and open **Manage events**. The request is under Waiting for approval. Open it and press **Approve event**, or type a note and press **Turn it down**.
3. Back as the club, on **Event requests** the request now says Approved: **Book a room** opens the room request for it, starting from the preferred time. Once the admin approves the room under **Bookings**, pick the event on **My events** and add its slots.

### Try the coupon flow

1. Sign in as the student (top up on **Wallet** if the balance is low), open **Coupons** and order the Snack coupon. It shows under "Waiting at the DoSM desk".
2. On another screen, sign in as DoSM. **Coupon desk** shows the desk QR.
3. On the student's phone, press **Collect** and point the camera at the desk QR, or type the code shown under it. The coupon moves to Active coupons, and the desk lists the handover with the student's first name.
4. Press **Show QR** on the coupon. A stall spends it through the QR payment API (see [QR payments](#qr-payments)).

The camera needs a secure page, as above. If it is refused or broken, the dialog says so and points to the typed code, which works the same way.

## API (so far)

All responses are JSON. Errors look like `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`, with `details` added for invalid input. Every response carries an `X-Request-Id` header with the same id (see "Request ids, logs and shutdown").

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | anyone | Liveness: the process is up. Never touches the database |
| `GET` | `/ready` | anyone | Readiness: `200 { status: "ready" }` if the database answers within 2 s, else `503 not_ready` |
| `GET` | `/api/health` | anyone | API and database are up (kept for existing callers) |
| `POST` | `/api/auth/login` | anyone | `{ email, password }` → `{ token, user, permissions }` |
| `GET` | `/api/auth/me` | signed in | Current user (including `mustChangePassword`, a student's `studentId` and a club's `facultyAdviser`) and their permissions. There is no endpoint to change these details |
| `POST` | `/api/auth/change-password` | signed in | `{ currentPassword, newPassword }` → `{ token, user, permissions }`. Signs out every other device |
| `POST` | `/api/auth/logout-all` | signed in | Revoke every token for this user on every device |
| `GET` | `/api/admin/users` | admin | All users with wallet balances |
| `GET` | `/api/wallet` | student, visitor, vendor | Own balance, spending by category (merch, workshops, coupons), money received and number of top-ups |
| `GET` | `/api/wallet/transactions` | student, visitor, vendor | Own history, newest first: `?filter=all\|topups\|payments\|coupons&q=&before=&limit=`. Each line is signed (+ in, − out) and names the other side: a stall or club by its name, a person by first name only |
| `POST` | `/api/wallet/topup` | student, visitor | Load money from the mock gateway (see below) |
| `POST` | `/api/qr` | student, visitor | Create a single-use payment QR (see below) |
| `GET` | `/api/qr/:id` | the QR's holder | Is my QR still active, used (and where) or expired? |
| `POST` | `/api/qr/verify` | vendor | Check a scanned QR and see what it pays, without using it |
| `POST` | `/api/qr/redeem` | vendor | Redeem a scanned QR: money moves and the QR is used up |
| `GET` | `/api/coupons` | student, visitor | Own orders still waiting at the DoSM desk, and own coupons (active, redeemed with the stall's name, or expired) |
| `GET` | `/api/coupons/offers` | student, visitor | The coupons on offer now |
| `POST` | `/api/coupons/orders` | student, visitor | `{ offerId }` with an `Idempotency-Key` header. Pays from the wallet; `201` with the order and new balance, `200` with `replayed: true` on a retry (see Coupons below) |
| `POST` | `/api/coupons/orders/:id/collect` | the order's buyer | `{ payload }`: the desk QR the phone scanned, or `{ code }`: the code typed from under it (one of the two). Makes the coupon; a second scan gets `200` and the same order |
| `GET` | `/api/coupons/desk/qr` | DoSM | The desk's current QR and typed code: `{ payload, expiresAt, ttlSeconds, code, codeChangesAt }`. The QR is valid 30 seconds; the code changes every minute |
| `GET` | `/api/coupons/desk/collections` | DoSM | What this desk handed over in the last 12 hours: coupon, value, time and the buyer's first name |
| `GET` / `POST` | `/api/coupons/desk/offers` | DoSM | Every offer with waiting and collected counts / a new offer `{ label, valuePaise, validUntil }` (₹10 to ₹2,000) |
| `PATCH` | `/api/coupons/desk/offers/:id` | DoSM | `{ isOpen }`: stop or restart orders. Paid orders are kept |
| `GET` | `/api/rooms` | signed in | Rooms, smallest first. Add `startsAt` and `endsAt` to see which are free, and `minCapacity` to filter |
| `GET` | `/api/rooms/:id/schedule` | signed in | A room's approved bookings (`from`, `to`; default the next 7 days) |
| `POST` | `/api/rooms` | admin | Add a room |
| `PATCH` | `/api/rooms/:id` | admin | Change a room, or close it with `isActive: false` |
| `POST` | `/api/bookings` | club | Request a room for one of your approved events (see below) |
| `GET` | `/api/bookings` | club, admin | Bookings, filtered by `status`, `roomId`, `eventId`, `from`, `to`. Clubs see only their own. Each names its `event` |
| `GET` | `/api/bookings/:id` | club, admin | One booking, with its review and cancellation |
| `POST` | `/api/bookings/:id/approve` | admin | Approve a pending request (`{ note? }`) |
| `POST` | `/api/bookings/:id/reject` | admin | Reject a pending request (`{ note }`, required) |
| `POST` | `/api/bookings/:id/cancel` | club (own), admin | Withdraw a pending or approved booking before it starts (`{ reason? }`) |
| `GET` | `/api/events` | signed in | Events with a slot still to come. `q` (title or host name), `from`, `to`, `show=headliners\|clubs\|departments`, `sort=asc\|desc`, `page`, `pageSize`; organisers add `mine=true` for their own, requests included, and `review=pending\|approved\|rejected` to pick by status; an admin asking `review=pending` without `mine` gets every club's requests, the queue to approve. Only approved events are listed for anyone else. Each event says if it is a `headliner`, its `seatsLeft` in slots still to come, `fillingFast` (a slot at least 80% taken but not full) and `liveNow` (a slot running right now); the host and admins also see its `review` and `seats` (`registered` and `capacity` over all its slots, past ones too) |
| `GET` | `/api/events/days` | signed in | Fest days still to come that have events, with how many each has (two weeks at most) |
| `POST` | `/api/events` | club, admin | Request an event (see below). It waits for an admin; one an admin creates is approved at once |
| `POST` | `/api/events/:id/review` | admin | Approve or reject a request: `{ decision: "approve" \| "reject", note }`, the note needed to reject. Final |
| `GET` | `/api/events/schedule` | student, visitor | My registrations in time order, with pass QRs and when each pass was last checked in (`lastCheckedInAt`) |
| `GET` | `/api/events/:id` | signed in | The event page: details, type, fee, slots. A request still waiting, or turned down, is shown only to its host and admins, who also see its `review` (status, note), seat counts and the 95% warning |
| `PATCH` | `/api/events/:id` | host, admin | Change `title`, `eventType`, `preferredStartsAt`, `details`, `feePaise`, `studentPasses`. The fee is fixed once an admin approves the event, and student passes once anyone registers |
| `GET` / `PUT` | `/api/events/:id/poster` | signed in / host, admin | The poster image; upload the raw JPEG, PNG or WebP (up to 1 MB) with its `Content-Type` |
| `POST` | `/api/events/:id/slots` | host, admin | Add a slot `{ bookingId, startsAt, endsAt }` to an approved event, in an approved booking made for it |
| `PATCH` | `/api/events/:id/slots/:slotId` | host, admin | Move a slot to another booking (`{ bookingId }`) or change its time |
| `DELETE` | `/api/events/:id/slots/:slotId` | host, admin | Remove a slot nobody has registered for |
| `POST` | `/api/events/:id/slots/:slotId/register` | student, visitor | Register; for a paid event the fee comes out of the wallet in the same transaction. The response carries `feePaise` and the pass QR when there is one |
| `GET` | `/api/events/:id/footfall` | host, admin | Footfall per slot and per hour |
| `GET` | `/api/passes/:id` | the holder | My pass with its QR token |
| `GET` | `/api/passes/lookup?code=` | host, admin | Find a pass by the code under its QR |
| `POST` | `/api/passes/:id/revoke` | host, admin | Revoke for good (`{ reason }`) |
| `POST` | `/api/passes/:id/reissue` | host, admin | New QR and code; the old ones stop working |
| `POST` | `/api/check-ins` | host, admin | Check in a scanned QR (`{ token, gate }`) |
| `POST` | `/api/check-ins/by-code` | host, admin | Check in by typed code (`{ code, gate }`) |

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

**2. Stall verifies it** (vendor): `POST /api/qr/verify` with `{ "payload": "KLD1…" }` returns the amount, the payer's first name (`holder: { firstName }`) and the coupon (if any). Nothing is used up. A stall never sees a payer's full name, email, balance or account id: the redeem answer, its replay and the stall's history carry the first name only.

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

### Coupons

Only DoSM issues coupons. It sets out offers (for example a ₹100 food court coupon), and students and guests order them in the app:

1. **Order** (`POST /api/coupons/orders`): the value moves from the buyer's wallet to `COUPON_FLOAT` at once, in one transaction with the order and its audit row. The order is `ordered`. The `Idempotency-Key` works as for a top-up: a retry returns the first order, and a key reused for another offer gets `422 idempotency_key_reused`. Too little balance is `409 insufficient_funds`; a closed or past offer is `409 offer_closed`.
2. **Collect at the desk**: the DoSM screen shows a QR (`KLC1.<desk>.<expiry>.<signature>`) that changes every 30 seconds. The buyer's phone scans it and sends it with `POST /api/coupons/orders/:id/collect`. The server checks the signature (its own key, so a payment QR can't pass), the expiry and that the desk account is still active, then locks the order, makes the coupon and marks the order `collected`, all in one transaction. A photo of the desk QR sent to someone elsewhere has expired by the time it arrives.

   **Camera not working:** under the QR the screen shows a six-character code (Crockford base 32, so no I, L, O or U) that changes every minute, signed with the desk QR's key. The buyer types it and the app sends `{ code }` instead of `{ payload }`. Case, spaces and dashes don't matter, and O reads as 0, I and L as 1. The code just replaced still works until the next change, so one read as it changes goes through. There are about a billion codes, and an account gets 30 tries a minute, so guessing is hopeless.
3. **Spend**: the coupon is now like any other: `POST /api/qr` with `kind: "coupon"` at a stall.

| Error | Meaning |
| --- | --- |
| `400 desk_qr_invalid` | Not a desk QR, edited, or the desk account was switched off |
| `409 desk_qr_expired` | The QR on the desk screen has changed since; scan it again |
| `400 desk_code_wrong` | The typed code matches no working desk's current or last code: a typo, an old code, or a desk switched off |
| `404 order_not_found` | No such order of yours |

Rejected desk QRs and codes are written to the audit log, with whether they were scanned or typed. There are no refunds: an order that is never collected keeps its money in `COUPON_FLOAT`.

### Rooms and bookings

A club asks for a room for one of its approved events, an admin approves or rejects the request, and the database makes sure no two approved bookings overlap.

**1. Club requests a room:**

```http
POST /api/bookings
Authorization: Bearer <token>
Content-Type: application/json

{
  "eventId": "…",
  "roomId": "…",
  "title": "Annual play rehearsal",
  "purpose": "Full dress rehearsal with lights and sound",
  "startsAt": "2027-02-14T16:00:00+05:30",
  "endsAt": "2027-02-14T19:00:00+05:30",
  "expectedHeadcount": 120,
  "requirements": ["projector", "2 wireless mics", "40 extra chairs"]
}
```

- **Times** are ISO 8601 and must include a time zone (`+05:30` or `Z`). A time without one is refused rather than guessed. The slot must be in the future and last from 15 minutes to 12 hours.
- **Headcount** can't exceed the room's capacity.
- **Requirements** are free text, one need per item, up to 20. Repeats are dropped, ignoring case.
- **Event:** one of the club's own events that an admin has approved. A room can't be booked for a request still waiting, or one turned down.
- **Title** is optional and defaults to the event's name.

The response is `201` with the booking in `pending`. If an approved booking already covers part of the slot, the request is refused at once with `409 slot_taken` and the booking in the way. Several clubs *can* have pending requests for the same slot: an admin picks one.

**2. Admin approves or rejects it:** `POST /api/bookings/:id/approve`, or `/reject` with a reason the club will see.

**3. Club (or admin) can cancel it** before it starts. Cancelling an approved booking frees the slot, so a competing request can then be approved.

The status only moves forward: `pending` → `approved`, `rejected` or `cancelled`, and `approved` → `cancelled`. A database trigger enforces this, as well as: only an admin can approve or reject, and a booking's room, time and requester never change (a different slot is a new request).

| Error | When |
| --- | --- |
| `409 slot_taken` | (request) An approved booking already covers part of this slot |
| `409 booking_conflict` | (approve) Another approved booking holds part of this slot. `details.conflictsWith` says which |
| `409 booking_not_pending` / `booking_not_cancellable` | It was already reviewed or cancelled |
| `409 booking_started` | Too late to approve or cancel |
| `409 room_inactive` | The room is closed for booking |
| `409 event_not_approved` / `403 not_event_host` | The event isn't approved (yet), or isn't the club's own |
| `422 over_capacity` / `booking_in_past` | Headcount above capacity, or a slot that has already begun |

**How overlaps are prevented.** This constraint on the `bookings` table does it:

```sql
CONSTRAINT booking_no_overlap EXCLUDE USING gist (room_id WITH =, slot WITH &&)
  WHERE (status = 'approved')
```

- **What it says:** no two rows may have the same `room_id` *and* overlapping `slot`s, counting only approved bookings.
- **Why `btree_gist`:** a GiST index can answer "do these time ranges overlap" (`&&`). The `btree_gist` extension lets the same index also compare the plain `room_id` column (`=`).
- **What `slot` is:** a generated `tstzrange(starts_at, ends_at, '[)')`. The range includes its start but not its end, so a booking ending at 12:00 and one starting at 12:00 don't overlap.
- **When it applies:** the check runs when a row *becomes* approved, so pending requests are free to compete.
- **Two admins at the same instant:** if they approve overlapping requests together, the second waits for the first to commit, then fails with `409 booking_conflict`. The API makes approvals for one room take turns on a lock on the room row. Without that lock, two approvals can each add their row to the constraint's index before either checks, wait for each other, and end in a Postgres deadlock that the loser sees as a `500`. The race test caught this. The lock only turns that `500` into a clean `409`: the constraint is still what forbids the overlap.

To watch the constraint work by hand, follow the [psql walkthrough](docs/psql-booking-demo.md). It inserts overlapping requests straight into the database and shows which ones Postgres refuses, and why.

### Events, passes and check-ins

The design, with diagrams, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). In short:

- **Every event needs an admin's approval,** free or paid. A club or department requests the event; an admin approves it, or rejects it with a note the club sees. The decision is final (a club turned down sends a new request), and the fee is fixed from approval.
- **Venues come from bookings.** Once the event is approved, the club books a room for it (an admin approves that too), then adds slots inside the booking. Attendees only ever see approved events, since nothing else can have slots. To move to a bigger room: book it for the event, move the slots (`PATCH .../slots/:slotId { bookingId }`), then cancel the old booking.
- **Registering is instant.** No approval; the seat limit is the room's capacity. The same person may register for several slots and for events at the same time, but not twice for one slot.
- **Paid events take the fee from the wallet.** It moves to the `FEST_FEES` system wallet in the same transaction as the seat, so a full slot or a short balance leaves both untouched. The students' union settles `FEST_FEES` with clubs outside the app. There are no refunds, as registrations can't be cancelled. The ledger key is the slot, so one person can never pay twice for one slot, even with many tries at once.
- **Passes:** visitors always get one; students get one on paid events, and on free events only if the organiser turned `studentPasses` on.
- **Check-in** opens 3 hours before a slot and closes when it ends. A pass checks in once per event per day.

```json
POST /api/events
{
  "title": "Battle of Bands",
  "eventType": "performance",
  "preferredStartsAt": "2027-02-14T18:00:00+05:30",
  "details": "Six college bands, 20 minutes each. Entry from the OAT side gate.",
  "feePaise": 10000,
  "studentPasses": false
}

POST /api/events/<id>/review          (admin)
{ "decision": "reject", "note": "Clashes with the pro show. Try the next evening?" }

POST /api/events/<id>/slots           (once approved, in a booking made for the event)
{ "bookingId": "<approved booking>", "startsAt": "2027-02-14T18:00:00+05:30", "endsAt": "2027-02-14T20:00:00+05:30" }
```

`eventType` is one of `competition`, `workshop`, `performance`, `talk`, `exhibition` or `other`. `preferredStartsAt` is optional: the room booking sets the real times.

Errors you will see:

| Status and code | Meaning |
| --- | --- |
| `409 slot_full` | No seats left in that slot |
| `409 already_registered` | You are already registered for that slot |
| `409 insufficient_funds` / `wallet_frozen` | The wallet can't cover the entry fee. Nothing was paid and no seat was taken |
| `409 fee_not_paid` | The registration didn't carry its fee payment; try again |
| `409 registration_closed` | The slot has ended |
| `409 event_not_approved` | An admin hasn't approved the event (yet), so it can't have rooms or slots |
| `409 event_review_final` | The request was already approved or rejected |
| `409 event_fee_locked` | The fee can't change once an admin has approved the event |
| `409 booking_not_usable` | The slot isn't inside an approved booking made for this event |
| `409 slot_overlap` | Two slots in one booking overlap |
| `409 room_too_small` | More people are registered than the new room holds |
| `409 booking_has_slots` | Move the event slots out before cancelling this booking |
| `409 event_settings_locked` | Student passes can't change after registrations |
| `400 pass_invalid` | Forged, edited or unreadable QR |
| `409 pass_revoked` / `pass_superseded` / `pass_expired` | Revoked; replaced by a reissue; the slot has ended |
| `409 check_in_not_open` | Too early: check-in opens 3 hours before the slot |
| `409 already_checked_in` | Already checked in today; the message says when and at which gate |
| `403 not_your_event` | The pass is for another organiser's event |

## Race test

`npm run test:race` checks that the money and booking rules still hold when many requests arrive at once. Postgres must be running; the API does not need to be. The script starts the API inside its own process on a free port and sends real HTTP requests to it.

| Scenario | What it fires | What it asserts |
| --- | --- | --- |
| One QR, many stalls | 20 different stalls redeem the same QR at the same moment | Exactly one `201` and 19 `409 qr_already_used`. One ledger transaction. The payer is debited once and only the winning stall is credited |
| One QR, one stall | The same stall sends the same QR 20 times at once | Exactly one `201` and 19 `200` replays, all naming the same transaction. Money moves once |
| Low balance | 20 payments of ₹10, each with its own QR, against a ₹50 balance | Exactly 5 succeed and 15 get `409 insufficient_funds`. The balance never goes below zero at any point, checked against `balance_after` on every ledger entry. The balance equals the ledger sum, and the refused QRs stay unused |
| Overlapping bookings | 20 requests for one room, every pair overlapping, all approved at the same moment | Exactly one `200` and 19 `409 booking_conflict`, each naming the winner. The 19 stay pending, and no two approved bookings overlap |
| Back-to-back bookings | 20 adjacent half-hour slots in the same room, all approved at the same moment | All 20 approved: the constraint blocks overlaps, not neighbours |

Each scenario runs 5 rounds by default, because a race that is lost only sometimes is still a bug. For more rounds, set `RACE_ROUNDS`, for example `RACE_ROUNDS=50 npm run test:race`. Any unexpected response, such as a `500`, shows up in the failure diff.

The test has been checked against deliberately broken code:
- With the single-use check removed from both the code and the database, one QR was redeemed 4 times, and the test failed.
- With the `wallet_no_overdraft` constraint dropped, all 20 payments went through against ₹50, and the test failed.
- With the `booking_no_overlap` constraint dropped, all 20 overlapping requests were approved, and the test failed.

The script creates its own accounts (emails ending in `@race.kaleido.test`) and room in the database named by `DATABASE_URL`. `npm run db:reset` removes them. It refuses to run when `NODE_ENV=production`.

## Overlap test

`npm run test:overlap` covers the smallest version of the booking race: two clubs ask for the same room, one for 10:00 to 12:00 and one for 11:00 to 13:00, and two admins press Approve at the same moment. Like the race test, it needs Postgres but not a running API.

| Part | What it does | What it asserts |
| --- | --- | --- |
| Through the API | Admin A approves the first request and admin B the second, both at once. Repeated for 10 rounds, each on a new day (`OVERLAP_ROUNDS` changes the count) | One `200` and one `409 booking_conflict` whose `details.conflictsWith` is the winner. The winner is approved and the other request is still pending |
| Forced overlap, first commits | On two database connections, the first approval runs but does not commit. The second approval starts, and the test checks in `pg_stat_activity` that Postgres has made it wait on the first transaction. Then the first commits | The second approval fails with `23P01` from `booking_no_overlap` |
| Forced overlap, first rolls back | The same, but the first approval is rolled back | The waiting approval now succeeds, so it really was waiting on the first one's outcome |

Two HTTP requests sent together usually overlap in the database, but nothing guarantees it. The second and third parts make the overlap certain.

With the `booking_no_overlap` constraint dropped, both admins got `200` in every round, so one room was booked twice from 11:00 to 12:00. The second approval never waited, and all 5 tests failed.

## How the data stays correct

The rules that protect money and rooms are enforced inside PostgreSQL ([`server/db/migrations/`](server/db/migrations/)), so no bug in a route and no race between two requests can break them.

**Wallets and the ledger**
- A wallet balance changes only when a row is inserted into `ledger_entries`. A trigger applies the amount to the wallet. A direct `UPDATE` of a balance is rejected.
- Double-entry bookkeeping: every ledger transaction must have at least two legs that sum to zero, checked when the transaction commits.
- `CHECK (balance >= 0)` on user wallets. The balance update locks the wallet row, so two payments racing for the same money run one after the other and the second is rejected (no double spend).
- Every ledger transaction must carry an idempotency key, unique per user (`UNIQUE (initiated_by, idempotency_key)`). A payment retried after a network drop, or a double tap, cannot post twice. When identical requests arrive together, the second waits on the unique index until the first commits, then returns the first one's result.
- The ledger is append-only: `UPDATE`, `DELETE` and `TRUNCATE` are blocked by triggers.
- A paid registration must point at an `event_fee` payment, by the attendee, of exactly the event's fee from their wallet into `FEST_FEES`; a trigger refuses anything else, and one payment covers one registration (`UNIQUE`). The fee on the registration is copied from the event, never taken from the request.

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
- A coupon order is collected under a row lock, and the coupon reuses the order's purchase transaction (unique in both tables), so five scans at once still make one coupon. A collected order can't change, an order's price can't be edited, and orders can't be deleted.

**Bookings**
- An exclusion constraint (`btree_gist`) makes two *approved* bookings for the same room with overlapping times impossible, even if two admins approve at the same instant. Competing *pending* requests are allowed, so clubs can ask for the same slot and an admin picks one.
- Slots include their start but not their end, so back-to-back bookings are allowed.
- A trigger makes every new booking start as a pending request with no review recorded, so even a hand-written `INSERT` can't create an approved booking. It then keeps the status moving forward only, lets only admins approve or reject, and stops a booking's room, time or requester from being edited. Bookings can't be deleted.

**Events, passes and check-ins**
- A slot holds at most its room's capacity: `CHECK (registered_count <= capacity)`, with the counter moved only by a trigger on `registrations`. Twenty people taking the last seat at once leaves exactly one of them in.
- One registration per person per slot (`UNIQUE`). Registrations are append-only.
- Every event starts as a request: a trigger refuses a new event already approved, lets only an admin approve or reject it, once, keeps a rejection's note, and fixes the fee from approval.
- A new booking must name an approved event of the club's, and keeps it. Only an approved event can have slots, each in a booking made for that event.
- Every slot sits inside an approved booking held by the host, and slots in one booking can't overlap (an exclusion constraint), so a room is never double-filled. A booking holding slots can't be cancelled.
- A room's capacity change reaches every upcoming slot in it, and is refused if a slot would hold more people than seats.
- The pass rule (visitor, paid, student passes on) is applied by a trigger, and the student-pass setting locks once anyone registers.
- A pass's version only goes up by one with a new nonce, and revoking is final. A pass checks in at most once per event per campus day (`UNIQUE`); the check-in log is append-only.

**Accounts and sessions**
- Passwords are hashed with scrypt on Node's worker thread pool, so a burst of logins doesn't block other requests.
- JWTs are HS256 with the algorithm pinned, plus issuer and audience checks. The user's role is read from the database on every request, not trusted from the token.
- `token_version` revokes every outstanding token for a user at once (`/api/auth/logout-all`). Deactivating a user locks them out on their next request.
- Failed logins are rate-limited per IP *and* email, so one shared campus IP doesn't lock everyone out. An unknown email takes as long to reject as a wrong password.
- An account with `must_change_password` on (every new visitor) gets `403 password_change_required` from every route except `/me`, `/change-password` and `/logout-all`. The flag is checked on each request against the database, so it can't be skipped by keeping an old token.
- `POST /api/auth/change-password` needs the current password. The new one must be at least 10 characters and different from the current one. A successful change clears the flag and bumps `token_version`, so every token issued before it stops working, and the response carries a fresh token for this device. Wrong current passwords are rate-limited per account (5 per 15 minutes).
- Sign-ins, failed sign-ins, session revocations and password changes (successful or not) are written to an append-only `audit_log`, which later phases extend to bookings, payments and check-ins.

## Request ids, logs and shutdown

**Request ids.** Each request gets an id, sent back in the `X-Request-Id` header and in every error body as `requestId`. An id sent by a proxy or the client is kept if it is 1 to 128 letters, digits or `._:-`; anything else is replaced with a new UUID. The id travels with the request through `AsyncLocalStorage`, so every log line written while handling it carries it, even from deep inside a service. When someone reports an error, their `requestId` finds every line about it.

**Logs.** The API writes one JSON object per line to stdout ([pino](https://getpino.io)). Set the level with `LOG_LEVEL` in `server/.env` (`info` by default; `debug` also shows `/health` and `/ready` probes). For readable output in development, pipe through `npx pino-pretty`. The tests stay quiet unless `LOG_LEVEL` is set.
- One line per request, when it ends: `requestId`, `userId`, `role`, `method`, `route`, `status`, `durationMs`. The route is the pattern (`/api/bookings/:id/approve`), never the URL.
- One line per error, written by the error middleware and nowhere else: `warn` with the `code` and the rule behind it for a refusal (4xx), `error` with the stack and the full `cause` chain for a failure (5xx).
- Never logged: passwords, tokens, QR payloads, pass codes. No request body, header or URL is logged at all, and `password`, `token`, `payload` and `authorization` keys are blanked if they ever appear in a logged object.

**Transactions that collide.** When Postgres aborts a transaction with a serialization failure (`40001`) or a deadlock (`40P01`), `withTransaction` runs the whole transaction again after a short random wait, up to 3 times. If it still fails, the client gets `503 try_again`.

**Shutdown.** On `SIGTERM` or `SIGINT` the API stops accepting connections, lets the requests already running finish, then closes the database pool. If that takes more than 10 seconds, the remaining connections are closed and the process exits with code 1.

## Changing the database

The database is built from numbered SQL files in [`server/db/migrations/`](server/db/migrations/), applied in order by `npm run db:migrate`. Every change after the first is a new file:

| File | What it does |
| --- | --- |
| `0001_initial.sql` | The schema from the first phases: accounts, wallets and the ledger, QRs, rooms and bookings, audit log |
| `0002_accounts.sql` | Adds the visitor role, `users.org_type` (club or department) and `users.must_change_password` |
| `0003_events.sql` | Replaces the unused guest and pass sketch tables with events, slots, posters, registrations, passes and check-ins |
| `0004_profile_details.sql` | Adds `users.student_id` (students only, unique whatever the case) and `users.faculty_adviser` (clubs and departments only) |
| `0005_headline_venues.sql` | Adds `rooms.is_headline`, set for the auditorium and the library lawn stage |
| `0006_coupon_orders.sql` | The `coupon_desk` role (DoSM), `coupon_offers`, and `coupon_orders` (ordered, then collected at the desk) with guard triggers |
| `0007_event_fees.sql` | The `event_fee` ledger kind, the `FEST_FEES` system wallet, and each registration's fee and payment, checked by a trigger |
| `0008_event_review.sql` | Event approval: each event's type, preferred time and review (status, note, reviewer), `bookings.event_id`, and triggers so only approved events get rooms and slots. Existing events count as approved |

- **To change the schema,** add a file with the next number (`NNNN_short_name.sql`) and run `npm run db:migrate`.
- **Never edit a migration that has been applied.** The runner records each applied file in a `schema_migrations` table with a SHA-256 checksum. It refuses to run if an applied file has changed, been renamed or deleted, or if a new file is numbered below one already applied. Every database built from this repository then has the same history. Line endings don't count as a change.
- **All or nothing:** each file runs in its own transaction together with its `schema_migrations` row, so a migration that fails partway leaves nothing behind. Don't put `BEGIN` or `COMMIT` in a migration file.
- **One runner at a time:** an advisory lock makes a second runner wait, then find nothing left to do.
- **Forward only:** to undo a change, write a new migration that reverses it.
- **Older databases:** one built before migrations existed has tables but no `schema_migrations`. The runner refuses it and says to run `npm run db:reset` (which deletes all data).

`npm test` includes `test/migrate.test.js`, which checks each of these rules in throwaway databases.

## Database tables

`roles`, `users`, `wallets`, `ledger_transactions`, `ledger_entries`, `coupons`, `coupon_offers`, `coupon_orders`, `qr_tokens`, `rooms`, `bookings`, `events`, `event_posters`, `event_slots`, `registrations`, `passes`, `check_ins`, `audit_log`, `schema_migrations`. The [architecture doc](docs/ARCHITECTURE.md#the-data) has the diagram. Money is always stored as integer paise (₹1 = 100 paise).
