// Creates the `clisus` database (if missing) and applies schema.postgres.sql.
// Run once before the first server start on PostgreSQL.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
try {
  const envFile = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
  for (const line of envFile.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#") && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
} catch { /* no .env */ }

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL missing (see .env.example)");
  process.exit(1);
}
const dbName = new URL(url).pathname.replace(/^\//, "") || "clisus";
const adminUrl = new URL(url);
adminUrl.pathname = "/postgres";

const admin = new Pool({ connectionString: adminUrl.toString() });
try {
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
  if (exists.rowCount === 0) {
    await admin.query(`CREATE DATABASE "${dbName}"`);
    console.log(`created database ${dbName}`);
  } else {
    console.log(`database ${dbName} already exists`);
  }
} finally {
  await admin.end();
}

const db = new Pool({ connectionString: url });
try {
  const schema = fs.readFileSync(path.join(__dirname, "schema.postgres.sql"), "utf8");
  await db.query(schema);
  console.log("schema applied");
  const tables = await db.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
  );
  console.log("tables:", tables.rows.map((r) => r.tablename).join(", "));
} finally {
  await db.end();
}
