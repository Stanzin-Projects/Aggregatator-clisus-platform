# DATABASE.md — Clisus Data Model

**Source of truth for:** tables, columns, constraints, indexes and data-handling rules.
Executed DDL lives in [`server/schema.postgres.sql`](server/schema.postgres.sql) — this
document and that file must stay in sync; a schema change requires both.

---

## 1. Technology

- **PostgreSQL 18**, local instance on `127.0.0.1:5432`.
- Database **`clisus`**, connection via `DATABASE_URL`
  (dev default `postgres://postgres@127.0.0.1:5432/clisus`).
- Access pattern: one `pg` `Pool` (`max: 10`), hand-written parameterized SQL. **No ORM.**
- Conventions: ids are UUIDv4 strings (`TEXT`), timestamps are **epoch milliseconds**
  (`BIGINT`), money is **paise** (`BIGINT`, ₹ × 100), booleans are `SMALLINT` 0/1
  (kept from the SQLite port; do not introduce a second boolean style).

## 2. Tables & columns

### `companies` — accounts (buyers, sellers, admin)
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `name` | TEXT NOT NULL | Display name |
| `email` | TEXT NOT NULL UNIQUE | Lowercased at write |
| `password_hash` | TEXT NOT NULL | `scrypt$saltB64$hashB64` |
| `gstin`, `phone`, `city`, `sector`, `about` | TEXT nullable | Seller profile (register payload) |
| `gst_legal_name`, `gst_trade_name`, `gst_address` | TEXT nullable | Company-submitted GST identity details; edits reset GST verification and approval |
| `gst_document_status` | TEXT NOT NULL DEFAULT `'missing'` | `missing` \| `uploaded` \| `correction_requested` |
| `gst_verification_status` | TEXT NOT NULL DEFAULT `'pending'` | `pending` \| `verified` \| `manual_verified` \| `invalid` \| `inactive` \| `unavailable` \| `mismatch` |
| `gst_verification_method`, `gst_registration_status` | TEXT nullable | `automatic` \| `manual`; provider registration state is `active` \| `inactive` |
| `gst_official_details`, `gst_match_results` | JSONB nullable | Normalized official details and field match outcomes; only owner/admin endpoints expose GST details |
| `gst_verified_at` | BIGINT nullable | epoch-ms last lookup/manual review time |
| `gst_verified_by` | TEXT FK → `companies(id)` nullable | Admin actor for a manual review; `NULL` for automatic lookup |
| `gst_verification_notes`, `gst_rejection_reason` | TEXT nullable | Manual audit notes / unsuccessful verification reason |
| `company_approval_status` | TEXT NOT NULL DEFAULT `'pending'` | `pending` \| `approved` \| `rejected` \| `correction_requested`; separate from GST result and document status |
| `company_approval_reason`, `company_approved_at`, `company_approved_by` | TEXT / BIGINT / FK nullable | Latest admin decision and actor |
| `avatar_url` | TEXT nullable | Profile photo path (`/api/uploads/avatars/<company_id>/<file>`); the image itself is a file, never in the row. Editable by every role |
| `verified` | SMALLINT NOT NULL DEFAULT 0 | Legacy-compatible approval flag; changed only alongside an admin approval decision |
| `suspended` | SMALLINT NOT NULL DEFAULT 0 | Kill-switch: hides all its products |
| `failed_logins` | INTEGER NOT NULL DEFAULT 0 | Consecutive failures |
| `locked_until` | BIGINT NOT NULL DEFAULT 0 | 5 failures ⇒ +15 min |
| `created_at` | BIGINT NOT NULL | epoch-ms |
| `role` | TEXT NOT NULL DEFAULT `'company'` | `'company'` (a seller) \| `'admin'` \| `'buyer'` — buyers are created at checkout (`kind: "buyer"`) and cannot list products (server 403) |
| `google_sub` | TEXT, unique idx | Google subject (nullable) |
| `two_fa_enabled` | SMALLINT NOT NULL DEFAULT 0 | Account 2FA switch |
| `otp_hash`, `otp_purpose`, `otp_expires_at`, `otp_attempts` | | **Account-2FA** state (enrolled authenticator-style flow) |

Constraints: `UNIQUE(email)`; unique index `idx_companies_google_sub`.

### `gst_verification_events` — append-only GST and company review audit
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID |
| `company_id` | TEXT NOT NULL FK → `companies(id)` CASCADE | Company being reviewed |
| `actor_id` | TEXT FK → `companies(id)` SET NULL | Admin for manual verification/approval; company for submitted-detail or upload changes |
| `event_type`, `method`, `status` | TEXT | Lookup/manual verification, upload/detail change, or approval decision |
| `notes`, `reason` | TEXT nullable | Admin notes and decision/rejection reason |
| `result_json` | JSONB nullable | Normalized provider/manual result only; never credentials or raw provider payload |
| `created_at` | BIGINT NOT NULL | epoch-ms |

`idx_gst_verification_events_company(company_id, created_at DESC)` supports admin history. The
idempotent schema backfills existing uploaded certificates and preserves prior admin approval
decisions. A legacy approval alone does not grant selling access: seller access also requires an
uploaded certificate and a current successful active GST verification. New approvals require
those same conditions and no recorded mismatch.

> **Duplication warning:** account-level OTP columns on `companies` coexist with the
> per-challenge `otp_challenges` table (login codes). Both are in active use for
> different purposes — do not merge them casually. **[NEEDS APPROVAL]** if consolidating
> (PRD FR-16-adjacent cleanup).

### `products` — seller listings
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `company_id` | TEXT NOT NULL FK → `companies(id)` **ON DELETE CASCADE** | Owner |
| `name`, `category` | TEXT NOT NULL | Validated server-side |
| `price` | BIGINT NOT NULL | **paise**; always kept equal to `final_selling_price` (the customer-facing price). Server rejects ≤0 or >1e11 |
| `cost_price` | BIGINT nullable | Company's own cost, paise — **never public** |
| `company_selling_price` | BIGINT nullable | Company's asking price, paise — the admin's base for the final price |
| `clisus_additional_amount` | BIGINT NOT NULL DEFAULT 0 | Clisus platform/product charge, paise — **admin-only write, never public** |
| `final_selling_price` | BIGINT nullable | Customer price = `company_selling_price + clisus_additional_amount`. `NULL` only on pre-feature rows; the idempotent boot backfill adopts each such row exactly once |
| `approval_status` | TEXT NOT NULL DEFAULT `'pending'` | `'pending'` → `'approved'` \| `'rejected'`. Feed and orders filter `= 'approved'`; only admin routes change it |
| `approved_by` | TEXT FK → `companies(id)` nullable | Admin who approved/rejected |
| `approved_at` | BIGINT nullable | Decision time (epoch-ms) |
| `unit` | TEXT NOT NULL DEFAULT `'unit'` | Legacy — kept for existing rows only; no longer accepted by the API or shown to buyers, sellers or admin (stock counts are the only quantity shown) |
| `moq` | INTEGER NOT NULL DEFAULT 1 | Legacy minimum-order field — no longer collected from sellers, shown to buyers or enforced on orders; new rows stay `1` (one unit per line item, quantity chosen at checkout) |
| `stock` | INTEGER nullable | Units available. `NULL` = seller never declared a count (legacy rows); `0` = out of stock; buyers see the live value |
| `description`, `image` | TEXT nullable | `image` = local WebP path |
| `status` | TEXT NOT NULL DEFAULT `'active'` | Feed filters `status='active'` (in addition to `approval_status='approved'`) |
| `created_at` | BIGINT NOT NULL | Feed orders by this DESC |

**Backfill rule:** `UPDATE products … WHERE final_selling_price IS NULL` runs at every
boot (schema file, single transaction with the DDL). Legacy rows get
`cost = selling = final = price`, amount 0, `approved` — so existing listings keep
selling untouched. New rows always insert a non-NULL `final_selling_price`, so they
are never re-adopted.

### `product_price_history` — pricing audit trail
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `product_id` | TEXT NOT NULL FK → `products(id)` **ON DELETE CASCADE** | |
| `previous_price` | BIGINT nullable | paise before the change; `NULL` on the very first approval |
| `new_price` | BIGINT NOT NULL | paise — the customer-facing final price |
| `clisus_additional_amount` | BIGINT NOT NULL DEFAULT 0 | amount in force after the change |
| `changed_by` | TEXT FK → `companies(id)` **ON DELETE SET NULL** | admin (or the company, for `company_edit`) |
| `change_type` | TEXT NOT NULL | `admin_review` \| `margin_update` \| `company_edit` |
| `created_at` | BIGINT NOT NULL | epoch-ms |

Exactly one row per actual final-price change (the writer skips no-op updates).
Admins see it under the product's "Price history" in the review panel.

### `notifications` — in-app notification feed (all roles)
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `user_id` | TEXT NOT NULL FK → `companies(id)` **ON DELETE CASCADE** | **recipient** account (admin, company or buyer) — always derived from the session |
| `company_id` | TEXT nullable FK → `companies(id)` **ON DELETE SET NULL** | the subject company an admin event is about (NULL for company/buyer rows) |
| `type` | TEXT NOT NULL | notification type: `company_registration`, `company_approved`, `product_submitted`, `product_resubmitted`, `product_approved`, `product_rejected`, `product_price_updated`, `enquiry_received`, `rfq_posted`, `quotation_received`, `quotation_accepted`, `quotation_rejected`, `order_received`, `order_confirmation`, `order_placed`, `order_status_updated` |
| `title` | TEXT NOT NULL | e.g. `New product: AHU-500` |
| `body` | TEXT nullable | one-line detail shown under the title |
| `entity_type` | TEXT nullable | `company` \| `product` \| `rfq` \| `quotation` \| `order` — how the UI deep-links the event |
| `entity_id` | TEXT nullable, **no FK** | id of that entity (informational — the event survives the entity's deletion) |
| `dedupe_key` | TEXT nullable | identity of the business event; unique per recipient so a retried request is a no-op |
| `read_at` | BIGINT nullable | epoch-ms; `NULL` = unread (badge count + arrival chime) |
| `is_read` | SMALLINT **generated** | `CASE WHEN read_at IS NULL THEN 0 ELSE 1 END` — one source of truth, safe to index/filter |
| `created_at` | BIGINT NOT NULL | epoch-ms |
| `meta` | JSONB nullable | presentation hint only (e.g. `{"url":"#/orders"}`); never read for authorization |

One row **per recipient** per event. Writes go through `server/notifications.js`
(`stage`/`deliver`/`notify`): the row is committed **before** its Socket.IO
event is emitted, and insert/emit failures are logged and swallowed so a
notification can never break the business action. Admin rows fan out to every
`role = 'admin'`; company/buyer rows go only to the account that owns the
resource. Pre-existing queue items are seeded idempotently at boot.
Reads are paginated (`OFFSET/LIMIT`, newest first) and filterable by
`unread`/`read`; deletes are per-row (owner only).

### `notification_prefs` — per-account delivery preferences
| Column | Type | Notes |
|---|---|---|
| `user_id` | TEXT PK FK → `companies(id)` **ON DELETE CASCADE** | one row per account; no row = column defaults |
| `in_app`, `sound`, `push` | SMALLINT NOT NULL DEFAULT 1/1/0 | channel switches |
| `orders`, `products`, `payments`, `company`, `enquiries` | SMALLINT NOT NULL DEFAULT 1 | category switches; unlisted types are never suppressed |
| `quiet_start`, `quiet_end` | INTEGER nullable | minutes from midnight; both set or both `NULL`; a window may wrap past midnight |
| `updated_at` | BIGINT NOT NULL | epoch-ms |

Preferences gate **delivery only** (socket alert, chime, push) — a muted
category is still persisted, so history and the unread count stay truthful.
`server/notifications.js` reads them in one query per event (`loadPrefs`) and
marks the emitted payload `silent` instead of dropping the row.

### `push_subscriptions` — Web Push endpoints per device
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `user_id` | TEXT NOT NULL FK → `companies(id)` **ON DELETE CASCADE** | owner, always from the session |
| `endpoint` | TEXT NOT NULL **UNIQUE** | browser-issued push URL; unique so a device upserts instead of duplicating |
| `p256dh`, `auth` | TEXT NOT NULL | subscription public key / auth secret (not secrets of the account) |
| `user_agent` | TEXT nullable | device hint |
| `created_at`, `last_used_at` | BIGINT / BIGINT nullable | successful delivery stamps `last_used_at` and resets `failures` |
| `failures` | INTEGER NOT NULL DEFAULT 0 | consecutive transient failures (observability) |

Rows are managed only by `POST /api/push/subscribe` / `unsubscribe` (session-
scoped; an endpoint owned by another account is **409**) and pruned by the push
worker when a service answers 404/410.

### `notification_outbox` — push retry queue
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `notification_id` | TEXT NOT NULL **UNIQUE** FK → `notifications(id)` **ON DELETE CASCADE** | one job per notification; re-queueing is a no-op |
| `user_id` | TEXT NOT NULL FK → `companies(id)` **ON DELETE CASCADE** | recipient |
| `attempts` | INTEGER NOT NULL DEFAULT 0 | max 5, exponential backoff from 15s |
| `next_attempt_at` | BIGINT NOT NULL | due time for the worker |
| `sent_at` | BIGINT nullable | set on success (or after the final attempt) — row is kept for audit |
| `last_error` | TEXT nullable | last transport error, truncated |
| `created_at` | BIGINT NOT NULL | epoch-ms |

Written by the notification service **after** the notification row commits, and
drained by `server/push.js` (boot sweep then every 15s). This is what makes a
push survive a restart between "row saved" and "push sent".

### `account_deletion_requests` — ask-to-leave queue
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `company_id` | TEXT FK → `companies(id)` **ON DELETE SET NULL** | the account asking; becomes NULL once the account is deleted |
| `account_name`, `account_email`, `account_role` | TEXT NOT NULL | snapshot so the audit trail survives the deletion |
| `reason` | TEXT nullable | why the owner wants to leave (≤500 chars) |
| `status` | TEXT NOT NULL DEFAULT `'pending'` | `'pending'` → `'approved'` \| `'rejected'`; only an admin writes it |
| `admin_note` | TEXT nullable | included in the decision email to the account |
| `decided_by` | TEXT FK → `companies(id)` **ON DELETE SET NULL** | the admin who decided |
| `created_at`, `decided_at` | BIGINT NOT NULL / nullable | epoch-ms |

`UNIQUE (company_id) WHERE status = 'pending'` — one open request per account; a
declined request can be repeated later. Nothing is ever removed by the request
itself: an approval is what deletes the `companies` row (cascading products,
orders, RFQs, sessions and notifications) **after** the decision email has been
delivered by the mail transport.

### `sessions`
| Column | Type | Notes |
|---|---|---|
| `token_hash` | TEXT PK | **SHA-256 of the cookie value** — plaintext never stored |
| `company_id` | TEXT NOT NULL FK CASCADE | |
| `expires_at`, `created_at` | BIGINT NOT NULL | 7-day TTL |

### `otp_challenges` — login / registration email codes
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | Opaque challenge id |
| `company_id` | TEXT NOT NULL FK CASCADE | |
| `purpose` | TEXT DEFAULT `'login'` | `'login'` \| `'enable'` |
| `code_hmac` | TEXT NOT NULL | `HMAC-SHA256(OTP_HMAC_SECRET, code)` — **never plaintext** |
| `expires_at` | BIGINT NOT NULL | 5 min |
| `failed_attempts` | INTEGER DEFAULT 0 | Max 5 |
| `consumed_at`, `invalidated_at` | BIGINT nullable | Single-use; superseded codes voided |
| `created_at` | BIGINT NOT NULL | Rows >24 h purged |

### `rfqs` — buyer requests for quotation
`id` PK, `company_id` FK CASCADE (buyer), `title` NOT NULL, `details`, `quantity` INT
DEFAULT 1, `created_at` BIGINT.

### `quotations` — seller responses
`status` ∈ `pending` (default) \| `accepted` \| `rejected`, set by the RFQ
owner through `POST /api/rfqs/:rid/quotations/:qid/decision`; the seller is
notified either way. Existing rows backfill to `pending`.
`id` PK, `rfq_id` FK `rfqs` CASCADE, `company_id` FK `companies` CASCADE (seller),
`price` BIGINT (paise) nullable, `notes`, `created_at`,
**`UNIQUE (rfq_id, company_id)`** — one quote per seller per RFQ.

### `orders` / `order_items` — buyer purchases
`orders`: `id` PK, `buyer_id` FK → `companies(id)` CASCADE, `total` BIGINT (**paise**),
`created_at` BIGINT.
`order_items`: `id` PK, `order_id` FK CASCADE, `product_id` FK CASCADE, `seller_id` FK
CASCADE (denormalised for seller-side queries), `qty` INT, `unit_price` BIGINT (**paise,
captured at purchase time**).

Placing an order runs in **one transaction**: check stock → `UPDATE … WHERE stock >= qty`
→ insert order + items → COMMIT. Any failure rolls the decrement back, so inventory can
never go negative and buyers only ever see real counts.

`orders.status` ∈ `placed` (default) \| `confirmed` \| `shipped` \| `delivered` \|
`cancelled`. Only an admin moves it (`PUT /api/admin/orders/:oid/status`); the
buyer and every seller with a line in the order are notified of each transition.

### `order_suborders` — per-seller fulfilment
A parent `orders` row can span several companies. `POST /api/admin/orders/:oid/verify`
(CONFIRM AND FORWARD) stamps `orders.verified_at`, sets the parent to `confirmed` and
creates **one suborder per selling company**.

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `order_id` | TEXT NOT NULL FK → `orders(id)` **ON DELETE CASCADE** | parent |
| `seller_id` | TEXT NOT NULL FK → `companies(id)` **ON DELETE CASCADE** | owning company |
| `status` | TEXT NOT NULL DEFAULT `'forwarded'` | `forwarded` → `accepted` → `processing` → `ready_for_dispatch` → `dispatched` → `out_for_delivery` → `delivered`; or `cancelled` |
| `subtotal` | BIGINT NOT NULL | paise, this seller's lines, captured at forward time |
| `tracking_carrier`, `tracking_number`, `tracking_url` | TEXT nullable | set only by the dispatch transition |
| `accepted_at`, `ready_at`, `dispatched_at`, `delivered_at` | BIGINT nullable | epoch-ms milestones |
| `created_at`, `updated_at` | BIGINT NOT NULL | epoch-ms |

`UNIQUE(order_id, seller_id)`. The transition table lives in `server/index.js`
(`SUBORDER_TRANSITIONS`); a move may not skip a state or go backwards, and
`dispatched` requires a carrier plus tracking number. The **parent** status is derived
from the suborders by `syncParentStatus()`: every delivered ⇒ `delivered`, any in transit
⇒ `shipped`, otherwise `confirmed`. Legacy verified orders are materialised lazily on
read (`ensureSuborders()`); unverified orders never get suborders, so sellers see nothing
before the admin releases the order.

### `order_status_events` — order timeline & audit trail
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `order_id` | TEXT NOT NULL FK → `orders(id)` **ON DELETE CASCADE** | |
| `suborder_id` | TEXT nullable FK → `order_suborders(id)` **ON DELETE CASCADE** | present when the event is a seller action |
| `actor_id` | TEXT nullable FK → `companies(id)` **ON DELETE SET NULL** | who acted |
| `actor_role` | TEXT NOT NULL | `buyer` \| `company` \| `admin` \| `system` |
| `status` | TEXT NOT NULL | the state or action that was recorded (`forwarded`, `dispatched`, `issue_reported`, `cancelled`, …) |
| `note` | TEXT nullable | admin rejection reason / seller stock-issue text |
| `created_at` | BIGINT NOT NULL | epoch-ms |

Append-only. Written by `logOrderEvent()`; a write failure is logged and never rolls back
the business action. The buyer's order view and the admin's order centre read it.

### `login_attempts` — **unused**
`ip TEXT`, `at TEXT` — referenced nowhere in application code. **Recommendation: drop it**
or wire it into IP rate limiting after approval (PRD FR-16 / §13.3).

## 3. Relationships (ER)

```
companies 1 ──< products
companies 1 ──< product_price_history   (changed_by, ON DELETE SET NULL)
products  1 ──< product_price_history   (ON DELETE CASCADE)
companies 1 ──< notifications           (user_id recipient, ON DELETE CASCADE)
companies 1 ──< notifications           (company_id subject, ON DELETE SET NULL)
companies 1 ──   notification_prefs      (one row per account)
companies 1 ──< push_subscriptions      (one row per device)
notifications 1 ── notification_outbox  (one push job per notification)
companies 1 ──< sessions
companies 1 ──< account_deletion_requests   (ON DELETE SET NULL, keeps the snapshot)
companies 1 ──< otp_challenges
companies 1 ──< rfqs
companies 1 ──< quotations          (seller side)
rfqs      1 ──< quotations
companies 1 ──< orders               (buyer side)
orders    1 ──< order_items
orders    1 ──< order_suborders      (one per selling company)
companies 1 ──< order_suborders      (seller side)
orders    1 ──< order_status_events  (timeline/audit; suborder events cascade)
products  1 ──< order_items
```

All child rows cascade on parent delete: **deleting a company removes its products,
sessions, OTP challenges, RFQs, quotations, orders and its admin notifications** (its sales history leaves with it
via `order_items.seller_id`). There is no soft delete anywhere —
admin "suspension" (`suspended = 1`) is the reversible alternative and must be preferred
over row deletion.

## 4. Constraints & validation

**Database level:** PKs, FKs with cascade, `UNIQUE(email)`, `UNIQUE(google_sub)`,
`UNIQUE(rfq_id, company_id)`, `NOT NULL` on every security-critical column.

**Application level (server, always re-checked):**
- `validateProduct()`: name & category required; selling price (`companySellingPrice`,
  legacy alias `price`) finite, `> 0`, `≤ 1e11` rupees; optional `costPrice` ≥ 0;
  both rounded to integer paise. **It never accepts a Clisus amount** — only the
  admin review/pricing routes may set it.
- Product review: new rows insert as `pending`; the feed and the order lookup filter
  `approval_status = 'approved'`; approval recomputes `final = selling + amount`
  entirely server-side (both values validated there) and stamps `approved_by/at`;
  a company price edit resets the row to `pending`. Amounts < 0 or non-numeric ⇒ 400.
- Orders: every line coerced to `{ id, qty ∈ [1, 1e6] }`, merged duplicates; rows, prices
  and stock are re-read from the database inside the transaction — the body only ever
  supplies ids and quantities.
- Email format + lowercasing; password policy (≥10 chars, upper, lower, digit).
- Rate/lockout state lives in `companies.failed_logins` / `locked_until`.

**Not enforced by the DB (known gaps, documented deliberately):**
- No `CHECK (price > 0)` — validation exists only in app code. **Optional hardening.**
- No `CHECK (role IN ('company','admin'))`.
- No `status` enum check.

*Decision:* add these three `CHECK` constraints as idempotent DDL only if approved —
cheap, but they must be applied to the existing rows first (PRD §13-adjacent; **[NEEDS APPROVAL]**).

## 5. Indexes — mapped to real queries

| Index | Serves |
|---|---|
| `idx_products_company` | `SELECT * FROM products WHERE company_id = $1` (Seller Hub) |
| `idx_products_status` | Public feed `WHERE status = 'active'` |
| `idx_products_approval` | Feed/order gating `WHERE approval_status = 'approved'` + admin pending-first queue sort |
| `idx_price_history_product` | Price history per product (admin detail view) |
| `idx_notifications_user` | Bell feed `WHERE user_id = $1 ORDER BY created_at DESC` + unread count |
| `idx_notifications_user_unread` | Partial: unread badge/`filter=unread` (`WHERE read_at IS NULL`) |
| `idx_notifications_company` | Admin events **about** a company (`company_id`, created_at DESC) |
| `idx_notifications_dedupe` | **Unique** `(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL` — retries collapse into one row |
| `idx_push_subscriptions_user` | Every device of one recipient (`WHERE user_id = $1`) |
| `UNIQUE(notification_outbox.notification_id)` | Idempotent queueing of a push job |
| `idx_outbox_due` | Partial `(next_attempt_at) WHERE sent_at IS NULL` — the worker's due-job scan |
| `idx_companies_role` | Admin queries `WHERE role = 'company'` |
| `idx_companies_verified` | Verified-filter queries |
| `idx_sessions_expiry` | `DELETE FROM sessions WHERE expires_at < $1` |
| `idx_otp_challenges_company (company_id, purpose, created_at DESC)` | Invalidate prior codes on resend |
| `idx_otp_challenges_expiry` | Expiry cleanup |
| `idx_rfqs_company (company_id, created_at DESC)` | Buyer's RFQ list |
| `idx_quotations_rfq`, `idx_quotations_company (company_id, created_at DESC)` | Quote board / seller list |
| `idx_orders_buyer (buyer_id, created_at DESC)` | Buyer's order history |
| `idx_order_items_order`, `idx_order_items_seller` | Order receipt lines / seller-side sales |
| `UNIQUE idx_companies_google_sub` | Google sign-in lookup |

The feed's `JOIN companies` runs through the `companies` PK — no extra index needed.
Current volumes (7 products, 10 companies) mean **no further indexing is justified**;
re-evaluate only when the feed exceeds ~10k rows. Do not pre-optimize.

## 6. Ownership & authorization

- Every read/write of a child row is scoped `AND company_id = $sessionCompany`; a miss
  returns **404** so foreign row existence is never revealed (API.md §4).
- Admin reads may bypass ownership (`role = 'admin'`) — the only bypass that exists.
- Notification feed rows are scoped `AND user_id = $sessionCompany` on read **and**
  delete; one admin can never see or remove another admin's notifications.
- **Never** take `companyId` from a request body/path for a write; derive it from the
  session. (Existing code follows this; it is a hard rule in AGENTS.md.)
- **No Postgres row-level security (RLS).** With a single application role and pooled
  connections, RLS would add policy complexity without isolation benefit. Revisit only
  if multiple untrusted consumers share the DB — **[NEEDS APPROVAL]**, not MVP.

## 7. Sensitive-data handling

| Data | Rule |
|---|---|
| Passwords | scrypt hash only; never logged, never selected into DTOs |
| Session tokens | SHA-256 stored; cookie value only in `HttpOnly` cookie |
| OTP codes | Keyed HMAC only — never plaintext, never in logs (even dev) |
| Google tokens | Verified then discarded; only `google_sub` retained |
| `DATABASE_URL` / SMTP / Resend keys | `.env` only (gitignored); never echoed |
| GST provider API key and GST identity details | Provider key remains server-only in `.env`; verification data is restricted to owner/admin routes |
| Profile PII (email, phone, GSTIN) | Returned only to the owner or admin; public DTO exposes name/city/verified only |

Backups of this database therefore contain hashes and HMACs, **not** recoverable
secrets — but treat backups as confidential regardless.

## 8. Migration & seed strategy

- **Idempotent DDL at boot** (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`) + one-shot
  `node server/bootstrap-db.mjs` to create the database and apply the schema.
- **Seed:** admin account from `ADMIN_EMAIL`/`ADMIN_PASSWORD` on boot (SEC-2: production
  must set `ADMIN_PASSWORD`); demo catalogue rows were imported from the SQLite legacy
  DB via `npm run migrate:pg`.
- **Tests:** `tests/setup.js` applies the same schema file to a test database.
- No rollback tooling in MVP. Before any destructive change: take a dump first
  (`pg_dump`), apply, verify, and keep the dump until the release is stable.

## 9. Backup & recovery

**MVP (manual, sufficient for demo scale):**
- Weekly: `pg_dump -Fc -h 127.0.0.1 -U postgres -f clisus-YYYYMMDD.dump clisus`
- Before every schema change: dump immediately prior.
- Restore check: `pg_restore --clean` into a scratch DB and run `npm test` against it.

**Production (deferred — [NEEDS APPROVAL]):** managed Postgres with automated daily
PITR snapshots and a tested restore runbook. Record the recovery point objective before
launch (suggested: 24 h for this data class).

## 10. Current data (verified 2026-10-21)

| Table | Rows |
|---|---|
| companies | 10 |
| products | 7 |
| sessions | 9 |
| otp_challenges | 8 |
| rfqs | 0 |
| quotations | 0 |
| login_attempts | 0 |
