import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, Minus, PackageCheck, Plus, ShieldCheck, ShoppingBag, Trash2, X } from "lucide-react";
import { fmtINR, useStore } from "../store.jsx";
import { useAuth } from "../auth.jsx";
import { api } from "../lib/api.js";
import { imgFallback } from "../data/ui.js";
import DepotOrderButton from "./ui/DepotOrderButton.jsx";

export default function CartDrawer({ open, onClose, products, onRequireSignIn }) {
  const { cart, setQty, removeFromCart, clearCart, total, showToast } = useStore();
  // Browsing and the cart itself are open to everyone; only checkout needs an
  // account — anonymous buyers are sent to the sign-in modal first.
  const { company } = useAuth();
  const [placing, setPlacing] = useState(false);
  const [checkoutLocked, setCheckoutLocked] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [placed, setPlaced] = useState(null); // order receipt after a successful checkout

  // Reopening the drawer starts a fresh session — the previous receipt is gone.
  useEffect(() => {
    if (!open) {
      setPlaced(null);
      setPlacing(false);
      setCheckoutLocked(false);
      setCheckoutError("");
    }
  }, [open]);
  const items = Object.entries(cart)
    .map(([id, qty]) => ({ product: products.find((p) => p.id === id), qty }))
    .filter((x) => x.product);
  const hasOutOfStock = items.some(({ product }) => product.stock === 0);
  const hasOwnListing = items.some(
    ({ product }) => company?.role === "company" && product.companyId === company.id
  );
  const checkoutBusy = placing || checkoutLocked;

  // Checkout: the server re-reads price and stock, decrements inventory for
  // every line in one transaction and returns the placed order. A 409 (stock
  // changed while we were here) is shown verbatim and the feed is refreshed.
  const checkout = async () => {
    if (!company) return onRequireSignIn?.();
    if (checkoutBusy || !items.length || hasOutOfStock || hasOwnListing) return null;
    setPlacing(true);
    setCheckoutLocked(true);
    setCheckoutError("");
    try {
      const d = await api.placeOrder(Object.entries(cart).map(([id, qty]) => ({ id, qty })));
      return d.order;
    } finally {
      setPlacing(false);
    }
  };

  const completeCheckout = (order) => {
    setPlaced(order);
    setCheckoutLocked(false);
    clearCart();
    window.dispatchEvent(new Event("clisus:products-changed"));
    showToast(`Order ${order.id.slice(0, 8).toUpperCase()} placed — ${order.totalDisplay}`);
  };

  const failCheckout = (error) => {
    setCheckoutError(error?.message || "Could not place order. Please try again.");
    setCheckoutLocked(false);
    window.dispatchEvent(new Event("clisus:products-changed"));
  };

  const closeDrawer = () => {
    if (!checkoutBusy) onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm"
            onClick={closeDrawer}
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
                <ShoppingBag size={18} /> Your Cart
                {items.length > 0 && <span className="rounded-full bg-eco-100 px-2 py-0.5 text-[11px] font-bold text-eco-700">{items.length} item{items.length > 1 ? "s" : ""}</span>}
              </h3>
              <button
                onClick={closeDrawer}
                aria-label="Close cart"
                disabled={checkoutBusy}
                className="rounded-lg p-2 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3">
              {placed ? (
                <OrderReceipt order={placed} onClose={onClose} />
              ) : items.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center text-center">
                  <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-slate-100">
                    <ShoppingBag size={30} className="text-slate-300" />
                  </div>
                  <p className="text-[15px] font-bold text-slate-950">Your cart is empty</p>
                  <p className="mt-1 max-w-56 text-[12.5px] text-muted">
                    Add EHS, solar &amp; climate equipment from any marketplace to get started.
                  </p>
                  <button onClick={closeDrawer} className="mt-5 rounded-xl bg-slate-950 px-5 py-2.5 text-[13px] font-bold text-white hover:bg-slate-800">
                    Continue Browsing
                  </button>
                </div>
              ) : (
                items.map(({ product, qty }) => (
                  <motion.div layout key={product.id} className="flex gap-3.5 border-b border-slate-100 py-3.5 last:border-0">
                    <img src={product.img} onError={imgFallback} alt="" loading="lazy" decoding="async" className="h-16 w-16 rounded-xl border border-slate-100 bg-white object-contain p-1.5" />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-[13px] font-semibold leading-snug text-slate-950">{product.name}</p>
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        {product.cat}
                        {typeof product.stock === "number" && (
                          <span
                            className={`ml-1.5 font-bold ${
                              product.stock === 0 ? "text-red-600" : product.stock <= 5 ? "text-amber-600" : "text-forest-700"
                            }`}
                          >
                            {product.stock === 0 ? "· Out of stock" : `· ${product.stock} in stock`}
                          </span>
                        )}
                      </p>
                      <div className="mt-2 flex items-center justify-between">
                        <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-1.5 py-1">
                          <button
                            onClick={() => setQty(product.id, -1)}
                            aria-label="Decrease"
                            disabled={checkoutBusy}
                            className="rounded p-0.5 text-slate-900 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Minus size={13} />
                          </button>
                          <span className="min-w-5 text-center text-[13px] font-bold">{qty}</span>
                          <button
                            onClick={() => setQty(product.id, 1)}
                            aria-label="Increase"
                            disabled={checkoutBusy || (typeof product.stock === "number" && qty >= product.stock)}
                            className="rounded p-0.5 text-slate-900 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                        <p className="text-[14px] font-extrabold tracking-tight text-slate-950">
                          {product.enquire ? product.price : fmtINR(parseFloat(product.price.replace(/[₹,]/g, "")) * qty)}
                        </p>
                        <button
                          onClick={() => removeFromCart(product.id)}
                          aria-label="Remove"
                          disabled={checkoutBusy}
                          className="rounded-lg p-1.5 text-slate-300 transition hover:bg-rose-50 hover:text-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                ))
              )}
            </div>

            {items.length > 0 && !placed && (
              <div className="space-y-3 border-t border-slate-100 px-5 py-4">
                {hasOutOfStock && (
                  <p className="rounded-xl bg-red-50 px-3 py-2 text-[12px] font-bold text-red-600">
                    One or more items are out of stock — remove them to continue.
                  </p>
                )}
                {hasOwnListing && (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 text-[12px] font-bold text-amber-800">
                    Companies can only order products from other companies. Remove your own listing to continue.
                  </p>
                )}
                {checkoutError && (
                  <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-[12px] font-bold text-red-600">
                    {checkoutError}
                  </p>
                )}
                {!company && (
                  <p className="rounded-xl border border-forest-200 bg-forest-50/70 px-3 py-2.5 text-[12.5px] font-semibold leading-relaxed text-forest-950">
                    <b>Register if you want to buy.</b> Sign in or create a free account to complete this order —
                    everything else on Clisus stays open to browse.
                  </p>
                )}
                <div className="flex justify-between text-[13px] text-muted">
                  <span>Shipping (India)</span>
                  <span className="font-bold text-eco-600">FREE</span>
                </div>
                <div className="flex justify-between text-[15px]">
                  <span className="font-bold text-slate-950">Total</span>
                  <span className="font-extrabold tracking-tight text-slate-950">{fmtINR(total)}</span>
                </div>
                {company ? (
                  <DepotOrderButton
                    className="max-w-none"
                    label={`Place Order · ${fmtINR(total)}`}
                    doneLabel="Order placed"
                    doneMessage="Order placed. It is awaiting Clisus verification."
                    onOrder={checkout}
                    onOrderComplete={completeCheckout}
                    onOrderError={failCheckout}
                    disabled={checkoutBusy || hasOutOfStock || hasOwnListing}
                  />
                ) : (
                  <button
                    onClick={checkout}
                    className="w-full rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99]"
                  >
                    Sign in to Checkout
                  </button>
                )}
                <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted">
                  <ShieldCheck size={13} className="text-eco-500" /> Escrow-protected payment · GST invoice included
                </p>
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

// Shown in place of the cart after the server confirms the order: exact lines,
// quantities and the total charged — all copied from the server response.
function OrderReceipt({ order, onClose }) {
  return (
    <div className="flex h-full flex-col py-4 text-center">
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-forest-50">
        <CheckCircle2 size={30} className="text-forest-600" />
      </span>
      <h4 className="mt-4 text-[16px] font-extrabold tracking-tight text-slate-950">Order placed</h4>
      <p className="mt-1 text-[12.5px] text-muted">
        Order <b className="font-bold text-slate-700">#{order.id.slice(0, 8).toUpperCase()}</b> · {order.totalDisplay}
      </p>

      <ul className="mt-4 space-y-2.5 text-left">
        {order.items.map((it) => (
          <li key={it.productId} className="rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5">
            <p className="line-clamp-2 text-[12.5px] font-bold text-slate-900">{it.name}</p>
            <p className="mt-0.5 text-[11.5px] text-muted">
              {it.qty} × {it.unitPriceDisplay} · {it.sellerName}
            </p>
          </li>
        ))}
      </ul>

      <p className="mt-4 flex items-start justify-center gap-1.5 text-[11.5px] leading-relaxed text-muted">
        <PackageCheck size={14} className="mt-0.5 shrink-0 text-forest-500" /> Stock for these units is now reduced
        with each seller — the catalogue counts reflect this order.
      </p>

      <button
        onClick={onClose}
        className="mt-5 w-full rounded-xl bg-slate-950 py-3 text-[13.5px] font-bold text-white transition hover:bg-slate-800"
      >
        Continue Browsing
      </button>
    </div>
  );
}
