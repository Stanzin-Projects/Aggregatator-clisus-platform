import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Heart,
  Loader2,
  Package,
  ShoppingBag,
  Truck,
  UserRound,
  Wallet,
} from "lucide-react";
import { api } from "../lib/api.js";
import { useAuth } from "../auth.jsx";
import { useStore } from "../store.jsx";
import { useNotifications } from "../notifications.jsx";
import { imgFallback } from "../data/ui.js";
import { timeAgo } from "./notificationMeta.js";

/*
 * Buyer dashboard — one screen for everything a buying account needs: what it
 * has spent, what is still in fulfilment, recent purchases, notifications and
 * saved products.
 *
 * Everything here comes from the APIs and stores that already exist:
 *   - GET /api/orders         (session-scoped purchase history + suborders)
 *   - the notification context (bell feed, unread count)
 *   - the store's saved-product ids resolved against the live product feed
 * No new endpoints, no aggregate query, no duplicated order state.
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

const PENDING_STATUSES = new Set(["placed", "confirmed", "shipped"]);

const inr = (n) =>
  "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });

function StatCard({ icon: Icon, label, value, hint, tone }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tone}`}>
        <Icon size={16} />
      </span>
      <p className="mt-3 text-[11px] font-black uppercase tracking-[0.12em] text-slate-400">{label}</p>
      <p className="mt-1 text-[22px] font-extrabold tracking-tight text-slate-900">{value}</p>
      {hint && <p className="mt-0.5 text-[11.5px] text-slate-500">{hint}</p>}
    </div>
  );
}

function Card({ title, caption, action, children }) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-extrabold text-forest-950">{title}</h2>
          {caption && <p className="text-[12px] text-muted">{caption}</p>}
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

const linkCls =
  "inline-flex items-center gap-1 text-[12px] font-bold text-forest-700 transition hover:text-forest-900";

export default function BuyerDashboard({ products = [], onOpenAuth }) {
  const { company, loading } = useAuth();
  const { wishlist } = useStore();
  const { items: notifications, unreadCount } = useNotifications();
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (loading || !company) return;
    let alive = true;
    api
      .orders()
      .then((res) => {
        if (!alive) return;
        setOrders(res.orders || []);
        setError(null);
      })
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [loading, company]);

  const stats = useMemo(() => {
    const list = orders || [];
    const live = list.filter((o) => o.status !== "cancelled");
    return {
      spend: live.reduce((sum, o) => sum + o.total, 0),
      pending: list.filter((o) => PENDING_STATUSES.has(o.status)).length,
      delivered: list.filter((o) => o.status === "delivered").length,
      cancelled: list.filter((o) => o.status === "cancelled").length,
    };
  }, [orders]);

  const saved = useMemo(
    () => wishlist.map((id) => products.find((p) => p.id === id)).filter(Boolean),
    [wishlist, products]
  );

  if (loading) {
    return (
      <div className="mx-auto flex max-w-5xl items-center gap-2 px-4 py-16 text-[13px] text-slate-400 sm:px-6">
        <Loader2 size={16} className="animate-spin" /> Loading your dashboard…
      </div>
    );
  }

  if (!company) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-forest-50 text-forest-600">
          <UserRound size={26} />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold text-slate-900">Your dashboard</h1>
        <p className="mt-2 text-[14px] text-slate-500">
          Sign in to see your spend, pending deliveries, notifications and saved products.
        </p>
        <button
          onClick={() => onOpenAuth?.("login")}
          className="mt-5 rounded-xl bg-forest-600 px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-forest-700"
        >
          Sign in
        </button>
      </div>
    );
  }

  const recent = (orders || []).slice(0, 3);
  const recentNotifications = notifications.slice(0, 4);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:py-14">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11.5px] font-black uppercase tracking-[0.16em] text-forest-600">Overview</p>
          <h1 className="mt-1 text-[clamp(26px,3.4vw,36px)] font-extrabold text-slate-900">
            Hello, {company.name.split(" ")[0]}
          </h1>
          <p className="mt-1 text-[14px] text-slate-500">
            Your purchases, deliveries and saved products in one place.
          </p>
        </div>
        <a
          href="#/orders"
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950 px-4 py-2.5 text-[12.5px] font-bold text-white transition hover:bg-slate-800"
        >
          <ShoppingBag size={14} /> View all orders
        </a>
      </div>

      {error && (
        <p role="alert" className="mt-6 rounded-xl bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-600">
          {error}
        </p>
      )}

      {orders === null && !error ? (
        <div className="mt-10 flex items-center gap-2 text-[13px] text-slate-400">
          <Loader2 size={16} className="animate-spin" /> Loading your purchases…
        </div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              icon={Wallet}
              label="Total spend"
              value={inr(stats.spend)}
              hint="Excludes cancelled orders"
              tone="bg-forest-50 text-forest-600"
            />
            <StatCard
              icon={Truck}
              label="In progress"
              value={stats.pending}
              hint={stats.pending === 1 ? "order being fulfilled" : "orders being fulfilled"}
              tone="bg-sky-50 text-sky-600"
            />
            <StatCard
              icon={CheckCircle2}
              label="Completed"
              value={stats.delivered}
              hint={stats.cancelled ? `${stats.cancelled} cancelled` : "delivered orders"}
              tone="bg-emerald-50 text-emerald-600"
            />
            <StatCard
              icon={Heart}
              label="Saved products"
              value={saved.length}
              hint="In your wishlist"
              tone="bg-rose-50 text-rose-500"
            />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
            <Card
              title="Recent purchases"
              caption="Your latest orders and where each one stands."
              action={
                <a href="#/orders" className={linkCls}>
                  All orders <ArrowRight size={13} />
                </a>
              }
            >
              {recent.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-[13px] text-slate-400">
                  <Package size={20} className="mx-auto mb-2" />
                  No purchases yet.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {recent.map((order) => {
                    const first = order.items[0];
                    const extra = order.items.length - 1;
                    return (
                      <li key={order.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-slate-900">
                            #{order.id.slice(0, 8).toUpperCase()}
                            <span className="ml-2 font-medium text-slate-400">
                              {new Date(order.createdAt).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                              })}
                            </span>
                          </p>
                          <p className="mt-0.5 truncate text-[12.5px] text-slate-600">
                            {first ? `${first.qty} × ${first.name}` : "Order"}
                            {extra > 0 && <span className="text-slate-400"> + {extra} more</span>}
                          </p>
                          <p className="mt-1 text-[11.5px] text-slate-400">
                            {order.suborders?.length > 0
                              ? `${order.suborders.length} seller${order.suborders.length === 1 ? "" : "s"} fulfilling`
                              : first?.sellerName || "Clisus"}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-[13px] font-extrabold text-slate-900">{inr(order.total)}</p>
                          <span
                            className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                              STATUS_TONE[order.status] || "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {STATUS_LABEL[order.status] || order.status}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <div className="grid gap-4">
              <Card
                title="Notifications"
                caption={unreadCount > 0 ? `${unreadCount} unread` : "You’re all caught up"}
                action={
                  <a href="#/notifications" className={linkCls}>
                    Open <ArrowRight size={13} />
                  </a>
                }
              >
                {recentNotifications.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-[12.5px] text-slate-400">
                    <Bell size={18} className="mx-auto mb-1.5" />
                    No notifications yet.
                  </p>
                ) : (
                  <ul className="grid gap-2.5">
                    {recentNotifications.map((n) => (
                      <li key={n.id} className="flex gap-2.5">
                        <span
                          className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                            n.read ? "bg-slate-200" : "bg-forest-500"
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-[12.5px] font-semibold text-slate-800">{n.title}</p>
                          <p className="text-[11px] text-slate-400">{timeAgo(n.createdAt)}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <Card
                title="Saved products"
                caption="Everything you have hearted."
                action={
                  saved.length > 0 ? (
                    <span className={linkCls}>
                      {saved.length} saved
                    </span>
                  ) : null
                }
              >
                {saved.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-[12.5px] text-slate-400">
                    <Heart size={18} className="mx-auto mb-1.5" />
                    Tap the heart on a product to save it here.
                  </p>
                ) : (
                  <ul className="grid gap-2.5">
                    {saved.slice(0, 4).map((product) => (
                      <li key={product.id}>
                        <a
                          href={`#/product/${encodeURIComponent(product.id)}`}
                          className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 transition hover:bg-slate-50"
                        >
                          <img
                            src={product.img}
                            onError={imgFallback}
                            alt=""
                            className="h-9 w-9 shrink-0 rounded-lg border border-slate-100 object-contain p-0.5"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-semibold text-slate-800">
                              {product.name}
                            </span>
                            <span className="block text-[11px] text-slate-400">{product.seller}</span>
                          </span>
                          <span className="shrink-0 text-[12px] font-bold text-slate-900">{product.price}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
