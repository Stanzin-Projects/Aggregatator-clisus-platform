# IMPLEMENTATION PLAN — Clisus

Derived from PRD.md, DESIGN.md, ARCHITECTURE.md, DATABASE.md, API.md, AGENTS.md.
**No application code is written by this document.** Phases are ordered so foundations
and safety nets precede dependent features; each task is small enough to implement and
verify independently.

**Gate rule:** a phase is done only when `npm run lint`, `npm test` (and
`npm run build` when frontend files changed) all pass with real exit codes, and the
docs touched by the change are updated.

---

## Phase 0 — Baseline & safety net
**Goal:** know the current state before changing anything.
**Tasks**
1. Record baseline: `npm run lint`, `npm test`, `npm run build`, dev boot (`node server/index.js` + `npm run dev`).
2. Confirm test DB setup applies `server/schema.postgres.sql` (tests/setup.js).
3. Capture the authz behaviour that exists today (manual probe of the endpoints).
**Files:** none modified; results recorded in the PR/report.
**DB/API changes:** none. **Deps:** none.
**Tests:** existing suite must be green.
**Done when:** baseline commands and their exit status are documented; any pre-existing
failure is reported, not silently "fixed".

## Phase 1 — Documentation baseline (this deliverable)
**Goal:** the six source-of-truth documents plus plan/prompts exist and agree with the code.
**Tasks**
1. Add `PRD.md`, `DESIGN.md`, `ARCHITECTURE.md`, `DATABASE.md`, `API.md`, `AGENTS.md`.
2. Add `IMPLEMENTATION-PLAN.md` (here), `PROMPTS.md`, and `PROJECT.md` (single consolidated view).
3. Link them from `README.md`.
**Files:** those `.md` files + `clisus-app/README.md`.
**DB/API changes:** none. **Tests:** docs-only — lint/test unaffected, run once to confirm.
**Done when:** links resolve, no document contradicts the running system.

## Phase 2 — Production secret enforcement (SEC-2, SEC-3)
**Goal:** production can never boot with default/hard-coded secrets.
**Tasks**
1. In `bootstrap()`/boot path: when `NODE_ENV === 'production'`, refuse to start if
   `ADMIN_PASSWORD`, `OTP_HMAC_SECRET` or `DATABASE_URL` is unset/defaults.
2. Keep dev/test fallbacks exactly as they are today (tests depend on them).
3. Add a clear startup error naming the missing variable (no values printed).
**Files:** `server/index.js`, `.env.example` (document requirement), `PRD.md` status.
**DB/API changes:** none.
**Tests:** boot-time test asserting production refuses without vars (using env-injected
subprocess or pure function extraction); existing OTP tests stay green.
**Done when:** production boot fails loudly without the three vars; dev/test unchanged.

## Phase 3 — Content-Security-Policy (SEC-1)
**Goal:** ship a CSP that the app actually satisfies.
**Tasks**
1. Inventory what the app loads: Google Fonts CSS + font files, local `/img`, inline
   styles (React/Tailwind), no third-party scripts.
2. Emit `Content-Security-Policy` (and `X-Content-Type-Options` already present) with
   the tightest policy that works: `default-src 'self'`, font origins allow-listed,
   `img-src 'self' data:`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`.
3. Avoid `unsafe-inline` for scripts: drop/replace any inline script in `index.html`;
   if React requires `style-src` allowance, document the exact relaxation and why.
4. Report-Only first, then enforce — flip in a second commit once clean.
**Files:** `server/index.js`, `index.html`, possibly `vite.config.js` (dev proxy headers).
**DB/API changes:** none.
**Tests:** a supertest assertion that the header exists with expected directives; manual
check of console for CSP violations on home, search, product, admin.
**Done when:** zero CSP violations on all five views, header asserted by a test.

## Phase 4 — Authorization test matrix (SEC-7)
**Goal:** lock the security model with tests before any feature work.
**Tasks**
1. Cross-tenant: company A cannot `GET/PUT/DELETE` company B's product → 404.
2. Non-admin on `/api/admin/*` → 403; admin path happy path → 200.
3. Missing/incorrect `x-csrf-token` on each mutating route → 403.
4. Lockout: 5 bad passwords → 429 with minutes; success resets counter.
5. Suspended company excluded from `GET /api/products`; suspended login → 403.
6. DTO leak check: responses never contain `password_hash`, `otp_hash`, `token_hash`.
**Files:** `tests/*.test.js` (new `tests/authz.test.js`), possibly tiny test hooks in
`server/index.js` — no behaviour change.
**DB/API changes:** none.
**Done when:** all cases pass; any discovered defect is fixed in its own small change.

## Phase 5 — Dependency & transport hygiene (SEC-5, SEC-6)
**Goal:** known-vulnerable deps and cookie/transport issues surfaced.
**Tasks**
1. `npm audit` (+ review of `package-lock.json` for unexpected packages); upgrade within
   semver where safe; report anything needing a major bump **[APPROVAL]**.
2. Verify `Secure` cookies and HSTS under `NODE_ENV=production` behind TLS; verify
   `trust proxy` gives correct client IPs to the rate limiter.
3. Add `npm run audit` script so the check is one command.
**Files:** `package.json`, docs.
**DB/API changes:** none.
**Done when:** audit output reviewed and recorded; production-mode cookie flags verified
by an integration request.

## Phase 6 — Feed pagination (FR-15) **[APPROVAL: cursor vs page]**
**Goal:** remove the `LIMIT 500` ceiling without breaking the UI.
**Tasks**
1. Decide the contract (recommend: `?cursor=<created_at_id>&limit=50`, response
   `{ products, nextCursor }`).
2. Server query with keyset pagination using `idx_products_status`/`created_at`.
3. Client `api.feed()` + infinite/skeleton UI per DESIGN §8.
**Files:** `server/index.js`, `src/lib/api.js`, product-grid components, API.md.
**DB/API changes:** additive query params only — no schema change; add index only if the
keyset predicate needs it (explain plan first).
**Tests:** page boundaries, empty page, unauthenticated access unchanged.
**Done when:** >500 products paginate correctly; existing clients unaffected (default limit).

## Phase 7 — Data cleanup (FR-16) **[APPROVAL]**
**Goal:** remove dead schema and resolve duplicate OTP storage.
**Tasks**
1. Drop unused `login_attempts` (after `pg_dump`) **or** wire it to IP limiting.
2. Decide whether `companies.otp_*` (account 2FA) stays separate from `otp_challenges`
   — document whichever is chosen in DATABASE.md §2.
**Files:** `server/schema.postgres.sql`, `DATABASE.md`, possibly `server/index.js`.
**DB/API changes:** destructive — dump first, idempotent migration, no API change.
**Tests:** full suite green against migrated DB.
**Done when:** schema, docs and runtime agree; a restore drill of the pre-change dump works.

## Phase 8 — Split `server/index.js` (ARCH-5 debt) **[APPROVAL]**
**Goal:** reviewable modules with zero behaviour change.
**Tasks:** extract `server/lib/` (db, crypto, csrf, ratelimit, validate) and
`server/routes/` (auth, products, rfqs, admin) — pure moves, imports adjusted.
**Files:** `server/*`, no logic edits (diff must show relocation only).
**DB/API changes:** none. **Tests:** Phase 4 matrix must pass unchanged — that is the proof.
**Done when:** suite identical pre/post, file sizes documented.

## Phase 9 — Approved product decisions **[APPROVAL — pick any]**
- **SEC-8** password-reset flow (email token, same HMAC discipline as OTP).
- **FR-17** enquiry persistence (`enquiries` table + endpoint + owner/admin listing) or
  label the modal demo-only in the UI.
- **RFQ UI** — build buyer RFQ + seller quote screens against the existing API, per PRD J4.
- **Copy honesty** — escrow/checkout claims softened until payments are scoped.

## Phase 10 — Production readiness (prompts 18–20)
**Goal:** deployable, observable, auditable.
**Tasks:** production build + start verification; env/secrets checklist; health endpoint
for the load balancer; structured error logging without PII; uptime/error monitoring;
backup schedule + restore drill; final audit with launch verdict
(READY / READY WITH WARNINGS / NOT READY).
**Files:** deployment config, monitoring config, docs.
**Done when:** a clean machine can build, configure, start and smoke-test from the docs
alone, and the restore drill passes.

---

## Recommended first task

**Phase 0 — Baseline & safety net** (run lint/test/build and record real exit codes),
then **Phase 1** if the docs are not yet committed. Phase 0 is cheap, changes nothing,
and every later phase is measured against it. First *code* change: **Phase 2 — production
secret enforcement**, because it is small, high-impact, and unblocks honest production
deployment.

---

# Programme — three role dashboards (master-prompt build-out)

This section maps the “Admin / Company / Buyer dashboard” brief onto the code that
exists today. Audit performed **2026-11-03** by reading `src/App.jsx`, `src/components/*`,
`server/index.js`, `server/schema.postgres.sql`, `API.md`, `DATABASE.md`.

## Actual state vs. brief

| Area | Exists today (verified) | Missing for the brief |
|---|---|---|
| **Admin — companies** | `#/admin` panel lists `role='company'` accounts, accept / reject / revoke / restore (`POST /api/admin/companies/:cid/verify`), GST certificate view, product counts | search & filters, company detail page, per-company products/orders, verification history |
| **Admin — products** | review queue with cost / company price / Clisus amount / final price, approve, reject, price history (`product_price_history`), margin edits | request-changes workflow, activate/deactivate beyond `status`, bulk actions, images/specs in the queue |
| **Admin — pricing** | company enters cost + selling price; only admin sets `clisus_additional_amount`; `final = selling + amount` enforced server-side; history logged; buyers never receive margin fields | — (complete; keep tests green) |
| **Admin — orders** | orders + items tables, admin status transitions (`PUT /api/admin/orders/:oid/status`), per-order notifications | order list/search UI, detail page, refunds/disputes, payment state |
| **Admin — quotations** | RFQs, quotations, buyer decision endpoint, notifications | admin visibility of RFQ/quote pipeline, conversion reporting |
| **Admin — overview / analytics** | nothing | all counts, revenue, charts, recent activity, reports — needs `GET /api/admin/overview` + UI |
| **Admin — users / roles** | `role` column, admin-only middleware, no self-escalation path | user list, role assignment, login activity, permissions |
| **Admin — categories / settings** | categories are a static module (`src/data/catalog.js`); banners are static components | category CRUD + persistence, banners/featured products, platform settings, tax config |
| **Admin — audit logs** | `product_price_history` only | general audit trail table + writer + admin viewer |
| **Seller — dashboard** | `SellerHub` **modal** (not a page): product CRUD, images, stock, MOQ, cost/selling price, approval state, verified gate | a real dashboard route + overview stats, profile editing, rejection reasons/resubmit, inventory alerts, orders, quotations, sales reports, team |
| **Seller — pricing** | cost + selling price editable on own products; repricing returns to review; Clisus amount never accepted from seller | display of final price is present; add explicit read-only final-price affordance |
| **Seller — orders/quotations** | backend events + notifications fire | no seller-facing list/detail or quotation reply UI (RFQ UI is explicitly absent, PRD §13.5) |
| **Buyer — dashboard** | routed `#/dashboard` (`BuyerDashboard`): spend, in-progress and completed totals, recent purchases, latest notifications, saved products — all from `GET /api/orders`, the notification context and the wishlist; order history on `#/orders`; profile on `#/account` | quotation tracker, addresses, preferences |
| **Buyer — discovery** | home, search, product detail, category panels, live feed | spec filters (price/seller/availability), sort controls, pagination (feed is `LIMIT 500`) |
| **Buyer — cart / checkout** | cart + wishlist in `localStorage`; `POST /api/orders` re-validates price/stock in a transaction | address capture, payment step (no provider exists), invoice, order confirmation page |
| **Buyer — quotations** | `POST /api/rfqs`, `GET /api/my/rfqs`, quote decision endpoint | no UI at all |
| **Notifications** | complete: DB rows, Socket.IO per-account rooms, bell, centre, read/read-all, pagination, dedupe, reconnect refetch | deep links exist only for product/company; order/RFQ routes land on the centre until their pages exist |
| **Auth / roles** | scrypt, hashed sessions, CSRF, rate limits, OTP, Google, ownership-scoped queries, role middleware | per-request suspension check was missing; admin accounts could pass the seller gate (fixed in Phase 2 below) |

## Phase plan for this programme

1. **P1 — Audit & plan (done)** — this section.
2. **P2 — Authorization hardening (done)** — suspended sessions lose access immediately;
   only `role='company'` may list products; an authorization test matrix now locks
   cross-tenant 404s, admin-only 403s, CSRF 403s and DTO non-leakage.
3. **P3 — Admin dashboard** — overview/analytics endpoint + dashboard page; company and
   product search/filter; order & quotation management screens; audit log table and viewer.
4. **P4 — Seller dashboard** — promote `SellerHub` to a routed dashboard; profile,
   inventory, orders, quotations, reports; rejection reasons + resubmit.
5. **P5 — Buyer dashboard (in progress)** — overview page done (`#/dashboard`: totals, recent
   purchases, notifications, saved products); still to do: quotations, persistent wishlist,
   addresses, preferences.
6. **P6 — Shared systems** — payment-provider interface (documented, no fake payments),
   invoices, category/settings persistence, reports.
7. **P7 — Testing & polish** — role-isolation suite expansion, responsive checks, feed pagination.

Each phase follows the gate rule above: `lint`, `test`, `build` (when frontend changes)
and the docs updated in the same change.
