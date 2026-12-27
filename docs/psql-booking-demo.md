# Booking overlaps by hand in psql

This walkthrough shows the database refusing a double booking, with no app code involved. You type SQL straight into Postgres and watch three rules hold:

1. Time ranges and the `&&` (overlaps) operator, which the rule is built on.
2. A booking can't be inserted as already approved. It has to start as a pending request.
3. Two overlapping requests can both be pending, but once one is approved, approving the other fails.

It takes about five minutes. The automated version of the same check is `npm run test:overlap` (see the README).

## Before you start

Docker Desktop must be running. From the repository root, start the database:

```powershell
npm run db:up
```

Then open psql inside the database container (psql doesn't need to be installed on Windows):

```powershell
docker exec -it kaleido-db psql -U kaleido -d kaleido
```

The prompt changes to `kaleido=#`. Paste each block below at that prompt. Lines ending in `\gset` have no semicolon on purpose: `\gset` runs the query and saves its columns as psql variables, which later lines read back as `:'room'`, `:'club'` and so on.

## Step 1. Ranges and `&&`

```sql
-- Show times in Indian time (this session only).
SET timezone = 'Asia/Kolkata';

-- Numbers first: [10,12) overlaps [11,13) but not [12,14).
SELECT int4range(10, 12)                        AS r,
       int4range(10, 12) && int4range(11, 13)   AS overlaps_11_13,
       int4range(10, 12) && int4range(12, 14)   AS overlaps_12_14;

-- A tstzrange: [ means the start is included, ) means the end is not.
SELECT tstzrange('2027-01-15 10:00+05:30', '2027-01-15 12:00+05:30', '[)') AS ten_to_noon;

-- 10:00-12:00 against 11:00-13:00: they share 11:00-12:00.
SELECT tstzrange('2027-01-15 10:00+05:30', '2027-01-15 12:00+05:30', '[)')
    && tstzrange('2027-01-15 11:00+05:30', '2027-01-15 13:00+05:30', '[)') AS overlaps;

-- 10:00-12:00 against 12:00-14:00: back to back.
SELECT tstzrange('2027-01-15 10:00+05:30', '2027-01-15 12:00+05:30', '[)')
    && tstzrange('2027-01-15 12:00+05:30', '2027-01-15 14:00+05:30', '[)') AS back_to_back;

-- The same with a closed end ]: both now include 12:00, so they touch.
SELECT tstzrange('2027-01-15 10:00+05:30', '2027-01-15 12:00+05:30', '[]')
    && tstzrange('2027-01-15 12:00+05:30', '2027-01-15 14:00+05:30', '[)') AS closed_end;

-- * gives the part two ranges share.
SELECT tstzrange('2027-01-15 10:00+05:30', '2027-01-15 12:00+05:30', '[)')
     * tstzrange('2027-01-15 11:00+05:30', '2027-01-15 13:00+05:30', '[)') AS shared_part;

-- The rule on the bookings table.
SELECT conname, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint WHERE conname = 'booking_no_overlap';
```

What you should see:

| Query | Result | Why |
| --- | --- | --- |
| `[10,12) && [11,13)` | `t` | 11 is in both |
| `[10,12) && [12,14)` | `f` | 12 is not in the first range |
| 10:00–12:00 `&&` 11:00–13:00 | `t` | They share 11:00–12:00 |
| 10:00–12:00 `&&` 12:00–14:00 | `f` | The first ends exactly when the second starts |
| 10:00–12:00 **`]`** `&&` 12:00–14:00 | `t` | A closed end includes 12:00, so they touch |
| 10:00–12:00 `*` 11:00–13:00 | `["11:00","12:00")` | The shared hour |
| The constraint | `EXCLUDE USING gist (room_id WITH =, slot WITH &&) WHERE (status = 'approved')` | Same room *and* overlapping slot, approved rows only |

## Step 2. Try to skip the admin

Look up a seeded room, club and admin, then try to insert a booking that is already approved:

```sql
SET timezone = 'Asia/Kolkata';

SELECT id AS room  FROM rooms WHERE name  = 'Auditorium'         \gset
SELECT id AS club  FROM users WHERE email = 'club@kaleido.test'  \gset
SELECT id AS admin FROM users WHERE email = 'admin@kaleido.test' \gset

INSERT INTO bookings (room_id, requested_by, title, purpose, starts_at, ends_at,
                      expected_headcount, status, reviewed_by, reviewed_at)
VALUES (:'room', :'club', 'Drama rehearsal', 'Rehearsal for the fest play',
        '2027-01-15 10:00+05:30', '2027-01-15 12:00+05:30', 80, 'approved', :'admin', now());
```

What you should see:

```
ERROR:  A new booking must start as a pending request; an admin approves or rejects it afterwards
CONTEXT:  PL/pgSQL function bookings_guard() line 7 at RAISE
```

The `bookings_guard` trigger checks every new row. A booking must be inserted as `pending`, with no reviewer and no cancellation recorded. The only way to an approved booking is an admin approving a pending request.

## Step 3. Two overlapping requests, and an admin approves both

This block uses the variables from step 2. If you opened a new psql session, run the three `\gset` lines from step 2 again first.

Three requests for the Auditorium on the same day:

- **A**: 10:00–12:00
- **B**: 11:00–13:00, which overlaps A by one hour
- **C**: 12:00–14:00, which starts exactly when A ends

```sql
INSERT INTO bookings (room_id, requested_by, title, purpose, starts_at, ends_at, expected_headcount)
VALUES (:'room', :'club', 'Drama rehearsal', 'Rehearsal for the fest play',
        '2027-01-15 10:00+05:30', '2027-01-15 12:00+05:30', 80)
RETURNING id AS a \gset

INSERT INTO bookings (room_id, requested_by, title, purpose, starts_at, ends_at, expected_headcount)
VALUES (:'room', :'club', 'Quiz finals', 'Inter-club quiz finals',
        '2027-01-15 11:00+05:30', '2027-01-15 13:00+05:30', 100)
RETURNING id AS b \gset

INSERT INTO bookings (room_id, requested_by, title, purpose, starts_at, ends_at, expected_headcount)
VALUES (:'room', :'club', 'Debate prelims', 'Debate society prelims',
        '2027-01-15 12:00+05:30', '2027-01-15 14:00+05:30', 100)
RETURNING id AS c \gset

SELECT title, slot, status FROM bookings
 WHERE room_id = :'room' AND starts_at >= '2027-01-15' AND starts_at < '2027-01-16'
 ORDER BY starts_at;
```

All three are accepted as `pending`. Pending requests may overlap, because the rule only counts approved bookings. Clubs can compete for a slot and an admin picks one.

```
      title      |                           slot                            | status
-----------------+-----------------------------------------------------------+---------
 Drama rehearsal | ["2027-01-15 10:00:00+05:30","2027-01-15 12:00:00+05:30") | pending
 Quiz finals     | ["2027-01-15 11:00:00+05:30","2027-01-15 13:00:00+05:30") | pending
 Debate prelims  | ["2027-01-15 12:00:00+05:30","2027-01-15 14:00:00+05:30") | pending
```

Now the admin approves them one at a time.

Approve A:

```sql
UPDATE bookings SET status = 'approved', reviewed_by = :'admin', reviewed_at = now() WHERE id = :'a';
```

```
UPDATE 1
```

Approve B, which overlaps A:

```sql
UPDATE bookings SET status = 'approved', reviewed_by = :'admin', reviewed_at = now() WHERE id = :'b';
```

```
ERROR:  conflicting key value violates exclusion constraint "booking_no_overlap"
DETAIL:  Key (room_id, slot)=(…, ["2027-01-15 11:00:00+05:30","2027-01-15 13:00:00+05:30"))
         conflicts with existing key (room_id, slot)=(…, ["2027-01-15 10:00:00+05:30","2027-01-15 12:00:00+05:30")).
```

Postgres names both slots: B's 11:00–13:00 clashes with A's 10:00–12:00. The API turns this error into `409 booking_conflict` and says which booking holds the slot.

Approve C, which is back to back with A:

```sql
UPDATE bookings SET status = 'approved', reviewed_by = :'admin', reviewed_at = now() WHERE id = :'c';
```

```
UPDATE 1
```

The final state:

```sql
SELECT title, slot, status FROM bookings
 WHERE room_id = :'room' AND starts_at >= '2027-01-15' AND starts_at < '2027-01-16'
 ORDER BY starts_at;
```

```
      title      |                           slot                            |  status
-----------------+-----------------------------------------------------------+----------
 Drama rehearsal | ["2027-01-15 10:00:00+05:30","2027-01-15 12:00:00+05:30") | approved
 Quiz finals     | ["2027-01-15 11:00:00+05:30","2027-01-15 13:00:00+05:30") | pending
 Debate prelims  | ["2027-01-15 12:00:00+05:30","2027-01-15 14:00:00+05:30") | approved
```

A and C are approved. B is still pending: nothing was lost, and an admin can reject it or the club can pick another time.

## Clean up

Leave psql with `\q`. Bookings can't be deleted (a trigger refuses it), so rebuild the development database to remove the demo rows:

```powershell
npm run db:reset
```

Run this before repeating step 3. Otherwise the new request A clashes with the A already approved from the last run.

## What the pieces mean

**`tstzrange`** is a "timestamp with time zone range": one value holding a start and an end. Each booking has a `slot` column that Postgres builds automatically from `starts_at` and `ends_at`, as `tstzrange(starts_at, ends_at, '[)')`, so the app can't set it wrong.

**`[)`** says the start is included and the end is not. A booking from 10:00 to 12:00 covers 10:00 up to just before 12:00, so a 12:00 start right after it is not a clash. With `[]` both ends are included and back-to-back bookings would collide.

**`&&`** is the overlaps operator. It is true when two ranges share at least one moment. **`*`** returns the part they share.

**`EXCLUDE USING gist (room_id WITH =, slot WITH &&)`** says: no two rows may have `room_id = room_id` *and* `slot && slot` at the same time. It is like `UNIQUE`, but with any operator instead of only `=`. `UNIQUE` can only refuse an exact duplicate; this refuses any overlap.

**`WHERE (status = 'approved')`** limits the rule to approved bookings, which is why pending requests may overlap.

**`btree_gist`** is the Postgres extension the constraint needs. The check is backed by a GiST index, which understands `&&` on ranges but not plain `=` on a UUID. `btree_gist` adds `=` to GiST, so one index covers both the room and the time.

**`timestamptz`** stores an exact instant. `10:00+05:30` and `04:30 UTC` are the same value; `SET timezone` only changes how it is displayed.

## Questions this answers

**Why not check for a clash in the app before saving?** Two requests can both ask "is this slot free?", both get yes, and both save. The database checks at the moment of writing, while holding a lock, so there is no gap between the check and the write.

**What if two admins approve overlapping requests at the same instant?** The second approval waits for the first transaction to finish, then fails with the same error as in step 3. `npm run test:overlap` proves this on two database connections. The API also makes approvals for one room take turns on a lock on the room row, so the loser gets a clean `409` instead of a database deadlock.

**Can someone bypass the API and write to the database directly?** Step 2 and step 3 are exactly that, and the rules still hold. They live in the database (the migrations in `server/db/migrations/`), not only in the API.

**What does the club see when it loses?** `409 booking_conflict`, with `details.conflictsWith` naming the approved booking that holds the slot. Their request stays pending.
