import { motion } from "motion/react";
import { Heart, ShoppingCart, Store } from "lucide-react";
import { useStore } from "../store.jsx";
import { useAuth } from "../auth.jsx";
import { imgFallback } from "../data/ui.js";

export default function ProductCard({ product, index = 0 }) {
  const { addToCart, toggleWishlist, wishlist } = useStore();
  const { company } = useAuth();
  // Admins review the marketplace — no shopping controls in their view.
  const isAdmin = company?.role === "admin";
  const isOwnListing = company?.role === "company" && product.companyId === company.id;
  const wished = wishlist.includes(product.id);
  // Live inventory from the seller's own listing: 0 = out of stock (cannot be
  // bought), a number = units left, null = the seller never declared a count.
  const stock = product.stock;
  const out = stock === 0;
  const stockLine =
    stock === null || stock === undefined
      ? null
      : out
        ? "Out of stock — ask the seller for restock dates"
        : Number(stock) <= 5
          ? `Only ${stock} left in stock`
          : `${Number(stock).toLocaleString("en-IN")} in stock`;

  // one action style for every card state, so the buttons line up exactly
  const action =
    "flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[13px] font-bold";

  const openDetail = () => {
    window.location.hash = `#/product/${encodeURIComponent(product.id)}`;
  };

  return (
    <motion.article
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.4, delay: Math.min(index * 0.05, 0.3) }}
      className="group flex h-full flex-col rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-card transition hover:border-forest-200 hover:shadow-lift"
    >
      {/* square media frame keeps every card in a row the same height */}
      <div className="relative">
        {out && (
          <span className="absolute left-2 top-2 z-10 rounded-lg bg-red-600 px-2 py-1 text-[10.5px] font-black uppercase tracking-wider text-white shadow-card">
            Out of stock
          </span>
        )}
        {!isAdmin && (
          <button
            onClick={() => toggleWishlist(product.id)}
            aria-label="Toggle wishlist"
            className={`absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-full border bg-white/90 shadow-card backdrop-blur transition hover:scale-110 ${wished ? "border-rose-200 text-rose-500" : "border-slate-200 text-slate-300 hover:text-rose-400"}`}
          >
            <Heart size={15} fill={wished ? "currentColor" : "none"} />
          </button>
        )}
        <button
          type="button"
          onClick={openDetail}
          aria-label={`View details for ${product.name}`}
          className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border border-slate-100/80 bg-slate-50 transition hover:border-forest-200"
        >
          {product.img ? (
            <img
              src={product.img}
              onError={imgFallback}
              alt={product.name}
              loading="lazy"
              className="h-full w-full object-contain p-3 transition duration-300 group-hover:scale-105"
            />
          ) : (
            <span className="text-3xl text-forest-300">🌱</span>
          )}
        </button>
      </div>

      <p className="mt-3 truncate text-[10.5px] font-bold uppercase tracking-[0.12em] text-forest-600">
        {product.cat}
      </p>
      {/* reserves two lines, so short and long names leave the rest aligned */}
      <h3 className="mt-1.5 min-h-[2.75em] text-[13.5px] font-semibold leading-snug text-slate-900">
        <button
          type="button"
          onClick={openDetail}
          className="line-clamp-2 cursor-pointer text-left transition hover:text-forest-700"
        >
          {product.name}
        </button>
      </h3>

      {/* seller name and a clamped description, each on a reserved row */}
      <p className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-slate-600">
        <Store size={12} className="shrink-0 text-forest-500" />
        <span className="truncate">{product.seller || "Clisus verified seller"}</span>
      </p>
      <p className="mt-1 line-clamp-1 min-h-4 text-[11.5px] leading-4 text-slate-500">
        {product.description}
      </p>

      <div className="mt-2 flex min-h-6 items-baseline justify-between gap-2">
        <span className="truncate text-[16px] font-extrabold tracking-tight text-slate-900">{product.price}</span>
        {product.old && <span className="shrink-0 text-[11.5px] font-medium text-slate-400">MRP {product.old}</span>}
      </div>
      <span className="mt-1 truncate text-[11px] font-medium text-slate-500">
        {product.enquire ? "Price on request · custom sizes" : "Incl. GST · Free delivery in India"}
      </span>
      {/* the stock row is reserved even when the seller declared no count */}
      <span
        className={`mt-1 block min-h-4 truncate text-[11.5px] font-bold ${out ? "text-red-600" : Number(stock) <= 5 ? "text-amber-600" : "text-forest-700"}`}
      >
        {stockLine}
      </span>

      {/* pinned to the bottom so every card's action shares one baseline */}
      <div className="mt-auto pt-3">
        {isAdmin ? (
          <button
            type="button"
            onClick={openDetail}
            className={`${action} border border-slate-200 text-slate-700 transition hover:border-slate-400 hover:bg-slate-50`}
          >
            View details
          </button>
        ) : isOwnListing ? (
          <button
            type="button"
            disabled
            className={`${action} border border-slate-200 bg-slate-100 text-slate-500`}
          >
            Your listing
          </button>
        ) : out ? (
          <button
            disabled
            aria-label={`${product.name} is out of stock`}
            className={`${action} border border-slate-200 bg-slate-100 text-slate-400`}
          >
            Out of stock
          </button>
        ) : product.enquire ? (
          <button
            onClick={() => addToCart(product)}
            className={`${action} border-[1.5px] border-slate-900 text-slate-900 transition hover:bg-slate-50`}
          >
            Enquire Now
          </button>
        ) : (
          <button
            onClick={() => addToCart(product)}
            className={`${action} bg-slate-900 text-white transition hover:bg-slate-800 active:scale-[0.98]`}
          >
            <ShoppingCart size={15} /> Add to Cart
          </button>
        )}
      </div>
    </motion.article>
  );
}
