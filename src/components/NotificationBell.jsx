import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Bell, BellRing, BellOff, CheckCheck, Settings2, X } from "lucide-react";
import { useAuth } from "../auth.jsx";
import { useNotifications } from "../notifications.jsx";
import { notificationMeta, timeAgo } from "./notificationMeta.js";

/*
 * Header bell for every signed-in role. The unread badge and the list are fed
 * by the notification context (Socket.IO + database); this component only
 * renders and forwards clicks. Opening it does not mark anything read — each
 * row is marked when it is opened, like a mailbox.
 */
export default function NotificationBell({ onOpenAll, onOpenNotification }) {
  const { company } = useAuth();
  const {
    items, unreadCount, loading, error, connected, refresh, markRead, markAllRead, remove,
    soundOn, updatePrefs, enableSound, audioBlocked,
  } = useNotifications();
  const [open, setOpen] = useState(false);
  const [soundBusy, setSoundBusy] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    // A notification click can navigate; never leave the panel floating over
    // the page it navigated to.
    const onHash = () => setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("hashchange", onHash);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("hashchange", onHash);
    };
  }, [open]);

  if (!company) return null;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) refresh();
  };

  // The quick chime switch edits the account preference. Turning it on has to
  // SAVE `sound: true` as well as unlock audio (this click is the gesture
  // browsers require) — playing a test chime alone left the preference off, so
  // the icon kept showing "off" and live alerts stayed silent.
  const toggleSound = async () => {
    if (soundBusy) return;
    setSoundBusy(true);
    try {
      if (soundOn) await updatePrefs({ sound: false });
      else await enableSound();
    } catch {
      /* the context reverts the optimistic value and surfaces the error */
    } finally {
      setSoundBusy(false);
    }
  };

  const pick = (n) => {
    setOpen(false);
    if (!n.read) markRead(n.id);
    onOpenNotification?.(n);
  };

  const label = unreadCount
    ? `${unreadCount} unread notification${unreadCount === 1 ? "" : "s"}`
    : "Notifications";

  return (
    <div ref={ref} className="relative">
      <button
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        title={label}
        className={`relative flex h-10 w-10 items-center justify-center rounded-xl border transition ${
          unreadCount
            ? "border-amber-300 bg-amber-50 text-amber-600 hover:bg-amber-100"
            : "border-slate-200 bg-white text-slate-500 hover:border-slate-300"
        }`}
      >
        <Bell size={17} />
        {unreadCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-white shadow">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
        {!connected && company && (
          <span
            aria-hidden="true"
            className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-slate-300"
            title="Reconnecting…"
          />
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            role="menu"
            className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lift"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <p className="text-[11.5px] font-black uppercase tracking-[0.14em] text-slate-400">
                Notifications
              </p>
              <div className="flex items-center gap-2.5">
                {/* Quick chime switch — the account's saved preference, with a
                    first-gesture unlock so the browser allows audio. */}
                <button
                  onClick={toggleSound}
                  disabled={soundBusy}
                  aria-pressed={soundOn}
                  aria-label={soundOn ? "Notification sound on — click to mute" : "Notification sound off — click to turn on"}
                  title={soundOn ? "Sound on — click to mute" : "Sound off — click to turn on"}
                  className={`flex h-7 items-center gap-1 rounded-md border px-1.5 transition disabled:opacity-60 ${
                    soundOn
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      : "border-slate-200 bg-white text-slate-400 hover:bg-slate-50 hover:text-slate-600"
                  }`}
                >
                  {soundOn ? <BellRing size={13} /> : <BellOff size={13} />}
                  <span className="text-[9.5px] font-black uppercase tracking-[0.08em]">
                    {soundOn ? "On" : "Off"}
                  </span>
                </button>
                {unreadCount > 0 && (
                  <button
                    onClick={() => markAllRead()}
                    className="flex items-center gap-1 text-[11.5px] font-bold text-forest-700 transition hover:text-forest-800"
                  >
                    <CheckCheck size={13} /> Mark all read
                  </button>
                )}
              </div>
            </div>
            {audioBlocked && soundOn && (
              <div className="border-b border-amber-100 bg-amber-50 px-4 py-2">
                <p className="text-[11.5px] font-semibold text-amber-800">Your browser blocked the chime.</p>
                <button
                  onClick={() => enableSound()}
                  className="mt-1 text-[11.5px] font-bold text-amber-900 underline underline-offset-2"
                >
                  Allow sound
                </button>
              </div>
            )}

            <div className="max-h-[380px] overflow-y-auto">
              {loading && items.length === 0 && (
                <p className="px-4 py-8 text-center text-[13px] text-slate-400">Loading…</p>
              )}
              {error && items.length === 0 && (
                <div className="px-4 py-6 text-center">
                  <p className="text-[12.5px] text-rose-600">Couldn’t load notifications</p>
                  <button
                    onClick={() => refresh()}
                    className="mt-2 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-600 hover:bg-slate-50"
                  >
                    Retry
                  </button>
                </div>
              )}
              {!loading && !error && items.length === 0 && (
                <p className="px-4 py-8 text-center text-[13px] text-slate-400">
                  Nothing here yet — you’re all caught up.
                </p>
              )}

              {items.slice(0, 10).map((n) => {
                const meta = notificationMeta(n.type);
                const Icon = meta.Icon;
                return (
                  <div
                    key={n.id}
                    className={`group flex gap-3 border-b border-slate-50 px-4 py-3 last:border-0 ${
                      n.read ? "" : "bg-forest-50/50"
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${meta.tone}`}
                    >
                      <Icon size={15} />
                    </span>
                    <button
                      onClick={() => pick(n)}
                      className="min-w-0 flex-1 text-left"
                      aria-label={`Open notification: ${n.title}`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                          {meta.label}
                        </span>
                        {!n.read && <span className="h-1.5 w-1.5 rounded-full bg-forest-500" />}
                        <span className="ml-auto shrink-0 text-[10.5px] text-slate-400">
                          {timeAgo(n.createdAt)}
                        </span>
                      </div>
                      <p className="truncate text-[13px] font-bold text-slate-800">{n.title}</p>
                      {n.body && <p className="line-clamp-2 text-[12px] text-slate-500">{n.body}</p>}
                    </button>
                    <button
                      onClick={() => remove(n.id)}
                      aria-label={`Dismiss notification: ${n.title}`}
                      title="Dismiss"
                      className="h-7 w-7 shrink-0 self-center rounded-md text-slate-300 transition hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X size={14} className="mx-auto" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-stretch border-t border-slate-100 bg-slate-50/60">
              <button
                onClick={() => {
                  setOpen(false);
                  onOpenAll?.();
                }}
                className="flex flex-1 items-center justify-center gap-1.5 px-4 py-2.5 text-[12.5px] font-bold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                View all notifications
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  window.location.hash = "#/notifications/settings";
                }}
                aria-label="Notification settings"
                title="Notification settings"
                className="flex items-center border-l border-slate-200 px-3 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <Settings2 size={14} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
