/*
 * Clisus inventory test suite (Vitest + Supertest).
 *
 * Stock is the unit count the seller declares and the buyer sees:
 *  - create/update accept a whole number >= 0 and echo it back in productOut,
 *  - 0 is a real value (out of stock), not "absent",
 *  - an omitted key on update keeps the stored count,
 *  - fractional/negative/huge counts are rejected with 400,
 *  - the public feed carries the same number the seller manages.
 *
 * Harness: per-file throwaway database (tests/setup.js builds `clisus_test`
 * once for the run), a cookie jar (session + csrf double-submit) and OTP off
 * so signup signs in immediately.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Pool } from "pg";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";

// Signup signs the account in immediately in this suite (no emailed OTP).
process.env.OTP_ENABLED = "0";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(__dirname, "..");
const DB_NAME = "clisus_test_pstock";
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
const REG = () => ({
  name: "Stock Test Industries",
  email: `stock${++seq}@clisus-test.com`,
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

async function newClient() {
  const c = makeClient();
  await c.get("/api/auth/me"); // primes the csrf cookie, like the SPA does
  const r = await c.post("/api/auth/register", REG());
  expect(r.status).toBe(201);
  // This suite exercises an approved seller: admin acceptance is setup here,
  // not the behaviour under test (covered by the pending-approval test below).
  await pool.query("UPDATE companies SET verified = 1 WHERE email = $1", [r.body.company.email]);
  return c;
}

const product = (extra = {}) => ({
  name: "Solar Panel 450W",
  category: "Solar Panels",
  price: 18500,
  moq: 1,
  ...extra,
});

// Product approval is setup here, not the behaviour under test (the review
// flow lives in tests/product-pricing.test.js) — same idea as verified = 1.
const approve = (pid) =>
  pool.query(
    "UPDATE products SET approval_status = 'approved', final_selling_price = price, approved_at = $2 WHERE id = $1",
    [pid, Date.now()]
  );

describe("product stock (inventory)", () => {
  it("stores the declared count and returns it to the seller and the public feed", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", product({ stock: 42 }));
    expect(r.status).toBe(201);
    expect(r.body.product.stock).toBe(42);

    const mine = await c.get("/api/my/products");
    expect(mine.body.products[0].stock).toBe(42);

    await approve(r.body.product.id); // listings reach buyers only once approved
    const feed = await c.get("/api/products");
    const listed = feed.body.products.find((p) => p.id === r.body.product.id);
    expect(listed).toBeTruthy();
    expect(listed.stock).toBe(42); // buyers see exactly what the seller set
  });

  it("treats 0 as a real out-of-stock value, not as 'missing'", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", product({ stock: 0 }));
    expect(r.status).toBe(201);
    expect(r.body.product.stock).toBe(0);

    await approve(r.body.product.id);
    const feed = await c.get("/api/products");
    expect(feed.body.products.find((p) => p.id === r.body.product.id).stock).toBe(0);
  });

  it("keeps the stored count when an update omits the key and applies it when sent", async () => {
    const c = await newClient();
    const created = (await c.post("/api/my/products", product({ stock: 17 }))).body.product;

    const kept = await c.put(`/api/my/products/${created.id}`, { price: 19000 });
    expect(kept.status).toBe(200);
    expect(kept.body.product.stock).toBe(17);
    expect(kept.body.product.price).toBe(19000);

    const lowered = await c.put(`/api/my/products/${created.id}`, { stock: 3 });
    expect(lowered.status).toBe(200);
    expect(lowered.body.product.stock).toBe(3);
  });

  it("rejects fractional, negative and absurd stock counts with 400", async () => {
    const c = await newClient();
    for (const bad of [-1, 1.5, "abc", 1e12]) {
      const r = await c.post("/api/my/products", product({ stock: bad }));
      expect(r.status, `stock=${JSON.stringify(bad)}`).toBe(400);
      expect(r.body.error).toMatch(/stock/i);
    }
  });
});

describe("company approval gate (admin accept / reject)", () => {
  it("holds a pending company back, opens up after acceptance, refuses after rejection", async () => {
    const c = makeClient();
    await c.get("/api/auth/me"); // primes the csrf cookie
    const reg = REG();
    const r = await c.post("/api/auth/register", reg);
    expect(r.status).toBe(201);

    // pending: the registration is with the admin — no listing yet
    const blocked = await c.post("/api/my/products", product());
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toMatch(/approval/i);

    // admin accepts → the same session can list immediately
    await pool.query("UPDATE companies SET verified = 1 WHERE email = $1", [reg.email]);
    const ok = await c.post("/api/my/products", product());
    expect(ok.status).toBe(201);

    // admin rejects → suspended, product routes refuse again
    await pool.query("UPDATE companies SET verified = 0, suspended = 1 WHERE email = $1", [reg.email]);
    const rejected = await c.post("/api/my/products", product());
    expect(rejected.status).toBe(403);
  });

  it("exposes the pending registrations to the admin and hides them from everyone else", async () => {
    // Bootstrap never runs under Vitest, so create the boot admin on demand
    // (same pattern as tests/gst-certificate.test.js).
    const adminEmail = process.env.ADMIN_EMAIL || "admin@clisus.com";
    const adminPassword = process.env.TEST_ADMIN_PASSWORD;
    await pool.query(
      `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
       VALUES ($1,'Clisus Admin',$2,$3,1,'admin',0,$4)
       ON CONFLICT (email) DO NOTHING`,
      [crypto.randomUUID(), adminEmail, scryptHash(adminPassword), Date.now()]
    );

    const adminJar = makeClient();
    await adminJar.get("/api/auth/me"); // primes the csrf cookie
    const login = await adminJar.post("/api/auth/login", {
      email: adminEmail,
      password: adminPassword,
    });
    expect(login.status).toBe(200);

    const company = REG();
    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.post("/api/auth/register", company)).status).toBe(201);

    const asAdmin = await adminJar.get("/api/admin/notifications");
    expect(asAdmin.status).toBe(200);
    expect(asAdmin.body.pending).toBeGreaterThanOrEqual(1);
    expect(asAdmin.body.recent.some((n) => n.name === company.name)).toBe(true);

    // non-admins (here: the pending company itself) are refused, guests get 401
    const seller = await newClient();
    expect((await seller.get("/api/admin/notifications")).status).toBe(403);
    expect((await anon.get("/api/admin/notifications")).status).toBe(403);
    const guest = makeClient();
    await guest.get("/api/auth/me"); // csrf only, no session
    expect((await guest.get("/api/admin/notifications")).status).toBe(401);
  });
});
