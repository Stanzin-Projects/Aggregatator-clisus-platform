# AGENTS.md — Coding Rules for Clisus

**Binding for every agent/human change in this repository.** Project truth lives in
[PRD.md](PRD.md) · [DESIGN.md](DESIGN.md) · [ARCHITECTURE.md](ARCHITECTURE.md) ·
[DATABASE.md](DATABASE.md) · [API.md](API.md) · [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md).
When documents disagree with code, **fix the code**; when a document must change, say so
in the report and get approval (PRD §13).

---

## 0. First, always

1. **Inspect before changing.** Read the file you're about to edit (and its callers) with
   `read_files`/`code_search`. Never edit blind from a remembered snippet.
2. **Read the relevant document** for the area you touch (schema ⇒ DATABASE.md,
   endpoint ⇒ API.md, look ⇒ DESIGN.md).
3. **State the approach briefly before implementing.** If a blocking ambiguity exists —
   a requirement that could go two ways — **stop and ask** rather than guess.
4. **Smallest change that satisfies the requirement.** No drive-by refactors, no
   reformatting untouched lines, no "while I was here" edits.

## 1. Code quality & naming

- Match the surrounding style: 2-space indent, double quotes, semicolons, existing file
  layout. Lint with `npm run lint` (oxlint) before finishing.
- Names: `camelCase` functions/vars, `PascalCase` components, `SCREAMING_SNAKE` env
  constants, `snake_case` for SQL columns/tables.
- Functions stay small and single-purpose; extract a helper only when used ≥2 times or
  when it makes a route readable.
- Comments explain **why**, not what. Do not delete existing comments unless the code
  they describe is gone.
- No dead code, no commented-out blocks, no `console.log` left behind in production paths
  (use `console.error` for genuine failures, never for secrets).

## 2. Project / folder structure

```
clisus-app/
├── server/           # Express API — index.js, schema.postgres.sql, email.js,
│   │                 # bootstrap-db.mjs, migrate-from-sqlite.mjs, data/(legacy sqlite)
├── src/              # React SPA
│   ├── components/   # presentational components
│   ├── lib/api.js    # ONLY place that talks to the network
│   ├── store.jsx     # catalogue/cart context    auth.jsx  # session context
│   ├── data/         # static catalog/compliance/ui data
│   └── index.css     # Tailwind v4 @theme tokens
├── scripts/          # dev-mail-inbox.mjs, optimize-images.mjs
├── tests/            # vitest + supertest (setup.js applies the schema)
└── *.md              # project source of truth (this file included)
```

- New screen ⇒ component in `src/components/` + route branch in `viewFor()` (`src/App.jsx`)
  + a row in PRD §7.
- New endpoint ⇒ route in `server/index.js` + a row in API.md + client method in
  `src/lib/api.js`.
- Do not create top-level directories, new layer folders, or speculative `utils/`,
  `hooks/`, `services/` trees until a file genuinely belongs there.

## 3. Component reuse

- Reuse `ProductCard`, `Header`, `Footer`, `AuthModal`, drawers and the shared button/input
  patterns before writing new markup. Duplicate JSX across two views is a smell — extract.
- Pass data via props; components fetch only through `src/lib/api.js`.
- Icon-only buttons need `aria-label`. Use `lucide-react` for icons; no emoji, no icon fonts.
- Keep `motion` for entrance/exit only, honouring `prefers-reduced-motion` (DESIGN §9).

## 4. Dependency management

- **Default answer is "no new dependency."** Justify any addition against ARCHITECTURE §2
  in the final report; approval required for anything beyond bug-fix-level need.
- Never add a package for something the standard library or existing deps already do
  (the project has no `dotenv` for exactly this reason).
- Use the package manager already in use (`npm`, lockfile committed). Never hand-edit
  `package-lock.json`.
- Run `npm audit` after dependency changes (PRD SEC-5) and report findings — do not
  auto-run major upgrades.

## 5. Type safety & input handling

- This is plain JavaScript — so **validate at every boundary**: server routes coerce with
  `str()/num()`-style helpers and reject malformed input with 400; the client validates
  for UX only and never trusts its own checks.
- Never interpolate values into SQL or HTML. Parameterize (`$1…$n`) or use framework
  escaping. Template-literal SQL with a variable inside is forbidden.
- Coerce numeric input explicitly; money stays integer paise server-side.

## 6. Error handling

- Every async route must not throw unhandled: return a JSON `{ error }` with the right
  status. Never leak stack traces, SQL text, or connection strings to clients.
- Never swallow an error (`catch {}`, empty `catch`, `return` after a caught failure with
  no signal). Log with context, then handle or propagate.
- UI: every fetch renders loading → success → empty/error states (DESIGN §8). A rejected
  promise must reach visible UI state.
- Fail closed on security paths: no mail transport ⇒ no session; bad OTP ⇒ no session.

## 7. Security & secrets (non-negotiable)

- Secrets live **only** in `clisus-app/.env` (gitignored) and env docs (`.env.example`
  with placeholders). Never commit real values, never print them, never put them in
  client code, `dist/`, logs, or test fixtures.
- Never hardcode credentials — including the default admin password (SEC-2) or a JWT
  secret fallback in production paths.
- Keep the guard chain intact: `requireCsrf` on every mutating route, `requireAuth` on
  every private route, `requireAdmin` on admin routes, ownership scope on every row query.
- Authorization is server-side only. Hiding a link/button is never a security control;
  never remove a server check because the UI already gates it.
- Foreign rows return **404**, not 403 — do not "fix" this to be more informative.
- Passwords/OTPs/tokens are never logged. DTOs go through `*Out()` mappers — never
  serialize raw rows.
- Do not weaken a control to make a test pass. If a security check blocks the task,
  report it instead of bypassing it.

## 8. Database & API access

- All SQL goes through `q.get` / `q.all` / `q.run` in `server/index.js`.
- Schema changes: edit `server/schema.postgres.sql` **and** DATABASE.md together; DDL
  must stay idempotent (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`) because it runs at
  boot. Never destructive without approval + a fresh `pg_dump`.
- Derive `company_id` from the session, never from request input.
- API responses follow API.md shapes exactly; changing a contract requires updating
  API.md and `src/lib/api.js` in the same change.

## 9. Testing

- Run before reporting done: `npm run lint` and `npm test` (and `npm run build` for
  frontend-affecting changes). Preserve real exit codes — do not pipe in ways that hide
  failures.
- New behaviour needs a test at the level that matters: route/authz logic ⇒ supertest;
  pure helpers ⇒ unit test.
- Required coverage for security work (PRD SEC-7): cross-tenant access → 404, non-admin
  on admin routes → 403, missing CSRF → 403, lockout/rate-limit behaviour, suspended
  seller excluded from the feed.
- **Never** delete, skip, weaken or `.skip` a failing test to get green. Investigate; if a
  test is genuinely wrong, justify the change explicitly in the report.

## 10. Documentation

- Keep PRD/DESIGN/ARCHITECTURE/DATABASE/API/AGENTS consistent with shipped behaviour.
- Any decision that alters scope, schema, auth, or the stack must be flagged for
  approval (PRD §13) rather than silently adopted.
- Final reports list: files changed, commands run with results, decisions needing
  approval, and anything left unverified.

## 11. Git & change discipline

- Inspect `git status`/`git diff` first; never stage, discard, or overwrite another
  agent's or the user's uncommitted work. Stage only files you changed — never `git add -A`
  blindly.
- Commit only when asked; message = why, one line + body if needed. No attribution footer
  unless the repo already uses one.
- One logical change per commit/PR. Do not mix unrelated cleanup, formatting, or renames
  with feature work.
- Never commit: `.env`, secrets, dumps, `node_modules`, `dist` build output where the repo
  excludes it, generated logs.
- No force-push, reset, or history rewrite without explicit instruction.
