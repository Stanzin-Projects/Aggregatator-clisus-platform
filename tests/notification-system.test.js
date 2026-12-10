/*
 * Realtime notification system — end-to-end suite (Vitest + Supertest + a real
 * Socket.IO server on an ephemeral port).
 *
 * Covers the spec's scenarios:
 *  - business events notify exactly the right role (admin / company / buyer),
 *  - unread count, per-row read and persistence across a "refresh",
 *  - recipient scoping (one company can't touch another's rows, a buyer can't
 *    read admin rows),
 *  - unauthenticated socket connections are refused; an authenticated one
 *    receives the live event for its own account only,
 *  - the dedupe key collapses a repeated event into one row.
 *
 * Harness: the shared throwaway database created by tests/setup.js, a cookie
 * jar (session + csrf double-submit) and OTP off so signup signs in at once.
 */
import http from "node:http";
import crypto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { io as ioClient } from "socket.io-client";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";
import { initRealtime, closeRealtime } from "../server/realtime.js";
import { createNotificationService } from "../server/notifications.js";

process.env.OTP_ENABLED = "0";

const PW = "Sup3rSecret!pw";
let seq = 0;
let httpServer = null;
let baseUrl = null;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

const REG = (kind) => {
  const name = `Notify Co ${++seq}`;
  return {
    name,
    email: `notify${seq}@clisus-test.com`,
    password: PW,
    city: "Pune",
    gstin: "27ABCDE1234F1Z5",
    gstLegalName: name,
    ...(kind ? { kind } : {}),
    gstCertificate: {
      name: "gst.pdf",
      type: "application/pdf",
      data: "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64"),
    },
  };
};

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
    jar,
    get: (u) => send("get", u),
    post: (u, b) => send("post", u, b),
    put: (u, b) => send("put", u, b),
    del: (u) => send("del", u),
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

// A registered, verified seller ready to list products.
async function newCompany({ verify = true } = {}) {
  const c = makeClient();
  await c.get("/api/auth/me");
  const r = await c.post("/api/auth/register", REG());
  expect(r.status).toBe(201);
  const company = r.body.company;
  if (verify) {
    await pool.query(
      `UPDATE companies
          SET verified = 1, company_approval_status = 'approved',
              gst_verification_status = 'manual_verified', gst_verification_method = 'manual',
              gst_registration_status = 'active', gst_verified_at = $1,
              gst_official_details = $2::jsonb, gst_match_results = $3::jsonb
        WHERE id = $4`,
      [
        Date.now(),
        JSON.stringify({ gstin: company.gstin, legalName: company.gstLegalName }),
        JSON.stringify({ gstin: true, legalName: true, tradeName: null, address: null }),
        company.id,
      ]
    );
  }
  return { client: c, company };
}

async function newBuyer() {
  const c = makeClient();
  await c.get("/api/auth/me");
  const r = await c.post("/api/auth/register", REG("buyer"));
  expect(r.status).toBe(201);
  return { client: c, company: r.body.company };
}

async function addProduct(client, overrides = {}) {
  const r = await client.post("/api/my/products", {
    name: `Notify Product ${++seq}`,
    category: "Environmental Health & Safety",
    costPrice: 8000,
    companySellingPrice: 10000,
    stock: 5,
    ...overrides,
  });
  expect(r.status).toBe(201);
  return r.body.product;
}

const feed = (client, query = "") => client.get(`/api/notifications${query}`);
const unread = async (client) => (await client.get("/api/notifications/unread-count")).body.unreadCount;
const tick = () => new Promise((r) => setTimeout(r, 5));

beforeAll(async () => {
  httpServer = http.createServer(app);
  initRealtime(httpServer, { pool, sha256, now: () => Date.now() });
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

beforeEach(async () => {
  resetRateLimits();
  await pool.query("DELETE FROM notifications");
});

afterAll(async () => {
  await closeRealtime();
  await new Promise((resolve) => httpServer.close(resolve));
  await pool.end();
});

function connectSocket(session) {
  return ioClient(baseUrl, {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: session ? { Cookie: `clisus_session=${session}` } : {},
  });
}

describe("business events → the right recipient", () => {
  it("notifies admins on a product submission and the company on approval", async () => {
    const admin = await newAdmin();
    const { client, company } = await newCompany();
    await pool.query("DELETE FROM notifications");

    const product = await addProduct(client);

    const adminFeed = await feed(admin);
    expect(adminFeed.status).toBe(200);
    expect(adminFeed.body.items[0].type).toBe("product_submitted");
    expect(adminFeed.body.items[0].entityType).toBe("product");
    expect(adminFeed.body.items[0].companyId).toBe(company.id);
    expect(adminFeed.body.unreadCount).toBe(1);

    // Nothing leaked into the seller's own feed by submitting.
    expect((await feed(client)).body.total).toBe(0);

    const review = await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });
    expect(review.status).toBe(200);

    const sellerFeed = await feed(client);
    expect(sellerFeed.body.total).toBe(1);
    const n = sellerFeed.body.items[0];
    expect(n.type).toBe("product_approved");
    expect(n.entityId).toBe(product.id);
    expect(n.read).toBe(false);
    expect(await unread(client)).toBe(1);
  });

  it("tells a company when an admin accepts it, and unlocks its listing tools", async () => {
    const admin = await newAdmin();
    const { client, company } = await newCompany({ verify: false });
    expect((await client.get("/api/auth/me")).body.company.verified).toBe(false);
    await pool.query(
      `UPDATE companies
          SET gst_verification_status = 'manual_verified', gst_verification_method = 'manual',
              gst_registration_status = 'active', gst_verified_at = $1,
              gst_official_details = $2::jsonb, gst_match_results = $3::jsonb
        WHERE id = $4`,
      [
        Date.now(),
        JSON.stringify({ gstin: company.gstin, legalName: company.gstLegalName }),
        JSON.stringify({ gstin: true, legalName: true, tradeName: null, address: null }),
        company.id,
      ]
    );
    const body = () => ({
      name: `Unlock Product ${++seq}`,
      category: "Environmental Health & Safety",
      costPrice: 8000,
      companySellingPrice: 10000,
      stock: 5,
    });
    // Pending company: read-only until the admin accepts it.
    expect((await client.post("/api/my/products", body())).status).toBe(403);

    const accepted = await admin.post(`/api/admin/companies/${company.id}/verify`, {
      verified: true,
      suspended: false,
    });
    expect(accepted.status).toBe(200);

    const items = (await feed(client)).body.items;
    expect(items).toHaveLength(1);
    expect(items[0].type).toBe("company_approved");
    expect(items[0].entityType).toBe("company");
    expect(items[0].entityId).toBe(company.id);
    expect(await unread(client)).toBe(1);

    // The session carries the decision, so the UI unlocks without a reload.
    expect((await client.get("/api/auth/me")).body.company.verified).toBe(true);
    expect((await client.post("/api/my/products", body())).status).toBe(201);

    // Re-saving the same decision is not a new event.
    await admin.post(`/api/admin/companies/${company.id}/verify`, { verified: true, suspended: false });
    expect((await feed(client)).body.total).toBe(1);
  });

  it("notifies the company when a product is rejected", async () => {
    const admin = await newAdmin();
    const { client } = await newCompany();
    const product = await addProduct(client);
    await admin.post(`/api/admin/products/${product.id}/review`, { status: "rejected" });

    const items = (await feed(client)).body.items;
    expect(items[0].type).toBe("product_rejected");
    expect(items[0].title).toContain(product.name);
  });

  it("notifies the company when the platform changes its selling price", async () => {
    const admin = await newAdmin();
    const { client } = await newCompany();
    const product = await addProduct(client);
    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });
    await pool.query("DELETE FROM notifications");

    const priced = await admin.put(`/api/admin/products/${product.id}/pricing`, {
      clisusAdditionalAmount: 250,
    });
    expect(priced.status).toBe(200);

    const items = (await feed(client)).body.items;
    expect(items).toHaveLength(1);
    expect(items[0].type).toBe("product_price_updated");
    expect(items[0].body).toContain("250");
  });

  it("notifies verified sellers of a new buyer enquiry and admins of platform activity", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();
    await pool.query("DELETE FROM notifications");

    const rfq = await buyer.post("/api/rfqs", { title: "50 solar inverters", quantity: 50 });
    expect(rfq.status).toBe(201);

    const sellerItems = (await feed(seller)).body.items;
    expect(sellerItems[0].type).toBe("enquiry_received");
    expect(sellerItems[0].entityType).toBe("rfq");
    expect(sellerItems[0].entityId).toBe(rfq.body.rfq.id);

    const adminItems = (await feed(admin)).body.items;
    expect(adminItems[0].type).toBe("rfq_posted");

    // The buyer who posted it is not notified about their own enquiry.
    expect((await feed(buyer)).body.total).toBe(0);
  });

  it("notifies the buyer when a seller quotes on their RFQ", async () => {
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();
    const rfq = await buyer.post("/api/rfqs", { title: "ETP upgrade" });
    await pool.query("DELETE FROM notifications");

    const quote = await seller.post(`/api/rfqs/${rfq.body.rfq.id}/quotations`, {
      price: 250000,
      notes: "Turnkey",
    });
    expect(quote.status).toBe(201);

    const items = (await feed(buyer)).body.items;
    expect(items[0].type).toBe("quotation_received");
    expect(items[0].entityType).toBe("quotation");
    expect(items[0].entityId).toBe(quote.body.quotation.id);
  });

  it("notifies the seller when the buyer accepts the quotation", async () => {
    const { client: seller } = await newCompany();
    const { client: buyer } = await newBuyer();
    const rfq = await buyer.post("/api/rfqs", { title: "Wind hybrid" });
    const quote = await seller.post(`/api/rfqs/${rfq.body.rfq.id}/quotations`, { price: 999 });
    await pool.query("DELETE FROM notifications");

    const decision = await buyer.post(
      `/api/rfqs/${rfq.body.rfq.id}/quotations/${quote.body.quotation.id}/decision`,
      { status: "accepted" }
    );
    expect(decision.status).toBe(200);
    expect(decision.body.quotation.status).toBe("accepted");

    const items = (await feed(seller)).body.items;
    expect(items[0].type).toBe("quotation_accepted");
    expect(items[0].entityId).toBe(quote.body.quotation.id);
  });

  it("notifies the admin first on an order, and the seller only after verification", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const product = await addProduct(seller);
    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });

    const { client: buyer } = await newBuyer();
    await pool.query("DELETE FROM notifications");

    const order = await buyer.post("/api/orders", { items: [{ id: product.id, qty: 2 }] });
    expect(order.status).toBe(201);

    // The platform sees it first; the seller still has nothing.
    const adminItems = (await feed(admin)).body.items;
    expect(adminItems[0].type).toBe("order_placed");
    expect(adminItems[0].entityType).toBe("order");
    expect((await feed(seller)).body.items).toHaveLength(0);

    const buyerItems = (await feed(buyer)).body.items;
    expect(buyerItems[0].type).toBe("order_confirmation");

    // A status change before verification must not leak to the seller either.
    const queued = await admin.get("/api/admin/orders");
    expect(queued.status).toBe(200);
    expect(queued.body.orders.find((o) => o.id === order.body.order.id).verifiedAt).toBeNull();

    const verified = await admin.post(`/api/admin/orders/${order.body.order.id}/verify`, {});
    expect(verified.status).toBe(200);
    expect(verified.body.order.status).toBe("confirmed");

    const sellerItems = (await feed(seller)).body.items;
    expect(sellerItems[0].type).toBe("order_received");
    expect(sellerItems[0].entityType).toBe("order");

    const moved = await admin.put(`/api/admin/orders/${order.body.order.id}/status`, {
      status: "shipped",
    });
    expect(moved.status).toBe(200);
    expect(moved.body.order.status).toBe("shipped");

    expect((await feed(buyer)).body.items[0].type).toBe("order_status_updated");
    expect((await feed(seller)).body.items[0].type).toBe("order_status_updated");
  });
});

describe("read state & persistence", () => {
  it("marks one notification read, then persists that state on refetch", async () => {
    const admin = await newAdmin();
    await newCompany();
    await tick();
    await newCompany();

    const page = await feed(admin);
    expect(page.body.items).toHaveLength(2);
    expect(page.body.unreadCount).toBe(2);
    const target = page.body.items[0];

    const read = await admin.post(`/api/notifications/${target.id}/read`, {});
    expect(read.status).toBe(200);
    expect(read.body.unreadCount).toBe(1);
    expect(read.body.notification.read).toBe(true);

    // A fresh request (as after a page refresh) still sees exactly one unread.
    const again = await feed(admin);
    expect(again.body.unreadCount).toBe(1);
    expect(again.body.items.find((x) => x.id === target.id).read).toBe(true);
  });

  it("marks everything read and filters by unread/read", async () => {
    const admin = await newAdmin();
    await newCompany();
    await tick();
    await newCompany();

    const all = await admin.post("/api/notifications/read-all", {});
    expect(all.status).toBe(200);
    expect(all.body.marked).toBe(2);
    expect(await unread(admin)).toBe(0);

    expect((await feed(admin, "?filter=unread")).body.total).toBe(0);
    expect((await feed(admin, "?filter=read")).body.total).toBe(2);
    expect((await feed(admin, "?filter=all")).body.total).toBe(2);
  });

  it("filters by category types and ignores invalid type values", async () => {
    const admin = await newAdmin();
    await newCompany();
    await tick();
    await newCompany();

    const only = await feed(admin, "?types=company_registration");
    expect(only.body.total).toBe(2);
    expect(only.body.items.every((x) => x.type === "company_registration")).toBe(true);

    expect((await feed(admin, "?types=product_submitted,product_approved")).body.total).toBe(0);
    // Garbage is dropped, not interpolated into SQL.
    expect((await feed(admin, "?types=';DROP TABLE notifications;--")).status).toBe(200);
    expect((await feed(admin, "?types=company_registration")).body.total).toBe(2);
  });

  it("paginates with total and hasMore", async () => {
    const admin = await newAdmin();
    for (let i = 0; i < 3; i++) {
      await newCompany();
      await tick();
    }

    const p1 = await feed(admin, "?offset=0&limit=1");
    expect(p1.body.items).toHaveLength(1);
    expect(p1.body.total).toBe(3);
    expect(p1.body.hasMore).toBe(true);

    const p3 = await feed(admin, "?offset=2&limit=1");
    expect(p3.body.items).toHaveLength(1);
    expect(p3.body.hasMore).toBe(false);
    expect(p3.body.items[0].id).not.toBe(p1.body.items[0].id);
  });
});

describe("authorization", () => {
  it("stops one company from reading or deleting another company's notification", async () => {
    const admin = await newAdmin();
    const { client: a } = await newCompany();
    const { client: b } = await newCompany();

    const adminItems = (await feed(admin)).body.items;
    expect(adminItems.length).toBeGreaterThan(0);

    // b's feed is its own (empty) — a's or the admin's rows never appear.
    expect((await feed(b)).body.total).toBe(0);

    const foreignRead = await b.post(`/api/notifications/${adminItems[0].id}/read`, {});
    expect(foreignRead.status).toBe(404);
    const foreignDelete = await b.del(`/api/notifications/${adminItems[0].id}`);
    expect(foreignDelete.status).toBe(404);

    // Still unread for the real owner.
    expect((await feed(admin)).body.unreadCount).toBe(adminItems.filter((x) => !x.read).length);
  });

  it("keeps admins' notifications away from buyers", async () => {
    const admin = await newAdmin();
    await newCompany();
    const { client: buyer } = await newBuyer();
    const adminNotif = (await feed(admin)).body.items[0];

    expect((await feed(buyer)).body.total).toBe(0);
    expect((await buyer.post(`/api/notifications/${adminNotif.id}/read`, {})).status).toBe(404);
    expect((await buyer.del(`/api/notifications/${adminNotif.id}`)).status).toBe(404);
  });

  it("refuses unauthenticated API callers with 401", async () => {
    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.get("/api/notifications")).status).toBe(401);
    expect((await anon.get("/api/notifications/unread-count")).status).toBe(401);
    expect((await anon.post("/api/notifications/read-all", {})).status).toBe(401);
  });

  it("refuses a notification mutation without a CSRF token", async () => {
    const admin = await newAdmin();
    await newCompany();
    const n = (await feed(admin)).body.items[0];
    const noCsrf = await request(app)
      .post(`/api/notifications/${n.id}/read`)
      .set("Cookie", [...admin.jar].map(([k, v]) => `${k}=${v}`).join("; "))
      .send({});
    expect(noCsrf.status).toBe(403);
  });
});

describe("realtime delivery", () => {
  it("rejects a socket without a valid session", async () => {
    const socket = connectSocket(null);
    const err = await new Promise((resolve) => {
      socket.on("connect", () => resolve(null));
      socket.on("connect_error", (e) => resolve(e));
      setTimeout(() => resolve(new Error("timeout")), 4000);
    });
    socket.close();
    expect(err).toBeTruthy();
    expect(err.message).toBe("unauthorized");
  });

  it("delivers a live event only to the recipient's room", async () => {
    const admin = await newAdmin();
    const { client: seller, company: sellerCompany } = await newCompany();
    const { client: other } = await newCompany(); // a different company, connected too
    const product = await addProduct(seller);

    const sellerSocket = connectSocket(seller.jar.get("clisus_session"));
    const otherSocket = connectSocket(other.jar.get("clisus_session"));
    await Promise.all([
      new Promise((r) => sellerSocket.on("connect", r)),
      new Promise((r) => otherSocket.on("connect", r)),
    ]);

    const received = [];
    const leaked = [];
    sellerSocket.on("notification:new", (n) => received.push(n));
    otherSocket.on("notification:new", (n) => leaked.push(n));

    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });

    const event = await new Promise((resolve) => {
      const t = setInterval(() => {
        if (received.length) {
          clearInterval(t);
          resolve(received[0]);
        }
      }, 20);
      setTimeout(() => {
        clearInterval(t);
        resolve(null);
      }, 4000);
    });

    sellerSocket.close();
    otherSocket.close();

    expect(event).toBeTruthy();
    expect(event.type).toBe("product_approved");
    expect(event.entityId).toBe(product.id);
    expect(event.companyId).toBe(sellerCompany.id);
    // The other company's socket must not have seen it.
    expect(leaked).toHaveLength(0);
  });
});

describe("duplicates", () => {
  it("stores one row when the same business event is recorded twice", async () => {
    const admin = await newAdmin();
    const adminId = (await admin.get("/api/auth/me")).body.company.id;
    const { company } = await newCompany();
    const service = createNotificationService({
      pool,
      now: () => Date.now(),
      id: () => crypto.randomUUID(),
      emit: () => {},
    });
    const event = {
      type: "test_event",
      title: "Same event",
      entityType: "company",
      entityId: company.id,
      companyId: company.id,
      dedupeKey: `test_event:${company.id}`,
    };

    // The same event delivered twice (retry / double-click) is one row.
    const first = await service.notify([adminId], event);
    const second = await service.notify([adminId], event);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(0);

    const rows = await pool.query(
      "SELECT COUNT(*)::int AS n FROM notifications WHERE type = 'test_event'"
    );
    expect(rows.rows[0].n).toBe(1);
  });
});
