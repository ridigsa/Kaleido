# Kaleido architecture

How the platform is put together, how the data stays correct when many people act at once, and why each design choice was made.

The three things the brief asks for come first: the [system diagram](#the-system), the [database schema](#the-data) and the [tech choices and why](#tech-choices-and-why). After them, each part is explained in depth: events, stalls, the admin pages, notifications, running it, and the web client, with a [table of design decisions](#decisions-and-why) and the [known limits](#known-limits) at the end. Fraud, concurrency, crowd-peak load and network drops are summed up on one page in the [security and failure note](SECURITY.md).

## The system

```mermaid
flowchart LR
  subgraph People["Phones and laptops"]
    S[Students and visitors]
    O[Clubs and departments]
    V[Vendors]
    A[Admins]
    G[Gate: the fest admins]
  end

  subgraph Client["React client (Vite)"]
    UI[Pages and forms]
  end

  subgraph API["Express API (Node.js)"]
    ID["Request id + request log<br/>(AsyncLocalStorage)"]
    MW["helmet, CORS, JSON body limit,<br/>authenticate, requirePermission"]
    R[Routes]
    C[Controllers: validate input with zod, shape output]
    SV["Services: rules, ownership,<br/>transactions (retried on 40001/40P01)"]
    RP[Repositories: SQL only]
    E["Error middleware:<br/>translate, log once, add requestId"]
    H["/health, /ready"]
  end

  DB[("PostgreSQL 17<br/>constraints, triggers,<br/>exclusion constraints")]
  LOG[["JSON log lines on stdout (pino)"]]
  LB[Load balancer or orchestrator]

  S & O & V & A & G --> UI
  UI -- "HTTPS + JWT" --> ID --> MW --> R --> C --> SV --> RP --> DB
  SV -. "throws AppError" .-> E
  DB -. "constraint errors" .-> E
  ID -. "one line per request" .-> LOG
  E -. "one line per error" .-> LOG
  LB -- "probes, SIGTERM" --> H
  H -. "SELECT 1" .-> DB
```

- **Client:** React, served by Vite in development. It talks to the API only.
- **API:** one Express process. Each request first gets an id and a logger bound to it, then goes through security headers, CORS, a body size limit, sign-in and a permission check before it reaches a route.
- **Database:** PostgreSQL holds every rule whose failure would cost money, a seat or a room. The API is built so that a bug in it can't break those rules, because the database refuses the write.

### Layers

The events module (`server/src/modules/events/`) follows the layering the rest of the code is moving to:

| Layer | File | Does | Never does |
| --- | --- | --- | --- |
| Routes | `routes.js` | Paths, permissions, rate limits, body parsers | Logic |
| Controller | `controller.js` | Validates params, query and body with zod; shapes the JSON response | SQL, business rules |
| Service | `service.js` | Who may do what, transactions, audit rows, turning outcomes into errors | SQL |
| Repository | `repository.js` | Parameterised SQL | Decisions |
| Database | `0003_events.sql`, `0007`, `0008` | Seat limits, uniqueness, slots inside bookings, pass rules, fees, approval | |

The older phases (wallet top-up, rooms, bookings) keep routes and services in `server/src/routes` and `server/src/services`, with SQL in the services. Moving them into modules is a separate refactor.

### A request, start to finish

0. `requestId` gives the request an id (kept from `X-Request-Id` if it is short and plain, otherwise a new UUID), returns it in the response header, and runs the rest of the request inside an `AsyncLocalStorage` context that holds the id and a logger bound to it. `logRequests` writes one line when the response ends.
1. `authenticate` checks the JWT signature, then reads the user from the database. The role, `is_active`, `token_version` and `must_change_password` come from the database, never from the token, so a role change, a sign-out-everywhere or a deactivation takes effect on the next request.
2. `requirePermission('event:manage')` checks the role against the table in `server/src/auth/permissions.js`.
3. The controller parses the input with zod. Bad input gets `400 validation_failed`, with the field paths.
4. The service checks ownership (for example, a club may only edit its own events), opens a transaction, calls the repository and writes an audit row in the same transaction. If Postgres aborts the transaction with a serialization failure or a deadlock, `withTransaction` runs it again.
5. Errors become `{ error: { code, message, details?, requestId } }`. Database constraint errors are translated in one place, `server/src/middleware/error.js`, which also logs each error, once, with the original error as its `cause`. Stack traces are never sent.

## The data

```mermaid
erDiagram
  roles ||--o{ users : "role"
  users ||--o| wallets : "owns"
  wallets ||--o{ ledger_entries : "moves"
  ledger_transactions ||--|{ ledger_entries : "has"
  users ||--o{ coupons : "holds"
  coupon_offers ||--o{ coupon_orders : "ordered as"
  users ||--o{ coupon_orders : "orders"
  coupon_orders ||--o| coupons : "collected as"
  users ||--o{ qr_tokens : "showed (unused now)"
  rooms ||--o{ bookings : "booked as"
  users ||--o{ bookings : "requests"
  users ||--o{ events : "hosts"
  events |o--o{ bookings : "booked for"
  events ||--o| event_posters : "poster"
  events ||--|{ event_slots : "runs in"
  bookings ||--o{ event_slots : "holds"
  event_slots ||--o{ registrations : "seats"
  users ||--o{ registrations : "registers"
  registrations ||--o| passes : "pass"
  ledger_transactions |o--o| registrations : "pays the fee of"
  passes ||--o{ check_ins : "scanned"
  users ||--o| stalls : "keeps (vendors)"
  stalls ||--o| stall_logos : "picture"
  stalls ||--o{ stall_hours : "open on"
  stalls ||--o{ stall_items : "sells"
  users ||--o{ audit_log : "acts"
  users ||--o{ announcements : "posts (admins)"
  users ||--o{ notifications : "is told"

  users {
    uuid id PK
    citext email UK
    text role FK
    org_type org_type "club or department, organisers only"
    int token_version "bump to revoke every token"
    bool must_change_password
  }
  rooms {
    uuid id PK
    text name UK
    int capacity
  }
  bookings {
    uuid id PK
    uuid room_id FK
    uuid requested_by FK
    uuid event_id FK "an approved event of the requester"
    tstzrange slot "no two approved overlap per room"
    booking_status status
  }
  events {
    uuid id PK
    uuid host_id FK
    text title
    text event_type
    text details
    bigint fee_paise "paid from the wallet, fixed once approved"
    bool student_passes
    event_review_status review_status "pending, then approved or rejected"
    text review_note "needed to reject"
  }
  event_slots {
    uuid id PK
    uuid event_id FK "an approved event"
    uuid booking_id FK "approved, made for this event"
    tstzrange span "inside the booking, no overlap per booking"
    int capacity "the room's"
    int registered_count "CHECK at most capacity"
  }
  registrations {
    uuid id PK
    uuid slot_id FK
    uuid user_id FK
    bool with_pass "set by trigger"
    bigint fee_paise "copied from the event"
    uuid fee_txn_id FK, UK "the fee payment"
  }
  passes {
    uuid id PK
    uuid registration_id FK, UK
    text code UK
    int version
    text nonce
    pass_status status "no new revokes"
  }
  check_ins {
    bigint id PK
    uuid pass_id FK
    uuid event_id FK
    date checked_in_on "IST, UNIQUE with pass and event"
    text gate "defaults to Main gate"
  }
  wallets {
    uuid id PK
    uuid owner_id FK
    bigint balance_paise "CHECK not below zero"
  }
  ledger_entries {
    bigint id PK
    uuid txn_id FK
    uuid wallet_id FK
    bigint amount_paise
  }
  stall_hours {
    uuid vendor_id PK
    date day PK
    boolean closed "closed, or both times set and different"
    time opens_at
    time closes_at "earlier than opens_at runs past midnight"
  }
  stall_items {
    uuid id PK
    uuid vendor_id FK
    text name "UNIQUE per stall, whatever the case"
    integer price_paise "Rs 1 to Rs 5,000"
    boolean available
  }
```

The diagram shows the columns that carry rules. Every table is listed in the [README](../README.md#database-tables), and the full definitions are in [`server/db/migrations/`](../server/db/migrations/).

## Tech choices and why

The brief fixes the stack as PERN: PostgreSQL, Express, React and Node.js. The choices were in how each is used and what goes with it.

| Part | Choice | Why |
| --- | --- | --- |
| Database | PostgreSQL 17 | The rules that protect money, seats and rooms live here as constraints, triggers, row locks and an exclusion constraint (with `btree_gist`), so they hold on every code path and in every race. A deferred constraint checks at commit that each ledger transaction balances. |
| Database access | `pg` with hand-written, parameterised SQL; no ORM | Correctness depends on the exact SQL: `FOR UPDATE` and `FOR SHARE` locks, `ON CONFLICT DO NOTHING`, and updates that carry their check in the `WHERE`. An ORM would hide those. Parameters keep SQL injection out. |
| Migrations | Numbered `.sql` files and a small runner, `server/scripts/migrate.js` | Each file runs once, in its own transaction, and is recorded with a checksum. The runner refuses to run if an applied file was edited, renamed or deleted, so every database built from the repository has the same history. |
| API | Node.js 22 and Express 5 | Express is small and well known, and version 5 passes errors from `async` handlers to the error middleware without wrappers. Node 22 has the rest built in: `crypto` for scrypt, HMAC and constant-time comparison, `AsyncLocalStorage` for request ids, `--watch`, `--env-file` and `node:test`. |
| Input checks | zod, on the server and in the client's forms | One schema both checks and parses the input, and a bad field gets `400 validation_failed` with its path. The form schemas mirror the server's limits, so most mistakes are caught before anything is sent. |
| Sign-in | JWT (`jsonwebtoken`) and scrypt password hashes | A signed token keeps the API stateless, so it can run as several copies. The token says only who you are: the role, the active flag and a token version are read from the database on every request, so a role change or "Sign out everywhere" takes effect at once. scrypt comes with Node, so there is no native module to build. |
| Pass and desk QR | HMAC-SHA256 signed tokens; `qrcode` draws them, `jsQR` reads them from the camera | A forged code is refused without a database read, and the version inside a pass's token makes an old code useless once the pass is reissued. Reading in the browser means the gate and the desk need only a phone, with a typed code when the camera fails. |
| Security middleware | helmet, cors and express-rate-limit | Standard security headers, one allowed browser origin, and limits on sign-in, password changes, typed pass codes and coupon collection. |
| Logs | pino, one JSON line per request on stdout | Fast, and every line carries the request id that the user sees with an error, so a failure can be traced. Any log collector can read stdout. |
| Client | React 19 with react-router, built with Vite | React is the R in PERN. Vite gives a fast dev server whose `/api` proxy keeps the client and the API on one origin, and splits the organiser and admin pages into chunks loaded only when first opened. |
| Server state | TanStack Query | Caching, refetching and loading states in one place. Reads are retried only after a dropped connection or a server error, and writes are never retried, so the client never sends a payment twice. |
| Forms | react-hook-form with zod | Field-by-field errors without re-rendering the page on every keystroke, from the same kind of schema the server uses. |
| Tests | `node:test` against a real Postgres database, rebuilt before every run; Vitest and Testing Library for the client | The server tests run into the real constraints and triggers, which a mocked database could not. The client tests use each page the way a person would, against a fake API that reads the server's own permission table. |
| Local setup | Docker Compose for Postgres | One command gives everyone the same Postgres 17, set to the campus time zone. |

## How events work

### Every event is approved first

Every event, free or paid, starts as a request that an admin approves or rejects. Only an approved event can have a room booked for it, and only then can it have slots, so attendees never see an event that wasn't approved: it has nothing to list or register for.

```mermaid
sequenceDiagram
  actor Club
  actor Admin
  participant API
  participant DB as PostgreSQL
  Club->>API: POST /events { title, eventType, feePaise, preferredStartsAt }
  API->>DB: INSERT INTO events (review_status 'pending')
  Admin->>API: GET /events?review=pending
  Admin->>API: POST /events/:id/review { decision, note }
  API->>DB: UPDATE events SET review_status = 'approved'
  Note right of DB: events_review_guard: only from pending,<br/>only by an admin, a rejection keeps its note,<br/>and the fee is fixed from approval
  Club->>API: POST /bookings { eventId, roomId, startsAt, endsAt }
  Note right of DB: bookings_for_approved_event: the club's own,<br/>approved event, never changed after
  Admin->>API: POST /bookings/:id/approve
  Club->>API: POST /events/:id/slots { bookingId, startsAt, endsAt }
  Note right of DB: event_slots_approved_event: an approved<br/>event, in a booking made for it
```

A rejection is final and carries a note the club sees; a club turned down sends a new request. The service checks each rule first to give a clear message (`event_not_approved`, `event_review_final`, `event_fee_locked`); the triggers in `0008_event_review.sql` hold them for any other code path. Events from before `0008` count as approved, and bookings from before it name no event.

### Venues come from room bookings

An event runs in one or more **slots**. Every slot sits inside an **approved room booking made for the event by its host**:

1. The club or department requests a room for its approved event (`POST /api/bookings`).
2. An admin approves it. The `booking_no_overlap` exclusion constraint guarantees that no two approved bookings of a room overlap.
3. The organiser adds slots inside that booking.

Because slots live inside approved bookings, and slots in one booking can't overlap (`event_slot_no_overlap`), **a room is never double-booked or double-filled**. The `event_slots_guard` trigger enforces this on every insert and move, whichever code path does the write.

**Moving to a bigger room:**

```mermaid
sequenceDiagram
  actor Club
  actor Admin
  participant API
  participant DB as PostgreSQL
  Note over Club,DB: Slot 2 is 57/60 full. Consider booking a bigger room.
  Club->>API: POST /bookings (this event, Auditorium, same time)
  Admin->>API: POST /bookings/:id/approve
  API->>DB: UPDATE bookings SET status = 'approved'
  Club->>API: PATCH /events/:id/slots/:slotId { bookingId }
  API->>DB: UPDATE event_slots SET booking_id = ...
  Note right of DB: event_slots_guard checks the new booking<br/>(approved, for this event, covers the slot),<br/>sets capacity from its room, and refuses<br/>a room smaller than the registrations
  DB-->>API: capacity 800, everyone keeps their seat
  Club->>API: POST /bookings/:oldId/cancel
  Note right of DB: bookings_keep_event_slots allows it<br/>only now that the old booking is empty
```

When an admin corrects a room's capacity, the `rooms_sync_event_slots` trigger carries the change to every slot in that room that hasn't ended. The change is refused if it would leave a slot with more people than seats.

### Registering takes a seat in one statement

```mermaid
sequenceDiagram
  actor Student
  participant API
  participant DB as PostgreSQL
  Student->>API: POST /events/:id/slots/:slotId/register
  API->>DB: INSERT INTO registrations (slot_id, user_id)
  Note right of DB: BEFORE: registrations_decide_pass<br/>reads the event FOR SHARE and sets with_pass
  Note right of DB: UNIQUE (slot_id, user_id)<br/>→ 409 already_registered
  Note right of DB: AFTER: registrations_take_seat<br/>UPDATE event_slots SET registered_count + 1<br/>CHECK registered_count ≤ capacity → 409 slot_full<br/>INSERT INTO passes if with_pass
  DB-->>API: registration (+ pass)
  API-->>Student: 201 with the pass QR, if any
```

When 20 people take the last seat at the same moment, their `UPDATE`s on the slot row queue behind one another. The first one commits. Each later one re-reads the row, finds it full, and fails the CHECK. Exactly one person gets the seat, with no application-level locking and no race window. `src/modules/events/registration.test.js` fires those 20 requests and checks this.

### Who gets a pass

| Who registers | Free event | Paid event |
| --- | --- | --- |
| Visitor | Pass | Pass |
| Student | Pass only if the organiser turned student passes on | Pass |

The `registrations_decide_pass` trigger decides this, so no code path can register someone without the pass they should have. The fee and the student-pass setting are locked once anyone has registered (`event_settings_locked`). Otherwise an event could turn paid after free registrations that came without passes. Registration holds the event row `FOR SHARE`, so an organiser changing the fee at the same instant waits, then sees the registration and is refused.

### Passes and the QR

The QR shows `KLP1.<pass id>.<version>.<expiry>.<nonce>.<signature>`:

- **Signature:** HMAC-SHA256 with a key derived (HKDF, `pass-token-signing-v1`) from the server secret. It is separate from the DoSM desk QR key and the JWT key, so one kind of token can never stand in for another. It is compared in constant time.
- **Expiry:** the end of the slot.
- **Version and nonce:** stored on the pass. **Reissuing** adds 1 to the version and draws a new nonce and a new typed code, so every earlier QR and code stops working. There is no cancelling a pass, as there is none for a registration. A few passes were withdrawn before that rule; they stay refused, and the `passes_guard` trigger refuses any change to them.
- The token is rebuilt from the stored row whenever the holder opens their pass, so it doesn't need to be stored. Only the holder can open it; anyone else gets 404.

### Check-in at the gate

```mermaid
sequenceDiagram
  actor Gate as Fest admin at the gate
  participant API
  participant DB as PostgreSQL
  Gate->>API: POST /check-ins { token }
  API->>API: format + HMAC (constant time)<br/>forged → 400, audited
  API->>DB: BEGIN, then SELECT pass ... FOR SHARE
  Note right of DB: a reissue now waits<br/>until this check-in is done
  API->>API: active? current version and nonce?<br/>not expired? within 3 h before start until end?
  API->>DB: INSERT INTO check_ins ... ON CONFLICT<br/>(pass, event, IST day) DO NOTHING
  alt row inserted
    DB-->>API: check-in
    API-->>Gate: 201 admitted
  else already there
    API->>DB: SELECT today's check-in
    API-->>Gate: 409 Already checked in at 18:02
  end
  Note over API,DB: every refusal is written to audit_log<br/>in the same transaction, which commits
```

- **Once per day:** `UNIQUE (pass_id, event_id, checked_in_on)`, where `checked_in_on` is the date on the campus clock (Asia/Kolkata). When 20 gates scan one pass at once, one insert wins. The other 19 wait for it to commit, then find its row. `src/modules/events/check-in.test.js` checks this.
- **Manual fallback:** the admins at the gate can look up a pass and check it in by the code printed under the QR. Codes are rate-limited more strictly than QR scans (30 per minute per account) because they are short enough to guess.

### Footfall

Footfall for a slot is the pass holders who checked in plus everyone registered without a pass, who are counted as attending. By hour, check-ins count at the hour they happened and passless registrations count at their slot's start hour. Both numbers are returned, so the total can be explained. Hours are cut on the campus clock: IST is UTC+5:30, so UTC hours would split every bucket at half past. Only the hosting organiser and admins can see footfall.

### Who registered

`GET /api/events/:id/registrations` gives an event's host and the admins each registration with the attendee's first name (cut from the full name in SQL), their student ID (none for guests), the slot, and where the pass stands: `none` (no pass needed), `ready`, `used` (checked in), `unused` (the slot ended first) or `withdrawn` (only the few passes cancelled before passes stopped being cancellable). The surname, email and balance never leave the database. A search matches the first name or student ID, or a whole pass code, but not a surname, so a search can't confirm one either. Wildcards in it are taken literally (`lib/sql.js`, shared with the wallet's search). The CSV is the same query and filters, capped at 10,000 rows; a name starting with `=`, `+`, `-` or `@` gets a leading apostrophe there, so a spreadsheet shows it rather than running it.

### Event statistics

`GET /api/events/stats` sums a club's events with slots (an admin's covers every event) in four queries and one function (`modules/events/stats.js`) that shapes them. Show-up is the pass holders who checked in over the passes held, counting only slots that have started: a slot still to come has nobody who could have come yet, so counting it would pull the rate down all evening. Registrations without a pass are left out of show-up, since nobody checks them in, but they count as footfall at their slot's start hour, as on the manage page. Days and hours are cut on the campus clock. Hours run from 06:00 to 05:00, so a 01:00 check-in sits after the evening it belongs to, and on a tie the busiest hour is the earlier one in that order. Registrations by day keeps the latest 30 days and fills the days with none, so the lines don't skip. No money is in the reply.

An admin can narrow the same reply to one host with `?host=`; the four queries already took the host as a parameter, so the filter is the same `$1` a club's own page uses. Anyone else's `host` is ignored rather than refused, so a club can only ever read its own events. Admins also get the hosts to pick from (every account that hosts an event with slots), and every reply carries `byDay.total`, all the events' registrations added up a day at a time, which the admin page draws as the whole fest's single line when no club is picked: hundreds of event lines would be unreadable, and one line is what the question "how is the fest filling?" needs.

### The 95% warning

For each slot, organisers see registered/capacity and a warning once `registered × 100 ≥ capacity × 95`, for example "Slot 2 is 57/60 full. Consider booking a bigger room." The comparison is done in whole numbers to avoid rounding. Attendees only see whether a slot is full.

## Stalls

Stalls are paid outside the app, with DoSM's paper coupons or by UPI, so a stall's record is only what buyers need to find it and know its prices: kind, area, stall number, a description, a picture, opening hours and a price list. The name stays the vendor account's organisation name, so Profile and the stall agree. Nothing in it moves money, and no buyer's name ever reaches a stall.

A stall row is made the first time its vendor opens the page, and a trigger lets only a vendor account own one. Opening hours are kept per fest day, where a fest day is any day with an event slot still to come, the same days the Events page offers; a day outside them is refused, so a typo can't fill some other date. A day is either closed or open from one time to another, and a closing time before the opening time runs past midnight, as late food stalls do; the database holds the same rule. The price list caps at 60 items: adding one locks the stall row first, so items added at once can't all slip under the cap. Item names are unique per stall ignoring case and outer spaces, through a unique index. An item is changed or removed only where both its id and the caller's stall match, so another stall's item answers 404, never 403. The picture is stored and checked as a poster is.

Students and guests see every stall of an active vendor account at `GET /api/stalls`: the stall's details, its hours for today and the fest days it has set, and only the items it marks available. The owner's name and email are not in it. The list comes in four queries whatever the number of stalls (stalls, items, hours, fest days), grouped in the service, and is sorted by name with the plain `C` collation so its order is the same on every database.

## Admin pages

The admin pages live in `server/src/modules/admin/`, with the same layers as events and stalls; the account list moved there from `routes/admin.js`. Each route asks for its own permission (`dashboard:view` for Home, `user:manage` for Users, `money:read` for Money, `audit:read` for the audit log), all of them admin-only. Announcements have a module of their own, `server/src/modules/announcements/`, since everyone reads them.

`GET /api/admin/home` is the day at a glance, cut on the campus clock: every slot starting today with its counts, how many slots are under way, today's check-ins and their hours, the event requests and room bookings waiting with the oldest of each, and the money that moved today by kind. Its five queries run side by side. A transaction's amount is the sum of its credits, so a top-up, an event fee and a coupon order each count once. Check-in hours run from the first check-in to the current hour with the quiet hours as 0, so the bars read as a timeline. The list of slots is not capped: a fest day has tens of slots, and the card scrolls if there are more.

The Rooms page keeps to the older `routes/rooms.js` and `services/rooms.js`, which it extends. `GET /api/rooms/timetable` lists one campus day's approved bookings by room; a booking that crosses midnight shows on both days. Switching a room off is refused while it has approved bookings still to come, so no approved event is left without a room. The check locks the room row (`FOR NO KEY UPDATE`) before it looks, the same lock approving a booking takes, and approving checks the room is still on. So when an approval and a switch-off land together one waits for the other, and the second sees the first: either the booking is approved and the switch-off is refused, or the room is off and the approval is refused. A test races the two six times and expects exactly one to go through each time. Pending requests for a room that is switched off stay pending; an admin can only reject them.

The audit log is read with keyset paging: each page is the 50 rows with an id below the last one shown, so rows written while an admin reads don't shift the pages, and a page costs the same however far back it is. The groups (sign-ins, accounts, money and so on) are rules on the action name in `modules/admin/audit-groups.js`, turned into one SQL `CASE` used both to filter and to count today's actions; the first rule that matches wins, so a paid event fee counts as money, not events. Rows written before stall payments were taken out (`qr.`) count as money. Each row is named after what it was about, looked up for the 50 rows on the page only: the event (for an event, slot, pass or booking), the room, the account, the coupon offer or the stall. The person search is an `ILIKE` on the actor's name and email, and on the email a failed sign-in tried; `%` and `_` in it are escaped, so they match only themselves. The page never reads the IP address or browser that each row also keeps.

On Users an admin switches accounts off and on and adds guest, club, department and vendor accounts; students still come from the list loaded before the fest. A new account gets a first password of 12 characters from letters and digits that can't be confused (no 0, O, 1, l or i), drawn with `crypto.randomInt`. It is sent once in the reply and stored only as its hash, and the account must change it at its first sign-in, as visitors loaded by the verification team already do. Its wallet comes from the `users` trigger and a vendor's stall row is made when they first edit it, so adding an account is one insert and its audit row. Switching an account off also raises its `token_version`, so the tokens it holds stop working at once and stay dead after it is switched back on. An admin can't switch off their own account, or the last admin that is on. That check locks every admin account that is on, in id order, before it counts them, so two admins switching each other off take the same locks in the same order: one waits, then sees the other's change and is refused. The dev database holds hundreds of admins from tests, so the test for the last admin switches the others off inside a transaction and rolls it back. The list is searched in the browser: a few thousand accounts arrive in one reply, and the table draws 100 at a time.

Money follows the three things the ledger is used for: top-ups (from MOCK_GATEWAY into a wallet), event fees (wallet to FEST_FEES) and coupon orders (wallet to COUPON_FLOAT). Each has a single credit leg, so a transaction's amount is that leg, and the transaction list pages by its ledger entry id the same way the audit log pages by its id. The add-up check rests on how money moves: it only enters through a top-up, and everything else moves it between wallets, so what sits in people's wallets, FEST_FEES and COUPON_FLOAT should be exactly everything ever topped up. If it isn't, money moved some other way (an adjustment, say), and the page says so instead of hiding it. The day totals and the balances are read in one `REPEATABLE READ, READ ONLY` transaction, so a top-up landing between the two reads can't make an honest ledger look wrong. A payer is shown by first name only; the event title and coupon label come from the transaction's own metadata, written when it was paid, so renaming an event later doesn't change what an old payment says it was for.

An announcement's state is never stored: it is scheduled before its start, showing between its start and end, and ended after, each read from the database clock, so nothing has to flip it at the right moment. Ending one sets its end to now, and only while it is showing; changing one is allowed only before it starts, so what people have already seen is never rewritten. Both checks sit in the `UPDATE`'s `WHERE`, so a change and the start arriving together can't both win, and a refusal is `409`. Ending checks "still showing" against the clock (`clock_timestamp()`), not `now()`: when two admins press End now at once, the second waits on the row and is checked again after the first commits, and its `now()`, the start of its own transaction, can be earlier than the end the first just set, which would let both through. Rows are never deleted (the same trigger as the audit log refuses it), and posting, editing and ending are each audited with the title. Who sees one is a single audience; each role reads the ones for everyone plus its own group (clubs, departments and DoSM share organisers), and admins, who see every announcement on their page, get only those for everyone on Home. The strip asks only on the person's landing page, once a minute, and a hidden one is remembered in the browser, not on the server: it is one device's choice and needs no table.

## Notifications

A notification is one line telling a student, a guest or a club that something of theirs changed. `notify(db, { userIds, kind, details, link })` in `server/src/modules/notifications/` writes it with the transaction that makes the change, so a change that fails or is refused (an event already decided, a room approval that loses to an overlapping booking, a full slot) tells nobody, and nobody is told about a change that then rolls back. Four places call it:

| Change | Who is told | Kind |
| --- | --- | --- |
| An admin decides an event request (or creates an event for a club, which approves it) | the host | `event_approved`, `event_rejected` with the note |
| An admin decides a room booking | the club or department that asked | `booking_approved`, `booking_rejected` with the note |
| An organiser moves a slot to another room or time | everyone registered for it | `slot_moved`, with where and when it was before |
| A registration takes a slot to 95% full | the host | `slot_nearly_full` |

`notify()` takes whoever is affected and keeps only the roles that get notifications (the `notification:read` list), so callers don't repeat that rule. Admins get none: the waiting counts on Home already tell them what needs them. Vendors and DoSM have nothing that changes under them. `details` keeps the values the words are made from as they were at the time (the title, the room, the times, the note, the counts), and the client turns them into a sentence on the campus clock, so the server stores no wording.

The 95% one fires once per slot and capacity. A registration raises `registered_count` through the trigger in 0003, which holds the slot's row lock until commit, so registrations for one slot take turns; each then reads the count it made, and only the one where `count − 1` was under 95% and `count` is at or over it tells the host. Registrations are never withdrawn, so the count never falls back and crosses again; a move to a bigger room can lower the share, and the next crossing there is a new one. Reading the count from before the insert would not work: four registrations arriving together all read the same number.

A notification is never deleted, and only `read_at` may change, once, from unread to read; a trigger refuses anything else, as the audit log's does. Reading and marking read always filter on the caller's own id, so someone else's id in `POST /api/notifications/read` is ignored rather than answered with an error that would say it exists. The list pages by id (each page is the ones below the last id shown), so new ones arriving while someone reads don't shift the pages.

The bell asks for the count once a minute, the same as the announcement strip, and fetches the latest 8 only when opened. There is no push, email or SMS.

## Running it: ids, logs, retries, probes and shutdown

```mermaid
sequenceDiagram
  participant Client
  participant ID as requestId + logRequests
  participant Route as Route / service
  participant Tx as withTransaction
  participant DB as PostgreSQL
  participant Err as Error middleware
  participant Log as Log (stdout)

  Client->>ID: request (maybe X-Request-Id)
  ID->>Route: next(), inside the request context
  Route->>Tx: run the transaction
  Tx->>DB: BEGIN ... COMMIT
  DB-->>Tx: 40001 serialization failure
  Tx->>Log: warn "transaction aborted, retrying" (with requestId)
  Tx->>DB: BEGIN ... COMMIT again, after 10-20 ms
  DB-->>Tx: 23505 unique violation
  Tx-->>Route: throws
  Route-->>Err: the error
  Err->>Log: warn "request refused" with code and cause (once)
  Err-->>Client: 409 { error: { code, message, requestId } } + X-Request-Id
  ID->>Log: info "request completed" (route, status, durationMs)
```

**Request context.** `AsyncLocalStorage` carries `{ requestId, log }` across every `await` of a request. `log()` in `server/src/lib/request-context.js` returns the request's logger anywhere in the code, so a retry warning from `withTransaction` carries the same `requestId` as the request line, without `req` being passed down.

**What is logged.** The request line has a fixed set of fields (`requestId`, `userId`, `role`, `method`, `route`, `status`, `durationMs`). No body, header or URL is logged. The route is the matched pattern, because URLs carry ids and, for `/api/passes/lookup?code=`, a pass code. Express resets `req.baseUrl` when an error leaves a router, so each router is mounted behind `rememberMountPath`, which keeps the prefix for failed requests. pino also blanks `password`, `token`, `payload` and `authorization` keys as a second guard.

**Errors, logged once.** Services and routes throw; only the error middleware logs. A refusal (4xx) is a `warn` line with the code, the reason and a short cause (the Postgres code and constraint). A failure (5xx) is an `error` line with the stack and the whole `cause` chain. A JSON body that won't parse is logged without the parser's message, because that message quotes the start of the body.

**Retries.** `withTransaction` treats `40001` and `40P01` as "another transaction got in the way". It rolls back, waits a random 10-20 ms (then 20-40, then 40-80), and runs the whole callback again on a fresh connection, at most 3 times. After that the error reaches the client as `503 try_again`. A connection whose `ROLLBACK` fails is closed instead of being returned to the pool.

**Probes.** `/health` answers without the database: a database outage should take the instance out of rotation, not get a working process restarted. `/ready` runs `SELECT 1` with a 2 second limit and says `503 not_ready` otherwise. Both log at `debug`, so probes every few seconds don't bury real traffic.

**Shutdown.** On `SIGTERM` (or `SIGINT`), `server/src/lib/shutdown.js`:
1. stops accepting connections and closes idle keep-alive ones, sweeping again every 100 ms as running requests finish, so an idle connection doesn't hold the stop for its keep-alive timeout;
2. waits for the requests in flight to send their responses;
3. closes the database pool, so no request loses its connection halfway through a transaction.

After 10 seconds it closes the remaining connections and the process exits with code 1. A second signal while draining changes nothing.

## The web client

The client is a React app built with Vite. It holds no rules of its own: every page asks the API, and the API decides. The client's job is to show the answer quickly and to make failures traceable.

```mermaid
flowchart LR
  subgraph Page["A page"]
    F["Form<br/>react-hook-form + zod"]
    V["View<br/>loading, empty, error"]
  end
  Q[("TanStack Query cache<br/>keys like ['events', 'detail', id]")]
  A["api.js<br/>token, JSON, ApiError"]
  S[Express API]

  F -- "mutation" --> A
  V -- "useQuery" --> Q
  Q -- "fetch on miss or stale" --> A
  A -- "/api via Vite proxy" --> S
  S -- "JSON or { error: { code, message, details } }" --> A
  A -- "data or ApiError" --> Q
  F -- "on success: invalidate keys,<br/>or write the returned row" --> Q
```

### Pages and who sees them

`App.jsx` holds the routes. `Allowed` wraps each page that needs a permission and shows "not available for your account" otherwise. The permission list comes from `GET /api/auth/me`, which builds it with the same `permissionsFor` the server checks against, so the menu and the guards can't drift from the server. They are a convenience only: the server checks every request.

Organiser and admin pages (bookings, event management, the gate), the wallet and the DoSM desk are loaded only when first opened. Attendees never download the organiser pages. The QR reader (jsqr with the camera component) is a 132 kB chunk of its own, shared by the gate page and the Coupons page, which loads it only when Collect is pressed.

### Server state and forms

- **Queries:** keys are grouped by domain (`events`, `schedule`, `bookings`, `rooms`, `wallet`, `coupons`), so one mutation can refresh everything it affects. Registering invalidates `events` and `schedule`; approving a booking invalidates `bookings` and `rooms`; approving an event invalidates the `events` lists, so the admin's queue and the club's list both catch up; ordering a coupon invalidates `coupons` and `wallet`.
- **Writes that return the row:** editing an event returns the whole event, so the event's page and My events write it straight into the cache instead of fetching again. Both edit the poster and slots through the same parts (`components/EventEditing.jsx`) and share the event's cache entry, so a slot added on one shows on the other.
- **Retries:** only network failures and 5xx responses are retried, at most twice. A 4xx is an answer, and retrying it would repeat the same refusal.
- **Forms:** react-hook-form with zod schemas that mirror the server's limits (booking length 15 minutes to 12 hours, title length, a fee of at most ₹1,00,000 with at most two decimals). They catch mistakes before a request is sent. The server validates again and its message is shown if it still refuses.
- **Filters in the URL:** the event list keeps search, dates, sort and page in the query string, so the back button and shared links work.

### Errors you can trace

`api.js` turns every error response into an `ApiError` with `status`, `code`, `message`, `details` and `requestId` (from the body or the `X-Request-Id` header). A network failure becomes `network_error` with status 0. Pages show the message, and a small line under it shows the code and the request ID, which is what to search the server log for. Two codes change where the user is: a 401 on a signed-in session signs out, and `password_change_required` sends the user to the change-password page.

### Time

Every date and time is shown on the campus clock, `Asia/Kolkata`, whatever the device's time zone. Times are written to the API as ISO strings with a fixed `+05:30` offset, which is safe because India has no daylight saving. Times use `hourCycle: 'h23'`, because some browsers turn `hour12: false` into "24:00" at midnight.

### The gate screen

```mermaid
stateDiagram-v2
  [*] --> Ready
  Ready --> Checking: QR read or code typed
  Checking --> Admitted: 201
  Checking --> Refused: 4xx with its code
  Checking --> Unreachable: network error or 5xx
  Admitted --> Ready: Next person
  Refused --> Ready: Next person
  Unreachable --> Ready: Next person
```

- **One result at a time:** the camera stops reading while a check is in flight or a result is showing. The result card stays until "Next person", so the person at the gate can see it, and focus moves to that button. Afterwards focus goes back to the code box after a typed code, or to the scanner after a scan, so a phone's keyboard never covers the camera.
- **No double reads:** after "Next person", the same QR is ignored until it has been out of view for 4 seconds, since it is probably the same person still holding up their phone.
- **Safe to retry:** if the API can't be reached, the card says so and that a second try can never admit anyone twice. The database's one-check-in-per-day constraint is what makes that true.
- **Readable at arm's length:** the cards are full-width green or red with a large title. White text measures 5.0:1 on the green and 6.5:1 on the red; WCAG AA needs 4.5:1. The title says the outcome in words, so colour is never the only signal.
- **Camera fallback:** the camera needs a secure page (localhost or HTTPS) and the user's permission. When either is missing the screen says which, and the typed code works the same way.
- **The day at a glance:** checked in today, slots open and pass holders still to come sit at the top, and beside the scanner each open slot shows how many of its pass holders are in. `GET /api/check-ins/today` gives all of it; the page asks again every 30 seconds and after each admission.
- **No gate name:** an earlier version asked each device to name its gate. The fest has one gate team, so check-ins are recorded at `Main gate` unless a name is sent.

### Footfall

The manage page shows footfall as tables with thin bars inside the rows, not a separate chart. The numbers are in the table, so a screen reader or a colour-blind organiser reads the same figures. By hour, each bar has two parts: people checked in (blue) and people registered for slots that need no pass (orange), with a legend in the column header. It refreshes every 30 seconds while the page is open.

### Event statistics

Registrations by day is a hand-drawn SVG line chart (`components/DayLines.jsx`), not a chart library, as with footfall. With several events in one colour each the lines could not be told apart in the brand greens: a palette check found forest and sage too close in lightness and too dull to be two categories, and sage on cream is under 3:1. So the chart highlights one event in the darkest green and draws the rest as thin grey lines behind it, with a legend, an end label and a dot on its first slot; Highlight picks which. The numbers never rest on colour alone: the svg is focusable and arrow keys move a crosshair whose tooltip reads the day aloud, and Show as a table lists every day. The y axis shows whole numbers only. Who came and Busiest hours are figures and table rows with thin bars, like footfall.

### Tests

The server tests run the real API in-process against a real Postgres database, but never the one in `DATABASE_URL`. `scripts/test.js` drops `kaleido_test` (or whatever `TEST_DATABASE_URL` names) on the same server, creates it again, applies every migration and then starts `node --test` with `DATABASE_URL` pointed at it. `test/support.js`, which every test that writes goes through, exits at once if the database's name doesn't end in `_test`, so a test run straight with `node --test` can't write to the demo's data either. Rebuilding on every run means each run starts from an empty, current schema, and a migration that fails on an empty database fails the tests. The tests still share one database within a run, so they count "at least" and make their own accounts, rooms and events. `migrate.test.js` makes and drops scratch databases of its own on the same server.

Page tests use Vitest and Testing Library in jsdom. `fetch` is replaced by a small fake API (`client/src/test/fake-api.jsx`) that matches routes like `GET /api/events/:id` and records every call, so tests check what was sent as well as what is shown. The role permissions in the fake come from the server's own `permissions.js`. A separate test draws a pass QR with the same library and settings as My schedule and checks that jsqr reads back the exact token.

## Decisions and why

| Decision | Why |
| --- | --- |
| Rules that protect money, seats and rooms are enforced in PostgreSQL (constraints, triggers, exclusion constraints) | They hold under any concurrency and any code path, including a bug or a hand-written SQL statement. The API checks first only to give clearer messages. |
| Seat limit = a counter with `CHECK (registered_count <= capacity)`, updated by a trigger | Row locks queue concurrent registrations, so "count, then insert" can't race. It is the same pattern as the wallet balance that can't go below zero. |
| Every event, free or paid, is approved by an admin before it gets rooms or slots | The fest office decides what runs on campus, as the user asked. Gating rooms and slots, instead of adding a visibility flag, means an event that wasn't approved has nothing to list or register for, so no query has to remember to hide it. |
| A booking names the event it is for | The admin approving a room sees what it is for, a slot can only use rooms booked for its own event, and the club's bookings read by event. Older bookings name none and keep working. |
| The fee is fixed when an admin approves the event | The admin approves the event with its price, so a change afterwards would skip that check. It also means nobody's fee changes while they register. |
| A rejection is final; the club sends a new request | One decision per request keeps the audit trail plain, and a request can't come back changed without the admin seeing it as new. |
| An admin who creates an event approves it in the same step | The creator and the approver are the same person; a second click would add nothing. |
| Slots live inside approved bookings | This reuses the booking approval flow and its no-overlap guarantee, so events can't collide in a room, and venue changes go through the admin as the user asked. |
| A booking with slots can't be cancelled | No event is ever left without a room. To change venue, move the slots first, then cancel. |
| Capacity is copied onto the slot and kept in step by triggers | The CHECK needs the limit on the same row as the counter. Triggers keep the copy correct after moves and room changes. |
| A pass is issued by a trigger | The pass rules can't be skipped, and the pass exists in the same transaction as the registration. |
| Signed tokens with a version and nonce, rebuilt on read | A scanner can reject a forged QR without the database. Reissuing invalidates old screenshots, and there's no token store to leak. |
| `FOR SHARE` on the pass during check-in | A reissue can't slip in between "checked active" and "recorded the check-in". |
| `ON CONFLICT DO NOTHING` for duplicate check-ins | The unique constraint still decides. Doing it this way lets the refusal be audited in a transaction that commits, and the error gives the earlier time. |
| Only the fest admins check people in; organisers look up and reissue passes for their own events | The gate is one team at the fest entrance, not a desk per club. An organiser still helps their own attendees with a lost QR, and sees only a first name and student ID; another club's pass code is not found (404). |
| No cancelling a pass | It matches registrations, which can't be cancelled or refunded. Reissuing covers a lost or leaked QR. |
| `club` role covers clubs and departments, told apart by `users.org_type` | They have the same permissions. One role keeps the permission table small. |
| Visitors have a wallet; clubs and departments don't | Visitors top up to buy coupons and pay for paid events. Clubs are funded by the students' union outside the app, so a club wallet would only ever show nothing. |
| Wallet history pages by ledger entry id, not by page number | Entry ids only grow, so a page that starts "before entry 812" never repeats or skips a line while new payments arrive. |
| Stalls are paid outside the app, with paper coupons from the DoSM desk or by UPI | That is how the fest's stalls take money, and the app can't follow either as it happens. Payment QRs were built first and then taken out, so the app shows nothing it can't know: no stall wallet, scanner or sales figures. A wallet pays only for paid events and coupons. |
| First sign-in must change the password (`must_change_password`) | Visitors get their first password from another student body. It is checked on every request in `authenticate`, so an old token can't skip it. |
| Posters stored in their own table, checked by magic bytes, at most 1 MB | Event rows stay small for lists. A renamed file can't be served as an image. No file storage service or upload library is needed. |
| Numbered, checksummed migrations | Every database has the same history, and an edited migration is refused. |
| Retry the whole transaction on `40001` and `40P01`, 3 times, with a random wait | These errors mean another transaction got in the way, and the same work usually succeeds a moment later. The random wait stops two losers retrying in step. The cap keeps a request that keeps losing to about 140 ms of waiting. Every transaction callback does only database work, so running it again is safe. |
| `503 try_again` when the retries run out | The request was fine; the server was busy. 503 tells the client to try again, where 500 would look like a bug. |
| Request id from `AsyncLocalStorage`, not passed as a parameter | Every log line of a request carries its id, including lines from deep in a service, without threading `req` through every function. |
| An incoming `X-Request-Id` is kept only if it is 1 to 128 of `A-Za-z0-9._:-` | A proxy's id can follow the request across systems, but a client can't put line breaks or markup into the logs. |
| pino, JSON lines on stdout | Machine-readable, cheap, and the platform collects stdout. No log files to rotate. |
| Log a fixed set of fields, and the route pattern instead of the URL | Secrets travel in bodies, headers and query strings; none of those is logged, so none can leak. Redaction is a second guard, not the plan. |
| Log each error once, in the error middleware, with its `cause` | One failure is one line, so counts are honest and nothing is logged twice by a catch-log-rethrow. The cause keeps the Postgres code and constraint behind a translated error. |
| `/health` doesn't touch the database, `/ready` does | Liveness restarts a stuck process; readiness takes an instance out of rotation. A database outage should do the second, not the first. |
| Shutdown: stop accepting, drain, then close the pool, within 10 s | Requests already running finish with their database connections intact. The cap means a stuck request can't keep the process alive forever. |
| ESLint and Prettier on `server/`, `no-console` in `src/` | One style, checked by `npm run lint`. `no-console` keeps every API log line structured and tagged with its request id. |

| Server state in TanStack Query, no global store | The server owns the data. A cache with keys and invalidation is all the client needs, and stale data refreshes itself. |
| Check-in QR read in the browser with jsqr, with typed codes as the fallback | Works on any phone with a browser, with no app to install. The typed code covers a broken camera, a cracked screen or a refused permission. |
| Fixed `+05:30` offset instead of a time zone library | India has no daylight saving, so the offset never changes. One less dependency. |
| Footfall as table rows with bars | The exact numbers stay readable without hover, colour or a chart library. |
| Organiser pages loaded on first use | Attendees, the largest group, download less. |
| Colour tokens by role (card, text, strong…), and dark mode swaps their values | Pages never name a palette colour, so one set of rules serves both themes. Dark mode swaps cream with forest and mist with moss, and every text pair keeps at least 4.5:1. |
| Text goes on cards or at the top of the page, never on the low end of the ombre | The bottom of the gradient is too dark (light theme) or too light (dark theme) for text. The map credits sit inside their cards for that reason. |
| Red only for errors and danger; warnings use a strong edge on a soft green | The five greens are the whole palette, and red keeps one meaning. |
| Side panel per kind of account, still filtered by permission | The order and names fit each role (a guest's wallet page is "Transactions", as in the page draft), and a page can't show to a role the server would refuse. |
| DM Sans bundled from npm, not loaded from a font service | The default Content Security Policy allows only fonts from the app itself, and no request leaves the campus network for it. |
| Student ID and faculty adviser have no edit endpoint | They come from college records when the account is loaded. A CHECK keeps each on the right kind of account, and student IDs are unique whatever the letter case. |
| The schedule's day runs 09:00 to 02:00, and a slot starting before 05:00 belongs to the night before | A midnight jam is part of that evening's programme, which is how people plan a fest night. The registrations table still shows each slot's real date. |
| A pass's "Used" comes from its latest check-in, read with the schedule | One subquery on an indexed column; no new column to keep in step with `check_ins`. |
| Headline venues are a flag on the room, not a list of names in code | Renaming a room or adding a second stage is a data change. |
| "Filling fast" at 80% of a slot taken; the organiser warning stays at 95% | Attendees need the nudge earlier than organisers need to book a bigger room. |
| Events load 24 at a time with "Show more", not numbered pages | Headliners and the club groups read as one list; page numbers would cut a club's events in two. |
| The open event is a drawer named in the URL (`?event=`) | Back closes it, a link to it can be shared, and the event's own page still works in a new tab. |
| A top-up's Idempotency-Key is made when the amount is chosen and kept until it succeeds | Pressing Add money again after a timeout or a 503 sends the same key, so the server returns the first result instead of charging twice. A new amount or a finished top-up gets a new key. |
| The desk QR's countdown runs from when it arrived, by the device's own clock (`countdown.js`) | A desk screen set to the wrong time still shows the right number of seconds. |
| An event's fee is paid in the registration's own transaction, into one `FEST_FEES` wallet | A full slot or a short balance undoes both, so nobody pays for a seat they didn't get. Clubs have no wallets, and the students' union pays them out of `FEST_FEES` outside the app. |
| The fee's ledger key is `event-fee:<slot>` | A person registers for a slot once, so the slot is a natural key: a second try, even at the same moment, finds it taken and pays nothing. No client key is needed. |
| A trigger checks a paid registration against its payment | The fee, the payer and the two wallets are checked where no code path can skip them. The event row is held `FOR SHARE` by the pass trigger that runs first, so the fee can't change between the check and the commit. |
| Paying asks once more on the event page | Money leaves the wallet and can't come back, so one click must not do it. |
| Coupon orders are their own table, not a new coupon status | A coupon must exist and be spendable the moment it is made; an order is money paid for one not yet handed over. Keeping them apart left the coupon rules and triggers untouched. |
| An order pays at once; the coupon is made at the desk | The money is safe in `COUPON_FLOAT` while the order waits, and the desk scan only has to prove the buyer was there. |
| The desk QR is shared by the queue and changes every 30 seconds | One code on a screen serves a line of people. Its short life, not single use, stops a photo being collected from elsewhere, and its own signing key keeps it apart from event passes. |
| The desk screen asks for a new QR every 20 seconds, and the buyer's phone ignores any QR not starting `KLC1.` | Ten seconds of overlap means the code on screen is never one about to expire. A pass in view of the camera is never sent as a collection. |
| A six-character typed code under the desk QR, changing every minute, with the last one still accepted | It covers a refused permission or a broken camera, as the typed pass code does at the gate. Typing takes longer than scanning, so it lives longer than the QR, and the one just replaced still counts. It is an HMAC of the desk and the minute, so nothing is stored, and the server tries each working desk's current and last code. |
| Collecting is a dialog over the Coupons page, opened from the waiting order | The buyer is standing at the desk; one press opens the camera for that order, and the result stays until Done, like the gate's result card. |
| Closed and ended offers fold away on the desk | They pile up over a fest; the open ones are what DoSM works with. |
| Six or seven phone tabs keep their words and shrink them slightly | "Schedule" and "Coupons" are clearer than further abbreviations, and at 0.62 rem they fit the 47 to 55 px a tab gets on a 375 px phone. |
| Money in and out differ by sign and weight, not red and green | Red stays for errors, and the sign reads the same for colour-blind people and screen readers. |
| My events opens the picked event under its tiles, with the event in the URL (`?event=`) | A club checks and changes several events in a sitting; staying on one page keeps the others in view, and the URL keeps the back button and shared links working. The full page at `/manage/:id` stays for details, the admin's decision and the hour-by-hour footfall. |
| Event requests holds the form, the requests and the club's coming room bookings on one page | Applying, waiting and booking are one flow for a club; seeing where each request stands next to the form answers "did it go through?" without a second page. The panel's separate Room bookings tab went, since this page links to the full list. |
| A request's poster uploads after the request is in, and a failed upload doesn't undo it | The poster endpoint needs the event, and a request is worth keeping without one; the page says the poster failed so it can be added from My events. |
| Organisers see attendees by first name and student ID only | It is enough to tell two people of the same name apart at the door, and it keeps what Profile promises attendees. The admins at the gate see the full name to check a pass is its holder's. |
| Registrations page by event, with the list paged and the CSV unpaged | An organiser works one event at a time. Paging keeps a 1,000-seat event quick on a phone; the download is for a spreadsheet, so it takes every matching row at once. |
| Show-up counts only passes in slots that have started | A registration without a pass has nothing to scan, so it can't be counted as missing; a slot still to come would read as everyone missing. |
| A stall's hours are set per fest day, not as one daily time | Stalls keep different hours on the opening day, a headliner night or the last day. Fest days come from the event schedule, so there is no separate fest calendar to keep in step. |
| A student's eight phone tabs keep their words, smaller still | Stalls made eight tabs, about 41 px each on a 375 px phone. "My passes" says Passes there, and from eight tabs the words drop to 0.57 rem, so Schedule and Coupons fit whole instead of trailing off. |
| Admins land on Home, everyone else on Events | An admin's first question on a fest day is what is on and what needs them; attendees and organisers come for the events. |
| A stall marks an item unavailable rather than removing it | A dish that runs out comes back the next day; the switch keeps its price and place in the list. |
| Statistics highlight one event at a time instead of a colour per event | The brand greens don't make a set of distinct series colours, and adding non-brand colours would clash with the rest of the app. One dark line on grey context reads at once, and the table and keyboard readout carry every number. |
| Campus maps as JPEGs in `public/`, not PDFs | Phones show an image inline and can zoom it; a PDF opens a separate viewer. Both maps come to about 1.5 MB, and the second loads only when scrolled to. |
| Notifications are written in the same transaction as the change | A notification for a change that then rolled back would tell someone something that never happened; writing one after the commit could be lost if the process stopped in between. One more insert in a transaction already open costs little. |
| The bell asks once a minute; no push | A room move or a decision is news within the minute; a socket server would be one more thing to run and scale for that. The count is one indexed query per person. |
| Admins, vendors and DoSM get no notifications | Home's waiting counts already tell admins what needs them, and nothing changes under a vendor or the DoSM desk that someone else decides. |
| The tests get their own database, rebuilt before every run | The admin pages show every row, so test accounts and events in the demo's database crowded out the demo. A real Postgres keeps the constraint, lock and race tests honest, and rebuilding from the migrations each time proves they still build a working schema from nothing. |

## Known limits

- **An approval covers the event as it is when the admin clicks:** if the club edits the fee in that same moment, the admin approves the new amount without having seen it. The fee is fixed from then on, and the audit log has both the edit and the approval.
- **One busy fees wallet:** every paid registration locks the `FEST_FEES` row for the rest of its transaction, so paid registrations across all events take turns. Each holds it for a few milliseconds; at fest scale that is fine, and splitting the wallet per event is the way out if it isn't.

- **Overnight slots:** a slot running past midnight spans two campus days, so one pass could check in once on each.
- **No registration cancelling:** attendees can't cancel a registration yet, and `registrations` is append-only.
- **Retries replay the callback:** a future transaction that sends a message or calls another service inside `withTransaction` would do it once per attempt. Such work belongs after the transaction commits.
- **4xx at `warn`:** a burst of refused requests (wrong passwords during an attack) is one line each. The rate limits cap how many.
- **Logs on stdout only:** no shipping or retention; the hosting platform has to collect them.
- **Lint covers `server/` only:** the client has no ESLint or Prettier yet.
- **Older phases' layout:** the earlier phases keep their SQL in services rather than repositories.
- **Camera on real phones:** the QR reader is tested by decoding a drawn QR, not yet with a phone camera at a real gate or at the DoSM desk.
- **Typed desk codes last longer than the QR:** a code read out over the phone works for up to two minutes, where a photo of the QR stops after 30 seconds. The buyer still had to pay for the order first, so the most it allows is collecting your own coupon without standing at the desk.
- **Admins and new events:** admins can manage any event, but the New event page is only for clubs, so an admin can't create an event for a club from the web app.
