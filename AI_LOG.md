# AI log

Each prompt given to the AI coding assistant during development, with a one-line summary of the work it did. Oldest first.

## 2026-12-27

**Prompt:** Plan migrations

**Work:** Explored how the schema is applied today (one `schema.sql`, loaded by Docker on first start and by `db:reset`) and proposed a plan for numbered, checksummed migrations. No code changed; waiting for approval.

**Prompt:** Approve plan

**Work:** Moved `schema.sql` to `db/migrations/0001_initial.sql`, added a migration runner (`npm run db:migrate`) with checksums, per-file transactions and an advisory lock, rebuilt `db:reset` on it, removed the Docker schema mount, added 9 migration tests and updated the docs.

**Prompt:** Follow the project rules file, including plan first. Implement guest management as a new `guests` module.

> Requirements:
> - Guest or performer registration by club or admin: name, type (guest, performer, speaker), contact details (mock, no real personal data), assigned event and slot.
> - Invitation flow: invitation record with status (invited, accepted, declined, expired). Sending is mocked and written to a table plus the audit log. Do not send real email. Guests accept or decline through a tokenised link.
> - Digital pass issuance on acceptance. The pass QR payload is a signed token (HMAC, with pass id, version, expiry and nonce). Passes can be revoked or reissued, and reissuing invalidates the old token.
> - Check-in endpoint for gate staff (admin and club roles only). It verifies the signature, checks the pass is active and not revoked, and writes the check-in row atomically. The same pass cannot be checked in twice for the same event and day. Enforce this with a unique constraint, and map the violation to a clear "already checked in at <time> by <gate>" ConflictError. Also add a manual lookup fallback by pass code.
> - Schedule and logistics: events with venue, start and end, arrival instructions, parking or transport notes, point of contact. Guests can view their own schedule. Organisers can edit it, and edits are audit-logged.
> - Footfall: each check-in is queryable by event and by hour for the dashboard later.
>
> Tests must cover: forged token, expired token, revoked token, reissued pass (the old one is rejected), double check-in under 20 parallel requests (exactly one succeeds), a guest reading another guest's pass (403 or 404), and a wrong-role check-in.
> Report the schema changes as migrations, update docs/ARCHITECTURE.md, and end with the manual verification steps.

**Work:** Explored the existing guest, pass and check-in tables (an unused sketch in 0001) and the auth, error and QR code to reuse, then posted a plan for the guests module. No code changed; waiting for approval.

**Prompt:** is point 19 that guests/ students get invitations to events and workshops? if so i dont want them to have to accept or reject an invitation to a speech/ event/ worshop. I want the app to have one page view of all the events scrollable and searchable by name or club/ departement that is hosting it and date(upcoming ascending and descending). When the individual clicks on the view for the event with a smaller view of the poster, the timing and the registration cost. more details pop up with a new page about the cost of registration, the poster for the event, the timing of theevent and a paragraph about the event that the club/department gets to upload . On this page with these details students can register for the event. I want the clubs and departments to be able to choose if they want a digital pass issued to the attendees if theyre students. If theyre visiting for the fest they will mandatorily have a digital pass if theyve registered )(for paid and unpaid events of the fest) for the event. To point 22 remove parking and transport notes and arrival instructions. I want this to be just a paragraph of whatever details the club puts out. Since fests are 3 or 4 days i want students and visitors to be able to see their schedule of events theyve registered to in the order of the timing.the footfall shouldnt be visible to anybody excpet for the admin and the club/ department organiser PORs.

> Answers to the follow-up questions:
> - Performers: performers speakers and chief guests are not going to sign up on the platform. The invitation and negotiations will be done outside of the platform. There is no registration for the platform for anybody at all. When visitors for the fest pay and register for entry to the fest their they will be added to the database, assume that they will be added to the db under visitors and theyre signed up to the platform with their email anf a password.
> - Visitors: they sign up with their email and a password theyve recieved earlier from another student body that handles visitors.When this is deployed only verified users in the visitors list can sign up with a defualt password and their email id theyve submitted to the other body.
> - Payment: Shown only, not collected
> - Departments: Organiser like a club

**Work:** Answered that the invitation flow was meant for performers and speakers, asked four follow-up questions, and revised the plan into an `events` module: event listing and detail with posters, student and visitor registration, passes, check-in and footfall. No code changed; waiting for approval.

**Prompt:** Not yet

**Work:** Held the events plan without writing code and asked which parts should change.

**Prompt:** "change your password at first login" step as the very next task. yes add this to the plan. Enforce a registration limit. and show a warning to the club when the room reaches 95% capacity so that the department/club can try to shift the event to a bigger room. Allow them to edit the venue details. Allow departments and clubs to create slots for their events and show the slots in the registration and cost page so that visitors and students can register slot wiese. no rules on same user registering to different slots. No restriction on students registering to two events in the same time slot either. make updations to ai_log.md

**Work:** Revised the plan into three parts: (A) first-login password change, done first; (B) the events backend with organiser-created slots, registration per slot limited to the room's capacity (enforced in the database), a 95% full warning for organisers, and venue changes; (C) the pages, as a later task. No limits on one person registering for several slots or for events at the same time. No code changed; waiting for approval.

**Prompt:** have you made the changes to ai_log.md?

**Work:** Confirmed that every prompt so far, including the plan changes and the answers to the follow-up questions, is logged in AI_LOG.md, and showed the latest entries.

**Prompt:** show me the revised plan no

**Work:** Showed the full revised plan again (Part A password change, Part B events backend, Part C pages). No code changed.

**Prompt:** (replying to two risks in the plan)

> Room double-booking: two events, or an event and a room booking, can still end up in the same room at the same time. Moving to a bigger room doesn't check whether it's free.

while making updation to the venue the club/dept/vendor has to again request booking to the bigger room and cancel the smaller room to the admin.

> Footfall gaps: footfall counts only people with passes. If student passes are off, only visitors are counted.

if student passes are off then the footfall is the number of students whove registered to the event. registration does not enforce a pass generation if the event is free but if it is paid there is mandatory pass generaton for students. If the event is free or the club doesnt want pass/ qr generation then the student just has to click on the register button and that will register the student and this registration will count in the footfalll. Registrations dont need approvals as long as the room capacity is not filled.

**Work:** Revised the plan so every event slot sits inside an approved room booking held by the host (a venue change means booking the new room, moving the slots, then cancelling the old booking), students on paid events always get a pass, and footfall counts check-ins for pass holders plus registrations without a pass. No code changed; waiting for approval.

**Prompt:** Approve plan

**Work:** Part A done: migration 0002 adds the visitor role, club or department organisers and a must-change-password flag; the API blocks flagged accounts until `POST /api/auth/change-password` succeeds, which revokes older tokens; demo visitor and department accounts seeded; 7 tests added. Part B done: migration 0003 replaces the unused guest sketch tables with events, slots inside approved bookings, registrations with a database-enforced seat limit, signed versioned passes and once-a-day check-ins; a new `events` module (routes, controller, service, repository) with 41 tests, including 20-way races for the last seat and for one pass at 20 gates; seven deliberate breaks each caught by their test; `docs/ARCHITECTURE.md` added and the README updated.

**Prompt:** Close the gaps between the server and the project rules file: `withTransaction` retries on serialization failure (40001) and deadlock (40P01) with a small jittered backoff and a retry cap, with a test that forces a 40001; request-ID middleware (accept or generate `X-Request-Id`, return it, propagate it with AsyncLocalStorage, `requestId` in error bodies); structured JSON logging with pino (requestId, userId, role, method, route, status, durationMs; never passwords, tokens, QR or pass payloads; each error logged once at the error middleware, keeping `cause`); `GET /health` and `GET /ready` next to `/api/health`, and graceful shutdown on SIGTERM; ESLint and Prettier with `npm run lint`, fixing what they flag without changing behaviour. Update the README and `docs/ARCHITECTURE.md`, log each prompt here, commit on the branch without pushing.

**Work:** Read the server, ran the suite (94 passing) and posted a plan: pino as the one new runtime dependency, ESLint and Prettier as dev dependencies, no schema changes. No code changed; waiting for approval.

**Prompt:** Approve plan

**Work:** Added ESLint and Prettier for `server/` (`npm run lint`, `npm run format`) in a formatting-only commit, then made `withTransaction` retry 40001 and 40P01 up to 3 times with a random 10-80 ms wait and answer `503 try_again` when the retries run out; 4 new tests, including a real write-skew race under SERIALIZABLE. 98 tests passing.

**Prompt:** continue

**Work:** Added request ids (`X-Request-Id`, AsyncLocalStorage, `requestId` in every error body), pino JSON logs (one line per request with the route pattern, each error logged once with its cause, secrets never logged), `GET /health` and `GET /ready`, and a graceful shutdown that drains requests before closing the pool; the three 429 responses now go through the error middleware. 14 new tests, each checked by breaking the code it guards. README and `docs/ARCHITECTURE.md` updated. 112 tests passing, lint clean.

**Prompt:** Plan Part C

**Work:** Explored the client (no router, no server-state library, no forms library, only Login and Home pages) and proposed a plan for the event pages in four committed steps, with the new dependencies, test approach and choices listed. No code changed; waiting for approval.

**Prompt:** Approve plan

**Work:** Part C done in four committed steps. C1: router, TanStack Query, react-hook-form with zod, an API error class carrying `code` and request ID, and the first-sign-in password screen. C2: event list, event page with registration and the 95% warning, and my schedule with pass QRs. C3: room booking requests and admin review, creating and managing events (poster, slots, footfall tables), and three seeded demo events. C4: the gate screen with camera scanning (jsqr), typed codes, and pass lookup with cancel and reissue. 61 client tests run against a fake API, including one that checks jsqr reads the drawn pass QR back exactly. Each step had a deliberate break that its tests caught, and a test found a real bug (moving a slot overwrote its times), now fixed. Every page was checked at 375 px against the real API. The keyboard pass found focus lost after "Next person" at the gate (fixed and tested) and a trace line below contrast on the result cards (fixed). README and ARCHITECTURE updated.

**Prompt:** These are the edits I have made to the first 10 pages, with the two campus maps. Start making now. Then: only DoSM can issue coupons; remove the three ranked venue preferences; paid events need admin approval; event money goes to the students' union, not our concern now; drop the new coupon status if it takes time; no help for guests either, they get the campus map tab.

**Work:** Posted a build plan (wallet for guests, coupon orders collected at a DoSM desk by scanning its QR, paid events through the wallet, the green client look, the new pages, stall privacy, event approval). Merged the finished server work and main into one branch (112 server and 61 client tests passing). Step 1, wallet: visitors now have a wallet (top up, coupons, QR) and clubs have none; `GET /api/wallet` (balance, spending by category, top-ups) and `GET /api/wallet/transactions` (filters, search, pages by entry id, the other side named by organisation or first name) in a new `modules/wallet`; 11 tests, one deliberate break caught. 123 server tests passing, lint clean.

**Prompt:** Do this task here: "Kaleido client: green look, role panels, map, profile"

**Work:** Step 2, client look: the five-green palette as colour tokens for light and dark (dark follows the system until switched, kept in the browser), the ombre background, DM Sans, and a side panel per kind of account with icons and the active page as a dark pill; on phones it becomes a bottom tab bar with short labels. New shared pieces: icons, a page header with stat cards, and cards. New pages: Campus map (both Journalism Club maps as images, each credited), Profile (replaces Account; log out, sign out everywhere) and Users for admins (moved out of Account). 16 new client tests; 77 client tests passing. Checked in the browser in both themes and at 375 px, which found the avatar link named only by initials on phones and cut-off tab labels (both fixed).

**Work:** Step 3, profile details and schedule: migration 0004 adds a student's ID number and a club's faculty adviser (seeded for the demo accounts, shown on Profile, no edit endpoint; 5 server tests). The schedule now returns when each pass was last checked in (1 server test). My schedule ("My passes" for visitors) rebuilt: a 09:00 to 02:00 timeline per fest day with a day switcher, Up next with Open pass, a full-screen pass dialog (Escape returns focus), and every registration with its pass state; no cancelling. 129 server and 83 client tests passing, lint clean. The browser check found the timeline drawing one hour line outside its card (fixed).

**Work:** Step 4, events: migration 0005 marks headline venues (auditorium, library lawn stage). The event list now says if an event is a headliner, its seats left and if it is filling fast, filters by kind (headliners, clubs, departments), and `GET /api/events/days` lists the fest days ahead (5 server tests). The Events page was rebuilt: search, day, kind and group chips kept in the URL, headliners first, club groups, Show more, and a drawer to register without leaving the list (focus kept inside, Escape returns to the link). A shared dialog now backs both the drawer and the pass view. 9 client tests replace the old list tests; two deliberate breaks were caught.

**Work:** Step 5, wallet page: `/wallet` for students ("Wallet"), guests ("Transactions") and stalls ("Wallet", showing money received and no top-up). Balance, spent and top-up counts; top up by amount chips or any whole amount from ₹10 to ₹5,000, checked before sending; each attempt carries an Idempotency-Key that a retry reuses, so a timeout can't add the money twice; spending by category; the history with filters, search by place, signed amounts and older lines on demand. The API helper now takes extra request headers. 11 client tests, one deliberate break caught (a new key on every press). A ₹500 test top-up checked in the browser against the local server; at 375 px the guest's "Transactions" tab was too wide for the tab bar and now says Wallet there. 98 client tests passing, lint clean.

**Work:** Step 5, My QR: `/qr` for students ("My QR") and guests ("My passes", as the page draft has it; the guest's tab used to open the schedule). Pay a stall: pick an amount, make a one-time QR, watch its two-minute countdown, and see it turn Used (with the stall's name, and the balance read again) or Expired on its own; too little balance links to the wallet. The next pass is shown large with its backup code, and every pass is listed below, using the schedule's table and the full-screen pass view. 10 client tests; one deliberate break caught (ignoring the countdown kept an expired QR on screen). Checked against the local server: a ₹50 QR redeemed by the demo stall turned to "Paid ₹50 to Chai Corner Stall" and the balance dropped by ₹50. At 375 px six student tabs cut off "My schedule" and "Campus map", which now say Schedule and Map on phones. The wallet files from the last commit were formatted with Prettier's defaults by mistake; they now use the project's settings. 108 client tests passing, lint clean.

**Work:** Step 6, coupons on the server: migration 0006 adds the `coupon_desk` role for DoSM, `coupon_offers` and `coupon_orders` (with triggers keeping a collected order final and its price fixed). A new `modules/coupons`: DoSM sets out and closes offers; students and guests order from the wallet with an Idempotency-Key, which moves the money to the coupon float at once; at the desk their phone scans a QR that changes every 30 seconds, signed with its own key, and the order becomes a coupon in one locked transaction; the desk sees what it handed over, with first names only. The Idempotency-Key check moved to a shared helper used by top-ups too. Demo DoSM account and three offers seeded. 10 server tests: twenty orders at once against a short balance, five scans of one order at once, forged, edited, expired and borrowed QRs, a switched-off desk, roles, and the database guards; two deliberate breaks (no row lock, no expiry check) each caught. 144 server tests passing, lint clean.

**Prompt:** No, finish as is (no typed desk code for now)

**Work:** Step 6, coupons in the web app. `/coupons` for students and guests: orders waiting at the DoSM desk come first with a Collect button that opens the camera in a dialog and sends only a desk QR (anything else in view is ignored); active coupons with value, last day and code, and Show QR for a one-time stall QR that turns Used on its own; ordering from the open offers asks to confirm the price, then pays from the wallet with a retry-safe Idempotency-Key, and links to the wallet when the balance is short; used and expired coupons last. `/desk` for DoSM: the desk QR renewed every 20 seconds with a countdown, what was handed over in the last 12 hours (first names only), the offers with waiting and collected counts, close and reopen, and a form for a new offer on the campus clock; closed offers fold away. The payment QR's live countdown became a shared `LiveQr` used by My QR and Coupons. Panels: Coupons for students and guests, a Coupon desk panel and demo button for DoSM; seven phone tabs now fit with slightly smaller words. The QR reader loads only when Collect is pressed, so the Coupons page doesn't carry it. The server tests now close the coupon offers they create, so they stop piling up in the demo list. 13 new client tests (8 coupons, 5 desk); one deliberate break caught (sending any scanned QR). Checked against the local server: ordered a coupon (balance down by ₹50), collected it with the desk's live QR, showed its QR, and watched the desk QR change; Collect in the browser pane shows the camera-refused message, since the pane has no camera. Known gap: no typed code at the desk when a buyer's camera fails. 122 client and 10 coupon server tests passing, lint clean.

**Prompt:** Yes, add it (a typed desk code); split step 7; name each commit after its task from here on

**Work:** DoSM desk typed code. The last commit was renamed "DoSM desk", and commits now carry their task's name. Under the desk QR the screen shows a six-character code (Crockford base 32) that changes every minute, an HMAC of the desk and the minute with the desk QR's key, so nothing is stored. A buyer whose camera won't work types it in the Collect dialog; the collect endpoint takes `{ code }` instead of `{ payload }` (never both), reads it loosely (case, spaces, dashes, O as 0, I and L as 1), accepts the current or the just-replaced code of any working desk, and refuses everything else as `desk_code_wrong`, audited with how it was sent. The camera's refusal message now points to the typed code. 4 new server tests (typed loosely, the just-replaced code, older, made-up and switched-off codes with their audit rows, the body rules, and the code-to-desk mapping) and 1 new client test (too short caught in the page, a wrong code shown and fixed). Three deliberate breaks caught: accepting a third window, skipping the loose reading, and dropping the length check. Checked against the local server: typed the demo desk's live code in lower case with a space, the coupon was collected, and the desk listed the handover.

**Work:** Stall privacy (step 7 split into four commits; this is the first). When a stall checks or redeems a payment or coupon QR, the answer now names the payer by first name only (`holder: { firstName }`), cut from the full name in SQL; it never carries the full name, email, balance or account id. The stall's history already worked this way. Profile gains a "Who sees what" card for students and guests: a stall sees first name, amount and time; the DoSM desk sees first name and coupon; an event's organisers see the full name at the gate; email and balance only the person and the admins. 1 server test (the exact fields of the verify and redeem answers, and no surname, email or id anywhere in them) and 2 client tests; one deliberate break caught (the full name put back).

**Work:** Paid events. Migration 0007 adds the `event_fee` ledger kind, the `FEST_FEES` system wallet, and each registration's fee and payment; a trigger refuses a paid registration unless it points at a payment, by the attendee, of exactly the event's fee from their wallet into `FEST_FEES`, and copies the fee from the event rather than the request. Registering for a paid event pays the fee in the same transaction as the seat, with the slot as the ledger key, so a full slot or a short balance undoes both and nobody pays twice for one slot. The event page says the fee is paid from the wallet, asks once more ("Pay ₹150 and register") before paying, links to the wallet when the balance is short, and refreshes the wallet after. 9 server tests (fee to FEST_FEES with the seat and a pass, guests too, short balance, full slot, free events, 20 tries by one person, 20 people for 3 seats, the database rule, and the fee lock) and 2 client tests. Three deliberate breaks caught: the database rule dropped, guests skipping the fee, and paying without the confirm step. Two older registration tests now top up first, since a paid event needs the money, and the paid tests count fees per slot because the fees wallet is shared with tests running alongside (the first version failed when run in parallel). Checked against the local server: a ₹150 demo workshop took the student's balance from ₹350 to ₹200 and showed in the wallet history under its name.
