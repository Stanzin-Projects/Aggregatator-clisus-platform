# ARCHITECTURE.md — Clisus

**Source of truth for:** how the system is built. Consumed by DATABASE.md, API.md,
AGENTS.md and the implementation plan. **No code without a matching decision here.**

---

## 1. Guiding constraints

- **Single Node process, single database.** The product is a demo-scale B2B marketplace
  (10 companies / 7 products today). No microservices, no queue, no cache layer, no
  container orchestration in MVP.
- **Server is the trust boundary.** The browser is untrusted. Authorization, validation,
  rate limiting and money arithmetic happen server-side; the client only formats.
- **Simplest reliable stack.** Every dependency must pay for itself; adding one requires
  a note in AGENTS.md §Dependencies.
- **MVP vs. scale are separated.** Each section marks what is MVP and what is deferred.

## 2. Tech stack (with reasoning)

### Frontend
| Choice | Why |
|---|---|
| **React 19** + Vite 8 | Instant HMR, no SSR complexity, static output deploys anywhere |
| **Tailwind CSS 4** via `@tailwindcss/vite` | Token-driven theming (`@theme` in `src/index.css`), no CSS-in-JS runtime |
| **Hash routing** (hand-rolled in `src/App.jsx`) | 5 views; a router dependency is not justified. Documented in PRD §7 |
| **React Context** (`src/store.jsx`, `src/auth.jsx`) | Two state domains: catalogue/cart and session. Redux is not justified |
| `motion`, `lucide-react`, `@react-oauth/google` | Animation, icons, Google button — all already used |
| `sharp` (dev) | One-time WebP image pipeline (`scripts/optimize-images.mjs`) |

### Backend
| Choice | Why |
|---|---|
| **Node.js + Express 5** | Matches existing code; one route file; mature middleware model |
| **`pg` (node-postgres) + plain SQL** | Parameterized queries, no ORM: the schema is small (7 tables) and hand-written SQL keeps authorization scoping explicit |
| **No Redis / no queue** | Rate limiting and sessions are in-process/DB — adequate for one instance |

### Database
| Choice | Why |
|---|---|
| **PostgreSQL 18 (local)** | Relational integrity + `ON DELETE CASCADE` ownership; already running on `127.0.0.1:5432` |

**Explicitly rejected (MVP):** microservices, GraphQL, Prisma/TypeORM, Docker-compose
multi-service setups, serverless functions, WebSockets, Elasticsearch, Redis.

## 3. High-level architecture

```
 Browser (React 19 SPA)
   │  fetch(credentials: 'include', JSON, CSRF header)
   ▼
 Vite dev server ── proxy /api ──► Express (server/index.js, :8787)
                                     │  security headers → rate limits → CSRF → auth
                                     │  parameterized SQL
                                     ▼
                                  PostgreSQL 18 (db: clisus)
                                     │
                                  SMTP / Resend   (OTP email)
                                  Google JWKS     (sign-in verification)
```

Production (single process): `NODE_ENV=production node server/index.js` serves `dist/`
static assets **and** the API on one port, behind TLS termination.

## 4. Frontend architecture

- `src/main.jsx` → `StoreProvider` → `auth` context → `App.jsx` (routing shell).
- **Views** are selected by `viewFor(hash)`; components are presentational and receive
  props; all network calls go through `src/lib/api.js`.
- **Data flow:** `api.js request()` sets `credentials: 'include'` and attaches the
  `x-csrf-token` header from the `csrf` cookie on every mutating method. Any new endpoint
  must be added there — components never call `fetch` directly.
- **Feed refresh:** refetched on tab focus and after seller mutations (existing
  behaviour; preserve it).
- **Errors:** a rejected promise must surface in UI state (banner/toast), never be
  swallowed. Loading/empty/error rendering is mandatory (DESIGN §8).

## 5. Backend architecture

One file today: **`server/index.js` (~1107 lines)**, layered internally:

1. **Config** — `.env` parsed without a dependency; `DATABASE_URL`, `PORT`, `NODE_ENV`.
2. **DB pool** — `new Pool({ connectionString, max: 10 })` + the `q` helper:
   `q.get` (one row), `q.all` (rows), `q.run` (command). **All SQL uses `$1…$n`
   placeholders — string-interpolated values are forbidden.**
3. **Domain helpers** — `scryptHash/scryptVerify`, `sha256`, `id()` (UUIDv4), `now()`,
   `str()/num()` input coercers, `validateProduct()`.
4. **Middleware chain** (order matters, do not reorder):
   security headers (including enforcing CSP) → JSON body cap → rate limiters → CSRF (`requireCsrf`) →
   session resolution (`requireAuth`) → role check (`requireAdmin`) → handler.
5. **Route groups** — auth/OTP, account 2FA, products, RFQs/quotations, admin.
6. **Bootstrap** — `seedAdmin()` then schema applied idempotently at boot
   (skipped under `VITEST`).

> **Known structural debt:** the single file is approaching the size where splitting into
> `routes/*.js` + `lib/*.js` improves reviewability. **Deferred:** doing it during a
> feature PR would violate AGENTS.md change discipline. Plan it as its own phase
> (see IMPLEMENTATION-PLAN.md, Phase 8) — **[NEEDS APPROVAL]**.

**Currency & time:** prices are `BIGINT` paise (₹×100) and timestamps epoch-ms; `pg` type
parser 20 is overridden to `Number`. Never pass floats to SQL for money.

## 6. Data flow (example: seller creates a product)

1. UI validates for UX; `POST /api/my/products` with CSRF header.
2. Express: headers → limiter → `requireCsrf` (double-submit compare) → `requireAuth`
   (session cookie → SHA-256 → `sessions` row → `req.company`).
3. `validateProduct()` re-validates server-side (name/category required, price > 0,
   price ×100 rounded to integer paise).
4. `INSERT … RETURNING *` scoped to `req.company.id`.
5. Response `productOut(row)` maps snake_case → camelCase and divides price by 100.
6. Client updates state; the public feed refetches.

## 7. Database interaction

- Schema DDL in `server/schema.postgres.sql`, applied **idempotently at every boot**
  (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE … ADD COLUMN IF NOT EXISTS`) and by
  `server/bootstrap-db.mjs` (also creates the database).
- Tests apply the same schema file via `tests/setup.js` against a test database.
- **No migration framework in MVP** — idempotent DDL + the one-shot
  `migrate-from-sqlite.mjs` importer. A migration tool (Flyway/dbmate) is deferred until
  a destructive change is needed — **[NEEDS APPROVAL]** then.
- Ownership is enforced with `ON DELETE CASCADE` from `companies` and by scoping every
  query with `company_id = $session`.

## 8. Authentication & authorization

**Session model (primary):**
- 256-bit random token; only its SHA-256 is stored (`sessions.token_hash`).
- Cookie `clisus_session`: `HttpOnly; SameSite=Lax; Secure` (prod); 7-day TTL.
- Session rotated on login and on logout; expired sessions purged opportunistically.
- Passwords: scrypt N=2^15, r=8, p=1, per-user 16-byte salt, `crypto.timingSafeEqual`.

**Second factor:** email OTP — code never stored/logged; only
`HMAC-SHA256(OTP_HMAC_SECRET, code)` in `otp_challenges.code_hmac`, single-use, 5-min
TTL, 5 failed attempts max, superseded codes invalidated. Master switch `OTP_ENABLED`
(on in production, off in dev/test).

**Google sign-in:** verify RSASHA256 against Google's JWKS, then `iss` ∈
`{accounts.google.com, https://accounts.google.com}`, `aud === GOOGLE_CLIENT_ID`, `exp`,
`email` present. Failure ⇒ 401, no session.

**CSRF:** double-submit token in a readable `csrf` cookie; `requireCsrf` compares it to
the request header on every mutating route.

**Authorization rules (server-side only):**
| Check | Enforcement |
|---|---|
| Authenticated | `requireAuth` → 401 |
| Admin | `requireAdmin` (`role === 'admin'`) → 403 |
| Row ownership | `WHERE id = $1 AND company_id = $session` → 404 if absent (no existence leak) |
| Seller without current company/GST approval | cannot publish products, receive orders, or submit seller quotations; public feed and order/RFQ queries exclude the company |
| Suspended seller | filtered out of the public feed query; login returns 403 |
| Rate/lockout | per-IP limiters + 5 bad passwords ⇒ 15-min account lock |

UI gating (hiding `#/admin`) is convenience only and never a control.

## 9. API architecture

- REST-ish JSON under `/api`; verbs map to actions; snake_case in SQL → camelCase in JSON.
- Errors: `{ "error": "<human sentence>" }` with proper status codes
  (400 validation, 401 unauthenticated, 403 forbidden, 404 not found, 409 conflict,
  429 rate-limited/locked, 503 not configured).
- Success: `{ "products": [...] }` / `{ "product": {...} }` / `{ "ok": true }`.
- Full contract in [API.md](API.md).

## 10. External services

| Service | Direction | Failure handling |
|---|---|---|
| SMTP / Resend | Outbound OTP email | Fail the login request safely; **never** log or return the code |
| Google OAuth (JWKS + token verify) | Inbound sign-in | 401 on any verification failure; 503 when unconfigured |
| Authorized GST registration API | Backend-only GSTIN lookup | HTTPS + server-only Bearer key; timeouts/incomplete responses are unavailable, never verified. Provider-specific formats map to the normalized service contract. Manual admin verification remains available |
| Google Fonts | Inbound stylesheet | System-font fallback in `--font-sans` |

No webhooks in MVP. **No AI/LLM components are required** — nothing in the product needs
inference; do not add model calls without PRD amendment.

## 11. Environment configuration

Read from `clisus-app/.env` (gitignored; minimal built-in parser, no dotenv dependency).

| Var | Purpose | Required |
|---|---|---|
| `DATABASE_URL` | Postgres connection | Dev default exists; **required in prod** |
| `PORT` | API port (default 8787) | Optional |
| `NODE_ENV` | Enables `Secure` cookies, HSTS, OTP default | Prod: `production` |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seeded admin | **Prod: both required (SEC-2)** |
| `OTP_HMAC_SECRET` | Keyed HMAC for OTP codes | **Prod: required (SEC-3)** |
| `OTP_ENABLED`, `OTP_RESEND_*`, `RATE_*` | Flow/rate tuning | Optional (defaults in `.env.example`) |
| `SMTP_HOST/PORT/SECURE/USER/PASS`, `EMAIL_FROM` | Mail transport | For real OTP email |
| `RESEND_API_KEY` | Fallback transport | Optional |
| `GOOGLE_CLIENT_ID` | Google sign-in | Optional (503 when absent) |
| `GST_VERIFICATION_API_URL` / `GST_VERIFICATION_API_KEY` | Authorized GST provider endpoint and backend credential | Optional; automatic verification unavailable until configured |
| `GST_VERIFICATION_TIMEOUT_MS` | GST API timeout (default 8000 ms, bounded to 1–30 s) | Optional |

Reserved: `VITEST` selects test behaviour. **Never hardcode a secret; never print one.**

## 12. Error handling

- **Server:** async route errors are caught and turned into JSON errors; never leak
  stack traces or SQL to clients. `console.error` for diagnosis, without secrets/PII
  beyond the account email already used by the flow.
- **DB down:** startup logs the hint (`set DATABASE_URL …`) and exits non-zero.
- **Client:** every fetch renders loading/empty/error; server messages shown verbatim.
- **Logging rule:** no passwords, tokens, OTP codes, cookies or `DATABASE_URL` in logs.

## 13. Security boundaries

1. **Internet → Express:** headers, rate limits, body-size cap, CSRF.
2. **Request → query:** only parameterized SQL; IDs from the client can only address rows
   the session already owns.
3. **Server → browser:** camelCase DTOs via `*Out()` mappers — never raw rows
   (raw rows would expose `password_hash`, `otp_hash`, `token_hash`).
4. **Secrets:** `.env` only, gitignored; build output must contain none.
5. **Trust proxy = 1** so rate limiting sees the real client IP behind one proxy.

SEC-1 (CSP), SEC-2 (explicit production admin password), SEC-3 (OTP secret) and the
SEC-7 authorization test matrix are implemented. SEC-5 dependency auditing remains a
deployment/change-management task; verify the installed dependency tree before launch.

## 14. Testing

- **Vitest + supertest** (`npm test`), schema applied by `tests/setup.js`, code gated by
  `if (!process.env.VITEST) bootstrap()`.
- Existing coverage: `tests/auth-otp.test.js` — 23 tests: OTP issue/verify/resend,
  challenge invalidation, mail-failure fail-closed, **cross-tenant RFQ & quotation 404s**,
  rate limits, suspended-account handling, and the `OTP_ENABLED=0` variant.
  **Baseline verified 2026-10-21: 23/23 green.**
- **Required additions (SEC-7):** cross-tenant **product** read/write → 404; non-admin on
  admin routes → 403; CSRF missing → 403; account lockout after 5 failures; suspended-seller
  feed filtering (partially covered — login side is tested, feed side is not).
- **Lint:** `npm run lint` (oxlint). **Build:** `npm run build` must stay green.
- No E2E framework in MVP — **[NEEDS APPROVAL]** if Playwright is wanted later.

## 15. Deployment

**MVP (documented, not yet performed):**
1. `npm ci && npm run lint && npm test && npm run build`
2. Production Postgres + `DATABASE_URL`, `ADMIN_PASSWORD`, `OTP_HMAC_SECRET`, `SMTP_*` set
3. `NODE_ENV=production node server/index.js` — serves API + `dist/` on one port
4. TLS termination in front; verify HSTS, `Secure` cookies and CSP, including Google
   sign-in, fonts, uploaded images and realtime notifications.

**Deferred:** container image, CI pipeline, managed Postgres, blue/green. A deployment
target has **not been chosen — [NEEDS APPROVAL]** (PRD §13.6).

## 16. Evolution path (when scale actually demands it)

Only when a measured need appears: split `server/index.js` into route modules → add a
migration tool → read replica / connection pooling beyond `max: 10` → cache the public
feed → background job for OTP/session cleanup. **None of this is MVP work.**
