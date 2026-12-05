import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { ArrowUpDown, LayoutGrid, PackageSearch, Search, X } from "lucide-react";
import ProductCard from "./ProductCard.jsx";

const SORTS = [
  { id: "relevance", label: "Relevance" },
  { id: "priceAsc", label: "Price: Low to High" },
  { id: "priceDesc", label: "Price: High to Low" },
];

// product.price is a display string like "₹14,250" or "Price on request"
const numericPrice = (p) => {
  const n = Number(String(p.price ?? "").replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : Number.POSITIVE_INFINITY;
};

// `browseAll` is the public "all products" listing: no query, every approved
// listing in the feed — open to guests, buyers and sellers alike.
// `topic` is a category page (#/category/<name>): every live listing whose
// category or name matches that category/topic. Also public — the admin, buyers
// and selling companies all browse the same catalogue, with no sign-in gate.
export default function SearchResults({ products, query = "", topic = "", onEnquire, onClearSearch, onBrowseAll, browseAll = false }) {
  const [category, setCategory] = useState("All");
  const [sort, setSort] = useState("relevance");

  const q = query.trim().toLowerCase();
  const t = topic.trim().toLowerCase();
  const listing = browseAll || Boolean(t) || Boolean(q);

  // text matches — same fields the header dropdown searches
  const matches = useMemo(() => {
    if (browseAll) return products;
    if (!q && !t) return [];
    return products.filter((p) => {
      const hay = (p.name + " " + p.cat + " " + (p.seller || "")).toLowerCase();
      if (q && !hay.includes(q)) return false;
      if (t && !hay.includes(t)) return false;
      return true;
    });
  }, [products, q, t, browseAll]);

  // category facets derived from the current matches (Amazon-style refinement row)
  const facets = useMemo(() => {
    const counts = new Map();
    for (const p of matches) counts.set(p.cat, (counts.get(p.cat) || 0) + 1);
    return [["All", matches.length], ...[...counts.entries()].sort((a, b) => b[1] - a[1])];
  }, [matches]);

  // fall back to "All" when the selected chip no longer exists for the query
  // (derived during render — no setState-in-effect needed)
  const activeCat = category !== "All" && facets.some(([c]) => c === category) ? category : "All";

  const shown = useMemo(() => {
    const byCat = activeCat === "All" ? matches : matches.filter((p) => p.cat === activeCat);
    if (sort === "priceAsc") return [...byCat].sort((a, b) => numericPrice(a) - numericPrice(b));
    if (sort === "priceDesc") return [...byCat].sort((a, b) => numericPrice(b) - numericPrice(a));
    return byCat;
  }, [matches, activeCat, sort]);

  return (
    <section className="mx-auto min-h-[60vh] max-w-7xl px-4 py-10 sm:px-6 lg:py-14">
      {/* result header */}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-[clamp(20px,2.6vw,26px)] font-extrabold tracking-tight text-slate-900">
          {browseAll ? (
            "All products"
          ) : topic.trim() ? (
            topic.trim()
          ) : q ? (
            <>
              Results for <span className="text-forest-700">“{query.trim()}”</span>
            </>
          ) : (
            "Search Clisus"
          )}
        </h1>
        {listing && (
          <p className="text-[13px] font-medium text-slate-500">
            {(() => {
              const noun = browseAll || t ? "listing" : "match";
              const plural = (n) => (n === 1 ? noun : `${noun}${noun === "match" ? "es" : "s"}`);
              return shown.length === matches.length
                ? `${matches.length} ${plural(matches.length)}`
                : `${shown.length} of ${matches.length} ${plural(matches.length)}`;
            })()}
          </p>
        )}
        {topic.trim() && (
          <button
            onClick={onBrowseAll}
            className="text-[12.5px] font-bold text-forest-700 underline underline-offset-4 transition hover:text-forest-600"
          >
            Browse all products
          </button>
        )}
      </div>

      {!q && !t && !browseAll && (
        <div className="mt-8 flex flex-col items-center gap-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-forest-500 shadow-card">
            <Search size={24} />
          </span>
          <p className="max-w-md text-[14.5px] leading-relaxed text-slate-600">
            Type a product, category or seller name in the search bar above — results update live
            as you type, like Amazon.
          </p>
          <button
            onClick={onClearSearch}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800"
          >
            Back to home
          </button>
        </div>
      )}

      {t && matches.length === 0 && (
        <div className="mt-8 flex flex-col items-center gap-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-forest-500 shadow-card">
            <PackageSearch size={24} />
          </span>
          <p className="max-w-md text-[14.5px] leading-relaxed text-slate-600">
            No live listings in <b className="text-slate-900">{topic.trim()}</b> yet. Every
            product here is uploaded by a registered company — approved listings appear the
            moment they go live.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              onClick={onBrowseAll}
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800"
            >
              Browse all products
            </button>
            <button
              onClick={() => onEnquire(`Sourcing request: ${topic.trim()}`)}
              className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-[13px] font-bold text-slate-700 transition hover:border-slate-400"
            >
              Post a sourcing request
            </button>
          </div>
        </div>
      )}

      {browseAll && matches.length === 0 && (
        <div className="mt-8 flex flex-col items-center gap-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-forest-500 shadow-card">
            <PackageSearch size={24} />
          </span>
          <p className="max-w-md text-[14.5px] leading-relaxed text-slate-600">
            No products are listed yet. Approved seller listings appear here the moment they go live.
          </p>
          <button
            onClick={() => onEnquire("General requirement")}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800"
          >
            Post a sourcing request
          </button>
        </div>
      )}

      {q && matches.length === 0 && (
        <div className="mt-8 flex flex-col items-center gap-4 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-6 py-16 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-forest-500 shadow-card">
            <PackageSearch size={24} />
          </span>
          <p className="max-w-md text-[14.5px] leading-relaxed text-slate-600">
            No listings matched <b className="text-slate-900">“{query.trim()}”</b>. Post a sourcing
            request — verified sellers reply with quotes, usually within 24h.
          </p>
          <button
            onClick={() => onEnquire(`Sourcing request: ${query.trim()}`)}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800"
          >
            Post a sourcing request
          </button>
        </div>
      )}

      {listing && matches.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {/* category refinement chips */}
          <div className="rail flex flex-1 items-center gap-2 overflow-x-auto pb-1">
            <LayoutGrid size={15} className="shrink-0 text-slate-400" />
            {facets.map(([cat, n]) => (
              <button
                key={cat}
                onClick={() => setCategory(cat)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12.5px] font-bold transition ${
                  activeCat === cat
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-400 hover:text-slate-900"
                }`}
              >
                {cat}
                <span className={activeCat === cat ? "text-slate-300" : "text-slate-400"}>{n}</span>
              </button>
            ))}
          </div>

          {/* sort */}
          <div className="relative shrink-0">
            <ArrowUpDown size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort results"
              className="cursor-pointer appearance-none rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-8 text-[12.5px] font-bold text-slate-700 outline-none transition hover:border-slate-400"
            >
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          {/* clear query */}
          {!browseAll && (
            <button
              onClick={onClearSearch}
              className="flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] font-bold text-slate-500 transition hover:border-red-200 hover:text-red-500"
            >
              <X size={13} /> Clear
            </button>
          )}
        </div>
      )}

      {/* results grid */}
      {listing && shown.length > 0 && (
        <motion.div
          layout
          className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:gap-5"
        >
          {shown.map((p, i) => (
            <ProductCard key={p.id} product={p} index={i} />
          ))}
        </motion.div>
      )}
    </section>
  );
}
