import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../auth.jsx";
import { useStore } from "../store.jsx";
import { api } from "../lib/api.js";
import { Ban, Check, History, Loader2, Minus, Package, Pencil, Plus, UserRound, X } from "lucide-react";

/*
 * Purchase history for every role — a buyer, a company that sourced from
 * another company, or the admin. An order can be edited until Clisus verifies
 * it and cancelled until it ships; the server enforces both rules, the buttons
 * only mirror them.
 */

const STATUS_TONE = {
  placed: "bg-amber-50 text-amber-700",
  confirmed: "bg-sky-50 text-sky-700",
  shipped: "bg-indigo-50 text-indigo-700",
  delivered: "bg-forest-50 text-forest-700",
  cancelled: "bg-rose-50 text-rose-600",
};

const STATUS_LABEL = {
  placed: "Awaiting Clisus verification",
  confirmed: "Verified · with the seller",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

// Per-seller fulfilment badge. The server owns the state machine; this only
// colours the state it returns.
const SUBORDER_TONE = {
  forwarded: "bg-amber-100 text-amber-700",
  accepted: "bg-sky-100 text-sky-700",
  processing: "bg-indigo-100 text-indigo-700",
  ready_for_dispatch: "bg-violet-100 text-violet-700",
  dispatched: "bg-blue-100 text-blue-700",
  out_for_delivery: "bg-blue-100 text-blue-700",
  delivered: "bg-forest-100 text-forest-700",
  cancelled: "bg-rose-50 text-rose-600",
};

// Tracking rail: where the order stands between checkout and delivery.
const TRACK_STEPS = [
  { key: "placed", label: "Placed" },
  { key: "confirmed", label: "Verified" },
  { key: "shipped", label: "Shipped" },
  { key: "delivered", label: "Delivered" },
];

const btnCls =
  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-bold transition disabled:opacity-50";

export default function OrderHistory() {
  const { company, loading } = useAuth();
  const { showToast } = useStore();
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState({}); // productId → qty while editing
  const [busyId, setBusyId] = useState(null);
  const [confirmId, setConfirmId] = useState(null); // cancel confirmation

  const load = useCallback(
    () =>
      api
        .orders()
        .then((res) => {
          setOrders(res.orders || []);
          setError(null);
        })
        .catch((err) => setError(err.message)),
    []
  );

  useEffect(() => {
    if (!loading && company) load();
  }, [loading, company, load]);

  if (loading) {
    return (
      <div className="mt-6 flex items-center gap-2 text-[13px] text-slate-400">
        <Loader2 size={16} className="animate-spin" /> Loading your orders…
      </div>
    );
  }

  if (!company) {
    return (
      <div className="mt-6 rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-forest-50 text-forest-600">
          <UserRound size={22} />
        </span>
        <p className="mt-3 text-[14px] font-bold text-slate-900">Your orders</p>
        <p className="mt-1 text-[13px] text-slate-500">Sign in to see, edit or cancel your orders.</p>
      </div>
    );
  }

  const startEdit = (order) => {
    setConfirmId(null);
    setEditingId(order.id);
    setDraft(Object.fromEntries(order.items.map((i) => [i.productId, i.qty])));
  };

  const setQty = (productId, qty) =>
    setDraft((d) => ({ ...d, [productId]: Math.max(1, Math.min(9999, qty)) }));

  const saveEdit = async (order) => {
    const items = order.items
      .map((i) => ({ id: i.productId, qty: Number(draft[i.productId] ?? i.qty) }))
      .filter((i) => Number.isSafeInteger(i.qty) && i.qty > 0);
    if (items.length === 0) return showToast("Keep at least one item in the order");
    setBusyId(order.id);
    try {
      await api.updateOrderItems(order.id, items);
      setEditingId(null);
      await load();
      showToast("Order updated — the admin reviews it again before it reaches the seller");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const cancelOrder = async (order) => {
    setBusyId(order.id);
    try {
      await api.cancelOrder(order.id);
      setConfirmId(null);
      await load();
      showToast("Order cancelled — stock returned to the seller");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-forest-50 text-forest-600">
          <History size={16} />
        </span>
        <div>
          <h2 className="text-[15px] font-extrabold text-forest-950">Your orders</h2>
          <p className="text-[12px] text-muted">
            Everything you have bought on Clisus — edit or cancel while it is still with the platform.
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-600">
          {error}
        </p>
      )}

      {orders === null ? (
        <div className="mt-5 flex items-center gap-2 text-[13px] text-slate-400">
          <Loader2 size={15} className="animate-spin" /> Loading…
        </div>
      ) : orders.length === 0 ? (
        <div className="mt-5 rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-[13px] text-slate-400">
          <Package size={20} className="mx-auto mb-2" />
          No orders yet — anything you buy will appear here.
        </div>
      ) : (
        <ul className="mt-5 flex flex-col gap-3">
          {orders.map((order) => {
            const editing = editingId === order.id;
            const busy = busyId === order.id;
            const draftTotal = order.items.reduce((sum, item) => {
              const qty = editing ? Number(draft[item.productId] ?? item.qty) : item.qty;
              return sum + item.unitPrice * qty;
            }, 0);
            return (
              <li key={order.id} className="rounded-2xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13.5px] font-bold text-slate-900">
                    #{order.id.slice(0, 8).toUpperCase()}
                    <span className="ml-2 font-medium text-slate-400">
                      {new Date(order.createdAt).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  </p>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                      STATUS_TONE[order.status] || "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {STATUS_LABEL[order.status] || order.status}
                  </span>
                </div>

                <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100">
                  {order.items.map((item) => (
                    <li key={item.productId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="min-w-0 flex-1 truncate text-[13px] text-slate-700">
                        <b className="text-slate-900">{item.name}</b>
                        <span className="ml-1.5 text-[12px] text-slate-400">· {item.sellerName}</span>
                      </span>
                      {editing ? (
                        <span className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Decrease ${item.name}`}
                            onClick={() => setQty(item.productId, (draft[item.productId] ?? item.qty) - 1)}
                            className="rounded-lg border border-slate-200 p-1 text-slate-500 transition hover:border-forest-300 hover:text-forest-700"
                          >
                            <Minus size={12} />
                          </button>
                          <input
                            type="number"
                            min="1"
                            value={draft[item.productId] ?? item.qty}
                            onChange={(e) => setQty(item.productId, Number(e.target.value))}
                            className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-right text-[12.5px] font-bold text-slate-900 outline-none focus:border-forest-400"
                          />
                          <button
                            type="button"
                            aria-label={`Increase ${item.name}`}
                            onClick={() => setQty(item.productId, (draft[item.productId] ?? item.qty) + 1)}
                            className="rounded-lg border border-slate-200 p-1 text-slate-500 transition hover:border-forest-300 hover:text-forest-700"
                          >
                            <Plus size={12} />
                          </button>
                        </span>
                      ) : (
                        <span className="shrink-0 text-[12.5px] text-slate-500">
                          ₹{item.unitPrice.toLocaleString("en-IN")} × {item.qty}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>

                {/* A multi-seller checkout is fulfilled in parts: each company
                    accepts, dispatches and delivers its own lines. */}
                {order.suborders?.length > 0 && (
                  <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2.5">
                    <p className="text-[10.5px] font-black uppercase tracking-[0.14em] text-slate-400">
                      Fulfilment by seller
                    </p>
                    <ul className="mt-1.5 grid gap-1.5">
                      {order.suborders.map((s) => (
                        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 truncate text-[12.5px] font-semibold text-slate-700">
                            {s.sellerName}
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            {s.tracking &&
                              (s.tracking.url ? (
                                <a
                                  href={s.tracking.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[11.5px] font-bold text-forest-700 underline"
                                >
                                  Track {s.tracking.carrier}
                                </a>
                              ) : (
                                <span className="text-[11.5px] text-slate-500">
                                  {s.tracking.carrier} · {s.tracking.number}
                                </span>
                              ))}
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                                SUBORDER_TONE[s.status] || "bg-slate-200 text-slate-600"
                              }`}
                            >
                              {s.statusLabel}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {order.timeline?.length > 0 && (
                  <details className="mt-2 text-[11.5px] text-slate-500">
                    <summary className="cursor-pointer font-bold text-slate-600">
                      Order history ({order.timeline.length})
                    </summary>
                    <ol className="mt-1.5 grid gap-1">
                      {order.timeline.map((e, i) => (
                        <li key={i} className="flex flex-wrap justify-between gap-2">
                          <span className="capitalize">
                            {e.status.replaceAll("_", " ")}
                            <span className="text-slate-400"> · {e.actorRole}</span>
                          </span>
                          <span>{new Date(e.createdAt).toLocaleString("en-IN")}</span>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13.5px] font-extrabold text-slate-900">
                    Total ₹{draftTotal.toLocaleString("en-IN")}
                  </p>

                  {editing ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => saveEdit(order)}
                        disabled={busy}
                        className={`${btnCls} bg-forest-600 text-white hover:bg-forest-700`}
                      >
                        {busy ? <Loader2 size={13} className="animate-spin" /> : <Package size={13} />}
                        Save changes
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className={`${btnCls} border border-slate-200 text-slate-600 hover:border-slate-400`}
                      >
                        <X size={13} /> Discard
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      {order.canEdit && (
                        <button
                          type="button"
                          onClick={() => startEdit(order)}
                          className={`${btnCls} border border-slate-200 text-slate-700 hover:border-forest-300 hover:text-forest-800`}
                        >
                          <Pencil size={13} /> Edit order
                        </button>
                      )}
                      {order.canCancel &&
                        (confirmId === order.id ? (
                          <button
                            type="button"
                            onClick={() => cancelOrder(order)}
                            disabled={busy}
                            className={`${btnCls} bg-red-600 text-white hover:bg-red-700`}
                          >
                            {busy ? <Loader2 size={13} className="animate-spin" /> : <Ban size={13} />}
                            Confirm cancel
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmId(order.id)}
                            className={`${btnCls} border border-slate-200 text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-600`}
                          >
                            <Ban size={13} /> Cancel order
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                {/* Tracking: the order's position in the Clisus → seller flow. */}
                {order.status !== "cancelled" && (
                  <ol className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-3">
                    {TRACK_STEPS.map((step, i) => {
                      const idx = TRACK_STEPS.findIndex((s) => s.key === order.status);
                      const done = idx >= 0 && i <= idx;
                      return (
                        <li key={step.key} className="flex min-w-0 flex-1 items-center gap-1.5 last:flex-none">
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                              done ? "bg-forest-600 text-white" : "bg-slate-100 text-slate-400"
                            }`}
                          >
                            {done ? <Check size={11} /> : i + 1}
                          </span>
                          <span
                            className={`truncate text-[11px] font-bold ${
                              done ? "text-forest-800" : "text-slate-400"
                            }`}
                          >
                            {step.label}
                          </span>
                          {i < TRACK_STEPS.length - 1 && (
                            <span
                              className={`h-0.5 w-3 shrink-0 rounded ${
                                i < idx ? "bg-forest-500" : "bg-slate-200"
                              }`}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
