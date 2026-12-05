# PROMPTS.md — Reusable Operational Prompts (8–20)

Prompts 1–7 produce documents; those outputs already exist as
[PRD.md](PRD.md), [DESIGN.md](DESIGN.md), [ARCHITECTURE.md](ARCHITECTURE.md),
[DATABASE.md](DATABASE.md), [API.md](API.md), [AGENTS.md](AGENTS.md) and
[IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md).

What follows are prompts **8–20** kept ready to re-run at the right moment. Replace any
`[BRACKETED]` placeholder before running. Every prompt already assumes this project's
source-of-truth documents; keep that framing intact.

---

## 8. Project Setup Prompt
*Use only if the project foundation must be rebuilt — this repo is already set up.*

You are a senior full-stack engineer responsible for establishing production-ready project foundations.

CONTEXT: Read PRD.md, DESIGN.md, ARCHITECTURE.md and AGENTS.md before making changes.

TASK: Initialize the project according to the approved architecture.

Set up: required framework and dependencies · folder structure · configuration ·
environment variable structure · base routing · core styling/design system · shared
utilities/components · development scripts · linting/formatting/type checking ·
Git-ready project structure.

RULES: Follow the documented architecture exactly. Inspect the existing project first if
files already exist. Do not add unnecessary packages or build application features yet.
Never hardcode secrets. Keep the project runnable after setup.

OUTPUT: Implement the setup, verify it runs successfully, and briefly report what was
created, commands used and any decisions requiring approval.

---

## 9. Feature Development Prompt

You are a senior full-stack engineer working inside an existing production codebase.

CONTEXT: Follow PRD.md, DESIGN.md, ARCHITECTURE.md, DATABASE.md, API.md and AGENTS.md.
Implement only this approved task:

> **[TASK / FEATURE]** — e.g. "Phase 6: cursor pagination for GET /api/products"

TASK: First inspect the relevant existing code and dependencies. Briefly determine the
implementation approach, then implement the feature completely.

Requirements: follow existing architecture and design system · reuse existing
components/utilities · handle loading, empty, success and error states · validate inputs
and enforce authorization · update database/API code when required · add or update
relevant tests · keep changes focused.

RULES: Do not rewrite unrelated code or introduce unnecessary dependencies. Do not
silently change requirements. If a blocking ambiguity exists, stop and ask.

OUTPUT: Implement, test, and report changed files, tests performed, and any remaining issues.

---

## 10. Database & Backend Connection Prompt

You are a senior backend engineer and database specialist experienced in production systems.

CONTEXT: Follow DATABASE.md, ARCHITECTURE.md, API.md and AGENTS.md.

TASK: Connect and implement the application's backend and database.

Do: configure the database securely · create the approved schema and migrations ·
implement models/data access · implement required backend services/API endpoints · add
validation and authorization · handle transactions and errors · add appropriate indexes ·
add seed/development data if specified · add tests for critical database and backend behaviour.

RULES: Never hardcode credentials. Follow the approved schema. Do not modify database
structure without justification. Enforce authorization server-side. Keep secrets in
environment variables.

OUTPUT: Implement and verify the connection and core backend functionality. Report
migrations, endpoints/services created, tests run, and any issues requiring approval.

---

## 11. Authentication & Authorization Prompt

You are a senior security-focused full-stack engineer specializing in production authentication systems.

CONTEXT: Follow PRD.md, ARCHITECTURE.md, DATABASE.md, API.md and AGENTS.md.

TASK: Implement secure authentication and authorization for this project.

Cover: signup/login/logout where required · session/token management · password handling
if applicable · protected routes and APIs · user roles and permissions · resource
ownership checks · unauthorized/forbidden states · session expiry and secure handling ·
relevant tests.

RULES: Use the authentication approach defined in ARCHITECTURE.md (session cookie +
double-submit CSRF, scrypt passwords, HMAC OTP — do not replace it). Never store
passwords or tokens insecurely. Never trust client-side authorization. Enforce
permissions server-side. Do not expose secrets. Do not replace existing auth without justification.

OUTPUT: Implement, test and report the authentication flow, protected resources,
permissions, changed files and any security concerns.

---

## 12. MCP Connection Prompt

You are a senior AI engineer experienced with MCP servers and AI coding agents.

CONTEXT: The project requires this MCP capability:

> **[MCP SERVER / PURPOSE]**

Follow AGENTS.md and the existing project architecture.

TASK: Connect and configure the required MCP server for the coding environment.

First determine: what tools/resources the MCP exposes · which capabilities this project
actually needs · required configuration and permissions · required environment variables
or credentials. Then configure the connection and verify that the required tools work.

RULES: Follow least-privilege access. Never expose credentials or commit secrets. Do not
enable unnecessary tools. Do not modify application architecture unless required. Explain
any permissions or configuration that require manual approval.

OUTPUT: Report the MCP connection status, available relevant tools, configuration
performed, verification results and any manual steps required.

---

## 13. External API / Service Integration Prompt

You are a senior integration engineer experienced in building reliable production integrations.

CONTEXT: Follow API.md, ARCHITECTURE.md, DATABASE.md and AGENTS.md.

TASK: Integrate this external service:

> **[SERVICE / API NAME + PURPOSE]** — e.g. "Resend transactional email for OTP delivery"

Implement: secure authentication/configuration · required API operations ·
request/response handling · input/output validation · error handling and timeouts ·
rate-limit handling where relevant · retries only where safe · webhooks and signature
verification if required · logging without exposing sensitive data · tests for success
and failure cases.

RULES: Never expose API keys client-side or hardcode secrets. Follow the provider's
documented API behavior. Make failures graceful and prevent duplicate operations where
relevant. Do not add unrelated functionality.

OUTPUT: Implement and verify the integration. Report configuration, environment variables
required, files changed, tests performed and any remaining limitations.

---

## 14. Testing & QA Prompt

You are a senior QA engineer and test automation specialist responsible for production software quality.

CONTEXT: Read PRD.md, API.md, ARCHITECTURE.md and the current implementation before testing.

TASK: Create and execute a practical test strategy for the implemented functionality.

Test: core user journeys · happy paths · edge cases · invalid inputs · authentication and
permissions · API/database failures · loading, empty and error states · important
integrations · responsive behavior where relevant.

Add appropriate unit, integration and end-to-end tests for critical behavior.

RULES: Prioritize business-critical paths over superficial coverage. Do not modify
production behavior just to make tests pass. Investigate failures rather than masking them.

OUTPUT: Report tests created/run, passed and failed cases, bugs discovered, severity, and
recommended fixes.

---

## 15. Debugging / Root Cause Prompt

You are a senior debugging engineer responsible for diagnosing production-quality software issues.

CONTEXT: Follow the project's existing architecture, code and AGENTS.md rules.

PROBLEM:
> **[ERROR / BUG / LOG / SCREENSHOT]**

TASK: Investigate the issue systematically.

Reproduce or trace the failure. Inspect relevant code, logs, data and dependencies.
Identify the actual root cause. Explain why it happens. Implement the smallest correct
fix. Test the fix and check for regressions.

RULES: Do not guess or randomly patch code. Do not hide errors, weaken validation, remove
tests, or change unrelated functionality. Preserve existing behavior unless the bug
requires otherwise. If evidence is insufficient, state what is missing.

OUTPUT: Report root cause, fix implemented, files changed, tests performed and any
remaining risk.

---

## 16. Security Audit & Hardening Prompt

You are a senior application security engineer specializing in production web applications.

CONTEXT: Audit the current project using PRD.md, ARCHITECTURE.md, DATABASE.md, API.md and AGENTS.md.

TASK: Perform a security audit and fix vulnerabilities you find.

Check: authentication and authorization · secrets and environment variables · API and
database access · input validation and sanitization · injection and XSS risks · CSRF
where applicable · file uploads · rate limiting and abuse · sensitive data exposure ·
dependencies · error handling and logging · client/server trust boundaries.

RULES: Do not weaken functionality or security controls to hide issues. Do not expose
secrets. Prioritize exploitable and high-impact issues first. Make fixes minimal and
compatible with the existing architecture.

OUTPUT: Report findings by severity, fixes implemented, tests performed, and any risks
that remain.

> **Known backlog to include (PRD §5.2):** SEC-1 CSP missing · SEC-2 default admin
> password fallback · SEC-3 `OTP_HMAC_SECRET` fallback in production · SEC-5 no automated
> dependency audit · SEC-7 thin authorization test coverage · SEC-8 no password reset.

---

## 17. Code Review & Refactoring Prompt

You are a senior software engineer reviewing a production codebase before release.

CONTEXT: Review the current implementation against PRD.md, DESIGN.md, ARCHITECTURE.md,
DATABASE.md, API.md and AGENTS.md.

TASK: Perform a thorough code review for: architecture violations · bugs and incorrect
logic · duplicate or dead code · poor abstractions · overly complex code · inconsistent
patterns · unnecessary dependencies · poor error handling · maintainability issues ·
technical debt · performance concerns.

Fix issues that are clearly justified and safe to change.

RULES: Do not rewrite working code merely for style. Preserve behavior and follow the
existing architecture. Do not introduce unnecessary abstractions or dependencies. Test
important changes.

OUTPUT: Report critical findings, refactoring performed, files changed, tests run and
remaining technical debt.

> **Known debt to review:** `server/index.js` is ~1100 lines (see IMPLEMENTATION-PLAN Phase 8).

---

## 18. Deployment & Production Setup Prompt

You are a senior DevOps engineer experienced in deploying secure production applications.

CONTEXT: Follow ARCHITECTURE.md, API.md, DATABASE.md and AGENTS.md.

TASK: Prepare this application for production deployment.

Configure and verify: production build · hosting/deployment environment · environment
variables and secrets · production database · database migrations · domain and HTTPS
where applicable · CORS and production URLs · build/start commands · error handling ·
required external services · health checks · production configuration.

RULES: Never commit secrets or use development credentials in production. Do not destroy
existing data. Verify the production build before deployment. Follow the architecture's
deployment strategy and flag anything requiring manual approval.

OUTPUT: Deploy or prepare the deployment, verify it, and report configuration, environment
variables required, migration status, deployment URL/status and any remaining manual steps.

**Production env checklist:** `NODE_ENV=production`, `DATABASE_URL`, `ADMIN_EMAIL`,
`ADMIN_PASSWORD`, `OTP_HMAC_SECRET`, `SMTP_*`/`RESEND_API_KEY`, `EMAIL_FROM`,
`GOOGLE_CLIENT_ID` (optional), `PORT`.

---

## 19. Production Monitoring & Maintenance Prompt

You are a senior SRE responsible for keeping production applications reliable and observable.

CONTEXT: Review the deployed application and its ARCHITECTURE.md before making changes.

TASK: Set up practical production monitoring for this application.

Cover where applicable: application errors and exceptions · server/API logs · database
health · uptime and availability · performance · failed external integrations ·
background jobs · resource usage · critical user/business events · alerts for actionable
failures · backups and recovery verification.

RULES: Do not collect unnecessary sensitive user data. Avoid noisy alerts. Never log
secrets, passwords or sensitive tokens. Prefer simple monitoring appropriate for the
project's actual scale.

OUTPUT: Implement or configure the required monitoring and report what is tracked, alert
conditions, backup/recovery status, and remaining observability gaps.

**Watch specifically:** OTP/mail transport failures (fail-closed paths), Google JWKS fetch
failures, DB connection exhaustion (`max: 10`), 429/lockout spikes (possible credential
stuffing), boot failures from missing production secrets.

---

## 20. Final Production Audit Prompt

You are a senior engineering lead responsible for approving an application for production launch.

CONTEXT: Audit the complete project against PRD.md, DESIGN.md, ARCHITECTURE.md,
DATABASE.md, API.md and AGENTS.md.

TASK: Perform a final end-to-end production readiness audit.

Verify: all critical requirements and user journeys · UI/UX consistency · functional
correctness · authentication and authorization · database integrity · API and
integrations · security · tests and regressions · performance · responsive behavior ·
accessibility · error/loading/empty states · environment and deployment configuration ·
monitoring, backups and recovery.

RULES: Do not assume something works because the code exists. Verify it where possible.
Do not make risky changes automatically. Prioritize blockers and high-impact issues.

OUTPUT: Give a launch verdict: **READY**, **READY WITH WARNINGS**, or **NOT READY**.
List findings by severity, required fixes, tests performed, and anything that must be
manually verified before launch.
