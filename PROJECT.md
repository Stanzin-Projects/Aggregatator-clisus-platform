# PROJECT.md — Clisus (all details in one document)

**One-page source of the whole project.** Every detail below is either implemented in
this repository or explicitly flagged as a decision/open item. Deeper documents:
[PRD](PRD.md) · [DESIGN](DESIGN.md) · [ARCHITECTURE](ARCHITECTURE.md) ·
[DATABASE](DATABASE.md) · [API](API.md) · [AGENTS](AGENTS.md) ·
[IMPLEMENTATION-PLAN](IMPLEMENTATION-PLAN.md) · [PROMPTS](PROMPTS.md).

---

## 1. What the product is

**Clisus** — a climate-tech B2B marketplace for India: EHS (safety), renewable energy and
environmental-monitoring equipment from verified manufacturers. Buyers compare verified
suppliers with GST-inclusive pricing; sellers self-manage listings; an admin grants the
"verified" badge.

- **Personas:** buyer/procurement officer, seller/manufacturer, platform admin.
- **Key journeys:** browse & search → product detail → cart/enquiry; register/login (email
  OTP or Google); Seller Hub product CRUD; admin verify/suspend companies.
- **Marketing promise vs reality:** escrow and checkout are **copy only** — no payment
  integration exists (open decision, PRD §13.7). RFQ/quotation flows exist **server-side
  only** with no UI (PRD §13.5).

## 2. Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 · Vite 8 · Tailwind CSS 4 (`@theme` tokens) · `motion` · `lucide-react` · `@react-oauth/google` · hash routing (no router lib) |
| Backend | Node.js · Express 5 · single route file `server/index.js` (~1100 lines) |
| Database | PostgreSQL 18 (local, `127.0.0.1:5432`, db `clisus`) · `pg` pool · hand-written parameterized SQL (no ORM) |
| Email | nodemailer SMTP or Resend (OTP delivery) · `scripts/dev-mail-inbox.mjs` local sink |
| Testing/quality | Vitest 5 + supertest · oxlint · `sharp` image pipeline |
| Rationale | [ARCHITECTURE.md §2](ARCHITECTURE.md) — no microservices, no Redis, no queue, no SSR |

## 3. How to run

```bash
# 1) API on :8787 (applies schema idempotently, seeds admin)
node server/index.js

# 2) Frontend on the first free 517x port (proxies /api → :8787)
npm install
npm run dev          # open http://localhost:<printed-port>/

# Quality gates
npm run lint         # oxlint
npm test             # vitest run (applies schema to test DB)
npm run build        # vite build

# One-time setup / one-shot data import
node server/bootstrap-db.mjs   # create db + apply schema
npm run migrate:pg             # legacy SQLite → PostgreSQL
```

Production: `npm run build && NODE_ENV=production node server/index.js` (serves `dist/`
+ API on one port).

**Dev facts (verified 2026-10-21):** ports 5173/5174 are often taken by another project
(`JobPilot`), so the dev server lands on whichever 517x is free — read the port from the
Vite banner in `clisus-vite.log`. `psql` is not on PATH; use
`"C:\Program Files\PostgreSQL\18\bin\psql.exe"`.

## 4. Repository layout

```
clisus-app/
├── server/            index.js (API) · schema.postgres.sql · email.js
│                      bootstrap-db.mjs · migrate-from-sqlite.mjs · data/clisus.db (legacy)
├── src/               App.jsx (hash router) · store.jsx · auth.jsx · index.css (@theme)
│   ├── components/    Header, MegaMenu, Hero, ProductCard, ProductDetail, SearchResults,
│   │                  SellerHub, AdminPanel, AuthModal, CartDrawer, EnquiryModal, FAQ…
│   ├── lib/api.js     the ONLY network client (adds credentials + CSRF header)
│   └── data/          catalog.js, compliance.js, ui.js
├── scripts/           optimize-images.mjs · dev-mail-inbox.mjs
├── tests/             auth-otp.test.js · setup.js
└── *.md               this document + the seven source-of-truth documents
```

## 5. Data model (PostgreSQL)

7 tables: **companies** (accounts; `role` = `company`|`admin`; `verified`, `suspended`,
lockout fields, account-2FA columns) · **products** (owner `company_id`, price in
**paise**, `status`) · **sessions** (SHA-256 token hash, 7-day TTL) · **otp_challenges**
(HMAC'd codes, 5-min TTL, single-use) · **rfqs** · **quotations** (`UNIQUE(rfq_id,
company_id)`) · **login_attempts** (**unused**).

- IDs: UUIDv4 `TEXT` · timestamps: epoch-ms `BIGINT` · money: `BIGINT` paise.
- `ON DELETE CASCADE` from `companies` — deleting an account deletes its data;
  **suspension (`suspended=1`) is the reversible alternative and is preferred.**
- Indexes map to real queries (feed status, company lists, session/OTP cleanup).
- Current volume: 10 companies · 7 products · 9 sessions · 8 OTP challenges · 0 RFQs.
- Full detail: [DATABASE.md](DATABASE.md).

## 6. API surface (23 endpoints, all under `/api`)

| Group | Endpoints |
|---|---|
| Auth | `POST register, login, mfa/verify, otp/resend, logout, google` · `GET auth/me, google/config` |
| Account 2FA | `POST account/2fa/enable, confirm, disable` |
| Products | `GET products` (public, `LIMIT 500`) · `GET/POST my/products` · `PUT/DELETE my/products/:pid` |
| RFQs | `POST rfqs` · `GET my/rfqs, rfqs/:rid, my/quotations` · `POST rfqs/:rid/quotations` |
| Admin | `GET admin/companies` · `POST admin/companies/:cid/verify` |

Conventions: JSON `camelCase`, errors `{ "error": "<sentence>" }`, prices in rupees on
the wire, ownership misses return **404** (no existence leak). Full contract:
[API.md](API.md).

## 7. Security posture

**Implemented today**
- scrypt (N=2^15) + per-user salt, constant-time compare; 5 wrong passwords ⇒ 15-min lock.
- 256-bit session tokens stored **hashed**; `HttpOnly; SameSite=Lax; Secure` (prod);
  rotation on login/logout.
- Double-submit **CSRF** on every mutating route; per-IP rate limits (auth/login/OTP).
- **Email OTP** 2FA: codes stored only as `HMAC-SHA256`, never logged; fail-closed if
  mail transport is missing. Account-level 2FA toggle + Google sign-in
  (JWKS signature, issuer, audience, expiry all verified).
- Parameterized SQL only; DTO mappers prevent hash/PII leakage; security headers
  (CSP, nosniff, DENY framing, referrer & permissions policy, HSTS in prod); `trust proxy`.
- Production requires an explicit admin password; first-time admin seeding fails without
  one, and no known password fallback is used.
- Secrets in `.env` only (gitignored).

**Gaps tracked as work (PRD §5.2)**
| ID | Gap |
|---|---|
| SEC-1 | Implemented: enforcing Content-Security-Policy header |
| SEC-2 | Implemented: production requires explicit `ADMIN_PASSWORD`; no fallback |
| SEC-3 | Implemented: production requires `OTP_HMAC_SECRET` |
| SEC-5 | No automated `npm audit` step |
| SEC-7 | Implemented: authorization matrix in `tests/authz.test.js` |
| SEC-8 | No password-reset flow — **needs decision** |

## 8. Quality gates & how things were verified

| Check | Command | Status (2026-10-21) |
|---|---|---|
| API + proxy + render | dev servers running; `GET /` and `/api/products` | **200 / 200, products render, no console errors** |
| Lint | `npm run lint` | ✅ **exit 0** — 13 warnings, 0 errors (unused vars, `set-state-in-effect`, fast-refresh exports) |
| Tests | `npm test` | ✅ **23/23 passed** (`tests/auth-otp.test.js`) — includes cross-tenant RFQ/quote 404, rate limits, suspended-account handling |
| Build | `npm run build` | ✅ **exit 0** — 507 kB main chunk (warning: >500 kB, code-splitting suggested) |
| Run | API + dev server | ✅ `/` and `/api/products` → 200 via proxy and direct |
| Docs | this set | written against inspected code, not memory |

> The Phase 0 baseline (lint/test/build with recorded exit codes) is the **recommended
> first task** — see [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md).

## 9. Open decisions requiring approval

1. **SEC-8** — password reset by email, or keep env/admin rotation only?
2. **FR-15** — pagination style for the product feed (cursor vs page).
3. **FR-16** — drop the unused `login_attempts` table or wire it to rate limiting.
4. **FR-17** — persist enquiries server-side, or label the modal demo-only?
5. **RFQ UI** — build buyer/seller screens, or hide RFQ copy?
6. **Hosting** — no production platform chosen; MVP assumes one Node process + managed Postgres.
7. **Escrow/checkout copy** — promises exist, no payments exist; scope a provider or soften the copy.
8. **Schema hardening** — add `CHECK` constraints (price > 0, role enum, status enum)?
9. **`server/index.js` split** into route/lib modules (pure refactor, own phase).
10. **`forest-*` color-ramp rename** (it's orange) and **dark mode** — DESIGN §13.

## 10. Roadmap at a glance

Phase 0 baseline → Phase 1 docs (done) → Phase 2 secret enforcement → Phase 3 CSP →
Phase 4 authorization tests → Phase 5 dependency/transport hygiene → Phase 6 pagination →
Phase 7 data cleanup → Phase 8 file split → Phase 9 approved product decisions →
Phase 10 deployment/monitoring/final audit. Details, tasks and completion criteria for
each: [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md). Ready-made operational prompts for
Phases 8–20 of the original prompt list: [PROMPTS.md](PROMPTS.md).
