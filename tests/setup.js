// Runs before each test file: point the server at a throwaway `clisus_test`
// database and tune OTP/rate-limit knobs for deterministic tests.
// Must run BEFORE any test file imports server/index.js — Vitest evaluates
// setup files first, so env set here is visible when the server module loads.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(__dirname, "..");

// Local .env (DATABASE_URL credentials) without overriding real env vars.
try {
  const envFile = fs.readFileSync(path.join(appRoot, ".env"), "utf8");
  for (const line of envFile.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#") && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
} catch {
  /* no .env */
}

const base = process.env.DATABASE_URL || "postgres://postgres@127.0.0.1:5432/clisus";
const testUrl = new URL(base);
testUrl.pathname = "/clisus_test";
process.env.DATABASE_URL = testUrl.toString();

// Product photos are written to disk by the server; keep test uploads out of
// the real server/uploads directory.
process.env.UPLOADS_DIR = path.join(os.tmpdir(), "clisus-test-uploads");
try {
  fs.rmSync(process.env.UPLOADS_DIR, { recursive: true, force: true });
} catch {
  /* not there */
}

process.env.NODE_ENV = process.env.NODE_ENV === "production" ? "test" : process.env.NODE_ENV || "test";
process.env.TEST_ADMIN_PASSWORD = "TestOnlyAdminPassword!2026";
process.env.OTP_HMAC_SECRET ||= "test-otp-hmac-secret-0123456789abcdef";
// The main suite exercises the email-OTP flow, which is off by default in
// dev/test (OTP_ENABLED is read per request; individual tests may flip it).
process.env.OTP_ENABLED = "1";
// Generous limits for the main suite; the rate-limit test lowers them itself.
process.env.RATE_AUTH_MAX ||= "1000";
process.env.RATE_LOGIN_MAX ||= "1000";
process.env.RATE_OTP_VERIFY_MAX ||= "1000";
process.env.RATE_OTP_RESEND_MAX ||= "1000";
process.env.OTP_RESEND_COOLDOWN_MS ||= "0";
process.env.OTP_RESEND_ACCOUNT_MAX ||= "100";

// Create the database if missing, then reset its schema from the real DDL.
const adminUrl = new URL(testUrl.toString());
adminUrl.pathname = "/postgres";
const admin = new Pool({ connectionString: adminUrl.toString() });
try {
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", ["clisus_test"]);
  if (exists.rowCount === 0) await admin.query('CREATE DATABASE "clisus_test"');
} finally {
  await admin.end();
}

const db = new Pool({ connectionString: testUrl.toString() });
try {
  await db.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  const schema = fs.readFileSync(path.join(appRoot, "server", "schema.postgres.sql"), "utf8");
  await db.query(schema);
} finally {
  await db.end();
}
