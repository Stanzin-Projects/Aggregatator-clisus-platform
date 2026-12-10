/*
 * Admin notification feed suite (Vitest + Supertest).
 *
 * The spec behind the header bell:
 *  - a company registration and a product submission each insert one typed
 *    notification per admin account,
 *  - the feed is admin-scoped, newest-first and paginated (offset/limit →
 *    items/total/hasMore),
 *  - opening the feed marks rows read (unreadCount drops to 0),
 *  - admins delete one notification or clear the whole feed; another
 *    admin's rows can never be seen or removed,
 *  - buyers and non-admins are refused.
 *
 * Harness: per-file throwaway database (schema loaded from
 * server/schema.postgres.sql), a cookie jar (session + csrf double-submit)
 * and OTP off so signup signs in immediately.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Pool } from "pg";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";
import { approveGstCompanyFixture } from "./gst-test-helpers.js";

// Signup signs the account in immediately in this suite (no emailed OTP).
process.env.OTP_ENABLED = "0";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(__dirname, "..");
const DB_NAME = "clisus_test_notifications";
{
  const base = new URL(process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:5432/clisus");
  const adminUrl = new URL(base.toString());
  adminUrl.pathname = "/postgres";
  const admin = new Pool({ connectionString: adminUrl.toString() });
  try {
    const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [DB_NAME]);
    if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${DB_NAME}"`);
  } finally {
    await admin.end();
  }
  const testUrl = new URL(base.toString());
  testUrl.pathname = `/${DB_NAME}`;
  process.env.DATABASE_URL = testUrl.toString();
  const db = new Pool({ connectionString: testUrl.toString() });
  try {
    await db.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    await db.query(fs.readFileSync(path.join(appRoot, "server", "schema.postgres.sql"), "utf8"));
  } finally {
    await db.end();
  }
}

const PW = "Sup3rSecret!pw";
let seq = 0;
const REG = (kind) => ({
  name: `Bell Co ${++seq}`,
  email: `bell${seq}@clisus-test.com`,
  password: PW,
  city: "Mumbai",
  ...(kind ? { kind } : {}),
  gstCertificate: {
    name: "gst.pdf",
    type: "application/pdf",
    data: "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64"),
  },
});

// Each test starts from an empty feed (the admin account itself is reused).
beforeEach(async () => {
  resetRateLimits();
  await pool.query("DELETE FROM notifications");
});
afterAll(async () => {
  await pool.end();
});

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
    del: (u) => send("del", u),
  };
}

// The boot admin, created on demand (same pattern as product-pricing tests).
async function newAdmin() {
  const adminEmail = process.env.ADMIN_EMAIL || "admin@clisus.com";
  const adminPassword = process.env.TEST_ADMIN_PASSWORD;
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,'Clisus Admin',$2,$3,1,'admin',0,$4)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), adminEmail, scryptHash(adminPassword), Date.now()]
  );
  const jar = makeClient();
  await jar.get("/api/auth/me"); // primes the csrf cookie
  const login = await jar.post("/api/auth/login", { email: adminEmail, password: adminPassword });
  expect(login.status).toBe(200);
  return jar;
}

// A second admin (for per-recipient scoping checks).
async function newAdminB() {
  const email = "admin-b@clisus.com";
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,'Second Admin',$2,$3,1,'admin',0,$4)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email, scryptHash(PW), Date.now()]
  );
  const jar = makeClient();
  await jar.get("/api/auth/me");
  const login = await jar.post("/api/auth/login", { email, password: PW });
  expect(login.status).toBe(200);
  return jar;
}

// A registered company — the act of registering IS an event under test, so
// no notifications are cleared after it.
async function registerCompany() {
  const c = makeClient();
  await c.get("/api/auth/me"); // primes the csrf cookie, like the SPA does
  const r = await c.post("/api/auth/register", REG());
  expect(r.status).toBe(201);
  return { client: c, company: r.body.company };
}

// Keep created_at strictly ordered so the newest-first assertions are stable.
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("notification creation", () => {
  it("notifies every admin when a company registers", async () => {
    const admin = await newAdmin();
    const { company } = await registerCompany();

    const feed = await admin.get("/api/admin/notifications/feed");
    expect(feed.status).toBe(200);
    expect(feed.body.total).toBe(1);
    const item = feed.body.items[0];
    expect(item.type).toBe("company_registration");
    expect(item.title).toContain(`New company: ${company.name}`);
    expect(item.entityId).toBe(company.id);
    expect(item.read).toBe(false);

    const summary = await admin.get("/api/admin/notifications");
    expect(summary.body.unreadCount).toBe(1);
  });

  it("notifies every admin when a company submits a product", async () => {
    const admin = await newAdmin();
    const { client } = await registerCompany();
    const company = (await client.get("/api/auth/me")).body.company;
    await approveGstCompanyFixture(pool, company.id);
    // Registration itself notified — start this assertion from an empty feed.
    await pool.query("DELETE FROM notifications");

    const created = await client.post("/api/my/products", {
      name: "Bell Demo AHU",
      category: "Environmental Health & Safety",
      costPrice: 8000,
      companySellingPrice: 10000,
      stock: 5,
    });
    expect(created.status).toBe(201);

    const feed = await admin.get("/api/admin/notifications/feed");
    expect(feed.body.total).toBe(1);
    const item = feed.body.items[0];
    expect(item.type).toBe("product_submitted");
    expect(item.title).toBe("New product: Bell Demo AHU");
    expect(item.entityId).toBe(created.body.product.id);
    expect(item.body).toContain("submitted");

    // The event and the review queue stay in step.
    const summary = await admin.get("/api/admin/notifications");
    expect(summary.body.unreadCount).toBe(1);
    expect(summary.body.pendingProducts).toBe(1);
  });

  it("does not notify for a buyer signup", async () => {
    const admin = await newAdmin();
    const buyer = makeClient();
    await buyer.get("/api/auth/me");
    const r = await buyer.post("/api/auth/register", REG("buyer"));
    expect(r.status).toBe(201);

    const feed = await admin.get("/api/admin/notifications/feed");
    expect(feed.body.total).toBe(0);
    const summary = await admin.get("/api/admin/notifications");
    expect(summary.body.unreadCount).toBe(0);
  });
});

describe("feed pagination", () => {
  it("returns newest-first pages with total and hasMore", async () => {
    const admin = await newAdmin();
    for (let i = 0; i < 3; i++) {
      await registerCompany();
      await tick();
    }

    const page1 = await admin.get("/api/admin/notifications/feed?offset=0&limit=1");
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.total).toBe(3);
    expect(page1.body.hasMore).toBe(true);

    const page2 = await admin.get("/api/admin/notifications/feed?offset=1&limit=1");
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.hasMore).toBe(true);
    expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);
    // newest-first: page 1 is the most recent registration
    expect(page1.body.items[0].createdAt).toBeGreaterThanOrEqual(page2.body.items[0].createdAt);

    const last = await admin.get("/api/admin/notifications/feed?offset=2&limit=1");
    expect(last.body.items).toHaveLength(1);
    expect(last.body.hasMore).toBe(false);
  });
});

describe("read & delete", () => {
  it("opening the feed marks everything read", async () => {
    const admin = await newAdmin();
    await registerCompany();

    const read = await admin.post("/api/admin/notifications/read", {});
    expect(read.status).toBe(200);
    expect(read.body.marked).toBe(1);

    const summary = await admin.get("/api/admin/notifications");
    expect(summary.body.unreadCount).toBe(0);

    const feed = await admin.get("/api/admin/notifications/feed");
    expect(feed.body.items[0].read).toBe(true);
  });

  it("deletes one notification, then 404s on a repeat", async () => {
    const admin = await newAdmin();
    await registerCompany();
    const feed = await admin.get("/api/admin/notifications/feed");
    const nid = feed.body.items[0].id;

    const del = await admin.del(`/api/admin/notifications/${nid}`);
    expect(del.status).toBe(200);

    const again = await admin.del(`/api/admin/notifications/${nid}`);
    expect(again.status).toBe(404);

    const after = await admin.get("/api/admin/notifications/feed");
    expect(after.body.total).toBe(0);
  });

  it("clears the whole feed", async () => {
    const admin = await newAdmin();
    await registerCompany();
    await tick();
    await registerCompany();

    const clear = await admin.del("/api/admin/notifications");
    expect(clear.status).toBe(200);
    expect(clear.body.removed).toBe(2);

    const feed = await admin.get("/api/admin/notifications/feed");
    expect(feed.body.items).toHaveLength(0);
    expect(feed.body.total).toBe(0);
    const summary = await admin.get("/api/admin/notifications");
    expect(summary.body.unreadCount).toBe(0);
  });

  it("scopes rows per admin — one admin can't see or delete another's", async () => {
    const adminA = await newAdmin();
    const adminB = await newAdminB();
    await registerCompany();

    // Both admins received their own copy of the same event.
    const feedA = await adminA.get("/api/admin/notifications/feed");
    const feedB = await adminB.get("/api/admin/notifications/feed");
    expect(feedA.body.total).toBe(1);
    expect(feedB.body.total).toBe(1);
    expect(feedA.body.items[0].id).not.toBe(feedB.body.items[0].id);

    // A foreign id is a 404, never a delete.
    const foreign = await adminB.del(`/api/admin/notifications/${feedA.body.items[0].id}`);
    expect(foreign.status).toBe(404);

    // Clearing B's feed leaves A's intact.
    await adminB.del("/api/admin/notifications");
    expect((await adminB.get("/api/admin/notifications/feed")).body.total).toBe(0);
    expect((await adminA.get("/api/admin/notifications/feed")).body.total).toBe(1);
  });
});

describe("guards", () => {
  it("refuses signed-out callers with 401", async () => {
    await newAdmin();
    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.get("/api/admin/notifications/feed")).status).toBe(401);
    expect((await anon.post("/api/admin/notifications/read", {})).status).toBe(401);
    expect((await anon.del("/api/admin/notifications")).status).toBe(401);
  });

  it("refuses non-admins with 403", async () => {
    await newAdmin();
    const { client } = await registerCompany();
    expect((await client.get("/api/admin/notifications/feed")).status).toBe(403);
    expect((await client.get("/api/admin/notifications")).status).toBe(403);
    expect((await client.del("/api/admin/notifications")).status).toBe(403);
  });
});
