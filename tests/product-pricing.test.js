/*
 * Clisus product pricing & admin price-review suite (Vitest + Supertest).
 *
 * The full review loop from the spec:
 *  - a company submits cost price + selling price → the product starts
 *    'pending' and is invisible to the public feed and to orders,
 *  - it lands in the admin's notification queue (pendingProducts),
 *  - only the admin sets the Clisus additional amount and approves;
 *    then final = selling + amount and the listing goes live at that price,
 *  - rejection keeps it hidden; approval / margin edits / company repricing
 *    all write previous → new entries to product_price_history,
 *  - a company can never set the Clisus amount itself, money values are
 *    validated server-side, and no cost / Clisus data ever reaches a buyer.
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
const DB_NAME = "clisus_test_pricing";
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
  name: `Pricing Co ${++seq}`,
  email: `pricing${seq}@clisus-test.com`,
  password: PW,
  city: "Mumbai",
  ...(kind ? { kind } : {}),
  gstCertificate: {
    name: "gst.pdf",
    type: "application/pdf",
    data: "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64"),
  },
});

beforeEach(() => resetRateLimits());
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
  return { get: (u) => send("get", u), post: (u, b) => send("post", u, b), put: (u, b) => send("put", u, b) };
}

// A verified selling company — admin acceptance is setup, not the subject here.
async function newCompany() {
  const c = makeClient();
  await c.get("/api/auth/me"); // primes the csrf cookie, like the SPA does
  const r = await c.post("/api/auth/register", REG());
  expect(r.status).toBe(201);
  await approveGstCompanyFixture(pool, r.body.company.id);
  return c;
}

async function newBuyer() {
  const c = makeClient();
  await c.get("/api/auth/me");
  const r = await c.post("/api/auth/register", REG("buyer"));
  expect(r.status).toBe(201);
  return c;
}

// The boot admin, created on demand (same pattern as product-stock tests).
let adminJar = null;
async function newAdmin() {
  if (adminJar) return adminJar;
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
  adminJar = jar;
  return jar;
}

// The spec's reference numbers, in rupees.
const product = (extra = {}) => ({
  name: "Heat Pump 5kW",
  category: "HVAC",
  costPrice: 8000,
  companySellingPrice: 10000,
  moq: 1,
  stock: 10, // orders need a declared count; this one is in stock
  ...extra,
});

describe("product pricing & admin price review", () => {
  it("queues every submission for the admin and keeps it off the public catalogue", async () => {
    const c = await newCompany();
    const created = await c.post("/api/my/products", product());
    expect(created.status).toBe(201);
    const p = created.body.product;
    expect(p.approvalStatus).toBe("pending");
    expect(p.costPrice).toBe(8000);
    expect(p.companySellingPrice).toBe(10000);
    expect(p.finalSellingPrice).toBe(10000); // amount is 0 until the admin acts

    // hidden from buyers: not in the feed, not orderable
    const feed = await c.get("/api/products");
    expect(feed.body.products.find((x) => x.id === p.id)).toBeUndefined();
    const buyer = await newBuyer();
    const order = await buyer.post("/api/orders", { items: [{ id: p.id, qty: 1 }] });
    expect(order.status).toBe(400);
    expect(order.body.error).toMatch(/ordered right now/i);

    // …but it is in the admin's product queue with the money fields
    const admin = await newAdmin();
    const list = await admin.get("/api/admin/products");
    expect(list.status).toBe(200);
    const listed = list.body.products.find((x) => x.id === p.id);
    expect(listed).toBeTruthy();
    expect(listed.approvalStatus).toBe("pending");
    expect(listed.costPrice).toBe(8000);
    expect(listed.companySellingPrice).toBe(10000);
    expect(listed.clisusAdditionalAmount).toBe(0);
  });

  it("refuses invalid money values outright", async () => {
    const c = await newCompany();
    for (const bad of [
      { costPrice: -1 },
      { costPrice: "abc" },
      { companySellingPrice: 0 },
      { companySellingPrice: -5 },
    ]) {
      const r = await c.post("/api/my/products", product(bad));
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("publishes only after admin approval, at final = selling + Clisus amount", async () => {
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product())).body.product;
    const admin = await newAdmin();
    const buyer = await newBuyer();

    const rev = await admin.post(`/api/admin/products/${p.id}/review`, {
      status: "approved",
      clisusAdditionalAmount: 2000,
    });
    expect(rev.status).toBe(200);
    expect(rev.body.product.approvalStatus).toBe("approved");
    expect(rev.body.product.clisusAdditionalAmount).toBe(2000);
    expect(rev.body.product.finalSellingPrice).toBe(12000);
    expect(rev.body.product.price).toBe(12000); // legacy column = customer price

    // the public catalogue carries exactly the final price, nothing else
    const feed = await buyer.get("/api/products");
    const pub = feed.body.products.find((x) => x.id === p.id);
    expect(pub).toBeTruthy();
    expect(pub.price).toBe(12000);
    expect(pub.priceDisplay).toBe("₹12,000");
    for (const key of [
      "costPrice",
      "companySellingPrice",
      "clisusAdditionalAmount",
      "finalSellingPrice",
      "approvalStatus",
      "approvedBy",
    ]) {
      expect(pub, `feed must not expose ${key}`).not.toHaveProperty(key);
    }

    // the buyer is charged the final price
    const order = await buyer.post("/api/orders", { items: [{ id: p.id, qty: 1 }] });
    expect(order.status).toBe(201);
    expect(order.body.order.items[0].unitPrice).toBe(12000);
  });

  it("logs the approval in price history (previous, new, amount, admin)", async () => {
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product())).body.product;
    const admin = await newAdmin();

    await admin.post(`/api/admin/products/${p.id}/review`, {
      status: "approved",
      clisusAdditionalAmount: 2000,
    });
    const detail = await admin.get(`/api/admin/products/${p.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.product.costPrice).toBe(8000);
    expect(detail.body.product.clisusAdditionalAmount).toBe(2000);

    const entry = detail.body.history[0];
    expect(entry).toBeTruthy();
    expect(entry.changeType).toBe("admin_review");
    expect(entry.previousPrice).toBe(10000); // what the row carried before approval
    expect(entry.newPrice).toBe(12000);
    expect(entry.clisusAdditionalAmount).toBe(2000);
    expect(entry.changedByName).toBe("Clisus Admin");
  });

  it("keeps a rejected product hidden; re-approval publishes it", async () => {
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product())).body.product;
    const admin = await newAdmin();
    const buyer = await newBuyer();

    const rej = await admin.post(`/api/admin/products/${p.id}/review`, { status: "rejected" });
    expect(rej.status).toBe(200);
    expect(rej.body.product.approvalStatus).toBe("rejected");
    expect(rej.body.product.approvedBy).toBeTruthy(); // who decided is recorded
    let feed = await buyer.get("/api/products");
    expect(feed.body.products.find((x) => x.id === p.id)).toBeUndefined();

    // second look: approve with a Clisus amount → live at the final price
    const again = await admin.post(`/api/admin/products/${p.id}/review`, {
      status: "approved",
      clisusAdditionalAmount: 500,
    });
    expect(again.body.product.finalSellingPrice).toBe(10500);
    feed = await buyer.get("/api/products");
    expect(feed.body.products.find((x) => x.id === p.id).price).toBe(10500);
  });

  it("margin edit after approval recomputes the price and logs margin_update", async () => {
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product())).body.product;
    const admin = await newAdmin();
    await admin.post(`/api/admin/products/${p.id}/review`, {
      status: "approved",
      clisusAdditionalAmount: 2000,
    });

    const m = await admin.put(`/api/admin/products/${p.id}/pricing`, {
      clisusAdditionalAmount: 1500,
    });
    expect(m.status).toBe(200);
    expect(m.body.product.finalSellingPrice).toBe(11500);
    expect(m.body.product.price).toBe(11500);

    const history = (await admin.get(`/api/admin/products/${p.id}`)).body.history;
    expect(history[0].changeType).toBe("margin_update");
    expect(history[0].previousPrice).toBe(12000);
    expect(history[0].newPrice).toBe(11500);

    // invalid amounts are rejected server-side
    const neg = await admin.put(`/api/admin/products/${p.id}/pricing`, {
      clisusAdditionalAmount: -5,
    });
    expect(neg.status).toBe(400);
    const junk = await admin.put(`/api/admin/products/${p.id}/pricing`, {
      clisusAdditionalAmount: "abc",
    });
    expect(junk.status).toBe(400);
  });

  it("a company repricing its own product returns it to the admin queue", async () => {
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product())).body.product;
    const admin = await newAdmin();
    const buyer = await newBuyer();
    await admin.post(`/api/admin/products/${p.id}/review`, {
      status: "approved",
      clisusAdditionalAmount: 2000,
    });
    expect((await buyer.get("/api/products")).body.products.find((x) => x.id === p.id)).toBeTruthy();

    // price change → back to pending, off the catalogue, amount preserved
    const upd = await c.put(`/api/my/products/${p.id}`, {
      costPrice: 9000,
      companySellingPrice: 15000,
    });
    expect(upd.status).toBe(200);
    expect(upd.body.product.approvalStatus).toBe("pending");
    expect(upd.body.product.companySellingPrice).toBe(15000);
    expect(upd.body.product.finalSellingPrice).toBe(17000); // 15000 + 2000 held
    expect((await buyer.get("/api/products")).body.products.find((x) => x.id === p.id)).toBeUndefined();

    // admin re-approval covers the new price → live at 17000, logged as company_edit
    const re = await admin.post(`/api/admin/products/${p.id}/review`, { status: "approved" });
    expect(re.body.product.finalSellingPrice).toBe(17000);
    expect((await buyer.get("/api/products")).body.products.find((x) => x.id === p.id).price).toBe(17000);
    const history = (await admin.get(`/api/admin/products/${p.id}`)).body.history;
    expect(history[0].changeType).toBe("company_edit");
    expect(history[0].previousPrice).toBe(12000);
    expect(history[0].newPrice).toBe(17000);
  });

  it("never lets a company set the Clisus amount itself", async () => {
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product({ clisusAdditionalAmount: 999 }))).body.product;
    expect(p.approvalStatus).toBe("pending");

    const admin = await newAdmin();
    const detail0 = await admin.get(`/api/admin/products/${p.id}`);
    expect(detail0.body.product.clisusAdditionalAmount).toBe(0); // ignored on create

    const upd = await c.put(`/api/my/products/${p.id}`, { clisusAdditionalAmount: 999 });
    expect(upd.status).toBe(200);
    const detail = await admin.get(`/api/admin/products/${p.id}`);
    expect(detail.body.product.clisusAdditionalAmount).toBe(0); // ignored on update
    // and the seller's own view never shows the admin's charge either way
    const mine = (await c.get("/api/my/products")).body.products.find((x) => x.id === p.id);
    expect(mine).not.toHaveProperty("clisusAdditionalAmount");
    expect(mine.costPrice).toBe(8000);
  });

  it("counts pending products in the admin notifications queue", async () => {
    const admin = await newAdmin();
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product())).body.product;
    await c.post("/api/auth/register", REG()); // another pending company too

    const before = await admin.get("/api/admin/notifications");
    expect(before.status).toBe(200);
    expect(before.body.pendingProducts).toBeGreaterThanOrEqual(1);
    expect(before.body.recentProducts.some((x) => x.name === p.name)).toBe(true);
    expect(before.body.pending).toBeGreaterThanOrEqual(1); // companies queue intact

    await admin.post(`/api/admin/products/${p.id}/review`, { status: "approved" });
    const after = await admin.get("/api/admin/notifications");
    expect(after.body.pendingProducts).toBe(before.body.pendingProducts - 1);
  });

  it("guards the admin product routes for guests and non-admins", async () => {
    const c = await newCompany();
    const p = (await c.post("/api/my/products", product())).body.product;

    const guest = makeClient();
    await guest.get("/api/auth/me"); // csrf only, no session
    expect((await guest.get("/api/admin/products")).status).toBe(401);
    expect((await guest.get(`/api/admin/products/${p.id}`)).status).toBe(401);

    expect((await c.get("/api/admin/products")).status).toBe(403);
    expect((await c.get(`/api/admin/products/${p.id}`)).status).toBe(403);
    expect(
      (await c.post(`/api/admin/products/${p.id}/review`, { status: "approved" })).status
    ).toBe(403);
    expect(
      (await c.put(`/api/admin/products/${p.id}/pricing`, { clisusAdditionalAmount: 1 })).status
    ).toBe(403);

    // unknown ids are 404 for the admin, not a 500
    const admin = await newAdmin();
    expect((await admin.get("/api/admin/products/no-such-id")).status).toBe(404);
    expect(
      (await admin.post("/api/admin/products/no-such-id/review", { status: "approved" })).status
    ).toBe(404);
  });
});
