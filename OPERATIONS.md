# Clisus Operations Guide

Practical setup and runbook notes for development, company onboarding, email and
production preparation. This guide complements [README.md](README.md), which remains
the quick start.

> **Do not put real passwords, API keys, customer records, supplier contact lists or
> GST documents in this file.** Keep secrets in the local `.env` file or your hosting
> provider's secret manager. Keep company data in the application or another approved,
> access-controlled system.

## 1. Find the right document

| Topic | Source of truth |
|---|---|
| Quick start and app overview | [README.md](README.md) |
| This operator runbook | `OPERATIONS.md` |
| Product scope and decisions | [PRD.md](PRD.md) |
| System design and deployment model | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Database tables, data handling and backups | [DATABASE.md](DATABASE.md) |
| API endpoints and contracts | [API.md](API.md) |
| Example environment variables | [`.env.example`](.env.example) |

If these notes and the running code disagree, verify the code and update the
appropriate source-of-truth document.

## 2. Local setup

From the `clisus-app` directory in PowerShell:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
```

If `.env` already exists, keep it and edit it rather than overwriting it. Set local
PostgreSQL and email settings in `.env`; do not commit it. Start the API and frontend
in separate terminals:

```powershell
node server/index.js
npm run dev
```

The development server uses the Vite proxy to reach the API. The API binds to
`127.0.0.1` by default. Don't expose it to other devices or the internet by changing
`HOST` unless you understand and have configured the network boundary.

## 3. Email: SMTP or Resend

The app uses email for sign-in verification and account notices, including deletion
decisions. Configure **one** delivery method in `.env`.

### SMTP (example: Gmail)

Set `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS`. For Gmail, use a Google App Password,
not the account's normal password; Google requires 2-Step Verification to create one.
Port `465` uses TLS by default:

```dotenv
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=your-mailbox@example.com
SMTP_PASS=your-provider-app-password
EMAIL_FROM=Clisus <your-verified-sender@example.com>
```

Use the sender address allowed by your mail provider. Do not paste credentials into
chat, tickets, source files or this guide.

### Resend

Configure a server-side `RESEND_API_KEY` and an `EMAIL_FROM` address/domain verified
with Resend. If using Resend, remove or comment out the SMTP host/user/password values:
the app prefers SMTP whenever all three are present. Never put the API key in frontend
code.

After changing `.env`, restart the API process. Check the API terminal for errors and
send a test notification/email before onboarding real accounts.

**If you see `email transport not configured`:** the app did not find a complete SMTP
configuration or `RESEND_API_KEY`. For a deletion decision, the email is sent before
the request is changed; if sending fails, the request remains pending and the account
is not deleted. Configure email, restart the API, then retry. OTP sign-in also fails
closed if its email cannot be delivered.

## 4. Admin account and application secrets

- In production, `ADMIN_PASSWORD` is required and must meet the app's password rules:
  at least 10 characters, including an uppercase letter, lowercase letter and digit.
- The first admin account cannot be created without `ADMIN_PASSWORD`. When the
  variable is supplied, the server reapplies it to the designated admin at startup.
  Keep the hosting secret stable unless you intend to rotate that password.
- Set `ADMIN_EMAIL` to a mailbox controlled by the platform operator so admin
  verification emails can be received.
- Production requires `OTP_HMAC_SECRET` (at least 16 characters). Generate a
  high-entropy value and store it as a server secret, not in this file.
- Set `NODE_ENV=production` in production. This enables secure cookies, HSTS and
  mandatory email OTP by default.
- Optional integrations such as Google sign-in and browser push need their own
  server-side configuration; see [`.env.example`](.env.example).

Never copy a production `.env` into a support request or a development machine.
Rotate a secret immediately if it was exposed.

## 5. Supplier and company onboarding

Use the application registration flow for normal onboarding rather than inserting
companies directly into PostgreSQL:

1. The supplier registers with its business details and a controlled contact email.
2. Collect and review the required business verification information. GST certificates
   are accepted as PDF, JPG, PNG or WebP, up to 4 MB.
3. An admin reviews the company and grants or rejects seller verification in the
   Admin panel. Do not promise a verified badge until that review is complete.
4. Confirm the supplier can sign in and access only its own account and listings.

If you later need a bulk import, treat it as a separate migration: validate duplicates
and ownership, try it against a staging/test database first, take a database backup,
and record who approved the import. Do not use manual production SQL as an onboarding
shortcut.

## 6. Product catalogue onboarding

1. A verified seller submits listings through the Seller Hub.
2. Use accurate product names, categories, descriptions, prices and stock counts.
   The server generates product IDs; do not invent IDs or edit rows directly.
3. Product photos support JPG, PNG or WebP, up to five images per listing and 3 MB per
   uploaded image. Photos on approved listings are public; do not upload confidential
   documents or images you lack permission to use.
4. The admin reviews pricing and approves the listing. Only active, approved listings
   appear in the public product feed.
5. Recheck the public listing and price after approval.

Supplier cost and margin data are sensitive. Enter them only in the intended
seller/admin workflows; never include them in public descriptions, screenshots or
shared notes.

## 7. Database, backups and uploaded files

- The application uses PostgreSQL. `DATABASE_URL` must point to the intended database;
  verify the environment before starting the server.
- The schema is in [server/schema.postgres.sql](server/schema.postgres.sql) and is
  applied idempotently at startup. Read [DATABASE.md](DATABASE.md) before any schema
  or data migration.
- Back up production data on a scheduled basis and before migrations. Store backups
  encrypted and outside the source repository; limit access and test restoring them.
  See [DATABASE.md](DATABASE.md), section 9, for the current backup notes.
- GST certificates are private files served only through authenticated/authorized
  endpoints. Product photos are public listing content. Ensure the production storage
  and backup configuration preserves this distinction.
- Use a private database network and TLS in production. Do not expose PostgreSQL
  directly to the public internet.

## 8. Production launch checklist

- [ ] Choose and document the hosting provider, database and recovery owner.
- [ ] Configure production secrets: `DATABASE_URL`, `ADMIN_PASSWORD`,
      `OTP_HMAC_SECRET`, and one working email provider.
- [ ] Set `ADMIN_EMAIL` to a monitored platform mailbox; verify email delivery.
- [ ] In CI or staging with a separate test database, run `npm ci`, `npm run lint`,
      `npm test` and `npm run build`. Never point the test suite at production data.
- [ ] Set `NODE_ENV=production`; put the app behind HTTPS/TLS and the intended proxy.
- [ ] Confirm secure cookies, HSTS and CSP in the deployed browser.
- [ ] Confirm PostgreSQL is private, backups are encrypted, and a restore has been
      tested.
- [ ] Test signup, OTP, supplier verification, product approval, order handling,
      account deletion email and failure cases using test accounts first.
- [ ] Review the privacy policy, access permissions, data retention and incident
      contact before collecting real company data.
- [ ] Remove demo/test records and replace demo copy before public launch.

**Payments are not implemented.** The current order flow does not charge a payment
method or provide escrow. Do not collect payment details or claim escrow protection
until a payment provider, settlement process, refunds and dispute handling have been
selected and implemented.

## 9. Common startup messages

| Message | Meaning / next step |
|---|---|
| `Clisus API on ... (PostgreSQL)` | The API started and is listening. It does not by itself prove the public deployment is ready. |
| `email transport not configured` | Set complete SMTP settings or a Resend key; restart the API. |
| `ADMIN_PASSWORD must ... in production` | Configure a strong `ADMIN_PASSWORD` in the deployment's secret settings, then restart. |
| `OTP_HMAC_SECRET must be set in production` | Configure a high-entropy OTP secret in the deployment's secret settings. |
| Database connection error | Check `DATABASE_URL`, database availability, network access and credentials without printing the URL. |

