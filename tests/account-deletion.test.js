/*
 * Account deletion requests — company/buyer ask, admin decides, email answers.
 *
 * The product rule: a company or buyer can request deletion, but nothing is
 * removed until the admin approves it, and the decision always reaches the
 * account by email. These tests pin that contract: the request is scoped to the
 * session account, only the admin can decide, a declined request leaves the
 * account (and its data) untouched, an approved one deletes it, and a failed
 * email changes nothing.
 */
import crypto from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";
import { setMailer } from "../server/email.js";

process.env.OTP_ENABLED = "0";

const PW = "Sup3rSecret!pw";
let seq = 0;
const sent = [];

// Injected mailer: records what would have gone out, and can fail on demand.
function stubMailer({ fail = false } = {}) {
  setMailer({
    configured: true,
    async sendVerificationEmail() {},
    async sendAccountNoticeEmail(message) {
      if (fail) throw new Error("smtp connection refused (test double)");
      sent.push(message);
    },
  });
}
stubMailer();

const REG = (kind) => ({
  name: `Deletion Co ${++seq}`,
  email: `deletion${seq}@clisus-test.com`,
  password: PW,
  city: "Pune",
  ...(kind ? { kind } : {}),
  // A company registration always carries its GST certificate (the server
  // rejects one without it); buyers ignore the field.
  gstCertificate: {
    name: "gst.pdf",
    type: "application/pdf",
    data: "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64"),
  },
});

function makeClient() {
  const jar = new Map();
  const send = async (method, url, body, { csrf = true } = {}) => {
    let r = request(app)[method](url);
    if (jar.size) r = r.set("Cookie", [...jar].map(([k, v]) => `${k}=${v}`).join("; "));
    if (csrf && jar.has("csrf")) r = r.set("X-CSRF-Token", jar.get("csrf"));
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
    jar,
    get: (u) => send("get", u),
    post: (u, b, o) => send("post", u, b, o),
    delete: (u, b, o) => send("delete", u, b, o),
  };
}

async function newAdmin() {
  const email = `admin-deletion${++seq}@clisus-test.com`;
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,'Clisus Admin',$2,$3,1,'admin',0,$4)`,
    [crypto.randomUUID(), email, scryptHash(PW), Date.now()]
  );
  const client = makeClient();
  await client.get("/api/auth/me");
  const login = await client.post("/api/auth/login", { email, password: PW });
  expect(login.status).toBe(200);
  return { client, company: login.body.company };
}

async function newAccount(kind) {
  const client = makeClient();
  await client.get("/api/auth/me");
  const payload = REG(kind);
  const r = await client.post("/api/auth/register", payload);
  expect(r.status).toBe(201);
  return { client, company: r.body.company, payload };
}

beforeEach(async () => {
  resetRateLimits();
  sent.length = 0;
  stubMailer();
});

afterAll(async () => {
  await pool.end().catch(() => {});
});

describe("account deletion requests", () => {
  it("files a request, alerts the admin, and lets the owner withdraw it", async () => {
    const admin = await newAdmin();
    const buyer = await newAccount("buyer");

    const created = await buyer.client.post("/api/account/deletion-request", { reason: "Business closed" });
    expect(created.status).toBe(201);
    expect(created.body.request).toMatchObject({
      status: "pending",
      reason: "Business closed",
      accountRole: "buyer",
      accountEmail: buyer.payload.email,
    });

    const mine = await buyer.client.get("/api/account/deletion-request");
    expect(mine.body.request.id).toBe(created.body.request.id);

    // One open request per account.
    expect((await buyer.client.post("/api/account/deletion-request", {})).status).toBe(409);

    const queue = await admin.client.get("/api/admin/deletion-requests");
    expect(queue.status).toBe(200);
    expect(queue.body.requests.some((r) => r.id === created.body.request.id)).toBe(true);
    expect(queue.body.pendingCount).toBeGreaterThan(0);

    // The admin's bell carries it too.
    const feed = await admin.client.get("/api/notifications?filter=all&offset=0&limit=20");
    expect(feed.body.items.some((n) => n.type === "account_deletion_requested")).toBe(true);

    const withdrawn = await buyer.client.delete("/api/account/deletion-request");
    expect(withdrawn.status).toBe(200);
    expect((await buyer.client.get("/api/account/deletion-request")).body.request).toBeNull();
  });

  it("is closed to the admin account and to non-admins on admin routes", async () => {
    const admin = await newAdmin();
    const company = await newAccount();

    expect((await admin.client.post("/api/account/deletion-request", {})).status).toBe(403);
    expect((await company.client.get("/api/admin/deletion-requests")).status).toBe(403);

    await company.client.post("/api/account/deletion-request", {});
    const queue = await admin.client.get("/api/admin/deletion-requests");
    const target = queue.body.requests.find((r) => r.accountEmail === company.payload.email);
    const foreign = await company.client.post(`/api/admin/deletion-requests/${target.id}/decision`, {
      approve: true,
    });
    expect(foreign.status).toBe(403);

    // Session and CSRF are both required.
    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.post("/api/account/deletion-request", {})).status).toBe(401);
    expect((await company.client.post("/api/account/deletion-request", {}, { csrf: false })).status).toBe(403);
  });

  it("declines with an email and keeps the account and its data", async () => {
    const admin = await newAdmin();
    const buyer = await newAccount("buyer");
    const created = await buyer.client.post("/api/account/deletion-request", { reason: "Just testing" });

    const decided = await admin.client.post(
      `/api/admin/deletion-requests/${created.body.request.id}/decision`,
      { approve: false, note: "Open orders on this account" }
    );
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({ accountDeleted: false, emailed: true });
    expect(decided.body.request.status).toBe("rejected");

    // The owner is told, by email, and nothing was removed.
    const mail = sent.at(-1);
    expect(mail.to).toBe(buyer.payload.email);
    expect(String(mail.heading)).toMatch(/not approved/i);
    expect(mail.lines.join(" ")).toMatch(/Open orders on this account/);
    expect((await buyer.client.get("/api/auth/me")).body.company.id).toBe(buyer.company.id);

    // A decided request is final.
    const again = await admin.client.post(
      `/api/admin/deletion-requests/${created.body.request.id}/decision`,
      { approve: true }
    );
    expect(again.status).toBe(409);
  });

  it("approves, emails the owner, then deletes the account with its listings and sessions", async () => {
    const admin = await newAdmin();
    const company = await newAccount();
    const productId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO products
         (id, company_id, name, category, price, created_at, company_selling_price, final_selling_price)
       VALUES ($1,$2,'Old boiler','Industrial Equipment',100000,$3,100000,100000)`,
      [productId, company.company.id, Date.now()]
    );

    const created = await company.client.post("/api/account/deletion-request", { reason: "Closing the business" });
    const decided = await admin.client.post(
      `/api/admin/deletion-requests/${created.body.request.id}/decision`,
      { approve: true, note: "Goodbye" }
    );
    expect(decided.status).toBe(200);
    expect(decided.body).toMatchObject({ accountDeleted: true, emailed: true });
    expect(String(sent.at(-1).heading)).toMatch(/deleted/i);

    expect((await pool.query("SELECT 1 FROM companies WHERE id = $1", [company.company.id])).rowCount).toBe(0);
    expect((await pool.query("SELECT 1 FROM products WHERE id = $1", [productId])).rowCount).toBe(0);
    expect(
      (await pool.query("SELECT 1 FROM sessions WHERE company_id = $1", [company.company.id])).rowCount
    ).toBe(0);

    // The request itself survives as the platform's record of what happened.
    const audit = await pool.query(
      "SELECT status, admin_note FROM account_deletion_requests WHERE id = $1",
      [created.body.request.id]
    );
    expect(audit.rows[0]).toMatchObject({ status: "approved", admin_note: "Goodbye" });
  });

  it("changes nothing when the decision email cannot be delivered", async () => {
    const admin = await newAdmin();
    const buyer = await newAccount("buyer");
    const created = await buyer.client.post("/api/account/deletion-request", {});

    stubMailer({ fail: true });
    const decided = await admin.client.post(
      `/api/admin/deletion-requests/${created.body.request.id}/decision`,
      { approve: true }
    );
    expect(decided.status).toBe(502);

    expect((await buyer.client.get("/api/auth/me")).body.company.id).toBe(buyer.company.id);
    const state = await pool.query("SELECT status FROM account_deletion_requests WHERE id = $1", [
      created.body.request.id,
    ]);
    expect(state.rows[0].status).toBe("pending");
  });
});
