# Books Demo — Full Project Walkthrough

> Written so you can present this in a meeting AND rebuild your understanding from scratch
> next time without anyone re-explaining it. Read top to bottom once, then use the headings
> as a reference.

---

## 1. What is this project, in one breath

A backend API (no frontend) that serves a catalog of books and their pages — like a
mini "read books online" service. `GET /api/books` gives you a list, `GET /api/books/:id`
gives you one book's details, `GET /api/books/:id/pages/:pageNumber` gives you the actual
text of one page. Under the hood: **Express** (web server) → **Prisma** (talks to
**PostgreSQL**, the real database) → **Redis** (a fast cache in front of Postgres so we
don't hit the database for the same data over and over).

The project also has a `k6` load-testing setup — scripts that simulate hundreds of users
hitting the API at once, so you can measure how it behaves under real traffic instead of
guessing.

---

## 2. The tech stack, and *why* each piece is there

| Piece | What it actually is | Why it's here |
|---|---|---|
| **Express 5** | A library for handling HTTP requests in Node.js | It's the thing that turns "someone visited `/api/books`" into a function call in your code |
| **PostgreSQL** | A relational (table-based, SQL) database | The permanent home of the data — books, pages, users. Survives restarts. |
| **Prisma** | An ORM (Object-Relational Mapper) | Lets you write `db.book.findMany(...)` in JavaScript instead of raw SQL. Also generates and tracks database migrations. |
| **Redis** | An in-memory key-value store | Much faster than Postgres for repeat reads, because it lives in RAM. Used as a cache, not as the source of truth. |
| **Zod** | A schema/validation library | Checks that incoming request data (query params, URL params) is shaped correctly *before* your code touches it |
| **k6** | A load-testing tool | Fires many fake concurrent users at your API and reports response times, error rates, etc. |
| **Docker Compose** | Runs Postgres + Redis in containers locally | So you don't have to install Postgres/Redis on your own machine directly |

---

## 3. How one request actually flows through the code

Let's trace a single real request: **`GET /api/books/abc123`**

```
Browser / Postman
      │
      ▼
index.js                    ← Express app starts here. Global middleware runs in order:
  ├─ cors()                    (who's allowed to call this API from a browser)
  ├─ express.json()            (parses JSON request bodies)
  ├─ requestId middleware       (tags this request with a unique ID, for tracing in logs)
      │
      ▼
src/modules/book/routes/book.route.js
  router.get('/:id', validateRequest(getBookByIdSchema), getBookById)
      │
      ▼
validateRequest middleware   ← runs the Zod schema against req.params/req.query.
                                If invalid → calls next(error), request stops here.
                                If valid → calls next(), continues.
      │
      ▼
book.controller.js → getBookById()
  - wrapped in asyncHandler (safety net for uncaught async errors)
  - has its own try/catch
  - calls the service layer
      │
      ▼
book.service.js → getBookByIdService(id)
  1. Check Redis cache: is "book:abc123" already stored?
       → yes: return it immediately, skip the database entirely (fast path)
       → no:  continue to step 2
  2. Ask Prisma to run a SELECT on Postgres
  3. If found, store it in Redis with a 1-hour expiry, then return it
  4. If not found, throw an error with statusCode = 404
      │
      ▼
Back in controller: httpResponse() wraps the result in a consistent JSON envelope
      │
      ▼
Response sent to client:
{ "success": true, "message": "...", "requestId": "...", "data": { "book": {...} } }
```

**Why this layering matters:** each file has exactly one job.
- **Route** = "which URL maps to which function"
- **Validation** = "is the input even well-formed"
- **Controller** = "translate HTTP ↔ plain JS, handle HTTP-specific concerns (status codes)"
- **Service** = "the actual business logic, talks to DB/cache"

This is called a **layered architecture**. The big win: you can test the service function
without any HTTP involved, and you can swap Express for something else without touching
your business logic.

---

## 4. Folder structure map

```
index.js                         → app entry point, wires everything together
src/
  config/
    databases.js                 → creates and hands out the Prisma client (Postgres connection)
    redis.js                     → creates the Redis client + a CacheManager helper class
  middlewares/
    requestId.middleware.js      → tags every request with a UUID for log tracing
    validateRequest.middleware.js→ runs a Zod schema, rejects bad input early
  modules/
    book/                        → everything about the "book" feature lives together
      routes/book.route.js       → URL → controller mapping
      controllers/book.controller.js → HTTP layer
      services/book.service.js   → DB + cache logic
      validations/book.schema.js → Zod schemas for this module's endpoints
      index.js                   → re-exports the router so index.js can import one thing
  utils/
    httpResponse.js              → standard success/error JSON response shape
    responseMessage.js           → tiny helper for response messages
    asyncHandler.js              → catches rejected promises in async route handlers
    logger.js                    → structured JSON logging (info/error)
prisma/
  schema.prisma                  → the database design, in Prisma's own language
  migrations/                    → timestamped SQL files — the history of every schema change
scripts/
  seed.js                        → fills the database with fake test data (1000 books, ~250k pages)
k6/
  book-stress-test.js            → load test script simulating real traffic patterns
```

This "one folder per feature" layout is called **feature-based** (a.k.a. "vertical
slice") structure — as opposed to grouping by *type* (`all controllers together`, `all
models together`). It scales better because adding a new feature (say, `author`) means
adding one new folder, not touching five existing ones.

---

## 5. Database Design — Deep Dive

This is the part to spend the most time on, since it's what you said you want to focus on.

### 5.1 The three tables, and what each one *is*

```
┌─────────────┐        ┌─────────────┐        ┌─────────────┐
│    User     │        │    Book     │        │    Page     │
├─────────────┤        ├─────────────┤        ├─────────────┤
│ id (PK)     │        │ id (PK)     │───┐    │ id (PK)     │
│ name        │        │ title       │   │    │ bookId (FK) │◄──┘
│ email       │        │ author      │   └───►│ pageNumber  │
│ isActive    │        │ coverUrl    │        │ content     │
│ createdAt   │        │ appendix    │        │ createdAt   │
│ updatedAt   │        │ totalPages  │        └─────────────┘
└─────────────┘        │ isActive    │        one Book → many Pages
  (currently            │ createdAt   │        (a "one-to-many" relationship)
   unconnected —         │ updatedAt   │
   see 5.6)             └─────────────┘
```

- **`User`** — a registered person. Right now it's not linked to anything else (more on
  this in 5.6 — it's flagged as a design question, not a bug I silently fixed).
- **`Book`** — one row per book: its title, author, cover image URL, an `appendix`
  (extra text), and `totalPages` (a *cached count*, not computed live, so we don't have
  to `COUNT(*)` on the Page table every time we need to know how long a book is).
- **`Page`** — one row *per page, per book*. With 1000 books × 100-400 pages each, this
  table alone holds roughly 250,000 rows. This is the table where scale actually matters.

**Why three separate tables instead of, say, storing all pages as one big JSON blob
inside the Book row?** Because we need to fetch *one page* of *one book* cheaply
(`GET /books/:id/pages/:n`). If all pages lived in one JSON column, Postgres would have
to load and parse the *entire* book's text just to hand you one page. Splitting into rows
lets Postgres index and fetch exactly the one row you asked for — this is the whole point
of "normalizing" data in a relational database.

### 5.2 Primary keys — `cuid()` vs `autoincrement()`, and why it matters

- `User.id` and `Book.id` use `@default(cuid())` — a **cuid** is a randomly-generated,
  collision-resistant string ID (looks like `cm3x9f8k20000abc123`), generated in the
  application, *before* the row is even inserted.
- `Page.id` uses `@default(autoincrement())` — a plain integer (1, 2, 3, ...) generated
  *by Postgres itself* at insert time.

**Why cuid is usually preferred for public-facing IDs:**
1. You can generate the ID *before* saving — useful for things like generating a
   pre-signed upload URL for `coverUrl` before the row exists.
2. It's not guessable/enumerable. If your book IDs were `1, 2, 3, 4...`, anyone could
   scrape your entire catalog by just incrementing a number in the URL. A random cuid
   can't be brute-forced sequentially.
3. It's safe to generate in multiple places at once (e.g. two servers inserting at the
   same time) with no risk of collision — an autoincrement counter is a single point of
   contention.

**Why `Page` originally used plain integers instead:** probably because `Page` rows are
never exposed by ID in a URL (you look pages up by `bookId + pageNumber`, not by
`Page.id` directly) and integers are cheaper to store/index than strings — 4-8 bytes vs
~25 bytes per row, and with 250,000+ rows that adds up. But mixing two ID *strategies*
in the same schema with no documented reason is inconsistent and confusing for the next
person reading it — this was fixed (D5, section 8): standardized on `cuid()` everywhere,
since correctness/predictability matters more here than saving a few bytes per row in a
demo project.

**One important, easy-to-miss consequence of cuid, proven live in section 9:** a cuid is
*not* time-sortable the way an autoincrement integer is. `id=5` is always older than
`id=6` — but two cuids don't tell you which one was created first just by comparing
them as strings. When we added 12 new books through the API (section 9) and then listed
books ordered by `id ASC` (our cursor pagination's sort key), **zero of the 12 brand-new
books showed up on page 1** — their cuids happened to sort *after* most of the 1,000
existing rows. This is not a bug — the pagination is still 100% correct (no row is ever
skipped or duplicated) — it just means "sorted by id" is not the same thing as "sorted by
newest first." If a product requirement ever needs "show newest books first," you'd sort
by `createdAt` instead (with `id` as a tiebreaker for rows created in the same
millisecond) — see section 10 for why that requires a slightly different cursor design.

### 5.3 Relationships and foreign keys

```prisma
model Page {
  bookId String
  book   Book @relation(fields: [bookId], references: [id])
}
```

`Page.bookId` is a **foreign key** — it points at `Book.id`. Postgres enforces that you
can *never* insert a Page with a `bookId` that doesn't exist in the Book table. This is
what "relational integrity" means: the database itself refuses to let your data become
inconsistent, instead of trusting application code to always get it right.

**The missing piece (issue D1):** when a relation is required, Postgres needs to know
*what to do* if someone tries to delete the "parent" row (a Book) while "child" rows
(its Pages) still exist. There are two sane choices:
- `onDelete: Cascade` → deleting a Book automatically deletes all its Pages too.
- `onDelete: Restrict` (or leaving Postgres's default) → deleting a Book is *blocked*
  with an error as long as it still has Pages.

Right now the schema didn't say either way, which means Postgres silently falls back to
blocking the delete — which happens to be the *safe* behavior, but only by accident, not
by design. We're making it explicit (`Restrict`), because this project's own convention
(see the "soft deletes" rule below) is that **rows are never actually hard-deleted** —
so blocking a hard delete is in fact the correct behavior, we just want it written down
on purpose instead of relying on an unstated default.

### 5.4 Indexes — what they are and why we have them

An **index** is a separate, sorted lookup structure Postgres maintains next to a table,
so it can find matching rows without scanning every single row (`Age Book by book`
instead of `read the entire library looking for it`). Every index speeds up reads on that
column but slightly slows down writes (because the index also has to be updated).

Current indexes:
- `Book.isActive`, `User.isActive` — because every query filters `WHERE isActive = true`
  (the soft-delete convention below). Without this index, Postgres would scan the whole
  table on every single request.
- `Page` has a **unique compound index** on `(bookId, pageNumber)` — this does two jobs
  at once: (1) it's what makes `GET /books/:id/pages/:n` a fast lookup, and (2) it
  *guarantees at the database level* that you can never have two rows claiming to be
  "page 5 of book X" — Postgres will reject the insert.

**Rule of thumb** (also in your own conventions): any column you filter or sort by in a
`WHERE`, `findFirst`, or `findMany` should have an index, or that query silently
degrades from milliseconds to seconds as the table grows.

### 5.5 Soft deletes — why we never actually `DELETE FROM`

Every table has `isActive: Boolean @default(true)`. "Deleting" a row really means
setting `isActive = false` and leaving the row in place. Every read query filters
`isActive: true`.

**Why:** hard deletes are irreversible and destroy history — if a book is removed by
mistake, or you need to answer "what did this look like before it was removed," a hard
delete has already thrown that answer away. A soft delete keeps the row as a record you
can inspect, restore, or audit later.

**The gap we're closing (D3):** a boolean alone only tells you the *current* state, not
*when* it changed. We're adding a `deletedAt DateTime?` column — `null` while active,
set to a timestamp the moment it's deactivated. That's a small, cheap way to answer
"when was this deactivated" without building a full history/audit-log table (which would
be the *next* step up if the product ever needs "who changed what and when" — out of
scope for now, flagged for later rather than guessed at today).

### 5.6 The `User` table — why we're *not* touching it

`User` has zero relationships to `Book` or `Page` anywhere in the schema or the API. It's
seeded with 100 fake rows and never read or written by any route. This could mean one of
two things: (a) it's scaffolding for a feature that hasn't been built yet — ownership,
favorites, reading history, "who's currently reading what" — or (b) it's leftover and
should be deleted. **I'm not guessing which — that's a product decision, not a bug**, so
I'm leaving the table as-is and flagging it here so you can raise it as a question in
your meeting rather than have me invent a relationship nobody asked for.

Now that a real write path exists (`POST /api/books`, section 9), the most natural
future use of `User` becomes concrete: a `Book.createdByUserId` column pointing at
`User.id`, so every book knows who uploaded it. That's a genuine option now, not a guess
— but it's still not built, because nobody asked for "who owns a book" as a requirement
yet, and adding it without that requirement would be exactly the kind of speculative
abstraction to avoid. Good thing to mention in your meeting as "here's the obvious next
step, waiting on a product decision."

### 5.7 Migrations — how a schema change actually reaches the database

`prisma/schema.prisma` is the *desired* database design, written in Prisma's own syntax.
It is **not** the database — it's a blueprint. To make Postgres match the blueprint, you
run:

```
npx prisma migrate dev --name some_description
```

Prisma compares your schema file to the last known state, generates a plain `.sql` file
describing exactly what changed (`ALTER TABLE ...`, `CREATE INDEX ...`, etc.), saves it
under `prisma/migrations/<timestamp>_some_description/migration.sql`, and runs it against
your database. Every migration folder is a permanent, timestamped, checked-into-git
record of every schema change ever made — this is your database's version control
history, the same way commits are your code's version control history.

This project currently has two migrations (`..._init` and `..._add_book_and_page`) — you
can literally open those `.sql` files and read the exact commands that built the current
database, in order.

**Update — this migration has now been applied.** Docker was started and the migration
(`prisma/migrations/20260720090000_db_design_fixes/`) ran against the real, already-seeded
database (1000 books, 245,467 pages, 100 users at the time). Verified before and after:
row counts were identical, no data was lost. One detail worth knowing: `prisma migrate
dev` normally runs interactively (it asks "are you sure?" before a risky change like a
primary-key type swap), which doesn't work in a non-interactive terminal session — so the
exact SQL was generated with `prisma migrate diff`, reviewed line by line first, then
applied with `prisma migrate deploy` (the non-interactive apply command, meant for CI/CD
pipelines). This is the same discipline you'd want in any real deployment: **never run an
unreviewed auto-generated migration against a database that has real data in it.**

One side effect worth knowing about: changing `Page.id` from `Int` to `String` doesn't
regenerate values for *existing* rows — Postgres just cast the old integers to text, so
the 245,467 original pages now have ids like `"1"`, `"2"`, `"245467"` (numeric-looking
strings), while every *new* page created from now on gets a real cuid like
`"cmrt0zpst0004wgufqe..."`. Nothing in the app ever reads or exposes `Page.id`, so this
has zero functional impact — but it's a good example of a general truth: **a migration
can fix the schema going forward without rewriting history**, and that's usually the
right trade-off rather than a risky rewrite of every existing row just for cosmetic
consistency.

### 5.8 Read replicas — what `getReadDB()` was supposed to do

At real scale, one Postgres server handling both writes *and* reads becomes a bottleneck.
The common fix: run a **read replica** — a second Postgres server that continuously
copies data from the primary, and route all `SELECT` queries to it, keeping the primary
free for writes. `getReadDB()` existed to be *that* routing point — but it literally just
called `getWriteDB()` and returned the same connection. Every "read" in this codebase was
secretly hitting the primary the whole time. Fixed in section 7 below.

---

## 6. Caching layer — Redis, explained simply

**The pattern used here is called "cache-aside"** (you'll see this term constantly in
backend work, worth knowing by name):

```
1. Request comes in for "book:abc123"
2. Ask Redis: do you have "book:abc123"?
   → yes (cache HIT): return it. Postgres is never touched. Very fast.
   → no  (cache MISS): ask Postgres instead
3. Got it from Postgres → also SAVE it into Redis (with an expiry time, e.g. 1 hour)
   so the *next* request for the same book is a cache HIT
4. Return the data either way
```

**Why every cache write has a TTL (time-to-live, the expiry):** if data changes in
Postgres and the cache is never told, the cache would serve stale data forever. A TTL
guarantees that even in the worst case (we forget to invalidate the cache on a write),
the wrong data can only live for at most, e.g., 1 hour before it naturally expires and
gets refreshed from the real source of truth.

**Cache miss must always fall through to the database** — a cache is an *optimization*,
never the source of truth. If Redis is down entirely, the API should still work
(just slower), never error out. This project didn't fully honor that last part —
Redis errors were being swallowed *silently*, with no log line — fixed in section 7.

---

## 7. What the review (`issue.md`) found, and what was fixed

I read a full code review of this project (14 API/runtime issues + 5 database design
issues). Here's the plain-language version of each, grouped by real-world impact, and
what was done about it.

### Fixed — could break production or get the API knocked over today

| # | Problem in plain words | Real-world analogy | Fix |
|---|---|---|---|
| 1 | `getReadDB()` claimed to use a read replica but silently used the main database instead | A road sign pointing to a "detour" that actually loops back to the same jammed street | Now reads a separate `DATABASE_READ_URL`; falls back to the primary if you haven't provisioned a replica yet, but the function is now honest about which one it's using |
| 2 | `?limit=` accepted *any* number — `limit=50000000` was valid | A buffet with no plate-size limit — one person can take the entire kitchen's food in one visit | Added a hard max (`.max(100)`) via Zod |
| 3 | Raw database error messages (column names, constraint names) were sent straight to the client on any failure | A wrong-password error page that also prints your database's internal structure | Only pre-approved, intentional errors (404, 400, etc. — anything with a `statusCode` we set ourselves) show their message. Anything unexpected returns a generic "Something went wrong" while the real error still gets logged server-side |
| 4 | Any website could call this API from a browser (`cors()` wide open), and nothing throttled how many requests one client could send | A shop with no door and no queue — anyone walks in, any number of times, all at once | Added an allow-list for CORS origins (via env var) and `express-rate-limit` |
| 5 | The book *list* endpoint — the one every client hits first — was the only one with no cache | The one page everyone visits first is the one page nobody bothered to make fast | Added the same cache-aside pattern used elsewhere, keyed by page/limit |
| 6 | Pagination used `skip`/`take` — asking for "page 500" means Postgres reads and throws away 499 pages worth of rows first | Reading every page of a book out loud just to find page 500, instead of opening straight to it | Replaced with cursor/keyset pagination (see 7.1 below) |
| 7, 8 | Validation errors and controller errors were handled through two different, inconsistent code paths, producing different response shapes depending on which layer rejected the request | Two different customer-service scripts for the same kind of complaint, depending on which employee you happened to reach | Added one centralized Express error-handling middleware as the final safety net, so every error — no matter where it's thrown — leaves through the same door in the same JSON shape |
| 9 | If Redis went down, every cache operation failed *silently* — no log line anywhere | A smoke alarm with a dead battery — the fire happens and nobody's told | Added `logger.error` calls in every Redis catch block |
| 10 | `page`/`limit`/`pageNumber` were validated as "any digits" with no upper bound, then parsed *again*, separately, in the controller | Checking someone's ID says "is a number" but never checks if it's a realistic age like 40,000 | Bounded with `.max()`, and parsing now happens once, in validation, not duplicated in the controller |
| 11 | No cap on how many database connections the app could open, and no clean shutdown on restart | Leaving every tap in the building running when you leave, instead of turning off the main valve | Added an explicit pool size limit and a `SIGTERM`/`SIGINT` handler that closes DB/Redis connections cleanly before the process exits |
| 13 | No `helmet` (security headers), no `compression`, and the response headers advertised "this server runs Express" to anyone who asked | Leaving a "here's exactly what security system we use" sign on the front door | Added `helmet` and `compression` middleware |

### 7.1 Cursor pagination, explained (since this is the biggest conceptual change)

**Old way (offset pagination):** `?page=500&limit=20` becomes, in SQL terms, roughly
`OFFSET 9980 LIMIT 20` — Postgres has to walk through and discard the first 9,980 rows
*every single time*, even though you only wanted 20 of them. The cost grows with how deep
you page in.

**New way (cursor/keyset pagination):** instead of a page number, the client sends the
**id of the last item it already saw** (`?cursor=<lastId>&limit=20`). The query becomes
`WHERE id > <lastId> ORDER BY id LIMIT 20`. Because `id` is already indexed (it's the
primary key), Postgres can jump straight to that point in the index — no wasted scanning,
and the cost stays flat no matter how deep you page. The response includes a `nextCursor`
so the client knows what to send for the next page. The trade-off: you lose the ability
to jump straight to "page 500" arbitrarily — you can only page forward from where you are
— which is a normal, accepted trade-off for infinite-scroll-style or large-catalog APIs.

The k6 load test script was updated to use `cursor` instead of `page` for the list
scenario, since it now reflects how the real endpoint works.

### Intentionally left as-is (with reasons — see section 8)

- **#12** `responseMessage.js` — kept, because it matches your own established
  controller-pattern convention (`responseMessage.custom(...)` is used everywhere by
  design in your projects, per your global instructions), not because it was overlooked.
- **#14** Zero tests — left alone, because your global instructions say not to write
  test files unless explicitly asked.
- **D4** `User` disconnected from `Book`/`Page` — left alone, it's a product decision
  (see 5.6), not a code defect.

---

## 8. Database schema fixes applied (`prisma/schema.prisma`)

| ID | Problem | Fix |
|---|---|---|
| D1 | `Book → Page` relation had no explicit `onDelete` behavior | Added `onDelete: Restrict`, explicit and documented. Turned out Prisma's own default for a required relation *was already* `Restrict` under the hood — checked the original migration SQL and confirmed `ON DELETE RESTRICT` was already there. So this fix didn't change any runtime behavior; it changed the schema from "safe by accident" to "safe on purpose, written down" — which is still worth doing, because the next person reading the schema shouldn't have to go check the generated SQL to know what happens on delete |
| D2 | `title`, `author`, `coverUrl`, `appendix` were unbounded `TEXT` — no contract on max size | Added `@db.VarChar(n)` caps: `title` 500, `author` 300, `coverUrl` 2048 (a realistic max URL length). `appendix` stays as unbounded text since it's meant to hold long free-form content by design |
| D3 | Soft-delete boolean had no timestamp — "was this active last week" was unanswerable | Added `deletedAt DateTime?` to `User` and `Book`, set when `isActive` flips to `false` |
| D5 | `Page.id` used autoincrement `Int` while `User.id`/`Book.id` used `cuid()` — inconsistent PK strategy with no documented reason | Standardized `Page.id` on `cuid()` too |

**This migration has been applied** against the real database (Docker was started, the
migration was generated, reviewed line-by-line, and applied — see section 5.7 for the
full story and the exact SQL that ran).

---

## 9. Adding books through the API — the write path

Until this point, the API was **read-only** — no way to actually add a book except by
directly touching the database (`scripts/seed.js`, see section 1). A `POST /api/books`
endpoint was added, and tested by creating 12 real books through it, so this section
describes something that was actually run, not just designed on paper.

### 9.1 The endpoint

```
POST /api/books
Content-Type: application/json

{
  "title": "Test Book 1",
  "author": "Test Author 1",
  "coverUrl": "https://picsum.photos/seed/testbook1/400/600",
  "appendix": "Appendix notes for test book 1.",
  "pages": [
    { "pageNumber": 1, "content": "..." },
    { "pageNumber": 2, "content": "..." },
    { "pageNumber": 3, "content": "..." },
    { "pageNumber": 4, "content": "..." }
  ]
}
```

The whole book — metadata *and* every page's content — is sent in a single request, and
`totalPages` is **not** something the client sends; it's derived on the server as
`pages.length`. Never trust the client to tell you a count that the server can just
compute itself — if we took `totalPages` from the request body, a client could send
`totalPages: 9999` with only 4 real pages, and now the database says something that
isn't true.

### 9.2 Why this has to be a transaction (atomicity)

A book with `totalPages: 4` is a *promise* that 4 Page rows exist. Creating the Book row
and its Page rows are two separate database operations — if the server crashed, or the
connection dropped, *between* those two operations, you'd get a book that claims to have
4 pages but actually has 0 (or 2, or however many made it through). That's a broken,
inconsistent state that nothing in the application would automatically notice or fix.

The fix is Prisma's `$transaction`:

```js
const book = await db.$transaction(async (tx) => {
  const created = await tx.book.create({ data: { title, author, ... } });
  await tx.page.createMany({ data: pages.map((p) => ({ bookId: created.id, ... })) });
  return created;
});
```

Everything inside the transaction either **all** succeeds or **all** gets rolled back as
if none of it ever happened — this is the "A" in the classic database acronym **ACID**
(Atomicity, Consistency, Isolation, Durability), and it's the single most important
concept for any "create multiple related rows" endpoint. This was tested directly: a
request with duplicate `pageNumber` values was sent (`[1, 1]` — invalid), the request was
correctly rejected with a 400, and a follow-up query confirmed **zero** rows were written
for that book anywhere — not even a half-created Book row with no pages. Validation
actually ran *before* the transaction even opened, which is the cheapest possible way to
reject bad input — fail before you've spent a single database round-trip, not after.

### 9.3 What was actually verified, live

- Created 12 books, one request each → all returned `201 Created` with a real `book.id`
- `GET /api/books/:id` on the first one → returned title, author, `coverUrl`, `appendix`,
  and `totalPages: 4` — all correct, cover included, exactly as a client fetching a book's
  detail page would expect
- `GET /api/books/:id/pages/1` on the same book → returned the exact page 1 content that
  was sent in the create request
- `GET /api/books?limit=100` (no cursor, i.e. "page 1" of the catalog) → total count was
  `1012` (1000 original + 12 new — correct), but **none of the 12 new books appeared in
  that first page** — this is the cuid-ordering behavior predicted in section 5.2, now
  proven with real data instead of just described in theory
- A duplicate-`pageNumber` request → `400`, and a direct database check confirmed no
  `Book` row was left behind — atomicity held

### 9.4 Deliberate choice: cache is *not* invalidated on create

The book list is cached for 60 seconds (section 7, fix #5). Creating a new book does
**not** clear that cache. This was a conscious decision, not an oversight:

- A brand-new book gets a brand-new cache key namespace the moment someone fetches its
  detail page (`book:<newId>`) — there's no existing cache entry for it to collide with,
  so reads for the *new* book are never stale.
- The *list* cache might lag up to 60 seconds behind reality after a create — acceptable,
  because creates are rare (an admin/author action) and reads are extremely frequent (every
  visitor). This is the same "TTL bounds the worst case" reasoning from section 6, applied
  to a real decision instead of a hypothetical one.
- The alternative — actively invalidating every cached list-page key on every create —
  would require the cache to support pattern-based deletion (`DEL books:list:*`), which
  our simple `CacheManager` doesn't support (it only deletes one exact key at a time,
  section 6). Building that out for a 60-second staleness window that nobody would notice
  is exactly the kind of premature complexity worth avoiding — a good real example of
  "don't build the general solution before you have the specific need."

## 10. Scalability — what happens as the catalog grows

You asked specifically: if we're adding 10,000+ books (up from today's 1,012), is this
design still fine, and what would actually need attention? Split into "what's already
fine, unchanged" and "what starts to matter as it grows."

### 10.1 The real numbers, right now

| Table | Rows today | At 10,000 books (10x) |
|---|---|---|
| `Book` | 1,012 | ~10,000 |
| `Page` | ~245,500 | ~2,500,000 (avg ~250 pages/book) |
| `User` | 100 | unaffected (no relation to Book) |

2.5 million rows is a completely normal size for a single Postgres table — this is not
"big data" territory, it's what a single un-partitioned, un-sharded Postgres instance
handles every day without special tricks, **as long as the right indexes exist** for
however the table gets queried. That's the actual crux of DB scalability at this size:
not the row count, but whether every query has an index that matches it.

### 10.2 Reads at 10,000 books — already handled, nothing new needed

This is exactly what sections 5–7 already covers, and it doesn't change at 10x scale:
- List browsing → cursor pagination (section 7.1) stays flat-cost at any depth, because
  it's an index seek (`WHERE id > cursor`), not a scan.
- Single book / single page fetch → both already go through the unique/PK index, and
  both already sit behind a Redis cache. A cache hit never touches Postgres at all,
  regardless of table size.
- The one place table size *does* show up: `db.book.count({ where: { isActive: true } })`
  runs on every list cache-miss. At 10,000 rows this is trivial (Postgres can satisfy it
  almost entirely from the `isActive` index without reading full rows). It only becomes
  worth rethinking (e.g. a maintained counter, or an approximate count) somewhere in the
  multi-million-*books* range — which this product is nowhere near.

### 10.3 Writes at 10,000 books — this is the part that's actually new territory

The read side was already designed for scale before section 9 existed. The write side
(`POST /api/books`, section 9) is brand new, so it hasn't been stress-tested the way
reads have (`k6/` only exercises `GET` routes today). Things worth knowing if write
volume grows:

- **Per-request size is capped on purpose.** `pages` is limited to 1,000 entries in the
  Zod schema (section 9.1) — a real book is 100-400 pages, so this comfortably fits normal
  use while still putting a ceiling on how much one request can force the server and
  database to do at once. Without a cap, someone could send a "book" with 500,000 fake
  pages in a single request and tie up a database connection for an unreasonable amount
  of time — the exact same class of problem as the uncapped `limit` fixed in issue #2.
- **One transaction per book, not one transaction for a batch of books.** If you needed
  to *bulk-import* 10,000 books at once (not 10,000 separate API calls, but a single
  "import a catalog" operation), looping the current `POST /api/books` endpoint 10,000
  times would work but is the slow path — every call pays HTTP + validation + a fresh
  transaction's overhead. The faster, already-proven pattern in this codebase is
  `scripts/seed.js`'s approach: batch `createMany` for books, and raw batched multi-row
  `INSERT` for pages, done outside the request/response cycle entirely. **Rule of thumb:**
  API endpoints are for individual, user-triggered writes; bulk/administrative data loads
  belong in a script or background job, not a loop of API calls — this is a very common
  real-world distinction between "online" and "offline" (batch) write paths.
- **Connection pool sizing matters more under write load than read load.** A single
  `$transaction` holds one Postgres connection open for its whole duration (create Book +
  createMany Pages). If many create-requests land at once, each holds a connection until
  it commits or rolls back — this is exactly why fix #11 (explicit pool `max`, section 7)
  matters more once there's a real write path: reads that hit the Redis cache never touch
  a DB connection at all, but every create always does.
- **Foreign key + unique index maintenance cost.** Every `Page` insert has to update two
  index structures (the primary key, and the unique `(bookId, pageNumber)` index) and
  check the foreign key against `Book`. This is normal, expected Postgres work and scales
  linearly with insert volume — it's not a concern at 2,500 pages per import (one book's
  worth) or even 250,000 (100 books' worth via a script). It only becomes something to
  actively monitor at sustained high-frequency write loads (many books per second,
  continuously) — which is a very different product shape than "a catalog that
  occasionally gets new books added."

### 10.4 If "newest books first" becomes a requirement

Section 5.2/9.3 showed that id-ordered listing doesn't put new books first. If a real
product requirement shows up for "show newest first" (a very likely ask), the fix is:
`orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]`, with the cursor encoding *both*
`createdAt` and `id` (not just `id`) — because `createdAt` alone isn't guaranteed unique
(two books could be created in the same millisecond), so you need a second, always-unique
field as a tiebreaker for the cursor to stay stable. This is a well-known pattern
("compound cursor") and a good thing to mention if it comes up in your meeting as "I know
what the next step would be, just didn't build it speculatively."

## 11. How to present this in your meeting

Suggested flow, in order:

1. **What it is** — one line from section 1.
2. **Architecture** — draw the request-flow diagram from section 3, live, on a
   whiteboard if you can. It shows you understand the *shape* of the system, not just
   individual files.
3. **Database design** — walk through the 3-table diagram (5.1), explain the one-to-many
   relationship, and mention the primary-key inconsistency you found and fixed (D5) —
   this is a great talking point because it shows you can spot design smells, not just
   syntax errors.
4. **The review findings** — pick your top 3 favorites to go deep on instead of listing
   all 14. Good picks: #2 (unbounded limit = DoS), #6 (offset vs cursor pagination,
   because it's a genuinely interesting scaling concept), and #1 (the fake read
   replica, because it's a great example of "code that lies about what it does").
5. **Load test results** — you already have `k6/` results comparing pool sizes
   (`results-pool30.json` vs `results-pool-default.json`). That's real evidence of the
   pool-sizing issue (#11) mattering in practice — show before/after numbers if you can.
6. **What's left as an open question** — the `User` table (D4) is a great one to
   literally ask the room: "should this be tied to books, and how?" — shows you know
   the difference between a bug and a product decision.
7. **Live demo, if you want one** — create a book on screen (`POST /api/books`), then
   immediately `GET` it back by id, then fetch page 1 of its content. Then list books
   with no cursor and point out the new book usually *isn't* on the first page — a live,
   visible proof of the cuid-ordering point in section 5.2, which is a great "I actually
   understand this, not just copy-pasted it" moment.

---

## 12. Glossary (jargon used above, defined once)

- **ORM** — Object-Relational Mapper. Lets you write JS/TS instead of raw SQL; Prisma is one.
- **Migration** — a versioned, saved record of one change to the database structure.
- **Index** — a lookup structure that makes searching a column fast instead of scanning every row.
- **Foreign key** — a column that must match an id in another table; enforces valid relationships.
- **Primary key (PK)** — the unique id column of a table.
- **Cache-aside** — check cache first, fall back to DB on miss, then populate the cache.
- **TTL** — time-to-live; how long a cached value is kept before it auto-expires.
- **Offset pagination** — "skip N, take M" — gets slower the deeper you page.
- **Cursor/keyset pagination** — "give me items after id=X" — stays fast at any depth.
- **Middleware** — a function that runs *before* your route handler (auth checks, logging, validation, etc.).
- **Rate limiting** — capping how many requests one client can make in a time window.
- **Soft delete** — marking a row inactive instead of removing it from the database.
- **Transaction** — a group of database operations that either all succeed together or
  all get undone together; nothing "half happens."
- **Atomicity (the "A" in ACID)** — the guarantee a transaction gives you: all-or-nothing.
- **Idempotency** — doing the same operation twice has the same effect as doing it once;
  relevant for retried write requests (a client retry shouldn't create a duplicate row).
- **Compound cursor** — a cursor built from more than one column (e.g. `createdAt` + `id`)
  when the primary sort column alone isn't guaranteed unique.
