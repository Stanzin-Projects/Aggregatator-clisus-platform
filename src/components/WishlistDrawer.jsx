import { AnimatePresence, motion } from "motion/react";
import { Eye, Heart, LogIn, ShoppingCart, Trash2, X } from "lucide-react";
import { useStore } from "../store.jsx";
import { useAuth } from "../auth.jsx";
import { imgFallback } from "../data/ui.js";

// Saved products, side-by-side with the cart: move to cart, open the detail
// page or unsave. Same account rules as the rest of the shop — browsing is
// open, saving needs a session (the store enforces that on the heart itself).
export default function WishlistDrawer({ open, onClose, products, onRequireSignIn, onOpenProduct }) {
  const { wishlist, toggleWishlist, addToCart } = useStore();
  const { company } = useAuth();

  const items = wishlist.map((id) => products.find((p) => p.id === id)).filter(Boolean);

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "tween", duration: 0.26 }}
            className="fixed inset-y-0 right-0 z-50 flex w-[92vw] max-w-md flex-col bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="flex items-center gap-2 text-[15px] font-extrabold tracking-tight text-slate-950">
                <Heart size={18} className="text-rose-500" fill="currentColor" /> Your Wishlist
                {items.length > 0 && (
                  <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-600">
                    {items.length} saved
                  </span>
                )}
              </h3>
              <button onClick={onClose} aria-label="Close wishlist" className="rounded-lg p-2 hover:bg-slate-100">
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3">
              {items.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-rose-50">
                    <Heart size={30} className="text-rose-300" />
                  </div>
                  {company ? (
                    <>
                      <p className="text-[15px] font-bold text-slate-950">Your wishlist is empty</p>
                      <p className="mt-1 max-w-56 text-[12.5px] text-muted">
                        Tap the heart on any product to save it here for later.
                      </p>
                      <button
                        onClick={onClose}
                        className="mt-5 rounded-xl bg-slate-950 px-5 py-2.5 text-[13px] font-bold text-white hover:bg-slate-800"
                      >
                        Browse Products
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="max-w-60 text-[14px] font-bold leading-snug text-slate-950">
                        You need to be logged in to save products in your wishlist.
                      </p>
                      <p className="mt-1.5 max-w-60 text-[12.5px] text-muted">
                        Sign in or create a free account — it takes less than a minute.
                      </p>
                      <button
                        onClick={onRequireSignIn}
                        className="mt-5 flex items-center gap-2 rounded-xl bg-slate-950 px-5 py-2.5 text-[13px] font-bold text-white hover:bg-slate-800"
                      >
                        <LogIn size={15} /> Sign in
                      </button>
                    </>
                  )}
                </div>
              ) : (
                items.map((product) => {
                  const out = product.stock === 0;
                  const stockLine =
                    product.stock === null || product.stock === undefined
                      ? null
                      : out
                        ? "Out of stock"
                        : Number(product.stock) <= 5
                          ? `Only ${product.stock} left in stock`
                          : `${Number(product.stock).toLocaleString("en-IN")} in stock`;
                  return (
                    <motion.div
                      layout
                      key={product.id}
                      className="flex gap-3.5 border-b border-slate-100 py-3.5 last:border-0"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenProduct(product.id)}
                        aria-label={`View ${product.name}`}
                        className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-slate-100 bg-white"
                      >
                        <img src={product.img} onError={imgFallback} alt="" loading="lazy" decoding="async" className="h-full w-full object-contain p-1.5" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-slate-950">{product.name}</p>
                        <p className="mt-0.5 text-[11.5px] text-muted">
                          {product.cat}
                          {stockLine && (
                            <span className={`ml-1.5 font-bold ${out ? "text-red-600" : Number(product.stock) <= 5 ? "text-amber-600" : "text-forest-700"}`}>
                              · {stockLine}
                            </span>
                          )}
                        </p>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="text-[14px] font-extrabold tracking-tight text-slate-950">{product.price}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenProduct(product.id)}
                              aria-label={`View details for ${product.name}`}
                              className="rounded-lg border border-slate-200 p-1.5 text-slate-400 transition hover:border-slate-300 hover:text-slate-700"
                            >
                              <Eye size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleWishlist(product.id)}
                              aria-label={`Remove ${product.name} from wishlist`}
                              className="rounded-lg p-1.5 text-rose-400 transition hover:bg-rose-50 hover:text-rose-500"
                            >
                              <Trash2 size={14} />
                            </button>
                            <button
                              type="button"
                              disabled={out}
                              onClick={() => addToCart(product)}
                              className="flex items-center gap-1.5 rounded-lg bg-slate-950 px-2.5 py-1.5 text-[12px] font-bold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
                            >
                              <ShoppingCart size={13} /> {out ? "Out of stock" : "Add to cart"}
                            </button>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  );
                })
              )}
            </div>

            {items.length > 0 && (
              <div className="border-t border-slate-100 px-5 py-3.5">
                <button
                  onClick={onClose}
                  className="w-full rounded-xl bg-slate-950 py-3 text-[13.5px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99]"
                >
                  Continue Browsing
                </button>
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
