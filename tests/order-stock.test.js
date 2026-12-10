/*
 * Clisus order / inventory test suite (Vitest + Supertest).
 *
 * Checkout writes the order and decrements the seller's stock atomically:
 *  - a valid order 201s, stores order + order_items and lowers stock by qty,
 *  - buying more than is in stock 409s and leaves stock untouched,
 *  - a product whose stock was never declared 409s (cannot be ordered blind),
 *  - a seller cannot buy their own listing (400 — no purchasable lines),
 *  - an empty cart 400s, anonymous 401s, missing CSRF 403s,
 *  - buyer id always comes from the session, never from the body.
 *
 * Harness: per-file throwaway database (tests/setup.js builds `clisus_test`
 * once for the run), a cookie jar (session + csrf double-submit) and OTP off
 * so signup signs in immediately.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Pool } from "pg";
import { app, pool, resetRateLimits } from "../server/index.js";
import { approveGstCompanyFixture } from "./gst-test-helpers.js";

// Signup signs the account in immediately in this suite (no emailed OTP).
process.env.OTP_ENABLED = "0";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(__dirname, "..");
const DB_NAME = "clisus_test_orders";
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
const REG = (label = "Order Test") => ({
  name: `${label} Industries ${++seq}`,
  email: `orders${seq}@clisus-test.com`,
  password: PW,
  city: "Pune",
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
    get: (u) => send("get", u),
    post: (u, b, o) => send("post", u, b, o),
    put: (u, b) => send("put", u, b),
    jar,
  };
}

async function newClient(label) {
  const c = makeClient();
  await c.get("/api/auth/me"); // primes the csrf cookie, like the SPA does
  const r = await c.post("/api/auth/register", REG(label));
  expect(r.status).toBe(201);
  // Approved seller — admin acceptance is setup, not the behaviour under test.
  await approveGstCompanyFixture(pool, r.body.company.id);
  return c;
}

const product = (extra = {}) => ({
  name: "Solar Inverter 5kW",
  category: "Solar Inverters",
  price: 32000,
  moq: 1,
  ...extra,
});

const stockOf = (pid) =>
  pool.query("SELECT stock FROM products WHERE id = $1", [pid]).then((r) => r.rows[0].stock);

// Product approval is setup here, not the behaviour under test (the review
// flow lives in tests/product-pricing.test.js) — same idea as verified = 1.
const approve = (pid) =>
  pool.query(
    "UPDATE products SET approval_status = 'approved', final_selling_price = price, approved_at = $2 WHERE id = $1",
    [pid, Date.now()]
  );

describe("roles", () => {
  it("flags a checkout account as a buyer and blocks it from listing products", async () => {
    const buyer = makeClient();
    await buyer.get("/api/auth/me");
    const reg = await buyer.post("/api/auth/register", {
      name: "Role Check Buyer",
      email: `role-buyer${++seq}@clisus-test.com`,
      password: PW,
      kind: "buyer",
    });
    expect(reg.status).toBe(201);
    expect(reg.body.company.role).toBe("buyer");
    expect(reg.body.company.gstin).toBeNull(); // no seller details on a shopper
    expect(reg.body.company.gstCertificate).toBeNull();

    // buyers shop, they don't list — even their own routes refuse them
    const create = await buyer.post("/api/my/products", product({ stock: 5 }));
    expect(create.status).toBe(403);
    expect(create.body.error).toMatch(/seller access only/i);
    const mine = await buyer.get("/api/my/products");
    expect(mine.status).toBe(200);
    expect(mine.body.products).toHaveLength(0);
  });

  it("keeps a company registering to sell on the company role", async () => {
    const seller = await newClient("Seller Role");
    const me = await seller.get("/api/auth/me");
    expect(me.body.company.role).toBe("company");
    const created = await seller.post("/api/my/products", product({ stock: 2 }));
    expect(created.status).toBe(201);
  });
});

describe("placing an order", () => {
  it("decrements the seller's stock, captures the price and writes the receipt", async () => {
    const seller = await newClient("Seller");
    const buyer = await newClient("Buyer");
    const p = (await seller.post("/api/my/products", product({ stock: 5 }))).body.product;
    await approve(p.id); // only approved listings are sellable

    const r = await buyer.post("/api/orders", { items: [{ id: p.id, qty: 2 }] });
    expect(r.status).toBe(201);
    const order = r.body.order;
    expect(order.total).toBe(64000); // 2 × ₹32,000
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({ productId: p.id, qty: 2, unitPrice: 32000 });

    expect(await stockOf(p.id)).toBe(3);

    // the public feed every buyer sees carries the reduced count
    const feed = await buyer.get("/api/products");
    expect(feed.body.products.find((x) => x.id === p.id).stock).toBe(3);
  });

  it("returns order history only to the account that placed the order", async () => {
    const seller = await newClient("History Seller");
    const buyer = makeClient();
    await buyer.get("/api/auth/me");
    const registered = await buyer.post("/api/auth/register", {
      name: "History Buyer",
      email: `history-buyer${++seq}@clisus-test.com`,
      password: PW,
      kind: "buyer",
    });
    expect(registered.status).toBe(201);

    const p = (await seller.post("/api/my/products", product({ stock: 5 }))).body.product;
    await approve(p.id);
    await buyer.post("/api/orders", { items: [{ id: p.id, qty: 2 }] });

    const history = await buyer.get("/api/orders");
    expect(history.status).toBe(200);
    expect(history.body.orders).toHaveLength(1);
    expect(history.body.orders[0]).toMatchObject({
      total: 64000,
      items: [{ productId: p.id, qty: 2, unitPrice: 32000 }],
    });
    // A company buys from other companies too, so its history is its own list
    // of purchases — never someone else's order.
    const sellerHistory = await seller.get("/api/orders");
    expect(sellerHistory.status).toBe(200);
    expect(sellerHistory.body.orders).toHaveLength(0);
  });

  it("rejects an order larger than the available stock without changing it", async () => {
    const seller = await newClient("Seller");
    const buyer = await newClient("Buyer");
    const p = (await seller.post("/api/my/products", product({ stock: 3 }))).body.product;
    await approve(p.id);

    const r = await buyer.post("/api/orders", { items: [{ id: p.id, qty: 4 }] });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/only 3 left/i);
    expect(await stockOf(p.id)).toBe(3); // nothing was decremented
  });

  it("refuses to sell a listing whose stock was never declared", async () => {
    const seller = await newClient("Seller");
    const buyer = await newClient("Buyer");
    const p = (await seller.post("/api/my/products", product())).body.product; // stock omitted → null
    await approve(p.id);

    const r = await buyer.post("/api/orders", { items: [{ id: p.id, qty: 1 }] });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/stock count/i);
    expect(await stockOf(p.id)).toBeNull();
  });

  it("never lets a seller buy their own listing and never takes a buyer id from the body", async () => {
    const seller = await newClient("Seller");
    const p = (await seller.post("/api/my/products", product({ stock: 5 }))).body.product;
    await approve(p.id);

    const own = await seller.post("/api/orders", { items: [{ id: p.id, qty: 1 }] });
    expect(own.status).toBe(400);
    expect(await stockOf(p.id)).toBe(5);

    const buyer = await newClient("Buyer");
    const buyerId = (await buyer.get("/api/auth/me")).body.company.id;
    const spoofed = await buyer.post("/api/orders", {
      items: [{ id: p.id, qty: 1 }],
      buyerId: "not-a-session",
    });
    expect(spoofed.status).toBe(201);
    const stored = await pool.query("SELECT buyer_id FROM orders WHERE id = $1", [
      spoofed.body.order.id,
    ]);
    expect(stored.rows[0].buyer_id).toBe(buyerId); // session, never the body
    expect(await stockOf(p.id)).toBe(4);
  });

  it("lets the buyer edit quantities while the admin has not verified the order", async () => {
    const seller = await newClient("Edit Seller");
    const buyer = await newClient("Edit Buyer");
    const p = (await seller.post("/api/my/products", product({ stock: 6 }))).body.product;
    await approve(p.id);

    const placed = (await buyer.post("/api/orders", { items: [{ id: p.id, qty: 4 }] })).body.order;
    expect(await stockOf(p.id)).toBe(2);

    const edited = await buyer.put(`/api/orders/${placed.id}/items`, { items: [{ id: p.id, qty: 1 }] });
    expect(edited.status).toBe(200);
    expect(edited.body.order.total).toBe(32000);
    expect(edited.body.order.items[0].qty).toBe(1);
    expect(await stockOf(p.id)).toBe(5); // 4 returned, 1 taken again

    // once Clisus verifies it, the order is locked for the buyer
    await pool.query("UPDATE orders SET verified_at = $1, status = 'confirmed' WHERE id = $2", [Date.now(), placed.id]);
    const locked = await buyer.put(`/api/orders/${placed.id}/items`, { items: [{ id: p.id, qty: 2 }] });
    expect(locked.status).toBe(409);
    expect(await stockOf(p.id)).toBe(5);
  });

  it("cancels the buyer's order and returns the stock, but not after it ships", async () => {
    const seller = await newClient("Cancel Seller");
    const buyer = await newClient("Cancel Buyer");
    const p = (await seller.post("/api/my/products", product({ stock: 5 }))).body.product;
    await approve(p.id);

    const first = (await buyer.post("/api/orders", { items: [{ id: p.id, qty: 3 }] })).body.order;
    expect(await stockOf(p.id)).toBe(2);

    const cancelled = await buyer.post(`/api/orders/${first.id}/cancel`, {});
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.order.status).toBe("cancelled");
    expect(await stockOf(p.id)).toBe(5);

    // a repeat is a no-op, not an error
    expect((await buyer.post(`/api/orders/${first.id}/cancel`, {})).body.alreadyCancelled).toBe(true);
    expect(await stockOf(p.id)).toBe(5);

    // shipped orders cannot be cancelled any more
    const second = (await buyer.post("/api/orders", { items: [{ id: p.id, qty: 2 }] })).body.order;
    await pool.query("UPDATE orders SET status = 'shipped' WHERE id = $1", [second.id]);
    const late = await buyer.post(`/api/orders/${second.id}/cancel`, {});
    expect(late.status).toBe(409);
    expect(await stockOf(p.id)).toBe(3);
  });

  it("guards the route: empty cart 400, anonymous 401, missing CSRF 403", async () => {
    const seller = await newClient("Seller");
    const buyer = await newClient("Buyer");
    const p = (await seller.post("/api/my/products", product({ stock: 2 }))).body.product;

    expect((await buyer.post("/api/orders", { items: [] })).status).toBe(400);
    expect(
      (await buyer.post("/api/orders", { items: [{ id: p.id, qty: "abc" }] })).status
    ).toBe(400);

    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.post("/api/orders", { items: [{ id: p.id, qty: 1 }] })).status).toBe(401);

    const noCsrf = await buyer.post("/api/orders", { items: [{ id: p.id, qty: 1 }] }, { csrf: false });
    expect(noCsrf.status).toBe(403);
    expect(await stockOf(p.id)).toBe(2); // none of the rejected attempts moved stock
  });
});
