/*
 * Clisus API — secure auth & marketplace backend (demo-scale, production-minded).
 *
 * Storage: PostgreSQL (node-postgres `pg` pool). Connection comes from DATABASE_URL
 * (clisus-app/.env); schema lives in server/schema.postgres.sql and is applied idempotently at boot.
 *
 * Security posture:
 *  - Passwords: scrypt (N=2^15, r=8, p=1) w/ 16-byte random salt, constant-time compare. Never stored/logged in plaintext.
 *  - Sessions: 256-bit random tokens, HttpOnly + SameSite=Lax + Secure(in prod) cookies, 7-day expiry, stored hashed (SHA-256) server-side.
 *  - CSRF: double-submit cookie. Every mutating request must send X-CSRF-Token matching the csrf cookie.
 *  - Rate limiting: per-IP sliding window on auth endpoints; per-account lockout after repeated login failures.
 *  - 2-step email OTP: mandatory by default in production; OTP_ENABLED=false
 *    switches it off everywhere (dev default is off), so a password alone
 *    opens the session. Flip the flag back to restore the flow — see .env.example.
 *  - Input validation & parameterized SQL everywhere ($1..$n placeholders).
 *  - Security headers (CSP, HSTS-ready, frame/options guards) + JSON body size cap.
 */
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, types } from "pg";
import { getMailer } from "./email.js";
import { createNotificationService, prefsOut } from "./notifications.js";
import { createPushService } from "./push.js";
import { emitToUser, initRealtime } from "./realtime.js";
import { compareGstDetails, createGstVerificationProvider, isValidGstinFormat, verifyGstin } from "./gst-verification.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* --------------------------------- .env loader ----------------------------- */
// Minimal local .env support (no dependency): DATABASE_URL lives in clisus-app/.env
try {
  const envFile = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
  for (const line of envFile.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#") && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
} catch {
  /* no .env file */
}

const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 8787;
// Loopback only by default: the API is reached through the Vite proxy on the same
// machine, so there is no reason to expose every interface (and no firewall prompt).
// Set HOST=0.0.0.0 explicitly to serve the API to other devices.
const HOST = process.env.HOST || "127.0.0.1";
const IS_PROD = process.env.NODE_ENV === "production";
const ROOT_PUBLIC = path.join(__dirname, "..", "public");
const DATABASE_URL = process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:5432/clisus";

// BIGINT (bigint oid 20) columns — epoch-ms timestamps and paise prices — come back
// as strings by default in node-postgres; all of ours fit safely in a JS number.
types.setTypeParser(20, (v) => Number(v));

const pool = new Pool({ connectionString: DATABASE_URL, max: 10 });

/* ------------------------------ query helpers ------------------------------ */
const q = {
  get: async (sql, ...params) => (await pool.query(sql, params)).rows[0],
  all: async (sql, ...params) => (await pool.query(sql, params)).rows,
  run: async (sql, ...params) => pool.query(sql, params),
};

/* --------------------------------- helpers --------------------------------- */
const now = () => Date.now();

function scryptHash(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 2 ** 15 * 8 * 2 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}
function scryptVerify(password, stored) {
  try {
    const [alg, saltB64, hashB64] = stored.split("$");
    if (alg !== "scrypt") return false;
    const expected = Buffer.from(hashB64, "base64");
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64"), expected.length, {
      N: 2 ** 15, r: 8, p: 1, maxmem: 128 * 2 ** 15 * 8 * 2,
    });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const id = () => crypto.randomUUID();

const PASSWORD_MIN = 10;
function passwordProblems(pw) {
  const probs = [];
  if (typeof pw !== "string" || pw.length < PASSWORD_MIN) probs.push(`at least ${PASSWORD_MIN} characters`);
  if (!/[a-z]/.test(pw || "")) probs.push("a lowercase letter");
  if (!/[A-Z]/.test(pw || "")) probs.push("an uppercase letter");
  if (!/[0-9]/.test(pw || "")) probs.push("a digit");
  return probs;
}
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/* ------------------------------ email (OTP) ------------------------------- */
// One-time codes for mandatory 2-step verification. Delivery lives in the
// reusable mailer (server/email.js): SMTP_* env config with a Resend fallback.
// The plaintext OTP is never stored, logged, or returned to a client —
// PostgreSQL only ever holds a keyed HMAC of it (otp_challenges.code_hmac).
const OTP_TTL_MS = 5 * 60 * 1000; // five minutes
const OTP_MAX_ATTEMPTS = 5; // wrong guesses allowed per challenge
const OTP_RESEND_WINDOW_MS = 15 * 60 * 1000; // per-account resend accounting window
const OTP_CLEANUP_AGE_MS = 24 * 60 * 60 * 1000; // purge challenge rows older than a day

// Numeric knobs are read per-request so tests (and ops) can tune them without a restart.
const envInt = (name, dflt) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= 0 ? v : dflt;
};
const otpResendCooldownMs = () => envInt("OTP_RESEND_COOLDOWN_MS", 60_000);
const otpResendAccountMax = () => envInt("OTP_RESEND_ACCOUNT_MAX", 5);

// Master switch for the whole email-OTP flow (login, registration, resend,
// 2FA setup). Read per-request like the knobs above: OTP_ENABLED=1|true forces
// it on, 0|false forces it off, unset means "on in production, off in dev/test".
// With the flow off, passwords alone decide access — no code is issued, sent
// or verifiable, and the MFA endpoints refuse outright.
const envBool = (name, dflt) => {
  const v = process.env[name];
  if (v === undefined || String(v).trim() === "") return dflt;
  return /^(1|true|yes|on)$/i.test(String(v).trim());
};
const otpEnabled = () => envBool("OTP_ENABLED", IS_PROD);

const genOtp = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

// Keyed HMAC secret for OTP hashes — a dedicated server-side secret from the
// environment, unrelated to passwords or session signing. Production refuses
// to boot without it; dev/test fall back to an ephemeral key (codes then die
// with the process, which is harmless: an OTP is useless without the server).
const OTP_HMAC_SECRET = (() => {
  const s = process.env.OTP_HMAC_SECRET;
  if (s && s.length >= 16) return s;
  if (IS_PROD) {
    throw new Error("OTP_HMAC_SECRET must be set in production (>=16 random chars, see .env.example)");
  }
  console.warn("[otp] OTP_HMAC_SECRET not set — using an ephemeral dev secret (issued codes won't survive a restart)");
  return crypto.randomBytes(32).toString("hex");
})();

const otpHmac = (code, purpose) =>
  crypto.createHmac("sha256", OTP_HMAC_SECRET).update(`${purpose}:${code}`).digest("hex");

// Constant-time comparison of the stored HMAC against the candidate code.
function otpMatches(code, storedHmac, purpose) {
  if (!storedHmac || typeof code !== "string" || !/^[0-9]{6}$/.test(code)) return false;
  const a = Buffer.from(String(storedHmac), "utf8");
  const b = Buffer.from(otpHmac(code, purpose), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isChallengeId = (v) => typeof v === "string" && UUID_RE.test(v);

/**
 * Issue a fresh OTP challenge for a company.
 *  - voids any outstanding challenge for the same account+purpose,
 *  - stores only the keyed HMAC of the code (never the code itself),
 *  - commits before emailing, then voids the new challenge again if delivery
 *    fails — so a valid password alone can never produce a verifiable challenge.
 * @returns {{ challengeId: string, resendAfter: number }}
 */
async function issueOtp(company, purpose = "login") {
  const code = genOtp();
  const challengeId = id();
  const t = now();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "UPDATE otp_challenges SET invalidated_at = $1 WHERE company_id = $2 AND purpose = $3 AND consumed_at IS NULL AND invalidated_at IS NULL",
      [t, company.id, purpose]
    );
    await client.query(
      `INSERT INTO otp_challenges (id, company_id, purpose, code_hmac, expires_at, failed_attempts, created_at)
       VALUES ($1,$2,$3,$4,$5,0,$6)`,
      [challengeId, company.id, purpose, otpHmac(code, purpose), t + OTP_TTL_MS, t]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  try {
    await getMailer().sendVerificationEmail({ to: company.email, code });
  } catch (err) {
    // Delivery failed → void the challenge. The caller must NOT authenticate.
    await q
      .run("UPDATE otp_challenges SET invalidated_at = $1 WHERE id = $2 AND consumed_at IS NULL", now(), challengeId)
      .catch((e) => console.error("otp: failed to invalidate challenge:", e.message));
    throw err;
  } finally {
    // Safe cleanup of stale challenge rows (expired ones are unusable anyway).
    q.run("DELETE FROM otp_challenges WHERE created_at < $1", t - OTP_CLEANUP_AGE_MS).catch(() => {});
  }

  return { challengeId, resendAfter: otpResendCooldownMs() };
}

/**
 * Verify one challenge inside an open transaction (caller holds the row lock
 * via SELECT … FOR UPDATE, which serialises concurrent verification attempts).
 * Commits its own failed-attempt writes; returns { ok } or { status, error }.
 * The plaintext code never leaves this function.
 */
async function verifyOtpRow(client, ch, code, purpose) {
  if (!ch || ch.purpose !== purpose) {
    return { status: 400, error: "Verification session not found — sign in again" };
  }
  if (ch.consumed_at) {
    return { status: 400, error: "That code has already been used — request a new one" };
  }
  if (ch.invalidated_at) {
    return { status: 400, error: "That code is no longer valid — request a new one" };
  }
  if (ch.expires_at < now()) {
    return { status: 400, error: "That code has expired — request a new one" };
  }
  if (ch.failed_attempts >= OTP_MAX_ATTEMPTS) {
    return { status: 429, error: "Too many incorrect codes — request a new one" };
  }

  if (!otpMatches(code, ch.code_hmac, purpose)) {
    const attempts = ch.failed_attempts + 1;
    const exhausted = attempts >= OTP_MAX_ATTEMPTS;
    await client.query(
      `UPDATE otp_challenges SET failed_attempts = $1,
         invalidated_at = CASE WHEN $2::boolean THEN $3::bigint ELSE invalidated_at END
       WHERE id = $4`,
      [attempts, exhausted, exhausted ? now() : 0, ch.id]
    );
    const left = OTP_MAX_ATTEMPTS - attempts;
    return exhausted
      ? { status: 429, error: "Too many incorrect codes — request a new one" }
      : { status: 401, error: `Incorrect code. ${left} attempt${left === 1 ? "" : "s"} left.` };
  }

  // Single-use + atomic: only one concurrent request can flip consumed_at.
  const r = await client.query(
    "UPDATE otp_challenges SET consumed_at = $1 WHERE id = $2 AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > $1",
    [now(), ch.id]
  );
  if (r.rowCount !== 1) {
    return { status: 400, error: "That code has already been used — request a new one" };
  }
  return { ok: true, companyId: ch.company_id };
}

const maskEmail = (e) => {
  const [user, domain] = String(e || "").split("@");
  if (!user || !domain) return "your email";
  return `${user.slice(0, 2)}${"•".repeat(Math.max(1, user.length - 2))}@${domain}`;
};

/* ------------------------------ admin bootstrap ---------------------------- */
// One designated admin account, seeded on boot. Credentials can be overridden
// with ADMIN_EMAIL / ADMIN_PASSWORD env vars before first start.
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "admin@clisus.com").toLowerCase();
export function resolveAdminPassword(isProduction, configuredPassword) {
  const hasPassword = typeof configuredPassword === "string" && configuredPassword.trim().length > 0;
  if (isProduction && (!hasPassword || passwordProblems(configuredPassword).length > 0)) {
    throw new Error("ADMIN_PASSWORD must meet the account password requirements in production");
  }
  return hasPassword ? configuredPassword : null;
}
const ADMIN_PASSWORD = resolveAdminPassword(IS_PROD, process.env.ADMIN_PASSWORD);
async function seedAdmin() {
  const existing = await q.get("SELECT id, role FROM companies WHERE email = $1", ADMIN_EMAIL);
  if (!existing) {
    if (!ADMIN_PASSWORD) {
      throw new Error("ADMIN_PASSWORD must be set before the first admin account is created");
    }
    await q.run(
      `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
       VALUES ($1,$2,$3,$4,1,'admin',1,$5)`,
      id(), "Clisus Admin", ADMIN_EMAIL, scryptHash(ADMIN_PASSWORD), now()
    );
    console.log(`Seeded admin account: ${ADMIN_EMAIL}`);
  } else {
    if (existing.role !== "admin") {
      await q.run("UPDATE companies SET role = 'admin', verified = 1 WHERE id = $1", existing.id);
      console.log(`Elevated designated account to admin: ${ADMIN_EMAIL}`);
    }
    // When ADMIN_PASSWORD is explicitly present in the environment it is the
    // source of truth, so the credential can be rotated without touching the DB.
    // (Never logged — only the fact that it was applied.)
    if (ADMIN_PASSWORD) {
      await q.run("UPDATE companies SET password_hash = $1 WHERE id = $2", scryptHash(ADMIN_PASSWORD), existing.id);
      console.log(`Applied ADMIN_PASSWORD from environment to ${ADMIN_EMAIL}`);
    }
  }
}

/* --------------------------------- app setup -------------------------------- */
const app = express();

// Browser push is optional: without VAPID keys it is simply disabled and the
// in-app bell + socket keep working (see .env.example).
const pushService = createPushService({
  pool,
  now: () => Date.now(),
  id: () => crypto.randomUUID(),
  publicKey: process.env.VAPID_PUBLIC_KEY || null,
  privateKey: process.env.VAPID_PRIVATE_KEY || null,
  log: console,
});

const notificationService = createNotificationService({
  pool,
  now: () => Date.now(),
  id: () => crypto.randomUUID(),
  emit: (userId, payload) => {
    emitToUser(userId, "notification:new", payload);
  },
  // The row is already committed at this point; queueing the push into the
  // outbox is what makes delivery survive a restart.
  onPersisted: ({ userId, row }) => pushService.enqueue(pool, row.id, userId),
  log: console,
});

const adminNotificationIds = async () => {
  const rows = await q.all("SELECT id FROM companies WHERE role = 'admin'");
  return rows.map((row) => row.id);
};

const emitNotification = async (recipientIds, notification, options = {}) => {
  const payload = {
    ...notification,
    read: false,
    createdAt: now(),
    ...options,
  };
  const inserted = await notificationService.notify(recipientIds, payload);
  for (const row of inserted) {
    if (row && row.user_id) {
      emitToUser(row.user_id, "notification:new", {
        ...payload,
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        entityType: row.entity_type,
        entityId: row.entity_id,
        companyId: row.company_id,
        read: false,
        createdAt: row.created_at,
      });
    }
  }
  return inserted;
};

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((req, res, next) => {
  // security headers
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "connect-src 'self' https://accounts.google.com https://www.googleapis.com wss:",
    "font-src 'self' https://fonts.gstatic.com data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'self' https://accounts.google.com",
    "img-src 'self' data: blob: https:",
    "object-src 'none'",
    "script-src 'self' https://accounts.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "worker-src 'self'",
  ];
  if (IS_PROD) directives.push("upgrade-insecure-requests");
  res.setHeader("Content-Security-Policy", directives.join("; "));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (IS_PROD) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});
// File uploads (product photos, GST certificates) arrive base64-encoded in
// JSON, so only those routes get a large body cap — every other endpoint
// stays tightly limited at 32 kb.
const BIG_BODY_ROUTE = /^\/(api\/my\/products(\/|$)|api\/auth\/register$|api\/account\/profile$)/;
app.use((req, res, next) =>
  express.json({ limit: BIG_BODY_ROUTE.test(req.path) ? "24mb" : "32kb" })(req, res, next)
);

// In-memory sliding-window rate limiters (per IP). Caps are read per request
// via env so they can be tuned without a restart: RATE_LOGIN_MAX,
// RATE_OTP_VERIFY_MAX, RATE_OTP_RESEND_MAX, RATE_AUTH_MAX.
const WINDOW_MS = 15 * 60 * 1000;
const ipHits = new Map();

function slidingAllow(key, max, windowMs) {
  const t = now();
  const hits = (ipHits.get(key) || []).filter((x) => t - x < windowMs);
  if (hits.length >= max) {
    ipHits.set(key, hits);
    return false;
  }
  hits.push(t);
  ipHits.set(key, hits);
  return true;
}

const limitByIp = (name, maxFn, windowMs = WINDOW_MS) => (req, res, next) => {
  if (!slidingAllow(`${name}:${req.ip || "unknown"}`, maxFn(), windowMs)) {
    return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
  }
  next();
};

// generic auth limiter (register, Google sign-in …)
const rateLimit = limitByIp("auth", () => envInt("RATE_AUTH_MAX", 30));
// dedicated limits required for the OTP flow
const loginLimiter = limitByIp("login", () => envInt("RATE_LOGIN_MAX", 20), 5 * 60 * 1000);
const otpVerifyLimiter = limitByIp("otpverify", () => envInt("RATE_OTP_VERIFY_MAX", 20), 5 * 60 * 1000);
const otpResendLimiter = limitByIp("otpresend", () => envInt("RATE_OTP_RESEND_MAX", 10));

// Test helper: clear sliding counters between test cases.
export function resetRateLimits() {
  ipHits.clear();
}

/* ------------------------------- CSRF middleware ---------------------------- */
app.use((req, res, next) => {
  const cookieHeader = req.headers.cookie || "";
  const cookies = Object.fromEntries(
    cookieHeader.split(";").map((c) => {
      const i = c.indexOf("=");
      return [c.slice(0, i).trim(), decodeURIComponent(c.slice(i + 1).trim())];
    })
  );
  req.cookies = cookies;

  if (!req.cookies.csrf) {
    const token = crypto.randomBytes(24).toString("base64url");
    res.setHeader("Set-Cookie", `csrf=${token}; Path=/; SameSite=Lax${IS_PROD ? "; Secure" : ""}`);
    req.cookies.csrf = token;
  }
  req.csrfToken = req.cookies.csrf;
  next();
});
function requireCsrf(req, res, next) {
  const header = req.headers["x-csrf-token"];
  if (!header || header !== req.csrfToken) {
    return res.status(403).json({ error: "Invalid or missing CSRF token" });
  }
  next();
}

/* ------------------------------- session helpers ---------------------------- */
const SESSION_TTL = 7 * 24 * 3600 * 1000;

// Cookies accumulate on one response (session + csrf), so append, never clobber.
function appendSetCookie(res, cookie) {
  const prev = res.getHeader("Set-Cookie");
  const list = prev === undefined ? [] : Array.isArray(prev) ? [...prev] : [prev];
  list.push(cookie);
  res.setHeader("Set-Cookie", list);
}

async function createSession(res, companyId) {
  const token = crypto.randomBytes(32).toString("base64url");
  await q.run(
    "INSERT INTO sessions (token_hash, company_id, expires_at, created_at) VALUES ($1,$2,$3,$4)",
    sha256(token), companyId, now() + SESSION_TTL, now()
  );
  // opportunistic cleanup of expired sessions
  await q.run("DELETE FROM sessions WHERE expires_at < $1", now());
  appendSetCookie(
    res,
    `clisus_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}${IS_PROD ? "; Secure" : ""}`
  );
}

/**
 * Session fixation defence: drop whatever session cookie the caller already
 * had, issue a brand-new server-side session, and rotate the CSRF token too.
 * Called after OTP verification succeeds, or — with the OTP flow switched
 * off — after the password check that replaces it.
 */
async function rotateSession(req, res, companyId) {
  const old = req.cookies?.clisus_session;
  if (old) await q.run("DELETE FROM sessions WHERE token_hash = $1", sha256(old));
  const token = crypto.randomBytes(32).toString("base64url");
  await q.run(
    "INSERT INTO sessions (token_hash, company_id, expires_at, created_at) VALUES ($1,$2,$3,$4)",
    sha256(token), companyId, now() + SESSION_TTL, now()
  );
  await q.run("DELETE FROM sessions WHERE expires_at < $1", now());
  appendSetCookie(
    res,
    `clisus_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL / 1000}${IS_PROD ? "; Secure" : ""}`
  );
  // rotate the double-submit CSRF token alongside the session id
  const csrf = crypto.randomBytes(24).toString("base64url");
  appendSetCookie(res, `csrf=${csrf}; Path=/; SameSite=Lax${IS_PROD ? "; Secure" : ""}`);
}

async function destroySession(req, res) {
  const token = req.cookies.clisus_session;
  if (token) await q.run("DELETE FROM sessions WHERE token_hash = $1", sha256(token));
  appendSetCookie(res, "clisus_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
}
async function currentCompany(req) {
  const token = req.cookies.clisus_session;
  if (!token) return null;
  const row = await q.get(
    `SELECT c.* FROM sessions s JOIN companies c ON c.id = s.company_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    sha256(token), now()
  );
  return row || null;
}

/* ------------------------------ validation helpers -------------------------- */
const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/* ---------------------------------- routes ---------------------------------- */
app.post("/api/auth/register", rateLimit, requireCsrf, async (req, res) => {
  const b = req.body || {};
  const name = str(b.name, 120);
  const email = str(b.email, 254).toLowerCase();
  const password = typeof b.password === "string" ? b.password : "";
  const gstin = str(b.gstin, 15).toUpperCase() || null;
  const gstLegalName = str(b.gstLegalName, 200) || null;
  const gstTradeName = str(b.gstTradeName, 200) || null;
  const gstAddress = str(b.gstAddress, 1000) || null;
  const phone = str(b.phone, 20) || null;
  const city = str(b.city, 80) || null;
  const sector = str(b.sector, 80) || null;
  const about = str(b.about, 1000) || null;
  const role = b.kind === "buyer" ? "buyer" : "company";

  if (!name) return res.status(400).json({ error: "Company name is required" });
  if (role === "company" && gstin && !isValidGstinFormat(gstin)) {
    return res.status(400).json({ error: "Enter a GSTIN in the valid format" });
  }
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Enter a valid business email" });
  const probs = passwordProblems(password);
  if (probs.length) return res.status(400).json({ error: "Password needs " + probs.join(", ") });

  if (await q.get("SELECT 1 FROM companies WHERE email = $1", email)) {
    return res.status(409).json({ error: "An account with this email already exists" });
  }

  let gstCertificate = null;
  if (role === "company") {
    const gst = await prepareGstCertificate(req.body?.gstCertificate);
    if (gst.error) return res.status(400).json({ error: gst.error });
    if (!gst.value) return res.status(400).json({ error: "GST certificate is required to register a company" });
    gstCertificate = gst.value;
  }

  const otpOn = otpEnabled();
  const cid = id();
  const row = await q.get(
    `INSERT INTO companies
       (id, name, email, password_hash, gstin, gst_legal_name, gst_trade_name, gst_address,
        phone, city, sector, about, role, two_fa_enabled, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    cid, name, email, scryptHash(password), role === "company" ? gstin : null,
    role === "company" ? gstLegalName : null, role === "company" ? gstTradeName : null,
    role === "company" ? gstAddress : null, phone, city, sector, about, role, otpOn ? 1 : 0, now()
  );
  const gstMeta = gstCertificate ? await storeGstCertificate(cid, gstCertificate) : null;
  if (gstMeta) {
    await q.run("UPDATE companies SET gst_certificate = $1, gst_document_status = 'uploaded' WHERE id = $2", gstMeta, cid);
    await writeGstAudit({ companyId: cid, actorId: cid, eventType: "certificate_uploaded", status: "uploaded" });
  }
  row.gst_certificate = gstMeta;
  row.gst_document_status = gstMeta ? "uploaded" : "missing";

  if (role === "company") {
    await notifyAdmins({
      type: "company_registration",
      title: `New company: ${row.name}`,
      body: `${row.name} registered and is waiting for approval.`,
      entityType: "company",
      entityId: row.id,
      companyId: row.id,
      dedupeKey: `company_registration:${row.id}`,
    });
  }

  // OTP flow switched off → activate and sign in immediately.
  if (!otpOn) {
    await createSession(res, row.id);
    return res.status(201).json({ company: publicCompany(row) });
  }

  // 2-step verification is mandatory: no session until the emailed code is confirmed.
  try {
    const challenge = await issueOtp(row, "login");
    res.status(201).json({
      requiresOtp: true,
      challengeId: challenge.challengeId,
      maskedEmail: maskEmail(row.email),
      resendAfter: challenge.resendAfter,
    });
  } catch (e) {
    console.error("OTP send failed:", e.message);
    return res.status(500).json({
      error:
        "Account created, but the verification email could not be sent. Sign in with your password to request a new code.",
    });
  }
});

app.post("/api/auth/login", loginLimiter, requireCsrf, async (req, res) => {
  const b = req.body || {};
  const email = str(b.email, 254).toLowerCase();
  const password = typeof b.password === "string" ? b.password : "";

  const company = await q.get("SELECT * FROM companies WHERE email = $1", email);
  if (!company) {
    return res.status(401).json({ error: "Incorrect email or password" });
  }
  if (company.locked_until > now()) {
    const mins = Math.ceil((company.locked_until - now()) / 60000);
    return res.status(429).json({ error: `Account temporarily locked. Try again in ${mins} min.` });
  }
  if (!scryptVerify(password, company.password_hash)) {
    const fails = company.failed_logins + 1;
    const lock = fails >= 5 ? now() + 15 * 60 * 1000 : 0;
    await q.run("UPDATE companies SET failed_logins = $1, locked_until = $2 WHERE id = $3", fails, lock, company.id);
    return res.status(401).json({ error: "Incorrect email or password" });
  }
  if (company.suspended) {
    return res.status(403).json({ error: "This account has been suspended. Contact support." });
  }
  await q.run("UPDATE companies SET failed_logins = 0, locked_until = 0 WHERE id = $1", company.id);

  // OTP flow switched off: the verified password alone opens the session.
  if (!otpEnabled()) {
    await rotateSession(req, res, company.id);
    return res.json({ company: publicCompany(company) });
  }

  // MANDATORY 2-step verification: a correct password alone NEVER creates a
  // session. It only issues an emailed OTP challenge; the session cookie is
  // issued by /api/auth/mfa/verify after the code is confirmed.
  try {
    const challenge = await issueOtp(company, "login");
    return res.json({
      requiresOtp: true,
      challengeId: challenge.challengeId,
      maskedEmail: maskEmail(company.email),
      resendAfter: challenge.resendAfter,
    });
  } catch (e) {
    console.error("OTP send failed:", e.message);
    return res.status(500).json({ error: "Could not send the verification email. Try again shortly." });
  }
});

/* ------------------------- OTP verification (MFA) -------------------------- */
// Verifies the emailed code against a challenge id. The session cookie is
// created (with a rotated session id + CSRF token) ONLY on success.
app.post("/api/auth/mfa/verify", otpVerifyLimiter, requireCsrf, async (req, res) => {
  if (!otpEnabled()) {
    return res.status(400).json({ error: "Two-step verification is turned off — sign in with your password" });
  }
  const b = req.body || {};
  const challengeId = typeof b.challengeId === "string" ? b.challengeId.trim() : "";
  const code = str(b.code, 12);

  if (!isChallengeId(challengeId)) {
    return res.status(400).json({ error: "Invalid verification request — sign in again" });
  }
  if (!/^[0-9]{6}$/.test(code)) {
    return res.status(400).json({ error: "Enter the 6-digit code from your email" });
  }

  // Atomic verify: SELECT … FOR UPDATE serialises concurrent attempts, so one
  // OTP can never be consumed twice (single-use enforced in SQL as well).
  const client = await pool.connect();
  let status = 200;
  let body = null;
  let verifiedCompanyId = null;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM otp_challenges WHERE id = $1 FOR UPDATE", [challengeId]);
    const result = await verifyOtpRow(client, rows[0], code, "login");
    if (result.ok) {
      verifiedCompanyId = result.companyId;
    } else {
      status = result.status;
      body = { error: result.error };
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("OTP verify failed:", err.message);
    return res.status(500).json({ error: "Something went wrong. Try again." });
  } finally {
    client.release();
  }

  if (status !== 200) return res.status(status).json(body);
  if (!verifiedCompanyId) return res.status(500).json({ error: "Something went wrong. Try again." });

  const company = await q.get("SELECT * FROM companies WHERE id = $1", verifiedCompanyId);
  if (!company) return res.status(401).json({ error: "Sign in again" });
  if (company.suspended || company.locked_until > now()) {
    return res.status(403).json({ error: "This account is unavailable. Contact support." });
  }

  // Success: rotate the session id (drop any pre-existing session) and the
  // CSRF token, then mark the account's OTPs clean.
  // The emailed code proved control of the address, so remember that when a
  // Google identity later offers to link to it.
  await q.run("UPDATE companies SET failed_logins = 0, locked_until = 0, email_verified = 1 WHERE id = $1", company.id);
  await rotateSession(req, res, company.id);
  res.json({ company: publicCompany(company) });
});

/* ------------------------------ OTP resend -------------------------------- */
// Issues a fresh challenge for an existing one: 60s per-account cooldown,
// per-account issue cap, and a per-IP sliding limit. Always invalidates the
// previous challenge (inside issueOtp) before the new code goes out.
app.post("/api/auth/otp/resend", otpResendLimiter, requireCsrf, async (req, res) => {
  if (!otpEnabled()) {
    return res.status(400).json({ error: "Two-step verification is turned off — sign in with your password" });
  }
  const challengeId = typeof req.body?.challengeId === "string" ? req.body.challengeId.trim() : "";
  if (!isChallengeId(challengeId)) {
    return res.status(400).json({ error: "Verification session expired — sign in again" });
  }
  const existing = await q.get("SELECT * FROM otp_challenges WHERE id = $1", challengeId);
  if (!existing || existing.purpose !== "login") {
    // opaque, unguessable id → no account-enumeration concern; keep it generic
    return res.status(400).json({ error: "Verification session expired — sign in again" });
  }

  const t = now();
  const latest = await q.get(
    "SELECT created_at FROM otp_challenges WHERE company_id = $1 AND purpose = 'login' ORDER BY created_at DESC LIMIT 1",
    existing.company_id
  );
  const cooldown = otpResendCooldownMs();
  if (latest && t - latest.created_at < cooldown) {
    const wait = Math.ceil((cooldown - (t - latest.created_at)) / 1000);
    return res.status(429).json({ error: `Please wait ${wait} second${wait === 1 ? "" : "s"} before requesting another code.` });
  }
  const recent = await q.get(
    "SELECT COUNT(*)::int AS n FROM otp_challenges WHERE company_id = $1 AND purpose = 'login' AND created_at > $2",
    existing.company_id, t - OTP_RESEND_WINDOW_MS
  );
  if (recent.n >= otpResendAccountMax()) {
    return res.status(429).json({ error: "Too many codes requested for this account. Try again later." });
  }

  const company = await q.get("SELECT * FROM companies WHERE id = $1", existing.company_id);
  if (!company) return res.status(400).json({ error: "Verification session expired — sign in again" });
  if (company.suspended) return res.status(403).json({ error: "This account is unavailable. Contact support." });
  if (company.locked_until > t) {
    const mins = Math.ceil((company.locked_until - t) / 60000);
    return res.status(429).json({ error: `Too many attempts. Try again in ${mins} min.` });
  }

  try {
    const issued = await issueOtp(company, "login");
    return res.json({
      ok: true,
      challengeId: issued.challengeId, // the old challenge is now void — use this one
      maskedEmail: maskEmail(company.email),
      resendAfter: issued.resendAfter,
    });
  } catch (e) {
    console.error("OTP send failed:", e.message);
    return res.status(500).json({ error: "Could not send the email. Try again shortly." });
  }
});

/* --------------------- account: 2-step verification setup ------------------ */
app.post("/api/account/2fa/enable", requireAuth, requireCsrf, async (req, res) => {
  if (!otpEnabled()) {
    return res.status(400).json({ error: "Two-step verification is turned off for now — nothing to set up" });
  }
  if (req.company.two_fa_enabled) return res.json({ ok: true, already: true });
  try {
    const challenge = await issueOtp(req.company, "enable");
    return res.json({
      ok: true,
      challengeId: challenge.challengeId,
      maskedEmail: maskEmail(req.company.email),
      resendAfter: challenge.resendAfter,
    });
  } catch (e) {
    console.error("OTP send failed:", e.message);
    return res.status(500).json({ error: "Could not send the verification email. Try again shortly." });
  }
});

app.post("/api/account/2fa/confirm", requireAuth, requireCsrf, async (req, res) => {
  if (!otpEnabled()) {
    return res.status(400).json({ error: "Two-step verification is turned off for now" });
  }
  const code = str(req.body?.code, 12);
  const challengeId = typeof req.body?.challengeId === "string" ? req.body.challengeId.trim() : "";
  if (!/^[0-9]{6}$/.test(code)) {
    return res.status(400).json({ error: "Enter the 6-digit code from your email" });
  }

  // Look up this account's latest 'enable' challenge (optionally by id), always
  // scoped to the session's own company — a client-supplied id can't cross accounts.
  const ch =
    isChallengeId(challengeId)
      ? await q.get("SELECT * FROM otp_challenges WHERE id = $1 AND company_id = $2", challengeId, req.company.id)
      : await q.get(
          "SELECT * FROM otp_challenges WHERE company_id = $1 AND purpose = 'enable' ORDER BY created_at DESC LIMIT 1",
          req.company.id
        );
  if (!ch) return res.status(400).json({ error: "Start the setup again" });

  const client = await pool.connect();
  let status = 200;
  let body = null;
  let verified = false;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM otp_challenges WHERE id = $1 FOR UPDATE", [ch.id]);
    const result = await verifyOtpRow(client, rows[0], code, "enable");
    if (result.ok) verified = true;
    else {
      status = result.status;
      body = { error: result.error };
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("OTP verify failed:", err.message);
    return res.status(500).json({ error: "Something went wrong. Try again." });
  } finally {
    client.release();
  }

  if (status !== 200) return res.status(status).json(body);
  if (!verified) return res.status(500).json({ error: "Something went wrong. Try again." });

  await q.run(
    "UPDATE companies SET two_fa_enabled = 1, otp_hash = NULL, otp_purpose = NULL, otp_expires_at = 0, otp_attempts = 0 WHERE id = $1",
    req.company.id
  );
  res.json({ ok: true, twoFaEnabled: true });
});

app.post("/api/account/2fa/disable", requireAuth, requireCsrf, async (req, res) => {
  const c = await q.get("SELECT * FROM companies WHERE id = $1", req.company.id);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  // Google-linked accounts have no local password — the live session is the proof.
  if (!c.google_sub && !scryptVerify(password, c.password_hash)) {
    return res.status(401).json({ error: "Incorrect password" });
  }
  await q.run(
    "UPDATE companies SET two_fa_enabled = 0, otp_hash = NULL, otp_purpose = NULL, otp_expires_at = 0, otp_attempts = 0 WHERE id = $1",
    c.id
  );
  res.json({ ok: true, twoFaEnabled: false });
});

app.post("/api/auth/logout", requireCsrf, async (req, res) => {
  await destroySession(req, res);
  res.json({ ok: true });
});

app.get("/api/auth/me", async (req, res) => {
  const c = await currentCompany(req);
  // otpEnabled tells the UI when to hide code-entry copy (e.g. the register
  // footer promising an emailed code) — it never changes what's enforced.
  res.json({ company: c ? publicCompany(c) : null, otpEnabled: otpEnabled() });
});

async function writeAvatar(companyId, avatar) {
  if (!avatar || typeof avatar !== "string") return { url: null, deleted: true };
  const match = avatar.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return { error: "Avatar must be a JPG, PNG or WebP image" };
  const buf = Buffer.from(match[2], "base64");
  if (buf.length === 0) return { error: "Avatar is empty or unreadable" };
  if (buf.length > 2 * 1024 * 1024) return { error: "Avatar must be 2 MB or smaller" };
  // Re-sniff the bytes and take the extension from them: a renamed or
  // mislabeled payload is not a photo.
  const sniffed = sniffImage(buf);
  if (!sniffed) return { error: "Avatar must be a JPG, PNG or WebP image" };
  const ext = sniffed.ext;
  const dir = path.join(UPLOADS_DIR, "avatars", companyId);
  // One photo per account: replace the folder instead of accumulating files.
  await fs.promises.rm(dir, { recursive: true, force: true });
  await fs.promises.mkdir(dir, { recursive: true });
  const file = `${Date.now()}.${ext}`;
  await fs.promises.writeFile(path.join(dir, file), buf);
  return { url: `/api/uploads/avatars/${companyId}/${file}`, deleted: false };
}

app.put("/api/account/profile", requireAuth, requireCsrf, async (req, res) => {
  const body = req.body || {};
  const updates = {};
  const gstChangedFields = [];
  if (body.name !== undefined) {
    const name = str(body.name, 120);
    if (!name || name.length < 2) return res.status(400).json({ error: "Name must be at least 2 characters" });
    updates.name = name;
  }
  if (body.phone !== undefined) {
    const phone = str(body.phone, 20);
    if (phone && !/^\+?[0-9\s()\-]{8,20}$/.test(phone)) {
      return res.status(400).json({ error: "Phone number is invalid" });
    }
    updates.phone = phone || null;
  }
  if (body.city !== undefined) updates.city = str(body.city, 80) || null;
  if (body.sector !== undefined) updates.sector = str(body.sector, 80) || null;
  if (body.about !== undefined) updates.about = str(body.about, 1000) || null;
  if (req.company.role === "company") {
    const gstFields = [
      ["gstin", "gstin", (value) => str(value, 15).toUpperCase() || null],
      ["gstLegalName", "gst_legal_name", (value) => str(value, 200) || null],
      ["gstTradeName", "gst_trade_name", (value) => str(value, 200) || null],
      ["gstAddress", "gst_address", (value) => str(value, 1000) || null],
    ];
    for (const [bodyKey, column, normalize] of gstFields) {
      if (body[bodyKey] === undefined) continue;
      const value = normalize(body[bodyKey]);
      if (column === "gstin" && value && !isValidGstinFormat(value)) {
        return res.status(400).json({ error: "Enter a GSTIN in the valid format" });
      }
      if ((req.company[column] || null) !== value) {
        updates[column] = value;
        gstChangedFields.push(bodyKey);
      }
    }
    if (body.name !== undefined && !req.company.gst_legal_name && !body.gstLegalName &&
        str(body.name, 120) !== req.company.name) {
      gstChangedFields.push("name");
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, "avatar")) {
    if (body.avatar == null || body.avatar === "" || body.avatar === false) {
      const dir = path.join(UPLOADS_DIR, "avatars", req.company.id);
      await fs.promises.rm(dir, { recursive: true, force: true });
      updates.avatar_url = null;
    } else {
      const saved = await writeAvatar(req.company.id, body.avatar);
      if (saved.error) return res.status(400).json({ error: saved.error });
      updates.avatar_url = saved.url;
    }
  }
  const set = Object.keys(updates);
  if (!set.length) return res.json({ ok: true, company: publicCompany(req.company) });
  const fields = set.map((key, idx) => `${key} = $${idx + 1}`).join(", ");
  const values = set.map((key) => updates[key]);
  // The id follows the dynamic field placeholders — binding it as $1 would
  // collide with the first SET column and make every save fail.
  const invalidateGst = req.company.role === "company" && gstChangedFields.length > 0;
  const invalidation = invalidateGst
    ? `, verified = 0, company_approval_status = 'pending',
         company_approval_reason = 'GST details changed; re-verification required',
         company_approved_at = NULL, company_approved_by = NULL,
         gst_document_status = CASE WHEN gst_certificate IS NULL THEN 'missing' ELSE 'uploaded' END,
         gst_verification_status = 'pending', gst_verification_method = NULL,
         gst_registration_status = NULL, gst_official_details = NULL, gst_match_results = NULL,
         gst_verified_at = NULL, gst_verified_by = NULL, gst_verification_notes = NULL,
         gst_rejection_reason = NULL`
    : "";
  await q.run(`UPDATE companies SET ${fields}${invalidation} WHERE id = $${set.length + 1}`, ...values, req.company.id);
  if (invalidateGst) {
    await writeGstAudit({
      companyId: req.company.id,
      actorId: req.company.id,
      eventType: "gst_details_changed",
      status: "pending",
      notes: `Changed fields: ${gstChangedFields.join(", ")}`,
    });
  }
  const row = await q.get("SELECT * FROM companies WHERE id = $1", req.company.id);
  res.json({ ok: true, company: publicCompany(row) });
});

app.post("/api/account/password", requireAuth, requireCsrf, async (req, res) => {
  const body = req.body || {};
  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  const c = await q.get("SELECT * FROM companies WHERE id = $1", req.company.id);
  if (c.google_sub && !currentPassword && c.auth_provider !== "password") {
    // Google-only accounts can set a password without the old one.
  } else {
    if (!scryptVerify(currentPassword, c.password_hash)) {
      return res.status(401).json({ error: "Incorrect current password" });
    }
  }
  const probs = passwordProblems(newPassword);
  if (probs.length) return res.status(400).json({ error: "Password needs " + probs.join(", ") });
  if (scryptVerify(newPassword, c.password_hash)) {
    return res.status(400).json({ error: "New password must not be the same as the current one — choose a password you have not used before" });
  }
  const newHash = scryptHash(newPassword);
  await q.run(
    "UPDATE companies SET password_hash = $1, auth_provider = $2 WHERE id = $3",
    newHash,
    c.auth_provider === "google" || c.google_sub ? "both" : (c.auth_provider === "both" ? "both" : "password"),
    c.id
  );
  await q.run(
    "DELETE FROM sessions WHERE company_id = $1 AND token_hash <> $2",
    c.id, sha256(req.cookies.clisus_session || "")
  );
  res.json({ ok: true, hasPassword: true });
});

/* ----------------- account deletion (admin-approved, emailed) -------------- */
// A company or buyer asks to leave; nothing is removed until the admin decides.
// The decision is emailed to the account and only an approval deletes the row
// (with its listings, orders, sessions and uploaded files).

const DELETABLE_ROLES = new Set(["company", "buyer"]);

function deletionRequestOut(r) {
  return {
    id: r.id,
    companyId: r.company_id || null,
    accountName: r.account_name,
    accountEmail: r.account_email,
    accountRole: r.account_role,
    reason: r.reason,
    status: r.status,
    adminNote: r.admin_note,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

/** Remove the files an account owns: avatar, GST certificate, product photos. */
async function removeAccountFiles(companyId) {
  const products = await q.all("SELECT id FROM products WHERE company_id = $1", companyId);
  const targets = [
    path.join(UPLOADS_DIR, "avatars", companyId),
    path.join(privateDir(), "companies", companyId),
    ...products.map((p) => path.join(UPLOADS_DIR, "products", p.id)),
  ];
  for (const target of targets) {
    await fs.promises.rm(target, { recursive: true, force: true }).catch(() => {});
  }
}

app.get("/api/account/deletion-request", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const row = await q.get(
    "SELECT * FROM account_deletion_requests WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1",
    req.company.id
  );
  res.json({ request: row ? deletionRequestOut(row) : null });
});

app.post("/api/account/deletion-request", requireAuth, requireCsrf, async (req, res) => {
  if (!DELETABLE_ROLES.has(req.company.role)) {
    return res.status(403).json({ error: "Only company and buyer accounts can request deletion" });
  }
  const existing = await q.get(
    "SELECT id FROM account_deletion_requests WHERE company_id = $1 AND status = 'pending'",
    req.company.id
  );
  if (existing) {
    return res.status(409).json({ error: "Your deletion request is already waiting for the admin" });
  }
  const reason = str(req.body?.reason, 500) || null;
  const row = await q.get(
    `INSERT INTO account_deletion_requests
       (id, company_id, account_name, account_email, account_role, reason, status, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,'pending',$7) RETURNING *`,
    id(), req.company.id, req.company.name, req.company.email, req.company.role, reason, now()
  );
  await notifyAdmins({
    type: "account_deletion_requested",
    title: `Deletion request: ${req.company.name}`,
    body: `${req.company.name} (${req.company.role}) asked to delete its account. Approve or decline it in the admin panel.`,
    entityType: "company",
    entityId: req.company.id,
    companyId: req.company.id,
    dedupeKey: `deletion_request:${row.id}`,
  });
  res.status(201).json({ request: deletionRequestOut(row) });
});

// Withdrawing an unanswered request keeps the account; a decided one stands.
app.delete("/api/account/deletion-request", requireAuth, requireCsrf, async (req, res) => {
  const r = await q.run(
    "DELETE FROM account_deletion_requests WHERE company_id = $1 AND status = 'pending'",
    req.company.id
  );
  res.json({ ok: true, cancelled: r.rowCount || 0 });
});

app.get("/api/admin/deletion-requests", requireAdmin, async (req, res) => {
  const rows = await q.all(
    "SELECT * FROM account_deletion_requests ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 200"
  );
  res.json({
    requests: rows.map(deletionRequestOut),
    pendingCount: rows.filter((r) => r.status === "pending").length,
  });
});

app.post("/api/admin/deletion-requests/:rid/decision", requireAdmin, requireCsrf, async (req, res) => {
  const approve = req.body?.approve === true;
  const note = str(req.body?.note, 500) || null;
  const row = await q.get("SELECT * FROM account_deletion_requests WHERE id = $1", req.params.rid);
  if (!row) return res.status(404).json({ error: "Request not found" });
  if (row.status !== "pending") return res.status(409).json({ error: "This request was already decided" });
  const account = row.company_id
    ? await q.get("SELECT id, name, email, role FROM companies WHERE id = $1", row.company_id)
    : null;
  if (!account) return res.status(409).json({ error: "That account no longer exists" });
  if (!DELETABLE_ROLES.has(account.role)) {
    return res.status(403).json({ error: "Only company and buyer accounts can be deleted" });
  }
  // The owner hears the decision first: when the email cannot be delivered the
  // request stays pending, so nothing is ever deleted behind their back.
  try {
    await getMailer().sendAccountNoticeEmail({
      to: account.email,
      subject: approve
        ? "Your Clisus account has been deleted"
        : "Your Clisus account deletion request was not approved",
      heading: approve ? "Your account has been deleted" : "Your deletion request was not approved",
      lines: approve
        ? [
            `Hi ${account.name},`,
            "The Clisus administrator approved your request. Your account, its listings and related records have been removed, and you have been signed out on every device.",
            ...(note ? [`Note from the admin: ${note}`] : []),
            "You are welcome to register again at any time.",
          ]
        : [
            `Hi ${account.name},`,
            "The Clisus administrator reviewed your request and your account stays active. Nothing was deleted.",
            ...(note ? [`Reason from the admin: ${note}`] : []),
            "Contact Clisus support if you would like this reviewed again.",
          ],
    });
  } catch (err) {
    console.error("deletion decision email failed:", err.message);
    return res.status(502).json({
      error: "The decision email could not be sent, so nothing was changed. Check the mail settings and try again.",
    });
  }

  await q.run(
    "UPDATE account_deletion_requests SET status = $1, admin_note = $2, decided_by = $3, decided_at = $4 WHERE id = $5",
    approve ? "approved" : "rejected",
    note,
    req.company.id,
    now(),
    row.id
  );

  if (approve) {
    await removeAccountFiles(account.id);
    // Cascades the account's products, orders, RFQs, sessions and notifications.
    await q.run("DELETE FROM companies WHERE id = $1 AND role != 'admin'", account.id);
  } else {
    await notifyCompany(account.id, {
      type: "account_alert",
      title: "Deletion request declined",
      body: note || "Your account stays active. Contact Clisus support if you would like this reviewed again.",
      entityType: "company",
      entityId: account.id,
      companyId: account.id,
      dedupeKey: `deletion_rejected:${row.id}`,
    });
  }

  const updated = await q.get("SELECT * FROM account_deletion_requests WHERE id = $1", row.id);
  res.json({
    ok: true,
    emailed: true,
    accountDeleted: approve,
    request: updated ? deletionRequestOut(updated) : null,
  });
});

function publicCompany(c) {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    gstin: c.gstin,
    gstLegalName: c.gst_legal_name || null,
    gstTradeName: c.gst_trade_name || null,
    gstAddress: c.gst_address || null,
    gstDocumentStatus: c.gst_document_status || (c.gst_certificate ? "uploaded" : "missing"),
    gstVerificationStatus: c.gst_verification_status || "pending",
    gstVerificationMethod: c.gst_verification_method || null,
    gstVerifiedAt: c.gst_verified_at || null,
    companyApprovalStatus: c.company_approval_status || (c.verified ? "approved" : "pending"),
    phone: c.phone,
    city: c.city,
    sector: c.sector,
    about: c.about,
    verified: !!c.verified,
    suspended: !!c.suspended,
    role: c.role === "admin" ? "admin" : c.role === "buyer" ? "buyer" : "company",
    createdAt: c.created_at,
    twoFaEnabled: !!c.two_fa_enabled,
    googleLinked: !!c.google_sub,
    hasPassword: !!c.password_hash,
    avatarUrl: c.avatar_url || null,
    gstCertificate: c.gst_certificate ? { name: c.gst_certificate.name, type: c.gst_certificate.type } : null,
  };
}

/* ------------------------------ Google sign-in ---------------------------- */
// Verifies Google Identity Services ID tokens (RS256 against Google's JWKS).
const googleClientId = () => process.env.GOOGLE_CLIENT_ID || null;
const GOOGLE_ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
let jwks = { at: 0, keys: new Map() };

// Verification is pluggable so tests never talk to Google. null means "use the
// real JWKS implementation below".
let googleVerifier = null;
function setGoogleVerifier(fn) {
  googleVerifier = typeof fn === "function" ? fn : null;
}

async function googlePublicKeys(kid) {
  if (now() - jwks.at > 3600_000) {
    const r = await fetch("https://www.googleapis.com/oauth2/v3/certs");
    if (!r.ok) throw new Error("google certs unavailable");
    const data = await r.json();
    jwks = { at: now(), keys: new Map((data.keys || []).map((k) => [k.kid, k])) };
  }
  return jwks.keys.get(kid) || null;
}

async function defaultGoogleVerifier(token) {
  const [h, p, s] = String(token || "").split(".");
  if (!h || !p || !s) throw new Error("malformed token");
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const jwk = await googlePublicKeys(header.kid);
  if (!jwk) throw new Error("unknown signing key");
  const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), key, Buffer.from(s, "base64url"));
  if (!ok) throw new Error("bad signature");
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  // Issuer and email-verification policy lives in the route, so it applies to
  // every verifier (including the pluggable one); only token intrinsics here.
  if (payload.aud !== googleClientId()) throw new Error("bad audience");
  if (!payload.exp || payload.exp * 1000 < now()) throw new Error("expired");
  if (!payload.email) throw new Error("no email");
  return payload;
}

app.get("/api/auth/google/config", (req, res) => res.json({ clientId: googleClientId() }));

app.post("/api/auth/google", rateLimit, requireCsrf, async (req, res) => {
  if (!googleClientId()) {
    return res.status(503).json({ error: "Google sign-in is not configured on this server" });
  }
  let payload;
  try {
    payload = await (googleVerifier || defaultGoogleVerifier)(str(req.body?.credential, 4096));
    // The claim policy runs for every verifier (including the test seam): only
    // a Google-issued token for a verified address may sign anyone in.
    if (!payload || !GOOGLE_ISSUERS.has(payload.iss)) throw new Error("bad issuer");
    if (payload.email_verified !== true) throw new Error("email not verified");
    if (!payload.email || !payload.sub) throw new Error("token has no subject");
  } catch (e) {
    console.error("Google verify failed:", e.message);
    return res.status(401).json({ error: "Google sign-in failed — invalid credential" });
  }
  const email = String(payload.email).toLowerCase();
  const sub = String(payload.sub);
  let company = await q.get("SELECT * FROM companies WHERE google_sub = $1", sub);
  if (!company) company = await q.get("SELECT * FROM companies WHERE email = $1", email);

  if (company) {
    // Admins are password-only: a Google identity can never take that over.
    if (company.role === "admin") {
      return res.status(403).json({ error: "The platform admin signs in with email and password" });
    }
    if (company.suspended) {
      return res.status(403).json({ error: "This account has been suspended. Contact support." });
    }
    if (company.google_sub && company.google_sub !== sub) {
      return res.status(409).json({ error: "This email is already linked to a different Google account" });
    }
    if (!company.google_sub) {
      // Linking hands over the account, so the address must already be proven.
      if (!company.email_verified) {
        return res.status(409).json({ error: "Verify your email before linking Google sign-in" });
      }
      await q.run(
        "UPDATE companies SET google_sub = $1, auth_provider = $2 WHERE id = $3",
        sub, company.password_hash ? "both" : "google", company.id
      );
      company = await q.get("SELECT * FROM companies WHERE id = $1", company.id);
    }
    if (company.locked_until > now()) {
      return res.status(429).json({ error: "Account temporarily locked. Try again later." });
    }
  } else {
    // The role comes from a whitelist: whatever the client or the token claims,
    // Google sign-up can only ever create a buyer or a company.
    const kind = req.body?.kind === "buyer" ? "buyer" : "company";
    company = await q.get(
      `INSERT INTO companies (id, name, email, password_hash, google_sub, role, verified, email_verified, auth_provider, two_fa_enabled, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,0,1,'google',0,$7) RETURNING *`,
      id(), str(payload.name, 120) || email.split("@")[0], email,
      scryptHash(crypto.randomBytes(32).toString("base64")), sub, kind, now()
    );
    if (kind === "company") {
      await notifyAdmins({
        type: "company_registration",
        title: `New company: ${company.name}`,
        body: `${company.name} registered with Google and is waiting for approval.`,
        entityType: "company",
        entityId: company.id,
        companyId: company.id,
        dedupeKey: `company_registration:${company.id}`,
      });
    }
  }
  await rotateSession(req, res, company.id);
  res.json({ company: publicCompany(company) });
});

/* ----------------------- password reset (email code) ---------------------- */
// Answers identically for known and unknown addresses so the form cannot be
// used to enumerate accounts; only a real address gets a code.
app.post("/api/auth/forgot", rateLimit, requireCsrf, async (req, res) => {
  const email = str(req.body?.email, 254).toLowerCase();
  const company = EMAIL_RE.test(email)
    ? await q.get("SELECT * FROM companies WHERE email = $1", email)
    : null;
  if (company) {
    try {
      await issueOtp(company, "reset");
    } catch (e) {
      // A mail outage must not tell the caller whether the address exists.
      console.error("Reset email failed:", e.message);
    }
  }
  res.json({ ok: true });
});

const RESET_FAILED = "Invalid or expired reset code";

app.post("/api/auth/reset", rateLimit, requireCsrf, async (req, res) => {
  const email = str(req.body?.email, 254).toLowerCase();
  const code = str(req.body?.code, 12);
  const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
  const fail = () => res.status(400).json({ error: RESET_FAILED });
  if (!EMAIL_RE.test(email) || !/^[0-9]{6}$/.test(code)) return fail();
  // Shape first, so an accepted code is never spent on a password we would
  // refuse anyway.
  const probs = passwordProblems(newPassword);
  if (probs.length) return res.status(400).json({ error: "Password needs " + probs.join(", ") });

  // The same atomic single-use check as the login code — SELECT … FOR UPDATE,
  // misses counted, code voided once OTP_MAX_ATTEMPTS is exhausted. Every
  // failure reads the same, so the form cannot probe which emails exist.
  const client = await pool.connect();
  let companyId = null;
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT o.* FROM otp_challenges o
       WHERE o.purpose = 'reset'
         AND o.company_id = (SELECT id FROM companies WHERE email = $1)
       ORDER BY o.created_at DESC LIMIT 1 FOR UPDATE`,
      [email]
    );
    const result = await verifyOtpRow(client, rows[0], code, "reset");
    if (result.ok) companyId = result.companyId;
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Password reset failed:", err.message);
    return res.status(500).json({ error: "Something went wrong. Try again." });
  } finally {
    client.release();
  }
  if (!companyId) return fail();

  await q.run(
    `UPDATE companies
     SET password_hash = $1, email_verified = 1,
         auth_provider = CASE WHEN google_sub IS NULL THEN 'password' ELSE 'both' END,
         failed_logins = 0, locked_until = 0
     WHERE id = $2`,
    scryptHash(newPassword), companyId
  );
  // A reset is a security event: every existing session dies with it.
  await q.run("DELETE FROM sessions WHERE company_id = $1", companyId);
  res.json({ ok: true });
});

/* ------------------------------ products: seller ---------------------------- */
async function requireAuth(req, res, next) {
  const c = await currentCompany(req);
  if (!c) return res.status(401).json({ error: "Sign in required" });
  if (c.suspended) return res.status(403).json({ error: "Account is suspended" });
  req.company = c;
  next();
}

// Companies sell their own catalogue; the platform admin also runs listings of
// its own, so both use these routes. Buyers can only shop.
function companyCanSell(company) {
  if (company.role === "admin") return !!company.verified;
  return company.role === "company" && !!company.verified &&
    company.company_approval_status === "approved" &&
    ["verified", "manual_verified"].includes(company.gst_verification_status) &&
    company.gst_registration_status === "active";
}

function requireSeller(req, res, next) {
  if (req.company.role === "buyer") {
    return res.status(403).json({ error: "Seller access only: buyer accounts cannot list products" });
  }
  if (!companyCanSell(req.company)) {
    return res.status(403).json({ error: "Company must complete GST verification and admin approval before listing products" });
  }
  next();
}

function validateProduct(b) {
  const name = str(b.name, 160);
  const category = str(b.category, 80);
  const sellingPrice = Number(b.companySellingPrice ?? b.price);
  const costPrice =
    b.costPrice === undefined || b.costPrice === null || b.costPrice === ""
      ? null
      : Number(b.costPrice);
  const stock = b.stock === undefined || b.stock === null || b.stock === "" ? null : Number(b.stock);
  const unit = str(b.unit, 20) || "unit";
  const moq = Math.max(1, Math.min(Number(b.moq) || 1, 1_000_000));
  const description = str(b.description, 2000) || null;
  const image = str(b.image, 500) || null;
  if (!name) return { error: "Product name is required" };
  if (!category) return { error: "Category is required" };
  if (!Number.isFinite(sellingPrice) || sellingPrice <= 0 || sellingPrice > 1e11) {
    return { error: "Enter a valid selling price" };
  }
  if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0 || costPrice > 1e11)) {
    return { error: "Enter a valid cost price" };
  }
  if (stock !== null && (!Number.isSafeInteger(stock) || stock < 0 || stock > 1e9)) {
    return { error: "Stock must be a whole number between 0 and 1,000,000,000" };
  }
  return {
    value: {
      name,
      category,
      price: Math.round(sellingPrice * 100),
      costPrice: costPrice === null ? null : Math.round(costPrice * 100),
      companySellingPrice: Math.round(sellingPrice * 100),
      stock,
      unit,
      moq,
      description,
      image,
    },
  };
}

/* ------------------------- GST certificate upload -------------------------- */
// Companies must attach their GST registration certificate at signup. Files
// stay OUTSIDE the public uploads tree — the certificate is only ever streamed
// to its own owner or an admin, and its bytes never touch JSON.
const GST_MAX_BYTES = 4 * 1024 * 1024;
let gstVerificationProvider = null;
function setGstVerificationProvider(provider) {
  gstVerificationProvider = provider && typeof provider.lookup === "function" ? provider : null;
}

async function writeGstAudit({ companyId, actorId = null, eventType, method = null, status = null, notes = null, reason = null, result = null }) {
  await q.run(
    `INSERT INTO gst_verification_events
       (id, company_id, actor_id, event_type, method, status, notes, reason, result_json, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    id(), companyId, actorId, eventType, method, status, notes, reason, result, now()
  );
}

function submittedGstDetails(company) {
  return {
    gstin: company.gstin,
    name: company.name,
    legalName: company.gst_legal_name,
    tradeName: company.gst_trade_name,
    address: company.gst_address,
  };
}

async function saveGstVerification(company, actorId, result, { notes = null, reason = null, eventType = "gst_verification", verifiedBy = actorId } = {}) {
  const verifiedAt = now();
  const official = result.gstin ? {
    gstin: result.gstin,
    legalName: result.legalName,
    tradeName: result.tradeName || null,
    address: result.address || null,
    registrationDate: result.registrationDate || null,
  } : null;
  await q.run(
    `UPDATE companies
        SET gst_verification_status = $1, gst_verification_method = $2,
            gst_registration_status = $3, gst_official_details = $4,
            gst_match_results = $5, gst_verified_at = $6, gst_verified_by = $7,
            gst_verification_notes = $8, gst_rejection_reason = $9,
            verified = 0, company_approval_status = 'pending',
            company_approval_reason = 'GST verification updated; admin approval required',
            company_approved_at = NULL, company_approved_by = NULL
      WHERE id = $10`,
    result.status, result.method, result.registrationStatus || null, official, result.matches || null,
    verifiedAt, verifiedBy, notes, reason, company.id
  );
  await writeGstAudit({
    companyId: company.id,
    actorId,
    eventType,
    method: result.method,
    status: result.status,
    notes,
    reason,
    result,
  });
  return verifiedAt;
}
// Lazy: UPLOADS_DIR / IMAGE_MAGIC are declared further down (product photos)
// and consts are not hoisted — resolve these at request time instead.
const privateDir = () => path.join(path.dirname(UPLOADS_DIR), "private");
const gstMagic = () => [
  ...IMAGE_MAGIC,
  { ext: "pdf", mime: "application/pdf", test: (b) => b.toString("ascii", 0, 5) === "%PDF-" },
];

async function prepareGstCertificate(raw) {
  if (raw === undefined || raw === null) return { value: null };
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "GST certificate is not valid" };
  const data = String(raw.data || "");
  const b64 = data.startsWith("data:") ? data.slice(data.indexOf(",") + 1) : data;
  const buf = Buffer.from(b64, "base64");
  if (!buf.length) return { error: "GST certificate is empty or unreadable" };
  if (buf.length > GST_MAX_BYTES) return { error: "GST certificate is larger than 4 MB" };
  const sniffed = gstMagic().find((m) => buf.length >= 12 && m.test(buf));
  if (!sniffed) return { error: "GST certificate doesn't look like a PDF, JPG, PNG or WebP file" };
  return {
    value: { buf, ext: sniffed.ext, mime: sniffed.mime, name: String(raw.name || `gst-certificate.${sniffed.ext}`).slice(0, 120) },
  };
}

/** Persist a validated certificate in the company's private directory. */
async function storeGstCertificate(companyId, file) {
  const dir = path.join(privateDir(), "companies", companyId);
  await fs.promises.rm(dir, { recursive: true, force: true });
  await fs.promises.mkdir(dir, { recursive: true });
  const stored = `gst.${file.ext}`;
  await fs.promises.writeFile(path.join(dir, stored), file.buf);
  return { name: file.name, type: file.mime, file: stored };
}

/** Stream a stored certificate to an authorized caller; false when missing. */
async function sendGstCertificate(res, companyId, meta) {
  if (!meta?.file) return false;
  const abs = path.join(privateDir(), "companies", companyId, meta.file);
  if (!fs.existsSync(abs)) return false;
  res.set({
    "Content-Type": meta.type || "application/octet-stream",
    "Content-Disposition": `attachment; filename="${String(meta.name || "gst-certificate").replace(/["\\\r\n]/g, "")}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.sendFile(abs);
  return true;
}

/* ------------------------- GST certificate (private) ----------------------- */

app.get("/api/account/gst-certificate", requireAuth, async (req, res) => {
  const row = await q.get("SELECT gst_certificate FROM companies WHERE id = $1", req.company.id);
  if (!row?.gst_certificate) return res.status(404).json({ error: "No GST certificate on file" });
  if (!(await sendGstCertificate(res, req.company.id, row.gst_certificate))) {
    return res.status(404).json({ error: "Certificate file is missing" });
  }
});

app.put("/api/account/gst-certificate", requireAuth, requireCsrf, async (req, res) => {
  const gst = await prepareGstCertificate(req.body?.gstCertificate);
  if (gst.error) return res.status(400).json({ error: gst.error });
  if (!gst.value) return res.status(400).json({ error: "Attach a GST certificate (PDF, JPG, PNG or WebP)" });
  const meta = await storeGstCertificate(req.company.id, gst.value);
  await q.run(
    `UPDATE companies
        SET gst_certificate = $1, gst_document_status = 'uploaded',
            verified = 0, company_approval_status = 'pending',
            company_approval_reason = 'GST certificate changed; re-verification required',
            company_approved_at = NULL, company_approved_by = NULL,
            gst_verification_status = 'pending', gst_verification_method = NULL,
            gst_registration_status = NULL, gst_official_details = NULL, gst_match_results = NULL,
            gst_verified_at = NULL, gst_verified_by = NULL, gst_verification_notes = NULL,
            gst_rejection_reason = NULL
      WHERE id = $2`,
    meta, req.company.id
  );
  await writeGstAudit({
    companyId: req.company.id,
    actorId: req.company.id,
    eventType: "certificate_uploaded",
    status: "uploaded",
    notes: "Certificate replaced; GST verification and company approval reset.",
  });
  res.json({ gstCertificate: { name: meta.name, type: meta.type } });
});

app.get("/api/admin/companies/:cid/gst-certificate", requireAdmin, async (req, res) => {
  const row = await q.get("SELECT gst_certificate FROM companies WHERE id = $1", req.params.cid);
  if (!row) return res.status(404).json({ error: "Company not found" });
  if (!row.gst_certificate) return res.status(404).json({ error: "No GST certificate on file" });
  if (!(await sendGstCertificate(res, req.params.cid, row.gst_certificate))) {
    return res.status(404).json({ error: "Certificate file is missing" });
  }
});

/* ---------------------------- product photos ------------------------------ */
// Up to five photos per listing. Existing http(s) URLs pass through untouched;
// new uploads arrive as base64 (data: URL or bare), get re-sniffed by magic
// bytes so a renamed file can't masquerade as a photo, then are written to
// disk and referenced by path — image bytes never live in PostgreSQL.
const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, "uploads");
const IMAGE_MAGIC = [
  { ext: "jpg", mime: "image/jpeg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: "png", mime: "image/png", test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { ext: "webp", mime: "image/webp", test: (b) => b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
];

function sniffImage(buf) {
  return IMAGE_MAGIC.find((m) => buf.length >= 12 && m.test(buf)) || null;
}

/** Validate req.body.images → { error } | { value: null | Array } (null = key absent). */
async function prepareImages(raw) {
  if (raw === undefined || raw === null) return { value: null };
  if (!Array.isArray(raw)) return { error: "Images must be a list" };
  if (raw.length > MAX_IMAGES) return { error: `You can upload up to ${MAX_IMAGES} images` };
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (typeof entry === "string") {
      if ((/^https?:\/\//.test(entry) || entry.startsWith("/")) && entry.length <= 500) {
        out.push({ url: entry });
        continue;
      }
      return { error: `Image ${i + 1}: existing images must be URLs or upload paths` };
    }
    if (!entry || typeof entry !== "object") return { error: `Image ${i + 1} is not valid` };
    const data = String(entry.data || "");
    const b64 = data.startsWith("data:") ? data.slice(data.indexOf(",") + 1) : data;
    const buf = Buffer.from(b64, "base64");
    if (!buf.length) return { error: `Image ${i + 1} is empty or unreadable` };
    if (buf.length > MAX_IMAGE_BYTES) return { error: `Image ${i + 1} is larger than 3 MB` };
    const sniffed = sniffImage(buf);
    if (!sniffed) return { error: `Image ${i + 1} doesn't look like a JPG, PNG or WebP file` };
    out.push({ buf, ext: sniffed.ext, name: String(entry.name || `image.${sniffed.ext}`).slice(0, 120) });
  }
  return { value: out };
}

/** Persist a prepared image set for a product; returns the public URLs. */
async function storeImages(productId, prepared) {
  const dir = path.join(UPLOADS_DIR, "products", productId);
  await fs.promises.rm(dir, { recursive: true, force: true });
  const urls = [];
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    if (p.url) {
      urls.push(p.url);
      continue;
    }
    await fs.promises.mkdir(dir, { recursive: true });
    const file = `${i + 1}.${p.ext}`;
    await fs.promises.writeFile(path.join(dir, file), p.buf);
    urls.push(`/api/uploads/products/${productId}/${file}`);
  }
  return urls;
}

app.get("/api/products", async (req, res) => {
  const rows = await q.all(
    `SELECT p.*, c.name AS company_name, c.city AS company_city, c.verified AS company_verified
     FROM products p JOIN companies c ON c.id = p.company_id
     WHERE p.status = 'active' AND p.approval_status = 'approved' AND c.suspended = 0
       AND ((c.role = 'admin' AND c.verified = 1) OR
            (c.role = 'company' AND c.verified = 1 AND c.company_approval_status = 'approved'
             AND c.gst_verification_status IN ('verified', 'manual_verified')
             AND c.gst_registration_status = 'active'))
     ORDER BY p.created_at DESC LIMIT 500`
  );
  res.json({ products: rows.map(productOut) });
});

app.get("/api/my/products", requireAuth, async (req, res) => {
  const rows = await q.all(
    "SELECT * FROM products WHERE company_id = $1 ORDER BY created_at DESC",
    req.company.id
  );
  res.json({ products: rows.map(sellerProductOut) });
});

app.post("/api/my/products", requireAuth, requireSeller, requireCsrf, async (req, res) => {
  const v = validateProduct(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  const imgs = await prepareImages(req.body?.images);
  if (imgs.error) return res.status(400).json({ error: imgs.error });
  const pid = id();
  const urls = await storeImages(pid, imgs.value || []);
  const image = imgs.value ? (urls[0] ?? null) : (v.value.image ?? null);
  const createdAt = now();
  const row = await q.get(
    `INSERT INTO products
       (id, company_id, name, category, price, cost_price, company_selling_price,
        final_selling_price, clisus_additional_amount, approval_status, stock,
        unit, moq, description, image, images, status, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11,$12,$13,$14,$15,'active',$16)
     RETURNING *`,
    pid, req.company.id, v.value.name, v.value.category, v.value.price, v.value.costPrice,
    v.value.companySellingPrice, v.value.companySellingPrice, 0, v.value.stock, v.value.unit,
    v.value.moq, v.value.description, image, urls, createdAt
  );
  await notifyAdmins({
    type: "product_submitted",
    title: `New product: ${row.name}`,
    body: `${row.name} was submitted for review.`,
    entityType: "product",
    entityId: row.id,
    companyId: req.company.id,
    dedupeKey: `product_submitted:${row.id}`,
  });
  res.status(201).json({ product: sellerProductOut(row) });
});

/* ------------------------ order fulfilment (suborders) --------------------- */
// Clisus is the aggregator: the admin confirms a checkout order once, and that
// action creates one suborder per selling company. Each company then moves only
// its own suborder through a fixed state machine; the parent order's status is
// derived from those suborders so a multi-seller purchase can never look
// "delivered" while one seller is still preparing goods.

const SUBORDER_LABELS = {
  forwarded: "Forwarded by Clisus",
  accepted: "Accepted by seller",
  processing: "Processing",
  ready_for_dispatch: "Ready for dispatch",
  dispatched: "Dispatched",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

// No state may be skipped and nothing may move backwards. Dispatch additionally
// requires courier + tracking number at the route.
const SUBORDER_TRANSITIONS = {
  forwarded: ["accepted"],
  accepted: ["processing"],
  processing: ["ready_for_dispatch"],
  ready_for_dispatch: ["dispatched"],
  dispatched: ["out_for_delivery", "delivered"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};

function suborderOut(s) {
  return {
    id: s.id,
    orderId: s.order_id,
    sellerId: s.seller_id,
    sellerName: s.seller_name || null,
    status: s.status,
    statusLabel: SUBORDER_LABELS[s.status] || s.status,
    subtotal: s.subtotal / 100,
    tracking: s.tracking_number
      ? { carrier: s.tracking_carrier, number: s.tracking_number, url: s.tracking_url || null }
      : null,
    acceptedAt: s.accepted_at ?? null,
    readyAt: s.ready_at ?? null,
    dispatchedAt: s.dispatched_at ?? null,
    deliveredAt: s.delivered_at ?? null,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
}

// Timeline / audit append. A failure here must never undo the business action,
// so it is logged and swallowed like the notification writer.
async function logOrderEvent({ orderId, suborderId = null, actorId = null, actorRole, status, note = null }) {
  try {
    await q.run(
      `INSERT INTO order_status_events (id, order_id, suborder_id, actor_id, actor_role, status, note, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      id(), orderId, suborderId, actorId, actorRole, status, note, now()
    );
  } catch (err) {
    console.error("Order timeline write failed:", err.message);
  }
}

// Lazily materialises suborders for orders verified before this feature existed
// (or verified by an older request). Verified orders only: an unverified order
// is still the admin's to release, and sellers must not see it.
async function ensureSuborders(orderId) {
  const order = await q.get("SELECT id, status, verified_at FROM orders WHERE id = $1", orderId);
  if (!order || order.verified_at == null) return [];
  const existing = await q.all("SELECT * FROM order_suborders WHERE order_id = $1", orderId);
  const have = new Set(existing.map((s) => s.seller_id));
  const grouped = await q.all(
    `SELECT seller_id, SUM(qty * unit_price)::bigint AS subtotal
       FROM order_items WHERE order_id = $1 GROUP BY seller_id`,
    orderId
  );
  const initial =
    order.status === "delivered" ? "delivered"
      : order.status === "shipped" ? "dispatched"
        : order.status === "cancelled" ? "cancelled"
          : "forwarded";
  const rows = [...existing];
  for (const group of grouped) {
    if (have.has(group.seller_id)) continue;
    const inserted = await q.get(
      `INSERT INTO order_suborders (id, order_id, seller_id, status, subtotal, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING *`,
      id(), orderId, group.seller_id, initial, group.subtotal, now()
    );
    rows.push(inserted);
  }
  return rows;
}

// Parent status derived from seller progress: all delivered → delivered, any
// in transit → shipped, otherwise the admin's confirmation stands.
async function syncParentStatus(orderId) {
  const order = await q.get("SELECT id, status FROM orders WHERE id = $1", orderId);
  if (!order) return null;
  const subs = await q.all("SELECT status FROM order_suborders WHERE order_id = $1", orderId);
  if (!subs.length || order.status === "cancelled") return order.status;
  const live = subs.filter((s) => s.status !== "cancelled");
  const next = !live.length
    ? "cancelled"
    : live.every((s) => s.status === "delivered")
      ? "delivered"
      : live.some((s) => ["dispatched", "out_for_delivery", "delivered"].includes(s.status))
        ? "shipped"
        : "confirmed";
  if (next !== order.status) await q.run("UPDATE orders SET status = $1 WHERE id = $2", next, orderId);
  return next;
}

app.post("/api/orders", requireAuth, requireCsrf, async (req, res) => {
  const rawItems = req.body?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return res.status(400).json({ error: "Add at least one item to your order" });
  }

  const quantities = new Map();
  for (const item of rawItems) {
    const productId = typeof item?.id === "string" ? item.id.trim() : "";
    const qty = Number(item?.qty);
    if (!productId || !Number.isSafeInteger(qty) || qty < 1) {
      return res.status(400).json({ error: "Each order item needs a product id and a positive whole-number quantity" });
    }
    const combinedQty = (quantities.get(productId) || 0) + qty;
    if (!Number.isSafeInteger(combinedQty)) {
      return res.status(400).json({ error: "Order quantity is too large" });
    }
    quantities.set(productId, combinedQty);
  }

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const lines = [];
    let total = 0;
    let rejection = null;

    for (const [productId, qty] of quantities) {
      const result = await client.query(
        `SELECT p.id, p.company_id, p.name, p.price, p.stock, c.name AS seller_name
         FROM products p
         JOIN companies c ON c.id = p.company_id
         WHERE p.id = $1 AND p.status = 'active'
           AND p.approval_status = 'approved' AND c.suspended = 0
           AND ((c.role = 'admin' AND c.verified = 1) OR
                (c.role = 'company' AND c.verified = 1 AND c.company_approval_status = 'approved'
                 AND c.gst_verification_status IN ('verified', 'manual_verified')
                 AND c.gst_registration_status = 'active'))
         FOR UPDATE OF p`,
        [productId]
      );
      const product = result.rows[0];
      if (!product || product.company_id === req.company.id) continue;

      if (product.stock == null) {
        rejection = { status: 409, error: `Stock count is unavailable for ${product.name}` };
        break;
      }
      if (product.stock < qty) {
        rejection = { status: 409, error: `Only ${product.stock} left for ${product.name}` };
        break;
      }

      const lineTotal = product.price * qty;
      if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(total + lineTotal)) {
        rejection = { status: 400, error: "Order total is too large" };
        break;
      }

      await client.query(
        "UPDATE products SET stock = stock - $1 WHERE id = $2",
        [qty, productId]
      );
      lines.push({ ...product, qty });
      total += lineTotal;
    }

    if (rejection || lines.length === 0) {
      await client.query("ROLLBACK");
      transactionOpen = false;
      return res.status(rejection?.status || 400).json({
        error: rejection?.error || "None of these products can be ordered right now",
      });
    }

    const orderId = id();
    const createdAt = now();
    await client.query(
      "INSERT INTO orders (id, buyer_id, total, created_at) VALUES ($1,$2,$3,$4)",
      [orderId, req.company.id, total, createdAt]
    );
    for (const line of lines) {
      await client.query(
        "INSERT INTO order_items (id, order_id, product_id, seller_id, qty, unit_price) VALUES ($1,$2,$3,$4,$5,$6)",
        [id(), orderId, line.id, line.company_id, line.qty, line.price]
      );
    }
    await client.query("COMMIT");
    transactionOpen = false;

    // Clisus is the aggregator: a new order is verified by the admin first and
    // only then forwarded to the selling companies, so no seller hears about
    // an order the platform has not cleared yet.
    const summary = lines.map((line) => `${line.qty} × ${line.name}`).join(", ");
    await notifyAdmins({
      type: "order_placed",
      title: "Order awaiting verification",
      body: `${req.company.name} placed an order for ${summary} (₹${(total / 100).toLocaleString("en-IN")}). Verify it to forward it to the seller.`,
      entityType: "order",
      entityId: orderId,
      companyId: req.company.id,
      dedupeKey: `order_placed:${orderId}`,
    });
    await notifyCompany(req.company.id, {
      type: "order_confirmation",
      title: "Order placed",
      body: `Your order has been placed and is awaiting Clisus verification.`,
      entityType: "order",
      entityId: orderId,
      companyId: req.company.id,
      dedupeKey: `order_confirmation:${orderId}`,
    });

    const formatINR = (amount) =>
      "₹" + amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    res.status(201).json({
      order: {
        id: orderId,
        total: total / 100,
        totalDisplay: formatINR(total / 100),
        createdAt,
        status: "placed",
        items: lines.map((line) => ({
          productId: line.id,
          name: line.name,
          qty: line.qty,
          unitPrice: line.price / 100,
          unitPriceDisplay: formatINR(line.price / 100),
          sellerName: line.seller_name,
        })),
      },
    });
  } catch (err) {
    if (transactionOpen) await client.query("ROLLBACK");
    console.error("Place order failed:", err.message);
    return res.status(500).json({ error: "Could not place order" });
  } finally {
    client.release();
  }
});

// Every role can buy: a buyer, a company sourcing from another company and the
// admin all see their own purchase history here. Scoping is always the session
// account, never an id from the client.
app.get("/api/orders", requireAuth, async (req, res) => {
  try {
    const orders = await q.all(
      `SELECT o.id, o.total, o.created_at, o.status, o.verified_at
       FROM orders o
       WHERE o.buyer_id = $1
       ORDER BY o.created_at DESC`,
      req.company.id
    );
    const ordersWithItems = await Promise.all(
      orders.map(async (order) => {
        const items = await q.all(
          `SELECT oi.product_id, oi.seller_id, oi.qty, oi.unit_price, p.name, p.image,
                  c.name AS seller_name
           FROM order_items oi
           JOIN products p ON p.id = oi.product_id
           JOIN companies c ON c.id = oi.seller_id
           WHERE oi.order_id = $1`,
          order.id
        );
        // Verified orders always have one suborder per seller (materialised
        // lazily for orders placed before this feature).
        const suborders =
          order.verified_at == null
            ? []
            : (await ensureSuborders(order.id)).map((s) =>
                suborderOut({
                  ...s,
                  seller_name: items.find((i) => i.seller_id === s.seller_id)?.seller_name || null,
                })
              );
        const timeline = await q.all(
          `SELECT status, actor_role, note, created_at
             FROM order_status_events WHERE order_id = $1
            ORDER BY created_at ASC, id ASC`,
          order.id
        );
        return {
          id: order.id,
          total: order.total / 100,
          createdAt: order.created_at,
          status: order.status,
          verifiedAt: order.verified_at ?? null,
          // Editable only while the platform has not verified it; cancellable
          // until the order actually ships.
          canEdit: order.status === "placed" && order.verified_at == null,
          canCancel: ["placed", "confirmed"].includes(order.status),
          items: items.map((item) => ({
            productId: item.product_id,
            sellerId: item.seller_id,
            name: item.name,
            qty: item.qty,
            unitPrice: item.unit_price / 100,
            sellerName: item.seller_name,
            image: item.image || "/favicon.svg",
          })),
          suborders,
          timeline: timeline.map((e) => ({
            status: e.status,
            actorRole: e.actor_role,
            note: e.note,
            createdAt: e.created_at,
          })),
        };
      })
    );
    res.json({ orders: ordersWithItems });
  } catch (err) {
    console.error("Fetch orders failed:", err.message);
    res.status(500).json({ error: "Could not fetch orders" });
  }
});

// Parses the cart payload shared by placing and editing an order: product ids
// with positive whole quantities, duplicate lines merged.
function parseOrderItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { error: "Add at least one item to your order" };
  }
  const quantities = new Map();
  for (const item of rawItems) {
    const productId = typeof item?.id === "string" ? item.id.trim() : "";
    const qty = Number(item?.qty);
    if (!productId || !Number.isSafeInteger(qty) || qty < 1) {
      return { error: "Each order item needs a product id and a positive whole-number quantity" };
    }
    const combinedQty = (quantities.get(productId) || 0) + qty;
    if (!Number.isSafeInteger(combinedQty)) return { error: "Order quantity is too large" };
    quantities.set(productId, combinedQty);
  }
  return { quantities };
}

// Buyer-side edit of an order the admin has not verified yet. Stock is put
// back for the old lines and taken again for the new ones in one transaction,
// and the admin is told to re-check the order.
app.put("/api/orders/:oid/items", requireAuth, requireCsrf, async (req, res) => {
  const order = await q.get("SELECT * FROM orders WHERE id = $1 AND buyer_id = $2", req.params.oid, req.company.id);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status === "cancelled") return res.status(409).json({ error: "This order was cancelled" });
  if (order.status !== "placed" || order.verified_at != null) {
    return res.status(409).json({ error: "Clisus has already verified this order — it can no longer be edited" });
  }
  const parsed = parseOrderItems(req.body?.items);
  if (parsed.error) return res.status(400).json({ error: parsed.error });

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const previous = await client.query("SELECT product_id, qty FROM order_items WHERE order_id = $1", [order.id]);
    for (const line of previous.rows) {
      await client.query("UPDATE products SET stock = stock + $1 WHERE id = $2", [line.qty, line.product_id]);
    }
    await client.query("DELETE FROM order_items WHERE order_id = $1", [order.id]);

    const lines = [];
    let total = 0;
    for (const [productId, qty] of parsed.quantities) {
      const result = await client.query(
        `SELECT p.id, p.company_id, p.name, p.price, p.stock, c.name AS seller_name
         FROM products p JOIN companies c ON c.id = p.company_id
         WHERE p.id = $1 AND p.status = 'active'
           AND p.approval_status = 'approved' AND c.suspended = 0
           AND ((c.role = 'admin' AND c.verified = 1) OR
                (c.role = 'company' AND c.verified = 1 AND c.company_approval_status = 'approved'
                 AND c.gst_verification_status IN ('verified', 'manual_verified')
                 AND c.gst_registration_status = 'active'))
         FOR UPDATE OF p`,
        [productId]
      );
      const product = result.rows[0];
      if (!product || product.company_id === req.company.id) continue;
      if (product.stock == null) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return res.status(409).json({ error: `Stock count is unavailable for ${product.name}` });
      }
      if (product.stock < qty) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return res.status(409).json({ error: `Only ${product.stock} left for ${product.name}` });
      }
      const lineTotal = product.price * qty;
      if (!Number.isSafeInteger(lineTotal) || !Number.isSafeInteger(total + lineTotal)) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return res.status(400).json({ error: "Order total is too large" });
      }
      await client.query("UPDATE products SET stock = stock - $1 WHERE id = $2", [qty, productId]);
      await client.query(
        "INSERT INTO order_items (id, order_id, product_id, seller_id, qty, unit_price) VALUES ($1,$2,$3,$4,$5,$6)",
        [id(), order.id, product.id, product.company_id, qty, product.price]
      );
      lines.push({ ...product, qty });
      total += lineTotal;
    }
    if (lines.length === 0) {
      await client.query("ROLLBACK");
      transactionOpen = false;
      return res.status(400).json({ error: "None of these products can be ordered right now" });
    }
    await client.query("UPDATE orders SET total = $1 WHERE id = $2", [total, order.id]);
    await client.query("COMMIT");
    transactionOpen = false;

    const summary = lines.map((line) => `${line.qty} × ${line.name}`).join(", ");
    await notifyAdmins({
      type: "order_placed",
      title: "Amended order awaiting verification",
      body: `${req.company.name} changed order ${order.id.slice(0, 8).toUpperCase()} to ${summary} (₹${(total / 100).toLocaleString("en-IN")}). Verify it again to forward the update.`,
      entityType: "order",
      entityId: order.id,
      companyId: req.company.id,
      dedupeKey: `order_amended:${order.id}:${total}:${lines.map((l) => `${l.id}:${l.qty}`).join("|")}`,
    });
    res.json({
      order: {
        id: order.id,
        total: total / 100,
        createdAt: order.created_at,
        status: order.status,
        verifiedAt: null,
        canEdit: true,
        canCancel: true,
        items: lines.map((line) => ({
          productId: line.id,
          sellerId: line.company_id,
          name: line.name,
          qty: line.qty,
          unitPrice: line.price / 100,
          sellerName: line.seller_name,
        })),
      },
    });
  } catch (err) {
    if (transactionOpen) await client.query("ROLLBACK");
    console.error("Edit order failed:", err.message);
    return res.status(500).json({ error: "Could not update this order" });
  } finally {
    client.release();
  }
});

// Buyer-side cancellation: allowed until the order ships. Stock goes back to
// the sellers, and the admin (plus any seller already notified) is told.
app.post("/api/orders/:oid/cancel", requireAuth, requireCsrf, async (req, res) => {
  const order = await q.get("SELECT * FROM orders WHERE id = $1 AND buyer_id = $2", req.params.oid, req.company.id);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status === "cancelled") return res.json({ ok: true, alreadyCancelled: true, order: { id: order.id, status: "cancelled" } });
  if (!["placed", "confirmed"].includes(order.status)) {
    return res.status(409).json({ error: `This order is already ${order.status} and cannot be cancelled` });
  }

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query("BEGIN");
    transactionOpen = true;
    const items = await client.query("SELECT product_id, qty FROM order_items WHERE order_id = $1", [order.id]);
    for (const line of items.rows) {
      await client.query("UPDATE products SET stock = stock + $1 WHERE id = $2", [line.qty, line.product_id]);
    }
    await client.query("UPDATE orders SET status = 'cancelled' WHERE id = $1", [order.id]);
    await client.query(
      "UPDATE order_suborders SET status = 'cancelled', updated_at = $1 WHERE order_id = $2 AND status <> 'delivered'",
      [now(), order.id]
    );
    await client.query("COMMIT");
    transactionOpen = false;
  } catch (err) {
    if (transactionOpen) await client.query("ROLLBACK");
    console.error("Cancel order failed:", err.message);
    return res.status(500).json({ error: "Could not cancel this order" });
  } finally {
    client.release();
  }

  await notifyCompany(order.buyer_id, {
    type: "order_status_updated",
    title: "Order cancelled",
    body: `Order ${order.id.slice(0, 8).toUpperCase()} was cancelled and the stock was returned to the sellers.`,
    entityType: "order",
    entityId: order.id,
    companyId: order.buyer_id,
    dedupeKey: `order_cancelled_buyer:${order.id}`,
  });
  await notifyAdmins({
    type: "order_cancelled",
    title: "Order cancelled by buyer",
    body: `${req.company.name} cancelled order ${order.id.slice(0, 8).toUpperCase()}.`,
    entityType: "order",
    entityId: order.id,
    companyId: order.buyer_id,
    dedupeKey: `order_cancelled:${order.id}`,
  });
  if (order.verified_at != null) {
    const sellers = await q.all("SELECT DISTINCT seller_id FROM order_items WHERE order_id = $1", order.id);
    for (const seller of sellers) {
      await notifyCompany(seller.seller_id, {
        type: "order_status_updated",
        title: "Order cancelled",
        body: `Order ${order.id.slice(0, 8).toUpperCase()} was cancelled by the buyer.`,
        entityType: "order",
        entityId: order.id,
        companyId: order.buyer_id,
        dedupeKey: `order_cancelled_seller:${order.id}:${seller.seller_id}`,
      });
    }
  }
  res.json({ ok: true, order: { id: order.id, status: "cancelled" } });
});

app.put("/api/my/products/:pid", requireAuth, requireSeller, requireCsrf, async (req, res) => {
  const existing = await q.get(
    "SELECT * FROM products WHERE id = $1 AND company_id = $2",
    req.params.pid, req.company.id
  );
  if (!existing) return res.status(404).json({ error: "Product not found" });
  const body = req.body || {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const sellingPrice = body.companySellingPrice ?? body.price ?? existing.company_selling_price / 100;
  const costPrice = has("costPrice")
    ? body.costPrice
    : existing.cost_price == null ? null : existing.cost_price / 100;
  const v = validateProduct({
    name: body.name ?? existing.name,
    category: body.category ?? existing.category,
    companySellingPrice: sellingPrice,
    costPrice,
    stock: has("stock") ? body.stock : existing.stock,
    unit: body.unit ?? existing.unit,
    moq: body.moq ?? existing.moq,
    description: body.description ?? existing.description,
    image: body.image ?? existing.image,
  });
  if (v.error) return res.status(400).json({ error: v.error });
  const imgs = await prepareImages(req.body?.images);
  if (imgs.error) return res.status(400).json({ error: imgs.error });
  // images key absent → keep the stored set; sent (even empty) → replace it.
  const images = imgs.value ? await storeImages(existing.id, imgs.value) : (existing.images || []);
  const image = imgs.value ? (images[0] ?? null) : (v.value.image ?? null);
  const pricingChanged =
    (has("companySellingPrice") || has("price")) && v.value.companySellingPrice !== existing.company_selling_price ||
    has("costPrice") && v.value.costPrice !== existing.cost_price;
  const finalPrice = v.value.companySellingPrice + (existing.clisus_additional_amount || 0);
  await q.run(
    `UPDATE products
     SET name=$1, category=$2, price=$3, cost_price=$4, company_selling_price=$5,
         final_selling_price=$6, stock=$7, unit=$8, moq=$9, description=$10,
         image=$11, images=$12, approval_status=$13
     WHERE id=$14 AND company_id=$15`,
    v.value.name, v.value.category, finalPrice, v.value.costPrice, v.value.companySellingPrice,
    finalPrice, v.value.stock, v.value.unit, v.value.moq, v.value.description, image, images,
    pricingChanged ? "pending" : existing.approval_status,
    existing.id, req.company.id
  );
  if (pricingChanged) {
    // Audit the company's own price change against the last live price the
    // admin set, so the approval trail shows what actually changes.
    const lastLive = await q.get(
      `SELECT new_price FROM product_price_history
       WHERE product_id = $1 AND change_type IN ('admin_review','margin_update')
       ORDER BY created_at DESC LIMIT 1`,
      existing.id
    );
    await q.run(
      `INSERT INTO product_price_history (id, product_id, previous_price, new_price, clisus_additional_amount, changed_by, change_type, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'company_edit',$7)`,
      id(), existing.id, lastLive?.new_price ?? existing.company_selling_price, finalPrice,
      existing.clisus_additional_amount ?? 0, req.company.id, now()
    );
  }
  const updated = await q.get("SELECT * FROM products WHERE id = $1 AND company_id = $2", existing.id, req.company.id);
  res.json({ product: sellerProductOut(updated) });
});

app.delete("/api/my/products/:pid", requireAuth, requireSeller, requireCsrf, async (req, res) => {
  const r = await q.run(
    "DELETE FROM products WHERE id = $1 AND company_id = $2",
    req.params.pid, req.company.id
  );
  if (!r.rowCount) return res.status(404).json({ error: "Product not found" });
  await fs.promises
    .rm(path.join(UPLOADS_DIR, "products", req.params.pid), { recursive: true, force: true })
    .catch(() => {});
  res.json({ ok: true });
});

/* ------------------------- RFQs & quotations (private) -------------------- */
// Buyers post RFQs, sellers quote on them. Every read/write is scoped to the
// session's own company id (req.company.id) — ids from the client are only
// ever used to address rows the caller already owns, and foreign rows 404
// without leaking their existence.

function rfqOut(r) {
  return { id: r.id, title: r.title, details: r.details, quantity: r.quantity, createdAt: r.created_at };
}
function quoteOut(q2) {
  return {
    id: q2.id,
    rfqId: q2.rfq_id,
    companyId: q2.company_id,
    price: q2.price == null ? null : q2.price / 100,
    priceDisplay: q2.price == null ? null : "₹" + (q2.price / 100).toLocaleString("en-IN"),
    notes: q2.notes,
    status: q2.status,
    createdAt: q2.created_at,
  };
}

app.post("/api/rfqs", requireAuth, requireCsrf, async (req, res) => {
  const b = req.body || {};
  const title = str(b.title, 160);
  const details = str(b.details, 2000) || null;
  const quantity = Math.max(1, Math.min(Number(b.quantity) || 1, 1_000_000));
  if (!title) return res.status(400).json({ error: "Describe what you need" });
  const rid = id();
  const row = await q.get(
    "INSERT INTO rfqs (id, company_id, title, details, quantity, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    rid, req.company.id, title, details, quantity, now()
  );
  const buyerName = req.company.name;
  const sellers = await q.all(
    `SELECT id FROM companies
      WHERE role = 'company' AND verified = 1 AND suspended = 0
        AND company_approval_status = 'approved'
        AND gst_verification_status IN ('verified', 'manual_verified')
        AND gst_registration_status = 'active' AND id <> $1`,
    req.company.id
  );
  // The buyer who posted it is not notified about their own enquiry — only
  // the sellers and the platform hear about it.
  for (const seller of sellers) {
    await notifyCompany(seller.id, {
      type: "enquiry_received",
      title: `New enquiry: ${title}`,
      body: `${buyerName} wants ${quantity} unit${quantity === 1 ? "" : "s"} for ${title}.`,
      entityType: "rfq",
      entityId: row.id,
      companyId: req.company.id,
      dedupeKey: `enquiry_received:${row.id}:${seller.id}`,
    });
  }
  await notifyAdmins({
    type: "rfq_posted",
    title: `RFQ posted: ${title}`,
    body: `${buyerName} posted a new request for quotation.`,
    entityType: "rfq",
    entityId: row.id,
    companyId: req.company.id,
    dedupeKey: `rfq_posted:${row.id}`,
  });
  res.status(201).json({ rfq: rfqOut(row) });
});

// Own RFQs only (plus the quotations received on them).
app.get("/api/my/rfqs", requireAuth, async (req, res) => {
  const rfqs = await q.all(
    "SELECT * FROM rfqs WHERE company_id = $1 ORDER BY created_at DESC LIMIT 200",
    req.company.id
  );
  const quotes = await q.all(
    `SELECT qu.* FROM quotations qu JOIN rfqs r ON r.id = qu.rfq_id
     WHERE r.company_id = $1 ORDER BY qu.created_at DESC`,
    req.company.id
  );
  res.json({
    rfqs: rfqs.map((r) => ({
      ...rfqOut(r),
      quotations: quotes.filter((x) => x.rfq_id === r.id).map(quoteOut),
    })),
  });
});

// Single RFQ: owner or admin only — anyone else gets a plain 404.
app.get("/api/rfqs/:rid", requireAuth, async (req, res) => {
  const row = await q.get("SELECT * FROM rfqs WHERE id = $1", req.params.rid);
  if (!row || (row.company_id !== req.company.id && req.company.role !== "admin")) {
    return res.status(404).json({ error: "RFQ not found" });
  }
  res.json({ rfq: rfqOut(row) });
});

// A seller quotes on someone else's RFQ; the seller id comes from the session.
app.post("/api/rfqs/:rid/quotations", requireAuth, requireCsrf, async (req, res) => {
  const rfq = await q.get("SELECT * FROM rfqs WHERE id = $1", req.params.rid);
  if (!rfq) return res.status(404).json({ error: "RFQ not found" });
  if (rfq.company_id === req.company.id) {
    return res.status(400).json({ error: "You cannot quote on your own RFQ" });
  }
  const price = Number(req.body?.price);
  const notes = str(req.body?.notes, 1000) || null;
  if (!Number.isFinite(price) || price <= 0 || price > 1e11) {
    return res.status(400).json({ error: "Enter a valid price" });
  }
  const existing = await q.get(
    "SELECT id FROM quotations WHERE rfq_id = $1 AND company_id = $2",
    rfq.id, req.company.id
  );
  if (existing) return res.status(409).json({ error: "You already quoted on this RFQ" });
  const row = await q.get(
    "INSERT INTO quotations (id, rfq_id, company_id, price, notes, created_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
    id(), rfq.id, req.company.id, Math.round(price * 100), notes, now()
  );
  await notifyCompany(rfq.company_id, {
    type: "quotation_received",
    title: `Quotation received: ${rfq.title}`,
    body: `A seller submitted a quotation for your RFQ: ${rfq.title}.`,
    entityType: "quotation",
    entityId: row.id,
    companyId: req.company.id,
    dedupeKey: `quotation_received:${row.id}`,
  });
  res.status(201).json({ quotation: quoteOut(row) });
});

app.post("/api/rfqs/:rid/quotations/:qid/decision", requireAuth, requireCsrf, async (req, res) => {
  const rfq = await q.get("SELECT * FROM rfqs WHERE id = $1", req.params.rid);
  if (!rfq) return res.status(404).json({ error: "RFQ not found" });
  if (rfq.company_id !== req.company.id) {
    return res.status(404).json({ error: "RFQ not found" });
  }
  const quotation = await q.get("SELECT * FROM quotations WHERE id = $1 AND rfq_id = $2", req.params.qid, rfq.id);
  if (!quotation) return res.status(404).json({ error: "Quotation not found" });
  const status = String(req.body?.status || "").toLowerCase();
  if (!['accepted', 'rejected'].includes(status)) {
    return res.status(400).json({ error: "Decision must be 'accepted' or 'rejected'" });
  }
  const updated = await q.get(
    "UPDATE quotations SET status = $1 WHERE id = $2 AND rfq_id = $3 RETURNING *",
    status, quotation.id, rfq.id
  );
  if (status === 'accepted') {
    await notifyCompany(quotation.company_id, {
      type: "quotation_accepted",
      title: `Quotation accepted: ${rfq.title}`,
      body: `Your quotation for ${rfq.title} was accepted.`,
      entityType: "quotation",
      entityId: quotation.id,
      companyId: req.company.id,
      dedupeKey: `quotation_accepted:${quotation.id}`,
    });
  }
  res.json({ quotation: quoteOut(updated) });
});

// Quotations this company sent — scoped by the seller's session company id.
app.get("/api/my/quotations", requireAuth, async (req, res) => {
  const rows = await q.all(
    `SELECT qu.*, r.title AS rfq_title FROM quotations qu JOIN rfqs r ON r.id = qu.rfq_id
     WHERE qu.company_id = $1 ORDER BY qu.created_at DESC LIMIT 200`,
    req.company.id
  );
  res.json({
    quotations: rows.map((r) => ({ ...quoteOut(r), rfqTitle: r.rfq_title })),
  });
});

/* ---------------------------- seller order desk --------------------------- */
// A company sees only its own suborder. The parent order's other sellers, the
// buyer's contact details and platform pricing never cross this boundary.

function requireSellerDesk(req, res, next) {
  if (req.company.role === "buyer") {
    return res.status(403).json({ error: "Orders received are only for company accounts" });
  }
  if (!companyCanSell(req.company)) {
    return res.status(403).json({ error: "Company must complete GST verification and admin approval before receiving orders" });
  }
  next();
}

app.get("/api/seller/orders", requireAuth, requireSellerDesk, async (req, res) => {
  try {
    const subs = await q.all(
      `SELECT s.*, o.created_at AS order_created_at, o.status AS order_status,
              b.name AS buyer_name, b.city AS buyer_city
         FROM order_suborders s
         JOIN orders o ON o.id = s.order_id
         JOIN companies b ON b.id = o.buyer_id
        WHERE s.seller_id = $1
        ORDER BY s.created_at DESC`,
      req.company.id
    );
    const ids = subs.map((s) => s.id);
    const itemRows = ids.length
      ? await q.all(
          `SELECT s.id AS suborder_id, oi.qty, oi.unit_price, p.name, p.image
             FROM order_suborders s
             JOIN order_items oi ON oi.order_id = s.order_id AND oi.seller_id = s.seller_id
             JOIN products p ON p.id = oi.product_id
            WHERE s.id = ANY($1::text[])`,
          ids
        )
      : [];
    const counts = {
      new: subs.filter((s) => s.status === "forwarded").length,
      active: subs.filter((s) =>
        ["accepted", "processing", "ready_for_dispatch", "dispatched", "out_for_delivery"].includes(s.status)
      ).length,
      delivered: subs.filter((s) => s.status === "delivered").length,
      total: subs.length,
    };
    res.json({
      orders: subs.map((s) => ({
        ...suborderOut(s),
        buyerName: s.buyer_name,
        buyerCity: s.buyer_city,
        orderStatus: s.order_status,
        orderCreatedAt: s.order_created_at,
        items: itemRows
          .filter((i) => i.suborder_id === s.id)
          .map((i) => ({
            name: i.name,
            qty: i.qty,
            unitPrice: i.unit_price / 100,
            image: i.image || null,
          })),
        nextActions: SUBORDER_TRANSITIONS[s.status] || [],
      })),
      counts,
    });
  } catch (err) {
    console.error("Fetch seller orders failed:", err.message);
    res.status(500).json({ error: "Could not fetch your orders" });
  }
});

// The only way a seller moves an order. The transition table is the state
// machine; dispatch additionally requires real tracking details so the buyer
// and the admin always have something to follow.
app.put("/api/seller/orders/:sid/status", requireAuth, requireSellerDesk, requireCsrf, async (req, res) => {
  const status = String(req.body?.status || "").toLowerCase();
  const sub = await q.get(
    "SELECT * FROM order_suborders WHERE id = $1 AND seller_id = $2",
    req.params.sid,
    req.company.id
  );
  if (!sub) return res.status(404).json({ error: "Order not found" });
  const allowedNext = SUBORDER_TRANSITIONS[sub.status] || [];
  if (!allowedNext.includes(status)) {
    return res.status(400).json({
      error: `An order that is "${SUBORDER_LABELS[sub.status] || sub.status}" cannot move to "${status}"`,
    });
  }
  const carrier = str(req.body?.carrier, 80) || null;
  const trackingNumber = str(req.body?.trackingNumber, 120) || null;
  const trackingUrl = str(req.body?.trackingUrl, 500) || null;
  const note = str(req.body?.note, 500) || null;
  if (status === "dispatched" && (!carrier || !trackingNumber)) {
    return res.status(400).json({ error: "Add the courier and tracking number before dispatching" });
  }
  if (trackingUrl && !/^https?:\/\//i.test(trackingUrl)) {
    return res.status(400).json({ error: "The tracking link must start with http:// or https://" });
  }

  const at = now();
  const sets = ["status = $1", "updated_at = $2"];
  const vals = [status, at];
  const add = (column, value) => {
    vals.push(value);
    sets.push(`${column} = $${vals.length}`);
  };
  if (status === "accepted") add("accepted_at", at);
  if (status === "ready_for_dispatch") add("ready_at", at);
  if (status === "dispatched") {
    add("dispatched_at", at);
    add("tracking_carrier", carrier);
    add("tracking_number", trackingNumber);
    add("tracking_url", trackingUrl);
  }
  if (status === "delivered") add("delivered_at", at);
  const updated = await q.get(
    `UPDATE order_suborders SET ${sets.join(", ")} WHERE id = $${vals.length + 1} RETURNING *`,
    ...vals,
    sub.id
  );
  const orderStatus = await syncParentStatus(sub.order_id);
  await logOrderEvent({
    orderId: sub.order_id,
    suborderId: sub.id,
    actorId: req.company.id,
    actorRole: "company",
    status,
    note,
  });

  const ref = sub.order_id.slice(0, 8).toUpperCase();
  const trackingLine = trackingNumber ? ` Tracking: ${carrier} ${trackingNumber}.` : "";
  const buyer = await q.get("SELECT buyer_id FROM orders WHERE id = $1", sub.order_id);
  await notifyCompany(buyer?.buyer_id, {
    type: "order_status_updated",
    title: `Order ${ref}: ${SUBORDER_LABELS[status]}`,
    body: `${req.company.name} updated your order — ${SUBORDER_LABELS[status]}.${trackingLine}`,
    entityType: "order",
    entityId: sub.order_id,
    companyId: buyer?.buyer_id,
    dedupeKey: `suborder_status:${sub.id}:${status}`,
  });
  await notifyAdmins({
    type: "order_status_updated",
    title: `Order ${ref}: ${SUBORDER_LABELS[status]}`,
    body: `${req.company.name} moved its part of order ${ref} to ${SUBORDER_LABELS[status]}.${trackingLine}`,
    entityType: "order",
    entityId: sub.order_id,
    companyId: req.company.id,
    dedupeKey: `suborder_admin:${sub.id}:${status}`,
  });

  res.json({
    ok: true,
    orderStatus,
    suborder: suborderOut({ ...updated, seller_name: req.company.name }),
  });
});

// "Report stock issue": keeps the suborder as it is (the admin decides whether
// to cancel or re-source) and raises an actionable admin notification.
app.post("/api/seller/orders/:sid/report-issue", requireAuth, requireSellerDesk, requireCsrf, async (req, res) => {
  const message = str(req.body?.message, 1000);
  if (!message || message.trim().length < 5) {
    return res.status(400).json({ error: "Describe the stock issue (at least 5 characters)" });
  }
  const sub = await q.get(
    "SELECT id, order_id FROM order_suborders WHERE id = $1 AND seller_id = $2",
    req.params.sid,
    req.company.id
  );
  if (!sub) return res.status(404).json({ error: "Order not found" });
  await logOrderEvent({
    orderId: sub.order_id,
    suborderId: sub.id,
    actorId: req.company.id,
    actorRole: "company",
    status: "issue_reported",
    note: message,
  });
  await notifyAdmins({
    type: "order_status_updated",
    title: `Stock issue reported by ${req.company.name}`,
    body: message,
    entityType: "order",
    entityId: sub.order_id,
    companyId: req.company.id,
    dedupeKey: `suborder_issue:${sub.id}:${now()}`,
  });
  res.json({ ok: true });
});

/* --------------------------------- admin ---------------------------------- */
async function notifyAdmins(event) {
  const ids = await adminNotificationIds();
  if (!ids.length) return [];
  return notificationService.notify(ids, {
    ...event,
    type: event.type,
    title: event.title,
    body: event.body ?? null,
    entityType: event.entityType || null,
    entityId: event.entityId || null,
    companyId: event.companyId || null,
    dedupeKey: event.dedupeKey || null,
  });
}

async function notifyCompany(companyId, event) {
  if (!companyId) return [];
  return notificationService.notify([companyId], {
    ...event,
    type: event.type,
    title: event.title,
    body: event.body ?? null,
    entityType: event.entityType || null,
    entityId: event.entityId || null,
    companyId: event.companyId || companyId,
    dedupeKey: event.dedupeKey || null,
  });
}

async function requireAdmin(req, res, next) {
  const c = await currentCompany(req);
  if (!c) return res.status(401).json({ error: "Sign in required" });
  if (c.role !== "admin") return res.status(403).json({ error: "Admin access only" });
  req.company = c;
  next();
}

app.get("/api/notifications", requireAuth, async (req, res) => {
  const filter = String(req.query.filter || "all");
  const validFilter = ["all", "unread", "read"].includes(filter) ? filter : "all";
  const rawTypes = String(req.query.types || "").trim();
  const allowedTypes = new Set([
    "company_registration",
    "product_submitted",
    "product_approved",
    "product_rejected",
    "product_changes_requested",
    "product_price_updated",
    "company_approved",
    "enquiry_received",
    "quotation_received",
    "quotation_accepted",
    "quotation_rejected",
    "rfq_posted",
    "order_received",
    "order_confirmation",
    "order_status_updated",
    "order_cancelled",
    "order_reminder",
    "payment_succeeded",
    "payment_failed",
    "settlement_updated",
    "account_alert",
    "product_resubmitted",
  ]);
  const requested = rawTypes
    ? rawTypes.split(",").map((x) => x.trim()).filter(Boolean).filter((type) => allowedTypes.has(type))
    : [];
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 20));
  const clauses = ["user_id = $1"];
  const values = [req.company.id];
  let bindIndex = 2;
  if (validFilter === "unread") clauses.push("read_at IS NULL");
  if (validFilter === "read") clauses.push("read_at IS NOT NULL");
  if (requested.length) {
    clauses.push(`type IN (${requested.map(() => `$${bindIndex++}`).join(", ")})`);
    values.push(...requested);
  }
  const where = " WHERE " + clauses.join(" AND ");
  const rows = await q.all(
    `SELECT * FROM notifications ${where} ORDER BY created_at DESC LIMIT $${bindIndex} OFFSET $${bindIndex + 1}`,
    ...values, limit, offset
  );
  const totalRows = await q.get(
    `SELECT COUNT(*)::int AS n FROM notifications ${where}`,
    ...values
  );
  const unreadRows = await q.get("SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", req.company.id);
  res.json({
    items: rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      entityType: n.entity_type,
      entityId: n.entity_id,
      companyId: n.company_id,
      read: n.read_at != null,
      readAt: n.read_at,
      createdAt: n.created_at,
      meta: n.meta || null,
    })),
    total: totalRows.n,
    unreadCount: unreadRows.n,
    hasMore: offset + rows.length < totalRows.n,
    filter: validFilter,
    offset,
    limit,
  });
});

app.get("/api/notifications/unread-count", requireAuth, async (req, res) => {
  const row = await q.get("SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", req.company.id);
  res.json({ unreadCount: row.n });
});

app.post("/api/notifications/:nid/read", requireAuth, requireCsrf, async (req, res) => {
  const row = await q.get("SELECT * FROM notifications WHERE id = $1 AND user_id = $2", req.params.nid, req.company.id);
  if (!row) return res.status(404).json({ error: "Notification not found" });
  const updated = await q.get(
    `UPDATE notifications SET read_at = $1 WHERE id = $2 AND user_id = $3 RETURNING *`,
    now(), row.id, req.company.id
  );
  const countRow = await q.get("SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", req.company.id);
  res.json({
    notification: {
      id: updated.id,
      type: updated.type,
      title: updated.title,
      body: updated.body,
      entityType: updated.entity_type,
      entityId: updated.entity_id,
      companyId: updated.company_id,
      read: true,
      readAt: updated.read_at,
      createdAt: updated.created_at,
      meta: updated.meta || null,
    },
    unreadCount: countRow.n,
  });
});

app.post("/api/notifications/read-all", requireAuth, requireCsrf, async (req, res) => {
  const r = await q.run(
    "UPDATE notifications SET read_at = $1 WHERE user_id = $2 AND read_at IS NULL",
    now(), req.company.id
  );
  res.json({ ok: true, marked: r.rowCount || 0, unreadCount: 0 });
});

app.delete("/api/notifications/:nid", requireAuth, requireCsrf, async (req, res) => {
  const r = await q.run("DELETE FROM notifications WHERE id = $1 AND user_id = $2", req.params.nid, req.company.id);
  if (!r.rowCount) return res.status(404).json({ error: "Notification not found" });
  res.json({ ok: true });
});

/* ---------------- notification preferences & browser push ------------------ */
// Preferences only gate delivery. Nothing here can delete or rewrite history,
// and every write is scoped to the session account.
const PREF_FLAGS = ["inApp", "sound", "push", "orders", "products", "payments", "company", "enquiries"];

// Quiet hours are minutes from midnight (0–1439); a wrapping window such as
// 22:00→07:00 is valid. Anything else is rejected, never coerced.
function quietMinutes(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 1439) return undefined;
  return n;
}

async function readPrefs(userId) {
  return prefsOut(await q.get("SELECT * FROM notification_prefs WHERE user_id = $1", userId));
}

async function writePrefs(userId, p) {
  await q.run(
    `INSERT INTO notification_prefs
       (user_id, in_app, sound, push, orders, products, payments, company, enquiries,
        quiet_start, quiet_end, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (user_id) DO UPDATE SET
       in_app = EXCLUDED.in_app, sound = EXCLUDED.sound, push = EXCLUDED.push,
       orders = EXCLUDED.orders, products = EXCLUDED.products, payments = EXCLUDED.payments,
       company = EXCLUDED.company, enquiries = EXCLUDED.enquiries,
       quiet_start = EXCLUDED.quiet_start, quiet_end = EXCLUDED.quiet_end,
       updated_at = EXCLUDED.updated_at`,
    userId,
    p.inApp ? 1 : 0,
    p.sound ? 1 : 0,
    p.push ? 1 : 0,
    p.orders ? 1 : 0,
    p.products ? 1 : 0,
    p.payments ? 1 : 0,
    p.company ? 1 : 0,
    p.enquiries ? 1 : 0,
    p.quietStart ?? null,
    p.quietEnd ?? null,
    now()
  );
}

app.get("/api/notifications/prefs", requireAuth, async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    prefs: await readPrefs(req.company.id),
    push: { enabled: pushService.enabled, publicKey: pushService.publicKey },
  });
});

app.put("/api/notifications/prefs", requireAuth, requireCsrf, async (req, res) => {
  const body = req.body || {};
  const next = await readPrefs(req.company.id);
  for (const key of PREF_FLAGS) {
    if (!(key in body)) continue;
    if (typeof body[key] !== "boolean") {
      return res.status(400).json({ error: `${key} must be true or false` });
    }
    next[key] = body[key];
  }
  if ("quietStart" in body) {
    const v = quietMinutes(body.quietStart);
    if (v === undefined) return res.status(400).json({ error: "quietStart must be minutes from midnight" });
    next.quietStart = v;
  }
  if ("quietEnd" in body) {
    const v = quietMinutes(body.quietEnd);
    if (v === undefined) return res.status(400).json({ error: "quietEnd must be minutes from midnight" });
    next.quietEnd = v;
  }
  if ((next.quietStart == null) !== (next.quietEnd == null)) {
    return res.status(400).json({ error: "Set both quiet-hours times, or neither" });
  }
  await writePrefs(req.company.id, next);
  res.json({ prefs: next });
});

app.get("/api/push/public-key", requireAuth, (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ enabled: pushService.enabled, publicKey: pushService.publicKey });
});

// A subscription is bound to the session account. The endpoint is unique per
// browser subscription, so re-subscribing on the same device upserts; a
// different account can never take another account's endpoint over (409).
app.post("/api/push/subscribe", requireAuth, requireCsrf, async (req, res) => {
  if (!pushService.enabled) return res.status(503).json({ error: "Browser notifications are not configured" });
  const endpoint = str(req.body?.endpoint, 2000);
  const p256dh = str(req.body?.keys?.p256dh, 300);
  const auth = str(req.body?.keys?.auth, 100);
  if (!endpoint || !/^https:\/\//i.test(endpoint)) {
    return res.status(400).json({ error: "A valid https push endpoint is required" });
  }
  if (!p256dh || !auth) return res.status(400).json({ error: "The subscription keys are missing" });
  const agent = str(req.headers["user-agent"], 300) || null;
  const { rowCount } = await q.run(
    `INSERT INTO push_subscriptions
       (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (endpoint) DO UPDATE SET
       p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent,
       failures = 0, last_used_at = NULL
     WHERE push_subscriptions.user_id = EXCLUDED.user_id`,
    id(),
    req.company.id,
    endpoint,
    p256dh,
    auth,
    agent,
    now()
  );
  if (!rowCount) return res.status(409).json({ error: "This browser is already registered to another account" });
  // Subscribing is an explicit opt-in to browser notifications.
  const prefs = await readPrefs(req.company.id);
  if (!prefs.push) {
    prefs.push = true;
    await writePrefs(req.company.id, prefs);
  }
  res.status(201).json({ ok: true, prefs });
});

app.post("/api/push/unsubscribe", requireAuth, requireCsrf, async (req, res) => {
  const endpoint = str(req.body?.endpoint, 2000);
  if (!endpoint) return res.status(400).json({ error: "An endpoint is required" });
  const r = await q.run(
    "DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2",
    endpoint,
    req.company.id
  );
  res.json({ ok: true, removed: r.rowCount || 0 });
});

app.post("/api/push/test", requireAuth, requireCsrf, async (req, res) => {
  const result = await pushService.sendTest(req.company.id);
  res.json({ ok: true, ...result });
});

app.get("/api/admin/notifications", requireAdmin, async (req, res) => {
  const unread = await q.get("SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", req.company.id);
  const pendingProducts = await q.get("SELECT COUNT(*)::int AS n FROM products WHERE approval_status = 'pending'");
  const pendingCompanies = await q.get("SELECT COUNT(*)::int AS n FROM companies WHERE role = 'company' AND verified = 0 AND suspended = 0");
  const recentProducts = await q.all(
    "SELECT p.id, p.name, c.name AS company_name FROM products p JOIN companies c ON c.id = p.company_id WHERE p.approval_status = 'pending' ORDER BY p.created_at DESC LIMIT 10"
  );
  const recentNotifications = await q.all(
    "SELECT n.* FROM notifications n WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT 10",
    req.company.id
  );
  const recentCompanies = await q.all(
    "SELECT id, name, email, created_at FROM companies WHERE role = 'company' AND verified = 0 AND suspended = 0 ORDER BY created_at DESC LIMIT 10"
  );
  const recent = [
    ...recentNotifications.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      entityType: n.entity_type,
      entityId: n.entity_id,
      read: n.read_at != null,
      createdAt: n.created_at,
    })),
    ...recentCompanies.map((c) => ({
      id: c.id,
      type: "company_registration",
      name: c.name,
      email: c.email,
      title: `New company: ${c.name}`,
      body: "Awaiting admin approval.",
      createdAt: c.created_at,
    })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 10);
  res.json({
    unreadCount: unread.n,
    pending: pendingCompanies.n,
    recent,
    pendingProducts: pendingProducts.n,
    recentProducts: recentProducts.map((p) => ({ id: p.id, name: p.name, companyName: p.company_name })),
  });
});

app.get("/api/admin/notifications/feed", requireAdmin, async (req, res) => {
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 10));
  const total = await q.get("SELECT COUNT(*)::int AS n FROM notifications WHERE user_id = $1", req.company.id);
  const rows = await q.all(
    "SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3",
    req.company.id, limit, offset
  );
  res.json({
    items: rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      entityType: n.entity_type,
      entityId: n.entity_id,
      companyId: n.company_id,
      read: n.read_at != null,
      readAt: n.read_at,
      createdAt: n.created_at,
    })),
    total: total.n,
    hasMore: offset + rows.length < total.n,
  });
});

app.post("/api/admin/notifications/read", requireAdmin, requireCsrf, async (req, res) => {
  const r = await q.run("UPDATE notifications SET read_at = $1 WHERE user_id = $2 AND read_at IS NULL", now(), req.company.id);
  res.json({ ok: true, marked: r.rowCount || 0 });
});

app.delete("/api/admin/notifications/:nid", requireAdmin, requireCsrf, async (req, res) => {
  const r = await q.run("DELETE FROM notifications WHERE id = $1 AND user_id = $2", req.params.nid, req.company.id);
  if (!r.rowCount) return res.status(404).json({ error: "Notification not found" });
  res.json({ ok: true });
});

app.delete("/api/admin/notifications", requireAdmin, requireCsrf, async (req, res) => {
  const r = await q.run("DELETE FROM notifications WHERE user_id = $1", req.company.id);
  res.json({ ok: true, removed: r.rowCount || 0 });
});

app.get("/api/admin/companies", requireAdmin, async (req, res) => {
  // Seller directory only: buyers are their own list (/api/admin/buyers), so
  // the two counts the console shows never overlap.
  const rows = await q.all(
    `SELECT c.id, c.name, c.email, c.city, c.phone, c.sector, c.about,
            c.gstin, c.gst_legal_name, c.gst_trade_name, c.gst_address,
            c.gst_certificate, c.gst_document_status, c.gst_verification_status,
            c.gst_verification_method, c.gst_registration_status, c.gst_official_details,
            c.gst_match_results, c.gst_verified_at, c.gst_verified_by,
            c.gst_verification_notes, c.gst_rejection_reason,
            c.company_approval_status, c.company_approval_reason, c.company_approved_at,
            c.verified, c.suspended, c.created_at, c.avatar_url,
            (SELECT COUNT(*)::int FROM products p WHERE p.company_id = c.id) AS product_count,
            (SELECT COUNT(*)::int FROM products p WHERE p.company_id = c.id AND p.approval_status = 'approved') AS approved_product_count,
            (SELECT COUNT(*)::int FROM products p WHERE p.company_id = c.id AND p.approval_status = 'pending') AS pending_product_count,
            (SELECT COUNT(DISTINCT oi.order_id)::int FROM order_items oi WHERE oi.seller_id = c.id) AS order_count
     FROM companies c
     WHERE c.role NOT IN ('admin', 'buyer')
     ORDER BY c.suspended ASC, c.verified ASC, c.created_at DESC`
  );
  res.json({
    companies: rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      phone: r.phone,
      city: r.city,
      gstin: r.gstin,
      gstLegalName: r.gst_legal_name,
      gstTradeName: r.gst_trade_name,
      gstAddress: r.gst_address,
      gstDocumentStatus: r.gst_document_status || (r.gst_certificate ? "uploaded" : "missing"),
      gstVerificationStatus: r.gst_verification_status || "pending",
      gstVerificationMethod: r.gst_verification_method,
      gstRegistrationStatus: r.gst_registration_status,
      gstOfficialDetails: r.gst_official_details,
      gstMatchResults: r.gst_match_results,
      gstVerifiedAt: r.gst_verified_at,
      gstVerifiedBy: r.gst_verified_by,
      gstVerificationNotes: r.gst_verification_notes,
      gstRejectionReason: r.gst_rejection_reason,
      companyApprovalStatus: r.company_approval_status || (r.verified ? "approved" : "pending"),
      companyApprovalReason: r.company_approval_reason,
      companyApprovedAt: r.company_approved_at,
      sector: r.sector,
      about: r.about,
      verified: !!r.verified,
      suspended: !!r.suspended,
      productCount: Number(r.product_count) || 0,
      approvedProductCount: Number(r.approved_product_count) || 0,
      pendingProductCount: Number(r.pending_product_count) || 0,
      orderCount: Number(r.order_count) || 0,
      createdAt: r.created_at,
      avatarUrl: r.avatar_url,
      hasGstCertificate: !!r.gst_certificate,
      gstCertificateName: r.gst_certificate?.name || null,
    })),
  });
});

app.get("/api/admin/companies/:cid/gst-verification/history", requireAdmin, async (req, res) => {
  const company = await q.get("SELECT id FROM companies WHERE id = $1 AND role = 'company'", req.params.cid);
  if (!company) return res.status(404).json({ error: "Company not found" });
  const rows = await q.all(
    `SELECT id, actor_id, event_type, method, status, notes, reason, result_json, created_at
       FROM gst_verification_events
      WHERE company_id = $1
      ORDER BY created_at DESC
      LIMIT 100`,
    company.id
  );
  res.json({
    history: rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      eventType: row.event_type,
      method: row.method,
      status: row.status,
      notes: row.notes,
      reason: row.reason,
      result: row.result_json,
      createdAt: row.created_at,
    })),
  });
});

app.post("/api/admin/companies/:cid/gst-verification", requireAdmin, requireCsrf, async (req, res) => {
  const company = await q.get(
    `SELECT id, name, gstin, gst_legal_name, gst_trade_name, gst_address
       FROM companies WHERE id = $1 AND role = 'company'`,
    req.params.cid
  );
  if (!company) return res.status(404).json({ error: "Company not found" });
  const result = await verifyGstin(
    submittedGstDetails(company),
    gstVerificationProvider || createGstVerificationProvider()
  );
  const verifiedAt = await saveGstVerification(company, req.company.id, result, {
    verifiedBy: null,
    reason: result.reason || null,
  });
  res.json({ verification: { ...result, verifiedAt, verifiedBy: null } });
});

app.post("/api/admin/companies/:cid/gst-verification/manual", requireAdmin, requireCsrf, async (req, res) => {
  const company = await q.get(
    `SELECT id, name, gstin, gst_legal_name, gst_trade_name, gst_address
       FROM companies WHERE id = $1 AND role = 'company'`,
    req.params.cid
  );
  if (!company) return res.status(404).json({ error: "Company not found" });
  const outcome = str(req.body?.outcome, 20);
  if (!["verified", "invalid", "inactive", "mismatch"].includes(outcome)) {
    return res.status(400).json({ error: "Choose a valid manual verification outcome" });
  }
  const notes = str(req.body?.notes, 2000);
  const reason = str(req.body?.reason, 1000) || null;
  if (!notes) return res.status(400).json({ error: "Add notes about the official GST taxpayer search" });
  if (outcome !== "verified" && !reason) {
    return res.status(400).json({ error: "A rejection reason is required for an unsuccessful manual verification" });
  }
  const official = {
    gstin: str(req.body?.officialGstin, 15).toUpperCase(),
    legalName: str(req.body?.legalName, 200),
    tradeName: str(req.body?.tradeName, 200) || null,
    address: str(req.body?.address, 1000) || null,
    registrationDate: str(req.body?.registrationDate, 40) || null,
  };
  if (outcome === "verified" && (!isValidGstinFormat(company.gstin) ||
      !isValidGstinFormat(official.gstin) || !official.legalName)) {
    return res.status(400).json({ error: "Record the GSTIN and legal name shown in the official taxpayer search" });
  }
  const comparison = compareGstDetails(submittedGstDetails(company), official);
  const status = outcome === "verified" && comparison.hasMismatch ? "mismatch" : outcome === "verified" ? "manual_verified" : outcome;
  const result = {
    status,
    method: "manual",
    ...official,
    registrationStatus: status === "manual_verified" ? "active" : status === "inactive" ? "inactive" : null,
    matches: comparison.matches,
    reason: status === "mismatch" ? reason || "Manually entered GST details do not match the submission" : reason,
  };
  const verifiedAt = await saveGstVerification(company, req.company.id, result, {
    notes,
    reason: result.reason,
    verifiedBy: req.company.id,
    eventType: "gst_manual_verification",
  });
  res.json({ verification: { ...result, verifiedAt, verifiedBy: req.company.id } });
});

// Buyer directory: every buyer account with the figures an operator checks on a
// customer list — orders placed, lifetime spend (cancelled orders excluded),
// deliveries, cancellations and the last order date. Money is stored in paise
// and leaves here in rupees.
app.get("/api/admin/buyers", requireAdmin, async (req, res) => {
  const rows = await q.all(
    `SELECT c.id, c.name, c.email, c.phone, c.city, c.role, c.created_at, c.avatar_url,
            (SELECT COUNT(*)::int FROM orders o WHERE o.buyer_id = c.id) AS order_count,
            (SELECT COALESCE(SUM(o.total), 0)::bigint FROM orders o
              WHERE o.buyer_id = c.id AND o.status <> 'cancelled') AS total_spent,
            (SELECT COUNT(*)::int FROM orders o WHERE o.buyer_id = c.id AND o.status = 'delivered') AS delivered_count,
            (SELECT COUNT(*)::int FROM orders o WHERE o.buyer_id = c.id AND o.status = 'cancelled') AS cancelled_count,
            (SELECT MAX(o.created_at) FROM orders o WHERE o.buyer_id = c.id) AS last_order_at
     FROM companies c
     WHERE c.role = 'buyer'
     ORDER BY c.created_at DESC`
  );
  res.json({
    buyers: rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      phone: r.phone,
      city: r.city,
      role: r.role,
      orderCount: Number(r.order_count) || 0,
      totalSpent: Number(r.total_spent || 0) / 100,
      deliveredCount: Number(r.delivered_count) || 0,
      cancelledCount: Number(r.cancelled_count) || 0,
      lastOrderAt: r.last_order_at ?? null,
      createdAt: r.created_at,
      avatarUrl: r.avatar_url,
    })),
  });
});

async function decideCompany(target, admin, action, reason) {
  if (action === "approved") {
    const matches = target.gst_match_results || {};
    if (!target.gst_certificate || target.gst_document_status !== "uploaded") {
      return { error: "A current GST certificate must be uploaded before approval", status: 409 };
    }
    if (!isValidGstinFormat(target.gstin)) return { error: "A valid-format GSTIN is required before approval", status: 409 };
    if (!["verified", "manual_verified"].includes(target.gst_verification_status) ||
        target.gst_registration_status !== "active" ||
        Object.values(matches).some((value) => value === false)) {
      return { error: "GST verification must confirm an active registration with no detail mismatches", status: 409 };
    }
  }
  if (["rejected", "correction_requested"].includes(action) && !reason) {
    return { error: "Provide a reason for this company decision", status: 400 };
  }
  const verified = action === "approved";
  const suspended = action === "rejected";
  const documentStatus = action === "correction_requested" ? "correction_requested" : target.gst_document_status;
  await q.run(
    `UPDATE companies
        SET verified = $1, suspended = $2, company_approval_status = $3,
            company_approval_reason = $4, company_approved_at = $5, company_approved_by = $6,
            gst_document_status = $7
      WHERE id = $8`,
    verified ? 1 : 0, suspended ? 1 : 0, action, reason || null,
    verified ? now() : null, verified ? admin.id : null, documentStatus, target.id
  );
  await writeGstAudit({
    companyId: target.id,
    actorId: admin.id,
    eventType: "company_approval_decision",
    status: action,
    reason: reason || null,
  });
  if (verified) {
    await notifyCompany(target.id, {
      type: "company_approved",
      title: "Account approved",
      body: "Your company account has been approved and listing tools are now unlocked.",
      entityType: "company",
      entityId: target.id,
      companyId: target.id,
      dedupeKey: `company_approved:${target.id}`,
    });
  } else {
    await notifyCompany(target.id, {
      type: "account_alert",
      title: "Account review update",
      body: action === "rejected"
        ? `Your company was rejected. Reason: ${reason}`
        : action === "correction_requested"
          ? `Corrected GST details or documents are required. ${reason}`
          : "Your registration is still under review.",
      entityType: "company",
      entityId: target.id,
      companyId: target.id,
      dedupeKey: `account_alert:${target.id}:${action}:${now()}`,
    });
  }
  return { verified, suspended, companyApprovalStatus: action };
}

app.post("/api/admin/companies/:cid/decision", requireAdmin, requireCsrf, async (req, res) => {
  const action = str(req.body?.action, 30);
  if (!["approved", "rejected", "correction_requested", "pending"].includes(action)) {
    return res.status(400).json({ error: "Choose approve, reject, request corrections, or return to pending" });
  }
  const reason = str(req.body?.reason, 1000) || null;
  const target = await q.get(
    `SELECT id, gstin, gst_certificate, gst_document_status, gst_verification_status,
            gst_registration_status, gst_match_results
       FROM companies WHERE id = $1 AND role = 'company'`,
    req.params.cid
  );
  if (!target) return res.status(404).json({ error: "Company not found" });
  const decision = await decideCompany(target, req.company, action, reason);
  if (decision.error) return res.status(decision.status).json({ error: decision.error });
  res.json({ ok: true, ...decision });
});

app.post("/api/admin/companies/:cid/verify", requireAdmin, requireCsrf, async (req, res) => {
  const verified = req.body?.verified === true;
  const suspended = req.body?.suspended === true;
  const action = verified ? "approved" : suspended ? "rejected" : "pending";
  const target = await q.get(
    `SELECT id, gstin, gst_certificate, gst_document_status, gst_verification_status,
            gst_registration_status, gst_match_results
       FROM companies WHERE id = $1 AND role = 'company'`,
    req.params.cid
  );
  if (!target) return res.status(404).json({ error: "Company not found" });
  const reason = str(req.body?.reason, 1000) || (action === "rejected" ? "Rejected by administrator" : null);
  const decision = await decideCompany(target, req.company, action, reason);
  if (decision.error) return res.status(decision.status).json({ error: decision.error });
  res.json({ ok: true, verified: decision.verified, suspended: decision.suspended });
});

app.get("/api/admin/products", requireAdmin, async (req, res) => {
  const rows = await q.all(
    `SELECT p.*, c.name AS company_name, c.city AS company_city, c.verified AS company_verified
     FROM products p
     JOIN companies c ON c.id = p.company_id
     ORDER BY CASE WHEN p.approval_status = 'pending' THEN 0 ELSE 1 END, p.created_at DESC`
  );
  res.json({ products: rows.map((p) => adminProductOut(p)) });
});

app.get("/api/admin/products/:pid", requireAdmin, async (req, res) => {
  const row = await q.get(
    `SELECT p.*, c.name AS company_name, c.city AS company_city, c.verified AS company_verified
     FROM products p JOIN companies c ON c.id = p.company_id WHERE p.id = $1`,
    req.params.pid
  );
  if (!row) return res.status(404).json({ error: "Product not found" });
  const history = await q.all(
    `SELECT h.*, c.name AS changed_by_name FROM product_price_history h
     LEFT JOIN companies c ON c.id = h.changed_by
     WHERE h.product_id = $1 ORDER BY h.created_at DESC`,
    row.id
  );
  res.json({
    product: adminProductOut(row),
    history: history.map((entry) => ({
      id: entry.id,
      previousPrice: entry.previous_price == null ? null : entry.previous_price / 100,
      previousPriceDisplay: entry.previous_price == null ? null : "₹" + (entry.previous_price / 100).toLocaleString("en-IN"),
      newPrice: entry.new_price / 100,
      newPriceDisplay: "₹" + (entry.new_price / 100).toLocaleString("en-IN"),
      clisusAdditionalAmount: entry.clisus_additional_amount / 100,
      changedBy: entry.changed_by,
      changedByName: entry.changed_by_name,
      changeType: entry.change_type,
      createdAt: entry.created_at,
    })),
  });
});

app.post("/api/admin/products/:pid/review", requireAdmin, requireCsrf, async (req, res) => {
  const row = await q.get("SELECT * FROM products WHERE id = $1", req.params.pid);
  if (!row) return res.status(404).json({ error: "Product not found" });
  const status = String(req.body?.status || "").toLowerCase();
  if (status !== "approved" && status !== "rejected") {
    return res.status(400).json({ error: "Status must be 'approved' or 'rejected'" });
  }
  const prevFinal = row.final_selling_price ?? row.company_selling_price ?? row.price;
  // The stored amount is in paise; a value from the request is in rupees.
  const amount =
    req.body?.clisusAdditionalAmount == null
      ? (row.clisus_additional_amount ?? 0) / 100
      : Number(req.body.clisusAdditionalAmount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e11) {
    return res.status(400).json({ error: "Enter a valid Clisus amount" });
  }
  const finalPrice = row.company_selling_price + Math.round(amount * 100);
  if (status === "approved") {
    await q.run(
      `UPDATE products SET clisus_additional_amount = $1, final_selling_price = $2, price = $2, approval_status = 'approved', approved_by = $3, approved_at = $4 WHERE id = $5`,
      Math.round(amount * 100), finalPrice, req.company.id, now(), row.id
    );
    // A price the company changed itself was already logged as company_edit
    // when it was submitted; approving it only publishes that change.
    const pendingCompanyEdit = await q.get(
      `SELECT 1 FROM product_price_history
       WHERE product_id = $1 AND change_type = 'company_edit' AND created_at > $2 LIMIT 1`,
      row.id, Number(row.approved_at) || 0
    );
    if (!pendingCompanyEdit) {
      await q.run(
        `INSERT INTO product_price_history (id, product_id, previous_price, new_price, clisus_additional_amount, changed_by, change_type, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,'admin_review',$7)`,
        id(), row.id, prevFinal, finalPrice, Math.round(amount * 100), req.company.id, now()
      );
    }
    await notifyCompany(row.company_id, {
      type: "product_approved",
      title: `Product approved: ${row.name}`,
      body: `${row.name} is now live on the marketplace.`,
      entityType: "product",
      entityId: row.id,
      companyId: row.company_id,
      dedupeKey: `product_approved:${row.id}`,
    });
  } else {
    await q.run(
      `UPDATE products SET approval_status = 'rejected', approved_by = $1, approved_at = $2 WHERE id = $3`,
      req.company.id, now(), row.id
    );
    await q.run(
      `INSERT INTO product_price_history (id, product_id, previous_price, new_price, clisus_additional_amount, changed_by, change_type, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'admin_review',$7)`,
      id(), row.id, prevFinal, prevFinal, row.clisus_additional_amount ?? 0, req.company.id, now()
    );
    await notifyCompany(row.company_id, {
      type: "product_rejected",
      title: `Product rejected: ${row.name}`,
      body: `${row.name} was rejected by the marketplace team.`,
      entityType: "product",
      entityId: row.id,
      companyId: row.company_id,
      dedupeKey: `product_rejected:${row.id}`,
    });
  }
  const updated = await q.get("SELECT * FROM products WHERE id = $1", row.id);
  res.json({ product: adminProductOut(updated) });
});

app.put("/api/admin/products/:pid/pricing", requireAdmin, requireCsrf, async (req, res) => {
  const row = await q.get("SELECT * FROM products WHERE id = $1", req.params.pid);
  if (!row) return res.status(404).json({ error: "Product not found" });
  const amount = Number(req.body?.clisusAdditionalAmount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e11) {
    return res.status(400).json({ error: "Enter a valid Clisus amount" });
  }
  const previousFinal = row.final_selling_price ?? row.company_selling_price ?? row.price;
  const amountPaise = Math.round(amount * 100);
  const finalPrice = row.company_selling_price + amountPaise;
  await q.run(
    `UPDATE products SET clisus_additional_amount = $1, final_selling_price = $2, price = $2 WHERE id = $3`,
    amountPaise, finalPrice, row.id
  );
  await q.run(
    `INSERT INTO product_price_history (id, product_id, previous_price, new_price, clisus_additional_amount, changed_by, change_type, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,'margin_update',$7)`,
    id(), row.id, previousFinal, finalPrice, amountPaise, req.company.id, now()
  );
  await notifyCompany(row.company_id, {
    type: "product_price_updated",
    title: `Price updated: ${row.name}`,
    body: `Your selling price was updated to ₹${(finalPrice / 100).toLocaleString("en-IN")}.`,
    entityType: "product",
    entityId: row.id,
    companyId: row.company_id,
    dedupeKey: `product_price_updated:${row.id}:${amountPaise}`,
  });
  const updated = await q.get("SELECT * FROM products WHERE id = $1", row.id);
  res.json({ product: adminProductOut(updated) });
});

// Admin order queue: every order with its buyer and the seller each line came
// from, newest first. Orders the admin has not verified yet (verified_at NULL)
// are the ones waiting in the review queue.
app.get("/api/admin/orders", requireAdmin, async (req, res) => {
  const orders = await q.all(
    `SELECT o.id, o.buyer_id, o.total, o.created_at, o.status, o.verified_at,
            c.name AS buyer_name
     FROM orders o JOIN companies c ON c.id = o.buyer_id
     ORDER BY o.created_at DESC LIMIT 200`
  );
  const rows = orders.length
    ? await q.all(
        `SELECT oi.order_id, oi.product_id, oi.seller_id, oi.qty, oi.unit_price,
                p.name, p.image, s.name AS seller_name
         FROM order_items oi
         JOIN products p ON p.id = oi.product_id
         JOIN companies s ON s.id = oi.seller_id
         WHERE oi.order_id = ANY($1::text[])`,
        orders.map((o) => o.id)
      )
    : [];
  const out = [];
  for (const o of orders) {
    const suborders =
      o.verified_at == null
        ? []
        : (await ensureSuborders(o.id)).map((s) =>
            suborderOut({
              ...s,
              seller_name: rows.find((r) => r.order_id === o.id && r.seller_id === s.seller_id)?.seller_name || null,
            })
          );
    out.push({
      id: o.id,
      buyerId: o.buyer_id,
      buyerName: o.buyer_name,
      total: o.total / 100,
      createdAt: o.created_at,
      status: o.status,
      verifiedAt: o.verified_at ?? null,
      items: rows
        .filter((r) => r.order_id === o.id)
        .map((r) => ({
          productId: r.product_id,
          name: r.name,
          qty: r.qty,
          unitPrice: r.unit_price / 100,
          sellerId: r.seller_id,
          sellerName: r.seller_name,
          image: r.image || null,
        })),
      sellers: [...new Set(rows.filter((r) => r.order_id === o.id).map((r) => r.seller_name))],
      suborders,
      deliveredCount: suborders.filter((s) => s.status === "delivered").length,
    });
  }
  res.json({ orders: out });
});

// Verification is the admin's gate: it clears the order and only now does the
// selling company receive the order_received notification.
// CONFIRM AND FORWARD: the one admin action that releases a checkout to the
// marketplace. It validates the order, stamps verification, creates one
// suborder per selling company, notifies each seller with its own reference,
// updates the buyer's timeline and appends the audit event. No manual copying.
app.post("/api/admin/orders/:oid/verify", requireAdmin, requireCsrf, async (req, res) => {
  const order = await q.get("SELECT * FROM orders WHERE id = $1", req.params.oid);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status === "cancelled") {
    return res.status(409).json({ error: "This order was cancelled and cannot be forwarded" });
  }
  if (order.verified_at != null) {
    const existing = await ensureSuborders(order.id);
    return res.json({
      ok: true,
      alreadyVerified: true,
      order: { id: order.id, status: order.status, verifiedAt: order.verified_at },
      suborders: existing.map(suborderOut),
    });
  }
  const rows = await q.all(
    `SELECT oi.seller_id, oi.qty, oi.unit_price, p.name AS product_name, p.stock
     FROM order_items oi JOIN products p ON p.id = oi.product_id
     WHERE oi.order_id = $1`,
    order.id
  );
  if (!rows.length) return res.status(400).json({ error: "This order has no lines to forward" });
  // Stock was reserved at checkout, so a zero count is still fulfillable. Only
  // a listing that never declared stock can block the release.
  if (rows.some((r) => r.stock === null)) {
    return res.status(409).json({ error: "A product in this order has no stock count — fix the listing first" });
  }

  const verifiedAt = now();
  await q.run("UPDATE orders SET verified_at = $1, status = $2 WHERE id = $3", verifiedAt, "confirmed", order.id);
  const suborders = await ensureSuborders(order.id);
  const buyer = await q.get("SELECT name FROM companies WHERE id = $1", order.buyer_id);

  const bySeller = new Map();
  for (const row of rows) {
    if (!bySeller.has(row.seller_id)) bySeller.set(row.seller_id, []);
    bySeller.get(row.seller_id).push(row);
  }
  const ref = order.id.slice(0, 8).toUpperCase();
  for (const [sellerId, sellerRows] of bySeller) {
    const summary = sellerRows.map((r) => `${r.qty} × ${r.product_name}`).join(", ");
    const suborder = suborders.find((s) => s.seller_id === sellerId);
    await logOrderEvent({
      orderId: order.id,
      suborderId: suborder?.id || null,
      actorId: req.company.id,
      actorRole: "admin",
      status: "forwarded",
      note: `Confirmed and forwarded · ${summary}`,
    });
    await notifyCompany(sellerId, {
      type: "order_received",
      title: `New order ${ref} to fulfil`,
      body: `${buyer?.name || "A buyer"} ordered ${summary} — confirmed by Clisus and ready for you to accept.`,
      entityType: "order",
      entityId: order.id,
      companyId: order.buyer_id,
      dedupeKey: `order_received:${order.id}:${sellerId}`,
    });
  }
  await notifyCompany(order.buyer_id, {
    type: "order_status_updated",
    title: "Order confirmed by Clisus",
    body: `Order ${ref} was verified and forwarded to ${bySeller.size} selling ${bySeller.size === 1 ? "company" : "companies"}.`,
    entityType: "order",
    entityId: order.id,
    companyId: order.buyer_id,
    dedupeKey: `order_verified:${order.id}`,
  });
  res.json({
    ok: true,
    order: { id: order.id, status: "confirmed", verifiedAt },
    suborders: suborders.map(suborderOut),
  });
});

app.put("/api/admin/orders/:oid/status", requireAdmin, requireCsrf, async (req, res) => {
  const status = String(req.body?.status || "").toLowerCase();
  const reason = str(req.body?.reason, 500) || null;
  const allowed = ["placed", "confirmed", "shipped", "delivered", "cancelled"];
  if (!allowed.includes(status)) return res.status(400).json({ error: "Unknown order status" });
  const order = await q.get("SELECT * FROM orders WHERE id = $1", req.params.oid);
  if (!order) return res.status(404).json({ error: "Order not found" });
  if (order.status === status) {
    return res.json({ ok: true, unchanged: true, order: { id: order.id, status: order.status } });
  }

  const at = now();
  await q.run("UPDATE orders SET status = $1 WHERE id = $2", status, order.id);
  // Overriding the parent must not leave sellers in an impossible state:
  // cancelling closes every undelivered suborder, delivering closes them all.
  if (status === "cancelled") {
    await q.run(
      "UPDATE order_suborders SET status = 'cancelled', updated_at = $1 WHERE order_id = $2 AND status <> 'delivered'",
      at,
      order.id
    );
  }
  if (status === "delivered") {
    await q.run(
      "UPDATE order_suborders SET status = 'delivered', delivered_at = COALESCE(delivered_at, $1), updated_at = $1 WHERE order_id = $2",
      at,
      order.id
    );
  }
  await logOrderEvent({
    orderId: order.id,
    actorId: req.company.id,
    actorRole: "admin",
    status,
    note: reason,
  });

  const sellers = await q.all("SELECT DISTINCT seller_id FROM order_items WHERE order_id = $1", order.id);
  // A status the admin sets before verifying must not reach the sellers.
  const forwarded = order.verified_at != null;
  await notifyCompany(order.buyer_id, {
    type: "order_status_updated",
    title: "Order status updated",
    body: `Your order status changed to ${status}.${reason ? ` Reason: ${reason}` : ""}`,
    entityType: "order",
    entityId: order.id,
    companyId: order.buyer_id,
    dedupeKey: `order_status_updated:${order.id}:${status}`,
  });
  if (forwarded) {
    for (const seller of sellers) {
      await notifyCompany(seller.seller_id, {
        type: "order_status_updated",
        title: "Order status updated",
        body: `Order ${order.id.slice(0, 8).toUpperCase()} changed to ${status}.${reason ? ` Reason: ${reason}` : ""}`,
        entityType: "order",
        entityId: order.id,
        companyId: order.buyer_id,
        dedupeKey: `order_status_updated:${order.id}:${seller.seller_id}:${status}`,
      });
    }
  }
  res.json({ ok: true, order: { id: order.id, status } });
});

function productOut(p) {
  return {
    id: p.id,
    companyId: p.company_id,
    companyName: p.company_name,
    companyCity: p.company_city,
    companyVerified: !!(p.company_verified ?? p.verified),
    name: p.name,
    category: p.category,
    price: p.price / 100,
    priceDisplay: "₹" + (p.price / 100).toLocaleString("en-IN"),
    unit: p.unit,
    moq: p.moq,
    stock: p.stock ?? null,
    description: p.description,
    image: p.image,
    images: p.images || [],
    status: p.status,
    createdAt: p.created_at,
  };
}

function sellerProductOut(p) {
  return {
    ...productOut(p),
    costPrice: p.cost_price == null ? null : p.cost_price / 100,
    companySellingPrice: p.company_selling_price == null ? null : p.company_selling_price / 100,
    finalSellingPrice: p.final_selling_price == null ? p.price / 100 : p.final_selling_price / 100,
    approvalStatus: p.approval_status,
    approvedAt: p.approved_at ?? null,
  };
}

function adminProductOut(p) {
  return {
    ...sellerProductOut(p),
    clisusAdditionalAmount: p.clisus_additional_amount == null ? 0 : p.clisus_additional_amount / 100,
    approvedBy: p.approved_by ?? null,
  };
}

/* ------------------------- static frontend in production -------------------- */
const dist = path.join(__dirname, "..", "dist");
if (IS_PROD && fs.existsSync(dist)) {
  app.use(
    "/img",
    express.static(path.join(ROOT_PUBLIC, "img"), {
      maxAge: "30d",
      immutable: true,
    })
  );
  app.use(express.static(dist));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/")) return next();
    res.sendFile(path.join(dist, "index.html"));
  });
}

// Uploaded product photos, served straight from disk (public product content).
// The /api prefix means the dev-server proxy forwards these without extra config.
app.use("/api/uploads", express.static(UPLOADS_DIR, { maxAge: "7d" }));

app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res
    .status(err?.type === "entity.too.large" ? 413 : 500)
    .json({ error: err?.type === "entity.too.large" ? "Payload too large" : "Something went wrong" });
});

/* --------------------------------- boot ------------------------------------ */
async function bootstrap() {
  try {
    const schema = fs.readFileSync(path.join(__dirname, "schema.postgres.sql"), "utf8");
    await pool.query(schema);
    await seedAdmin();
    // Socket.IO has to share the HTTP server, otherwise emitToUser has no io
    // and the browser's /socket.io handshake 404s (no live notifications).
    const httpServer = createServer(app);
    initRealtime(httpServer, { pool, sha256, now });
    // Drain the push outbox: immediately on boot (anything queued before a
    // restart) and then every 15s with retry/backoff.
    if (pushService.startWorker()) console.log("Web Push enabled (VAPID configured)");
    httpServer.listen(PORT, HOST, () => console.log(`Clisus API on http://${HOST}:${PORT} (PostgreSQL)`));
  } catch (err) {
    console.error("Failed to start API:", err.message);
    if (err.code === "28P01" || err.code === "ECONNREFUSED" || err.code === "3D000") {
      console.error("Hint: set DATABASE_URL in clisus-app/.env (see .env.example) and ensure PostgreSQL is running.");
    }
    process.exit(1);
  }
}

// Tests import this module and drive `app` through supertest with no listener:
// the harness creates its own database, applies the schema and injects a fake
// mailer, so boot (schema + admin seed + listen) is skipped under Vitest.
export { app, pool, scryptHash, setGoogleVerifier, setGstVerificationProvider, pushService, notificationService };

if (!process.env.VITEST) bootstrap();
