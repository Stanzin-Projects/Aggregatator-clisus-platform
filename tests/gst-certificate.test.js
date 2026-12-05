/*
 * Clisus GST-certificate test suite (Vitest + Supertest).
 *
 * Covers the GST registration certificate collected at signup:
 *  - a company cannot register without one,
 *  - the server re-validates type, size and magic bytes (PDF/JPG/PNG/WebP),
 *  - the stored file is private: streamed only to its owner or an admin,
 *    never exposed through the public /api/uploads tree,
 *  - the owner can replace it later; admins can review any company's copy.
 *
 * Harness: per-file throwaway database, cookie jar (session + csrf
 * double-submit), OTP off so signup signs in immediately.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Pool } from "pg";
import { app, pool, scryptHash, resetRateLimits } from "../server/index.js";

// Signup signs the account in immediately in this suite (no emailed OTP).
process.env.OTP_ENABLED = "0";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(__dirname, "..");
const DB_NAME = "clisus_test_gst";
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
// A minimal but genuinely PDF-shaped file: magic bytes %PDF- that the server checks.
const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
const PDF_DATA_URL = `data:application/pdf;base64,${PDF_BYTES.toString("base64")}`;

let seq = 0;
const REG = () => ({
  name: "GST Test Industries",
  email: `gst${++seq}@clisus-test.com`,
  password: PW,
  city: "Pune",
});

beforeEach(() => resetRateLimits());
afterAll(async () => {
  await pool.end();
});

/* -------------------------------- utilities -------------------------------- */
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
    jar,
  };
}

async function newClient() {
  const c = makeClient();
  await c.get("/api/auth/me"); // primes the csrf cookie, like the SPA does
  return c;
}

const register = (c, extra = {}) => c.post("/api/auth/register", { ...REG(), ...extra });
const cert = (name = "gst-certificate.pdf") => ({ name, type: "application/pdf", data: PDF_DATA_URL });

/** Sign in a seeded account (OTP off in this suite → cookie immediately). */
async function loginAs(email, password = PW) {
  const c = await newClient();
  const r = await c.post("/api/auth/login", { email, password });
  expect(r.status).toBe(200);
  return c;
}

/** Bootstrap never runs under Vitest, so create the boot admin on demand. */
async function ensureAdmin() {
  const email = process.env.ADMIN_EMAIL || "admin@clisus.com";
  const password = process.env.TEST_ADMIN_PASSWORD;
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,'Clisus Admin',$2,$3,1,'admin',0,$4)
     ON CONFLICT (email) DO NOTHING`,
    [crypto.randomUUID(), email, scryptHash(password), Date.now()]
  );
  return { email, password };
}

async function seedCompany(email, role = "company") {
  const cid = crypto.randomUUID();
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,$2,$3,$4,1,$5,0,$6)`,
    [cid, email.split("@")[0], email, scryptHash(PW), role, Date.now()]
  );
  return cid;
}

/* ------------------------------ happy paths -------------------------------- */

describe("GST certificate at registration", () => {
  it("stores a company's PDF and serves the exact bytes back to its owner", async () => {
    const c = await newClient();
    const r = await register(c, { gstin: "27ABCDE1234F1Z5", gstCertificate: cert() });
    expect(r.status).toBe(201);
    expect(r.body.company.gstCertificate).toEqual({ name: "gst-certificate.pdf", type: "application/pdf" });
    // the bytes never leak through JSON
    expect(JSON.stringify(r.body)).not.toContain("PDF-1.4");

    const file = await c.get("/api/account/gst-certificate");
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toContain("application/pdf");
    expect(file.headers["content-disposition"]).toContain("gst-certificate.pdf");
    expect(file.headers["cache-control"]).toContain("no-store");
    expect(Buffer.from(file.body).equals(PDF_BYTES)).toBe(true);
  });

  it("accepts a PNG certificate too (magic bytes decide, not the label)", async () => {
    const c = await newClient();
    const r = await register(c, {
      gstCertificate: { name: "reg.png", type: "image/png", data: PNG_BYTES.toString("base64") },
    });
    expect(r.status).toBe(201);
    expect(r.body.company.gstCertificate.name).toBe("reg.png");
    expect((await c.get("/api/account/gst-certificate")).status).toBe(200);
  });

  it("keeps the certificate out of the public uploads tree", async () => {
    const c = await newClient();
    const r = await register(c, { gstCertificate: cert() });
    const cid = r.body.company.id;
    // the private file must not be reachable by guessing an uploads URL
    for (const url of [
      `/api/uploads/companies/${cid}/gst.pdf`,
      `/api/uploads/../private/companies/${cid}/gst.pdf`,
    ]) {
      const res = await c.get(url);
      expect([403, 404]).toContain(res.status);
    }
  });

  it("lets the owner replace the certificate later", async () => {
    const c = await newClient();
    await register(c, { gstCertificate: cert("old.pdf") });

    const put = await c.put("/api/account/gst-certificate", { gstCertificate: cert("corrected.pdf") });
    expect(put.status).toBe(200);
    expect(put.body.gstCertificate.name).toBe("corrected.pdf");

    const file = await c.get("/api/account/gst-certificate");
    expect(file.headers["content-disposition"]).toContain("corrected.pdf");
  });
});

/* ------------------------------ rejections --------------------------------- */

describe("GST certificate validation", () => {
  it("requires a certificate at registration", async () => {
    const c = await newClient();
    const r = await register(c);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/gst/i);
  });

  it("rejects a disallowed file type", async () => {
    const c = await newClient();
    const r = await register(c, {
      gstCertificate: { name: "invoice.txt", type: "text/plain", data: "aGVsbG8=" },
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/PDF, JPG, PNG or WebP/i);
  });

  it("rejects a file whose bytes do not match its claimed type", async () => {
    const c = await newClient();
    const r = await register(c, {
      // a renamed text file claiming to be a PDF — magic bytes say otherwise
      gstCertificate: { name: "fake.pdf", type: "application/pdf", data: Buffer.from("hello, not a pdf").toString("base64") },
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/doesn't look like/i);
  });

  it("rejects an empty upload and one larger than the cap", async () => {
    const c = await newClient();
    const empty = await register(c, { gstCertificate: { name: "empty.pdf", type: "application/pdf", data: "" } });
    expect(empty.status).toBe(400);

    const big = Buffer.alloc(4 * 1024 * 1024 + 1024); // valid magic, over the size cap
    PDF_BYTES.copy(big);
    const huge = await register(c, { gstCertificate: { name: "huge.pdf", type: "application/pdf", data: big.toString("base64") } });
    expect(huge.status).toBe(400);
    expect(huge.body.error).toMatch(/4 MB/i);
  });
});

/* ---------------------------- access control -------------------------------- */

describe("GST certificate access control", () => {
  it("refuses anonymous and cross-account reads", async () => {
    const owner = await newClient();
    await register(owner, { gstCertificate: cert("owner.pdf") });

    // anonymous: no session, no file
    const anon = await newClient();
    expect((await anon.get("/api/account/gst-certificate")).status).toBe(401);

    // another signed-in company cannot read it
    await seedCompany("gst-thief@clisus-test.com");
    const thief = await loginAs("gst-thief@clisus-test.com");
    expect((await thief.get("/api/account/gst-certificate")).status).toBe(404);
  });

  it("lets an admin review any company's certificate", async () => {
    const cid = await seedCompany("gst-review@clisus-test.com");
    const owner = await loginAs("gst-review@clisus-test.com");
    await owner.put("/api/account/gst-certificate", { gstCertificate: cert("review.pdf") });

    // the boot admin account (created on demand — bootstrap doesn't run here)
    const boot = await ensureAdmin();
    const admin = await loginAs(boot.email, boot.password);
    const file = await admin.get(`/api/admin/companies/${cid}/gst-certificate`);
    expect(file.status).toBe(200);
    expect(Buffer.from(file.body).equals(PDF_BYTES)).toBe(true);

    // …and the admin list flags which companies have one on file
    const list = await admin.get("/api/admin/companies");
    expect(list.status).toBe(200);
    expect(list.body.companies.find((x) => x.id === cid).hasGstCertificate).toBe(true);
  });

  it("does not let a non-admin call the admin endpoint", async () => {
    const cid = await seedCompany("gst-noadmin@clisus-test.com");
    const user = await loginAs("gst-noadmin@clisus-test.com");
    expect((await user.get(`/api/admin/companies/${cid}/gst-certificate`)).status).toBe(403);
  });
});
