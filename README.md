# Kaleido

One platform to run a campus fest. Rooms and auditoriums, wallets and coupons, events with registration, passes and gate check-ins, and a live admin view, for students, visitors, clubs and departments, vendors and admins.

Built on the PERN stack: **PostgreSQL**, **Express**, **React** (Vite) and **Node.js**.

## Submission

Kaleido is an entry for the DADU Hackathon, 2nd semester 2026-27: *One Platform to Run a Campus Fest*.

| Deliverable | Where to find it |
| --- | --- |
| Working prototype | [Quick start](#quick-start) runs it locally; the [demo walkthrough](#demo-walkthrough) goes through the core flows with the seeded accounts |
| Source repo | This README: setup, [demo accounts](#demo-accounts) and seed data, [scripts](#scripts) and [tests](#tests) |
| Architecture doc | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the system diagram, the database schema as an ER diagram, how each flow works, and every design decision with its reason |
| Security and failure note | [docs/SECURITY.md](docs/SECURITY.md): fraud, concurrency, crowd-peak load and network drops |
| AI use | [How AI was used](#how-ai-was-used); every prompt, oldest first, is in [AI_LOG.md](AI_LOG.md) |

### The baseline, item by item

| Requirement | How Kaleido covers it | Where to see it |
| --- | --- | --- |
| At least four roles, each with its own permissions | Six: student, visitor (guest), club (clubs and departments), vendor, admin, and the coupon desk run by DoSM, the Department of Sponsorship and Marketing. The server checks a permission on every request | [Roles and permissions](#roles-and-permissions) |
| Room availability and a request, approve or reject flow | A club picks one of its approved events, a time and a headcount, sees which rooms are free then and sends a request; an admin approves it or turns it down with a note. Admins also see a day's timetable of every room | Request a room, Bookings, Rooms |
| No double bookings | A PostgreSQL exclusion constraint refuses two approved bookings of one room at overlapping times, even when two admins approve at the same instant | [Overlap test](#overlap-test), [psql walkthrough](docs/psql-booking-demo.md) |
| Booking details | Purpose, time slot, expected headcount, requirements and notes on every request | Request a room, Bookings |
| Buy coupons or top up a balance | A mock top-up (no real gateway, no real money) into a wallet, and coupons ordered from the wallet | Wallet, Coupons |
| Redeem with a QR that is checked for authenticity | A coupon is collected at the DoSM desk by scanning the desk's signed QR, which is renewed every 20 seconds; event passes are signed QRs checked at the gate. Stalls take the paper coupon DoSM hands over, or UPI ([why](#paying-at-stalls)) | Coupons, Coupon desk, Gate check-in |
| Transaction history and balance | The balance, spending by kind, and the full history with filters and search | Wallet |
| Protection against double spend and forged coupons | A double-entry ledger with no-overdraft and idempotency rules in the database, HMAC-signed QRs that expire, and exactly one coupon per order however many scans arrive | [Security note](docs/SECURITY.md#fraud), [race test](#race-test) |
| Guest registration and invitations | Admins add guest accounts with a first password that is handed over and must be changed at first sign-in; guests then register for events like students. Performers are not a separate kind of account | Users, Events |
| Digital passes with QR codes | A signed pass QR with a typed backup code, shown full screen; issuing a new QR makes the old one stop working | My passes |
| Check-in at the venue | Camera or typed code at the gate, with a large green or red answer; a pass checks in once per event per day | Gate check-in |
| Schedule and logistics | A day-by-day timeline of everything registered for, event pages with rooms and times, the campus maps, the stalls with their hours and prices, announcements and notifications | My schedule, Campus map, Stalls |
| A live admin overview of bookings, sales, footfall and pending approvals | Home: slots live now, check-ins today and by hour, requests and bookings waiting and for how long, today's events with seats and check-ins, and money today, refreshed every minute. Money, Event statistics and the Audit log go deeper | Home, Money, Event statistics |

### Beyond the baseline

- **Every event is approved first.** A club asks to host an event; only once an admin approves it can the club book rooms and add slots. Paid events take the fee from the wallet in the same transaction as the seat.
- **Seats are never oversold.** A slot holds at most its room's capacity, enforced in the database, and organisers are warned at 95% full so they can move to a bigger room.
- **Notifications** tell attendees when their slot moves and tell clubs how their requests were decided and when a slot is nearly full.
- **An audit log** of every action, which nobody can edit or delete, and an admin view of it.
- **Announcements** for everyone or one group, shown on the page each person lands on.
- **Event statistics** for clubs and admins: registrations by day, show-up rate, busiest hours, with accessible charts and a table view.
- **Privacy by default:** the DoSM desk sees an attendee's first name, organisers a first name and student ID; IP addresses are kept out of the admin view.
- **Light and dark mode**, and a bottom tab bar on phones.

## What was built, phase by phase

| Phase | What it covers | State |
| --- | --- | --- |
| 1. Foundation | Database schema, JWT login, role-based access, seed data | Done |
| 2. Wallet top-up | Mock payment top-up through the ledger, with idempotency keys | Done |
| 3. QR payments | Signed, expiring, single-use QRs that vendors verify and redeem | Removed: stalls are paid with paper coupons or UPI, outside the app (see [Paying at stalls](#paying-at-stalls)) |
| 4. Rooms and bookings | Room search, booking requests, admin approval, no double booking | Done |
| 5. Accounts | Visitor accounts, departments as organisers, password change required at first sign-in | Done |
| 6. Events (API) | Events in approved room bookings, slot registration with seat limits, signed passes, gate check-in, footfall | Done |
| 7. Event pages | Event list and page, my schedule with pass QR, room bookings, organiser forms, footfall, gate screen | Done |
| 8. Wallet and admin pages | Top-up screen; admin Home, Rooms, Users, Money, statistics for every club, Audit log, Announcements | Done |
| 9. Notifications | A bell in the top bar and a Notifications page: students and guests hear when a slot they registered for moves; clubs and departments hear how their event requests and room bookings were decided and when a slot reaches 95% full | Done |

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

The server tests never touch this database. `npm test` builds a second one beside it on the same Postgres, `kaleido_test` (the name in `DATABASE_URL` plus `_test`, or `TEST_DATABASE_URL` if set), from the migrations before every run, and the tests refuse to run against any database whose name doesn't end in `_test`. So the demo shows only demo data and what you add yourself.

### Demo accounts

Every account uses the password set in `SEED_PASSWORD` in `server/.env` (default `Kaleido@2026`).

| Role | Email |
| --- | --- |
| Student / attendee | `student@kaleido.test` |
| Visitor (must change the password at first sign-in) | `visitor@kaleido.test` |
| Club / organiser (Dramatics Club) | `club@kaleido.test` |
| Department / organiser (Department of Computer Science) | `department@kaleido.test` |
| Vendor / stall (Chai Corner Stall) | `vendor@kaleido.test` |
| Admin | `admin@kaleido.test` |
| Coupon desk (DoSM, the Department of Sponsorship and Marketing) | `dosm@kaleido.test` |

Visitors are people from outside who paid for fest entry. Another student body registers them and hands out their first password, so the platform has no sign-up page. Each visitor account starts with `must_change_password` on, and the API refuses everything except `/api/auth/me`, `/api/auth/change-password` and `/api/auth/logout-all` until a new password is chosen. Running `npm run seed` again resets the demo visitor to that state.

Three more stalls come with vendor accounts of their own (`momos@kaleido.test`, `merch@kaleido.test`, `games@kaleido.test`), so the list of stalls isn't empty. All four get a placeholder price list, a place and the same hours on each fest day; a stall that already has items or hours keeps them when the seed runs again.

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

## Demo walkthrough

Each flow uses the demo accounts above; the sign-in page has a button for each. A second browser or a private window lets two accounts be signed in side by side.

### The event flow

After `npm run seed`, three approved demo events are listed. Open Mic Evening starts within the hour, and check-in opens 3 hours before a slot, so its gate is open straight away.

1. Sign in as the student, open Open Mic Evening and register. On My schedule, Up next has an Open pass button that shows the pass QR and its code.
2. In another browser (or a private window), sign in as the admin and open **Gate check-in**. Type the student's code. The card turns green: "Admitted", and Checked in today goes up by one.
3. Type the same code again. The card turns red and says when the pass was already used.
4. Under "Look up a pass", find the code and issue a new QR. The old code now gives "No such pass", and the student's schedule shows the new one.
5. Sign in as the club, open **My events** and pick Open Mic Evening to see the check-in beside its slots; **Hour by hour** opens the full footfall tables.
6. Open **Registrations and passes**: the student is listed by first name and student ID, their pass Used, and Latest shows the registration and the check-in. **Download list** saves the same rows as a CSV.
7. Open **Event statistics**: the registration is on today's point of Open Mic Evening's line and in By event, and the check-in is in Busiest hours. Show-up counts a slot once it has started.

The camera needs a secure page: `localhost` in development, or HTTPS when deployed. Without it the gate screen says so, and typed codes still work.

### The approval flow

The seed also adds two requests from the club: Robotics Showcase waits for approval, and Midnight Bonfire Jam was turned down with a note.

1. Sign in as the club and open **Event requests**. Give it a name, a type, a fee and a preferred day, and send it. It joins Your requests as Waiting for approval, and the Pending count goes up.
2. Sign in as the admin and open **Manage events**. The request is under Waiting for approval. Open it and press **Approve event**, or type a note and press **Turn it down**.
3. Back as the club, the bell in the top bar shows 1 unread: "Approved: …" (or "Not approved: …" with the note). Following it opens the request. On **Event requests** it now says Approved: **Book a room** opens the room request for it, starting from the preferred time. Once the admin approves the room under **Bookings**, the bell says so too; pick the event on **My events** and add its slots.

### The coupon flow

1. Sign in as the student (top up on **Wallet** if the balance is low), open **Coupons** and order the Snack coupon. It shows under "Waiting at the DoSM desk".
2. On another screen, sign in as DoSM. **Coupon desk** shows the desk QR.
3. On the student's phone, press **Collect** and point the camera at the desk QR, or type the code shown under it. The coupon moves to Collected coupons, and the desk lists the handover with the student's first name.
4. DoSM hands over the paper coupon, and the student pays a stall with it. The app follows a coupon no further than the desk (see [Paying at stalls](#paying-at-stalls)).

The camera needs a secure page, as above. If it is refused or broken, the dialog says so and points to the typed code, which works the same way.

### The stall profile

1. Sign in as the vendor. **Stall profile** shows Chai Corner Stall in the food court with five items and its hours for each fest day.
2. Switch Bun maska off, change a price with **Edit**, or add an item at the bottom. Items listed updates at the top.
3. Mark one fest day Closed and **Save hours**; set a closing time before the opening time to stay open past midnight.
4. Sign in as the student and open **Stalls**: the four demo stalls with today's hours and prices. An item switched off on the vendor's page is not listed.

## Scripts

Run from the repository root.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with auto-reload and the Vite dev server, side by side |
| `npm run db:up` / `db:down` | Start / stop the Postgres container |
| `npm run db:migrate` | Apply any migrations not yet applied (see "Changing the database") |
| `npm run db:reset` | Drop everything, re-apply every migration, re-seed (dev only) |
| `npm run seed` | Create or reset the demo accounts and rooms, add five demo events dated from today (three approved, one waiting for approval, one turned down) and four demo stalls with price lists (safe to re-run; events, items and hours that already exist are left alone) |
| `npm test` | Run the server tests, then the client tests |
| `npm run test:server` | Every server test below, plus the migration, first-login password and events tests (`server/src/modules/events/*.test.js`), one file after another, against a real Postgres database of their own, `kaleido_test`, rebuilt from the migrations first. For one file: `npm test -w server -- src/modules/announcements/announcements.test.js` |
| `npm run test:client` | The page tests (Vitest and Testing Library, with `fetch` replaced by a fake API in `client/src/test/fake-api.jsx`) |
| `npm run test:race` | Fire parallel coupon collections, orders and approvals at the API and check that nothing is spent or booked twice (see below) |
| `npm run test:overlap` | Two admins approve two overlapping bookings at the same moment; exactly one may win (see below) |
| `npm run lint` | ESLint and a Prettier check over `server/` (both must pass) |
| `npm run format` | Rewrite `server/` in the Prettier style |
| `npm run build` | Production build of the client into `client/dist` |

## Tests

At submission: 266 server tests (`node:test`, against a real PostgreSQL database of their own) and 267 client tests (Vitest and Testing Library), plus the [race test](#race-test) and the [overlap test](#overlap-test) for concurrency. Lint (ESLint and Prettier) covers the server.

The tests were checked against deliberately broken code: a rule was removed or changed on purpose, the tests were run to see them fail, and the code was put back. The race and overlap sections below give examples, and most entries in [AI_LOG.md](AI_LOG.md) name the breaks made for that piece of work.

## How AI was used

An AI coding assistant was used throughout the build, working in this repository under a written set of working rules: explore the code and post a plan before writing any, work in small steps, run the tests and lint after each one, and touch nothing outside the task.

Each piece of work went the same way:
1. **The author set the task.** For new pages, the assistant first drafted what each page should show; the author edited the draft and answered its open questions.
2. **The assistant planned it,** and the author approved or changed the plan.
3. **The assistant built it in small steps.** It wrote tests, broke the code on purpose to prove the tests catch the fault, updated the docs and, once there were pages, checked the result in a browser.
4. **The author decided what shipped.** Commits and pushes followed the author's instructions, each commit named after its task.

The requirements and every product decision came from the author; the log records them. [AI_LOG.md](AI_LOG.md) lists every prompt, oldest first, with what was done in answer to it.

## Project layout

```
docker-compose.yml        Postgres 17 for local development
docs/ARCHITECTURE.md      Diagrams (system, data, flows) and the reasons behind each design choice
docs/psql-booking-demo.md Walkthrough: watch the overlap rule work by hand in psql
docs/SECURITY.md          Security and failure note: fraud, concurrency, load, network drops
AI_LOG.md                 Every prompt given to the AI assistant, with what was done
server/
  db/migrations/          Numbered SQL migrations: tables, constraints, triggers
  scripts/seed.js         Demo users (one per role, plus three more stalls), the campus rooms and the demo stalls
  scripts/migrate.js      Applies pending migrations; refuses if applied ones changed
  scripts/db-reset.js     Drop, re-apply every migration, re-seed
  scripts/test.js         Runs the server tests on the test database, after rebuilding it
  test/race.test.js       Concurrency test: parallel collections, debits and approvals
  test/booking-overlap.test.js  Two admins approving overlapping bookings at once
  test/migrate.test.js    Migration runner: order, checksums, rollback, locking
  test/transaction-retry.test.js  withTransaction retries 40001 and 40P01
  test/request-logging.test.js    Request ids, the request and error logs, no secrets in them
  test/health-and-shutdown.test.js  /health, /ready and the graceful shutdown
  test/support.js         Shared test setup: in-process API, test users and rooms
  test/database.js        The test database: its name, and rebuilding it from the migrations
  test/test-database.test.js  Which database the tests may write to
  src/
    index.js              Starts the HTTP server; drains and closes it on SIGTERM
    app.js                Express app: middleware and routes
    config.js             Reads and checks environment variables
    db.js                 Postgres pool, withTransaction (with retries), database ping
    auth/                 Password hashing, JWT, role/permission matrix
    middleware/           Request id, request log, authenticate, requireRole, requirePermission, errors
    routes/               health (/health, /ready), auth (login, me, logout-all), admin, wallet (top-up, balance, history), rooms, bookings
    services/             Business logic that spans tables (top-up, rooms, bookings)
    lib/ledger.js         Posts ledger legs in deadlock-safe order
    lib/validation.js     Shared input rules (date-times must carry a time zone)
    lib/logger.js         JSON logger (pino) with secret keys redacted
    lib/request-context.js  The current request's id and logger (AsyncLocalStorage)
    lib/shutdown.js       Graceful shutdown: stop accepting, drain, close the pool
    modules/events/       Events, slots, registrations, passes, check-ins, footfall:
                          routes -> controller -> service -> repository, with its tests
    modules/stalls/       A vendor's stall: details, picture, opening hours, price list
    modules/notifications/  What changed for someone: notify() writes inside the change's own transaction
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

Every route checks the caller's role on the server. The full matrix lives in [`server/src/auth/permissions.js`](server/src/auth/permissions.js). Clubs and departments share the **Club** role, since they do the same things; `users.org_type` (`club` or `department`) records which one an organiser is. Clubs and departments have no wallet: the students' union funds them outside the app. Stalls have none either: they take paper coupons and UPI, and the app keeps only what each stall sells, its prices, where it is and when it is open. DoSM, the Department of Sponsorship and Marketing, has its own **Coupon desk** role: it is the only body that issues coupons.

| Permission | Student | Visitor | Club | Vendor | Admin | DoSM |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| Use wallet, see own history | ✓ | ✓ | | | | |
| Top up wallet | ✓ | ✓ | | | | |
| Order coupons from the wallet, collect them at the DoSM desk | ✓ | ✓ | | | | |
| Set out coupon offers, show the desk QR, see collections | | | | | | ✓ |
| View rooms and availability | ✓ | | ✓ | ✓ | ✓ | |
| Request events, and room bookings for the approved ones | | | ✓ | | | |
| See and cancel bookings (clubs: their own; admins: all) | | | ✓ | | ✓ | |
| Approve / reject bookings, manage rooms | | | | | ✓ | |
| Approve / reject event requests | | | | | ✓ | |
| Browse events, open event pages and posters | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Register for event slots, see my schedule and passes | ✓ | ✓ | | | | |
| Edit events and posters; once approved, add slots and see footfall, who registered and event statistics (clubs: their own; admins: all) | | | ✓ | | ✓ | |
| Look up a pass and issue a new QR (clubs: their own events; admins: all) | | | ✓ | | ✓ | |
| Check people in at the gate | | | | | ✓ | |
| Edit their own stall: details, picture, opening hours, price list | | | | ✓ | | |
| See the stalls: place, hours, prices and pictures | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Dashboard, users, audit log | | | | | ✓ | |
| Post, edit and end announcements | | | | | ✓ | |
| See the announcements meant for them | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Get notifications of what changed for them, and read their own | ✓ | ✓ | ✓ | | | |

## Web app

A side panel on the left lists the pages for the kind of account signed in, in the order set in `client/src/components/Layout.jsx`. The panel also hides any page the role lacks the permission for. The server checks every request again, so the panel is a convenience, not the guard. On phones the panel becomes a tab bar along the bottom, with shorter names for the long ones (Schedule, Passes, Map, Desk, Requests, Stats, Stall), and Log out moves to the Profile page. Six or seven tabs (a club's, a visitor's) fit on a 375 px phone with slightly smaller words, and a student's eight with smaller ones still. Admins work on a laptop, so their longer panel has no phone layout of its own. Admins land on Home after signing in; everyone else lands on Events.

| Account | Side panel |
| --- | --- |
| Student | Events, My schedule, My passes, Wallet, Coupons, Stalls, Campus map, Profile |
| Visitor | Events, My passes, Coupons, Transactions, Stalls, Campus map, Profile |
| Club or department | My events, Event requests, Registrations and passes, Event statistics, Events, Profile |
| Vendor | Stall profile, Events, Profile |
| Coupon desk (DoSM) | Coupon desk, Events, Profile |
| Admin | Home, Bookings, Manage events, Gate check-in, Rooms, Users, Money, Event statistics, Audit log, Announcements, Events, Profile |

The top bar shows today's date on the campus clock, a bell for notifications (students, guests, clubs and departments), a dark-mode switch and the signed-in person, which links to Profile. Dark mode follows the system setting until it is switched; the choice is kept in the browser. The look comes from five greens (`#0F2A1D`, `#375534`, `#6B9071`, `#AEC3B0`, `#E3EED4`) on an ombre background, set as colour tokens at the top of `client/src/styles.css`.

| Page | Path | Who | What it does |
| --- | --- | --- | --- |
| Home | `/home` | Admins | Where admins land. Live now (slots under way), checked in today and how many event requests and room bookings wait for a decision. Today's events: every slot starting today in time order, with the event and club, the room, registered out of seats and passes checked in (No passes for a slot that needs none); slots under way are marked Live and finished ones fade, and a long day scrolls inside the card. Waiting for you: how many requests and bookings wait and how long the oldest has, with links to Manage events and Bookings. Check-ins by hour at every gate today, and the money that moved today: topped up, event fees and coupons sold. Refreshes every minute |
| Events | `/events` | Everyone | Search, chips for each fest day still to come and for the kind (headliners, clubs, departments), and a switch to group by club. Headliners (a slot in the main auditorium or on the library lawn) get their own row first. Each tile shows seats left, Filling fast or Full. A click opens the event in a drawer to register; the filters and the open event are kept in the URL |
| Event page | `/events/:id` | Everyone | Poster, slots and seats left; attendees register for a slot. For a paid event the fee is shown as paid from the wallet, and Register asks once more ("Pay ₹150 and register") before any money moves; too little balance links to the wallet. Organisers see registered/capacity and the 95% warning |
| My schedule | `/schedule` | Students, visitors | A timeline for each fest day from 09:00 to 02:00 (a slot after midnight sits with the evening before), the next event with an Open pass button, and every registration with its pass: Ready, Used or Ended (or Withdrawn, for the few passes cancelled before passes stopped being cancellable). A pass opens full screen as a QR with its typed code. Registrations can't be cancelled |
| My events / Manage events | `/manage` | Clubs, admins | Live now, seats filled and registrations across the club's events. Each event is a tile with its poster, date, room and where it is: Waiting for approval, Not approved, Draft (approved, no slots), Published, Live or Done. Picking a tile opens it below (`?event=` in the URL): description, poster upload, a table of slots (time, room, capacity, registered, Edit, Remove) with Add a slot, and beside it each slot's check-ins against registrations with the 95% full notes. A Mine / All clubs switch shows every club's upcoming events, read-only. Admins see the requests waiting for them first, then every upcoming event, and manage any of them the same way |
| Event requests | `/requests` | Clubs | Pending, approved and rejected counts; a form to request an event (name, type, details, fee, student passes, an optional preferred day and time, and an optional poster, uploaded once the request is in); how it works (apply, an admin approves, book a room); each request with its date and status, the admin's note on a rejection and Book a room once approved; the room bookings still to come. `/manage/new` opens it too |
| Manage event | `/manage/:id` | Clubs, admins | Where the request stands: an admin approves it here, or turns it down with a note the club then sees. Edit details and upload a poster; once approved, book a room, add, move or remove slots, and see footfall by slot and by hour. The fee is fixed once approved |
| Registrations and passes | `/registrations` | Clubs | Pick one of your events with slots (a slot running now first). Registrations, passes issued and checked in at the top. Everyone registered, by slot then first name: first name, student ID (or Guest), slot, when they registered, their pass (Ready, Used, Not used once the slot ended, or No pass needed) and when they checked in; chips for each pass state, a slot picker and a search for a first name, student ID or whole pass code; Show more; Download list gives the same rows as a CSV. Beside it, each slot's registrations against its seats, with a note once it is 95% full. Below, the latest registrations and check-ins (refreshed every 15 seconds) and Look up a pass, which can only issue a new QR. `?event=` keeps the pick |
| Event statistics | `/statistics` | Clubs | Every one of your events with slots, together. Registrations, show-up rate (pass holders in slots that have started who came) and the busiest hour at the top. Registrations by day draws one line per event over the last 30 fest days: the event picked under Highlight (at first the one with the most registrations) in dark green, the others in a light grey behind it, with a dot on its first slot. Arrow keys or the pointer step through the days and read out that day's count and the total for all events; Show as a table lists every day. Beside it, who registered: students and guests, and with a pass or with no pass needed. Below, each event's slots, seats, registered, % filled, checked in and show-up, sorted by % filled, and footfall by hour of the day as bars. No money is shown |
| Event statistics | `/statistics` | Admins | The same page over every club's events, with a Club picker: All clubs, or one club or department. With All clubs, registrations by day is one line for the whole fest and By event adds a Club column; with one club picked it reads as that club's own page, with a line per event and Highlight. Busiest hours and who came follow the pick |
| Rooms | `/rooms` | Admins | How many rooms are open (and how many switched off), how many are booked today and how many are free now. Chips for each kind of room and a search by name or building narrow both cards. Every room by name, with its kind, seats and whether it is on; the headline venues are marked. Edit a room in its row (name, building, kind, seats, amenities) or add one; amenities stay in the forms because clubs see them when they book. Switch a room off or back on: a room with approved bookings still to come can't be switched off, and the refusal names them. Below, the timetable for today or any fest day: a row per booked room, each approved booking a bar named for its event and club, linking to Bookings |
| Gate check-in | `/gate` | Admins | Checked in today, slots open and pass holders still to come. Check people in by camera or typed code, with a large green or red result and Next person. Beside it, the slots open now (from 3 hours before they start until they end), each with how many of its pass holders are in. Look up a pass by its code to see whose it is and issue a new QR; a pass can't be cancelled |
| Room bookings | `/bookings` | Clubs, admins | Clubs see and cancel their requests (linked from Event requests); admins approve or reject pending ones |
| Request a room | `/bookings/new` | Clubs | Pick one of your approved events, a time (an event's preferred time fills in) and a headcount, see the free rooms, send a request |
| My passes | `/passes` | Students, visitors | The next pass large, with its backup code, and every pass with its state; a pass opens full screen. `/qr` opens it too |
| Wallet (visitors: Transactions) | `/wallet` | Students, visitors | Balance, money spent and number of top-ups. Top up by ₹100, ₹200, ₹500, ₹1,000 or any whole amount from ₹10 to ₹5,000; a retry after a failed attempt reuses its idempotency key, so the money can't be added twice. Spending by category (event fees, coupons) and the full history: filter by top-ups, event fees or coupons, search by event or coupon, signed amounts, older lines on demand |
| Coupons | `/coupons` | Students, visitors | Orders waiting at the DoSM desk, coupons collected and what they are worth. Waiting orders come first, each with a Collect button that opens the camera to scan the desk screen's QR; any other QR in view is ignored. If the camera won't work, the six-character code under the desk QR can be typed instead. DoSM then hands over a paper coupon, which is what a stall takes; each collected coupon shows its value, when it was collected, its last day and its code. Order from the open offers: a click asks to confirm the price, then pays from the wallet, and a retry reuses its idempotency key. Too little balance links to the wallet. Expired coupons are listed last. No refunds |
| Coupon desk | `/desk` | DoSM | The desk QR, large, renewed every 20 seconds (each lasts 30) with a countdown, and under it a six-character code to type for a phone whose camera won't work; what was handed over in the last 12 hours with the buyer's first name, refreshed every 5 seconds; each offer with its waiting and collected counts, a button to close or reopen it, and a form for a new one (name, ₹10 to ₹2,000, order-by date and time on the campus clock). Closed and ended offers fold away under their own heading |
| Stall profile | `/stall` | Vendors | Items listed (and how many are available), today's hours and where the stall is at the top. Stall details: name, kind (Food, Drinks, Merch, Games, Other), area, stall number and a short description, and an optional photo or logo. Opening hours for today and each fest day still to come: open and close times on the campus clock (a close before the open runs past midnight) or Closed; a day left blank stays unset. The price list: each item's name and price with an Available switch, Edit in place, Remove after asking, and a form to add one (₹1 to ₹5,000, whole rupees). An Account card with the owner, email, Change password and Log out. Nothing about payments: stalls are paid outside the app |
| Stalls | `/stalls` | Students, visitors | How many stalls there are and how many are open today. Chips for each kind of stall present (Food, Drinks, Merch, Games, Other). Each stall as a card: its picture, name, kind and place; today's hours (or Closed today, or no hours yet); its description; the items it marks available with their prices; and its hours on the other fest days, folded away. Paying happens at the stall, with a paper coupon or UPI |
| Campus map | `/map` | Everyone | The campus and academic-block maps drawn by the Journalism Club, each with a full-size link |
| Profile | `/profile` | Everyone | Name, email and club or department; for students and guests, who sees what of them (the DoSM desk: first name; the admins at the gate: full name; an event's organisers: first name and student ID); change password; log out, or sign out on every device; what the role can do. `/account` opens it too |
| Audit log | `/audit` | Admins | Actions today, people today and failed sign-ins today. Chips for each kind of action (sign-ins, accounts, money, events, rooms, coupons, stalls, announcements), a search by name or email (Enter to search) and a day. Every action newest first, 50 at a time with Show more: when, who (name and role, or the email tried for a failed sign-in), what in plain words and its kind, and Details for everything recorded with it. IP addresses and browsers are not shown. Below, today's actions by kind as bars (choosing a kind there picks its chip) and the latest failed sign-ins with the email tried and when |
| Users | `/users` | Admins | Accounts on (and how many switched off), students and guests. Chips for each role (students, guests, clubs, departments with DoSM among them, vendors, admins), Show switched off, and a search by name, email or student ID; all in the browser, 100 accounts drawn at a time. Every account with its role, student ID, wallet, last sign-in and whether it is on; Switch off signs it out everywhere until it is switched back on, and your own account can't be switched off. Add an account: a guest, club, department or vendor, with a first password shown once that they change at their first sign-in (students come from the list loaded before the fest). Choose a name to see the account: role, organisation, student ID, joined, last sign-in, balance and its last ten actions from the audit log. Beside it, accounts on and switched off by role |
| Money | `/money` | Admins | Everything topped up, paid in event fees and spent on coupons, all time. By fest day: three bars a day on one scale, with the amounts. Where it sits: what is left in wallets, the event fees held in the fest account for the students' union, and coupons sold, and whether those three add up to everything topped up (a tick, or a warning to check the audit log). Every top-up, event fee and coupon order, newest first, 50 at a time with Show more: when, the kind, the payer's first name, the event or coupon it paid for, and the amount, with chips for each kind and a day. Stalls are paid outside the app and there are no refunds, so neither shows. Clubs never see this page |
| Announcements | `/announcements` | Admins | How many are showing now, scheduled and ended. New announcement: a title (up to 60 characters) and the text (up to 280), each with a counter; who sees it (everyone, students, guests, clubs and departments, or vendors); when it starts and ends on the campus clock, from now until the same time tomorrow at first; and a preview of the strip as they will see it. Post shows it at once if its start has passed, or schedules it. Showing now lists each live one with who sees it, when it ends and End now. All announcements, the latest to start first: title and text, who sees it, from, until, who posted it and Scheduled, Showing or Ended. A scheduled one can be edited in the same form; one that is showing can only be ended, and an ended one can't be changed |
| Notifications | `/notifications`, and the bell | Students, visitors, clubs | The bell in the top bar shows how many are unread (99+ past 99), asked for once a minute. It opens the latest 8 with Mark all as read and See all; following one marks it read and goes to its event or request. The page: unread and this week at the top; chips for All and Unread; each notification on one line, newest first and 30 at a time with Show more: an icon for its kind, what happened ("Street Play Night now starts at 19:00 on Fri, 15 Jan in the Auditorium.", "Approved: Street Play Night.", "Auditorium booked for Fri, 15 Jan, 18:00–20:00.", "Street Play Night, Fri 18:00, is 95% full (285 of 300)."), when, and the link; unread ones are bold. Beside it, What you get: the kinds this account receives. Admins have the waiting counts on Home instead; vendors and DoSM get none |
| Announcement strip | the landing page | Everyone | What is showing now for the signed-in person, as a strip at the top of the page they land on: Home for admins, Events for everyone else. Its × hides that one on this device; the browser remembers the last 50 hidden |

Every screen has a loading, an empty and an error state. An error shows the server's message and its `code`, plus the request ID when the server sends one, so a failure can be found in the server log.

## API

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
| `GET` | `/api/admin/audit` | admin | The audit log, newest first, 50 at a time: `group` (signin, accounts, money, events, rooms, coupons, stalls, announcements), `q` (a name or email, matched anywhere and taken literally), `actor` (one account's own actions), `day` (YYYY-MM-DD on the campus clock), `before` (the `nextCursor` of the page before) and `limit` (up to 50). Each entry has who did it, what it was about (`subject`, and `room` for bookings) and its details; no IP address or browser |
| `GET` | `/api/admin/audit/today` | admin | Today's actions, people and failed sign-ins, actions by group (every group, 0 where quiet) and the 10 latest failed sign-ins with the email tried |
| `GET` | `/api/admin/home` | admin | Today on the campus clock: `liveNow`, `checkedInToday`, every slot starting today with its event, host, room, seats, registered, passes and check-ins and whether it is `live`; `checkInsByHour` from the first check-in to the current hour; event requests and bookings `waiting`, with the oldest of each; and `moneyToday` (top-ups, event fees, coupons sold) |
| `GET` | `/api/admin/money` | admin | All-time `totals` (`topUpsPaise`, `eventFeesPaise`, `couponsPaise`), the same `byDay` on the campus clock (oldest first, days with no money left out), and `sits`: `walletsPaise` (every wallet), `festFeesPaise` (FEST_FEES), `couponFloatPaise` (COUPON_FLOAT), `toppedUpPaise` and `addsUp`, whether the three make everything topped up. Read in one snapshot |
| `GET` | `/api/admin/money/transactions` | admin | Every top-up, event fee and coupon order across all accounts, newest first, 50 at a time: `kind` (topups, events, coupons), `day` (YYYY-MM-DD on the campus clock), `before` (the `nextCursor` of the page before) and `limit` (up to 50). Each has `at`, `kind`, `payer` (first name only), `for` (the event or coupon; none for a top-up) and `amountPaise` |
| `GET` | `/api/admin/users` | admin | Every account with its student ID, club or department, whether it is on and its wallet balance |
| `POST` | `/api/admin/users` | admin | Add an account: `kind` (guest, club, department, vendor), `fullName`, `email`, and `orgName` for all but guests. Returns the account and its `firstPassword`, the only time it is sent; the owner must change it at their first sign-in. `409 email_taken` if the email has an account |
| `PATCH` | `/api/admin/users/:id` | admin | Switch an account off or back on with `isActive`. Switching off ends every session it has. `409 own_account` for your own account and `409 last_admin` for the last admin that is on |
| `GET` | `/api/announcements` | signed in | What is showing now for the caller: those for everyone and those for their group (students; guests; clubs, departments and DoSM; vendors). Admins get those for everyone. Each has `id`, `title`, `body` and `endsAt`, the latest to start first |
| `GET` | `/api/announcements/all` | admin | Every announcement, the latest to start first, with `audience`, `startsAt`, `endsAt`, `status` (scheduled, showing, ended) and `postedBy` |
| `POST` | `/api/announcements` | admin | `{ title, body, audience, startsAt, endsAt }`: a title of 1 to 60 characters, a text of 1 to 280, an audience (everyone, students, guests, organisers, vendors) and an end after the start. `400 ends_in_past` if it would end before it is posted. Audited |
| `PATCH` | `/api/announcements/:id` | admin | The same body, for one that hasn't started. `409 not_scheduled` once it has. Audited |
| `POST` | `/api/announcements/:id/end` | admin | End one that is showing now. `409 not_showing` for one that hasn't started or has ended. Audited |
| `GET` | `/api/notifications` | student, visitor, club | The caller's own notifications, newest first: `limit` (1 to 100, default 30), `before` (the `nextBefore` of the page before) and `unread=true` for the unread only. Each has `id`, `kind` (`slot_moved`, `event_approved`, `event_rejected`, `booking_approved`, `booking_rejected`, `slot_nearly_full`), `details` (the titles, rooms, times, notes and counts its words are made from, as they were then), `link`, `createdAt` and `readAt` |
| `GET` | `/api/notifications/count` | student, visitor, club | `{ unread, thisWeek }` for the caller; this week is the last seven days |
| `POST` | `/api/notifications/read` | student, visitor, club | `{ ids }` (up to 100) or `{ all: true }`: marks the caller's own read; anyone else's id is left alone. Returns the new `{ unread, thisWeek }` |
| `GET` | `/api/wallet` | student, visitor | Own balance, spending by category (`events`, `coupons`) and number of top-ups |
| `GET` | `/api/wallet/transactions` | student, visitor | Own history, newest first: `?filter=all\|topups\|events\|coupons&q=&before=&limit=`. Each line is signed (+ in, − out) and names what it paid for: the event or the coupon |
| `POST` | `/api/wallet/topup` | student, visitor | Load money from the mock gateway (see below) |
| `GET` | `/api/coupons` | student, visitor | Own orders still waiting at the DoSM desk, and own coupons (collected or expired) |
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
| `GET` | `/api/rooms/timetable` | admin | One campus day (`day`, YYYY-MM-DD; default today): each room with approved bookings that day, by name, with each booking's event and organiser; and `today.bookedRooms` and `today.freeNow` (open rooms with nothing on right now) |
| `PATCH` | `/api/rooms/:id` | admin | Change a room, or switch it off with `isActive: false`. Refused with `409 room_has_bookings` while the room has approved bookings still to come; the message names up to three and `details.bookings` lists them all. Rooms carry `isHeadline` for the headline venues, set by the seed |
| `POST` | `/api/bookings` | club | Request a room for one of your approved events (see below) |
| `GET` | `/api/bookings` | club, admin | Bookings, filtered by `status`, `roomId`, `eventId`, `from`, `to`. Clubs see only their own. Each names its `event` |
| `GET` | `/api/bookings/:id` | club, admin | One booking, with its review and cancellation |
| `POST` | `/api/bookings/:id/approve` | admin | Approve a pending request (`{ note? }`) |
| `POST` | `/api/bookings/:id/reject` | admin | Reject a pending request (`{ note }`, required) |
| `POST` | `/api/bookings/:id/cancel` | club (own), admin | Withdraw a pending or approved booking before it starts (`{ reason? }`) |
| `GET` | `/api/events` | signed in | Events with a slot still to come. `q` (title or host name), `from`, `to`, `show=headliners\|clubs\|departments`, `sort=asc\|desc`, `page`, `pageSize`; organisers add `mine=true` for their own, requests included, and `review=pending\|approved\|rejected` to pick by status; an admin asking `review=pending` without `mine` gets every club's requests, the queue to approve. Only approved events are listed for anyone else. Each event says if it is a `headliner`, its `seatsLeft` in slots still to come, `fillingFast` (a slot at least 80% taken but not full) and `liveNow` (a slot running right now); the host and admins also see its `review` and `seats` (`registered` and `capacity` over all its slots, past ones too) |
| `GET` | `/api/events/stats` | club, admin | Statistics over the caller's events with slots (an admin's: every event): `totals` (registrations, checked in, show-up %, busiest hour), `byDay` (fest days and each event's new registrations, last 30 days), `who` (students, guests, with a pass, without), `byEvent` (slots, seats, registered, % filled, checked in, show-up over slots that have started, first slot's day) sorted by % filled, and `byHour` (check-ins and passless registrations by hour of the day, from 06:00). Each event in `byEvent` names its `host`, and `byDay.total` is every event's registrations together, a day at a time. An admin may pass `host` (an account id) for one club or department and gets `hosts`, every account that hosts an event with slots, by name; a club's `host` is ignored |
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
| `GET` | `/api/events/:id/registrations` | host, admin | Who registered: first name, student ID (null for guests), slot, registered at, pass (`ready`, `used`, `unused`, `none`) and first check-in. `?slotId=`, `?pass=`, `?q=` (first name or student ID, or a whole pass code), `?page=`, `?pageSize=` (up to 200); returns `total` and `nextPage` |
| `GET` | `/api/events/:id/registrations.csv` | host, admin | The same rows (same filters) as a CSV, times on the campus clock |
| `GET` | `/api/events/:id/activity` | host, admin | Registrations, passes held and passes checked in, and the 10 newest registrations and check-ins |
| `GET` | `/api/passes/:id` | the holder | My pass with its QR token |
| `GET` | `/api/passes/lookup?code=` | host, admin | Find a pass by the code under its QR. Admins get the holder's full name; the host gets their first name and student ID |
| `POST` | `/api/passes/:id/reissue` | host, admin | New QR and code; the old ones stop working |
| `POST` | `/api/check-ins` | admin | Check in a scanned QR (`{ token }`) |
| `POST` | `/api/check-ins/by-code` | admin | Check in by typed code (`{ code }`) |
| `GET` | `/api/stall` | vendor | The vendor's own stall (made the first time it is asked for): `stall` (name, kind, area, stall number, description, `logoUrl`), `today` and `days` (each fest day still to come, up to 14) with their `hours` (`{ closed, opensAt, closesAt }` or null if not set), and `items` in the order added |
| `PUT` | `/api/stall` | vendor | `{ name, kind, area, stallNumber, description }`; a blank area, number or description is stored as none. The name is the account's organisation name |
| `PUT` | `/api/stall/hours` | vendor | `{ hours: [{ day, closed, opensAt, closesAt }] }` for fest days only (`400 not_a_fest_day` otherwise, and nothing is saved); times are `HH:MM` |
| `PUT` | `/api/stall/logo` | vendor | The raw JPEG, PNG or WebP (up to 1 MB) with its `Content-Type`, checked like a poster |
| `POST` | `/api/stall/items` | vendor | `{ name, pricePaise, available }`: ₹1 to ₹5,000, 60 items at most (`409 price_list_full`), names unique whatever their case or spaces (`409 item_exists`) |
| `PATCH` / `DELETE` | `/api/stall/items/:id` | vendor | Change any of `name`, `pricePaise`, `available`, or remove the item; another stall's item is `404` |
| `GET` | `/api/stalls` | signed in | Every stall of an active vendor account, by name: details, `logoUrl`, `todayHours`, the `hours` it has set for today and the fest days to come, and only its available `items` (name and price). Nothing about the owner |
| `GET` | `/api/stalls/:id/logo` | signed in | A stall's photo or logo |
| `GET` | `/api/check-ins/today` | admin | Check-ins today, slots open now and pass holders still to come; the first 50 open slots with their passes and check-ins (`?eventId=` narrows them) |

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

### Paying at stalls

Stalls are paid outside the app, in one of two ways: with a paper coupon collected from the DoSM desk, or by UPI. Neither can be followed by the app as it happens, so stalls have no wallet, no scanner and no sales figures in Kaleido. A stall's page in the app is its profile: what it sells and at what price, where it is and when it is open.

An earlier version let a phone show a signed, single-use QR that a stall scanned to take money from the wallet or spend a coupon. It was removed once the fest settled on paper coupons and UPI. Its table, `qr_tokens`, and the triggers on it stay in the first migration, since applied migrations are never edited; nothing writes to them now.

### Coupons

Only DoSM issues coupons. It sets out offers (for example a ₹100 food court coupon), and students and guests order them in the app:

1. **Order** (`POST /api/coupons/orders`): the value moves from the buyer's wallet to `COUPON_FLOAT` at once, in one transaction with the order and its audit row. The order is `ordered`. The `Idempotency-Key` works as for a top-up: a retry returns the first order, and a key reused for another offer gets `422 idempotency_key_reused`. Too little balance is `409 insufficient_funds`; a closed or past offer is `409 offer_closed`.
2. **Collect at the desk**: the DoSM screen shows a QR (`KLC1.<desk>.<expiry>.<signature>`) that changes every 30 seconds. The buyer's phone scans it and sends it with `POST /api/coupons/orders/:id/collect`. The server checks the signature (its own key, so an event pass can't pass), the expiry and that the desk account is still active, then locks the order, makes the coupon and marks the order `collected`, all in one transaction. A photo of the desk QR sent to someone elsewhere has expired by the time it arrives.

   **Camera not working:** under the QR the screen shows a six-character code (Crockford base 32, so no I, L, O or U) that changes every minute, signed with the desk QR's key. The buyer types it and the app sends `{ code }` instead of `{ payload }`. Case, spaces and dashes don't matter, and O reads as 0, I and L as 1. The code just replaced still works until the next change, so one read as it changes goes through. There are about a billion codes, and an account gets 30 tries a minute, so guessing is hopeless.
3. **Spend**: DoSM hands over a paper coupon, and the buyer pays a stall with it. The app follows the coupon no further.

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
| `409 pass_revoked` / `pass_superseded` / `pass_expired` | Withdrawn (from before passes stopped being cancellable); replaced by a reissue; the slot has ended |
| `409 check_in_not_open` | Too early: check-in opens 3 hours before the slot |
| `409 already_checked_in` | Already checked in today; the message says when |

## Race test

`npm run test:race` checks that the money and booking rules still hold when many requests arrive at once. Postgres must be running; the API does not need to be. The script starts the API inside its own process on a free port and sends real HTTP requests to it.

| Scenario | What it fires | What it asserts |
| --- | --- | --- |
| One coupon, many scans | The buyer's phone sends the same desk QR for one order 20 times at once | Exactly one `201` and 19 `200` replays, all naming the same coupon. One coupon is made for the order |
| One order, one key | The same order, with the same `Idempotency-Key`, sent 20 times at once | Exactly one `201` and 19 `200` replays, all naming the same order. The buyer is debited once |
| Low balance | 20 orders of a ₹10 coupon, each with its own key, against a ₹50 balance | Exactly 5 succeed and 15 get `409 insufficient_funds`. The balance never goes below zero at any point, checked against `balance_after` on every ledger entry, and the balance equals the ledger sum |
| Overlapping bookings | 20 requests for one room, every pair overlapping, all approved at the same moment | Exactly one `200` and 19 `409 booking_conflict`, each naming the winner. The 19 stay pending, and no two approved bookings overlap |
| Back-to-back bookings | 20 adjacent half-hour slots in the same room, all approved at the same moment | All 20 approved: the constraint blocks overlaps, not neighbours |

Each scenario runs 5 rounds by default, because a race that is lost only sometimes is still a bug. For more rounds, set `RACE_ROUNDS`, for example `RACE_ROUNDS=50 npm run test:race`. Any unexpected response, such as a `500`, shows up in the failure diff.

The test has been checked against deliberately broken code:
- With the row lock removed from collecting an order, the unique rule in the database still let only one coupon through, but the other 19 scans got `409` instead of replays, and the test failed.
- With the `wallet_no_overdraft` constraint dropped, all 20 payments went through against ₹50, and the test failed. That check was made when the scenario spent through payment QRs; coupon orders debit through the same ledger insert and the same constraint.
- With the `booking_no_overlap` constraint dropped, all 20 overlapping requests were approved, and the test failed.

The script creates its own accounts (emails ending in `@race.kaleido.test`) and room in the test database, which it rebuilds first, so nothing is left in the one the app uses. It refuses to run when `NODE_ENV=production`.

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

**Coupons**
- A voided coupon can never become active again, and a coupon's value and code cannot be edited.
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
- A pass's version only goes up by one with a new nonce. There is no cancelling a pass, as there is none for a registration; a pass withdrawn before that rule is still refused. A pass checks in at most once per event per campus day (`UNIQUE`); the check-in log is append-only.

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
| `0009_stalls.sql` | Stall profiles: `stalls` (kind, area, stall number, description; vendor accounts only), `stall_logos`, `stall_hours` (closed, or open from one time to another, per day) and `stall_items` (name, price, available; one name once per stall). The vendor role's description now says what a stall does in the app |
| `0010_announcements.sql` | `announcements`: title (1 to 60 characters), text (1 to 280), who sees it, start and end (the end after the start), who posted it. Rows are never deleted; ending one sets its end to now |
| `0011_notifications.sql` | `notifications`: for whom, the kind, the values its words are made from, a link and when it was read. Only marking read, once, may change a row, and rows are never deleted |

- **To change the schema,** add a file with the next number (`NNNN_short_name.sql`) and run `npm run db:migrate`.
- **Never edit a migration that has been applied.** The runner records each applied file in a `schema_migrations` table with a SHA-256 checksum. It refuses to run if an applied file has changed, been renamed or deleted, or if a new file is numbered below one already applied. Every database built from this repository then has the same history. Line endings don't count as a change.
- **All or nothing:** each file runs in its own transaction together with its `schema_migrations` row, so a migration that fails partway leaves nothing behind. Don't put `BEGIN` or `COMMIT` in a migration file.
- **One runner at a time:** an advisory lock makes a second runner wait, then find nothing left to do.
- **Forward only:** to undo a change, write a new migration that reverses it.
- **Older databases:** one built before migrations existed has tables but no `schema_migrations`. The runner refuses it and says to run `npm run db:reset` (which deletes all data).

`npm test` includes `test/migrate.test.js`, which checks each of these rules in throwaway databases.

## Database tables

`roles`, `users`, `wallets`, `ledger_transactions`, `ledger_entries`, `coupons`, `coupon_offers`, `coupon_orders`, `qr_tokens` (unused since stall payments left the app), `rooms`, `bookings`, `events`, `event_posters`, `event_slots`, `registrations`, `passes`, `check_ins`, `stalls`, `stall_logos`, `stall_hours`, `stall_items`, `announcements`, `notifications`, `audit_log`, `schema_migrations`. The [architecture doc](docs/ARCHITECTURE.md#the-data) has the diagram. Money is always stored as integer paise (₹1 = 100 paise).
