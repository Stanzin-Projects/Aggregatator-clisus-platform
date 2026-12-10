# API.md — Clisus HTTP API

**Source of truth for:** every client↔server contract. Base URL: `/api` (same origin;
Vite proxies `/api` → `http://localhost:8787` in development).

---

## 1. Conventions

- **Transport:** JSON over HTTP. Requests with a body use `Content-Type: application/json`.
- **Credentials:** the browser always sends cookies (`credentials: 'include'`).
- **Naming:** JSON is `camelCase`; SQL columns are `snake_case`; `*Out()` mappers convert.
- **Money:** request/response prices are **rupees as numbers**; the database stores paise.
  The server multiplies/divides by 100 at the boundary — clients never send paise.
- **Time:** `createdAt` and all timing fields are **epoch milliseconds**.
- **Errors:** always `{ "error": "<human-readable sentence>" }` with:
  | Code | Meaning |
  |---|---|
  | 400 | Validation / malformed input |
  | 401 | Not authenticated (bad credentials, no/expired session) |
  | 403 | Authenticated but forbidden (CSRF, admin-only, suspended, awaiting company approval) |
  | 404 | Not found **or** row not owned by the session (no existence leak) |
  | 409 | Conflict (duplicate registration/quote) |
  | 429 | Rate limited or account locked (message states minutes left) |
  | 503 | Dependency not configured (e.g. Google sign-in disabled) |
- **Success shapes:** `{ "products": [...] }`, `{ "product": {...} }`, `{ "ok": true }`,
  `{ "company": {...} }`.

## 2. Authentication, session & CSRF

| Mechanism | Detail |
|---|---|
| Session cookie | `clisus_session` — `HttpOnly; SameSite=Lax; Path=/; Max-Age=604800` (+`Secure` in production). Value is a 256-bit random token; only SHA-256 is stored server-side. Rotated on login and logout. |
| CSRF cookie | `csrf` — readable by JS, 24 random bytes, auto-issued by global middleware on **any** request that lacks it. |
| CSRF header | Every mutating request must send `x-csrf-token: <csrf cookie value>` or receive **403**. The client helper in `src/lib/api.js` attaches it automatically. |
| Client rule | Components must use `src/lib/api.js`; never call `fetch` directly. |

**Authorization is enforced only on the server.** Route guards, in order:

`security headers → JSON body cap → rate limiter → requireCsrf → requireAuth → requireAdmin → handler`

Guard semantics (verified by `tests/authz.test.js`):

- `requireAuth` rejects a missing/expired session with **401** and an account whose
  `suspended = 1` with **403** on every request — suspension revokes access
  immediately, even while an old session cookie is still valid.
- `requireAdmin` additionally requires `role = 'admin'` (**403** otherwise). It never
  accepts a role or user id from the request body.
- Seller listing, order-receiving, and RFQ actions require `role = 'company'`, an
  approved company decision, and a current successful active GST verification
  (`verified` or `manual_verified`) with an uploaded certificate. Legacy `verified = 1`
  alone is not sufficient; existing sellers must complete GST review before selling.
  Buyers shop, admins decide, neither may list products.
- Ownership is checked on the row query itself (`WHERE … company_id = $session`); a
  foreign row answers **404**, never 403.
- Registration ignores any `role` in the body; `admin` is never assignable by a client.

The server sends an enforcing Content-Security-Policy on responses. Scripts are limited
to the app and Google Identity Services; styles allow inline attributes required by the
current React/Tailwind UI; images allow HTTPS product-image hosts. `unsafe-eval` is not
allowed. Production also sends HSTS.

## 3. Rate limits (per client IP, in-memory, reset on restart)

| Limiter | Default | Env override |
|---|---|---|
| Generic auth (`register`, `google`, …) | 30 / 15 min | `RATE_AUTH_MAX` |
| Login | 20 / 5 min | `RATE_LOGIN_MAX` |
| OTP verify | 20 / 5 min | `RATE_OTP_VERIFY_MAX` |
| OTP resend | 10 / 15 min | `RATE_OTP_RESEND_MAX` |

Plus **account lockout**: 5 consecutive wrong passwords ⇒ 15-minute lock (429).

## 4. Endpoints

### Auth

| Method | Path | Guard | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | rateLimit + CSRF | Create company account. `{ name, email, password, gstin?, gstLegalName?, gstTradeName?, gstAddress?, phone?, city?, sector?, about?, gstCertificate }` → 201 `{ company }`; seller GSTIN format is validated but not treated as proof; certificate upload remains required. With OTP on, returns a `challengeId` instead of a session |
| POST | `/api/auth/login` | loginLimiter + CSRF | `{ email, password }` → `{ company }` or `{ challengeId }` when OTP is enabled |
| POST | `/api/auth/mfa/verify` | otpVerifyLimiter + CSRF | `{ challengeId, code }` → creates the session |
| POST | `/api/auth/otp/resend` | otpResendLimiter + CSRF | `{ challengeId }` → new code (cooldown enforced) |
| POST | `/api/auth/logout` | CSRF | Clears session cookie; deletes `sessions` row |
| GET | `/api/auth/me` | none (reads cookie) | `{ company }` for the current session, else `401` |
| GET | `/api/auth/google/config` | none | `{ clientId }` — `null` when Google sign-in is off |
| POST | `/api/auth/google` | rateLimit + CSRF | `{ credential }` (Google ID token) → verifies signature/issuer/audience/expiry → session. **503** if unconfigured |

**Account 2FA (enrolled switch, distinct from the login OTP challenge):**

| Method | Path | Guard | Purpose |
|---|---|---|---|
| POST | `/api/account/2fa/enable` | auth + CSRF | Starts enrolment; returns the code sent to the account email |
| POST | `/api/account/2fa/confirm` | auth + CSRF | `{ code }` → `two_fa_enabled = 1` |
| POST | `/api/account/2fa/disable` | auth + CSRF | `{ password }` → re-verifies password, disables 2FA |
| PUT | `/api/account/profile` | auth + CSRF | Profile photo and details for **any role**. Company GST fields: `{ gstin?, gstLegalName?, gstTradeName?, gstAddress? }`; changing GST identity resets GST verification and approval. `avatar` is a data URL/base64 upload (JPG/PNG/WebP, ≤2 MB), `null`/`""` removes it, omitted keeps it. → `{ ok, company }`. Writes only the session's own row; **400** on malformed GSTIN/name/phone/image |
| GET | `/api/account/gst-certificate` | auth | Streams the caller's private certificate with `Cache-Control: no-store`; foreign/absent certificates return **404** |
| PUT | `/api/account/gst-certificate` | auth + CSRF | Replaces the caller's private GST certificate (PDF/JPG/PNG/WebP, ≤4 MB). A replacement resets GST verification and company approval |
| POST | `/api/account/password` | auth + CSRF + rate limit | `{ currentPassword, newPassword }` → `{ ok, hasPassword: true }`. Requires the current password unless the account is Google-only (then the live session is the proof and a first password is set: `auth_provider` becomes `both`). **401** wrong current password, **400** weak/reused password. Every **other** session is deleted; the calling session stays. |

### Account deletion (company + buyer, admin-approved)

A company or buyer may ask to leave. Nothing is removed by the request: the admin
decides, and the decision is emailed to the account. The admin account cannot be
deleted this way.

| Method | Path | Guard | Purpose |
|---|---|---|---|
| GET | `/api/account/deletion-request` | auth | The caller's latest request → `{ request: { id, status, reason, adminNote, createdAt, decidedAt, … } \| null }`. `pending` = waiting for the admin, `rejected` = declined, `approved` = deleted (the account is gone by then) |
| POST | `/api/account/deletion-request` | auth + CSRF | `{ reason? }` → 201 `{ request }`, status `pending`. Notifies every admin (`account_deletion_requested`). **409** when one is already pending, **403** for the admin role |
| DELETE | `/api/account/deletion-request` | auth + CSRF | Withdraws an **unanswered** request → `{ ok, cancelled }`. A decided request is final |
| GET | `/api/admin/deletion-requests` | admin | Every request, pending first → `{ requests, pendingCount }` |
| POST | `/api/admin/deletion-requests/:rid/decision` | admin + CSRF | `{ approve: boolean, note? }` → `{ ok, emailed: true, accountDeleted, request }`. The owner is emailed **first**; a delivery failure answers **502** and changes nothing (the request stays `pending`). On approval the account row is deleted — products, orders, RFQs, sessions, notifications cascade — and its avatar, GST certificate and product photos are removed from disk. **409** when already decided, **404** for an unknown id |

### Products

| Method | Path | Guard | Purpose |
|---|---|---|---|
| GET | `/api/products` | public | **Approved** products (`approval_status = 'approved'`) from non-suspended companies, newest first, **`LIMIT 500`**, joined with seller name/city/verified. Pending/rejected listings are never returned |
| GET | `/api/my/products` | auth | Caller's own products — includes `companySellingPrice`, `finalSellingPrice` and `approvalStatus` (never the Clisus amount) |
| POST | `/api/my/products` | auth + CSRF | `{ name, category, companySellingPrice, stock?, description?, image? }` → 201 `{ product }` — starts **`pending`**: it joins the admin's review queue and stays off the catalogue until approved |
| PUT | `/api/my/products/:pid` | auth + CSRF | Full update; **404** if the id isn't the caller's. Changing `companySellingPrice` resets the product to **`pending`** (back into the admin queue) |
| DELETE | `/api/my/products/:pid` | auth + CSRF | **404** if not owned; `{ ok: true }` |

Validation (server-side, `validateProduct`): `name` and `category` required;
`companySellingPrice` (legacy alias `price`) finite, `> 0`, `≤ 1e11` rupees, rounded
to integer paise. **Sellers send one price only** — they do not submit a cost price:
the seller declares what it charges, the admin adds the Clisus charge, and the buyer
pays the sum. **A Clisus amount is never accepted on these routes** — only the admin
review/pricing endpoints may set it. (`costPrice` is still tolerated for old clients
and stored rows, but it plays no part in the seller → admin → buyer price flow.)
(The legacy `unit` column still exists in the DB for old rows but is no longer
accepted or returned.) `stock` nullable integer ≥ 0 (`null`/absent = never
declared, `0` = out of stock), `≤ 1e9`.

**Product approval flow:** a submission starts `pending` (invisible to the feed,
unorderable), shows up in `GET /api/admin/products` and in
`GET /api/admin/notifications` (`pendingProducts` / `recentProducts`), and only
`POST /api/admin/products/:pid/review` with `{status:'approved'}` publishes it at
`final = companySellingPrice + clisusAdditionalAmount`. Rejection keeps it hidden;
a company price edit sends it back to `pending`. Buyers only ever see `price` = the
approved final price.

### Orders (buyer checkout)

| Method | Path | Guard | Purpose |
|---|---|---|---|
| GET | `/api/orders` | auth | The caller's own purchase history (buyer, company or admin — every role can buy), newest first → `{ orders: [{ id, total, createdAt, status, verifiedAt, canEdit, canCancel, items: [{ productId, sellerId, name, qty, unitPrice, sellerName, image }] }] }`; `total` and `unitPrice` are rupees. `canEdit` is true while the order is `placed` and unverified; `canCancel` while it is `placed` or `confirmed` |
| PUT | `/api/orders/:oid/items` | auth + CSRF | Edit an unverified order: `{ items: [{ id, qty }] }` → `{ order }`. Stock is returned for the old lines and taken again for the new ones in one transaction; the total is recomputed and the admin is asked to re-verify. **404** foreign/unknown, **409** once verified or cancelled, **400** no purchasable lines, **409** stock too low |
| POST | `/api/orders/:oid/cancel` | auth + CSRF | Cancel one of the caller's orders before it ships: stock returns to the sellers, the order becomes `cancelled`, the buyer, admin and (if already verified) the sellers are notified. Idempotent; **404** foreign/unknown, **409** once shipped/delivered |
| POST | `/api/orders` | auth + CSRF | `{ items: [{ id, qty }] }` → 201 `{ order }`. Only `approval_status = 'approved'` listings are purchasable (pending/rejected lines are skipped). Merges duplicate lines, re-reads price/stock from the DB and **decrements stock atomically per line** (one transaction). **409** when a line's stock is missing or too low — the message names the product; **400** for an empty cart or when no line can be ordered. |

**Order verification flow (admin first):** placing an order notifies the **admin**
(`order_placed`, "Order awaiting verification") and the buyer (`order_confirmation`,
"awaiting Clisus verification") — **sellers are not notified yet**. The order sits in
`GET /api/admin/orders` with `verifiedAt: null` until the admin calls
`POST /api/admin/orders/:oid/verify`; that stamps `verified_at`, moves the order to
`confirmed`, notifies each selling company (`order_received`) and the buyer
(`order_status_updated`). Admin status changes made before verification never reach
the sellers.

`order` DTO: `id, total (₹), totalDisplay, createdAt, items[]` where each item is
`{ productId, name, qty, unitPrice (₹), unitPriceDisplay, sellerName }`. Prices are
captured at purchase time. Payment, fulfilment and stock restoration on cancel are out
of scope for this build.

### Seller order desk (suborders)
`CONFIRM AND FORWARD` is `POST /api/admin/orders/:oid/verify`: it validates the order,
stamps `verified_at`, sets the parent to `confirmed`, creates one suborder per selling
company and notifies each seller. Verified orders return `suborders` on the buyer and
admin order reads; each suborder carries `{ id, orderId, sellerId, sellerName, status,
statusLabel, subtotal (₹), tracking: { carrier, number, url } | null, acceptedAt,
readyAt, dispatchedAt, deliveredAt, createdAt, updatedAt }`.

| Method | Path | Guard | Purpose |
|---|---|---|---|
| GET | `/api/seller/orders` | auth (not buyer) | **Only the caller's own suborders** + their own product lines, `nextActions` and `counts` (`new`/`active`/`delivered`/`total`). A foreign suborder is never returned |
| PUT | `/api/seller/orders/:sid/status` | auth + CSRF (owner) | `{ status, note?, carrier?, trackingNumber?, trackingUrl? }` → `{ ok, orderStatus, suborder }`. Enforces `SUBORDER_TRANSITIONS`; **400** on an illegal/backwards move, on `dispatched` without carrier + tracking number, or a tracking link that is not http(s). **404** for another seller's suborder. The parent status is recomputed, the buyer and admins are notified, and the event is appended to the timeline |
| POST | `/api/seller/orders/:sid/report-issue` | auth + CSRF (owner) | `{ message }` → `{ ok }`. Keeps the suborder unchanged, records an `issue_reported` timeline event and raises an admin notification (**400** under 5 characters, **404** foreign) |

`GET /api/orders` additionally returns, per order, `suborders[]` (empty until forwarded)
and `timeline[]` (`{ status, actorRole, note, createdAt }`). `GET /api/admin/orders` returns
`suborders[]` and `deliveredCount` for fulfilment monitoring; `PUT
/api/admin/orders/:oid/status` now accepts an optional `reason` (recorded and shown to the
buyer) and keeps suborders consistent — `cancelled` closes every undelivered suborder,
`delivered` closes them all.

### RFQs & quotations (**API exists; no UI in MVP — see PRD §13.5**)

| Method | Path | Guard | Purpose |
|---|---|---|---|
| POST | `/api/rfqs` | auth + CSRF | `{ title, details?, quantity? }` → 201 `{ rfq }` (buyer = session) |
| GET | `/api/my/rfqs` | auth | Caller's RFQs |
| GET | `/api/rfqs/:rid` | auth | Own RFQ, **or any RFQ if admin**; otherwise 404 |
| POST | `/api/rfqs/:rid/quotations` | auth + CSRF | `{ price, notes? }` → 201; **409** on a second quote from the same seller (`UNIQUE(rfq_id, company_id)`) |
| POST | `/api/rfqs/:rid/quotations/:qid/decision` | auth + CSRF (RFQ owner) | `{ status: 'accepted' \| 'rejected' }` → `{ quotation }`; **404** for a foreign RFQ/quote, **409** when already decided, idempotent on a repeat |
| GET | `/api/my/quotations` | auth | Quotes the caller submitted |

### Notifications (every signed-in role)

Every row is owned by the session account (`user_id` comes from the session, never
from the request). Filters are `all` (default) \| `unread` \| `read`. Responses are
`Cache-Control: private, no-store`.

| Method | Path | Guard | Purpose |
|---|---|---|---|
| GET | `/api/notifications` | auth | `?filter=&types=&offset=&limit=` (limit 1–50, default 20) → `{ items[], total, unreadCount, hasMore, filter, offset, limit }`, newest first. `types` is an optional comma-separated allowlist of notification types (the UI’s category filter); values are validated, never interpolated, and unknown types match nothing. Item: `{ id, type, title, body, entityType, entityId, companyId, read, readAt, createdAt }` |
| GET | `/api/notifications/unread-count` | auth | `{ unreadCount }` — drives the bell badge |
| POST | `/api/notifications/:nid/read` | auth + CSRF | Marks **one** of the caller's rows read → `{ notification, unreadCount }`; **404** for a foreign/unknown id |
| POST | `/api/notifications/read-all` | auth + CSRF | Marks every unread row of the caller read → `{ ok, marked, unreadCount: 0 }` |
| DELETE | `/api/notifications/:nid` | auth + CSRF | Dismisses one own row → `{ ok }`; **404** when not owned |
| GET | `/api/notifications/prefs` | auth | `{ prefs: { inApp, sound, push, orders, products, payments, company, enquiries, quietStart, quietEnd }, push: { enabled, publicKey } }`. A user without a row sees the defaults (in-app + sound on, push off, every category on, quiet hours off); `publicKey` is `null` when VAPID is not configured |
| PUT | `/api/notifications/prefs` | auth + CSRF | Partial update of the same booleans plus `quietStart`/`quietEnd` (minutes from midnight, 0–1439, both or neither). → `{ prefs }`; **400** on a non-boolean or an out-of-range time |
| GET | `/api/push/public-key` | auth | `{ enabled, publicKey }` — the VAPID public key the browser subscribes with. The private key never leaves the server |
| POST | `/api/push/subscribe` | auth + CSRF | `{ endpoint, keys: { p256dh, auth } }` from `PushSubscription.toJSON()` → 201 `{ ok, prefs }` and `prefs.push` becomes `true`. The endpoint is unique per browser subscription: re-subscribing upserts, an endpoint already owned by **another** account is **409**. **503** when VAPID is not configured, **400** on a bad endpoint/keys |
| POST | `/api/push/unsubscribe` | auth + CSRF | `{ endpoint }` → `{ ok, removed }`; only the session account's own row can be removed, idempotent |
| POST | `/api/push/test` | auth + CSRF | Sends one immediate test push to the caller's own devices → `{ ok, sent, total, disabled? }`. **503**-free: an unconfigured server answers `disabled: true` |

**Realtime:** Socket.IO is served on the same HTTP server (`/socket.io`). The
handshake authenticates the `clisus_session` cookie against `sessions` and joins
the account's own room only; unauthenticated or suspended accounts are refused
(`unauthorized`). Server events: `notification:new`, `notification:read`,
`notification:read-all`, `notification:removed`, `notification:cleared`.
The client refetches page 1 on every reconnect, so events persisted while a
socket was down are not lost (a refetch never chimes — only live events do).

`notification:new` carries the item shape above plus `silent`: `true` when the
recipient muted the event's category or is inside their quiet hours, so the
bell updates while the chime and push stay quiet. Item `meta` (nullable JSON) may
carry a presentation hint such as `{ "url": "#/orders" }`; it is never read back
for authorization.

**Preferences** only gate *delivery* (socket alert, chime, push). A muted
category is still written to `notifications`, so history and the unread count
stay truthful.

**Browser push:** delivery goes through the `notification_outbox` table and a
worker in `server/push.js` (boot sweep + every 15s, exponential backoff, max 5
attempts, expired subscriptions pruned on 404/410). Requires `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`; without them the bell and socket are
unaffected and the push endpoints report `disabled`/`503`. The service worker is
`public/sw.js` (push + notification-click only; it never caches pages).

### Admin

| Method | Path | Guard | Purpose |
|---|---|---|---|
| GET | `/api/admin/companies` | admin | Seller directory with contact details, submitted GST identity, document/verification/approval states, normalized official GST data, match results, verification timestamp/method, certificate-present flag, product counts and order count |
| GET | `/api/admin/buyers` | admin | Buyer directory: every `role = 'buyer'` account with `orderCount`, `totalSpent` (₹, cancelled orders excluded), `deliveredCount`, `cancelledCount`, `lastOrderAt` (ms, `null` before the first order) plus contact details and join date, newest first |
| GET | `/api/admin/notifications` | admin | `{ unreadCount, pending, recent[], pendingProducts, recentProducts[] }` — `unreadCount` drives the bell badge; `pending*` are **both** review queues used by the admin panel |
| GET | `/api/admin/notifications/feed` | admin | Paginated bell feed: `?offset=&limit=` (default 10, max 50) → `{ items[], total, hasMore }`, newest first. Each item: `{ id, type, title, body, entityType, entityId, companyId, read, readAt, createdAt }`. Client types: `company_registration`, `product_submitted`, `product_resubmitted`, `rfq_posted`, `order_placed` |
| POST | `/api/admin/notifications/read` | admin + CSRF | Marks every unread row read (called when the bell is opened) → `{ ok, marked }` |
| DELETE | `/api/admin/notifications/:nid` | admin + CSRF | Deletes one of **this admin's** notifications → `{ ok }`; 404 for a foreign/unknown id |
| DELETE | `/api/admin/notifications` | admin + CSRF | Clears the whole feed → `{ ok, removed }` |
| GET | `/api/admin/companies/:cid/gst-certificate` | admin | Streams the private certificate to an authenticated admin with `Cache-Control: no-store`; no public certificate URL is exposed |
| POST | `/api/admin/companies/:cid/gst-verification` | admin + CSRF | Backend GSTIN lookup → `{ verification }` with `status: verified \| invalid \| inactive \| unavailable \| mismatch`, `method: automatic`, normalized official names/address/registration date where available, and field-level `matches`. `unavailable` is stored/audited and never treated as success. Does not approve the company |
| POST | `/api/admin/companies/:cid/gst-verification/manual` | admin + CSRF | `{ outcome: verified \| invalid \| inactive \| mismatch, officialGstin?, legalName?, tradeName?, address?, registrationDate?, notes, reason? }` → `{ verification }`, `method: manual`, admin actor ID and timestamp recorded. A successful outcome must include the official GSTIN and legal name; mismatches are stored as `mismatch`. Notes are required; unsuccessful outcomes require a reason |
| GET | `/api/admin/companies/:cid/gst-verification/history` | admin | Up to 100 audit events, newest first, including lookup/manual results, actor, notes, rejection reasons, and approval decisions. Unknown/non-company IDs return **404** |
| POST | `/api/admin/companies/:cid/decision` | admin + CSRF | `{ action: approved \| rejected \| correction_requested \| pending, reason? }`. Approval requires an uploaded certificate, a valid-format GSTIN, a current successful active GST verification and no recorded mismatch. Rejection/correction request requires a reason. Every decision is audited |
| POST | `/api/admin/companies/:cid/verify` | admin + CSRF | Backwards-compatible approval action `{ verified, suspended, reason? }`. `{verified:true}` is subject to the same current GST verification and uploaded-certificate requirements as `/decision`; every outcome is audited |
| GET | `/api/admin/products` | admin | All company products, **pending first**, with cost / selling / Clisus amount / final price + approval state |
| GET | `/api/admin/products/:pid` | admin | One product (full pricing DTO) + `history[]` — its `product_price_history` entries, newest first. 404 for unknown ids |
| POST | `/api/admin/products/:pid/review` | admin + CSRF | `{ status: 'approved' \| 'rejected', clisusAdditionalAmount? }` (rupees ≥ 0). Approval stamps `approved_by/at`, sets `final = selling + amount` and publishes the listing; a price change is logged as `admin_review`. **400** on a bad status/amount |
| PUT | `/api/admin/products/:pid/pricing` | admin + CSRF | `{ clisusAdditionalAmount }` (rupees ≥ 0) — recomputes `final_selling_price`/`price` and logs `margin_update` (previous → new). **400** on negative/non-numeric amounts |
| GET | `/api/admin/orders` | admin | Order verification queue, newest first (limit 200): `{ orders: [{ id, buyerId, buyerName, total (₹), createdAt, status, verifiedAt, items: [{ productId, name, qty, unitPrice (₹), sellerId, sellerName, image }], sellers[] }] }`. `verifiedAt: null` marks an order still waiting for the admin |
| POST | `/api/admin/orders/:oid/verify` | admin + CSRF | The admin's verification gate: stamps `verified_at`, sets `confirmed`, notifies every selling company (`order_received`) and the buyer. Idempotent (`alreadyVerified: true`). **404** unknown order |
| PUT | `/api/admin/orders/:oid/status` | admin + CSRF | `{ status: placed \| confirmed \| shipped \| delivered \| cancelled }` → `{ ok, order }`; notifies the buyer, and notifies the sellers **only once the order is verified**. **404** unknown order, **400** unknown status, idempotent on a repeat |

> A non-admin calling any admin route gets **403** `{ "error": "Admin access only" }`.

### Static (production only)

`GET *` serves `dist/` + `/img` assets (30-day immutable cache) after API routes.

## 5. Response DTOs

`companyOut` (authenticated owner/session DTO, not the public catalogue): `id, name, email, role, verified, suspended?, city?, sector?, submitted GST details, document/GST/approval statuses, createdAt…`
**Roles:** `admin` (platform) · `company` (a seller — the only role that may list
products; product mutations return **403** for anyone else) · `buyer` (shopper —
created at checkout with `kind: "buyer"`, no GST certificate, cannot list).

**Company approval flow:** a new company starts with independent document (`uploaded`),
GST (`pending`) and company approval (`pending`) states. A successful automatic or
manual GST lookup does not approve the company. An admin can approve only after an
uploaded certificate, an active successful GST verification and no mismatches. Selling
also requires the approved company state and active GST verification; legacy `verified`
alone does not grant product publishing, order receiving, or seller RFQ access. Rejection
or a correction request keeps selling access closed. Company changes to GSTIN,
legal/trade name, address or certificate reset verification and approval. `verified`
remains a compatibility flag for the approved company state.
**Never** includes `password_hash`, `otp_hash`, `token_hash`, `google_sub`, lock fields.
`productOut` (public): `id, companyId, companyName, companyCity, companyVerified, name,
category, price (₹ — the **approved final price**), priceDisplay, moq (legacy — always `1`,
sellers no longer set a minimum order), stock (count or `null`), description, image,
status, createdAt`. Buyers never see cost, the Clisus
amount or approval internals.

`sellerProductOut` (the listing's own company): `productOut` +
`companySellingPrice, finalSellingPrice, approvalStatus, approvedAt` — deliberately
**no** `clisusAdditionalAmount`. `costPrice` is returned only for legacy rows that
still carry one; sellers no longer submit it.

`adminProductOut` (admin routes only): `sellerProductOut` + `clisusAdditionalAmount,
approvedBy` — the full review data.

`historyOut`: `id, previousPrice (+Display), newPrice (+Display),
clisusAdditionalAmount, changedBy, changedByName, changeType, createdAt`.

`notificationOut` (admin bell feed): `id, type (`company_registration` \|
`product_submitted`), title, body, entityId, read (bool), createdAt`.

**Rule:** raw rows are never serialized to a client — always go through an `*Out()` mapper.

## 6. External integrations called by the server

| Service | Call | Failure behaviour |
|---|---|---|
| SMTP (nodemailer) or Resend | Send OTP email | Throws ⇒ login fails safely with 401/500-path; **the code is never logged or returned** |
| `https://www.googleapis.com/oauth2/v3/certs` | JWKS fetch (cached 1 h) | Unreachable ⇒ Google sign-in returns 401; other routes unaffected |
| Authorized GST verification API | HTTPS GET with `?gstin=` and server-only Bearer key | 8s default timeout; network/HTTP/incomplete response ⇒ `unavailable`, audited, no approval. Provider response must use the normalized shape below; provider-specific payloads require a server adapter. |

GST provider normalized success JSON:
`{ "gstin": "15 chars", "legalName": "registered name", "tradeName": "optional", "address": "optional", "registrationDate": "optional", "status": "active|registered|cancelled|canceled|inactive|suspended" }`.
For an explicit no-registration result, return `{ "gstin": "queried GSTIN", "status": "invalid" }`.
Configure only an authorized provider. `GST_VERIFICATION_API_URL` must be HTTPS and
`GST_VERIFICATION_API_KEY` stays in the backend environment. Without both, the API reports
unavailable and the admin must use the official taxpayer search link; format validation
alone never verifies a registration.

No inbound webhooks exist. The client loads Google Identity Services when configured and
Google Fonts for typography; the CSP allowlists these origins.

## 7. Environment variables required by the API

`DATABASE_URL`, `PORT`, `NODE_ENV`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `OTP_HMAC_SECRET`,
`OTP_ENABLED`, `OTP_RESEND_COOLDOWN_MS`, `OTP_RESEND_ACCOUNT_MAX`, `RATE_AUTH_MAX`,
`RATE_LOGIN_MAX`, `RATE_OTP_VERIFY_MAX`, `RATE_OTP_RESEND_MAX`, `SMTP_HOST`,
`SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`/`MAIL_FROM`,
`RESEND_API_KEY`, `GOOGLE_CLIENT_ID`, `GST_VERIFICATION_API_URL`,
`GST_VERIFICATION_API_KEY`, `GST_VERIFICATION_TIMEOUT_MS` (optional; defaults to 8000).

Rules: values live in `.env` (gitignored) only; **never** return them in a response, log
them, or embed them in the client bundle. Production startup requires explicit
`ADMIN_PASSWORD`, `OTP_HMAC_SECRET` and `DATABASE_URL` values (PRD SEC-2/SEC-3); there is
no application fallback for the admin password.

## 8. Data privacy & failure handling

- PII (email, phone, GSTIN) is returned only to the owning session or an admin; the
  public feed exposes `companyName`, `companyCity`, `companyVerified` only.
- GST official details and verification history are admin-only; company certificates
  remain outside public uploads and stream only to the owner or an authenticated admin
  session, with `Cache-Control: no-store` and no public URL.
- Failed logins return one generic message ("Incorrect email or password") — no user
  enumeration; lockout is the only differentiated response (429 with minutes remaining).
- OTP material is never echoed: only `challengeId`s cross the wire.
- Server errors return sentences without stack traces or SQL; details go to the server
  log, scrubbed of secrets.
- Downstream mail failure must not create a session (fail closed, never fail open).
