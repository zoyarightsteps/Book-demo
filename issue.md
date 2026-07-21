# Code Review: Book Demo API — This Does Not Scale

Full pass over `src/`, `prisma/schema.prisma`, `index.js`, `package.json`. Two parts:
API/runtime issues ranked by severity, then a dedicated database design section. No
hedging below — if something is broken, it's called broken.

---

## CRITICAL — these are live vulnerabilities, not future risk

### 1. `getReadDB()` is a fake function that lies about what it does
**`src/config/databases.js:15-17`**
```js
const getReadDB = () => {
  return getWriteDB();
};
```
This is the worst kind of bug — one that reads as correct. There is a dedicated
read-replica Postgres container provisioned in this infra
(`rightsteps-postgres-read`) and every single read in this codebase calls
`getReadDB()` as if it's using it. It is not. It's a copy-paste of `getWriteDB()`
with a different name. Anyone reading `book.service.js` would reasonably assume reads
are offloaded to a replica — they are not, 100% of traffic hits the primary. Writing a
function whose name asserts a guarantee it doesn't provide is worse than not writing
it at all.

### 2. `limit` has no upper bound — this is a one-line DoS
**`src/modules/book/validations/book.schema.js:6`**
```js
limit: z.string().regex(/^\d+$/).optional(),
```
`\d+` accepts any length. `GET /api/books?limit=50000000` sails through validation
straight into `db.book.findMany({ take: limit })`. There is no rate limiter anywhere
in `index.js` to slow that down either. One `curl` in a loop is enough to put this
database on its knees. This is not a scale concern, it's a today concern — every other
finding in this document is secondary to the fact that this endpoint has no floor
under it.

### 3. Every error, including raw DB errors, gets serialized straight to the client
**`src/utils/httpResponse.js:10-16`**
```js
message: error.message || 'Something went wrong',
```
Whatever Prisma or Postgres throws — constraint names, column names, connection
strings in stack context — goes directly into the HTTP response body, unfiltered.
This is textbook information disclosure. Nobody thought about what an attacker
learns from a 500 response here.

### 4. Wide-open CORS, zero rate limiting, in the same file
**`index.js:11`**
```js
app.use(cors());
```
No origin allowlist. No `express-rate-limit`, no throttling middleware of any kind
anywhere in the dependency tree. Combined with #2, there is *nothing* — not one
control — standing between this API and someone hammering it into the ground.

---

## HIGH — will break in production, not hypothetical

### 5. The one endpoint that needs caching most has none
**`src/modules/book/services/book.service.js:8-25`**
`getBookByIdService` and `getBookPageService` both use Redis. `getBooksService` — the
list endpoint, the one every client hits on page load — does not. It runs a `COUNT(*)`
and a `findMany` on *every single call*, uncached, uncapped (#2). Whoever wrote the
caching layer clearly understood cache-aside — they just didn't apply it to the
endpoint that actually needed it.

### 6. Offset pagination on a table meant to hold hundreds of thousands of rows
**`src/modules/book/services/book.service.js:11, 18-19`**
`skip`/`take` means page 500 requires Postgres to scan and discard 500×limit rows
before returning anything. This degrades linearly with table size and there is no
cursor/keyset pagination anywhere in this codebase to replace it when it does.

### 7. No global error middleware — two incompatible error-handling strategies coexist
**`index.js`** (missing), **`src/middlewares/validateRequest.middleware.js:6`**
`validateRequest` calls `next(error)`, which implies a centralized error handler is
expected downstream. There isn't one — `index.js` never registers
`(err, req, res, next)`. So validation errors skip the app's JSON envelope entirely
and fall through to Express's default handler, while every controller *also*
independently try/catches and calls `httpError` by hand. Two different error paths
were built and only one of them is actually reachable consistently. This means
clients get inconsistent error response shapes depending on *which layer* rejected
the request — validation vs. business logic — which is exactly the kind of thing
that should never be true of a JSON API.

### 8. `asyncHandler` wraps every controller and does nothing
**`src/modules/book/controllers/book.controller.js`**
Every controller is wrapped in `asyncHandler(...)` *and* has its own manual
try/catch. The try/catch catches everything before it ever reaches the point
`asyncHandler` exists to handle. It's dead code that survived a refactor — a sign
nobody understood what the utility was for when it was added, or removed the
try/catch when it stopped being necessary.

### 9. Redis failures vanish into a black hole
**`src/config/redis.js:23-24, 32-34, 41-44`**
```js
} catch (error) {
  return null;
}
```
Every cache operation swallows its own error with zero logging — despite a `logger`
module being imported and used everywhere else in this codebase. If Redis goes down
in prod, cache hit rate silently drops to zero with no log line, no metric, no signal
anywhere. On-call debugging this would see "the DB got slower" and have nothing
pointing them at the actual cause.

---

## MEDIUM

### 10. Zod validates shape, not bounds — and parsing is duplicated
**`src/modules/book/validations/book.schema.js`**
`page`, `limit`, `pageNumber` are validated as `/^\d+$/` strings, then separately
`parseInt`'d in the controller. Validation and parsing are two different steps done
in two different files with no shared source of truth, and there's no `.max()`
anywhere — `pageNumber=99999999999999999999` passes validation cleanly and produces
undefined overflow behavior downstream instead of a clean 400. This is what
`z.coerce.number().int().min(1).max(N)` exists to prevent, and it isn't used once in
this codebase.

### 11. No pool sizing, no graceful shutdown
**`src/config/databases.js:9`**
`PrismaPg` gets instantiated with a bare connection string, no `max` pool size
configured. `index.js` has no `SIGTERM`/`SIGINT` handler to call `$disconnect()`
either. Every rolling restart in a real deployment leaks connections until Postgres
hits `max_connections`.

---

## LOW — smaller, but each one is evidence of the same pattern: written once, never revisited

### 12. `responseMessage.js` is an identity function pretending to be an abstraction
**`src/utils/responseMessage.js`**
```js
const responseMessage = { custom: (message) => message };
```
This takes a string and returns the same string. It's imported into every controller
for no functional reason. Either build out real message templates or delete it —
right now it's indirection with zero payoff.

### 13. No `helmet`, no `compression`, default `X-Powered-By` header exposed
**`index.js`**
Not disabled, not configured, not present. Trivial to add, currently entirely
missing — this server announces "Express" on every response header and ships no
baseline security headers at all.

### 14. Zero tests
**`package.json:8`**
```json
"test": "echo \"Error: no test specified\" && exit 1"
```
Not one unit or integration test in this repo. Every issue listed above can regress
silently on the next commit with nothing to catch it.

---

## DATABASE DESIGN — `prisma/schema.prisma`

This file is small (3 models, 47 lines) and still has five distinct design problems.
Small schema is not an excuse — there was less surface area to get wrong here, not more.

### D1. `Book → Page` has no `onDelete` rule — data integrity time bomb
**Line 43**
```prisma
book Book @relation(fields: [bookId], references: [id])
```
No `onDelete` specified on a required relation. Default Postgres/Prisma behavior
blocks the delete with a foreign key violation the instant someone tries to remove a
book that has pages — which is every book, since every book has 100-400 pages by
design (see `seed.js`). There is no delete endpoint yet. That is the *only* reason
this hasn't already broken in someone's face. It needs `onDelete: Cascade` (or an
explicit decision to soft-delete only and never hard-delete, which should then be
enforced, not left to chance).

### D2. Every text column is unbounded — no data contract at the DB layer
**Lines 22-25**
`title`, `author`, `coverUrl`, `appendix` are all plain `String`, which Postgres
stores as unlimited `TEXT`. There is currently no create/update API, so this is
dormant — but that also means the *only* thing that will ever constrain these values
is whatever validation gets bolted onto the write endpoint later, whenever that gets
built, by whoever builds it. The schema itself asserts no contract at all. A `coverUrl`
column with no length cap can hold a 10MB string and Postgres will not stop it.

### D3. Soft-delete flag with no audit trail
**`User.isActive` line 13, `Book.isActive` line 27**
A boolean tells you the current state and nothing else — not when it changed, not
why, not who changed it. There's no `deletedAt`, no history table, nothing. "Was this
book active last Tuesday" is an unanswerable question with this schema, and that's a
normal question a real product will need answered eventually.

### D4. `User` model is completely disconnected from the rest of the schema
**Lines 9-18**
Zero relations to `Book` or `Page`, anywhere. It has its own index
(`@@index([isActive])`), it gets 100 fake rows seeded into it (`seed.js`), and it is
never touched by a single API route or referenced by any other model. A schema is
supposed to model relationships between the things that matter to the product. This
model models nothing — it just exists. Either this is scaffolding for an unbuilt
feature (ownership, reading history, favorites) or it's dead weight that shouldn't be
in the schema at all. Right now there's no way to tell which, and that ambiguity is
itself the problem — a schema should not leave you guessing why a table exists.

### D5. Inconsistent primary key strategy
**`Page.id` line 37 vs. `User.id`/`Book.id` lines 10, 21**
`Page` uses a plain autoincrement `Int`. Everything else uses `cuid()` strings. Mixing
surrogate key strategies within the same schema, with no comment or convention
explaining why, is the kind of inconsistency that suggests the models were written at
different times with no design pass tying them together — not a deliberate choice.

---

## Bottom line

This is not "needs tuning before scale" — items #1 through #4 mean the API can be
knocked over *today*, at current traffic, by a single person with `curl`. #1 means the
read replica this team provisioned is doing nothing. #5 and #6 mean the one endpoint
every client actually calls does the most expensive possible version of its job on
every request. The schema (D1-D5) adds up to the same story at the data layer: no
cascade rules, no size limits, no audit trail, one table nobody can explain, and two
different ID conventions in a 3-table schema. None of this is subtle — it's the kind
of thing that gets caught by reading the code once, carefully, which is what this
review is. Fix order: #2 and #4 first (a package install and a `.max()` call, not a
redesign), then #1, #5, #6, then D1 before this touches anything resembling real
traffic.
