# Clisus — Climate-Tech B2B Marketplace (demo)

React 19 + Vite + Tailwind CSS v4 frontend with a Node/Express + PostgreSQL backend for company accounts and marketplace operations.

## Project documentation

| Document | Purpose |
|---|---|
| [PROJECT.md](PROJECT.md) | **All project details in one document** — stack, layout, data, API, security, roadmap |
| [PRD.md](PRD.md) | Product requirements, scope, security requirements, decisions needing approval |
| [DESIGN.md](DESIGN.md) | Design system: color, type, spacing, components, a11y, states |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the system is built, trust boundaries, config, testing, deployment |
| [DATABASE.md](DATABASE.md) | Data model, constraints, indexes, ownership, backup |
| [API.md](API.md) | Every endpoint, guards, conventions, env vars |
| [OPERATIONS.md](OPERATIONS.md) | Topic-wise setup, email, onboarding, backups and launch checklist |
| [AGENTS.md](AGENTS.md) | Rules any coding agent must follow in this repo |
| [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) | Ordered phases with tasks, tests and completion criteria |
| [PROMPTS.md](PROMPTS.md) | Reusable operational prompts (setup, features, audit, deploy…) |

## Run (development)

```bash
# 1. API server on :8787 (auth + products)
node server/index.js

# 2. Frontend on :5199 (proxies /api to :8787)
npm install
npm run dev
```

Open http://localhost:5199

## Run (production)

```bash
npm run build
NODE_ENV=production node server/index.js
# serves dist/ + /img assets (30-day immutable cache) + API on one port
```

## Features

- **Company accounts** — register/sign in (buyers & sellers), session cookie auth
- **Seller Hub** — list, edit, delete products; live public marketplace feed
- **Full storefront** — mega menu, search, cart, wishlist, enquiries, mobile drawer
- **Optimized assets** — all images served locally as sized WebP (see `scripts/optimize-images.mjs`)

## Security

- Passwords hashed with scrypt (N=2^15) + per-user salt, constant-time verify
- Sessions: 256-bit tokens, HttpOnly + SameSite cookies, stored hashed server-side
- CSRF double-submit tokens on every mutating request
- Rate limiting + 5-strike account lockout (15 min)
- Parameterized PostgreSQL queries, JSON body cap, enforcing Content-Security-Policy, nosniff, frame-deny and production HSTS
- Production startup requires an explicit `ADMIN_PASSWORD` and `OTP_HMAC_SECRET`; no known admin-password fallback is used

## Image pipeline

`node scripts/optimize-images.mjs` — downloads remote catalog images once, converts to WebP at display size, writes `public/img/*.webp` + `src/data/imageMap.json`. Re-run any time; cached entries are skipped.

Database schema lives at `server/schema.postgres.sql`; configure `DATABASE_URL` for the PostgreSQL instance.
