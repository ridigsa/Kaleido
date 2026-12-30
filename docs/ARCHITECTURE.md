# Kaleido architecture

How the platform is put together, how the data stays correct when many people act at once, and why each design choice was made.

## The system

```mermaid
flowchart LR
  subgraph People["Phones and laptops"]
    S[Students and visitors]
    O[Clubs and departments]
    V[Vendors]
    A[Admins]
    G[Gate staff]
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
| Database | `0003_events.sql` | Seat limits, uniqueness, slots inside bookings, pass rules | |

The older phases (wallet, QR payments, rooms, bookings) keep routes and services in `server/src/routes` and `server/src/services`, with SQL in the services. Moving them into modules is a separate refactor.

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
  users ||--o{ qr_tokens : "shows"
  rooms ||--o{ bookings : "booked as"
  users ||--o{ bookings : "requests"
  users ||--o{ events : "hosts"
  events ||--o| event_posters : "poster"
  events ||--|{ event_slots : "runs in"
  bookings ||--o{ event_slots : "holds"
  event_slots ||--o{ registrations : "seats"
  users ||--o{ registrations : "registers"
  registrations ||--o| passes : "pass"
  passes ||--o{ check_ins : "scanned"
  users ||--o{ audit_log : "acts"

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
    tstzrange slot "no two approved overlap per room"
    booking_status status
  }
  events {
    uuid id PK
    uuid host_id FK
    text title
    text details
    bigint fee_paise "shown, not collected"
    bool student_passes
  }
  event_slots {
    uuid id PK
    uuid event_id FK
    uuid booking_id FK "approved, the host's own"
    tstzrange span "inside the booking, no overlap per booking"
    int capacity "the room's"
    int registered_count "CHECK at most capacity"
  }
  registrations {
    uuid id PK
    uuid slot_id FK
    uuid user_id FK
    bool with_pass "set by trigger"
  }
  passes {
    uuid id PK
    uuid registration_id FK, UK
    text code UK
    int version
    text nonce
    pass_status status "revoked is final"
  }
  check_ins {
    bigint id PK
    uuid pass_id FK
    uuid event_id FK
    date checked_in_on "IST, UNIQUE with pass and event"
    text gate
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
```

The diagram shows the columns that carry rules. Every table is listed in the [README](../README.md#database-tables), and the full definitions are in [`server/db/migrations/`](../server/db/migrations/).

## How events work

### Venues come from room bookings

An event runs in one or more **slots**. Every slot sits inside an **approved room booking held by the event's host**:

1. The club or department requests a room (`POST /api/bookings`).
2. An admin approves it. The `booking_no_overlap` exclusion constraint guarantees that no two approved bookings of a room overlap.
3. The organiser creates the event with slots inside that booking.

Because slots live inside approved bookings, and slots in one booking can't overlap (`event_slot_no_overlap`), **a room is never double-booked or double-filled**. The `event_slots_guard` trigger enforces this on every insert and move, whichever code path does the write.

**Moving to a bigger room:**

```mermaid
sequenceDiagram
  actor Club
  actor Admin
  participant API
  participant DB as PostgreSQL
  Note over Club,DB: Slot 2 is 57/60 full. Consider booking a bigger room.
  Club->>API: POST /bookings (Auditorium, same time)
  Admin->>API: POST /bookings/:id/approve
  API->>DB: UPDATE bookings SET status = 'approved'
  Club->>API: PATCH /events/:id/slots/:slotId { bookingId }
  API->>DB: UPDATE event_slots SET booking_id = ...
  Note right of DB: event_slots_guard checks the new booking<br/>(approved, the host's, covers the slot),<br/>sets capacity from its room, and refuses<br/>a room smaller than the registrations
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

- **Signature:** HMAC-SHA256 with a key derived (HKDF, `pass-token-signing-v1`) from the server secret. It is separate from the payment QR key and the JWT key, so one kind of token can never stand in for another. It is compared in constant time.
- **Expiry:** the end of the slot.
- **Version and nonce:** stored on the pass. **Reissuing** adds 1 to the version and draws a new nonce and a new typed code, so every earlier QR and code stops working. **Revoking** is final, and the `passes_guard` trigger refuses any change after it.
- The token is rebuilt from the stored row whenever the holder opens their pass, so it doesn't need to be stored. Only the holder can open it; anyone else gets 404.

### Check-in at the gate

```mermaid
sequenceDiagram
  actor Gate as Gate staff (host or admin)
  participant API
  participant DB as PostgreSQL
  Gate->>API: POST /check-ins { token, gate }
  API->>API: format + HMAC (constant time)<br/>forged → 400, audited
  API->>DB: BEGIN, then SELECT pass ... FOR SHARE
  Note right of DB: a revoke or reissue now waits<br/>until this check-in is done
  API->>API: host's own event? active?<br/>current version and nonce? not expired?<br/>within 3 h before start until end?
  API->>DB: INSERT INTO check_ins ... ON CONFLICT<br/>(pass, event, IST day) DO NOTHING
  alt row inserted
    DB-->>API: check-in
    API-->>Gate: 201 admitted
  else already there
    API->>DB: SELECT today's check-in
    API-->>Gate: 409 Already checked in at 18:02 by North Gate
  end
  Note over API,DB: every refusal is written to audit_log<br/>in the same transaction, which commits
```

- **Once per day:** `UNIQUE (pass_id, event_id, checked_in_on)`, where `checked_in_on` is the date on the campus clock (Asia/Kolkata). When 20 gates scan one pass at once, one insert wins. The other 19 wait for it to commit, then find its row. `src/modules/events/check-in.test.js` checks this.
- **Manual fallback:** gate staff can look up a pass and check it in by the code printed under the QR. Codes are rate-limited more strictly than QR scans (30 per minute per account) because they are short enough to guess.

### Footfall

Footfall for a slot is the pass holders who checked in plus everyone registered without a pass, who are counted as attending. By hour, check-ins count at the hour they happened and passless registrations count at their slot's start hour. Both numbers are returned, so the total can be explained. Hours are cut on the campus clock: IST is UTC+5:30, so UTC hours would split every bucket at half past. Only the hosting organiser and admins can see footfall.

### The 95% warning

For each slot, organisers see registered/capacity and a warning once `registered × 100 ≥ capacity × 95`, for example "Slot 2 is 57/60 full. Consider booking a bigger room." The comparison is done in whole numbers to avoid rounding. Attendees only see whether a slot is full.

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

## Decisions and why

| Decision | Why |
| --- | --- |
| Rules that protect money, seats and rooms are enforced in PostgreSQL (constraints, triggers, exclusion constraints) | They hold under any concurrency and any code path, including a bug or a hand-written SQL statement. The API checks first only to give clearer messages. |
| Seat limit = a counter with `CHECK (registered_count <= capacity)`, updated by a trigger | Row locks queue concurrent registrations, so "count, then insert" can't race. It is the same pattern as the wallet balance that can't go below zero. |
| Slots live inside approved bookings | This reuses the booking approval flow and its no-overlap guarantee, so events can't collide in a room, and venue changes go through the admin as the user asked. |
| A booking with slots can't be cancelled | No event is ever left without a room. To change venue, move the slots first, then cancel. |
| Capacity is copied onto the slot and kept in step by triggers | The CHECK needs the limit on the same row as the counter. Triggers keep the copy correct after moves and room changes. |
| A pass is issued by a trigger | The pass rules can't be skipped, and the pass exists in the same transaction as the registration. |
| Signed tokens with a version and nonce, rebuilt on read | A scanner can reject a forged QR without the database. Reissuing invalidates old screenshots, and there's no token store to leak. |
| `FOR SHARE` on the pass during check-in | A revoke or reissue can't slip in between "checked active" and "recorded the check-in". |
| `ON CONFLICT DO NOTHING` for duplicate check-ins | The unique constraint still decides. Doing it this way lets the refusal be audited in a transaction that commits, and the error names the earlier gate and time. |
| Organisers and admins check people in, each organiser only at their own events | Gate access follows event ownership. Another club's pass is refused (403), and its code is not found (404). |
| `club` role covers clubs and departments, told apart by `users.org_type` | They have the same permissions. One role keeps the permission table small. |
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

## Known limits

- **Overnight slots:** a slot running past midnight spans two campus days, so one pass could check in once on each.
- **No registration cancelling:** attendees can't cancel a registration yet, and `registrations` is append-only.
- **Retries replay the callback:** a future transaction that sends a message or calls another service inside `withTransaction` would do it once per attempt. Such work belongs after the transaction commits.
- **4xx at `warn`:** a burst of refused requests (wrong passwords during an attack) is one line each. The rate limits cap how many.
- **Logs on stdout only:** no shipping or retention; the hosting platform has to collect them.
- **Lint covers `server/` only:** the client has no ESLint or Prettier yet.
- **Older phases' layout:** the earlier phases keep their SQL in services rather than repositories.
