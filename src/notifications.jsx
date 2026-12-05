import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { io } from "socket.io-client";
import { api } from "./lib/api.js";
import { useAuth } from "./auth.jsx";
import NotificationToasts, { LIFETIME_MS } from "./components/NotificationToasts.jsx";

/*
 * Notification context — the single client-side source of truth for the bell,
 * the notification centre, the chime and browser push.
 *
 * Live events arrive over Socket.IO, but the DATABASE is authoritative: every
 * (re)connect refetches page 1 and the unread count, so anything that happened
 * while the socket was down still shows up. Mutations are optimistic and
 * reconciled against the server's response.
 *
 * Sound rules (spec §9):
 *  - only a LIVE event may chime; history loaded from the database never does,
 *  - the per-account `sound` preference must be on,
 *  - the server marks an event `silent` when the category is muted or the user
 *    is inside quiet hours,
 *  - exactly one tab chimes (a localStorage heartbeat elects a leader),
 *  - bursts are coalesced into one chime, and blocked audio is reported once
 *    instead of being retried repeatedly.
 */

const NotificationContext = createContext(null);

/* ----------------------------- sound engine -------------------------------- */

let audioCtx = null;

function getAudioCtx() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audioCtx = audioCtx || new AC();
    return audioCtx;
  } catch {
    return null;
  }
}

/** Must be called from a user gesture (toggle, test button) to unlock audio. */
export async function unlockAudio() {
  const ctx = getAudioCtx();
  if (!ctx) return false;
  try {
    if (ctx.state !== "running") await ctx.resume();
    return ctx.state === "running";
  } catch {
    return false;
  }
}

/**
 * Two-tone chime synthesized with the Web Audio API — an original sound, no
 * audio asset, a few hundred bytes of code. Returns false when the browser is
 * still blocking playback, so the UI can ask for a gesture.
 */
export function playBell() {
  const ctx = getAudioCtx();
  if (!ctx) return false;
  if (ctx.state !== "running") {
    // Never loop-retry: one resume attempt, then report the block.
    ctx.resume().catch(() => {});
    return false;
  }
  try {
    const t0 = ctx.currentTime;
    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = t0 + i * 0.15;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.6);
    });
    return true;
  } catch {
    return false;
  }
}

/* --------------------------- cross-tab leader ------------------------------- */
// Every open tab receives the same socket event. Only the leader chimes, so a
// user with three tabs hears one sound, not three.
const LEADER_KEY = "clisus:sound-leader";
const LEADER_TTL_MS = 8000;
const TAB_ID = Math.random().toString(36).slice(2);

function soundLeader() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(LEADER_KEY) || "null");
    const fresh = raw && Date.now() - Number(raw.ts || 0) < LEADER_TTL_MS;
    if (fresh && raw.id !== TAB_ID) return false;
    window.localStorage.setItem(LEADER_KEY, JSON.stringify({ id: TAB_ID, ts: Date.now() }));
    return true;
  } catch {
    // Storage unavailable (private mode): behave as a single tab.
    return true;
  }
}

/* -------------------------------- push helpers ------------------------------ */

const SW_URL = "/sw.js";

function urlBase64ToUint8Array(base64) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const pushSupported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

async function swRegistration() {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  } catch {
    return null;
  }
}

/* --------------------------------- context ---------------------------------- */

const PAGE = 20;

// Decisions about the account itself — the session row has changed, so the
// shell must re-read it (the seller hub unlocks the moment one arrives).
const ACCOUNT_TYPES = new Set(["company_approved", "account_alert"]);

export function NotificationProvider({ children }) {
  const { company, refreshSession } = useAuth();
  const userId = company?.id || null;

  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [connected, setConnected] = useState(false);
  // Bumped on every live event so the notification centre can refetch the
  // page it is currently showing.
  const [version, setVersion] = useState(0);

  // Preferences (per account, stored server-side) + audio/push state.
  const [prefs, setPrefs] = useState(null);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsError, setPrefsError] = useState(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [pushState, setPushState] = useState({
    enabled: false, // a subscription exists for this browser
    permission: typeof Notification !== "undefined" ? Notification.permission : "unsupported",
    busy: false,
    error: null,
  });
  const [toasts, setToasts] = useState([]);

  const prevUnread = useRef(null);
  const aliveRef = useRef(true);
  const hasConnected = useRef(false);
  const lastChime = useRef(0);
  // Ids this tab just mutated: the server echoes the change back to every
  // connection, and applying it twice would double-count the badge. The echo
  // still updates other tabs, which don't hold those ids.
  const selfRead = useRef(new Set());
  const selfRemoved = useRef(new Set());
  const remember = (ref, key) => {
    ref.current.add(key);
    setTimeout(() => ref.current.delete(key), 5000);
  };

  const soundOn = prefs ? prefs.sound !== false : false;
  // Read inside the socket handler without re-subscribing the socket when the
  // preference loads or changes.
  const soundOnRef = useRef(false);
  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Keep the sound leadership alive while this tab is open.
  useEffect(() => {
    const beat = setInterval(() => {
      soundLeader();
    }, 4000);
    return () => clearInterval(beat);
  }, []);

  /* ------------------------------ toasts ---------------------------------- */
  const dismissToast = useCallback((id) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((n) => {
    setToasts((list) => (list.some((t) => t.id === n.id) ? list : [...list, n].slice(-3)));
    setTimeout(() => {
      if (aliveRef.current) setToasts((list) => list.filter((t) => t.id !== n.id));
    }, LIFETIME_MS);
  }, []);

  /* ---------------------------- read/unread ------------------------------- */
  const applyUnread = useCallback((n) => {
    const next = Math.max(0, Number(n) || 0);
    // A refetch never chimes: only a live event may (spec §9). This is what
    // keeps a reconnect or a page load silent.
    prevUnread.current = next;
    setUnreadCount(next);
  }, []);

  // Functional count updates (live events) keep the chime baseline in step.
  const dispatchUnread = useCallback((next) => {
    setUnreadCount((u) => {
      const value = Math.max(0, typeof next === "function" ? next(u) : next);
      prevUnread.current = value;
      return value;
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const d = await api.notifications({ filter: "all", offset: 0, limit: PAGE });
      if (!aliveRef.current) return;
      setItems(d.items || []);
      setTotal(d.total || 0);
      setHasMore(!!d.hasMore);
      applyUnread(d.unreadCount);
      setError(null);
    } catch (e) {
      if (aliveRef.current) setError(e.message);
    } finally {
      if (aliveRef.current) setLoading(false);
    }
  }, [userId, applyUnread]);

  /* --------------------------- preferences -------------------------------- */
  const loadPrefs = useCallback(async () => {
    if (!userId) return;
    setPrefsLoading(true);
    try {
      const d = await api.notificationPrefs();
      if (!aliveRef.current) return;
      setPrefs(d.prefs);
      setPrefsError(null);
    } catch (e) {
      if (aliveRef.current) setPrefsError(e.message);
    } finally {
      if (aliveRef.current) setPrefsLoading(false);
    }
  }, [userId]);

  // Optimistic save, reconciled with the server's stored values.
  const updatePrefs = useCallback(
    async (patch) => {
      if (!userId) return null;
      const before = prefs;
      setPrefs((p) => ({ ...(p || {}), ...patch }));
      try {
        const d = await api.saveNotificationPrefs(patch);
        setPrefs(d.prefs);
        setPrefsError(null);
        return d.prefs;
      } catch (e) {
        setPrefs(before || null);
        setPrefsError(e.message);
        throw e;
      }
    },
    [userId, prefs]
  );

  /** Explicit gesture: unlock audio, remember sound=on, play one chime. */
  const enableSound = useCallback(async () => {
    const unlocked = await unlockAudio();
    setAudioBlocked(!unlocked);
    if (userId) await updatePrefs({ sound: true }).catch(() => {});
    if (unlocked) playBell();
    return unlocked;
  }, [userId, updatePrefs]);

  /** Test Sound: requires a gesture, which this click is. */
  const testSound = useCallback(async () => {
    const unlocked = await unlockAudio();
    setAudioBlocked(!unlocked);
    if (!unlocked) return false;
    return playBell();
  }, []);

  /* ------------------------------ push ------------------------------------ */
  const refreshPushState = useCallback(async () => {
    if (!pushSupported()) {
      setPushState((s) => ({ ...s, enabled: false, permission: "unsupported" }));
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration(SW_URL);
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      setPushState((s) => ({
        ...s,
        enabled: !!sub,
        permission: Notification.permission,
      }));
    } catch {
      setPushState((s) => ({ ...s, enabled: false }));
    }
  }, []);

  useEffect(() => {
    refreshPushState();
  }, [refreshPushState]);

  const enablePush = useCallback(async () => {
    setPushState((s) => ({ ...s, busy: true, error: null }));
    try {
      if (!pushSupported()) throw new Error("This browser does not support notifications");
      // Permission is requested only here — never on page load.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error(
          permission === "denied"
            ? "Notifications are blocked for this site — allow them in your browser settings"
            : "Notification permission was not granted"
        );
      }
      const cfg = await api.pushPublicKey();
      if (!cfg.enabled || !cfg.publicKey) throw new Error("Browser notifications are not configured on the server");
      const reg = await swRegistration();
      if (!reg) throw new Error("The service worker could not be registered");
      await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub =
        existing ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.publicKey),
        }));
      const d = await api.pushSubscribe(sub.toJSON());
      if (d?.prefs) setPrefs(d.prefs);
      setPushState({ enabled: true, permission, busy: false, error: null });
      return true;
    } catch (e) {
      setPushState((s) => ({ ...s, busy: false, error: e.message }));
      return false;
    }
  }, []);

  const disablePush = useCallback(async () => {
    setPushState((s) => ({ ...s, busy: true, error: null }));
    try {
      const reg = await navigator.serviceWorker.getRegistration(SW_URL);
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        const endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
        await api.pushUnsubscribe(endpoint).catch(() => {});
      }
      if (userId) await updatePrefs({ push: false }).catch(() => {});
      setPushState({ enabled: false, permission: Notification.permission, busy: false, error: null });
      return true;
    } catch (e) {
      setPushState((s) => ({ ...s, busy: false, error: e.message }));
      return false;
    }
  }, [userId, updatePrefs]);

  const testPush = useCallback(async () => {
    try {
      const d = await api.pushTest();
      if (d.disabled) return { ok: false, message: "Browser notifications are not configured on the server" };
      if (!d.total) return { ok: false, message: "No device is subscribed yet" };
      return { ok: d.sent > 0, message: d.sent > 0 ? "Test sent — check your system notifications" : "The push service rejected the test" };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }, []);

  // Signing out on this browser must stop this device from receiving the
  // previous account's pushes. The subscription is dropped locally only; the
  // server prunes the dead row on its next delivery attempt.
  const dropLocalPush = useCallback(async () => {
    if (!pushSupported()) return;
    try {
      const reg = await navigator.serviceWorker.getRegistration(SW_URL);
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) await sub.unsubscribe().catch(() => {});
    } catch {
      /* nothing to clean up */
    }
  }, []);

  /* ------------------------- initial load per account --------------------- */
  useEffect(() => {
    hasConnected.current = false;
    setItems([]);
    setTotal(0);
    setHasMore(false);
    setUnreadCount(0);
    prevUnread.current = null;
    setError(null);
    setToasts([]);
    setPrefs(null);
    if (!userId) {
      dropLocalPush();
      setPushState((s) => ({ ...s, enabled: false }));
      return;
    }
    refresh();
    loadPrefs();
    refreshPushState();
  }, [userId, refresh, loadPrefs, refreshPushState, dropLocalPush]);

  /* ------------------------------- socket -------------------------------- */
  useEffect(() => {
    if (!userId) return;
    const socket = io({ withCredentials: true, transports: ["websocket", "polling"] });

    socket.on("connect", () => {
      setConnected(true);
      // First connect: the mount effect already fetched. Every later connect
      // (reconnect, tab wake-up) reconciles missed notifications.
      if (hasConnected.current) refresh();
      hasConnected.current = true;
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setConnected(false));

    socket.on("notification:new", (n) => {
      if (!n?.id) return;
      setItems((prev) => (prev.some((x) => x.id === n.id) ? prev : [n, ...prev].slice(0, PAGE)));
      setTotal((t) => t + 1);
      setVersion((v) => v + 1);
      if (n.read) return;
      dispatchUnread((u) => u + 1);
      pushToast(n);
      // One chime per burst, only for the leader tab, only when the account
      // has sound on and the server did not flag the event as silent.
      const nowMs = Date.now();
      if (soundOnRef.current && n.silent !== true && soundLeader() && nowMs - lastChime.current > 1200) {
        lastChime.current = nowMs;
        const played = playBell();
        if (!played) setAudioBlocked(true);
      }
    });

    socket.on("notification:read", ({ id, readAt } = {}) => {
      if (!id || selfRead.current.has(id)) return;
      setItems((prev) =>
        prev.map((x) => (x.id === id && !x.read ? { ...x, read: true, readAt: readAt ?? Date.now() } : x))
      );
      dispatchUnread((u) => Math.max(0, u - 1));
    });

    socket.on("notification:read-all", ({ readAt } = {}) => {
      setItems((prev) => prev.map((x) => (x.read ? x : { ...x, read: true, readAt: readAt ?? Date.now() })));
      setUnreadCount(0);
      prevUnread.current = 0;
    });

    socket.on("notification:removed", ({ id } = {}) => {
      if (!id || selfRemoved.current.has(id)) return;
      setItems((prev) => prev.filter((x) => x.id !== id));
      setTotal((t) => Math.max(0, t - 1));
      setVersion((v) => v + 1);
    });

    socket.on("notification:cleared", () => {
      setItems([]);
      setTotal(0);
      setUnreadCount(0);
      setHasMore(false);
      prevUnread.current = 0;
      setVersion((v) => v + 1);
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [userId, refresh, dispatchUnread, pushToast]);

  // Account-level decisions can arrive over the socket, a reconnect refetch or
  // the slow poll — all three land in `items`, so one effect covers them. Each
  // decision is synced once, however it was delivered.
  const accountSynced = useRef(new Set());
  useEffect(() => {
    const decision = items.find((n) => ACCOUNT_TYPES.has(n.type) && !accountSynced.current.has(n.id));
    if (!decision) return;
    accountSynced.current.add(decision.id);
    refreshSession();
  }, [items, refreshSession]);

  // Safety net: if the socket cannot connect at all, poll slowly so the badge
  // still converges (the bell never depends solely on the socket).
  useEffect(() => {
    if (!userId || connected) return;
    const t = setInterval(() => refresh(), 60_000);
    return () => clearInterval(t);
  }, [userId, connected, refresh]);

  const loadMore = useCallback(async () => {
    if (!userId || loading) return;
    try {
      const d = await api.notifications({ filter: "all", offset: items.length, limit: PAGE });
      if (!aliveRef.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...(d.items || []).filter((x) => !seen.has(x.id))];
      });
      setTotal(d.total || 0);
      setHasMore(!!d.hasMore);
      applyUnread(d.unreadCount);
    } catch (e) {
      setError(e.message);
    }
  }, [userId, loading, items.length, applyUnread]);

  const markRead = useCallback(
    async (nid) => {
      const target = items.find((x) => x.id === nid);
      if (!target || target.read) return;
      remember(selfRead, nid);
      setItems((prev) => prev.map((x) => (x.id === nid ? { ...x, read: true, readAt: Date.now() } : x)));
      setUnreadCount((u) => Math.max(0, u - 1));
      try {
        const d = await api.notificationRead(nid);
        setUnreadCount(d.unreadCount);
        prevUnread.current = d.unreadCount;
      } catch {
        refresh(); // server refused (e.g. deleted) → resync
      }
    },
    [items, refresh]
  );

  const markAllRead = useCallback(async () => {
    setItems((prev) => prev.map((x) => (x.read ? x : { ...x, read: true, readAt: Date.now() })));
    setUnreadCount(0);
    prevUnread.current = 0;
    try {
      await api.notificationsReadAll();
    } catch {
      refresh();
    }
  }, [refresh]);

  const remove = useCallback(
    async (nid) => {
      const target = items.find((x) => x.id === nid);
      remember(selfRemoved, nid);
      setItems((prev) => prev.filter((x) => x.id !== nid));
      setTotal((t) => Math.max(0, t - 1));
      if (target && !target.read) setUnreadCount((u) => Math.max(0, u - 1));
      try {
        await api.notificationDelete(nid);
      } catch {
        refresh();
      }
    },
    [items, refresh]
  );

  // Opening a toast behaves like opening the row in the bell.
  const openToast = useCallback(
    (n) => {
      dismissToast(n.id);
      if (!n.read) markRead(n.id);
      const target = n.meta && typeof n.meta.url === "string" ? n.meta.url : "#/notifications";
      window.location.hash = target;
    },
    [dismissToast, markRead]
  );

  const value = useMemo(
    () => ({
      items,
      unreadCount,
      total,
      hasMore,
      loading,
      error,
      connected,
      version,
      refresh,
      loadMore,
      markRead,
      markAllRead,
      remove,
      // preferences & delivery controls
      prefs,
      prefsLoading,
      prefsError,
      updatePrefs,
      soundOn,
      audioBlocked,
      enableSound,
      testSound,
      pushSupported: pushSupported(),
      pushState,
      enablePush,
      disablePush,
      testPush,
    }),
    [
      items, unreadCount, total, hasMore, loading, error, connected, version, refresh, loadMore,
      markRead, markAllRead, remove, prefs, prefsLoading, prefsError, updatePrefs, soundOn,
      audioBlocked, enableSound, testSound, pushState, enablePush, disablePush, testPush,
    ]
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
      <NotificationToasts toasts={toasts} onDismiss={dismissToast} onOpen={openToast} />
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error("useNotifications must be used inside NotificationProvider");
  return ctx;
}
