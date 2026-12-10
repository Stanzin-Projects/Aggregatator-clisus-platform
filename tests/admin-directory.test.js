import { afterAll, describe, it, expect } from "vitest";
import request from "supertest";
import { app, pool, scryptHash } from "../server/index.js";
import { approveGstCompanyFixture } from "./gst-test-helpers.js";

process.env.OTP_ENABLED = "0";

const PW = "Sup3rSecret!pw";
let seq = 0;

const REG = (kind) => ({
  name: `Dir Test ${++seq}`,
  email: `dirtest${seq}@clisus-test.com`,
  password: PW,
  ...(kind ? { kind } : {}),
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
    put: (u, b, o) => send("put", u, b, o),
    del: (u, o) => send("del", u, o),
  };
}

async function newAdmin() {
  const email = process.env.ADMIN_EMAIL || "admin@clisus.com";
  const password = process.env.TEST_ADMIN_PASSWORD;
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,'Admin Dir',$2,$3,1,'admin',0,$4)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email, scryptHash(password), Date.now()]
  );
  const c = makeClient();
  await c.get("/api/auth/me");
  await c.post("/api/auth/login", { email, password });
  return c;
}

async function newCompany({ verified = true } = {}) {
  const c = makeClient();
  await c.get("/api/auth/me");
  const r = await c.post("/api/auth/register", REG());
  expect(r.status).toBe(201);
  if (verified) await approveGstCompanyFixture(pool, r.body.company.id);
  return { client: c, company: r.body.company };
}

async function newBuyer() {
  const c = makeClient();
  await c.get("/api/auth/me");
  const r = await c.post("/api/auth/register", REG("buyer"));
  expect(r.status).toBe(201);
  return { client: c, company: r.body.company };
}

const productBody = () => ({
  name: `Dir Product ${++seq}`,
  category: "Environmental Health & Safety",
  costPrice: 8000,
  companySellingPrice: 10000,
  stock: 3,
});

async function placeOrder(buyer, items, overrideStatus) {
  const order = await buyer.post("/api/orders", { items });
  if (order.status !== 201 && order.status !== 400) {
    throw new Error(`Unexpected order status: ${order.status}`);
  }
  if (order.status === 201 && overrideStatus !== undefined) {
    await pool.query(
      "UPDATE orders SET status = $1 WHERE buyer_id = $2 AND product_id = $3",
      [overrideStatus, buyer.company.id, items[0].id]
    );
  }
  return order;
}

function expectBuyerCard(b, expected) {
  expect(b.orderCount).toBe(expected.orderCount ?? 0);
  expect(Number(b.totalSpent)).toBeCloseTo(expected.totalSpent ?? 0, 2);
  expect(b.deliveredCount).toBe(expected.deliveredCount ?? 0);
  expect(b.cancelledCount).toBe(expected.cancelledCount ?? 0);
  if (expected.lastOrderAt !== undefined) {
    expect(b.lastOrderAt).toBe(expected.lastOrderAt);
  } else {
    expect(b.lastOrderAt).toBeNull();
  }
}

function expectCompanyCard(c, expected) {
  expect(c.productCount).toBe(expected.productCount ?? 0);
  expect(c.approvedProductCount).toBe(expected.approvedProductCount ?? null);
  expect(c.pendingProductCount).toBe(expected.pendingProductCount ?? null);
  expect(c.orderCount).toBe(expected.orderCount ?? 0);
}

// ==== Admin directory authorization ====

describe("admin directory authorization", () => {
  it("answers 401 anonymous on both admin routes", async () => {
    const anon = request(app);

    const companies = await anon.get("/api/admin/companies").expect(401);
    expect(companies.body.error).toContain("");

    const buyers = await anon.get("/api/admin/buyers").expect(401);
    expect(buyers.body.error).toContain("");
  });

  it("answers 403 to non-admin on both admin routes", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();

    for (const c of [seller, buyer]) {
      expect((await c.get("/api/admin/companies")).status).toBe(403);
      expect((await c.get("/api/admin/buyers")).status).toBe(403);
    }

    expect((await admin.get("/api/admin/companies")).status).toBe(200);
    expect((await admin.get("/api/admin/buyers")).status).toBe(200);
  });

  it("companies list returns 403 for non-admin, admin sees companies", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();

    const sellerCompanies = await seller.get("/api/admin/companies");
    expect(sellerCompanies.status).toBe(403);

    const buyerCompanies = await buyer.get("/api/admin/companies");
    expect(buyerCompanies.status).toBe(403);

    const adminCompanies = await admin.get("/api/admin/companies");
    expect(adminCompanies.status).toBe(200);
    expect(adminCompanies.body.companies).toBeTruthy();
    expect(adminCompanies.body.companies.length).toBeGreaterThan(0);
  });

  it("buyers list returns 403 for non-admin, admin sees only buyers", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();

    const sellerBuyers = await seller.get("/api/admin/buyers");
    expect(sellerBuyers.status).toBe(403);

    const buyerBuyers = await buyer.get("/api/admin/buyers");
    expect(buyerBuyers.status).toBe(403);

    const adminBuyers = await admin.get("/api/admin/buyers");
    expect(adminBuyers.status).toBe(200);
    expect(adminBuyers.body.buyers).toBeTruthy();
    expect(adminBuyers.body.buyers.every((b) => b.role === "buyer")).toBe(true);
  });

  it("seller and buyer 403 on both admin routes", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();

    expect((await seller.get("/api/admin/companies")).status).toBe(403);
    expect((await seller.get("/api/admin/buyers")).status).toBe(403);
    expect((await buyer.get("/api/admin/companies")).status).toBe(403);
    expect((await buyer.get("/api/admin/buyers")).status).toBe(403);

    expect((await admin.get("/api/admin/companies")).status).toBe(200);
    expect((await admin.get("/api/admin/buyers")).status).toBe(200);
  });
});

afterAll(async () => {
  await pool.end();
});