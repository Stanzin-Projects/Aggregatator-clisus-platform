/*
 * Clisus product-photo upload test suite (Vitest + Supertest).
 *
 * A seller can attach up to five JPG/PNG/WebP photos per listing:
 *  - photos are stored on disk and served from /api/uploads/…,
 *  - PostgreSQL keeps only their paths (products.images TEXT[]),
 *  - the server re-checks count, type, size and magic bytes,
 *  - products.image always mirrors images[0] for older clients.
 *
 * Harness: per-file throwaway database (the shared tests/setup.js builds
 * `clisus_test` once for the whole run), a cookie jar (session + csrf
 * double-submit) and OTP off so signup signs in immediately.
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
const DB_NAME = "clisus_test_pimages";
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
// Real 1×1 PNG (valid base64, correct magic bytes).
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
// JPEG- and WebP-shaped buffers: the server sniffs magic bytes only.
const JPG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(28, 7)]);
const WEBP_BYTES = Buffer.concat([Buffer.from("RIFF\x20\x00\x00\x00WEBPVP8 "), Buffer.alloc(8, 3)]);

const asDataUrl = (buf, mime) => `data:${mime};base64,${buf.toString("base64")}`;
const png = (name = "a.png") => ({ name, type: "image/png", data: asDataUrl(PNG_BYTES, "image/png") });
const jpg = (name = "b.jpg") => ({ name, type: "image/jpeg", data: asDataUrl(JPG_BYTES, "image/jpeg") });
const webp = (name = "c.webp") => ({ name, type: "image/webp", data: asDataUrl(WEBP_BYTES, "image/webp") });

let seq = 0;
const REG = () => ({
  name: "Photo Test Industries",
  email: `photos${++seq}@clisus-test.com`,
  password: PW,
  city: "Pune",
  // registration requires a GST certificate (see server register route)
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
  return { get: (u) => send("get", u), post: (u, b) => send("post", u, b), put: (u, b) => send("put", u, b), del: (u) => send("delete", u), jar };
}

async function newClient() {
  const c = makeClient();
  await c.get("/api/auth/me"); // primes the csrf cookie, like the SPA does
  const r = await c.post("/api/auth/register", REG());
  expect(r.status).toBe(201);
  // Approved seller — admin acceptance is setup, not the behaviour under test.
  await approveGstCompanyFixture(pool, r.body.company.id);
  return c;
}

const product = (extra = {}) => ({
  name: "AHU Test Unit",
  category: "Air Handling Unit (AHU)",
  price: 40000,
  moq: 1,
  ...extra,
});

/* ------------------------------ happy paths -------------------------------- */

describe("uploading product photos", () => {
  it("stores five photos, mirrors the cover and serves the exact bytes", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", product({ images: [png("one.png"), jpg("two.jpg"), webp("three.webp")] }));
    expect(r.status).toBe(201);
    const p = r.body.product;
    expect(p.images).toHaveLength(3);
    expect(p.image).toBe(p.images[0]);
    expect(p.images[0]).toMatch(/^\/api\/uploads\/products\//);
    // image bytes never leak through JSON
    expect(JSON.stringify(r.body)).not.toContain("iVBORw0KGgo");

    // public fetch of the stored file returns the original bytes
    const file = await c.get(p.images[0]);
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toContain("image/png");
    expect(Buffer.from(file.body).equals(PNG_BYTES)).toBe(true);
  });

  it("accepts a product with no photos at all", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", product());
    expect(r.status).toBe(201);
    expect(r.body.product.images).toEqual([]);
    expect(r.body.product.image).toBeNull();
  });

  it("lets a seller replace the photo set later and keeps the cover in sync", async () => {
    const c = await newClient();
    const created = await c.post("/api/my/products", product({ images: [png("old.png")] }));
    const pid = created.body.product.id;
    const oldUrl = created.body.product.images[0];

    const put = await c.put(`/api/my/products/${pid}`, product({ images: [jpg("new.jpg")] }));
    expect(put.status).toBe(200);
    const p = put.body.product;
    expect(p.images).toHaveLength(1);
    expect(p.image).toBe(p.images[0]);
    expect(p.images[0]).not.toBe(oldUrl);
    expect((await c.get(p.images[0])).status).toBe(200);
    expect((await c.get(oldUrl)).status).toBe(404); // replaced files are cleaned up
  });

  it("keeps existing photos when the images key is omitted on edit", async () => {
    const c = await newClient();
    const created = await c.post("/api/my/products", product({ images: [png("keep.png")] }));
    const p = created.body.product;

    const put = await c.put(`/api/my/products/${p.id}`, { ...product(), price: 45000 }); // no images key
    expect(put.status).toBe(200);
    expect(put.body.product.images).toEqual(p.images);
    expect(put.body.product.price).toBe(45000);
  });

  it("clears the whole set when an empty list is sent", async () => {
    const c = await newClient();
    const created = await c.post("/api/my/products", product({ images: [png("gone.png"), jpg("gone2.jpg")] }));
    const p = created.body.product;

    const put = await c.put(`/api/my/products/${p.id}`, product({ images: [] }));
    expect(put.status).toBe(200);
    expect(put.body.product.images).toEqual([]);
    expect(put.body.product.image).toBeNull();
    expect((await c.get(p.images[0])).status).toBe(404);
  });

  it("serves uploaded photos to anonymous visitors (public catalog content)", async () => {
    const c = await newClient();
    const p = (await c.post("/api/my/products", product({ images: [png("public.png")] }))).body.product;
    const anon = await newClient();
    await anon.get("/api/auth/me"); // fresh jar, no session for this app
    expect((await anon.get(p.images[0])).status).toBe(200);
  });

  it("passes a legacy external image URL through untouched", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", { ...product(), image: "https://cdn.example.com/ahu.jpg" });
    expect(r.status).toBe(201);
    expect(r.body.product.image).toBe("https://cdn.example.com/ahu.jpg");
    expect(r.body.product.images).toEqual([]);
  });
});

/* ------------------------------ rejections --------------------------------- */

describe("photo validation", () => {
  it("rejects a sixth photo", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", product({ images: [png(), png(), png(), png(), png(), png("six.png")] }));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/up to 5/i);
  });

  it("rejects a file type that is not JPG, PNG or WebP", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", product({
      images: [{ name: "notes.txt", type: "text/plain", data: Buffer.from("hello").toString("base64") }],
    }));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/JPG, PNG or WebP/i);
  });

  it("rejects bytes whose magic number contradicts the claimed type", async () => {
    const c = await newClient();
    const r = await c.post("/api/my/products", product({
      images: [{ name: "fake.png", type: "image/png", data: Buffer.from("this is not a png at all").toString("base64") }],
    }));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/doesn't look like/i);
  });

  it("rejects an empty or over-large upload", async () => {
    const c = await newClient();
    const empty = await c.post("/api/my/products", product({ images: [{ name: "x.png", type: "image/png", data: "" }] }));
    expect(empty.status).toBe(400);

    const big = Buffer.alloc(3 * 1024 * 1024 + 1);
    PNG_BYTES.copy(big);
    const huge = await c.post("/api/my/products", product({
      images: [{ name: "huge.png", type: "image/png", data: big.toString("base64") }],
    }));
    expect(huge.status).toBe(400);
    expect(huge.body.error).toMatch(/3 MB/i);
  });

  it("refuses anonymous uploads", async () => {
    const anon = await newClient();
    anon.jar.clear(); // no session, csrf primed only
    expect((await anon.post("/api/my/products", product())).status).toBe(401);
  });
});

/* ----------------------------- cleanup on delete --------------------------- */

describe("deleting a listing", () => {
  it("removes the uploaded photo files from disk too", async () => {
    const c = await newClient();
    const p = (await c.post("/api/my/products", product({ images: [png("bye.png")] }))).body.product;
    expect((await c.get(p.images[0])).status).toBe(200);

    expect((await c.del(`/api/my/products/${p.id}`)).status).toBe(200);
    expect((await c.get(p.images[0])).status).toBe(404);
    expect((await c.put(`/api/my/products/${p.id}`, product())).status).toBe(404);
  });
});
