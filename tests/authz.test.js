/*
 * Authorization matrix (SEC-7) — the security model locked by tests before any
 * dashboard work is layered on top.
 *
 * Every case asserts a SERVER decision, not a hidden button:
 *  - cross-tenant product access → 404 (no existence leak),
 *  - non-admin on admin routes → 403; admin happy path → 200,
 *  - mutations without a CSRF token → 403,
 *  - a suspended account loses access on the very next request even though its
 *    session cookie is still valid (suspension is a kill-switch),
 *  - companies and the platform admin can list products; buyers cannot,
 *  - registration can never self-assign the admin role,
 *  - public/seller DTOs never carry the platform margin (Clisus amount),
 *  - foreign RFQs / quotations → 404.
 */
import crypto from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";
import { approveGstCompanyFixture } from "./gst-test-helpers.js";

process.env.OTP_ENABLED = "0";

const PW = "Sup3rSecret!pw";
let seq = 0;

const REG = (kind) => ({
  name: `Authz Co ${++seq}`,
  email: `authz${seq}@clisus-test.com`,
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
     VALUES ($1,'Clisus Admin',$2,$3,1,'admin',0,$4)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email, scryptHash(password), Date.now()]
  );
  const c = makeClient();
  await c.get("/api/auth/me");
  const login = await c.post("/api/auth/login", { email, password });
  expect(login.status).toBe(200);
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
  name: `Authz Product ${++seq}`,
  category: "Environmental Health & Safety",
  costPrice: 8000,
  companySellingPrice: 10000,
  stock: 3,
});

beforeEach(async () => {
  resetRateLimits();
  await pool.query("DELETE FROM notifications");
});

afterAll(async () => {
  await pool.end();
});

describe("cross-tenant product access", () => {
  it("returns 404 for another company's product on read, update and delete", async () => {
    const { client: a } = await newCompany();
    const { client: b } = await newCompany();
    const created = await a.post("/api/my/products", productBody());
    expect(created.status).toBe(201);
    const pid = created.body.product.id;

    const upd = await b.put(`/api/my/products/${pid}`, productBody());
    expect(upd.status).toBe(404);

    const del = await b.del(`/api/my/products/${pid}`);
    expect(del.status).toBe(404);

    // B's own listing never shows A's row.
    const mine = await b.get("/api/my/products");
    expect(mine.body.products).toHaveLength(0);
    const stillThere = await a.get("/api/my/products");
    expect(stillThere.body.products).toHaveLength(1);
  });
});

describe("admin-only routes", () => {
  it("answers 403 to companies and buyers, 200 to the admin", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();

    for (const c of [seller, buyer]) {
      expect((await c.get("/api/admin/companies")).status).toBe(403);
      expect((await c.get("/api/admin/products")).status).toBe(403);
      expect((await c.get("/api/admin/notifications")).status).toBe(403);
      expect((await c.get("/api/admin/notifications/feed")).status).toBe(403);
    }

    expect((await admin.get("/api/admin/companies")).status).toBe(200);
    expect((await admin.get("/api/admin/products")).status).toBe(200);
    expect((await admin.get("/api/admin/notifications")).status).toBe(200);
  });

  it("stops a seller from moving an order's status", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const product = (await seller.post("/api/my/products", productBody())).body.product;
    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });
    const { client: buyer } = await newBuyer();
    const order = await buyer.post("/api/orders", { items: [{ id: product.id, qty: 1 }] });
    expect(order.status).toBe(201);

    const res = await seller.put(`/api/admin/orders/${order.body.order.id}/status`, { status: "shipped" });
    expect(res.status).toBe(403);
  });
});

describe("CSRF", () => {
  it("rejects mutating requests without the double-submit token", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();
    const product = (await seller.post("/api/my/products", productBody())).body.product;
    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });
    const order = await buyer.post("/api/orders", { items: [{ id: product.id, qty: 1 }] });

    expect((await seller.post("/api/my/products", productBody(), { csrf: false })).status).toBe(403);
    expect((await buyer.post("/api/rfqs", { title: "No CSRF" }, { csrf: false })).status).toBe(403);
    expect((await buyer.post("/api/notifications/read-all", {}, { csrf: false })).status).toBe(403);
    expect(
      (await admin.put(`/api/admin/orders/${order.body.order.id}/status`, { status: "confirmed" }, { csrf: false }))
        .status
    ).toBe(403);
  });
});

describe("suspension is immediate", () => {
  it("revokes an existing session on the next request and hides its listings", async () => {
    const admin = await newAdmin();
    const { client: seller, company } = await newCompany();
    const created = await seller.post("/api/my/products", productBody());
    expect(created.status).toBe(201);
    await admin.post(`/api/admin/products/${created.body.product.id}/review`, { status: "approved" });

    // Public feed shows it while the company is in good standing.
    expect((await request(app).get("/api/products")).body.products.some((p) => p.id === created.body.product.id)).toBe(true);

    // Admin revokes the company; the seller's cookie is untouched.
    const revoke = await admin.post(`/api/admin/companies/${company.id}/verify`, {
      verified: false,
      suspended: true,
    });
    expect(revoke.status).toBe(200);

    expect((await seller.get("/api/my/products")).status).toBe(403);
    expect((await seller.post("/api/my/products", productBody())).status).toBe(403);

    const { client: buyer } = await newBuyer();
    expect((await buyer.post("/api/orders", { items: [{ id: created.body.product.id, qty: 1 }] })).status).toBe(400);
    expect((await request(app).get("/api/products")).body.products.some((p) => p.id === created.body.product.id)).toBe(false);
  });
});

describe("seller capability", () => {
  it("refuses buyers the product-listing routes, but not the admin", async () => {
    const admin = await newAdmin();
    const { client: buyer } = await newBuyer();

    const asBuyer = await buyer.post("/api/my/products", productBody());
    expect(asBuyer.status).toBe(403);
    expect(asBuyer.body.error).toMatch(/buyer accounts cannot list/i);

    // The platform admin runs its own listings through the same routes, and
    // only ever sees the rows it owns.
    const asAdmin = await admin.post("/api/my/products", productBody());
    expect(asAdmin.status).toBe(201);
    const pid = asAdmin.body.product.id;
    const mine = await admin.get("/api/my/products");
    expect(mine.body.products.some((p) => p.id === pid)).toBe(true);

    // Editing is scoped to that same owner.
    const upd = await admin.put(`/api/my/products/${pid}`, { ...productBody(), stock: 5 });
    expect(upd.status).toBe(200);
  });
});

describe("role escalation", () => {
  it("ignores a role supplied at registration", async () => {
    const c = makeClient();
    await c.get("/api/auth/me");
    const r = await c.post("/api/auth/register", { ...REG(), role: "admin", kind: "company" });
    expect(r.status).toBe(201);
    expect(r.body.company.role).toBe("company");
    expect((await c.get("/api/admin/companies")).status).toBe(403);
  });
});

describe("DTO leakage", () => {
  it("never exposes cost, company selling price or the Clisus margin publicly", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const product = (await seller.post("/api/my/products", productBody())).body.product;
    await admin.post(`/api/admin/products/${product.id}/review`, {
      status: "approved",
      clisusAdditionalAmount: 2000,
    });

    const pub = (await request(app).get("/api/products")).body.products.find((p) => p.id === product.id);
    expect(pub).toBeTruthy();
    for (const key of ["costPrice", "companySellingPrice", "clisusAdditionalAmount", "finalSellingPrice"]) {
      expect(pub).not.toHaveProperty(key);
    }
    expect(pub.price).toBe(12000); // final = 10,000 selling + 2,000 Clisus

    // The seller sees its own inputs + the public final price, never the margin.
    const mine = (await seller.get("/api/my/products")).body.products[0];
    expect(mine.costPrice).toBe(8000);
    expect(mine.companySellingPrice).toBe(10000);
    expect(mine.finalSellingPrice).toBe(12000);
    expect(mine).not.toHaveProperty("clisusAdditionalAmount");
  });
});

describe("RFQ ownership", () => {
  it("hides another buyer's RFQ and refuses its quotation decision", async () => {
    const { client: seller } = await newCompany();
    const { client: buyerA } = await newBuyer();
    const { client: buyerB } = await newBuyer();

    const rfq = await buyerA.post("/api/rfqs", { title: "Owner only" });
    expect(rfq.status).toBe(201);
    const quote = await seller.post(`/api/rfqs/${rfq.body.rfq.id}/quotations`, { price: 500 });

    expect((await buyerB.get(`/api/rfqs/${rfq.body.rfq.id}`)).status).toBe(404);
    const decision = await buyerB.post(
      `/api/rfqs/${rfq.body.rfq.id}/quotations/${quote.body.quotation.id}/decision`,
      { status: "accepted" }
    );
    expect(decision.status).toBe(404);
  });
});
