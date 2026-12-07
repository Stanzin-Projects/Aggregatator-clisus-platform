import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowLeft,
  BadgeCheck,
  ChevronRight,
  Heart,
  MapPin,
  PackageSearch,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  Store,
  Truck,
} from "lucide-react";
import { useStore } from "../store.jsx";
import { useAuth } from "../auth.jsx";
import { imgFallback } from "../data/ui.js";
import ProductCard from "./ProductCard.jsx";

const STATIC_SPEC_NOTE =
  "Full specifications, drawings and compliance documents are shared on request — message the seller for datasheets, lead times and bulk pricing.";

export default function ProductDetail({ productId, products, apiProducts, onEnquire, onSearch, onBack }) {
  const { addToCart, toggleWishlist, wishlist } = useStore();
  const { company } = useAuth();
  // Admins review the marketplace — they don't shop, so the buy/wishlist
  // controls stay out of their view.
  const isAdmin = company?.role === "admin";
  const [activeImg, setActiveImg] = useState(0);
  useEffect(() => setActiveImg(0), [productId]);

  const raw = (apiProducts || []).find((p) => p.id === productId) || null;
  const card =
    (products || []).find((p) => p.id === productId) ||
    (raw
      ? {
          id: raw.id,
          name: raw.name,
          cat: raw.category,
          price: raw.priceDisplay,
          img: raw.image || "/favicon.svg",
          seller: raw.companyName,
          enquire: false,
        }
      : null);

  if (!card) {
    return (
      <section className="mx-auto flex min-h-[55vh] max-w-3xl flex-col items-center justify-center px-4 py-16 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-forest-50 text-forest-500 shadow-card">
          <PackageSearch size={24} />
        </span>
        <h1 className="mt-5 text-[clamp(20px,2.6vw,26px)] font-extrabold text-slate-900">
          Product not found
        </h1>
        <p className="mt-2 max-w-md text-[14.5px] leading-relaxed text-slate-500">
          This listing may have been removed by the seller or revoked by the marketplace
          administrator.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={onBack}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800"
          >
            Go back
          </button>
          <button
            onClick={() => onEnquire(`Sourcing request: ${productId || ""}`)}
            className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-[13px] font-bold text-slate-700 transition hover:border-slate-400"
          >
            Post a sourcing request
          </button>
        </div>
      </section>
    );
  }

  // Every photo the seller uploaded, newest uploads first; static catalog
  // entries only ever have their single card image.
  let gallery = [];
  if (raw?.images?.length) gallery = raw.images;
  else if (raw?.image) gallery = [raw.image];
  else if (card.img) gallery = [card.img];
  const active = Math.min(activeImg, Math.max(gallery.length - 1, 0));

  const wished = wishlist.includes(card.id);
  const isOwnListing = company?.role === "company" && raw?.companyId === company.id;
  const description = raw?.description || STATIC_SPEC_NOTE;

  // Live stock declared by the seller (null = never declared, 0 = sold out).
  const stock = raw?.stock ?? null;
  const out = stock === 0;
  const stockText =
    stock === null || stock === undefined
      ? null
      : out
        ? "Out of stock"
        : Number(stock) <= 5
          ? `Only ${Number(stock)} left in stock`
          : `${Number(stock).toLocaleString("en-IN")} in stock`;

  // Two rails under the details, filled from the already-mapped feed so every
  // card shares the marketplace shape (price, live stock, seller).
  //  1. "Related products" — same category, other companies first.
  //  2. "Products related to this product" — the seller's other listings,
  //     topped up with the newest listings so the rail is never a dead end.
  const cardFor = (id) => (products || []).find((p) => p.id === id) || null;
  const others = (apiProducts || []).filter((p) => p.id !== card.id);
  const pickCards = (rows, excludeIds = [], limit = 4) => {
    const seen = new Set([card.id, ...excludeIds]);
    const out = [];
    for (const row of rows) {
      if (!row || seen.has(row.id)) continue;
      const mapped = cardFor(row.id);
      if (!mapped) continue;
      seen.add(row.id);
      out.push(mapped);
      if (out.length >= limit) break;
    }
    return out;
  };
  const sameCategory = others.filter((p) => raw?.category && p.category === raw.category);
  const related = pickCards([
    ...sameCategory.filter((p) => p.companyId !== raw?.companyId),
    ...sameCategory,
  ]);
  const fromCompany = others.filter((p) => raw?.companyId && p.companyId === raw.companyId);
  const moreLike = pickCards([...fromCompany, ...others], related.map((p) => p.id));

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="mx-auto max-w-6xl px-4 py-7 sm:px-6 lg:py-11"
    >
      {/* back + breadcrumb */}
      <button
        onClick={onBack}
        className="flex items-center gap-1.5 text-[13px] font-bold text-slate-600 transition hover:text-forest-700"
      >
        <ArrowLeft size={15} /> Back to results
      </button>
      <nav aria-label="Breadcrumb" className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px] text-slate-400">
        <button onClick={() => { window.location.hash = ""; }} className="font-semibold transition hover:text-slate-700">
          Home
        </button>
        <ChevronRight size={12} />
        <button
          onClick={() => onSearch(card.cat)}
          className="font-semibold transition hover:text-slate-700"
        >
          {card.cat}
        </button>
        <ChevronRight size={12} />
        <span className="max-w-[46ch] truncate text-slate-600">{card.name}</span>
      </nav>

      <div className="mt-6 grid gap-8 lg:grid-cols-2 lg:gap-12">
        {/* image + gallery */}
        <div>
          <div className="flex h-72 items-center justify-center overflow-hidden rounded-3xl border border-slate-200 bg-slate-50 sm:h-96">
            {gallery.length ? (
              <img
                src={gallery[active]}
                onError={imgFallback}
                alt={card.name}
                className="max-h-full max-w-full object-contain p-6"
              />
            ) : (
              <span className="text-5xl">🌱</span>
            )}
          </div>
          {gallery.length > 1 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {gallery.map((g, i) => (
                <button
                  key={`${g}-${i}`}
                  type="button"
                  onClick={() => setActiveImg(i)}
                  aria-label={`View photo ${i + 1} of ${gallery.length}`}
                  className={`h-16 w-20 overflow-hidden rounded-xl border-2 transition ${
                    i === active ? "border-forest-500" : "border-slate-200 opacity-70 hover:opacity-100"
                  }`}
                >
                  <img src={g} alt="" onError={imgFallback} className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* details */}
        <div className="flex flex-col">
          {/* seller line */}
          {raw ? (
            <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
              <span className="flex items-center gap-1.5 font-bold text-slate-700">
                <Store size={14} className="text-forest-600" /> {raw.companyName || "Clisus seller"}
              </span>
              {raw.companyCity && (
                <span className="flex items-center gap-1 text-slate-400">
                  <MapPin size={12} /> {raw.companyCity}
                </span>
              )}
              {raw.companyVerified ? (
                <span className="flex items-center gap-1 rounded-full bg-forest-50 px-2.5 py-0.5 text-[11.5px] font-bold text-forest-700">
                  <BadgeCheck size={12} /> Verified seller
                </span>
              ) : (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11.5px] font-bold text-slate-500">
                  New seller
                </span>
              )}
            </div>
          ) : (
            <span className="flex w-fit items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11.5px] font-bold text-slate-500">
              <Store size={12} /> Clisus catalog
            </span>
          )}

          <p className="mt-3 text-[11px] font-black uppercase tracking-[0.14em] text-forest-600">
            {card.cat}
          </p>
          <h1 className="mt-1 text-[clamp(21px,2.6vw,30px)] font-extrabold leading-tight tracking-tight text-slate-900">
            {card.name}
          </h1>

          {/* price */}
          <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-[30px] font-extrabold tracking-tight text-slate-900">{card.price}</span>
            {card.old && <span className="text-[14px] font-medium text-slate-400 line-through">MRP {card.old}</span>}
            {card.off && (
              <span className="rounded-lg bg-forest-50 px-2 py-0.5 text-[12px] font-black text-forest-700">
                {card.off}
              </span>
            )}
          </div>
          <p className="mt-1 text-[13px] font-medium text-slate-500">
            {card.enquire ? "Price on request · custom sizes" : "Incl. GST · Free delivery in India"}
          </p>
          {stockText && (
            <p
              className={`mt-2 flex w-fit items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-extrabold ${
                out
                  ? "bg-red-50 text-red-600"
                  : Number(stock) <= 5
                    ? "bg-amber-50 text-amber-700"
                    : "bg-forest-50 text-forest-700"
              }`}
            >
              {stockText}
            </p>
          )}

          {/* specs */}
          {raw && (
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-[13px]">
              <div>
                <dt className="text-[11px] font-black uppercase tracking-wider text-slate-400">In stock</dt>
                <dd className={`font-bold ${out ? "text-red-600" : "text-slate-800"}`}>
                  {stock === null || stock === undefined
                    ? "Not declared — ask seller"
                    : Number(stock).toLocaleString("en-IN")}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-black uppercase tracking-wider text-slate-400">Category</dt>
                <dd className="font-bold text-slate-800">{raw.category}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-black uppercase tracking-wider text-slate-400">Listed</dt>
                <dd className="font-bold text-slate-800">
                  {raw.createdAt ? new Date(raw.createdAt).toLocaleDateString("en-IN") : "—"}
                </dd>
              </div>
            </dl>
          )}

          {/* description */}
          <div className="mt-5">
            <h2 className="text-[14px] font-extrabold text-slate-900">About this product</h2>
            <p className="mt-1.5 text-[14px] leading-relaxed text-slate-600">{description}</p>
          </div>

          {/* actions — not for the admin account */}
          {!isAdmin && (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {isOwnListing ? (
              <button
                type="button"
                disabled
                className="flex-1 cursor-not-allowed rounded-xl border border-slate-200 bg-slate-100 px-6 py-3 text-[14px] font-bold text-slate-500"
              >
                Your company listing
              </button>
            ) : card.enquire ? (
              <button
                onClick={() => onEnquire(`Enquiry: ${card.name}`)}
                className="flex-1 rounded-xl border-[1.5px] border-slate-900 px-6 py-3 text-[14px] font-bold text-slate-900 transition hover:bg-slate-50"
              >
                Enquire Now
              </button>
            ) : out ? (
              <button
                disabled
                aria-label={`${card.name} is out of stock`}
                className="flex-1 cursor-not-allowed rounded-xl border border-slate-200 bg-slate-100 px-6 py-3 text-[14px] font-bold text-slate-400"
              >
                Out of stock
              </button>
            ) : (
              <button
                onClick={() => addToCart(card)}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-slate-900 px-6 py-3 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.98]"
              >
                <ShoppingCart size={16} /> Add to Cart
              </button>
            )}
            <button
              onClick={() => toggleWishlist(card.id)}
              aria-label="Toggle wishlist"
              className={`flex h-12 w-12 items-center justify-center rounded-xl border transition hover:scale-105 ${
                wished ? "border-rose-200 bg-rose-50 text-rose-500" : "border-slate-200 bg-white text-slate-400 hover:text-rose-400"
              }`}
            >
              <Heart size={18} fill={wished ? "currentColor" : "none"} />
            </button>
          </div>
          )}

          {/* trust strip */}
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 text-[12.5px] font-semibold text-slate-500">
            <span className="flex items-center gap-1.5">
              <Truck size={14} className="text-forest-600" /> Free delivery in India
            </span>
            <span className="flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-forest-600" /> Escrow-protected payment
            </span>
            <span className="flex items-center gap-1.5">
              <Receipt size={14} className="text-forest-600" /> GST invoice included
            </span>
          </div>
        </div>
      </div>

      {/* Below the details: related products first, then the listings tied to
          this specific product (same seller first). Both rails fall back to the
          newest marketplace entries, so a buyer always has a next step. */}
      {(related.length > 0 || moreLike.length > 0) && (
        <div className="mt-12 border-t border-slate-200/80 pt-8">
          {related.length > 0 && (
            <section className="mb-9">
              <h2 className="text-[17px] font-extrabold tracking-tight text-slate-900">
                Related products
              </h2>
              <p className="mt-0.5 text-[13px] text-slate-500">
                Other {String(card.cat || "marketplace").toLowerCase()} listings buyers compare with this one.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {related.map((p, i) => (
                  <ProductCard key={p.id} product={p} index={i} />
                ))}
              </div>
            </section>
          )}
          {moreLike.length > 0 && (
            <section>
              <h2 className="text-[17px] font-extrabold tracking-tight text-slate-900">
                Products related to this product
              </h2>
              <p className="mt-0.5 text-[13px] text-slate-500">
                {raw?.companyName
                  ? `More from ${raw.companyName} and similar listings from verified sellers.`
                  : "Similar listings from verified sellers."}
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {moreLike.map((p, i) => (
                  <ProductCard key={p.id} product={p} index={i} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </motion.section>
  );
}
