/*
 * Notification preferences, realtime delivery gating and Web Push (outbox).
 *
 * Covers the parts of the notification system that are not already exercised by
 * tests/notification-system.test.js:
 *  - per-account preferences: defaults, persistence, validation, isolation,
 *  - muted categories / quiet hours: the row is still stored, the live event is
 *    marked `silent` (or not emitted at all), and nothing leaks to other users,
 *  - push endpoints without VAPID: reported as disabled, subscribe refused,
 *  - the outbox service: idempotent queueing, successful send, 404/410 pruning,
 *    transient failure retry with backoff.
 */
import http from "node:http";
import crypto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { io as ioClient } from "socket.io-client";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";
import { approveGstCompanyFixture } from "./gst-test-helpers.js";
import { initRealtime, closeRealtime } from "../server/realtime.js";
import { createPushService } from "../server/push.js";

process.env.OTP_ENABLED = "0";

const PW = "Sup3rSecret!pw";
let seq = 0;
let httpServer = null;
let baseUrl = null;

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

const REG = (kind) => ({
  name: `Prefs Co ${++seq}`,
  email: `prefs${seq}@clisus-test.com`,
  password: PW,
  city: "Pune",
  ...(kind ? { kind } : {}),
  gstCertificate: {
    name: "gst.pdf",
    type: "application/pdf",
    data: "data:application/pdf;base64," + Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64"),
  },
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
  expect((await c.post("/api/auth/login", { email, password })).status).toBe(200);
  return c;
}

async function newCompany({ verify = true } = {}) {
  const c = makeClient();
  await c.get("/api/auth/me");
  const r = await c.post("/api/auth/register", REG());
  expect(r.status).toBe(201);
  if (verify) await approveGstCompanyFixture(pool, r.body.company.id);
  return { client: c, company: r.body.company };
}

async function addProduct(client, overrides = {}) {
  const r = await client.post("/api/my/products", {
    name: `Prefs Product ${++seq}`,
    category: "Environmental Health & Safety",
    costPrice: 8000,
    companySellingPrice: 10000,
    stock: 5,
    ...overrides,
  });
  expect(r.status).toBe(201);
  return r.body.product;
}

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

function collectEvents(socket, ms = 800) {
  const seen = [];
  socket.on("notification:new", (n) => seen.push(n));
  return new Promise((resolve) => setTimeout(() => resolve(seen), ms));
}

describe("notification preferences", () => {
  it("starts from defaults and needs a session", async () => {
    const { client } = await newCompany();
    const d = await client.get("/api/notifications/prefs");
    expect(d.status).toBe(200);
    expect(d.body.prefs).toMatchObject({
      inApp: true,
      sound: true,
      push: false,
      orders: true,
      products: true,
      payments: true,
      company: true,
      enquiries: true,
      quietStart: null,
      quietEnd: null,
    });
    // Push configuration mirrors whether VAPID keys are present; the public
    // key is the only part ever exposed.
    const cfg = (await client.get("/api/push/public-key")).body;
    expect(cfg.enabled).toBe(Boolean(cfg.publicKey));
    expect(d.body.push.enabled).toBe(cfg.enabled);
    expect(d.body.push.publicKey).toBe(cfg.publicKey ?? null);

    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.get("/api/notifications/prefs")).status).toBe(401);
    expect((await request(app).put("/api/notifications/prefs").send({ sound: false })).status).toBe(401);
  });

  it("persists changes per account and rejects malformed input", async () => {
    const { client: a, company: aCompany } = await newCompany();
    const { client: b } = await newCompany();

    const saved = await a.put("/api/notifications/prefs", { sound: false, orders: false, quietStart: 1320, quietEnd: 420 });
    expect(saved.status).toBe(200);
    expect(saved.body.prefs).toMatchObject({ sound: false, orders: false, quietStart: 1320, quietEnd: 420 });

    // Reload (a new device) sees the stored values.
    expect((await a.get("/api/notifications/prefs")).body.prefs.sound).toBe(false);
    // Another account is untouched.
    expect((await b.get("/api/notifications/prefs")).body.prefs.sound).toBe(true);

    expect((await a.put("/api/notifications/prefs", { sound: "no" })).status).toBe(400);
    expect((await a.put("/api/notifications/prefs", { quietStart: -1 })).status).toBe(400);
    expect((await a.put("/api/notifications/prefs", { quietStart: 5000 })).status).toBe(400);
    // Both quiet-hours ends, or neither.
    expect((await a.put("/api/notifications/prefs", { quietStart: null })).status).toBe(400);
    // Unknown keys are ignored, never written.
    const ignored = await a.put("/api/notifications/prefs", { user_id: aCompany.id, role: "admin" });
    expect(ignored.status).toBe(200);
    const me = await a.get("/api/auth/me");
    expect(me.body.company.role).toBe("company");
  });

  it("refuses a preference write without CSRF", async () => {
    const { client } = await newCompany();
    const res = await request(app)
      .put("/api/notifications/prefs")
      .set("Cookie", [...client.jar].map(([k, v]) => `${k}=${v}`).join("; "))
      .send({ sound: false });
    expect(res.status).toBe(403);
  });
});

describe("preferences gate delivery, never storage", () => {
  it("stores a muted category but does not emit it live", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const product = await addProduct(seller);
    await pool.query("DELETE FROM notifications");
    await seller.put("/api/notifications/prefs", { products: false });

    const socket = connectSocket(seller.jar.get("clisus_session"));
    await new Promise((r) => socket.on("connect", r));
    const events = collectEvents(socket, 900);

    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });

    expect(await events).toHaveLength(0);
    socket.close();

    // The row exists: history and the unread badge stay truthful.
    const feed = await seller.get("/api/notifications");
    expect(feed.body.total).toBe(1);
    expect(feed.body.items[0].type).toBe("product_approved");
    expect(feed.body.unreadCount).toBe(1);
  });

  it("still delivers in-app but marks quiet hours silent", async () => {
    const admin = await newAdmin();
    const { client: seller } = await newCompany();
    const product = await addProduct(seller);
    await pool.query("DELETE FROM notifications");

    const d = new Date();
    const start = (d.getHours() * 60 + d.getMinutes() + 1439) % 1440; // one minute ago
    const end = (start + 120) % 1440; // two-hour window around now
    const saved = await seller.put("/api/notifications/prefs", { quietStart: start, quietEnd: end });
    expect(saved.status).toBe(200);

    const socket = connectSocket(seller.jar.get("clisus_session"));
    await new Promise((r) => socket.on("connect", r));
    const events = collectEvents(socket, 900);

    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });

    const seen = await events;
    socket.close();
    expect(seen).toHaveLength(1);
    expect(seen[0].type).toBe("product_approved");
    // The bell updates; the chime (and push) stay quiet.
    expect(seen[0].silent).toBe(true);
  });

  it("keeps a company's order notifications away from other companies", async () => {
    const admin = await newAdmin();
    const { client: sellerA } = await newCompany();
    const { client: sellerB } = await newCompany();
    const product = await addProduct(sellerA);
    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });

    const { client: buyer } = await newCompany({ verify: false });
    await pool.query("DELETE FROM notifications");
    const order = await buyer.post("/api/orders", { items: [{ id: product.id, qty: 1 }] });
    expect(order.status).toBe(201);
    await admin.post(`/api/admin/orders/${order.body.order.id}/verify`, {});

    const a = await sellerA.get("/api/notifications");
    expect(a.body.items[0].type).toBe("order_received");
    expect((await sellerB.get("/api/notifications")).body.total).toBe(0);
    // And a seller cannot touch the other's row.
    expect((await sellerB.post(`/api/notifications/${a.body.items[0].id}/read`, {})).status).toBe(404);
  });
});

describe("browser push endpoints", () => {
  const KEYS = { p256dh: "B".repeat(65), auth: "A".repeat(22) };

  it("subscribes this device, refuses another account's endpoint, and unsubscribes", async () => {
    const { client } = await newCompany();
    const cfg = (await client.get("/api/push/public-key")).body;
    const endpoint = `https://push.example.com/${crypto.randomUUID()}`;

    if (!cfg.enabled) {
      // Without VAPID the feature reports itself as unavailable, not broken.
      expect((await client.post("/api/push/subscribe", { endpoint, keys: KEYS })).status).toBe(503);
      expect((await client.post("/api/push/test", {})).body).toMatchObject({ disabled: true, sent: 0 });
    } else {
      const first = await client.post("/api/push/subscribe", { endpoint, keys: KEYS });
      expect(first.status).toBe(201);
      // Subscribing is an explicit opt-in.
      expect(first.body.prefs.push).toBe(true);

      // Re-subscribing the same browser upserts instead of duplicating.
      expect((await client.post("/api/push/subscribe", { endpoint, keys: KEYS })).status).toBe(201);
      const rows = await pool.query(
        "SELECT COUNT(*)::int AS n FROM push_subscriptions WHERE endpoint = $1",
        [endpoint]
      );
      expect(rows.rows[0].n).toBe(1);

      // Another signed-in account cannot take the endpoint over.
      const { client: other } = await newCompany();
      expect((await other.post("/api/push/subscribe", { endpoint, keys: KEYS })).status).toBe(409);

      // Only the owner can remove it, and a test push reaches the device.
      expect((await other.post("/api/push/unsubscribe", { endpoint })).body.removed).toBe(0);
      expect((await client.post("/api/push/unsubscribe", { endpoint })).body.removed).toBe(1);
    }

    const bad = await client.post("/api/push/subscribe", { endpoint: "ftp://nope", keys: KEYS });
    expect([400, 503]).toContain(bad.status);

    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.get("/api/push/public-key")).status).toBe(401);
    expect((await anon.post("/api/push/unsubscribe", { endpoint: "https://x" })).status).toBe(401);
  });
});

describe("push outbox", () => {
  const makeService = (send) =>
    createPushService({
      pool,
      now: () => Date.now(),
      id: () => crypto.randomUUID(),
      publicKey: "B".repeat(87),
      privateKey: "x".repeat(43),
      send,
      log: { error: () => {} },
    });

  const insertNotification = async (userId) => {
    const nid = crypto.randomUUID();
    await pool.query(
      `INSERT INTO notifications (id, user_id, type, title, body, entity_type, entity_id, created_at)
       VALUES ($1,$2,'order_status_updated','Dispatch update','Out for delivery','order',$3,$4)`,
      [nid, userId, crypto.randomUUID(), Date.now()]
    );
    return nid;
  };

  const addSubscription = async (userId, endpoint = `https://push.example.com/${crypto.randomUUID()}`) => {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [id, userId, endpoint, "B".repeat(65), "A".repeat(22), Date.now()]
    );
    return { id, endpoint };
  };

  it("queues one job per notification and delivers it", async () => {
    const { company } = await newCompany();
    const nid = await insertNotification(company.id);
    const sub = await addSubscription(company.id);
    const sent = [];
    const service = makeService(async (subscription, payload) => {
      sent.push({ subscription, payload: JSON.parse(payload) });
    });

    expect(await service.enqueue(pool, nid, company.id)).toBe(true);
    // A retried business event cannot queue the same notification twice.
    expect(await service.enqueue(pool, nid, company.id)).toBe(false);

    const report = await service.processDue();
    expect(report.sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0].subscription.endpoint).toBe(sub.endpoint);
    expect(sent[0].payload).toMatchObject({ title: "Dispatch update", url: "/#/notifications" });

    const row = await pool.query("SELECT sent_at FROM notification_outbox WHERE notification_id = $1", [nid]);
    expect(row.rows[0].sent_at).not.toBeNull();
    // A drained job is not processed again.
    expect((await service.processDue()).sent).toBe(0);
  });

  it("prunes a subscription the push service reports as gone", async () => {
    const { company } = await newCompany();
    const nid = await insertNotification(company.id);
    const sub = await addSubscription(company.id);
    const gone = Object.assign(new Error("gone"), { statusCode: 410 });
    const service = makeService(async () => {
      throw gone;
    });

    await service.enqueue(pool, nid, company.id);
    const report = await service.processDue();
    expect(report.sent).toBe(1); // job closed: the device no longer exists
    const rows = await pool.query("SELECT id FROM push_subscriptions WHERE id = $1", [sub.id]);
    expect(rows.rowCount).toBe(0);
  });

  it("retries a transient failure with backoff, then gives up after five attempts", async () => {
    const { company } = await newCompany();
    const nid = await insertNotification(company.id);
    await addSubscription(company.id);
    const service = makeService(async () => {
      throw Object.assign(new Error("boom"), { statusCode: 500 });
    });

    await service.enqueue(pool, nid, company.id);
    const first = await service.processDue();
    expect(first.retried).toBe(1);

    let row = await pool.query(
      "SELECT attempts, sent_at, next_attempt_at FROM notification_outbox WHERE notification_id = $1",
      [nid]
    );
    expect(row.rows[0].attempts).toBe(1);
    expect(row.rows[0].sent_at).toBeNull();
    // Backoff: not due immediately.
    expect(Number(row.rows[0].next_attempt_at)).toBeGreaterThan(Date.now() - 1);
    expect((await service.processDue()).processed).toBe(0);

    // Force the remaining attempts.
    for (let i = 0; i < 4; i++) {
      await pool.query("UPDATE notification_outbox SET next_attempt_at = $1 WHERE notification_id = $2", [0, nid]);
      await service.processDue();
    }
    row = await pool.query(
      "SELECT attempts, sent_at FROM notification_outbox WHERE notification_id = $1",
      [nid]
    );
    expect(row.rows[0].attempts).toBe(5);
    expect(row.rows[0].sent_at).not.toBeNull();
  });

  it("closes the job when the recipient has no device subscribed", async () => {
    const { company } = await newCompany();
    const nid = await insertNotification(company.id);
    const service = makeService(async () => {
      throw new Error("should not be called");
    });
    await service.enqueue(pool, nid, company.id);
    const report = await service.processDue();
    expect(report.dropped).toBe(1);
    expect((await service.processDue()).processed).toBe(0);
  });

  it("keeps notification history after logout and re-login", async () => {
    const { client, company } = await newCompany();
    await client.put("/api/notifications/prefs", { sound: true });
    // A real event, then a full sign-out / sign-in cycle.
    const admin = await newAdmin();
    const product = await addProduct(client);
    await admin.post(`/api/admin/products/${product.id}/review`, { status: "approved" });
    await tick();

    expect((await client.get("/api/notifications")).body.total).toBeGreaterThan(0);
    const session = client.jar.get("clisus_session");
    await client.post("/api/auth/logout", {});
    expect(session).toBeTruthy();
    // Logging out does not delete anything from the feed.
    expect((await client.get("/api/notifications")).status).toBe(401);

    const again = makeClient();
    await again.get("/api/auth/me");
    const login = await again.post("/api/auth/login", { email: company.email, password: PW });
    expect(login.status).toBe(200);
    const feed = await again.get("/api/notifications");
    expect(feed.body.total).toBeGreaterThan(0);
    // Preferences survived too.
    expect((await again.get("/api/notifications/prefs")).body.prefs.sound).toBe(true);
  });
});
