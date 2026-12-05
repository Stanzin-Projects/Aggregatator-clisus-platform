import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, Building2, ChevronDown, Globe, Heart, LayoutDashboard, Leaf, LogOut, Menu, PackageSearch, Search, Settings, ShoppingCart, Store, Truck, User } from "lucide-react";
import { L1_CATEGORIES } from "../data/catalog.js";
import { useStore } from "../store.jsx";
import { useAuth } from "../auth.jsx";
import { imgFallback } from "../data/ui.js";
import MobileDrawer from "./MobileDrawer.jsx";
import MegaMenu from "./MegaMenu.jsx";
import NotificationBell from "./NotificationBell.jsx";
import { BorderBeam } from "./ui/border-beam-search.jsx";

export default function Header({ products, onEnquire, onOpenCart, onOpenWishlist, onOpenAuth, onOpenHub, onOpenCategory, onOpenProduct, view = "home", onNavigate, query, onQueryChange, onSearch, onOpenNotifications, onOpenNotification }) {
  const { count, total, wishlist, showToast } = useStore();
  const { company, logout } = useAuth();
  const [megaOpen, setMegaOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [results, setResults] = useState(null);
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false); // account menu
  const menuRef = useRef(null);
  const searchRef = useRef(null);
  const closeTimer = useRef(null);

  // click-away for the account menu
  useEffect(() => {
    const onDoc = (e) => {
      if (!menuRef.current?.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  // shown when the search bar is clicked but empty — Amazon-style picks
  const picks = useMemo(() => products.slice(0, 5), [products]);

  // Rotating placeholder — cycles through the catalog's top-level categories
  // (the original 5 plus Air Handling Unit), one every 2 seconds.
  const placeholders = useMemo(
    () => L1_CATEGORIES.map((c) => `Search ${c.name}…`),
    []
  );
  const [phIdx, setPhIdx] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setPhIdx((i) => (i + 1) % placeholders.length), 2000);
    return () => clearInterval(t);
  }, [placeholders.length]);

  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (!focused) {
      setResults(null);
      return;
    }
    if (!q) {
      setResults(picks);
      return;
    }
    if (q.length < 2) {
      setResults(null);
      return;
    }
    const hits = products
      .filter((p) => (p.name + " " + p.cat + " " + (p.seller || "")).toLowerCase().includes(q))
      .slice(0, 7);
    setResults(hits);
  }, [query, products, focused, picks]);

  useEffect(() => {
    const onClick = (e) => {
      if (!searchRef.current?.contains(e.target)) {
        setFocused(false);
        setResults(null);
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  const openMega = () => {
    clearTimeout(closeTimer.current);
    setMegaOpen(true);
  };
  const scheduleClose = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setMegaOpen(false), 180);
  };

  const submitSearch = (e) => {
    e.preventDefault();
    if (!query.trim()) return;
    onSearch(query);
    setResults(null);
    setFocused(false);
  };

  const fmtTotal = useMemo(
    () => "₹" + total.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    [total]
  );

  return (
    <>
      {/* utility bar — neutral dark, mono-spaced info, no promo shouts */}
      <div className="bg-slate-950 text-slate-300">
        <div className="no-scrollbar mx-auto flex max-w-7xl items-center gap-x-4 overflow-x-auto whitespace-nowrap px-4 py-2 text-[11.5px] lg:gap-x-5">
          <span className="flex shrink-0 items-center gap-2 font-medium tracking-wide text-slate-100">
            <Leaf size={13} className="shrink-0 text-forest-400" />
            India&apos;s climate-tech B2B marketplace
          </span>
          <span aria-hidden className="hidden h-3 w-px shrink-0 bg-white/15 sm:block" />
          <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
            <Truck size={13} className="shrink-0 text-slate-500" /> Free delivery in India
          </span>
          <span className="hidden shrink-0 items-center gap-1.5 md:flex">
            <Globe size={13} className="shrink-0 text-slate-500" /> Exporting to 140 countries
          </span>
          <span aria-hidden className="ml-auto hidden h-3 w-px shrink-0 bg-white/15 lg:block" />
          <a
            href="#/compliance"
            onClick={view === "compliance" ? (e) => { e.preventDefault(); onNavigate?.(); } : undefined}
            className={`hidden shrink-0 items-center gap-1.5 font-semibold transition hover:text-white lg:flex ${view === "compliance" ? "text-forest-400" : ""}`}
          >
            <BadgeCheck size={13} /> Compliance Hub
          </a>
          <button
            onClick={() => (company ? onOpenHub() : onOpenAuth("register"))}
            className="shrink-0 font-semibold text-white transition hover:text-forest-400"
          >
            Become a Seller
          </button>
          <span aria-hidden className="hidden h-3 w-px shrink-0 bg-white/15 lg:block" />
          <span className="hidden shrink-0 lg:inline">
            Bulk orders: <a className="font-semibold text-white hover:text-forest-400" href="mailto:sales@clisus.com">sales@clisus.com</a>
          </span>
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 backdrop-blur-lg">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 lg:gap-5">
          <button
            className="rounded-xl p-2 text-slate-900 hover:bg-slate-100 lg:hidden"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
          >
            <Menu size={22} />
          </button>

          {/* logo */}
          <a href="#top" className="flex shrink-0 items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 text-white">
              <Leaf size={18} className="text-forest-400" />
            </span>
            <span className="leading-none">
              <span className="block text-[19px] font-extrabold tracking-tight text-slate-950">
                Cli<span className="text-forest-600">sus</span>
              </span>
              <span className="mt-1 hidden text-[9px] font-bold uppercase tracking-[0.18em] text-slate-400 sm:block">
                EHS · Renewable · Climate
              </span>
            </span>
            </a>

          {/* categories trigger */}
          <div className="relative hidden lg:block" onMouseEnter={openMega} onMouseLeave={scheduleClose}>
            <button
              onClick={() => setMegaOpen((v) => !v)}
              className={`flex items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                megaOpen ? "bg-slate-100 text-slate-900" : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Menu size={16} />
              Categories
              <ChevronDown size={14} className={`text-slate-400 transition-transform ${megaOpen ? "rotate-180" : ""}`} />
            </button>
            <MegaMenu
              open={megaOpen}
              categories={L1_CATEGORIES}
              onOpenCategory={onOpenCategory}
              onClose={() => setMegaOpen(false)}
            />
          </div>

          {/* search */}
          <div ref={searchRef} className="relative mx-auto hidden w-full min-w-0 max-w-xl md:block">
            <BorderBeam size="line" colorVariant="colorful" duration={3.1} borderRadius={12} theme="light">
              <form onSubmit={submitSearch}>
                <Search size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={query}
                  onChange={(e) => onQueryChange(e.target.value)}
                  onFocus={() => setFocused(true)}
                  placeholder={placeholders[phIdx]}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-11 pr-12 text-sm outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:bg-white focus:ring-4 focus:ring-slate-100"
                />
                <button
                  type="submit"
                  aria-label="Search"
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg bg-slate-900 text-white transition hover:bg-slate-700"
                >
                  <Search size={14} />
                </button>
              </form>
            </BorderBeam>
            <AnimatePresence>
              {results && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.15 }}
                  className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
                >
                  {!query.trim() && (
                    <div className="px-4 pt-3 pb-1 text-[10.5px] font-black uppercase tracking-[0.14em] text-slate-400">
                      Trending now
                    </div>
                  )}
                  {results.length === 0 && (
                    <button onClick={() => { onEnquire(`Sourcing request: ${query}`); setResults(null); setFocused(false); }} className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm hover:bg-slate-50">
                      <PackageSearch className="text-forest-500" size={18} />
                      <span>
                        No matches. <b>Post a sourcing request</b> — sellers reply with quotes.
                      </span>
                    </button>
                  )}
                  {results.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => { setResults(null); setFocused(false); onOpenProduct?.(p.id); }}
                      className="flex w-full items-center gap-3 border-b border-slate-100 px-4 py-2.5 text-left last:border-0 hover:bg-slate-50"
                    >
                      <img src={p.img} onError={imgFallback} alt="" loading="lazy" decoding="async" className="h-10 w-10 rounded-lg border border-slate-100 object-contain p-1" />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-900">{p.name}</span>
                      <span className="text-[13px] font-bold text-slate-900">{p.price}</span>
                    </button>
                  ))}
                  {query.trim() && results.length > 0 && (
                    <button
                      onClick={() => { setResults(null); setFocused(false); onSearch(query); }}
                      className="flex w-full items-center justify-center gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-[12.5px] font-bold text-forest-700 transition hover:bg-forest-50"
                    >
                      <Search size={13} /> See all results for “{query.trim()}”
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* actions */}
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            {company?.role === "admin" && (
              <a
                href="#/admin"
                className="hidden items-center gap-1.5 whitespace-nowrap rounded-xl border border-forest-200 bg-forest-50 px-3 py-2 text-sm font-bold text-forest-700 transition hover:bg-forest-100 sm:flex"
                title="Admin verification panel"
              >
                <BadgeCheck size={16} />
                Admin
              </a>
            )}
            {company && (
              <NotificationBell
                onOpenAll={onOpenNotifications}
                onOpenNotification={onOpenNotification}
              />
            )}
            {company ? (
              <div ref={menuRef} className="relative">
                <button
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-900 transition hover:border-slate-300 hover:bg-slate-50"
                  title={company.role === "company" ? "Account & Seller Hub" : "Account"}
                >
                  {company.avatarUrl ? (
                    <img
                      src={company.avatarUrl}
                      alt=""
                      className="h-6 w-6 rounded-full border border-slate-200 object-cover"
                    />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-950 text-[10.5px] font-extrabold text-white">
                      {company.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="hidden max-w-[110px] truncate sm:inline">{company.name.split(" ")[0]}</span>
                  <ChevronDown size={14} className={`shrink-0 text-slate-400 transition ${menuOpen ? "rotate-180" : ""}`} />
                </button>
                <AnimatePresence>
                  {menuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 top-[calc(100%+8px)] z-50 w-52 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-lift"
                    >
                      <div className="border-b border-slate-100 px-3 py-2.5">
                        <p className="truncate text-[13px] font-bold text-slate-900">{company.name}</p>
                        <p className="truncate text-[11.5px] text-muted">
                          {company.email}
                          <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-500">
                            {company.role}
                          </span>
                        </p>
                      </div>
                      {company.role === "company" && (
                        <button
                          onClick={() => { setMenuOpen(false); onOpenHub(); }}
                          className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold text-slate-700 transition hover:bg-forest-50 hover:text-forest-900"
                        >
                          <Store size={15} /> Seller Hub — manage my products
                        </button>
                      )}
                      {/* Buyers and companies track their own purchases; admins
                          review orders from the admin panel instead. */}
                      {company.role !== "admin" && (
                        <a
                          href="#/dashboard"
                          onClick={() => setMenuOpen(false)}
                          className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold text-slate-700 transition hover:bg-forest-50 hover:text-forest-900"
                          title="Buyer dashboard — spend, deliveries and saved products"
                        >
                          <LayoutDashboard size={15} /> Dashboard
                        </a>
                      )}
                      {company.role !== "admin" && (
                        <a
                          href="#/orders"
                          onClick={() => setMenuOpen(false)}
                          className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold text-slate-700 transition hover:bg-forest-50 hover:text-forest-900"
                          title="Your orders — track every purchase"
                        >
                          <Truck size={15} /> Your orders
                        </a>
                      )}
                      <a
                        href="#/account"
                        onClick={() => setMenuOpen(false)}
                        className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold text-slate-700 transition hover:bg-forest-50 hover:text-forest-900"
                      >
                        <Settings size={15} /> Account settings
                      </a>
                      <button
                        onClick={async () => {
                          setMenuOpen(false);
                          await logout();
                          showToast("Signed out securely");
                        }}
                        className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                      >
                        <LogOut size={15} /> Sign out
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <button
                onClick={() => onOpenAuth("login")}
                className="hidden items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 sm:flex"
              >
                <User size={17} />
                Sign in
              </button>
            )}
            {/* The platform admin reviews listings rather than shopping, so the
                wishlist and cart stay out of its navbar. */}
            {company?.role !== "admin" && (
            <>
            <button
              onClick={onOpenWishlist}
              aria-label="Open wishlist"
              className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:border-rose-200 hover:text-rose-500"
              title="Wishlist"
            >
              <Heart size={17} fill={wishlist.length ? "currentColor" : "none"} className={wishlist.length ? "text-rose-500" : ""} />
              {wishlist.length > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[11px] font-bold text-white shadow">
                  {wishlist.length}
                </span>
              )}
            </button>
            <button
              onClick={onOpenCart}
              aria-label="Open cart"
              className="relative flex items-center gap-2 whitespace-nowrap rounded-xl bg-slate-950 px-3.5 py-2.5 text-sm font-bold text-white transition hover:bg-slate-800"
            >
              <ShoppingCart size={17} />
              <span className="hidden sm:inline">{fmtTotal}</span>
              <AnimatePresence>
                {count > 0 && (
                  <motion.span
                    key={count}
                    initial={{ scale: 0.4 }}
                    animate={{ scale: 1 }}
                    className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-forest-500 px-1 text-[11px] font-bold text-white shadow"
                  >
                    {count}
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
            </>
            )}
          </div>
        </div>

        {/* mobile search */}
        <div className="border-t border-slate-100 px-4 py-2.5 md:hidden">
          <BorderBeam size="line" colorVariant="colorful" duration={3.1} borderRadius={12} theme="light">
            <form onSubmit={submitSearch} className="relative">
              <Search size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                onFocus={() => setFocused(true)}
                placeholder={placeholders[phIdx]}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-10 text-sm outline-none transition focus:border-slate-400 focus:bg-white"
              />
              <button type="submit" aria-label="Search" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
                <Search size={16} />
              </button>
            </form>
          </BorderBeam>
          {results && (
            <div className="mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg">
              {!query.trim() && (
                <div className="px-4 pt-3 pb-1 text-[10.5px] font-black uppercase tracking-[0.14em] text-slate-400">
                  Trending now
                </div>
              )}
              {results.length === 0 ? (
                <button onClick={() => { onEnquire(`Sourcing request: ${query}`); setResults(null); setFocused(false); }} className="w-full px-4 py-3 text-left text-sm">
                  No matches. <b>Post a sourcing request →</b>
                </button>
              ) : (
                <>
                  {results.map((p) => (
                    <button key={p.id} onClick={() => { setResults(null); setFocused(false); onOpenProduct?.(p.id); }} className="flex w-full items-center gap-3 border-b border-slate-100 px-4 py-2.5 text-left last:border-0">
                      <img src={p.img} onError={imgFallback} alt="" loading="lazy" decoding="async" className="h-9 w-9 rounded-lg object-contain" />
                      <span className="min-w-0 flex-1 truncate text-[13px] text-slate-900">{p.name}</span>
                      <span className="text-[13px] font-bold text-slate-900">{p.price}</span>
                    </button>
                  ))}
                  {query.trim() && (
                    <button onClick={() => { setResults(null); setFocused(false); onSearch(query); }} className="w-full border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-left text-[12.5px] font-bold text-forest-700">
                      See all results for “{query.trim()}” →
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </header>

      <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} onEnquire={onEnquire} onOpenAuth={onOpenAuth} onOpenHub={onOpenHub} onOpenCategory={onOpenCategory} onOpenWishlist={onOpenWishlist} onOpenCart={onOpenCart} />
    </>
  );
}
