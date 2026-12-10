/*
 * Clisus multi-seller fulfilment suite (Vitest + Supertest).
 *
 * A checkout can contain products from several companies. Clisus confirms the
 * parent order once (CONFIRM AND FORWARD), which creates one suborder per
 * seller; each seller then owns only its own suborder:
 *  - forwarding creates one suborder per selling company and notifies them,
 *  - a seller sees only its own suborder and its own product lines,
 *  - a foreign suborder is a 404 (no existence leak),
 *  - invalid transitions are refused (400), dispatch needs tracking details,
 *  - the parent status is derived (confirmed → shipped → delivered),
 *  - buyer cancellation closes the seller suborders,
 *  - buyer accounts cannot use the seller desk (403).
 */
import crypto from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";
import { approveGstCompanyFixture } from "./gst-test-helpers.js";

// tests/setup.js points DATABASE_URL at the throwaway `clisus_test` database
// and applies the real schema, so this suite only needs its own accounts.
process.env.OTP_ENABLED = "0";

const PW = "Sup3rSecret!pw";
let seq = 0;
const REG = (label = "Suborder Test") => ({
  name: `${label} ${++seq}`,
  email: `suborders${seq}@clisus-test.com`,
  password: PW,
  city: "Pune",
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
    get: (u) => send("get", u),
    post: (u, b, o) => send("post", u, b, o),
    put: (u, b, o) => send("put", u, b, o),
  };
}

async function newAccount(label = "Seller") {
  const c = makeClient();
  await c.get("/api/auth/me");
  const r = await c.post("/api/auth/register", REG(label));
  expect(r.status).toBe(201);
  await approveGstCompanyFixture(pool, r.body.company.id);
  return { client: c, company: r.body.company };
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

// A sellable, admin-approved listing owned by `seller`.
async function listing(admin, seller, name, price = 12000, stock = 50) {
  const created = await seller.post("/api/my/products", {
    name,
    category: "Solar Inverters",
    price,
    stock,
  });
  expect(created.status).toBe(201);
  const approved = await admin.post(`/api/admin/products/${created.body.product.id}/review`, {
    status: "approved",
  });
  expect(approved.status).toBe(200);
  return created.body.product;
}

beforeEach(() => resetRateLimits());
afterAll(async () => {
  await pool.end();
});

describe("multi-seller suborders", () => {
  it("forwards one parent order into a suborder per seller", async () => {
    const admin = await newAdmin();
    const sellerA = await newAccount("Alpha");
    const sellerB = await newAccount("Beta");
    const buyer = await newAccount("Buyer Co");
    const a = await listing(admin, sellerA.client, "Alpha Inverter");
    const b = await listing(admin, sellerB.client, "Beta Monitor");

    const placed = await buyer.client.post("/api/orders", {
      items: [
        { id: a.id, qty: 2 },
        { id: b.id, qty: 1 },
      ],
    });
    expect(placed.status).toBe(201);
    const orderId = placed.body.order.id;

    // Not forwarded yet: no seller sees anything, no suborder exists.
    const before = await admin.get("/api/admin/orders");
    const pending = before.body.orders.find((o) => o.id === orderId);
    expect(pending.verifiedAt).toBeNull();
    expect(pending.suborders).toEqual([]);
    expect((await sellerA.client.get("/api/seller/orders")).body.orders).toHaveLength(0);

    const forward = await admin.post(`/api/admin/orders/${orderId}/verify`, {});
    expect(forward.status).toBe(200);
    expect(forward.body.suborders).toHaveLength(2);
    expect(forward.body.order.status).toBe("confirmed");

    // Each seller sees exactly one suborder with only its own line.
    const mineA = await sellerA.client.get("/api/seller/orders");
    expect(mineA.status).toBe(200);
    expect(mineA.body.orders).toHaveLength(1);
    expect(mineA.body.orders[0].orderId).toBe(orderId);
    expect(mineA.body.orders[0].items.map((i) => i.name)).toEqual(["Alpha Inverter"]);
    expect(mineA.body.orders[0].status).toBe("forwarded");
    expect(mineA.body.orders[0].buyerName).toBe(buyer.company.name);

    const mineB = await sellerB.client.get("/api/seller/orders");
    expect(mineB.body.orders).toHaveLength(1);
    expect(mineB.body.orders[0].items.map((i) => i.name)).toEqual(["Beta Monitor"]);

    // The buyer's timeline records the admin's release.
    const buyerOrders = await buyer.client.get("/api/orders");
    const parent = buyerOrders.body.orders.find((o) => o.id === orderId);
    expect(parent.suborders).toHaveLength(2);
    expect(parent.timeline.some((e) => e.status === "forwarded" && e.actorRole === "admin")).toBe(true);

    // Sellers were notified; the buyer was told who has the order.
    const sellerNotes = await sellerA.client.get("/api/notifications");
    expect(sellerNotes.body.items.some((n) => n.type === "order_received")).toBe(true);
  });

  it("enforces the transition order, tracking on dispatch and tenant isolation", async () => {
    const admin = await newAdmin();
    const sellerA = await newAccount("Gamma");
    const sellerB = await newAccount("Delta");
    const buyer = await newAccount("Buyer Two");
    const a = await listing(admin, sellerA.client, "Gamma Sensor");
    const b = await listing(admin, sellerB.client, "Delta Valve");
    const placed = await buyer.client.post("/api/orders", {
      items: [
        { id: a.id, qty: 1 },
        { id: b.id, qty: 3 },
      ],
    });
    const orderId = placed.body.order.id;
    await admin.post(`/api/admin/orders/${orderId}/verify`, {});

    const subA = (await sellerA.client.get("/api/seller/orders")).body.orders[0];
    const subB = (await sellerB.client.get("/api/seller/orders")).body.orders[0];

    // Cross-tenant write is a 404, never a 403 that leaks existence.
    expect(
      (await sellerB.client.put(`/api/seller/orders/${subA.id}/status`, { status: "accepted" })).status
    ).toBe(404);

    // Skipping states is refused.
    expect(
      (await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, { status: "dispatched" })).status
    ).toBe(400);

    expect(
      (await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, { status: "accepted" })).status
    ).toBe(200);
    expect(
      (await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, { status: "processing" })).status
    ).toBe(200);
    expect(
      (await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, { status: "ready_for_dispatch" }))
        .status
    ).toBe(200);

    // Dispatch without tracking is refused; with tracking it succeeds.
    expect(
      (await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, { status: "dispatched" })).status
    ).toBe(400);
    expect(
      (
        await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, {
          status: "dispatched",
          trackingUrl: "javascript:alert(1)",
          carrier: "BlueDart",
          trackingNumber: "BD123",
        })
      ).status
    ).toBe(400);
    const dispatched = await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, {
      status: "dispatched",
      carrier: "BlueDart",
      trackingNumber: "BD123",
      trackingUrl: "https://track.example.com/BD123",
    });
    expect(dispatched.status).toBe(200);
    expect(dispatched.body.orderStatus).toBe("shipped");
    expect(dispatched.body.suborder.tracking.number).toBe("BD123");

    // The other seller's suborder is untouched, so the parent is not delivered.
    expect((await sellerB.client.get("/api/seller/orders")).body.orders[0].status).toBe("forwarded");

    const parent = (await buyer.client.get("/api/orders")).body.orders.find((o) => o.id === orderId);
    expect(parent.status).toBe("shipped");
    const buyerSubA = parent.suborders.find((s) => s.id === subA.id);
    expect(buyerSubA.status).toBe("dispatched");
    expect(buyerSubA.tracking).toEqual({
      carrier: "BlueDart",
      number: "BD123",
      url: "https://track.example.com/BD123",
    });

    // Both sellers finish their own part → the parent is delivered.
    await sellerA.client.put(`/api/seller/orders/${subA.id}/status`, { status: "delivered" });
    for (const status of ["accepted", "processing", "ready_for_dispatch"]) {
      expect(
        (await sellerB.client.put(`/api/seller/orders/${subB.id}/status`, { status })).status
      ).toBe(200);
    }
    await sellerB.client.put(`/api/seller/orders/${subB.id}/status`, {
      status: "dispatched",
      carrier: "Delhivery",
      trackingNumber: "DL999",
    });
    const delivered = await sellerB.client.put(`/api/seller/orders/${subB.id}/status`, {
      status: "delivered",
    });
    expect(delivered.body.orderStatus).toBe("delivered");
    const finalParent = (await buyer.client.get("/api/orders")).body.orders.find((o) => o.id === orderId);
    expect(finalParent.status).toBe("delivered");
    expect(finalParent.suborders.every((s) => s.status === "delivered")).toBe(true);
  });

  it("closes the seller suborders when the buyer cancels", async () => {
    const admin = await newAdmin();
    const seller = await newAccount("Epsilon");
    const buyer = await newAccount("Buyer Three");
    const p = await listing(admin, seller.client, "Epsilon Filter");
    const placed = await buyer.client.post("/api/orders", { items: [{ id: p.id, qty: 1 }] });
    const orderId = placed.body.order.id;
    await admin.post(`/api/admin/orders/${orderId}/verify`, {});

    const cancel = await buyer.client.post(`/api/orders/${orderId}/cancel`, {});
    expect(cancel.status).toBe(200);

    const subs = (await seller.client.get("/api/seller/orders")).body.orders;
    expect(subs.find((s) => s.orderId === orderId).status).toBe("cancelled");
    const parent = (await buyer.client.get("/api/orders")).body.orders.find((o) => o.id === orderId);
    expect(parent.status).toBe("cancelled");
  });

  it("refuses buyer accounts the seller desk and reports stock issues to admin", async () => {
    const admin = await newAdmin();
    const seller = await newAccount("Zeta");
    const buyer = await newAccount("Buyer Four");
    const p = await listing(admin, seller.client, "Zeta Probe");
    const placed = await buyer.client.post("/api/orders", { items: [{ id: p.id, qty: 1 }] });
    const orderId = placed.body.order.id;
    await admin.post(`/api/admin/orders/${orderId}/verify`, {});

    await pool.query("UPDATE companies SET role = 'buyer' WHERE id = $1", [buyer.company.id]);
    expect((await buyer.client.get("/api/seller/orders")).status).toBe(403);

    const sub = (await seller.client.get("/api/seller/orders")).body.orders[0];
    expect((await seller.client.post(`/api/seller/orders/${sub.id}/report-issue`, { message: "no" })).status).toBe(400);
    expect(
      (await seller.client.post(`/api/seller/orders/${sub.id}/report-issue`, {
        message: "Only 0 units left in the warehouse",
      })).status
    ).toBe(200);
    const notes = await admin.get("/api/notifications");
    expect(notes.body.items.some((n) => n.title.includes("Stock issue reported"))).toBe(true);
  });
});
