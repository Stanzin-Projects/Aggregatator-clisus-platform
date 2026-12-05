# PRD — Clisus: Climate-Tech B2B Marketplace

**Status:** v1.0 — documentation of the existing product + approved hardening scope
**Source of truth for:** DESIGN.md, ARCHITECTURE.md, DATABASE.md, API.md, AGENTS.md
**Last updated:** 2026-10-21

> This PRD describes what exists today in this repository *and* the security/robustness
> work that is in scope. Anything not written here is out of scope. Items marked
> **[NEEDS APPROVAL]** are decisions the owner must make before implementation.

---

## 1. Problem

Small and mid-size buyers of environmental, health & safety (EHS), renewable-energy and
climate-monitoring equipment in India have no trustworthy way to compare verified
manufacturers. Sourcing today happens through unstructured channels — WhatsApp, trade
directories, cold email — where pricing is opaque, supplier legitimacy is unverifiable,
and payment is advanced before delivery.

Procurement teams therefore overpay, wait weeks for quotes, and carry the risk of paying
a supplier they cannot verify.

## 2. Value proposition

**One marketplace for verified climate-tech suppliers: compare quotes, negotiate, and pay
with escrow protection — in India or to 140 export countries.**

Concretely:

- **For buyers** — a single catalogue of verified manufacturers, structured RFQ → quote
  comparison, GST-inclusive pricing, escrow-protected payment.
- **For sellers** — a self-serve storefront (Seller Hub) to list and manage products and
  respond to buyer RFQs, without building a website.
- **For the operator** — an admin console that controls which companies are visible as
  "verified".

## 3. Target users

| Persona | Description | Primary need |
|---|---|---|
| **Buyer / procurement officer** | Plant, EPC or sustainability team sourcing EHS, solar or monitoring equipment | Compare verified suppliers fast, with real prices |
| **Seller / manufacturer** | Indian OEM or distributor with a product catalogue | Get qualified leads and publish listings |
| **Platform admin** (internal) | Clisus operations staff | Verify/suspend companies, keep the marketplace trustworthy |

*Assumption (labeled):* buyers and sellers are **not** different account types in the
current data model — every non-admin account is a `company`. A company browses/buys and
may also list products. See §9.

## 4. Core user journeys & user stories

### J1 — Buyer discovers and evaluates a product
1. Land on home → browse curated products / sectors or search.
2. Open product detail → read specs, price, seller identity.
3. Open cart or enquiry modal to start a conversation.

**US-1.1** As a buyer I can search and filter the catalogue so I find relevant equipment.
**US-1.2** As a buyer I can see the seller's city and verified badge so I judge legitimacy.
**US-1.3** As a buyer I can add a product to a cart and send an enquiry without an account.

### J2 — Buyer registers and signs in
1. Open auth modal → register (company name, email, password) or sign in.
2. Complete the emailed OTP when OTP flow is enabled.
3. Session cookie is issued; header shows the account.

**US-2.1** As a buyer I can register with email + password.
**US-2.2** As a buyer I can sign in with Google instead of a password.
**US-2.3** As a buyer I am protected by 2-step verification when the operator enables OTP.

### J3 — Seller manages listings
1. Sign in → open Seller Hub.
2. Create a product (name, category, cost + selling price, stock, photos, description). No MOQ — every listing is sold per unit and the buyer picks the quantity.
3. Edit or delete it later; changes appear in the public feed.

**US-3.1** As a seller I can create/edit/delete only **my** products.
**US-3.2** As a seller I can see a live feed of what the marketplace shows.

### J4 — Buyer posts an RFQ, seller quotes **[NEEDS APPROVAL — currently API-only]**
**US-4.1** As a buyer I can post an RFQ with quantity and details.
**US-4.2** As a seller I can submit one quotation per RFQ with price and notes.

### J5 — Admin curates trust
1. Sign in as admin → open Admin console (`#/admin`).
2. Review company list with product counts.
3. Verify, unverify or suspend a company.

**US-5.1** As an admin I can mark a company verified — its badge appears publicly.
**US-5.2** As an admin I can suspend a company — its products disappear from the feed.

## 5. Features & functional requirements

### 5.1 Existing (must keep working)

| ID | Requirement | Status |
|---|---|---|
| FR-1 | Public product feed, `GET /api/products`, max 500 rows, active + non-suspended sellers only | Implemented |
| FR-2 | Search view with query string (`#/search`) | Implemented |
| FR-3 | Product detail view with price in ₹ (integer minor units ×100) | Implemented |
| FR-4 | Cart drawer + wishlist persisted in client state | Implemented |
| FR-5 | Enquiry modal → **[local demo only: no backend persistence today]** | Partial |
| FR-6 | Company register / login / logout with session cookie | Implemented |
| FR-7 | Email OTP second factor (HMAC-stored codes) + resend | Implemented, off in dev |
| FR-8 | Account-level 2FA enable/confirm/disable | Implemented |
| FR-9 | Google sign-in (JWT signature, issuer, audience, expiry verified) | Implemented, needs `GOOGLE_CLIENT_ID` |
| FR-10 | Seller Hub product CRUD, owner-scoped | Implemented |
| RFQ | RFQ + quotation API (server-side, owner-scoped) | Implemented, **no UI** |
| FR-12 | Admin console: list companies, verify/suspend | Implemented |
| FR-13 | Admin account seeded at boot from `ADMIN_EMAIL`/`ADMIN_PASSWORD` | Implemented |
| FR-14 | Compliance Hub content view (`#/compliance`) | Implemented |

### 5.2 Security hardening (in scope — this is the stated goal)

| ID | Requirement | Rationale |
|---|---|---|
| SEC-1 | Serve an enforcing **Content-Security-Policy** header; eliminate inline/external script risks | Implemented with explicit Google Identity/Fonts origins, no inline scripts or `unsafe-eval`; inline styles remain allowed for React/Tailwind styling |
| SEC-2 | Refuse to boot in production when `ADMIN_PASSWORD` is unset; never use a known default | Implemented: production requires an explicit password and the app has no password fallback |
| SEC-3 | Require `OTP_HMAC_SECRET` in production (ephemeral dev key only in dev/test) | Implemented: production startup fails when the secret is missing or too short |
| SEC-4 | Keep every mutating endpoint behind `requireCsrf`; keep every read behind ownership checks | Already true — must not regress |
| SEC-5 | Add `npm audit` (and lockfile review) to the routine change checklist | No automated dependency check today |
| SEC-6 | Confirm cookies are `Secure` under TLS and that HSTS is emitted (already gated on `IS_PROD`) | Verify in staging |
| SEC-7 | Maintain automated tests for authorization boundaries | Implemented in `tests/authz.test.js`: cross-tenant product/RFQ checks, admin-only access, CSRF, suspension, role escalation and DTO leakage |
| SEC-8 | Decide on password-reset flow **[NEEDS APPROVAL]** | No recovery path exists; admin can rotate via env |

### 5.3 Robustness

| ID | Requirement |
|---|---|
| FR-15 | Product feed pagination **[NEEDS APPROVAL: cursor vs page number]** — today `LIMIT 500` |
| FR-16 | Remove or wire up the unused `login_attempts` table (currently referenced nowhere) **[NEEDS APPROVAL]** |
| FR-17 | Enquiry persistence: either implement a backend `enquiries` table or clearly label the modal as demo-only **[NEEDS APPROVAL]** |

## 6. Non-functional requirements

**Security**
- Passwords: scrypt (N=2^15, r=8, p=1) with per-user 16-byte salt; constant-time verify.
- Sessions: 256-bit token, stored SHA-256-hashed; `HttpOnly`, `SameSite=Lax`, `Secure` in prod, 7-day expiry; rotation on login and logout.
- CSRF: double-submit token issued as a readable cookie, checked on every mutating request.
- SQL: parameterized queries only (`$1…$n`), never string-interpolated values.
- Rate limits (per IP, in-memory): auth 30/15 min, login 20/5 min, OTP verify 20/5 min, OTP resend 10/15 min.
- Account lockout: 5 consecutive bad passwords → 15-minute lock.
- Headers: enforcing CSP (`default-src 'self'`, no inline scripts/`unsafe-eval`, restricted Google origins), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, HSTS in prod.
- Secrets only in `.env` (gitignored) — never in source, logs, or client responses.
- OTP codes are never stored or logged; only `HMAC-SHA256(OTP_HMAC_SECRET, code)`.

**Performance** — public feed served from one indexed query; static images local WebP;
frontend bundle built with Vite; target: feed < 500 ms on localhost, page interactive
without a build-time server render.

**Availability** — single-process MVP; a crash restarts the API. No HA requirement. **[NEEDS APPROVAL for production hosting]**

**Compatibility** — evergreen desktop + mobile browsers; Tailwind v4 responsive utilities.

**Accessibility** — keyboard-reachable controls, labelled icon buttons, visible focus
states, AA contrast on text (see DESIGN.md §10).

**Data retention** — OTP challenges purged after 24 h; expired sessions purged at each
login/logout. No user data export/delete tooling in MVP.

## 7. Pages / screens

Routing is **hash-based** (no router library): `#/`, `#/products`, `#/search`, `#/product/<id>`,
`#/compliance`, `#/admin`, `#/notifications`, `#/notifications/settings`, `#/account`.

| Screen | Route | Notes |
|---|---|---|
| Home | `#/` | Header, mega menu, hero, sectors, curated products, custom build, testimonials, FAQ, footer |
| Search results | `#/search?q=` | Filtered grid |
| All products | `#/products` | Public listing of every approved product — category facets + sort, no sign-in required |
| Product detail | `#/product/<id>` | Price, seller, cart/enquiry actions |
| Compliance Hub | `#/compliance` | Static content view |
| Admin console | `#/admin` | Admin-only; opens on four category tiles (awaiting decision, accepted, rejected/revoked, product pricing review) with live counts — clicking a category shows only that list, with a back link to all categories |
| Notifications | `#/notifications` | Every signed-in role; filter/paginate, mark read, live bell + toasts |
| Notification settings | `#/notifications/settings` | Every signed-in role: in-app / sound / browser push switches, per-category switches, quiet hours, Test sound and Send test notification. Stored per account in `notification_prefs` |
| Account settings | `#/account` | Every signed-in role (admin, company, buyer): profile photo, name/phone/city/sector/about, change or set password |
| Auth modal | overlay | Register / sign in / OTP entry / Google |
| Seller Hub | overlay panel | Product CRUD |
| Cart drawer | overlay | Line items and totals; checkout needs an account — a guest is sent to sign in / sign up, and the cart reopens once they are signed in |
| Enquiry modal | overlay | **Demo-only (FR-5)** |
| Mobile drawer | overlay | Small-viewport navigation |

## 8. Roles and permissions

Two roles exist in `companies.role`:

| Role | Capabilities |
|---|---|
| `company` (default; exposed to the client as `"company"`) | Browse; own-session access; CRUD on **own** products; create RFQs; quote on RFQs; manage own 2FA |
| `admin` | Everything above + `GET /api/admin/companies` and `POST /api/admin/companies/:cid/verify`; may read any RFQ |

Authorization rules (must hold everywhere):
1. Session identity comes only from the `clisus_session` cookie — never from the body.
2. Rows are scoped by `company_id = session.company_id`; foreign rows return **404**, not 403, so existence is not leaked.
3. Admin-only routes check `role === "admin"` server-side; the UI hiding a link is never sufficient.
4. `companies.role != 'admin'` rows are the only ones an admin may verify/suspend.

## 9. Data requirements

Detailed in [DATABASE.md](DATABASE.md). Summary: 7 tables — `companies`, `products`,
`sessions`, `otp_challenges`, `rfqs`, `quotations`, `login_attempts` (unused).
Current volume: 10 companies, 7 products, 9 sessions.

- Money is stored as `BIGINT` **paise** (₹ × 100); timestamps as `BIGINT` epoch-ms.
- IDs are UUIDv4 strings (`TEXT`).
- Cascading deletes: removing a company removes its products, sessions, OTPs, RFQs and quotations.

## 10. Integrations

| Integration | Purpose | Configuration | Failure behaviour |
|---|---|---|---|
| PostgreSQL 18 (local) | System of record | `DATABASE_URL` | Server logs a hint and exits; frontend keeps running but shows empty/error |
| SMTP (Gmail app password or other) | OTP email | `SMTP_HOST/PORT/SECURE/USER/PASS`, `EMAIL_FROM` | **OTP login fails safely** — no session created, never falls back to logging the code |
| Resend (REST) | Fallback mail transport | `RESEND_API_KEY`, `EMAIL_FROM` | Same as SMTP |
| Google Identity | Sign-in | `GOOGLE_CLIENT_ID` | Endpoint returns 503 "not configured" |
| Dev mail inbox (`scripts/dev-mail-inbox.mjs`) | Local OTP sink in dev | `SINK_PORT` | Dev-only; OTP flow is off in dev by default |

No payments, analytics, CDN or third-party JS are integrated. Escrow (§2) is described
in copy only — **no payment provider exists; [NEEDS APPROVAL] before any payment work.**

## 11. Loading, empty and error states

| Context | Loading | Empty | Error |
|---|---|---|---|
| Product feed | Skeleton/placeholder cards while `loaded === false` | "No products yet" copy; seller CTA | Banner with retry; never a blank page |
| Search | Same skeletons | "No results for *q*" + clear-filters action | Inline message + retry |
| Auth submit | Disabled button + spinner | — | Server message shown verbatim (e.g. lockout minutes, wrong password) |
| OTP step | Disabled verify button | — | Invalid/expired code message; resend cooldown enforced server-side |
| Seller Hub save | Disable submit while pending | Empty state: "List your first product" | Field-level 400 errors from `validateProduct`; 401 → re-open auth |
| Admin list | Spinner in table | "No companies" | 403 → redirect to home; 500 → retry button |
| API down | — | — | Feed shows a non-blocking offline/error notice; API logs the cause |

Rule: **every fetch has all three states rendered**; an unhandled promise rejection in
the UI is a bug.

## 12. MVP scope

**In scope (MVP):**
- Public catalogue with search, product detail, cart/wishlist (client-side), enquiry modal.
- Email + password auth, optional OTP 2FA, Google sign-in.
- Seller Hub product CRUD.
- Admin verification console.
- Security hardening SEC-1 … SEC-7 and its tests.

**Out of scope (explicitly):**
- Payments, escrow, invoices, tax calculation.
- Real checkout, shipping, order tracking.
- Messaging/chat between buyer and seller.
- Email marketing, analytics/trackers, A/B tooling.
- Multi-tenant roles beyond `company`/`admin`, org accounts, SSO.
- Native apps, PWA offline mode, internationalisation (site copy is English; ₹ only).
- Microservices, containers, Kubernetes, message queues, Redis.
- Password reset by email (pending SEC-8 approval).

**Success criteria**
1. All existing journeys J1–J5 work after every change (`npm test` green, `npm run lint` clean).
2. SEC-1, SEC-2, SEC-3 implemented and verified by automated tests.
3. No endpoint can read or mutate another company's rows (SEC-7 test matrix).
4. No secret in source, build output or client bundle (grep of `dist/` + audit).
5. Feed loads < 500 ms locally; homepage renders without console errors.

## 13. Decisions requiring approval

1. **SEC-8** — build an email password-reset flow, or keep admin/env-only rotation?
2. **FR-15** — pagination style for the product feed (cursor vs page).
3. **FR-16** — delete the unused `login_attempts` table or wire it into rate limiting.
4. **FR-17** — persist enquiries server-side, or mark the modal demo-only in the UI?
5. **RFQ UI** — RFQ/quotations exist in the API with no frontend; build the UI or hide the copy?
6. **Production hosting** — no target platform chosen; ARCHITECTURE.md assumes a single Node process + managed Postgres.
7. **Payments/escrow** — marketing copy promises escrow; no implementation exists. Either
   scope a provider or soften the copy (potential legal/trust issue).
