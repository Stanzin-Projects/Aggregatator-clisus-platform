/*
 * One-time asset optimizer:
 *  1. Scans src/data/catalog.js for remote image URLs (envmart.com CDN)
 *  2. Downloads each once (concurrency-limited)
 *  3. Re-encodes to WebP at sensible display sizes
 *  4. Writes public/img/<hash>.webp and src/data/imageMap.json
 *
 * Run:  node scripts/optimize-images.mjs
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const OUT_DIR = path.join(ROOT, "public", "img");
const MAP_FILE = path.join(ROOT, "src", "data", "imageMap.json");
fs.mkdirSync(OUT_DIR, { recursive: true });

// --- collect URLs from catalog.js (single source of truth for CDN assets) ---
const catalogSrc = fs.readFileSync(path.join(ROOT, "src", "data", "catalog.js"), "utf8");
const urlRe = /https:\/\/envmart\.com\/[^"'\s)]+/g;
const urls = [...new Set(catalogSrc.match(urlRe) || [])];

// also the hero copy in public/
const heroSrc = path.join(ROOT, "public", "hero-marketplace.png");
let heroOut = null;

const map = fs.existsSync(MAP_FILE) ? JSON.parse(fs.readFileSync(MAP_FILE, "utf8")) : {};

async function fetchWithRetry(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ClisusAssetFetcher/1.0" },
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 600 * (i + 1)));
  }
  return null;
}

let ok = 0;
let fail = 0;
let skip = 0;
const queue = [...urls];
const CONCURRENCY = 6;

async function worker() {
  while (queue.length) {
    const url = queue.shift();
    const key = url;
    if (map[key] && fs.existsSync(path.join(OUT_DIR, map[key]))) {
      skip++;
      continue;
    }
    const buf = await fetchWithRetry(url);
    if (!buf) {
      console.warn("FAIL", url);
      fail++;
      continue;
    }
    const hash = crypto.createHash("sha1").update(url).digest("hex").slice(0, 12);
    // small thumbs/icons (<= 15KB) keep small; product/category images get 480w
    const isSmall = buf.length <= 15000;
    const targetW = isSmall ? 160 : 480;
    const outName = `${hash}.webp`;
    try {
      const img = sharp(buf, { failOn: "none" });
      const meta = await img.metadata();
      const w = Math.min(meta.width || targetW, targetW);
      await img
        .resize({ width: w, withoutEnlargement: true })
        .webp({ quality: 78, effort: 4 })
        .toFile(path.join(OUT_DIR, outName));
      map[key] = outName;
      ok++;
    } catch (e) {
      console.warn("ENCODE-FAIL", url, e.message);
      fail++;
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));

// hero: large PNG -> webp 1600w, quality 82
if (fs.existsSync(heroSrc)) {
  const outName = "hero-marketplace.webp";
  await sharp(heroSrc)
    .resize({ width: 1600, withoutEnlargement: true })
    .webp({ quality: 82, effort: 5 })
    .toFile(path.join(OUT_DIR, outName));
  heroOut = `img/${outName}`;
  map["__HERO__"] = heroOut;
}

fs.writeFileSync(MAP_FILE, JSON.stringify(map, null, 2));
console.log(`done: ${ok} converted, ${skip} cached, ${fail} failed`);
console.log(`map written to src/data/imageMap.json (${Object.keys(map).length} entries)`);
