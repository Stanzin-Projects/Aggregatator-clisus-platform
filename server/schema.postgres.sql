-- Clisus marketplace — PostgreSQL 18 schema
-- Ported from the original SQLite schema; times are epoch milliseconds (BIGINT),
-- money is stored in paise as BIGINT, ids are UUID strings (TEXT).

BEGIN;

CREATE TABLE IF NOT EXISTS companies (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  gstin         TEXT,
  phone         TEXT,
  city          TEXT,
  sector        TEXT,
  about         TEXT,
  verified      SMALLINT NOT NULL DEFAULT 0,
  failed_logins INTEGER  NOT NULL DEFAULT 0,
  locked_until  BIGINT   NOT NULL DEFAULT 0,
  created_at    BIGINT   NOT NULL,
  role          TEXT     NOT NULL DEFAULT 'company',
  suspended     SMALLINT NOT NULL DEFAULT 0
);

-- Existing installs: add the suspension kill-switch column idempotently.
-- suspended = 1 hides all of the company's products from the public feed.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS suspended SMALLINT NOT NULL DEFAULT 0;

-- GST registration certificate collected at signup. Only {name, type} live
-- here; the file itself stays on disk outside the public uploads directory.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_certificate JSONB;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_legal_name TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_trade_name TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_address TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_document_status TEXT NOT NULL DEFAULT 'missing';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_verification_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_verification_method TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_registration_status TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_official_details JSONB;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_match_results JSONB;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_verified_at BIGINT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_verified_by TEXT REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_verification_notes TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS gst_rejection_reason TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS company_approval_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS company_approval_reason TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS company_approved_at BIGINT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS company_approved_by TEXT REFERENCES companies(id) ON DELETE SET NULL;

-- Existing admin-approved accounts keep their existing approval decision;
-- new registrations and newly created verification rows remain pending.
UPDATE companies SET company_approval_status = 'approved'
 WHERE verified = 1 AND company_approval_status = 'pending';
UPDATE companies SET gst_document_status = CASE WHEN gst_certificate IS NULL THEN 'missing' ELSE 'uploaded' END
 WHERE gst_document_status = 'missing' AND gst_certificate IS NOT NULL;

CREATE TABLE IF NOT EXISTS gst_verification_events (
  id            TEXT PRIMARY KEY,
  company_id    TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  actor_id      TEXT REFERENCES companies(id) ON DELETE SET NULL,
  event_type    TEXT NOT NULL,
  method        TEXT,
  status        TEXT,
  notes         TEXT,
  reason        TEXT,
  result_json   JSONB,
  created_at    BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gst_verification_events_company
  ON gst_verification_events(company_id, created_at DESC);

-- Profile photo for every role (admin, company, buyer): only the public path
-- lives here, the image itself is a file under server/uploads/avatars/.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- Email-OTP two-step verification + Google sign-in linkage.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS google_sub    TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS two_fa_enabled SMALLINT  NOT NULL DEFAULT 0;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS otp_hash       TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS otp_purpose    TEXT;         -- 'login' | 'enable'
ALTER TABLE companies ADD COLUMN IF NOT EXISTS otp_expires_at BIGINT    NOT NULL DEFAULT 0;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS otp_attempts   INTEGER   NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_companies_google_sub ON companies(google_sub);

-- How the account signs in ('password' | 'google' | 'both' after linking)
-- and whether its email address has been proven. email_verified gates Google
-- account linking: an existing password account is only linked once we have
-- already verified the owner controls the address, so Google sign-in can
-- never take over an address that was never confirmed.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'password';
ALTER TABLE companies ADD COLUMN IF NOT EXISTS email_verified SMALLINT NOT NULL DEFAULT 0;

-- One-shot backfill (fixed cut-off — 2026-11-03 UTC — so it never re-touches
-- rows created after this feature): accounts that predate the column are
-- established, keep working, and may link Google; new accounts only become
-- verified when proof exists (OTP confirmation, or Google's verified claim).
UPDATE companies
   SET email_verified = 1,
       auth_provider = CASE WHEN google_sub IS NOT NULL THEN 'google' ELSE 'password' END
 WHERE email_verified = 0 AND created_at < 1793664000000;

CREATE TABLE IF NOT EXISTS products (
  id          TEXT PRIMARY KEY,
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL,
  price       BIGINT NOT NULL,             -- paise
  unit        TEXT NOT NULL DEFAULT 'unit',
  moq         INTEGER NOT NULL DEFAULT 1,
  stock       INTEGER,                        -- units available; NULL = seller never declared one
  description TEXT,
  image       TEXT,
  images      TEXT[] NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'active',
  created_at  BIGINT NOT NULL
);

-- Databases created before photo uploads existed get the column on next boot.
ALTER TABLE products ADD COLUMN IF NOT EXISTS images TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock INTEGER;

-- Product pricing & admin price review. The company enters its own cost and
-- selling price; only an admin sets Clisus's additional amount (the platform /
-- product charge) and approves. Money stays paise (BIGINT). A NULL
-- final_selling_price marks a row that predates this feature — the idempotent
-- backfill below adopts it exactly once.
ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price               BIGINT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS company_selling_price    BIGINT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS clisus_additional_amount BIGINT NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS final_selling_price      BIGINT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS approval_status          TEXT  NOT NULL DEFAULT 'pending';
ALTER TABLE products ADD COLUMN IF NOT EXISTS approved_by              TEXT  REFERENCES companies(id);
ALTER TABLE products ADD COLUMN IF NOT EXISTS approved_at              BIGINT;

-- One-time backfill (runs every boot, matches only unreviewed legacy rows):
-- the single price they already had is both the company's price and the final
-- price, Clisus amount 0, treated as approved — existing listings keep
-- selling without interruption. New rows always get a non-NULL
-- final_selling_price at insert, so they are never re-adopted.
UPDATE products
   SET approval_status = 'approved',
       cost_price = price,
       company_selling_price = price,
       clisus_additional_amount = 0,
       final_selling_price = price,
       approved_at = created_at
 WHERE final_selling_price IS NULL;

-- Pricing audit trail: every final-price change logs previous price, new
-- price, the Clisus amount in force, who made it and when
-- (admin_review | margin_update | company_edit).
CREATE TABLE IF NOT EXISTS product_price_history (
  id                      TEXT PRIMARY KEY,
  product_id              TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  previous_price          BIGINT,              -- paise; NULL on the first approval
  new_price               BIGINT NOT NULL,     -- paise (customer-facing final)
  clisus_additional_amount BIGINT NOT NULL DEFAULT 0,
  changed_by              TEXT REFERENCES companies(id) ON DELETE SET NULL,
  change_type             TEXT NOT NULL,       -- 'admin_review' | 'margin_update' | 'company_edit'
  created_at              BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT,
  at BIGINT
);

-- Email-OTP challenges: one row per issued code. The plaintext OTP is never
-- stored — only a keyed HMAC (HMAC-SHA256 under OTP_HMAC_SECRET). A challenge is
-- single-use (consumed_at), expires (expires_at), locks out after
-- failed_attempts, and is voided the moment a newer code is issued
-- (invalidated_at) or email delivery fails.
CREATE TABLE IF NOT EXISTS otp_challenges (
  id              TEXT PRIMARY KEY,             -- opaque challenge id sent to the client
  company_id      TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  purpose         TEXT NOT NULL DEFAULT 'login', -- 'login' | 'enable' | 'reset'
  code_hmac       TEXT NOT NULL,
  expires_at      BIGINT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at     BIGINT,
  invalidated_at  BIGINT,
  created_at      BIGINT NOT NULL
);

-- Buyer requests for quotation (RFQs) and the seller quotes on them.
-- Both are strictly company-scoped: every read filters by company_id and
-- never trusts an id supplied by the client.
CREATE TABLE IF NOT EXISTS rfqs (
  id         TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  details    TEXT,
  quantity   INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS quotations (
  id         TEXT PRIMARY KEY,
  rfq_id     TEXT NOT NULL REFERENCES rfqs(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE, -- seller who quoted
  price      BIGINT,                                                   -- paise
  notes      TEXT,
  created_at BIGINT NOT NULL,
  UNIQUE (rfq_id, company_id)
);

-- Buyer orders. Placing an order decrements the seller's stock inside the
-- same transaction that writes the rows, so the count buyers see is the real
-- inventory. Prices are captured (paise) at purchase time, not re-read later.
CREATE TABLE IF NOT EXISTS orders (
  id         TEXT PRIMARY KEY,
  buyer_id   TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  total      BIGINT NOT NULL,                  -- paise
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  seller_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  qty        INTEGER NOT NULL,
  unit_price BIGINT NOT NULL                   -- paise, as charged
);

CREATE INDEX IF NOT EXISTS idx_otp_challenges_company ON otp_challenges(company_id, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_otp_challenges_expiry  ON otp_challenges(expires_at);
CREATE INDEX IF NOT EXISTS idx_rfqs_company ON rfqs(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotations_rfq ON quotations(rfq_id);
CREATE INDEX IF NOT EXISTS idx_quotations_company ON quotations(company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_company ON products(company_id);
CREATE INDEX IF NOT EXISTS idx_products_status  ON products(status);
CREATE INDEX IF NOT EXISTS idx_products_approval ON products(approval_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_price_history_product ON product_price_history(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_buyer     ON orders(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_seller ON order_items(seller_id, product_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry  ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_companies_role   ON companies(role);
CREATE INDEX IF NOT EXISTS idx_companies_verified ON companies(verified);

-- Admin notification feed: persistent, typed events (a company registers, a
-- company submits a product). One row per admin account — notifyAdmins()
-- writes one copy for every admin. read_at is stamped when the admin opens
-- the bell; NULL = unread (drives the badge count and the arrival chime).
-- entity_id is deliberately not a FK: the event stays in the feed even after
-- the company / product it refers to is deleted.
CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,               -- 'company_registration' | 'product_submitted'
  title      TEXT NOT NULL,
  body       TEXT,
  entity_id  TEXT,                        -- company id or product id (informational)
  read_at    BIGINT,                      -- ms epoch; NULL = unread
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

-- Realtime notification system (all roles). Every signed-in account — admin,
-- company or buyer — owns its rows: user_id is the recipient and is always
-- derived from the session, never from client input. company_id is the
-- subject company an admin event refers to (NULL for company/buyer rows).
-- entity_type/entity_id let the bell deep-link to the product, RFQ, quotation
-- or order the event is about; entity_id stays un-FK'd so history survives
-- deletion. dedupe_key makes one business event write at most one row per
-- recipient (partial unique index below) — retries and double-clicks are
-- absorbed instead of spamming the feed. is_read is generated from read_at so
-- there is exactly one source of truth for the read state.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS company_id  TEXT REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS entity_type TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS dedupe_key  TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS is_read SMALLINT
  GENERATED ALWAYS AS (CASE WHEN read_at IS NULL THEN 0 ELSE 1 END) STORED;

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON notifications(user_id, created_at DESC) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_company
  ON notifications(company_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe
  ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- A buyer can accept or reject a quotation they received on their own RFQ;
-- the seller is notified either way. Older rows predate the decision and stay
-- 'pending'.
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending';

-- Order lifecycle (placed → confirmed → shipped → delivered / cancelled).
-- Only an admin moves it; the buyer and the affected sellers are notified.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'placed';
-- stamped when the admin verifies the order; NULL = waiting in the admin's
-- verification queue and the seller has not been notified yet.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS verified_at BIGINT;

-- Seller-specific suborders. One parent order (orders) can span several
-- companies; Clisus confirms and forwards it, which creates one suborder per
-- selling company so each seller accepts, prepares, dispatches and delivers
-- only its own lines. The parent status is derived from these rows.
CREATE TABLE IF NOT EXISTS order_suborders (
  id               TEXT PRIMARY KEY,
  order_id         TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  seller_id        TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'forwarded',
  subtotal         BIGINT NOT NULL DEFAULT 0,     -- paise, this seller's lines
  tracking_carrier TEXT,
  tracking_number  TEXT,
  tracking_url     TEXT,
  accepted_at      BIGINT,
  ready_at         BIGINT,
  dispatched_at    BIGINT,
  delivered_at     BIGINT,
  created_at       BIGINT NOT NULL,
  updated_at       BIGINT NOT NULL,
  UNIQUE (order_id, seller_id)
);

CREATE INDEX IF NOT EXISTS idx_suborders_seller
  ON order_suborders(seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_suborders_order
  ON order_suborders(order_id);

-- Order timeline / audit trail: every state change (buyer placed, admin
-- forwarded, seller accepted … dispatched, cancellations, stock issues) is
-- appended here with the actor so the buyer sees a real history and the
-- platform keeps an auditable record of who did what.
CREATE TABLE IF NOT EXISTS order_status_events (
  id          TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  suborder_id TEXT REFERENCES order_suborders(id) ON DELETE CASCADE,
  actor_id    TEXT REFERENCES companies(id) ON DELETE SET NULL,
  actor_role  TEXT NOT NULL,                      -- 'buyer' | 'company' | 'admin' | 'system'
  status      TEXT NOT NULL,
  note        TEXT,
  created_at  BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_order_events_order
  ON order_status_events(order_id, created_at);

-- Optional metadata for a notification (a tracking number, a status, a price…).
-- Presentation only: the server never reads it back for authorization.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS meta JSONB;

-- Per-user notification preferences (all roles). One row per account; a user
-- without a row is treated as the column defaults below (in-app + sound on,
-- browser push off, every category on, quiet hours off). Preferences only
-- decide *delivery*: a row is still persisted when a category is muted, so the
-- history is never silently rewritten by a settings change.
CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id    TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  in_app     SMALLINT NOT NULL DEFAULT 1,
  sound      SMALLINT NOT NULL DEFAULT 1,
  push       SMALLINT NOT NULL DEFAULT 0,
  orders     SMALLINT NOT NULL DEFAULT 1,
  products   SMALLINT NOT NULL DEFAULT 1,
  payments   SMALLINT NOT NULL DEFAULT 1,
  company    SMALLINT NOT NULL DEFAULT 1,
  enquiries  SMALLINT NOT NULL DEFAULT 1,
  quiet_start INTEGER,                          -- minutes from midnight, NULL = off
  quiet_end   INTEGER,                          -- exclusive end; may wrap past midnight
  updated_at BIGINT NOT NULL
);

-- Web Push subscriptions (one per browser/device per endpoint). The endpoint
-- is globally unique — Chrome/FCM issues one per subscription — so re-enabling
-- on the same device upserts instead of duplicating. Ownership is always the
-- session account; a subscription can never be read or moved by id alone.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  endpoint     TEXT NOT NULL UNIQUE,
  p256dh       TEXT NOT NULL,
  auth         TEXT NOT NULL,
  user_agent   TEXT,
  created_at   BIGINT NOT NULL,
  last_used_at BIGINT,
  failures     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON push_subscriptions(user_id, created_at DESC);

-- Push delivery outbox. Every notification that needs a browser push queues
-- one row here (unique per notification, so a retried business event cannot
-- queue twice). A small worker drains it with exponential backoff; rows are
-- kept after delivery so a restart can never silently drop a push.
CREATE TABLE IF NOT EXISTS notification_outbox (
  id              TEXT PRIMARY KEY,
  notification_id TEXT NOT NULL UNIQUE REFERENCES notifications(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at BIGINT NOT NULL,
  sent_at         BIGINT,
  last_error      TEXT,
  created_at      BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_outbox_due
  ON notification_outbox(next_attempt_at) WHERE sent_at IS NULL;

-- Account deletion requests. A company or buyer asks to leave the platform and
-- nothing is removed until the admin decides; the decision is emailed to the
-- account. The name/email/role are copied onto the request so the audit trail
-- survives the account's own deletion (company_id becomes NULL on delete).
CREATE TABLE IF NOT EXISTS account_deletion_requests (
  id            TEXT PRIMARY KEY,
  company_id    TEXT REFERENCES companies(id) ON DELETE SET NULL,
  account_name  TEXT NOT NULL,
  account_email TEXT NOT NULL,
  account_role  TEXT NOT NULL,
  reason        TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',   -- 'pending' | 'approved' | 'rejected'
  admin_note    TEXT,
  decided_by    TEXT REFERENCES companies(id) ON DELETE SET NULL,
  created_at    BIGINT NOT NULL,
  decided_at    BIGINT
);

-- One open request per account; a declined request may be repeated later.
CREATE UNIQUE INDEX IF NOT EXISTS idx_deletion_one_pending
  ON account_deletion_requests(company_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_deletion_status
  ON account_deletion_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deletion_company
  ON account_deletion_requests(company_id, created_at DESC);

COMMIT;
