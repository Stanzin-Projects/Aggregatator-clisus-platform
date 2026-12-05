import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight, Heart, Leaf, LogOut, ShieldCheck, ShoppingCart, Store, UserRound, X } from "lucide-react";
import { L1_CATEGORIES } from "../data/catalog.js";
import { imgFallback } from "../data/ui.js";
import { useAuth } from "../auth.jsx";

export default function MobileDrawer({ open, onClose, onEnquire, onOpenAuth, onOpenHub, onOpenCategory, onOpenWishlist, onOpenCart }) {
  const { company, logout } = useAuth();
  const [openIdx, setOpenIdx] = useState(0);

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
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            exit={{ x: "-100%" }}
            transition={{ type: "tween", duration: 0.26 }}
            className="fixed inset-y-0 left-0 z-50 flex w-[86vw] max-w-sm flex-col bg-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
              <span className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-950 text-white">
                  <Leaf size={16} className="text-forest-400" />
                </span>
                <span className="text-lg font-extrabold tracking-tight text-slate-950">
                  Cli<span className="text-forest-600">sus</span>
                </span>
              </span>
              <button onClick={onClose} aria-label="Close menu" className="rounded-lg p-2 hover:bg-slate-100">
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-2">
              {L1_CATEGORIES.map((c, i) => (
                <div key={c.name} className="border-b border-slate-50">
                  <button
                    onClick={() => setOpenIdx(openIdx === i ? -1 : i)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                  >
                    <img src={c.icon} onError={imgFallback} alt="" loading="lazy" decoding="async" className="h-8 w-8 rounded-lg object-cover" />
                    <span className="flex-1 text-[13.5px] font-semibold text-forest-900">{c.name}</span>
                    <ChevronRight size={16} className={`text-slate-400 transition-transform ${openIdx === i ? "rotate-90" : ""}`} />
                  </button>
                  <AnimatePresence initial={false}>
                    {openIdx === i && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="overflow-hidden bg-slate-50/60 px-4 pb-3 pl-14"
                      >
                        {c.groups.map((g) => (
                          <div key={g.title} className="mb-2.5">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{g.title}</p>
                            <div className="mt-1 grid grid-cols-2 gap-x-3">
                              {g.items.slice(0, 6).map((it) => (
                                <button key={it} onClick={() => { onOpenCategory?.(it); onClose(); }} className="py-1 text-left text-[12.5px] text-slate-600 hover:text-forest-600">
                                  {it}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                        <button
                          onClick={() => { onOpenCategory?.(c.name); onClose(); }}
                          className="mt-1 py-1 text-left text-[12.5px] font-bold text-forest-700 hover:text-forest-600"
                        >
                          Browse all {c.name} products
                        </button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ))}
            </div>

            <div className="grid gap-2.5 border-t border-slate-100 p-4">
              {/* Buyers and admins do not see the seller hub in the drawer;
                  only role "company" gets it. */}
              {company?.role === "company" && (
                <button
                  onClick={() => { onOpenHub(); }}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 py-3 text-sm font-bold text-white transition hover:bg-slate-800"
                >
                  <Store size={16} /> Seller Hub — {company.name.split(" ")[0]}
                </button>
              )}
              {company?.role === "company" && (
                <>
                  <button
                    onClick={() => { onOpenWishlist(); onClose(); }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50/60 py-3 text-sm font-bold text-rose-600 transition hover:bg-rose-50"
                  >
                    <Heart size={16} /> Wishlist
                  </button>
                  <button
                    onClick={() => { onOpenCart(); onClose(); }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 py-3 text-sm font-bold text-slate-900 transition hover:bg-slate-50"
                  >
                    <ShoppingCart size={16} /> Cart
                  </button>
                </>
              )}
              <button
                onClick={async () => { await logout(); onClose(); }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 py-3 text-sm font-bold text-forest-950 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
              >
                <LogOut size={16} /> Sign out
              </button>
              <a
                href="#/compliance"
                onClick={onClose}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 py-3 text-sm font-bold text-slate-900 transition hover:bg-slate-50"
              >
                <ShieldCheck size={16} /> Compliance Hub
              </a>
              <button
                onClick={() => { onEnquire("General requirement"); onClose(); }}
                className="w-full rounded-xl border border-slate-200 py-3 text-sm font-bold text-slate-900 transition hover:bg-slate-50"
              >
                Post Your Requirement
              </button>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
