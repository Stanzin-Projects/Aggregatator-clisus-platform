import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, BadgeCheck, Camera, CheckCircle2, Loader2, Lock, Mail, ShieldCheck, Store,
  Trash2, UserRound, Volume2, VolumeX,
} from "lucide-react";
import { useAuth } from "../auth.jsx";
import { useStore } from "../store.jsx";
import { useNotifications } from "../notifications.jsx";
import { api } from "../lib/api.js";
import { SECTOR_NAMES } from "../data/ui.js";

/*
 * Self-service account settings, shared by every role: the platform admin, a
 * registered company and a buyer edit the same profile fields, change the same
 * photo and password. The session decides whose row is written — nothing here
 * sends an account id.
 */

const inputCls =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13.5px] outline-none transition focus:border-forest-400 focus:ring-3 focus:ring-forest-100";
const labelCls = "grid gap-1.5 text-[12px] font-bold text-forest-950";
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

const ROLE_LABEL = { admin: "Platform admin", company: "Company account", buyer: "Buyer account" };
const ROLE_ICON = { admin: ShieldCheck, company: Store, buyer: UserRound };

const initialForm = (c) => ({
  name: c.name || "",
  gstin: c.gstin || "",
  gstLegalName: c.gstLegalName || "",
  gstTradeName: c.gstTradeName || "",
  gstAddress: c.gstAddress || "",
  phone: c.phone || "",
  city: c.city || "",
  sector: c.sector || "",
  about: c.about || "",
});

export default function AccountSettings({ onOpenAuth }) {
  const { company, loading, saveProfile } = useAuth();

  if (loading) {
    return (
      <div className="mx-auto flex max-w-3xl items-center justify-center gap-2 px-4 py-24 text-[13px] text-slate-400">
        <Loader2 size={16} className="animate-spin" /> Loading your account…
      </div>
    );
  }

  if (!company) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-forest-50 text-forest-600">
          <UserRound size={26} />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold text-slate-900">Account settings</h1>
        <p className="mt-2 text-[14px] text-slate-500">
          Sign in to change your profile photo or password.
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

  const RoleIcon = ROLE_ICON[company.role] || UserRound;
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:py-14">
      <p className="text-[11.5px] font-black uppercase tracking-[0.16em] text-forest-600">My account</p>
      <h1 className="mt-1 text-[clamp(26px,3.4vw,36px)] font-extrabold text-slate-900">Account settings</h1>
      <p className="mt-1 text-[14px] text-slate-500">
        Your photo, contact details and sign-in password — used everywhere you appear on Clisus.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-2 text-[12px] font-semibold text-slate-600">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1">
          <RoleIcon size={13} /> {ROLE_LABEL[company.role] || "Account"}
        </span>
        {company.verified && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-forest-50 px-2.5 py-1 text-forest-700">
            <BadgeCheck size={13} /> Verified
          </span>
        )}
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1">
          <Mail size={13} /> {company.email}
        </span>
      </div>

      <ProfileCard key={`profile-${company.id}`} company={company} saveProfile={saveProfile} />
      <PasswordCard key={`password-${company.id}`} company={company} />
      <SoundCard key={`sound-${company.id}`} />
      {company.role !== "admin" && <DeletionCard key={`deletion-${company.id}`} company={company} />}
    </div>
  );
}

function ProfileCard({ company, saveProfile }) {
  const { showToast } = useStore();
  const fileRef = useRef(null);
  const [form, setForm] = useState(() => initialForm(company));
  const [avatar, setAvatar] = useState(company.avatarUrl || null); // public path | data URL | null
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const original = useMemo(() => initialForm(company), [company]);
  const dirty = useMemo(
    () =>
      avatar !== (company.avatarUrl || null) ||
      Object.keys(original).some((k) => (form[k] || "").trim() !== (original[k] || "").trim()),
    [avatar, company.avatarUrl, form, original]
  );

  const set = (k) => (e) => {
    setSaved(false);
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };

  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    setError(null);
    setSaved(false);
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      return setError("Choose a JPG, PNG or WebP image");
    }
    if (file.size > MAX_AVATAR_BYTES) return setError("That photo is larger than 2 MB");
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read that file"));
      reader.readAsDataURL(file);
    }).catch((err) => {
      setError(err.message);
      return null;
    });
    if (dataUrl) setAvatar(dataUrl);
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const updated = await saveProfile({ ...form, avatar });
      // Adopt the stored path, so the form is clean again (and a second click
      // does not re-upload the same photo).
      setAvatar(updated?.avatarUrl || null);
      setSaved(true);
      showToast("Profile updated");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const initials = (form.name || company.email).trim().slice(0, 1).toUpperCase();

  return (
    <form onSubmit={save} className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <h2 className="text-[15px] font-extrabold text-forest-950">Profile</h2>
      <p className="mt-0.5 text-[12px] text-muted">
        Shown on your {company.role === "company" ? "listings and enquiries" : "account and enquiries"}.
      </p>
      {company.role === "company" && (
        <p className="mt-2 text-[12px] font-semibold text-amber-800">
          Changing GST registration details resets GST verification and company approval.
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-4">
        <div className="relative">
          {avatar ? (
            <img
              src={avatar}
              alt=""
              className="h-20 w-20 rounded-2xl border border-slate-200 object-cover"
            />
          ) : (
            <span className="flex h-20 w-20 items-center justify-center rounded-2xl bg-slate-950 text-2xl font-extrabold text-white">
              {initials}
            </span>
          )}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label="Change profile photo"
            className="absolute -bottom-2 -right-2 flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-forest-700 shadow-card transition hover:bg-forest-50"
          >
            <Camera size={15} />
          </button>
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="rounded-xl border border-slate-200 px-3.5 py-2 text-[12.5px] font-bold text-forest-950 transition hover:border-forest-200 hover:bg-forest-50"
            >
              {avatar ? "Change photo" : "Upload photo"}
            </button>
            {avatar && (
              <button
                type="button"
                onClick={() => { setAvatar(null); setSaved(false); setError(null); }}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-bold text-slate-500 transition hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 size={14} /> Remove
              </button>
            )}
          </div>
          <p className="mt-1.5 text-[11.5px] text-muted">JPG, PNG or WebP · max 2 MB · square works best</p>
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={pickPhoto} className="hidden" />
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className={labelCls}>
          Name
          <input className={inputCls} value={form.name} onChange={set("name")} maxLength={120} required />
        </label>
        {company.role === "company" && (
          <>
            <label className={labelCls}>
              GSTIN
              <input className={inputCls} value={form.gstin} onChange={set("gstin")} maxLength={15} />
            </label>
            <label className={labelCls}>
              Legal business name
              <input className={inputCls} value={form.gstLegalName} onChange={set("gstLegalName")} maxLength={200} />
            </label>
            <label className={labelCls}>
              Trade name
              <input className={inputCls} value={form.gstTradeName} onChange={set("gstTradeName")} maxLength={200} />
            </label>
            <label className={`${labelCls} sm:col-span-2`}>
              Registered business address
              <textarea className={`${inputCls} min-h-[72px] resize-y`} value={form.gstAddress} onChange={set("gstAddress")} maxLength={1000} />
            </label>
          </>
        )}
        <label className={labelCls}>
          Phone
          <input className={inputCls} value={form.phone} onChange={set("phone")} maxLength={32} placeholder="+91 98XXXXXX21" />
        </label>
        <label className={labelCls}>
          City
          <input className={inputCls} value={form.city} onChange={set("city")} maxLength={80} />
        </label>
        <label className={labelCls}>
          Sector
          <select className={inputCls} value={form.sector} onChange={set("sector")}>
            <option value="">Not specified</option>
            {SECTOR_NAMES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className={`${labelCls} sm:col-span-2`}>
          About
          <textarea
            className={`${inputCls} min-h-[92px] resize-y`}
            value={form.about}
            onChange={set("about")}
            maxLength={1000}
            placeholder="A line or two about you or your business"
          />
        </label>
        <label className={labelCls}>
          Email
          <input className={`${inputCls} bg-slate-50 text-slate-500`} value={company.email} readOnly />
          <span className="text-[11px] font-medium text-muted">Contact support to change your sign-in email.</span>
        </label>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-600">
          {error}
        </p>
      )}

      <div className="mt-5 flex items-center gap-3">
        <button
          type="submit"
          disabled={busy || !dirty}
          className="inline-flex items-center gap-2 rounded-xl bg-forest-600 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-forest-700 disabled:opacity-40"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
          {busy ? "Saving…" : "Save changes"}
        </button>
        {saved && !dirty && <span className="text-[12.5px] font-semibold text-forest-700">Saved</span>}
      </div>
    </form>
  );
}

function PasswordCard({ company }) {
  const { showToast } = useStore();
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);
  // A Google-created account has no password its owner knows — it sets one
  // instead of confirming it, and the server accepts the live session as proof.
  const mustProve = company.hasPassword !== false;

  const set = (k) => (e) => {
    setError(null);
    setDone(false);
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (form.next !== form.confirm) return setError("The new passwords do not match");
    setBusy(true);
    try {
      await api.changePassword(form.current, form.next);
      setForm({ current: "", next: "", confirm: "" });
      setDone(true);
      showToast("Password changed — other devices were signed out");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-600">
          <Lock size={16} />
        </span>
        <div>
          <h2 className="text-[15px] font-extrabold text-forest-950">
            {mustProve ? "Change password" : "Set a password"}
          </h2>
          <p className="mt-0.5 text-[12px] text-muted">
            {mustProve
              ? "At least 10 characters with upper case, lower case and a digit. Other devices are signed out."
              : "You sign in with Google. Set a password to also sign in with your email."}
          </p>
        </div>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {mustProve && (
          <label className={`${labelCls} sm:col-span-2`}>
            Current password
            <input
              type="password"
              className={inputCls}
              value={form.current}
              onChange={set("current")}
              autoComplete="current-password"
              required
            />
          </label>
        )}
        <label className={labelCls}>
          New password
          <input
            type="password"
            className={inputCls}
            value={form.next}
            onChange={set("next")}
            autoComplete="new-password"
            minLength={10}
            required
          />
        </label>
        <label className={labelCls}>
          Confirm new password
          <input
            type="password"
            className={inputCls}
            value={form.confirm}
            onChange={set("confirm")}
            autoComplete="new-password"
            minLength={10}
            required
          />
        </label>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-600">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="mt-4 rounded-xl bg-forest-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-forest-700">
          Password updated. Use it the next time you sign in.
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-slate-950 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
      >
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Lock size={15} />}
        {busy ? "Updating…" : mustProve ? "Update password" : "Set password"}
      </button>
    </form>
  );
}

/*
 * The chime switch for EVERY role — admin, company and buyer. The choice is
 * stored on the account (not the device), and the server honours it for browser
 * push too, so muting here means live alerts and system notifications arrive
 * silently everywhere.
 */
function SoundCard() {
  const { prefs, updatePrefs, testSound, soundOn, audioBlocked } = useNotifications();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);

  const toggle = async () => {
    if (!prefs) return;
    setBusy(true);
    setNote(null);
    try {
      if (soundOn) {
        await updatePrefs({ sound: false });
        setNote({ tone: "ok", text: "Sound muted — new alerts stay silent on every device you use." });
      } else {
        // This click is the user gesture browsers require before audio may play.
        const played = await testSound();
        await updatePrefs({ sound: true });
        setNote(
          played
            ? { tone: "ok", text: "Sound on — a short chime plays for each new alert." }
            : {
                tone: "error",
                text: "Saved, but this browser blocked playback. Allow audio for this site, then use Test sound in notification settings.",
              }
        );
      }
    } catch (err) {
      setNote({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const on = !!prefs && soundOn;

  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-forest-50 text-forest-600">
          {on ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-extrabold text-forest-950">Notification sound</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            The chime for live alerts and the sound of browser notifications. Alerts still arrive — only the sound
            is switched off.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label="Notification sound"
              onClick={toggle}
              disabled={!prefs || busy}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
                on ? "bg-forest-600" : "bg-slate-300"
              }`}
            >
              <span
                className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                  on ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
            <span className="text-[12.5px] font-semibold text-slate-600">{prefs ? (on ? "Sound on" : "Muted") : "Loading…"}</span>
            <a
              href="#/notifications/settings"
              className="text-[12px] font-bold text-forest-700 underline-offset-2 hover:underline"
            >
              Sound, pushes and quiet hours
            </a>
          </div>
          {audioBlocked && on && (
            <p className="mt-2 text-[11.5px] font-semibold text-amber-800">
              This browser blocked audio — interact with the page, then test the sound in notification settings.
            </p>
          )}
          {note && (
            <p
              role="status"
              className={`mt-2 text-[11.5px] font-semibold ${note.tone === "ok" ? "text-forest-700" : "text-red-600"}`}
            >
              {note.text}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

/*
 * Account deletion for companies and buyers. This screen only files a request:
 * the admin decides and answers by email, and only an approval deletes the
 * account. The admin account itself has no way to request this.
 */
function DeletionCard({ company }) {
  const { showToast } = useStore();
  const [request, setRequest] = useState(undefined); // undefined = still loading
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      .accountDeletionRequest()
      .then((d) => alive && setRequest(d.request || null))
      .catch((e) => {
        if (!alive) return;
        setRequest(null);
        setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, []);

  const send = async () => {
    setBusy("send");
    setError(null);
    try {
      const d = await api.requestAccountDeletion(reason.trim());
      setRequest(d.request);
      setReason("");
      setConfirming(false);
      showToast("Deletion request sent — the Clisus admin will email you the decision");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const withdraw = async () => {
    setBusy("withdraw");
    setError(null);
    try {
      await api.cancelAccountDeletion();
      setRequest(null);
      showToast("Deletion request withdrawn — your account stays active");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };

  const pending = request?.status === "pending";
  const declined = request?.status === "rejected";
  const loading = request === undefined;

  return (
    <section className="mt-5 rounded-2xl border border-red-200 bg-white p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600">
          <AlertTriangle size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-extrabold text-forest-950">Delete account</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            Deletion must be approved by the Clisus admin. They will email you at {company.email} to confirm whether
            the account can be deleted — nothing is removed until then.
          </p>

          {loading ? (
            <p className="mt-3 flex items-center gap-2 text-[12.5px] text-slate-400">
              <Loader2 size={14} className="animate-spin" /> Checking your request…
            </p>
          ) : pending ? (
            <div className="mt-3 rounded-xl bg-amber-50 px-3.5 py-3">
              <p className="text-[12.5px] font-bold text-amber-900">Waiting for the admin's decision</p>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-amber-800">
                Requested {new Date(request.createdAt).toLocaleString("en-IN")}
                {request.reason ? ` · “${request.reason}”` : ""}. The answer is emailed to you.
              </p>
              <button
                type="button"
                onClick={withdraw}
                disabled={busy === "withdraw"}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-[12px] font-bold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
              >
                {busy === "withdraw" ? <Loader2 size={13} className="animate-spin" /> : null}
                Withdraw request
              </button>
            </div>
          ) : (
            <>
              {declined && (
                <div className="mt-3 rounded-xl bg-slate-100 px-3.5 py-3">
                  <p className="text-[12.5px] font-bold text-slate-800">Last request was not approved</p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-600">
                    {request.adminNote || "The admin declined the request — your account stays active."}
                  </p>
                </div>
              )}

              <label className="mt-3 grid gap-1.5 text-[12px] font-bold text-forest-950">
                Why do you want to leave? (optional)
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  placeholder="A line for the admin — e.g. the business closed"
                  className={`${inputCls} min-h-[72px] resize-y`}
                />
              </label>

              {confirming ? (
                <div className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3">
                  <p className="text-[12.5px] font-semibold text-red-800">
                    Send this request? The admin reviews it and emails you the decision. Your account, listings and
                    orders are removed only if it is approved.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={send}
                      disabled={busy === "send"}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 text-[12px] font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
                    >
                      {busy === "send" ? <Loader2 size={13} className="animate-spin" /> : null}
                      Send deletion request
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(false)}
                      className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-[12px] font-bold text-slate-600 transition hover:bg-slate-50"
                    >
                      Keep my account
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-xl border border-red-200 px-3.5 py-2 text-[12.5px] font-bold text-red-600 transition hover:bg-red-50"
                >
                  <Trash2 size={14} /> Request account deletion
                </button>
              )}
            </>
          )}

          {error && (
            <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-600">
              {error}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
