/*
 * Clisus email-OTP authentication test suite (Vitest + Supertest).
 *
 * Cases 1–14 are the mandated acceptance tests; extras cover input validation,
 * CSRF, suspended accounts and HMAC-only storage.
 *
 * Harness notes:
 *  - tests/setup.js points DATABASE_URL at a throwaway `clisus_test` database
 *    and applies server/schema.postgres.sql before this module loads;
 *  - the mailer is replaced with a test double (server/email.js setMailer), so
 *    no real email leaves the machine and tests can read the issued code;
 *  - every request carries a small cookie jar (session + csrf double-submit),
 *    exactly like the browser client does.
 */
import crypto from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, pool, scryptHash, resetRateLimits } from "../server/index.js";
import { setMailer } from "../server/email.js";

/* ------------------------------- test doubles ------------------------------ */
const inbox = []; // captured outgoing verification emails
let failDelivery = false;
setMailer({
  async sendVerificationEmail(msg) {
    if (failDelivery) throw new Error("smtp connection refused (test double)");
    inbox.push(msg);
  },
});

const lastMail = () => inbox[inbox.length - 1];
const wrongOf = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
const PW = "Sup3rSecret!pw";

const LIMIT_DEFAULTS = {
  RATE_AUTH_MAX: "1000",
  RATE_LOGIN_MAX: "1000",
  RATE_OTP_VERIFY_MAX: "1000",
  RATE_OTP_RESEND_MAX: "1000",
  // suite defaults (tests/setup.js): no cooldown, generous account cap
  OTP_RESEND_COOLDOWN_MS: "0",
  OTP_RESEND_ACCOUNT_MAX: "100",
  // the OTP flow itself: on for this suite, unless a test turns it off
  OTP_ENABLED: "1",
};

beforeEach(() => {
  process.env.OTP_ENABLED = "1";
  resetRateLimits();
  failDelivery = false;
});
afterEach(() => {
  Object.assign(process.env, LIMIT_DEFAULTS);
  resetRateLimits();
  failDelivery = false;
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

async function seedCompany(email, password, { suspended = 0 } = {}) {
  const cid = crypto.randomUUID();
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, suspended, two_fa_enabled, created_at)
     VALUES ($1,$2,$3,$4,1,'company',$5,1,$6)`,
    [cid, email.split("@")[0], email, scryptHash(password), suspended, Date.now()]
  );
  return cid;
}

async function startLogin(c, email, password = PW) {
  return c.post("/api/auth/login", { email, password });
}

/** Full password + OTP login — used by tests that simply need a session. */
async function fullLogin(c, email, password = PW) {
  const login = await startLogin(c, email, password);
  expect(login.status).toBe(200);
  const v = await c.post("/api/auth/mfa/verify", {
    challengeId: login.body.challengeId,
    code: lastMail().code,
  });
  expect(v.status).toBe(200);
  return v.body.company;
}

const sessionCookies = (res) =>
  (res.headers["set-cookie"] || []).filter((c) => c.startsWith("clisus_session="));

/* ------------------------------ 1–3: happy path ---------------------------- */

it("1. correct password sends an OTP but does not create a login session", async () => {
  const email = "otp-login@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();

  const before = inbox.length;
  const res = await startLogin(c, email);

  expect(res.status).toBe(200);
  expect(res.body.requiresOtp).toBe(true);
  expect(res.body.challengeId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(res.body.maskedEmail).not.toContain("otp-login");
  expect(inbox.length).toBe(before + 1);
  // the OTP must never appear in a server-supplied response
  expect(JSON.stringify(res.body)).not.toContain(lastMail().code);
  // no session cookie after password verification alone
  expect(sessionCookies(res)).toHaveLength(0);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

it("2. incorrect password does not send an OTP", async () => {
  const email = "wrongpw@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();

  const before = inbox.length;
  const res = await startLogin(c, email, "DefinitelyWrong!9");

  expect(res.status).toBe(401);
  expect(res.body.error).toBe("Incorrect email or password");
  expect(inbox.length).toBe(before);
  expect(sessionCookies(res)).toHaveLength(0);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

it("3. correct OTP creates an authenticated session", async () => {
  const email = "goodotp@clisus-test.com";
  const cid = await seedCompany(email, PW);
  const c = await newClient();

  const login = await startLogin(c, email);
  expect(login.status).toBe(200);
  const code = lastMail().code;
  expect(code).toMatch(/^\d{6}$/);

  const v = await c.post("/api/auth/mfa/verify", { challengeId: login.body.challengeId, code });
  expect(v.status).toBe(200);
  expect(v.body.company.id).toBe(cid);
  expect(JSON.stringify(v.body)).not.toContain(code);

  const cookie = sessionCookies(v).join(";");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Lax");

  const me = await c.get("/api/auth/me");
  expect(me.body.company.id).toBe(cid);
});

/* ------------------------------ 4–7: rejection ----------------------------- */

it("4. incorrect OTP is rejected", async () => {
  const email = "badcode@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();

  const login = await startLogin(c, email);
  const code = lastMail().code;
  const v = await c.post("/api/auth/mfa/verify", {
    challengeId: login.body.challengeId,
    code: wrongOf(code),
  });

  expect(v.status).toBe(401);
  expect(v.body.error).toMatch(/Incorrect code/);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

it("5. expired OTP is rejected", async () => {
  const email = "expired@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();

  const login = await startLogin(c, email);
  const code = lastMail().code;
  await pool.query("UPDATE otp_challenges SET expires_at = $1 WHERE id = $2", [
    Date.now() - 1000,
    login.body.challengeId,
  ]);

  const v = await c.post("/api/auth/mfa/verify", { challengeId: login.body.challengeId, code });
  expect(v.status).toBe(400);
  expect(v.body.error).toMatch(/expired/i);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

it("6. an OTP cannot be used twice", async () => {
  const email = "once@clisus-test.com";
  const cid = await seedCompany(email, PW);
  const c = await newClient();

  const login = await startLogin(c, email);
  const code = lastMail().code;
  const first = await c.post("/api/auth/mfa/verify", { challengeId: login.body.challengeId, code });
  expect(first.status).toBe(200);

  const second = await c.post("/api/auth/mfa/verify", { challengeId: login.body.challengeId, code });
  expect(second.status).toBe(400);
  expect(second.body.error).toMatch(/already been used/i);

  const sessions = await pool.query("SELECT COUNT(*)::int AS n FROM sessions WHERE company_id = $1", [cid]);
  expect(sessions.rows[0].n).toBe(1); // the replay created nothing
});

it("7. five incorrect attempts invalidate the challenge", async () => {
  const email = "attempts@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();

  const login = await startLogin(c, email);
  const code = lastMail().code;
  const wrong = wrongOf(code);

  for (let i = 1; i <= 4; i++) {
    const r = await c.post("/api/auth/mfa/verify", { challengeId: login.body.challengeId, code: wrong });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(new RegExp(`${5 - i} attempt`));
  }
  const fifth = await c.post("/api/auth/mfa/verify", { challengeId: login.body.challengeId, code: wrong });
  expect(fifth.status).toBe(429);
  expect(fifth.body.error).toMatch(/Too many incorrect codes/i);

  // challenge is dead: even the genuinely correct code no longer works
  const after = await c.post("/api/auth/mfa/verify", { challengeId: login.body.challengeId, code });
  expect(after.status).toBe(400);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

/* ---------------------------- 8–10: challenge lifecycle --------------------- */

it("8. resending an OTP invalidates the previous challenge", async () => {
  const email = "resend@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();

  const login = await startLogin(c, email);
  const firstChallenge = login.body.challengeId;
  const firstCode = lastMail().code;

  const resend = await c.post("/api/auth/otp/resend", { challengeId: firstChallenge });
  expect(resend.status).toBe(200);
  expect(resend.body.challengeId).not.toBe(firstChallenge);
  const secondCode = lastMail().code;
  expect(secondCode).not.toBe(firstCode);
  expect(JSON.stringify(resend.body)).not.toContain(secondCode);

  // old challenge + old code are void
  const stale = await c.post("/api/auth/mfa/verify", { challengeId: firstChallenge, code: firstCode });
  expect(stale.status).toBe(400);
  expect(stale.body.error).toMatch(/no longer valid/i);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();

  // the new challenge + new code work
  const good = await c.post("/api/auth/mfa/verify", {
    challengeId: resend.body.challengeId,
    code: secondCode,
  });
  expect(good.status).toBe(200);
});

it("9. simultaneous verification requests cannot consume one OTP twice", async () => {
  const email = "race@clisus-test.com";
  const cid = await seedCompany(email, PW);
  const c = await newClient();

  const login = await startLogin(c, email);
  const challengeId = login.body.challengeId;
  const code = lastMail().code;

  const [a, b] = await Promise.all([
    c.post("/api/auth/mfa/verify", { challengeId, code }),
    c.post("/api/auth/mfa/verify", { challengeId, code }),
  ]);

  const statuses = [a.status, b.status];
  expect(statuses.filter((s) => s === 200)).toHaveLength(1);
  expect(statuses.filter((s) => s !== 200)).toHaveLength(1);

  const sessions = await pool.query("SELECT COUNT(*)::int AS n FROM sessions WHERE company_id = $1", [cid]);
  expect(sessions.rows[0].n).toBe(1);
});

it("10. email delivery failure does not grant access", async () => {
  const email = "mailfail@clisus-test.com";
  const cid = await seedCompany(email, PW);
  const c = await newClient();

  failDelivery = true;
  const before = inbox.length;
  const res = await startLogin(c, email);

  expect(res.status).toBe(500);
  expect(inbox.length).toBe(before);
  expect(sessionCookies(res)).toHaveLength(0);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();

  // the challenge that was created during the failed send is voided
  const ch = await pool.query(
    "SELECT * FROM otp_challenges WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1",
    [cid]
  );
  expect(ch.rows[0]).toBeTruthy();
  expect(ch.rows[0].invalidated_at).toBeTruthy();

  // even guessing the code cannot pass against a voided challenge
  const v = await c.post("/api/auth/mfa/verify", { challengeId: ch.rows[0].id, code: "123456" });
  expect(v.status).toBe(400);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

/* -------------------------- 11–13: authorization --------------------------- */

it("11. unauthenticated users cannot access protected API routes", async () => {
  const c = await newClient();
  const guarded = [
    ["get", "/api/my/products"],
    ["post", "/api/my/products"],
    ["put", "/api/my/products/x"],
    ["delete", "/api/my/products/x"],
    ["get", "/api/my/rfqs"],
    ["get", "/api/my/quotations"],
    ["post", "/api/rfqs"],
    ["get", "/api/admin/companies"],
    ["post", "/api/account/2fa/enable"],
  ];
  for (const [method, url] of guarded) {
    const res = await c[method](url, method === "get" ? undefined : {});
    expect(res.status, `${method.toUpperCase()} ${url}`).toBe(401);
  }
  // and the session-less me endpoint simply reports no company
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

it("12. one company cannot access another company's private RFQs or quotations", async () => {
  const aEmail = "buyer@acme-test.com";
  const bEmail = "maker@beta-test.com";
  const aId = await seedCompany(aEmail, PW);
  const bId = await seedCompany(bEmail, PW);
  const ca = await newClient();
  const cb = await newClient();
  await fullLogin(ca, aEmail);
  await fullLogin(cb, bEmail);

  // A posts an RFQ (a spoofed companyId in the body must be ignored)
  const rfqRes = await ca.post("/api/rfqs", { title: "500 LPH RO + ZLD skid", quantity: 2, companyId: bId });
  expect(rfqRes.status).toBe(201);
  const aRfqId = rfqRes.body.rfq.id;
  const stored = await pool.query("SELECT company_id FROM rfqs WHERE id = $1", [aRfqId]);
  expect(stored.rows[0].company_id).toBe(aId); // ownership comes from the session

  // B can't read it, and it never shows up in B's private lists
  expect((await cb.get(`/api/rfqs/${aRfqId}`)).status).toBe(404);
  expect((await cb.get("/api/my/rfqs")).body.rfqs.map((r) => r.id)).not.toContain(aRfqId);
  expect((await cb.get("/api/my/quotations")).body.quotations).toHaveLength(0);

  // B posts its own RFQ; A (a different company) quotes on it
  const bRfqRes = await cb.post("/api/rfqs", { title: "Ambient air monitoring AMC" });
  expect(bRfqRes.status).toBe(201);
  const bRfqId = bRfqRes.body.rfq.id;
  const quote = await ca.post(`/api/rfqs/${bRfqId}/quotations`, { price: 125000, notes: "incl. calibration" });
  expect(quote.status).toBe(201);
  expect(quote.body.quotation.companyId).toBe(aId); // seller id from session, not body

  // scoping: each company sees only what it owns
  const bMine = await cb.get("/api/my/rfqs");
  const bOwned = bMine.body.rfqs.find((r) => r.id === bRfqId);
  expect(bOwned.quotations).toHaveLength(1);
  expect(bOwned.quotations[0].companyId).toBe(aId);

  const aSent = await ca.get("/api/my/quotations");
  expect(aSent.body.quotations.map((q) => q.rfqId)).toContain(bRfqId);
  const bSent = await cb.get("/api/my/quotations");
  expect(bSent.body.quotations).toHaveLength(0);

  // symmetric isolation + no self-quoting
  expect((await ca.get(`/api/rfqs/${bRfqId}`)).status).toBe(404);
  expect((await cb.post(`/api/rfqs/${bRfqId}/quotations`, { price: 1 })).status).toBe(400);
});

it("13. logout invalidates the session", async () => {
  const email = "logout@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();
  await fullLogin(c, email);

  expect((await c.get("/api/auth/me")).body.company).not.toBeNull();
  const token = c.jar.get("clisus_session");
  expect(token).toBeTruthy();

  const out = await c.post("/api/auth/logout", {});
  expect(out.status).toBe(200);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();

  // replaying the old cookie hits a deleted row server-side
  const replay = await request(app).get("/api/auth/me").set("Cookie", `clisus_session=${token}`);
  expect(replay.body.company).toBeNull();
});

it("14. rate limits prevent excessive OTP requests and verification attempts", async () => {
  const email = "ratelimit@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();

  // per-IP cap on login (which issues OTPs)
  process.env.RATE_LOGIN_MAX = "2";
  expect((await startLogin(c, email)).status).toBe(200);
  expect((await startLogin(c, email)).status).toBe(200);
  const blocked = await startLogin(c, email);
  expect(blocked.status).toBe(429);
  expect(sessionCookies(blocked)).toHaveLength(0);

  // per-IP cap on OTP verification
  process.env.RATE_LOGIN_MAX = "1000";
  const fresh = await startLogin(c, email);
  expect(fresh.status).toBe(200);
  const code = lastMail().code;
  const cid = fresh.body.challengeId;

  process.env.RATE_OTP_VERIFY_MAX = "2";
  expect((await c.post("/api/auth/mfa/verify", { challengeId: cid, code: wrongOf(code) })).status).toBe(401);
  expect((await c.post("/api/auth/mfa/verify", { challengeId: cid, code: wrongOf(code) })).status).toBe(401);
  const verifyBlocked = await c.post("/api/auth/mfa/verify", { challengeId: cid, code });
  expect(verifyBlocked.status).toBe(429); // limiter fires before the correct code is accepted
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
  process.env.RATE_OTP_VERIFY_MAX = "1000";

  // per-IP cap on resend
  process.env.RATE_OTP_RESEND_MAX = "1";
  expect((await c.post("/api/auth/otp/resend", { challengeId: cid })).status).toBe(200);
  expect((await c.post("/api/auth/otp/resend", { challengeId: cid })).status).toBe(429);
  process.env.RATE_OTP_RESEND_MAX = "1000";
});

it("enforces the resend cooldown and the per-account code cap", async () => {
  const email = "cooldown@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();
  const login = await startLogin(c, email);
  const challengeId = login.body.challengeId;

  // 60s-style cooldown: a resend too soon is refused with the wait time
  process.env.OTP_RESEND_COOLDOWN_MS = "600000"; // 10 min
  const early = await c.post("/api/auth/otp/resend", { challengeId });
  expect(early.status).toBe(429);
  expect(early.body.error).toMatch(/wait \d+ second/i);

  // cooldown lifted, but the per-account cap still binds
  process.env.OTP_RESEND_COOLDOWN_MS = "0";
  process.env.OTP_RESEND_ACCOUNT_MAX = "2"; // login(1) + one resend(2)
  expect((await c.post("/api/auth/otp/resend", { challengeId })).status).toBe(200);
  const capped = await c.post("/api/auth/otp/resend", { challengeId });
  expect(capped.status).toBe(429);
  expect(capped.body.error).toMatch(/too many codes requested/i);

  // and no session was ever created along the way
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

/* -------------------- OTP flow switched off (OTP_ENABLED=0) --------------- */
// The flag is read per request, so these tests simply flip it. They pin the
// "for now" mode: no code is issued or emailed, and the password decides.

describe("with OTP_ENABLED=0 (flow removed for now)", () => {
  beforeEach(() => {
    process.env.OTP_ENABLED = "0";
  });

  it("signs in on the password alone and sends no email", async () => {
    const email = "no-otp-login@clisus-test.com";
    const cid = await seedCompany(email, PW);
    const c = await newClient();

    const before = inbox.length;
    const res = await startLogin(c, email);

    expect(res.status).toBe(200);
    expect(res.body.requiresOtp).toBeUndefined();
    expect(res.body.company.id).toBe(cid);
    expect(res.body.challengeId).toBeUndefined();
    expect(inbox.length).toBe(before); // nothing was emailed
    expect(sessionCookies(res).length).toBeGreaterThan(0);
    expect((await c.get("/api/auth/me")).body.company.id).toBe(cid);
  });

  it("still rejects a wrong password and a suspended account", async () => {
    const badEmail = "no-otp-wrong@clisus-test.com";
    const suspEmail = "no-otp-suspended@clisus-test.com";
    await seedCompany(badEmail, PW);
    await seedCompany(suspEmail, PW, { suspended: 1 });
    const c = await newClient();

    const before = inbox.length;
    const bad = await startLogin(c, badEmail, "DefinitelyWrong!9");
    expect(bad.status).toBe(401);
    expect(sessionCookies(bad)).toHaveLength(0);

    const susp = await startLogin(c, suspEmail);
    expect(susp.status).toBe(403);
    expect(inbox.length).toBe(before);
    expect((await c.get("/api/auth/me")).body.company).toBeNull();
  });

  it("activates a new registration immediately, with no emailed code", async () => {
    const c = await newClient();
    const before = inbox.length;
    const res = await c.post("/api/auth/register", {
      name: "No OTP Industries",
      email: "no-otp-register@clisus-test.com",
      password: PW,
      city: "Pune",
      // registration now requires a GST certificate (see server register route)
      gstCertificate: {
        name: "gst.pdf",
        type: "application/pdf",
        data: "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64"),
      },
    });

    expect(res.status).toBe(201);
    expect(res.body.company.email).toBe("no-otp-register@clisus-test.com");
    expect(res.body.requiresOtp).toBeUndefined();
    expect(inbox.length).toBe(before);
    expect((await c.get("/api/auth/me")).body.company.id).toBe(res.body.company.id);

    // and the account it created is not marked as 2FA-enabled
    const row = await pool.query("SELECT two_fa_enabled FROM companies WHERE email = $1", [
      "no-otp-register@clisus-test.com",
    ]);
    expect(row.rows[0].two_fa_enabled).toBe(0);
  });

  it("refuses the MFA and 2FA-setup endpoints instead of issuing codes", async () => {
    const email = "no-otp-mfa@clisus-test.com";
    const cid = await seedCompany(email, PW);
    const c = await newClient();
    await c.post("/api/auth/login", { email, password: PW }); // signed in, no challenge

    const verify = await c.post("/api/auth/mfa/verify", { challengeId: crypto.randomUUID(), code: "123456" });
    expect(verify.status).toBe(400);
    expect(verify.body.error).toMatch(/turned off/i);

    const resend = await c.post("/api/auth/otp/resend", { challengeId: crypto.randomUUID() });
    expect(resend.status).toBe(400);
    expect(resend.body.error).toMatch(/turned off/i);

    const enable = await c.post("/api/account/2fa/enable", {});
    expect(enable.status).toBe(400);
    expect(enable.body.error).toMatch(/turned off/i);

    // no challenge row exists for the account, and nothing was emailed
    const challenges = await pool.query("SELECT 1 FROM otp_challenges WHERE company_id = $1", [cid]);
    expect(challenges.rowCount).toBe(0);
    expect((await c.get("/api/auth/me")).body.otpEnabled).toBe(false);
  });
});

/* ------------------------------- extras (§8) -------------------------------- */

it("rejects malformed challenge identifiers and non-6-digit codes", async () => {
  const c = await newClient();
  const bad1 = await c.post("/api/auth/mfa/verify", { challengeId: "not-a-uuid", code: "123456" });
  expect(bad1.status).toBe(400);
  const bad2 = await c.post("/api/auth/mfa/verify", { challengeId: crypto.randomUUID(), code: "12345" });
  expect(bad2.status).toBe(400);

  const email = "format@clisus-test.com";
  await seedCompany(email, PW);
  const login = await startLogin(c, email);
  const bad3 = await c.post("/api/auth/mfa/verify", {
    challengeId: login.body.challengeId,
    code: "abcdef",
  });
  expect(bad3.status).toBe(400);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

it("rejects mutating auth requests without the CSRF token", async () => {
  const email = "csrf@clisus-test.com";
  await seedCompany(email, PW);
  const c = await newClient();
  const res = await request(app)
    .post("/api/auth/login")
    .set("Cookie", `csrf=${c.jar.get("csrf")}`)
    .send({ email, password: PW });
  expect(res.status).toBe(403);
});

it("refuses to issue an OTP for a suspended (inactive) account", async () => {
  const email = "suspended@clisus-test.com";
  await seedCompany(email, PW, { suspended: 1 });
  const c = await newClient();
  const before = inbox.length;
  const res = await startLogin(c, email);
  expect(res.status).toBe(403);
  expect(inbox.length).toBe(before);
  expect((await c.get("/api/auth/me")).body.company).toBeNull();
});

it("stores only a keyed HMAC of the OTP — never the plaintext code", async () => {
  const email = "hmac@clisus-test.com";
  const cid = await seedCompany(email, PW);
  const c = await newClient();
  const login = await startLogin(c, email);
  const code = lastMail().code;

  const row = await pool.query("SELECT code_hmac FROM otp_challenges WHERE id = $1", [
    login.body.challengeId,
  ]);
  const stored = row.rows[0].code_hmac;
  expect(stored).toMatch(/^[0-9a-f]{64}$/); // hex HMAC-SHA256
  expect(stored).not.toContain(code);
  expect(stored).not.toBe(code);
  // keyed with the server-side secret, not a bare digest of the code
  const cryptoMod = await import("node:crypto");
  const bare = cryptoMod.createHash("sha256").update(code).digest("hex");
  expect(stored).not.toBe(bare);

  const others = await pool.query("SELECT 1 FROM otp_challenges WHERE company_id = $1 AND code_hmac LIKE $2", [
    cid,
    `%${code}%`,
  ]);
  expect(others.rowCount).toBe(0);
});

describe("buyer sign-up vs company registration", () => {
  it("creates a buyer account from checkout with no GST certificate", async () => {
    const c = await newClient();
    const res = await c.post("/api/auth/register", {
      name: "Checkout Buyer",
      email: "buyer-signup@clisus-test.com",
      password: PW,
      kind: "buyer",
    });
    // OTP is on for this suite: the account exists but has no session yet
    expect(res.status).toBe(201);
    expect(res.body.requiresOtp).toBe(true);
    expect(res.body.company).toBeUndefined();

    const row = await pool.query(
      "SELECT gst_certificate, gstin FROM companies WHERE email = $1",
      ["buyer-signup@clisus-test.com"]
    );
    expect(row.rowCount).toBe(1);
    expect(row.rows[0].gst_certificate).toBeNull(); // marks it as a non-seller account
    expect(row.rows[0].gstin).toBeNull();
  });

  it("still requires the GST certificate to register a company", async () => {
    const c = await newClient();
    const res = await c.post("/api/auth/register", {
      name: "Seller Without Cert",
      email: "seller-no-cert@clisus-test.com",
      password: PW,
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/GST certificate/i);
    const row = await pool.query("SELECT 1 FROM companies WHERE email = $1", [
      "seller-no-cert@clisus-test.com",
    ]);
    expect(row.rowCount).toBe(0); // nothing half-created
  });

  it("treats an unknown kind as a company, so the gate can't be skipped", async () => {
    const c = await newClient();
    const res = await c.post("/api/auth/register", {
      name: "Tricky Register",
      email: "kind-guess@clisus-test.com",
      password: PW,
      kind: "admin",
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/GST certificate/i);
  });
});
