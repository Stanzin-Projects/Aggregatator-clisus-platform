import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCheck, ChevronLeft, ChevronRight, Inbox, Loader2, RefreshCw, Settings2, Trash2 } from "lucide-react";
import { api } from "../lib/api.js";
import { useAuth } from "../auth.jsx";
import { useNotifications } from "../notifications.jsx";
import { notificationMeta, timeAgo, typesForCategory } from "./notificationMeta.js";
import { NotificationCategoryChips } from "./ui/notifications-filter.jsx";

/*
 * Full notification centre: All / Unread / Read, server-side pagination,
 * explicit loading / empty / error states. Every action goes through the
 * notification context so the header badge stays in sync.
 */

const PAGE = 10;
const FILTERS = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "read", label: "Read" },
];

export default function NotificationCenter({ onOpenNotification, onOpenAuth }) {
  const { company, loading: authLoading } = useAuth();
  const { unreadCount, version, markAllRead, markRead, remove, refresh: refreshBell } = useNotifications();

  const [filter, setFilter] = useState("all");
  const [category, setCategory] = useState("all");
  const [page, setPage] = useState(0);
  const [data, setData] = useState({ items: [], total: 0, hasMore: false });
  const [loading, setLoading] = useState(true);
  // A quiet reload keeps the list on screen; only the refresh button shows it.
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState(null);
  const [error, setError] = useState(null);
  const aliveRef = useRef(true);
  const noteTimer = useRef(null);
  // Overlapping reloads (a live event during a manual refresh) must not let an
  // older response overwrite a newer one.
  const reqId = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (noteTimer.current) clearTimeout(noteTimer.current);
    };
  }, []);

  const load = useCallback(
    // `page` overrides the page the component is on (the refresh button always
    // re-reads the newest page). `silent` reloads in the background without
    // touching either spinner.
    async ({ quiet = false, silent = false, page: pageArg } = {}) => {
      if (!company) return null;
      const target = Number.isInteger(pageArg) ? pageArg : page;
      const token = ++reqId.current;
      if (!silent) {
        if (quiet) setRefreshing(true);
        else setLoading(true);
      }
      try {
        const d = await api.notifications({
          filter,
          types: typesForCategory(category),
          offset: target * PAGE,
          limit: PAGE,
        });
        if (token !== reqId.current) return null;
        if (!aliveRef.current) return null;
        setData({ items: d.items || [], total: d.total || 0, hasMore: !!d.hasMore });
        setError(null);
        return d;
      } catch (e) {
        if (aliveRef.current && token === reqId.current) setError(e.message);
        return null;
      } finally {
        if (aliveRef.current && token === reqId.current && !silent) {
          if (quiet) setRefreshing(false);
          else setLoading(false);
        }
      }
    },
    [company, filter, category, page]
  );

  // Opening the page, or switching filter/category/page, loads with the
  // spinner — the rows on screen belong to a different query.
  useEffect(() => {
    load();
  }, [load]);

  // Live events only tell us that something changed (the database stays
  // authoritative), so they resync quietly: the list never blanks out while
  // the reader is looking at it.
  const seenVersion = useRef(version);
  useEffect(() => {
    if (version === seenVersion.current) return;
    seenVersion.current = version;
    load({ quiet: true });
  }, [version, load]);

  const changeFilter = (key) => {
    setFilter(key);
    setPage(0);
  };

  // The Refresh button: always re-read page 1 (so anything that arrived while
  // the reader was paging shows up) and resync the header bell too. Before
  // this it only refetched the visible page and left the badge stale.
  const refreshNow = useCallback(async () => {
    setError(null);
    setPage(0);
    const d = await load({ quiet: true, page: 0 });
    await refreshBell?.();
    if (!d || !aliveRef.current) return;
    setRefreshedAt(Date.now());
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => {
      if (aliveRef.current) setRefreshedAt(null);
    }, 4000);
  }, [load, refreshBell]);

  // Keep the list current without a reload: whenever the tab comes back into
  // view, and every 45s while it is visible.
  useEffect(() => {
    if (!company) return;
    const wake = () => {
      if (document.visibilityState === "visible") load({ silent: true });
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    const t = setInterval(wake, 45_000);
    return () => {
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
      clearInterval(t);
    };
  }, [company, load]);

  const changeCategory = (key) => {
    setCategory(key);
    setPage(0);
  };

  const openOne = (n) => {
    if (!n.read) markRead(n.id);
    setData((d) => ({
      ...d,
      items: d.items.map((x) => (x.id === n.id ? { ...x, read: true, readAt: Date.now() } : x)),
    }));
    onOpenNotification?.(n);
  };

  const dismiss = async (n) => {
    await remove(n.id);
    setData((d) => ({ ...d, items: d.items.filter((x) => x.id !== n.id), total: Math.max(0, d.total - 1) }));
  };

  const readAll = async () => {
    await markAllRead();
    await load({ quiet: true });
    refreshBell?.();
  };

  if (!authLoading && !company) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
        <Inbox size={36} className="mx-auto text-slate-300" />
        <h1 className="mt-4 text-2xl font-extrabold text-slate-900">Your notifications</h1>
        <p className="mt-2 text-[14px] text-slate-500">Sign in to see updates about your products, enquiries and orders.</p>
        <button
          onClick={() => onOpenAuth?.("login")}
          className="mt-5 rounded-xl bg-forest-600 px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-forest-700"
        >
          Sign in
        </button>
      </div>
    );
  }

  const pages = Math.max(1, Math.ceil(data.total / PAGE));
  const start = data.total === 0 ? 0 : page * PAGE + 1;
  const end = page * PAGE + data.items.length;

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:py-14">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11.5px] font-black uppercase tracking-[0.16em] text-forest-600">Inbox</p>
          <h1 className="mt-1 text-[clamp(26px,3.4vw,36px)] font-extrabold text-slate-900">Notifications</h1>
          <p className="mt-1 text-[14px] text-slate-500">
            {unreadCount > 0 ? `${unreadCount} unread` : "You’re all caught up"} · live updates, newest first
            {refreshedAt ? " · updated just now" : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              window.location.hash = "#/notifications/settings";
            }}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-[12.5px] font-bold text-slate-600 transition hover:bg-slate-50"
          >
            <Settings2 size={14} /> Settings
          </button>
          <button
            onClick={refreshNow}
            disabled={refreshing}
            aria-label="Refresh notifications"
            aria-busy={refreshing}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-[12.5px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
          </button>
          <button
            onClick={readAll}
            disabled={unreadCount === 0}
            className="flex h-9 items-center gap-1.5 rounded-xl bg-forest-600 px-3 text-[12.5px] font-bold text-white transition hover:bg-forest-700 disabled:opacity-40"
          >
            <CheckCheck size={14} /> Mark all read
          </button>
        </div>
      </div>

      <div className="mt-6 flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => changeFilter(f.key)}
            aria-pressed={filter === f.key}
            className={`flex-1 rounded-lg px-3 py-2 text-[13px] font-bold transition ${
              filter === f.key ? "bg-forest-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            {f.label}
            {f.key === "unread" && unreadCount > 0 && (
              <span
                className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[10.5px] ${
                  filter === f.key ? "bg-white/20" : "bg-amber-100 text-amber-700"
                }`}
              >
                {unreadCount}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="mt-2 flex items-center gap-2">
        <span className="hidden shrink-0 text-[11px] font-black uppercase tracking-[0.12em] text-slate-400 sm:block">
          Category
        </span>
        <NotificationCategoryChips value={category} onChange={changeCategory} className="flex-1" />
      </div>

      <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {loading && (
          <div className="flex items-center justify-center gap-2 px-4 py-14 text-[13px] text-slate-400">
            <Loader2 size={16} className="animate-spin" /> Loading notifications…
          </div>
        )}

        {!loading && error && (
          <div className="px-4 py-14 text-center">
            <p className="text-[13.5px] font-bold text-rose-600">Couldn’t load your notifications</p>
            <p className="mt-1 text-[12.5px] text-slate-500">{error}</p>
            <button
              onClick={() => load()}
              className="mt-4 rounded-xl border border-slate-200 px-4 py-2 text-[12.5px] font-bold text-slate-600 hover:bg-slate-50"
            >
              Try again
            </button>
          </div>
        )}

        {!loading && !error && data.items.length === 0 && (
          <div className="px-4 py-16 text-center">
            <Inbox size={30} className="mx-auto text-slate-300" />
            <p className="mt-3 text-[14px] font-bold text-slate-700">
              {filter === "unread"
                ? "No unread notifications"
                : filter === "read"
                  ? "Nothing read yet"
                  : category !== "all"
                    ? "Nothing in this category"
                    : "No notifications yet"}
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500">
              New activity on your account appears here the moment it happens.
            </p>
          </div>
        )}

        {!loading &&
          !error &&
          data.items.map((n) => {
            const meta = notificationMeta(n.type);
            const Icon = meta.Icon;
            return (
              <div
                key={n.id}
                className={`flex gap-3.5 border-b border-slate-100 px-4 py-4 last:border-0 sm:px-5 ${
                  n.read ? "" : "bg-forest-50/40"
                }`}
              >
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${meta.tone}`}>
                  <Icon size={17} />
                </span>
                <button onClick={() => openOne(n)} className="min-w-0 flex-1 text-left">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="text-[10.5px] font-black uppercase tracking-wide text-slate-400">
                      {meta.label}
                    </span>
                    {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-forest-500" />}
                    <span className="text-[11px] text-slate-400">{timeAgo(n.createdAt)}</span>
                  </div>
                  <p className="mt-0.5 text-[14px] font-bold text-slate-900">{n.title}</p>
                  {n.body && <p className="mt-0.5 text-[13px] leading-relaxed text-slate-600">{n.body}</p>}
                </button>
                <button
                  onClick={() => dismiss(n)}
                  aria-label={`Dismiss notification: ${n.title}`}
                  title="Dismiss"
                  className="h-8 w-8 shrink-0 self-center rounded-lg text-slate-300 transition hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 size={15} className="mx-auto" />
                </button>
              </div>
            );
          })}
      </div>

      {!loading && !error && data.total > 0 && (
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="text-[12.5px] text-slate-500">
            Showing {start}–{end} of {data.total}
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="flex h-9 items-center gap-1 rounded-xl border border-slate-200 px-3 text-[12.5px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <span className="text-[12.5px] font-bold text-slate-600">
              {page + 1} / {pages}
            </span>
            <button
              onClick={() => setPage((p) => (data.hasMore ? p + 1 : p))}
              disabled={!data.hasMore}
              className="flex h-9 items-center gap-1 rounded-xl border border-slate-200 px-3 text-[12.5px] font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
