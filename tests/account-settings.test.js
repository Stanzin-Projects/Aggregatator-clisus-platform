/*
 * Account settings — profile photo/details and password, for every role.
 *
 * The product requirement is that the admin, a registered company and a buyer
 * can all change their own photo and password. These tests assert the server
 * decides that: role never widens or narrows self-service, no request can name
 * another account, and a password change evicts other devices while keeping
 * the caller signed in.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { app, pool, resetRateLimits, scryptHash } from "../server/index.js";

process.env.OTP_ENABLED = "0";

const PW = "Sup3rSecret!pw";
const NEW_PW = "An0therSecret!pw";
let seq = 0;

const REG = (kind) => ({
  name: `Settings Co ${++seq}`,
  email: `settings${seq}@clisus-test.com`,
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
  };
}

// A 1×1 PNG — the server re-sniffs magic bytes, so this must be a real image.
const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const dataUrl = (b64 = PNG_1PX) => `data:image/png;base64,${b64}`;
const uploadsRoot = () => process.env.UPLOADS_DIR;

async function newAdmin() {
  const email = `admin-settings${++seq}@clisus-test.com`;
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,'Clisus Admin',$2,$3,1,'admin',0,$4)`,
    [crypto.randomUUID(), email, scryptHash(PW), Date.now()]
  );
  const c = makeClient();
  await c.get("/api/auth/me");
  const login = await c.post("/api/auth/login", { email, password: PW });
  expect(login.status).toBe(200);
  return { client: c, company: login.body.company, payload: { email }, password: PW };
}

async function newAccount(kind) {
  const c = makeClient();
  await c.get("/api/auth/me");
  const payload = REG(kind);
  const r = await c.post("/api/auth/register", payload);
  expect(r.status).toBe(201);
  return { client: c, company: r.body.company, payload, password: PW };
}

beforeEach(async () => {
  resetRateLimits();
});

afterAll(async () => {
  await pool.end().catch(() => {});
  fs.rmSync(path.join(uploadsRoot() || "", "avatars"), { recursive: true, force: true });
});

describe("profile photo and details", () => {
  it("lets an admin, a company and a buyer each update their own profile", async () => {
    const accounts = [await newAdmin(), await newAccount(), await newAccount("buyer")];
    for (const { client, company } of accounts) {
      const r = await client.put("/api/account/profile", {
        name: "Renamed Account",
        phone: "+91 98765 43210",
        city: "Bengaluru",
        sector: "Renewable Energy & Solar",
        about: "Updated by the owner",
      });
      expect(r.status).toBe(200);
      expect(r.body.company).toMatchObject({
        id: company.id,
        name: "Renamed Account",
        city: "Bengaluru",
        phone: "+91 98765 43210",
        sector: "Renewable Energy & Solar",
        about: "Updated by the owner",
      });
      const me = await client.get("/api/auth/me");
      expect(me.body.company.name).toBe("Renamed Account");
    }
  });

  it("stores an uploaded photo as a file and exposes only a path", async () => {
    const { client, company } = await newAccount();
    const r = await client.put("/api/account/profile", { avatar: dataUrl() });
    expect(r.status).toBe(200);
    const url = r.body.company.avatarUrl;
    expect(url).toMatch(new RegExp(`^/api/uploads/avatars/${company.id}/\\d+\\.png$`));
    // The row holds a path, never image bytes.
    const row = await pool.query("SELECT avatar_url FROM companies WHERE id = $1", [company.id]);
    expect(row.rows[0].avatar_url).toBe(url);
    const file = path.join(uploadsRoot(), "avatars", company.id, path.basename(url));
    expect(fs.existsSync(file)).toBe(true);
    // …and it is served by the static uploads route.
    const img = await request(app).get(url);
    expect(img.status).toBe(200);
  });

  it("shows the photo and contact details in the admin company list", async () => {
    const admin = await newAdmin();
    const { client, company } = await newAccount();
    const saved = await client.put("/api/account/profile", {
      avatar: dataUrl(),
      phone: "+91 90000 11111",
      city: "Chennai",
      sector: "Air Pollution Control",
    });
    expect(saved.status).toBe(200);

    const list = await admin.client.get("/api/admin/companies");
    expect(list.status).toBe(200);
    const row = list.body.companies.find((x) => x.id === company.id);
    expect(row).toMatchObject({
      phone: "+91 90000 11111",
      city: "Chennai",
      sector: "Air Pollution Control",
      avatarUrl: saved.body.company.avatarUrl,
    });
    // The review list is a DTO — no credential material rides along.
    expect(row).not.toHaveProperty("password_hash");
    expect(row).not.toHaveProperty("passwordHash");
  });

  it("removes the photo, and a newer upload replaces the old file", async () => {
    const { client, company } = await newAccount();
    const first = await client.put("/api/account/profile", { avatar: dataUrl() });
    const firstPath = path.join(uploadsRoot(), "avatars", company.id, path.basename(first.body.company.avatarUrl));
    expect(fs.existsSync(firstPath)).toBe(true);

    const second = await client.put("/api/account/profile", { avatar: dataUrl() });
    expect(second.body.company.avatarUrl).not.toBe(first.body.company.avatarUrl);

    const cleared = await client.put("/api/account/profile", { avatar: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.company.avatarUrl).toBeNull();
    expect(fs.existsSync(path.join(uploadsRoot(), "avatars", company.id))).toBe(false);
  });

  it("rejects a non-image, an oversized file and a bad name", async () => {
    const { client } = await newAccount();
    const notImage = await client.put("/api/account/profile", {
      avatar: "data:image/png;base64," + Buffer.from("not really a png").toString("base64"),
    });
    expect(notImage.status).toBe(400);
    expect(notImage.body.error).toMatch(/JPG, PNG or WebP/);

    const oversize = await client.put("/api/account/profile", {
      avatar: "data:image/png;base64," + Buffer.alloc(2 * 1024 * 1024 + 10, 0).toString("base64"),
    });
    expect(oversize.status).toBe(400);
    expect(oversize.body.error).toMatch(/2 MB/);

    const badName = await client.put("/api/account/profile", { name: "A" });
    expect(badName.status).toBe(400);

    const badPhone = await client.put("/api/account/profile", { phone: "call me" });
    expect(badPhone.status).toBe(400);

    // Another account's upload path is never accepted onto this row.
    const foreign = await client.put("/api/account/profile", {
      avatar: "/api/uploads/avatars/00000000-0000-0000-0000-000000000000/1.png",
    });
    expect(foreign.status).toBe(400);
  });

  it("requires a session and a CSRF token", async () => {
    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.put("/api/account/profile", { name: "Nobody" })).status).toBe(401);

    const { client } = await newAccount();
    expect((await client.put("/api/account/profile", { name: "No Csrf" }, { csrf: false })).status).toBe(403);

    const suspended = await newAccount();
    await pool.query("UPDATE companies SET suspended = 1 WHERE id = $1", [suspended.company.id]);
    const blocked = await suspended.client.put("/api/account/profile", { name: "Suspended Co" });
    expect(blocked.status).toBe(403);
  });
});

describe("password change", () => {
  it("changes the password for a company, a buyer and an admin, and the new one signs in", async () => {
    const buyer = await newAccount("buyer");
    const company = await newAccount();
    const admin = await newAdmin();
    for (const acct of [buyer, company, admin]) {
      const r = await acct.client.post("/api/account/password", {
        currentPassword: acct.password,
        newPassword: NEW_PW,
      });
      expect(r.status).toBe(200);
      expect(r.body.hasPassword).toBe(true);
    }

    // New credential works, old one does not — checked on the buyer.
    const fresh = makeClient();
    await fresh.get("/api/auth/me");
    const oldLogin = await fresh.post("/api/auth/login", { email: buyer.payload.email, password: PW });
    expect(oldLogin.status).toBe(401);
    const newLogin = await fresh.post("/api/auth/login", { email: buyer.payload.email, password: NEW_PW });
    expect(newLogin.status).toBe(200);
  });

  it("rejects a wrong current password, a weak new one and a re-used one", async () => {
    const { client } = await newAccount();
    const wrong = await client.post("/api/account/password", {
      currentPassword: "NotThePassword1",
      newPassword: NEW_PW,
    });
    expect(wrong.status).toBe(401);

    const weak = await client.post("/api/account/password", {
      currentPassword: PW,
      newPassword: "short",
    });
    expect(weak.status).toBe(400);
    expect(weak.body.error).toMatch(/at least 10 characters/);

    const reused = await client.post("/api/account/password", {
      currentPassword: PW,
      newPassword: PW,
    });
    expect(reused.status).toBe(400);
    expect(reused.body.error).toMatch(/not used before/);
  });

  it("signs out other devices but keeps the caller signed in", async () => {
    const { client: laptop, company, payload } = await newAccount();
    const phone = makeClient();
    await phone.get("/api/auth/me");
    expect((await phone.post("/api/auth/login", { email: payload.email, password: PW })).status).toBe(200);

    const r = await laptop.post("/api/account/password", {
      currentPassword: PW,
      newPassword: NEW_PW,
    });
    expect(r.status).toBe(200);

    expect((await laptop.get("/api/auth/me")).body.company.id).toBe(company.id);
    expect((await phone.get("/api/auth/me")).body.company).toBeNull();
  });

  it("lets a Google-only account set a password without confirming one", async () => {
    const c = makeClient();
    await c.get("/api/auth/me");
    const id = crypto.randomUUID();
    const email = `google-only${++seq}@clisus-test.com`;
    // Mirrors the Google sign-up row: a random hash the owner never saw.
    await pool.query(
      `INSERT INTO companies (id, name, email, password_hash, google_sub, role, auth_provider, email_verified, created_at)
       VALUES ($1,'Google User',$2,$3,'sub-google-only','buyer','google',1,$4)`,
      [id, email, scryptHash(crypto.randomBytes(32).toString("base64")), Date.now()]
    );
    const token = crypto.randomBytes(32).toString("base64url");
    await pool.query(
      "INSERT INTO sessions (token_hash, company_id, expires_at, created_at) VALUES ($1,$2,$3,$4)",
      [crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 3600_000, Date.now()]
    );
    c.jar.set("clisus_session", token);
    await c.get("/api/auth/me");
    // The GET above refreshes the csrf cookie into the jar.
    const r = await c.post("/api/account/password", { newPassword: NEW_PW });
    expect(r.status).toBe(200);

    const row = await pool.query("SELECT auth_provider FROM companies WHERE id = $1", [id]);
    expect(row.rows[0].auth_provider).toBe("both");
    const me = await c.get("/api/auth/me");
    expect(me.body.company.hasPassword).toBe(true);
  });

  it("requires a session and a CSRF token", async () => {
    const anon = makeClient();
    await anon.get("/api/auth/me");
    expect((await anon.post("/api/account/password", { currentPassword: PW, newPassword: NEW_PW })).status).toBe(401);

    const { client } = await newAccount();
    const noCsrf = await client.post(
      "/api/account/password",
      { currentPassword: PW, newPassword: NEW_PW },
      { csrf: false }
    );
    expect(noCsrf.status).toBe(403);
  });
});
