import { useEffect, useState } from "react";
import { BellRing, BellOff, CheckCircle2, Loader2, MonitorSmartphone, Moon, Volume2, VolumeX } from "lucide-react";
import { useAuth } from "../auth.jsx";
import { useNotifications } from "../notifications.jsx";

/*
 * Notification settings (every role). Preferences live in the database, so the
 * chime and push choices follow the account to any device; this screen only
 * edits them.
 *
 * Sound cannot start until the browser sees a user gesture — "Test sound" and
 * the sound switch are that gesture, and a blocked state is explained instead
 * of being retried forever.
 */

const toHHMM = (minutes) => {
  if (minutes == null) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

const toMinutes = (value) => {
  if (!value) return null;
  const [h, m] = value.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
};

const CATEGORIES = [
  { key: "orders", label: "Order updates", hint: "Placement, confirmation, dispatch, delivery, cancellation" },
  { key: "products", label: "Product review", hint: "Approvals, rejections and price decisions" },
  { key: "payments", label: "Payments & settlements", hint: "Payment success/failure and settlement updates" },
  { key: "company", label: "Company account", hint: "Verification decisions and account alerts" },
  { key: "enquiries", label: "Enquiries & quotations", hint: "RFQs, buyer enquiries and quote responses" },
];

function Toggle({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
        checked ? "bg-forest-600" : "bg-slate-300"
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
}

function Row({ icon: Icon, title, hint, children }) {
  return (
    <div className="flex items-start gap-3 border-b border-slate-100 px-4 py-4 last:border-0 sm:px-5">
      {Icon && (
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
          <Icon size={15} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-bold text-slate-900">{title}</p>
        {hint && <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500">{hint}</p>}
        {children}
      </div>
    </div>
  );
}

export default function NotificationSettings({ onOpenAuth }) {
  const { company, loading: authLoading } = useAuth();
  const {
    prefs, prefsLoading, prefsError, updatePrefs, soundOn, audioBlocked, testSound,
    pushSupported, pushState, enablePush, disablePush, testPush,
  } = useNotifications();

  const [busy, setBusy] = useState(null); // key currently saving
  const [notice, setNotice] = useState(null);
  const [quietDraft, setQuietDraft] = useState({ start: "", end: "" });

  useEffect(() => {
    setQuietDraft({ start: toHHMM(prefs?.quietStart), end: toHHMM(prefs?.quietEnd) });
  }, [prefs?.quietStart, prefs?.quietEnd]);

  const save = async (patch, key) => {
    setBusy(key);
    setNotice(null);
    try {
      await updatePrefs(patch);
    } catch (e) {
      setNotice({ tone: "error", text: e.message });
    } finally {
      setBusy(null);
    }
  };

  if (authLoading) {
    return (
      <div className="mx-auto flex max-w-3xl items-center justify-center gap-2 px-4 py-24 text-[13px] text-slate-400">
        <Loader2 size={16} className="animate-spin" /> Loading…
      </div>
    );
  }

  if (!company) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-forest-50 text-forest-600">
          <BellRing size={26} />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold text-slate-900">Notification settings</h1>
        <p className="mt-2 text-[14px] text-slate-500">Sign in to choose how Clisus alerts you.</p>
        <button
          onClick={() => onOpenAuth?.("login")}
          className="mt-5 rounded-xl bg-forest-600 px-5 py-2.5 text-[13.5px] font-bold text-white transition hover:bg-forest-700"
        >
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:py-14">
      <p className="text-[11.5px] font-black uppercase tracking-[0.16em] text-forest-600">Notifications</p>
      <h1 className="mt-1 text-[clamp(26px,3.4vw,36px)] font-extrabold text-slate-900">Notification settings</h1>
      <p className="mt-1 text-[14px] text-slate-500">
        Saved to your account, so they apply on every device you sign in from.
      </p>
      <a
        href="#/notifications"
        className="mt-3 inline-block text-[12.5px] font-bold text-forest-700 underline-offset-2 hover:underline"
      >
        ← Back to notifications
      </a>

      {(prefsError || notice) && (
        <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-rose-600">
          {notice?.text || prefsError}
        </p>
      )}

      {prefsLoading && !prefs ? (
        <div className="mt-6 flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-10 text-[13px] text-slate-400">
          <Loader2 size={15} className="animate-spin" /> Loading your preferences…
        </div>
      ) : !prefs ? (
        <p className="mt-6 rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-[13px] text-slate-500">
          Preferences could not be loaded. Refresh to try again.
        </p>
      ) : (
        <>
          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
              <h2 className="text-[15px] font-extrabold text-forest-950">Delivery</h2>
              <p className="mt-0.5 text-[12px] text-slate-500">
                Notifications are always stored — these switches decide how they reach you.
              </p>
            </div>

            <Row icon={BellRing} title="In-app notifications" hint="Live bell updates and pop-up toasts while you use Clisus.">
              <div className="mt-2">
                <Toggle
                  label="In-app notifications"
                  checked={prefs.inApp}
                  disabled={busy === "inApp"}
                  onChange={(v) => save({ inApp: v }, "inApp")}
                />
              </div>
            </Row>

            <Row
              icon={soundOn ? Volume2 : VolumeX}
              title="Notification sound"
              hint="A short chime when a new notification arrives. Only new events chime — history stays silent."
            >
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Toggle
                  label="Notification sound"
                  checked={soundOn}
                  disabled={busy === "sound"}
                  onChange={async (v) => {
                    if (v) {
                      // The click itself unlocks audio, so the chime can play
                      // later without another gesture.
                      const ok = await testSound();
                      await save({ sound: true }, "sound");
                      if (!ok) {
                        setNotice({
                          tone: "error",
                          text: "Sound is on, but the browser blocked playback. Allow audio for this site, then press Test sound.",
                        });
                      }
                    } else {
                      await save({ sound: false }, "sound");
                    }
                  }}
                />
                <button
                  onClick={async () => {
                    const ok = await testSound();
                    setNotice(
                      ok
                        ? { tone: "ok", text: "Played the notification sound." }
                        : { tone: "error", text: "The browser blocked sound. Allow audio for this site and try again." }
                    );
                  }}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-600 transition hover:bg-slate-50"
                >
                  Test sound
                </button>
                {audioBlocked && (
                  <span className="rounded-lg bg-amber-50 px-2 py-1 text-[11.5px] font-semibold text-amber-800">
                    Audio blocked by the browser — interact with the page first
                  </span>
                )}
              </div>
            </Row>

            <Row
              icon={MonitorSmartphone}
              title="Browser notifications"
              hint="System notifications when Clisus is in the background or closed. Your browser and operating system choose their own sound — the in-app chime is separate."
            >
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Toggle
                  label="Browser notifications"
                  checked={pushState.enabled}
                  disabled={pushState.busy || !pushSupported}
                  onChange={(v) => (v ? enablePush() : disablePush())}
                />
                {!pushSupported && (
                  <span className="text-[11.5px] font-semibold text-slate-500">
                    Not supported in this browser
                  </span>
                )}
                {pushState.enabled && pushState.permission === "granted" && (
                  <button
                    onClick={async () => {
                      const r = await testPush();
                      setNotice({ tone: r.ok ? "ok" : "error", text: r.message });
                    }}
                    className="rounded-xl border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-600 transition hover:bg-slate-50"
                  >
                    Send test notification
                  </button>
                )}
                {pushState.permission === "denied" && (
                  <span className="text-[11.5px] font-semibold text-rose-600">
                    Blocked in browser settings
                  </span>
                )}
              </div>
              {pushState.error && (
                <p className="mt-2 text-[11.5px] font-semibold text-rose-600">{pushState.error}</p>
              )}
            </Row>
          </section>

          <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
              <h2 className="text-[15px] font-extrabold text-forest-950">What you're notified about</h2>
              <p className="mt-0.5 text-[12px] text-slate-500">
                Turning a category off only stops the alert — the notification is still saved in your centre.
              </p>
            </div>
            {CATEGORIES.map(({ key, label, hint }) => (
              <Row key={key} title={label} hint={hint}>
                <div className="mt-2">
                  <Toggle
                    label={label}
                    checked={prefs[key] !== false}
                    disabled={busy === key}
                    onChange={(v) => save({ [key]: v }, key)}
                  />
                </div>
              </Row>
            ))}
          </section>

          <section className="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
              <h2 className="flex items-center gap-1.5 text-[15px] font-extrabold text-forest-950">
                <Moon size={15} className="text-slate-400" /> Quiet hours
              </h2>
              <p className="mt-0.5 text-[12px] text-slate-500">
                No chime and no browser push during this window. The bell still updates.
              </p>
            </div>
            <Row title="Do not disturb" hint="Times use the server's clock (IST). A window may wrap past midnight.">
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Toggle
                  label="Quiet hours"
                  checked={prefs.quietStart != null && prefs.quietEnd != null}
                  disabled={busy === "quiet"}
                  onChange={async (v) => {
                    if (!v) await save({ quietStart: null, quietEnd: null }, "quiet");
                    else await save({ quietStart: 22 * 60, quietEnd: 7 * 60 }, "quiet");
                  }}
                />
                <label className="grid gap-1 text-[11.5px] font-bold text-slate-600">
                  From
                  <input
                    type="time"
                    value={quietDraft.start}
                    onChange={(e) => setQuietDraft((d) => ({ ...d, start: e.target.value }))}
                    onBlur={() => {
                      const next = toMinutes(quietDraft.start);
                      if (next == null) return setQuietDraft({ start: toHHMM(prefs.quietStart), end: toHHMM(prefs.quietEnd) });
                      if (prefs.quietEnd == null) return;
                      save({ quietStart: next, quietEnd: prefs.quietEnd }, "quiet");
                    }}
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-[12.5px] font-semibold text-slate-700"
                  />
                </label>
                <label className="grid gap-1 text-[11.5px] font-bold text-slate-600">
                  To
                  <input
                    type="time"
                    value={quietDraft.end}
                    onChange={(e) => setQuietDraft((d) => ({ ...d, end: e.target.value }))}
                    onBlur={() => {
                      const next = toMinutes(quietDraft.end);
                      if (next == null) return setQuietDraft({ start: toHHMM(prefs.quietStart), end: toHHMM(prefs.quietEnd) });
                      if (prefs.quietStart == null) return;
                      save({ quietEnd: next, quietStart: prefs.quietStart }, "quiet");
                    }}
                    className="rounded-lg border border-slate-200 px-2 py-1.5 text-[12.5px] font-semibold text-slate-700"
                  />
                </label>
              </div>
              {notice?.tone === "ok" && (
                <p className="mt-2 flex items-center gap-1 text-[11.5px] font-semibold text-forest-700">
                  <CheckCircle2 size={12} /> {notice.text}
                </p>
              )}
            </Row>
          </section>
        </>
      )}
    </div>
  );
}
