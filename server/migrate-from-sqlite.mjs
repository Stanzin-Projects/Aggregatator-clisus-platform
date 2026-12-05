// One-shot data migration: SQLite (server/data/clisus.db) -> PostgreSQL (DATABASE_URL).
// Copies companies, products and sessions. Idempotent: ON CONFLICT DO NOTHING.
// Run: npm run migrate:pg
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { Pool, types } from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// reuse the same .env loader semantics as the server
try {
  const envFile = fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8");
  for (const line of envFile.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#") && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
} catch { /* no .env */ }

types.setTypeParser(20, (v) => Number(v));

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL is not set (create clisus-app/.env from .env.example).");
  process.exit(1);
}

const sqlitePath = path.join(__dirname, "data", "clisus.db");
if (!fs.existsSync(sqlitePath)) {
  console.error(`No SQLite database at ${sqlitePath} — nothing to migrate.`);
  process.exit(1);
}

const sqlite = new DatabaseSync(sqlitePath);
const pool = new Pool({ connectionString: DATABASE_URL });

const TABLES = ["companies", "products", "sessions"];

async function main() {
  let total = 0;
  for (const table of TABLES) {
    const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    const rows = sqlite.prepare(`SELECT * FROM ${table}`).all();
    if (rows.length === 0) {
      console.log(`${table}: 0 rows (skipped)`);
      continue;
    }
    const placeholders = cols.map((_, i) => `$${i + 1}`).join(",");
    const sql = `INSERT INTO ${table} (${cols.join(",")}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;
    for (const row of rows) {
      await pool.query(sql, cols.map((c) => row[c]));
    }
    total += rows.length;
    console.log(`${table}: ${rows.length} rows copied`);
  }
  const counts = {};
  for (const table of TABLES) {
    counts[table] = Number((await pool.query(`SELECT COUNT(*) AS c FROM ${table}`)).rows[0].c);
  }
  console.log("PostgreSQL counts:", JSON.stringify(counts));
  console.log(`Migration complete — ${total} rows copied.`);
}

main()
  .then(() => pool.end())
  .catch((err) => {
    console.error("Migration failed:", err.message);
    process.exit(1);
  });
