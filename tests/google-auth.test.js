/*
 * Clisus Google Sign-In + email authentication test suite (Vitest + Supertest).
 *
 * Covers the mandated acceptance cases: new Google registration, existing
 * Google login, existing email/password login, email OTP verification,
 * account linking, duplicate-email handling, invalid Google tokens, suspended
 * accounts, buyer/company role permissions, admin protection — plus the
 * forgot/reset password flow and CSRF on the Google endpoint.
 *
 * Harness notes (same shape as auth-otp.test.js):
 *  - tests/setup.js points DATABASE_URL at a throwaway `clisus_test` database
 *    and applies server/schema.postgres.sql before this module loads;
 *  - the mailer is replaced with a test double (server/email.js setMailer) —
 *    no real email leaves the machine and tests read the issued code;
 *  - Google verification is stubbed through the server's setGoogleVerifier
 *    seam so the suite never talks to Google; the claim policy (issuer,
 *    email_verified, sub/email presence) still runs server-side on every
 *    request, and one case exercises the real google-auth-library verifier
 *    against a malformed token;
 *  - every request carries a small cookie jar (session + csrf double-submit),
 *    exactly like the browser client does.
 */
import crypto from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, pool, scryptHash, resetRateLimits, setGoogleVerifier } from "../server/index.js";
import { setMailer } from "../server/email.js";

/* ------------------------------- test doubles ----------------------------------------------------------------- */
const inbox = [];
setMailer({
  async sendVerificationEmail(msg) {
    inbox.push(msg);
  },
});
const lastMail = () => inbox[inbox.length - 1];
const wrongOf = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
const PW = "Sup3rSecret!pw";
const NEW_PW = "N3wPassw0rd!x";
const ADMIN_EMAIL = "admin@clisus.com";
const ADMIN_PW = process.env.TEST_ADMIN_PASSWORD;
const CLIENT_ID = "test-client-id.apps.googleusercontent.com";

const ENV_DEFAULTS = {
  RATE_AUTH_MAX: "1000",
  RATE_LOGIN_MAX: "1000",
  RATE_OTP_VERIFY_MAX: "1000",
  RATE_OTP_RESEND_MAX: "1000",
  OTP_RESEND_COOLDOWN_MS: "0",
  OTP_RESEND_ACCOUNT_MAX: "100",
  // This suite signs in with passwords directly; the full OTP acceptance
  // matrix lives in auth-otp.test.js (one OTP-on chain is repeated here as
  // part of the Google-linking flow).
  OTP_ENABLED: "0",
  GOOGLE_CLIENT_ID: CLIENT_ID,
};

beforeEach(() => {
  Object.assign(process.env, ENV_DEFAULTS);
  resetRateLimits();
  setGoogleVerifier(null);
  inbox.length = 0;
});
afterEach(() => {
  Object.assign(process.env, ENV_DEFAULTS);
  resetRateLimits();
  setGoogleVerifier(null);
  inbox.length = 0;
});
afterAll(async () => {
  await pool.end();
});

/* -------------------------------- utilities -------------------------------- */
function makeClient() {
  const jar = new Map();
  const send = async (method, url, body) => {
    let r = request(app)[method](url);
    if (jar.size) r = r.set("Cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    if (jar.has("csrf")) r = r.set("X-CSRF-Token", jar.get("csrf"));
    if (body !== undefined) r = r.send(body);
    const res = await r;
    for (const c of res.headers["set-cookie"] || []) {
      const [pair] = c.split(";");
      const eq = pair.indexOf("=");
      const key = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1);
      if (val) jar.set(key, val);
      else jar.delete(key);
    }
    return res;
  };
  return {
    get: (u) => send("get", u),
    post: (u, b) => send("post", u, b),
    put: (u, b) => send("put", u, b),
    delete: (u, b) => send("delete", u, b),
    jar,
  };
}

async function newClient() {
  const c = makeClient();
  await c.get("/api/auth/me"); // primes the csrf cookie, like the SPA does
  return c;
}

const uniqueEmail = (prefix) => `${prefix}.${crypto.randomUUID().slice(0, 8)}@example.com`;

async function seedCompany(email, password, { role = "company", suspended = 0, emailVerified = 1, googleSub = null } = {}) {
  const cid = crypto.randomUUID();
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, suspended, google_sub, email_verified, two_fa_enabled, created_at)
     VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8,0,$9)`,
    [cid, email.split("@")[0], email, scryptHash(password), role, suspended, googleSub, emailVerified ? 1 : 0, Date.now()]
  );
  return cid;
}

const gPayload = (over = {}) => ({
  sub: `g-${crypto.randomUUID()}`,
  email: "google.user@example.com",
  email_verified: true,
  name: "Google User",
  iss: "accounts.google.com",
  ...over,
});
const stubGoogle = (payload) => setGoogleVerifier(async () => payload);

const companyByName = async (email) =>
  (await pool.query("SELECT * FROM companies WHERE email = $1", [email])).rows[0];
const countByEmail = async (email) =>
  (await pool.query("SELECT COUNT(*)::int AS n FROM companies WHERE email = $1", [email])).rows[0].n;
const adminCount = async () =>
  (await pool.query("SELECT COUNT(*)::int AS n FROM companies WHERE role = 'admin'")).rows[0].n;

// The boot admin, created on demand (same pattern as notifications.test.js):
// bootstrap() only runs when the server actually listens, so tests seed it.
async function ensureAdmin() {
  const email = process.env.ADMIN_EMAIL || ADMIN_EMAIL;
  const password = ADMIN_PW;
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, email_verified, created_at)
     VALUES ($1,'Clisus Admin',$2,$3,1,'admin',0,1,$4)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email, scryptHash(password), Date.now()]
  );
  return { email, password };
}

const PRODUCT = {
  name: "Solar Panel X", category: "Renewable Energy & Solar", price: 100000,
  unit: "kg", moq: 1, stock: 10, description: "test listing",
};

/* ============================ configuration ============================= */
describe("Google sign-in configuration", () => {
  it("refuses with 503 and reports a null clientId when GOOGLE_CLIENT_ID is unset", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    const c = await newClient();
    const cfg = await c.get("/api/auth/google/config");
    expect(cfg.status).toBe(200);
    expect(cfg.body.clientId).toBeNull();

    const res = await c.post("/api/auth/google", { credential: "whatever" });
    expect(res.status).toBe(503);
  });

  it("serves the configured clientId to the frontend", async () => {
    const c = await newClient();
    const cfg = await c.get("/api/auth/google/config");
    expect(cfg.status).toBe(200);
    expect(cfg.body.clientId).toBe(CLIENT_ID);
  });
});

/* ========================== account creation ============================= */
describe("New Google registration", () => {
  it("creates a new buyer account with a verified email and the google provider", async () => {
    const email = uniqueEmail("gbuyer");
    const payload = gPayload({ email, name: "G Buyer" });
    stubGoogle(payload);
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "signed-id-token", kind: "buyer" });
    expect(res.status).toBe(200);
    expect(res.body.company.role).toBe("buyer");
    expect(res.body.company.googleLinked).toBe(true);

    const row = await companyByName(email);
    expect(row).toBeTruthy();
    expect(row.role).toBe("buyer");
    expect(row.auth_provider).toBe("google");
    expect(row.email_verified).toBe(1);
    expect(row.google_sub).toBe(payload.sub);

    // the session the endpoint issued really authenticates
    const me = await c.get("/api/auth/me");
    expect(me.body.company?.id).toBe(row.id);
  });

  it("creates a company account pending approval and notifies the admins", async () => {
    // The notification feed is written per admin account, so the admin must
    // exist BEFORE the event: with no admin row there is no recipient and no
    // notification to assert on. (Creating it afterwards tested ordering, not
    // the contract.)
    const adminCreds = await ensureAdmin();
    const email = uniqueEmail("gco");
    const name = `GoogleCo ${crypto.randomUUID().slice(0, 6)}`;
    stubGoogle(gPayload({ email, name }));
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok", kind: "company" });
    expect(res.status).toBe(200);
    expect(res.body.company.role).toBe("company");
    expect(res.body.company.verified).toBe(false); // pending admin review

    const row = await companyByName(email);
    expect(row.verified).toBe(0);
    expect(row.email_verified).toBe(1);
    expect(row.auth_provider).toBe("google");

    // the admin bell carries the registration event, like form sign-ups
    const admin = await newClient();
    const login = await admin.post("/api/auth/login", { email: adminCreds.email, password: adminCreds.password });
    expect(login.status).toBe(200);
    const feed = await admin.get("/api/admin/notifications/feed?limit=50");
    expect(feed.status).toBe(200);
    expect(feed.body.items.some((n) => n.type === "company_registration" && n.title.includes(name))).toBe(true);
  });

  it("never creates an admin account — neither the kind nor a token claim can grant it", async () => {
    const email = uniqueEmail("gadmin");
    stubGoogle(gPayload({ email, role: "admin" })); // hostile claim inside the token
    const c = await newClient();
    const before = await adminCount();
    const res = await c.post("/api/auth/google", { credential: "tok", kind: "admin" }); // hostile kind
    expect(res.status).toBe(200);
    expect(res.body.company.role).toBe("company"); // whitelist fell back to the safe default

    const row = await companyByName(email);
    expect(row.role).toBe("company");
    // no new admin appeared — whatever admins already existed, still do
    expect(await adminCount()).toBe(before);
  });
});

/* ======================= existing Google login =========================== */
describe("Existing Google login", () => {
  it("returns the same account on every Google sign-in — no duplicate rows", async () => {
    const email = uniqueEmail("grepeat");
    const payload = gPayload({ email });
    stubGoogle(payload);
    const c1 = await newClient();
    const first = await c1.post("/api/auth/google", { credential: "tok" });
    expect(first.status).toBe(200);

    stubGoogle(payload); // same subject again
    const c2 = await newClient();
    const second = await c2.post("/api/auth/google", { credential: "tok" });
    expect(second.status).toBe(200);
    expect(second.body.company.id).toBe(first.body.company.id);
    expect(await countByEmail(email)).toBe(1);
  });

  it("refuses a second Google identity claiming an already-linked email (409, one row kept)", async () => {
    const email = uniqueEmail("gdupe");
    const first = gPayload({ email });
    stubGoogle(first);
    const c = await newClient();
    await c.post("/api/auth/google", { credential: "tok" });

    const second = gPayload({ email }); // different sub, same address
    stubGoogle(second);
    const res = await c.post("/api/auth/google", { credential: "tok2" });
    expect(res.status).toBe(409);

    expect(await countByEmail(email)).toBe(1);
    const row = await companyByName(email);
    expect(row.google_sub).toBe(first.sub); // original link untouched
  });
});

/* ========================= account linking =============================== */
describe("Account linking", () => {
  it("links Google to an existing verified password account — password login keeps working", async () => {
    const email = uniqueEmail("linkok");
    await seedCompany(email, PW, { emailVerified: 1 });
    const payload = gPayload({ email });
    stubGoogle(payload);
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(200);
    expect(res.body.company.googleLinked).toBe(true);

    const row = await companyByName(email);
    expect(row.google_sub).toBe(payload.sub);
    expect(row.auth_provider).toBe("both");
    expect(await countByEmail(email)).toBe(1);

    // the existing email/password login path is untouched by linking
    const c2 = await newClient();
    const login = await c2.post("/api/auth/login", { email, password: PW });
    expect(login.status).toBe(200);
    expect(login.body.company.id).toBe(row.id);
  });

  it("refuses to link an unverified password account (409) — no takeover", async () => {
    const email = uniqueEmail("linkno");
    await seedCompany(email, PW, { emailVerified: 0 });
    stubGoogle(gPayload({ email }));
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(409);

    const row = await companyByName(email);
    expect(row.google_sub).toBeNull(); // nothing was linked
    expect(row.auth_provider).toBe("password");
    expect(await countByEmail(email)).toBe(1);

    // password login for that account still works
    const login = await c.post("/api/auth/login", { email, password: PW });
    expect(login.status).toBe(200);
  });
});

/* ===================== email OTP (preserved flow) ======================== */
describe("Email OTP verification", () => {
  it("register → OTP → session; the OTP-verified address can then link Google", async () => {
    process.env.OTP_ENABLED = "1";
    const email = uniqueEmail("otplink");
    const c = await newClient();

    const reg = await c.post("/api/auth/register", { name: "OTP Linker", email, password: PW, kind: "buyer" });
    expect(reg.status).toBe(201);
    expect(reg.body.requiresOtp).toBe(true);
    expect(reg.body.challengeId).toBeTruthy();
    expect(reg.body.company).toBeUndefined(); // no session before the code
    expect((await c.get("/api/auth/me")).body.company).toBeNull(); // signed out until OTP

    const verify = await c.post("/api/auth/mfa/verify", {
      challengeId: reg.body.challengeId,
      code: lastMail().code,
    });
    expect(verify.status).toBe(200);
    expect(verify.body.company.email).toBe(email);
    expect((await c.get("/api/auth/me")).body.company?.id).toBe(verify.body.company.id);

    // the emailed code proved the address — now Google may link to it
    const row = await companyByName(email);
    expect(row.email_verified).toBe(1);

    const payload = gPayload({ email });
    stubGoogle(payload);
    const c2 = await newClient();
    const res = await c2.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(200);
    expect(res.body.company.id).toBe(verify.body.company.id);
    const linked = await companyByName(email);
    expect(linked.google_sub).toBe(payload.sub);
    expect(linked.auth_provider).toBe("both");
    expect(await countByEmail(email)).toBe(1);
  });
});

/* ===================== invalid tokens & claims =========================== */
describe("Invalid Google tokens", () => {
  it("rejects a malformed token through Google's real library verifier (401)", async () => {
    // no stub: exercises the default google-auth-library implementation
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "not-a-jwt-at-all" });
    expect(res.status).toBe(401);
    expect(res.body.error).toContain("Google sign-in failed");
  });

  it("rejects a credential whose email is not Google-verified (401) and creates nothing", async () => {
    const email = uniqueEmail("unverified");
    stubGoogle(gPayload({ email, email_verified: false }));
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(401);
    expect(await countByEmail(email)).toBe(0);
  });

  it("rejects a credential from a non-Google issuer (401)", async () => {
    const email = uniqueEmail("fakeiss");
    stubGoogle(gPayload({ email, iss: "https://evil.example.com" }));
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(401);
    expect(await countByEmail(email)).toBe(0);
  });
});

/* ======================= suspended & admin =============================== */
describe("Suspended accounts", () => {
  it("blocks Google sign-in for an account suspended by the admin — no session", async () => {
    const email = uniqueEmail("gsusp");
    const sub = `g-${crypto.randomUUID()}`;
    await seedCompany(email, PW, { suspended: 1, googleSub: sub });
    stubGoogle(gPayload({ email, sub }));
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("suspended");
    expect((await c.get("/api/auth/me")).body.company).toBeNull(); // no session
  });

  it("blocks a suspended password account discovered by email and does not link it", async () => {
    const email = uniqueEmail("gsusp2");
    await seedCompany(email, PW, { suspended: 1, emailVerified: 1 });
    stubGoogle(gPayload({ email }));
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(403);
    const row = await companyByName(email);
    expect(row.google_sub).toBeNull(); // no link happened
  });
});

describe("Admin protection", () => {
  it("refuses Google sign-in for the admin account; password sign-in still works", async () => {
    const adminCreds = await ensureAdmin();
    stubGoogle(gPayload({ email: adminCreds.email }));
    const c = await newClient();
    const res = await c.post("/api/auth/google", { credential: "tok" });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("email and password");

    const row = await companyByName(adminCreds.email);
    expect(row.role).toBe("admin");
    expect(row.google_sub).toBeNull();

    const login = await c.post("/api/auth/login", { email: adminCreds.email, password: adminCreds.password });
    expect(login.status).toBe(200);
    expect(login.body.company.role).toBe("admin");
  });
});

/* ========================= role permissions ============================== */
describe("Buyer & company permissions", () => {
  it("a Google-created buyer cannot list products", async () => {
    stubGoogle(gPayload({ email: uniqueEmail("gbuy") }));
    const c = await newClient();
    const res0 = await c.post("/api/auth/google", { credential: "tok", kind: "buyer" });
    expect(res0.body.company.role).toBe("buyer");

    const res = await c.post("/api/my/products", PRODUCT);
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("buyer");
  });

  it("a Google-created company stays pending — no listing until an admin approves", async () => {
    stubGoogle(gPayload({ email: uniqueEmail("gpend") }));
    const c = await newClient();
    const reg = await c.post("/api/auth/google", { credential: "tok", kind: "company" });
    expect(reg.body.company.verified).toBe(false);

    const res = await c.post("/api/my/products", PRODUCT);
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("approval");
  });
});

/* ===================== forgot / reset password =========================== */
describe("Forgot & reset password", () => {
  it("answers identically for known and unknown addresses (no enumeration)", async () => {
    const c = await newClient();

    const ghost = await c.post("/api/auth/forgot", { email: uniqueEmail("ghost") });
    expect(ghost.status).toBe(200);
    expect(ghost.body.ok).toBe(true);
    expect(inbox.length).toBe(0); // nothing was sent for an unknown address

    const email = uniqueEmail("alice");
    await seedCompany(email, PW, { emailVerified: 0 });
    const known = await c.post("/api/auth/forgot", { email });
    expect(known.status).toBe(200);
    expect(known.body.ok).toBe(true);
    expect(inbox.length).toBe(1);

    // the reset endpoint fails the same way for an unknown address and a
    // wrong code — the form cannot be used to probe which emails exist
    const ghostReset = await c.post("/api/auth/reset", {
      email: "nobody@example.com", code: "123456", newPassword: NEW_PW,
    });
    const wrongReset = await c.post("/api/auth/reset", {
      email, code: wrongOf(lastMail().code), newPassword: NEW_PW,
    });
    expect(ghostReset.status).toBe(400);
    expect(wrongReset.status).toBe(400);
    expect(ghostReset.body.error).toBe(wrongReset.body.error);

    // the failed attempts did not change the password
    const login = await c.post("/api/auth/login", { email, password: PW });
    expect(login.status).toBe(200);
  });

  it("resets the password with the emailed code, verifies the address and revokes sessions", async () => {
    const email = uniqueEmail("resetme");
    await seedCompany(email, PW, { emailVerified: 0 });

    // an existing session must be evicted by the reset
    const victim = await newClient();
    const login = await victim.post("/api/auth/login", { email, password: PW });
    expect(login.status).toBe(200);
    expect((await victim.get("/api/auth/me")).body.company?.id).toBe(login.body.company.id);

    const c = await newClient();
    await c.post("/api/auth/forgot", { email });
    expect(inbox.length).toBe(1);
    const code = lastMail().code;

    const res = await c.post("/api/auth/reset", { email, code, newPassword: NEW_PW });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const row = await companyByName(email);
    expect(row.email_verified).toBe(1); // the code proved the address

    // old password dead, new password alive (OTP off in this suite)
    const oldLogin = await newClient();
    expect((await oldLogin.post("/api/auth/login", { email, password: PW })).status).toBe(401);
    const newLogin = await newClient();
    expect((await newLogin.post("/api/auth/login", { email, password: NEW_PW })).status).toBe(200);

    // the pre-reset session no longer authenticates
    expect((await victim.get("/api/auth/me")).body.company).toBeNull();
  });

  it("consumes the reset code — a replayed code is refused", async () => {
    const email = uniqueEmail("replay");
    await seedCompany(email, PW, { emailVerified: 1 });
    const c = await newClient();
    await c.post("/api/auth/forgot", { email });
    const code = lastMail().code;

    const first = await c.post("/api/auth/reset", { email, code, newPassword: NEW_PW });
    expect(first.status).toBe(200);

    const replay = await c.post("/api/auth/reset", { email, code, newPassword: "Another1!pw" });
    expect(replay.status).toBe(400); // consumed → generic failure

    // the password is still the first new one
    const c2 = await newClient();
    expect((await c2.post("/api/auth/login", { email, password: NEW_PW })).status).toBe(200);
  });
});

/* ================================= CSRF ================================== */
describe("CSRF protection", () => {
  it("rejects Google sign-in without the double-submit token", async () => {
    stubGoogle(gPayload({ email: uniqueEmail("csrf") }));
    const res = await request(app).post("/api/auth/google").send({ credential: "tok" });
    expect(res.status).toBe(403);
  });
});
