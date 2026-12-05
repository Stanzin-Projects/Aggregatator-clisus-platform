import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  BadgeCheck, Boxes, Building2, Check, CircleCheck, ClipboardList, ImagePlus, Loader2, LogOut,
  Package, PackagePlus, Pencil, ShieldCheck, Store, Trash2, Truck, X,
} from "lucide-react";
import { api } from "../lib/api.js";
import { useAuth } from "../auth.jsx";
import { useStore } from "../store.jsx";
import { L1_CATEGORIES } from "../data/catalog.js";

const CATEGORIES = L1_CATEGORIES.map((c) => c.name);

// No MOQ: every listing is sold per unit and buyers choose the quantity. A
// seller declares ONE price — its own asking price. Clisus reviews the listing
// and adds its charge, and buyers only ever see that final price.
const emptyForm = { name: "", category: CATEGORIES[0], companySellingPrice: "", stock: "", description: "", image: "", images: [] };

// Units on hand. "" = never declared (legacy listing) — the form forces a
// number before the listing can be saved, so buyers only ever see real counts.
const stockLabel = (stock) =>
  stock === null || stock === undefined
    ? "Stock not set"
    : Number(stock) === 0
      ? "Out of stock"
      : `${Number(stock).toLocaleString("en-IN")} in stock`;

// Tell the app to refetch the public product feed so new/edited listings
// show up in search suggestions immediately, without a page reload.
const notifyProductsChanged = () => window.dispatchEvent(new Event("clisus:products-changed"));
const inputCls = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13.5px] outline-none transition focus:border-forest-400 focus:ring-3 focus:ring-forest-100";
const labelCls = "grid gap-1.5 text-[12px] font-bold text-forest-950";

export default function SellerHub({ open, onClose }) {
  const { company, logout } = useAuth();
  const { showToast } = useStore();
  const [products, setProducts] = useState(null);
  const [editing, setEditing] = useState(null); // null | "new" | product object
  const [busy, setBusy] = useState(false);
  // One company account sells AND buys. The hub keeps selling and the
  // received-order desk apart so a seller order never mixes with a purchase.
  const [tab, setTab] = useState("listings");

  const load = useCallback(() => {
    if (!company) return;
    api
      .myProducts()
      .then((d) => setProducts(d.products))
      .catch((e) => showToast(e.message));
  }, [company, showToast]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  const remove = async (p) => {
    if (!window.confirm(`Delete "${p.name}"? This cannot be undone.`)) return;
    try {
      await api.deleteProduct(p.id);
      setProducts((ps) => ps.filter((x) => x.id !== p.id));
      notifyProductsChanged();
      showToast("Product deleted");
    } catch (e) {
      showToast(e.message);
    }
  };

  const save = async (form) => {
    setBusy(true);
    try {
      // Only the seller's own asking price is sent; the Clisus charge is the
      // admin's to set, so no cost or margin field travels from here. Money is
      // rupees in the form, paise on the server; `price` stays the legacy alias.
      const payload = {
        name: form.name,
        category: form.category,
        description: form.description,
        image: form.image,
        images: form.images,
        price: Number(form.companySellingPrice),
        companySellingPrice: Number(form.companySellingPrice),
        stock: form.stock === "" ? null : Number(form.stock),
      };
      if (editing === "new") {
        const d = await api.addProduct(payload);
        setProducts((ps) => [d.product, ...(ps || [])]);
        notifyProductsChanged();
        // The admin's own listings go through the same approval step, which is
        // also where the Clisus charge is set — so the copy points there.
        showToast(
          company?.role === "admin"
            ? "Product added — approve it in the Admin panel to set the Clisus charge"
            : "Product submitted — the admin reviews your price before it goes live"
        );
      } else {
        // Changing either money field sends the listing back to the admin:
        // a product can only be public while an approval covers its price.
        const repriced = Number(form.companySellingPrice) !== editing.companySellingPrice;
        const d = await api.updateProduct(editing.id, payload);
        setProducts((ps) => ps.map((x) => (x.id === d.product.id ? d.product : x)));
        notifyProductsChanged();
        showToast(repriced ? "Product updated — sent back for price review" : "Product updated");
      }
      setEditing(null);
    } catch (e) {
      showToast(e.message);
    } finally {
      setBusy(false);
    }
  };

  const stats = useMemo(() => {
    const ps = products || [];
    return {
      count: ps.length,
      avg: ps.length ? Math.round(ps.reduce((a, p) => a + p.price, 0) / ps.length) : 0,
    };
  }, [products]);

  // Approval flow: a newly registered company is read-only until an admin
  // accepts it. Rejected companies are suspended (blocked at login) so they
  // never reach this point.
  const pendingApproval = !!company && !company.verified && !company.suspended;

  return (
    <AnimatePresence>
      {open && company && (
        <motion.div
          key="seller-hub"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[75] flex items-end justify-center bg-forest-950/60 backdrop-blur-sm md:items-center md:p-6"
          onClick={onClose}
        >
          <motion.div
            initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl md:rounded-3xl"
          >
            {/* header */}
            <div className="relative shrink-0 bg-gradient-to-r from-forest-950 to-forest-800 p-6 text-white">
              <button onClick={onClose} aria-label="Close" className="absolute right-4 top-4 rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white">
                <X size={18} />
              </button>
              <div className="flex items-start gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-eco-400/20">
                  <Store size={24} className="text-eco-300" />
                </div>
                <div className="min-w-0">
                  <h3 className="flex items-center gap-2 truncate text-lg font-extrabold tracking-tight">
                    {company.name}
                    {company.verified && <BadgeCheck size={17} className="shrink-0 text-eco-300" />}
                  </h3>
                  <p className="mt-0.5 text-[12.5px] text-white/70">
                    {company.sector || "Marketplace seller"} · {company.city || "India"}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-semibold">
                    <span className="rounded-full bg-white/10 px-2.5 py-1"><Boxes size={11} className="mr-1 inline" />{stats.count} listings</span>
                    <span className="rounded-full bg-white/10 px-2.5 py-1">Avg ₹{stats.avg.toLocaleString("en-IN")}</span>
                    {!company.verified && !company.suspended && <span className="rounded-full bg-amber-400/20 px-2.5 py-1 text-amber-200">Verification pending</span>}
                    {company.suspended && <span className="rounded-full bg-red-500/20 px-2.5 py-1 text-red-200">Access revoked</span>}
                  </div>
                </div>
              </div>
            </div>

            {/* toolbar */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-6 py-3.5">
              <div className="flex items-center gap-1" role="tablist" aria-label="Seller sections">
                {[
                  { key: "listings", label: "Listings", icon: Package },
                  { key: "orders", label: "Orders received", icon: ClipboardList },
                ].map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    onClick={() => setTab(key)}
                    className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-bold transition ${
                      tab === key
                        ? "bg-slate-950 text-white"
                        : "text-slate-500 hover:bg-slate-100 hover:text-forest-950"
                    }`}
                  >
                    <Icon size={14} /> {label}
                  </button>
                ))}
              </div>
              <div className={`flex shrink-0 items-center gap-2 ${tab === "listings" ? "" : "invisible"}`}>
                <button
                  onClick={() => setEditing("new")}
                  disabled={pendingApproval}
                  title={pendingApproval ? "Available once an admin accepts your company" : "Add product"}
                  className="flex items-center gap-1.5 rounded-xl bg-slate-950 px-3.5 py-2 text-[12.5px] font-bold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <PackagePlus size={15} /> Add product
                </button>
              </div>
            </div>

            {/* body */}
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              {pendingApproval && (
                <div className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5">
                  <ShieldCheck size={18} className="mt-0.5 shrink-0 text-amber-600" />
                  <div className="text-[13px] text-amber-900">
                    <p className="font-extrabold">Awaiting admin approval</p>
                    <p className="mt-0.5 leading-relaxed">
                      Your registration is with the marketplace admin. You can review your listings below, but
                      adding, editing or deleting products is disabled until an admin accepts your company.
                    </p>
                  </div>
                </div>
              )}
              {tab === "orders" ? (
                <SellerOrders />
              ) : (
                <>
              <TwoFactorCard company={company} />
              {products === null ? (
                <div className="flex items-center justify-center py-16 text-muted"><Loader2 className="animate-spin" size={22} /></div>
              ) : products.length === 0 ? (
                <EmptyState onAdd={() => setEditing("new")} />
              ) : (
                <ul className="grid gap-3">
                  <AnimatePresence initial={false}>
                    {products.map((p) => (
                      <motion.li
                        key={p.id}
                        layout
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        className="flex items-center gap-4 rounded-2xl border border-slate-100 bg-white p-3.5 shadow-card"
                      >
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-forest-50 text-xl">
                          {p.image ? <img src={p.image} alt="" className="h-full w-full object-cover" /> : "🌱"}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="flex min-w-0 items-center gap-2 text-[13.5px] font-bold text-forest-950">
                            <span className="truncate">{p.name}</span>
                            <ApprovalBadge status={p.approvalStatus} />
                          </p>
                          <p className="mt-0.5 flex min-w-0 items-center gap-1 text-[11.5px] text-muted">
                            <span className="truncate">{p.category}</span>
                            <span aria-hidden>·</span>
                            <span
                              className={`shrink-0 font-bold ${
                                p.stock === 0 ? "text-red-600" : p.stock == null ? "text-amber-600" : "text-forest-700"
                              }`}
                            >
                              {stockLabel(p.stock)}
                            </span>
                          </p>
                          {/* one clamped description line keeps every row the same height */}
                          <p className="mt-0.5 line-clamp-1 min-h-4 text-[11.5px] leading-4 text-slate-400">
                            {p.description}
                          </p>
                        </div>
                        <p className="w-24 shrink-0 truncate text-right text-[14px] font-extrabold text-forest-900">
                          {p.priceDisplay}
                        </p>
                        <div className="flex shrink-0 gap-1">
                          <button onClick={() => setEditing(p)} disabled={pendingApproval} aria-label={`Edit ${p.name}`} className="rounded-lg p-2 text-slate-400 transition hover:bg-forest-50 hover:text-forest-900 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent">
                            <Pencil size={15} />
                          </button>
                          <button onClick={() => remove(p)} disabled={pendingApproval} aria-label={`Delete ${p.name}`} className="rounded-lg p-2 text-slate-400 transition hover:bg-red-50 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent">
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              )}
                </>
              )}
            </div>

            {/* footer */}
            <div className="flex shrink-0 items-center justify-between border-t border-slate-100 px-6 py-3.5">
              <p className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <Building2 size={12} /> {company.email}
              </p>
              <button
                onClick={async () => { await logout(); onClose(); showToast("Signed out securely"); }}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-[12.5px] font-bold text-forest-950 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
              >
                <LogOut size={14} /> Sign out
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
      <ProductForm key="product-form" editing={editing} busy={busy} onSave={save} onClose={() => setEditing(null)} />
    </AnimatePresence>
  );
}

/* Seller order desk ------------------------------------------------------- */
// Every row is the company's own suborder of a parent order Clisus confirmed
// and forwarded. The server owns the transition table and requires real
// tracking details on dispatch; these buttons only offer the legal next step.

const SELLER_TONE = {
  forwarded: "bg-amber-100 text-amber-700",
  accepted: "bg-sky-100 text-sky-700",
  processing: "bg-indigo-100 text-indigo-700",
  ready_for_dispatch: "bg-violet-100 text-violet-700",
  dispatched: "bg-blue-100 text-blue-700",
  out_for_delivery: "bg-blue-100 text-blue-700",
  delivered: "bg-forest-100 text-forest-700",
  cancelled: "bg-rose-50 text-rose-600",
};

const NEXT_STEP = {
  forwarded: { status: "accepted", label: "Accept order", icon: Check },
  accepted: { status: "processing", label: "Start preparing", icon: Package },
  processing: { status: "ready_for_dispatch", label: "Ready for dispatch", icon: Boxes },
  ready_for_dispatch: { status: "dispatched", label: "Dispatch", icon: Truck, needsTracking: true },
  dispatched: { status: "out_for_delivery", label: "Out for delivery", icon: Truck },
  out_for_delivery: { status: "delivered", label: "Mark delivered", icon: CircleCheck },
};

const deskInput =
  "w-full rounded-xl border border-slate-200 px-3 py-2 text-[12.5px] outline-none transition focus:border-forest-400 focus:ring-3 focus:ring-forest-100";

function SellerOrders() {
  const { showToast } = useStore();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [dispatchFor, setDispatchFor] = useState(null);
  const [ship, setShip] = useState({ carrier: "", trackingNumber: "", trackingUrl: "" });
  const [issueFor, setIssueFor] = useState(null);
  const [issue, setIssue] = useState("");

  const load = useCallback(() => {
    api
      .sellerOrders()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const move = async (order, status, extra = {}) => {
    setBusy(order.id);
    try {
      await api.sellerOrderStatus(order.id, { status, ...extra });
      setDispatchFor(null);
      setShip({ carrier: "", trackingNumber: "", trackingUrl: "" });
      load();
      showToast(`Order updated — ${status.replaceAll("_", " ")}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const report = async (order) => {
    setBusy(order.id);
    try {
      await api.sellerReportIssue(order.id, issue);
      setIssueFor(null);
      setIssue("");
      showToast("Clisus has been told about the stock issue");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (data === null) {
    return (
      <div className="flex items-center justify-center py-16 text-muted">
        <Loader2 className="animate-spin" size={22} />
      </div>
    );
  }

  return (
    <div>
      {error && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-600">
          {error}
        </p>
      )}

      <div className="mb-3 flex flex-wrap gap-2 text-[11.5px] font-bold">
        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-700">{data.counts.new} new</span>
        <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sky-700">{data.counts.active} in progress</span>
        <span className="rounded-full bg-forest-100 px-2.5 py-1 text-forest-700">{data.counts.delivered} delivered</span>
      </div>

      {data.orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 px-4 py-10 text-center">
          <ClipboardList size={20} className="mx-auto mb-2 text-slate-300" />
          <p className="text-[13px] font-bold text-forest-950">No orders yet</p>
          <p className="mt-1 text-[12px] text-slate-500">
            Orders Clisus confirms and forwards to you appear here, with your own accept, dispatch and tracking steps.
          </p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {data.orders.map((o) => {
            const next = NEXT_STEP[o.status];
            const NextIcon = next?.icon;
            return (
              <li key={o.id} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-extrabold text-forest-950">
                      #{o.orderId.slice(0, 8).toUpperCase()}
                      <span className="ml-2 font-semibold text-slate-400">{o.buyerName}</span>
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {new Date(o.createdAt).toLocaleString("en-IN")}
                      {o.buyerCity ? ` · ${o.buyerCity}` : ""} · ₹{o.subtotal.toLocaleString("en-IN")}
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-[10.5px] font-bold ${SELLER_TONE[o.status] || "bg-slate-100 text-slate-600"}`}>
                    {o.statusLabel}
                  </span>
                </div>

                <ul className="mt-2.5 divide-y divide-slate-100 border-y border-slate-100">
                  {o.items.map((it, i) => (
                    <li key={i} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate text-[12.5px] text-slate-700">
                        {it.qty} × <b className="text-slate-900">{it.name}</b>
                      </span>
                      <span className="shrink-0 text-[12px] text-slate-500">
                        ₹{(it.unitPrice * it.qty).toLocaleString("en-IN")}
                      </span>
                    </li>
                  ))}
                </ul>

                {o.tracking && (
                  <p className="mt-2 text-[11.5px] text-slate-500">
                    Tracking: <b className="text-slate-700">{o.tracking.carrier} · {o.tracking.number}</b>
                  </p>
                )}

                {o.status !== "delivered" && o.status !== "cancelled" && (
                  <div className="mt-3">
                    {dispatchFor === o.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          move(o, "dispatched", ship);
                        }}
                        className="grid gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-3"
                      >
                        <input
                          required
                          maxLength={80}
                          value={ship.carrier}
                          onChange={(e) => setShip((s) => ({ ...s, carrier: e.target.value }))}
                          placeholder="Courier *"
                          className={deskInput}
                        />
                        <input
                          required
                          maxLength={120}
                          value={ship.trackingNumber}
                          onChange={(e) => setShip((s) => ({ ...s, trackingNumber: e.target.value }))}
                          placeholder="Tracking number *"
                          className={deskInput}
                        />
                        <input
                          maxLength={500}
                          value={ship.trackingUrl}
                          onChange={(e) => setShip((s) => ({ ...s, trackingUrl: e.target.value }))}
                          placeholder="Tracking link (optional)"
                          className={deskInput}
                        />
                        <div className="flex gap-2 sm:col-span-3">
                          <button
                            type="submit"
                            disabled={busy === o.id}
                            className="flex items-center gap-1.5 rounded-xl bg-slate-950 px-3.5 py-2 text-[12px] font-bold text-white disabled:opacity-50"
                          >
                            {busy === o.id ? <Loader2 size={13} className="animate-spin" /> : <Truck size={13} />}
                            Confirm dispatch
                          </button>
                          <button
                            type="button"
                            onClick={() => setDispatchFor(null)}
                            className="rounded-xl border border-slate-200 px-3.5 py-2 text-[12px] font-bold text-slate-600"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {next && (
                          <button
                            type="button"
                            disabled={busy === o.id}
                            onClick={() => (next.needsTracking ? setDispatchFor(o.id) : move(o, next.status))}
                            className="flex items-center gap-1.5 rounded-xl bg-forest-600 px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-forest-700 disabled:opacity-50"
                          >
                            {busy === o.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <NextIcon size={13} />
                            )}
                            {next.label}
                          </button>
                        )}
                        {["forwarded", "accepted", "processing"].includes(o.status) && (
                          <button
                            type="button"
                            onClick={() => {
                              setIssueFor(issueFor === o.id ? null : o.id);
                              setIssue("");
                            }}
                            className="rounded-xl border border-slate-200 px-3.5 py-2 text-[12px] font-bold text-slate-600 transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700"
                          >
                            Report stock issue
                          </button>
                        )}
                      </div>
                    )}

                    {issueFor === o.id && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          report(o);
                        }}
                        className="mt-2 grid gap-2 rounded-xl bg-amber-50 p-3"
                      >
                        <textarea
                          required
                          minLength={5}
                          maxLength={1000}
                          rows={2}
                          value={issue}
                          onChange={(e) => setIssue(e.target.value)}
                          placeholder="What is wrong with the stock for this order?"
                          className={`${deskInput} resize-none`}
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={busy === o.id}
                            className="rounded-xl bg-amber-600 px-3.5 py-2 text-[12px] font-bold text-white disabled:opacity-50"
                          >
                            Send to Clisus
                          </button>
                          <button
                            type="button"
                            onClick={() => setIssueFor(null)}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[12px] font-bold text-slate-600"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// Email-OTP two-step verification is MANDATORY for every password sign-in:
// Informational card for the emailed-code flow. The server reports otpEnabled
// via /api/auth/me: while the flow is switched off (the current "for now"
// mode) the card says so instead of promising a code at every sign-in.
function TwoFactorCard({ company }) {
  const { otpEnabled } = useAuth();
  const off = otpEnabled === false;
  return (
    <div className="mb-4 rounded-2xl border border-slate-100 bg-forest-50/40 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-forest-600 shadow-card">
            <ShieldCheck size={17} />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-extrabold text-forest-950">Two-step verification</p>
            <p className="truncate text-[11.5px] text-muted">
              {off ? "Email codes are switched off for now" : "Required email code at every sign-in"}
            </p>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
            off ? "bg-slate-100 text-slate-600" : "bg-forest-100 text-forest-700"
          }`}
        >
          {off ? "Off for now" : "Always on"}
        </span>
      </div>
      <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
        {off ? (
          <>Sign in with your email and <b className="text-slate-700">password only</b> — no code is emailed while this is off.</>
        ) : (
          <>
            Codes are emailed to <b className="text-slate-700">{company.email}</b> and expire after 5 minutes —
            your account cannot be signed into with a password alone.
          </>
        )}
      </p>
    </div>
  );
}

function EmptyState({ onAdd }) {
  return (
    <div className="py-14 text-center">
      <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 220, damping: 16 }} className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-forest-50 text-3xl">
        🌱
      </motion.div>
      <h4 className="mt-4 text-[15px] font-extrabold text-forest-950">List your first product</h4>
      <p className="mx-auto mt-1 max-w-xs text-[12.5px] text-muted">
        Buyers search Clisus for EHS, renewable &amp; climate equipment. Add yours with photos, specs &amp; live stock — it goes live once the admin approves your price.
      </p>
      <button onClick={onAdd} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-slate-950 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800">
        <PackagePlus size={15} /> Add your first product
      </button>
    </div>
  );
}

// A submission sits with the admin until its price is approved; a repriced
// listing goes back into review. Rejected listings stay off the catalogue.
function ApprovalBadge({ status }) {
  const map = {
    pending: ["In review", "bg-amber-100 text-amber-700"],
    approved: ["Live", "bg-forest-100 text-forest-700"],
    rejected: ["Rejected", "bg-red-100 text-red-600"],
  };
  const [label, cls] = map[status] || ["In review", "bg-amber-100 text-amber-700"];
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-wide ${cls}`}>
      {label}
    </span>
  );
}

function ImagePicker({ value, onChange }) {
  const [err, setErr] = useState("");

  const pick = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    setErr("");
    const current = value || [];
    const room = 5 - current.length;
    if (room <= 0) return setErr("Maximum 5 images per product");
    if (files.length > room) setErr(`Only ${room} more image${room === 1 ? "" : "s"} allowed — extra files skipped`);
    const next = [...current];
    for (const f of files.slice(0, room)) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) {
        setErr(`${f.name}: only JPG, PNG or WebP files are accepted`);
        continue;
      }
      if (f.size > 3 * 1024 * 1024) {
        setErr(`${f.name}: larger than 3 MB`);
        continue;
      }
      const data = await new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => resolve(null);
        r.readAsDataURL(f);
      });
      if (data) next.push({ name: f.name, type: f.type, data });
    }
    onChange(next.slice(0, 5));
  };

  const remove = (i) => onChange((value || []).filter((_, x) => x !== i));
  const count = (value || []).length;

  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-5 gap-2">
        {(value || []).map((img, i) => (
          <div key={i} className="group relative aspect-square overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
            <img src={typeof img === "string" ? img : img.data} alt="" className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label="Remove image"
              className="absolute right-1 top-1 rounded-lg bg-slate-950/70 p-1 text-white opacity-0 transition hover:bg-red-600 group-hover:opacity-100"
            >
              <X size={11} />
            </button>
            {i === 0 && (
              <span className="absolute bottom-1 left-1 rounded bg-slate-950/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                COVER
              </span>
            )}
          </div>
        ))}
        {count < 5 && (
          <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 text-slate-400 transition hover:border-forest-400 hover:text-forest-600">
            <ImagePlus size={17} />
            <span className="text-[9.5px] font-bold">{5 - count} left</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={pick} className="hidden" />
          </label>
        )}
      </div>
      {err && <p className="text-[11.5px] font-semibold text-red-600">{err}</p>}
      <p className="text-[11px] text-muted">JPG, PNG or WebP · max 5 photos · 3 MB each · first photo is the cover</p>
    </div>
  );
}

function ProductForm({ editing, busy, onSave, onClose }) {
  const isNew = editing === "new";
  const [form, setForm] = useState(emptyForm);

  useEffect(() => {
    if (isNew) setForm(emptyForm);
    else if (editing)
      setForm({
        ...editing,
        companySellingPrice: editing.companySellingPrice == null ? "" : String(editing.companySellingPrice),
        stock: editing.stock == null ? "" : String(editing.stock),
        images: editing.images?.length ? [...editing.images] : editing.image ? [editing.image] : [],
      });
  }, [editing, isNew]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <AnimatePresence>
      {editing && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-forest-950/50 p-4 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 16 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h4 className="text-lg font-extrabold tracking-tight text-forest-950">{isNew ? "Add a product" : "Edit product"}</h4>
              <button onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-forest-950">
                <X size={17} />
              </button>
            </div>
            <form
              onSubmit={(e) => { e.preventDefault(); onSave(form); }}
              className="grid gap-3.5"
            >
              <label className={labelCls}>
                Product name *
                <input required maxLength={160} value={form.name} onChange={set("name")} placeholder="e.g. Multi-Gas Detector 4-in-1" className={inputCls} />
              </label>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <label className={labelCls}>
                  Category *
                  <select value={form.category} onChange={set("category")} className={`${inputCls} bg-white`}>
                    {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                <label className={labelCls}>
                  Your price (₹) *
                  <input required type="number" min="1" step="0.01" value={form.companySellingPrice} onChange={set("companySellingPrice")} placeholder="10000" className={inputCls} />
                </label>
              </div>
              <p className="-mt-1.5 text-[11px] text-muted">
                This is the price you receive. Clisus adds its service charge while reviewing the listing —
                the final price buyers see is set by the admin.
              </p>
              <label className={labelCls}>
                Units in stock *
                <input
                  required
                  type="number"
                  min="0"
                  step="1"
                  value={form.stock}
                  onChange={set("stock")}
                  placeholder="0 = out of stock"
                  className={inputCls}
                />
              </label>
              <p className="-mt-1.5 text-[11px] text-muted">
                Buyers see this exact count and can order any quantity — enter 0 to mark the product out of stock.
              </p>
              <div className={labelCls}>
                Product photos (up to 5)
                <ImagePicker value={form.images || []} onChange={(imgs) => setForm((f) => ({ ...f, images: imgs }))} />
              </div>
              <label className={labelCls}>
                Description
                <textarea rows={3} maxLength={2000} value={form.description || ""} onChange={set("description")} placeholder="Key specs, certifications, warranty…" className={`${inputCls} resize-none`} />
              </label>
              <button type="submit" disabled={busy} className="mt-1 flex items-center justify-center gap-2 rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60">
                {busy ? <Loader2 size={15} className="animate-spin" /> : <PackagePlus size={15} />}
                {busy ? "Saving…" : isNew ? "Submit for review" : "Save changes"}
              </button>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
