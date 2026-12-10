import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { GoogleLogin, GoogleOAuthProvider } from "@react-oauth/google";
import {
  Building2, CheckCircle2, Eye, EyeOff, Factory, KeyRound, Lock, Mail, MapPin,
  Phone, ShieldCheck, ShoppingCart, Sparkles, User, X, XCircle,
} from "lucide-react";
import { useAuth } from "../auth.jsx";
import { useStore } from "../store.jsx";
import { api } from "../lib/api.js";
import { SECTOR_NAMES } from "../data/ui.js";

function pwScore(pw) {
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return Math.min(s, 4); // 0..4
}
const STRENGTH = [
  { label: "Too weak", color: "bg-red-400", text: "text-red-500" },
  { label: "Weak", color: "bg-orange-400", text: "text-orange-500" },
  { label: "Fair", color: "bg-amber-400", text: "text-amber-500" },
  { label: "Strong", color: "bg-eco-400", text: "text-eco-600" },
  { label: "Excellent", color: "bg-eco-500", text: "text-eco-700" },
];

const inputCls =
  "w-full rounded-xl border border-slate-200 py-2 pl-10 pr-3 text-[13.5px] outline-none transition focus:border-slate-400 focus:ring-4 focus:ring-slate-100";
const labelCls = "grid gap-1.5 text-[12px] font-bold text-slate-900";

export default function AuthModal({ open, onClose, onSuccess, reason = null, initialMode = "login" }) {
  const { login, loginWithOtp, googleSignIn, register, otpEnabled } = useAuth();
  const { showToast } = useStore();
  // "login" = buyer sign-in · "register" = buyer sign-up · "seller" = company
  // registration (GST, listing products). Callers pass "register" for the
  // seller CTAs (Become a Seller), so it maps straight to "seller".
  const modeFrom = (m) => (m === "register" ? "seller" : "login");
  const [mode, setMode] = useState(modeFrom(initialMode));
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({});
  const [otp, setOtp] = useState(null); // { challengeId, maskedEmail } while awaiting the emailed code
  const [resendIn, setResendIn] = useState(0); // resend cooldown, seconds remaining

  useEffect(() => {
    if (open) {
      setMode(modeFrom(initialMode));
      setError(null);
      setForm({});
      setShowPw(false);
      setOtp(null);
      setResendIn(0);
    }
  }, [open, initialMode]);

  // 1s ticker while a resend cooldown is running
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const startChallenge = (d) => {
    // Short-lived flow state only: the challenge id is NOT a session token.
    setOtp({ challengeId: d.challengeId, maskedEmail: d.maskedEmail });
    setResendIn(Math.ceil((d.resendAfter ?? 60000) / 1000));
    setForm((f) => ({ ...f, code: "" }));
  };

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Every successful sign-in path ends here: tell the shell a session now
  // exists (it opens the company's own admin) before closing the modal.
  const done = () => {
    onSuccess?.();
    onClose();
  };

  // GST registration certificate — read as a data URL, same transport the
  // product-photo upload uses. The server re-validates type, size and magic bytes.
  const onGstFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(f.type)) {
      return setError("GST certificate must be a PDF, JPG, PNG or WebP file");
    }
    if (f.size > 4 * 1024 * 1024) return setError("GST certificate must be smaller than 4 MB");
    const data = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.readAsDataURL(f);
    });
    if (!data) return setError("Could not read that file — please try again");
    setError(null);
    setForm((fm) => ({ ...fm, gstCertificate: { name: f.name, type: f.type, data } }));
  };
  const score = useMemo(() => pwScore(form.password || ""), [form.password]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") {
        const d = await login(form.email, form.password);
        if (d.requiresOtp) {
          if (!d.challengeId) throw new Error("Could not start verification — try again");
          startChallenge(d);
          return;
        }
        showToast(`Welcome back, ${form.email.split("@")[0]}!`);
      } else if (mode === "register") {
        // Buyer sign-up: name + email + password only — no GST, no seller
        // details (those belong to company registration).
        const d = await register({ name: form.name, email: form.email, password: form.password, kind: "buyer" });
        if (d?.requiresOtp) {
          if (!d.challengeId) throw new Error("Could not start verification — try again");
          startChallenge(d);
          return;
        }
        showToast(`Welcome to Clisus, ${form.name}!`);
      } else if (mode === "forgot") {
        // Generic success either way — the response never reveals whether
        // the address exists (no account enumeration).
        await api.forgotPassword(form.email);
        setMode("reset");
        setForm((f) => ({ ...f, code: "", newPassword: "" }));
        setError(null);
        showToast("If that address has an account, a 6-digit reset code is on its way");
        return;
      } else if (mode === "reset") {
        await api.resetPassword(form.email, String(form.code || "").trim(), form.newPassword);
        showToast("Password updated — sign in with your new password");
        setMode("login");
        setForm((f) => ({ email: f.email }));
        setError(null);
        return;
      } else {
        if (!form.gstCertificate) return setError("GST certificate is required to register a company");
        const d = await register({
          name: form.name, email: form.email, password: form.password,
          gstin: form.gstin, gstLegalName: form.gstLegalName, gstTradeName: form.gstTradeName,
          gstAddress: form.gstAddress, phone: form.phone, city: form.city, sector: form.sector, about: form.about,
          gstCertificate: form.gstCertificate,
        });
        if (d?.requiresOtp) {
          // No session yet — registration must confirm the emailed code first.
          if (!d.challengeId) throw new Error("Could not start verification — try again");
          startChallenge(d);
          return;
        }
        showToast(`Registration submitted — the admin will review and accept ${form.name} before products can be listed`);
      }
      done();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitOtp = async (e) => {
    e.preventDefault();
    if (busy || !otp) return;
    setBusy(true);
    setError(null);
    try {
      // Server-side verification is the ONLY thing that grants access.
      await loginWithOtp(otp.challengeId, String(form.code || "").trim());        showToast(
          mode === "seller"
            ? "Email verified — your company account is awaiting admin approval"
            : mode === "register"
              ? "Email verified — your account is active!"
              : "Verified — welcome back!"
        );
      done();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const resendCode = async () => {
    if (busy || resendIn > 0 || !otp) return;
    setBusy(true);
    setError(null);
    try {
      const d = await api.resendOtp(otp.challengeId);
      // The old challenge is void server-side — adopt the new one.
      setOtp({ challengeId: d.challengeId, maskedEmail: d.maskedEmail });
      setResendIn(Math.ceil((d.resendAfter ?? 60000) / 1000));
      setForm((f) => ({ ...f, code: "" }));
      showToast("New code sent — check your inbox");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const doGoogle = async (credential) => {
    // The account type only applies when Google creates a brand-new account:
    // buyer sign-up view → buyer, company view → company; sign-in needs none.
    const kind = mode === "register" ? "buyer" : mode === "seller" ? "company" : undefined;
    await googleSignIn(credential, kind);
    showToast("Signed in with Google");
    done();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 18 }}
            transition={{ duration: 0.22 }}
            onClick={(e) => e.stopPropagation()}
            className="no-scrollbar relative max-h-[100dvh] w-full max-w-md overflow-y-auto rounded-none bg-white p-4 shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:rounded-3xl sm:p-5 lg:max-w-lg"
          >
            <button onClick={onClose} aria-label="Close" className="absolute right-4 top-4 rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-forest-950">
              <X size={18} />
            </button>

            {/* mode switch — buyers get Sign In / Sign Up; company
                registration keeps its own labels. Hidden on the dedicated
                forgot/reset screens, which carry their own back links. */}
            {(mode === "forgot" || mode === "reset") ? null : (
            <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
              {(mode === "seller" ? ["login", "seller"] : ["login", "register"]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setMode(m); setError(null); setOtp(null); setResendIn(0); }}
                  className={`rounded-xl py-2 text-[13px] font-bold transition ${
                    mode === m ? "bg-white text-slate-950 shadow-card" : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {m === "login" ? "Sign In" : m === "seller" ? "Register Company" : "Sign Up"}
                </button>
              ))}
            </div>
            )}

            {/* back to the buyer flow from company registration */}
            {mode === "seller" && (
              <button
                type="button"
                onClick={() => { setMode("register"); setError(null); }}
                className="-mt-2 mb-3 text-center text-[12px] font-semibold text-slate-500 transition hover:text-forest-700"
              >
                Just here to buy? Create a buyer account instead
              </button>
            )}

            {/* checkout gate — shown only when the cart sent the buyer here */}
            {reason === "checkout" && !otp && (
              <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-forest-200 bg-forest-50/70 p-3.5">
                <ShoppingCart size={16} className="mt-0.5 shrink-0 text-forest-600" />
                <p className="text-[12.5px] leading-relaxed text-forest-950">
                  <b>Register if you want to buy.</b> Create your free account (or sign in) to complete this order —
                  browsing the catalogue, prices and seller details stays open to everyone.
                </p>
              </div>
            )}

            {otp ? (
              <motion.form
                key="otp"
                initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18 }}
                onSubmit={submitOtp}
                className="grid gap-3"
              >
                <h3 className="text-xl font-extrabold tracking-tight text-slate-950">Verify your email</h3>
                <p className="-mt-2 text-[12.5px] leading-relaxed text-muted">
                  We sent a 6-digit verification code to{" "}
                  <b className="font-bold text-slate-700">{otp.maskedEmail}</b>. Enter it below to finish signing in —
                  the code expires in 5 minutes.
                </p>
                <label className={labelCls}>
                  Verification code
                  <div className="relative">
                    <KeyRound size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      required autoFocus inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code"
                      maxLength={6} value={form.code || ""}
                      onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                      placeholder="123456"
                      className={`${inputCls} text-center text-[17px] font-bold tracking-[0.45em]`}
                    />
                  </div>
                </label>
                <ErrorNote error={error} />
                <button type="submit" disabled={busy || String(form.code || "").length !== 6} className="mt-1 w-full rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60">
                  {busy ? "Verifying…" : mode === "register" ? "Verify & activate account" : "Verify & Sign In"}
                </button>
                <div className="flex items-center justify-between text-[12px] font-semibold">
                  <button type="button" disabled={busy || resendIn > 0} onClick={resendCode} className="text-forest-700 transition hover:text-forest-900 disabled:opacity-50">
                    {resendIn > 0 ? `Resend code (${resendIn}s)` : "Resend code"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => { setOtp(null); setError(null); setResendIn(0); if (mode === "register") setMode("login"); }} className="text-slate-500 transition hover:text-slate-800 disabled:opacity-50">
                    Back to Login
                  </button>
                </div>
              </motion.form>
            ) : mode === "forgot" ? (
              <motion.form
                key="forgot"
                initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.18 }}
                onSubmit={submit}
                className="grid gap-3"
              >
                <h3 className="text-xl font-extrabold tracking-tight text-slate-950">Forgot your password?</h3>
                <p className="-mt-2 text-[12.5px] leading-relaxed text-muted">
                  Enter the email on your account and we&apos;ll email a 6-digit code to reset it.
                </p>
                <label className={labelCls}>
                  Business email
                  <div className="relative">
                    <Mail size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input required type="email" autoComplete="email" value={form.email || ""} onChange={set("email")} placeholder="you@company.com" className={inputCls} />
                  </div>
                </label>
                <ErrorNote error={error} />
                <button type="submit" disabled={busy} className="mt-1 w-full rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60">
                  {busy ? "Sending code…" : "Send reset code"}
                </button>
                <button type="button" disabled={busy} onClick={() => { setMode("login"); setError(null); }} className="text-center text-[12px] font-semibold text-slate-500 transition hover:text-slate-800 disabled:opacity-50">
                  Back to Sign In
                </button>
              </motion.form>
            ) : mode === "reset" ? (
              <motion.form
                key="reset"
                initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.18 }}
                onSubmit={submit}
                className="grid gap-3"
              >
                <h3 className="text-xl font-extrabold tracking-tight text-slate-950">Set a new password</h3>
                <p className="-mt-2 text-[12.5px] leading-relaxed text-muted">
                  Enter the 6-digit code we emailed to <b className="font-bold text-slate-700">{form.email}</b> and choose a new password.
                </p>
                <label className={labelCls}>
                  Verification code
                  <div className="relative">
                    <KeyRound size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input required autoFocus inputMode="numeric" pattern="[0-9]*" autoComplete="one-time-code"
                      maxLength={6} value={form.code || ""}
                      onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                      placeholder="123456"
                      className={`${inputCls} text-center text-[17px] font-bold tracking-[0.45em]`}
                    />
                  </div>
                </label>
                <label className={labelCls}>
                  New password *
                  <div className="relative">
                    <Lock size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input required type={showPw ? "text" : "password"} autoComplete="new-password" minLength={10}
                      value={form.newPassword || ""} onChange={set("newPassword")}
                      placeholder="Min 10 chars, upper + lower + digit" className={`${inputCls} pr-10`} />
                    <button type="button" onClick={() => setShowPw((v) => !v)} aria-label="Toggle password visibility" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-forest-900">
                      {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </label>
                <ErrorNote error={error} />
                <button type="submit" disabled={busy} className="mt-1 w-full rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60">
                  {busy ? "Updating…" : "Reset password"}
                </button>
                <div className="flex items-center justify-between text-[12px] font-semibold">
                  <button type="button" disabled={busy} onClick={() => { setMode("forgot"); setError(null); }} className="text-forest-700 transition hover:text-forest-900 disabled:opacity-50">
                    Resend code
                  </button>
                  <button type="button" disabled={busy} onClick={() => { setMode("login"); setError(null); }} className="text-slate-500 transition hover:text-slate-800 disabled:opacity-50">
                    Back to Sign In
                  </button>
                </div>
              </motion.form>
            ) : mode === "login" ? (
              <motion.form
                key="login"
                initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.18 }}
                onSubmit={submit}
                className="grid gap-3"
                >
                  <h3 className="text-xl font-extrabold tracking-tight text-slate-950">Sign in to your account</h3>
                  <p className="-mt-2 flex items-center gap-1.5 text-[12.5px] text-muted">
                    <ShieldCheck size={13} className="text-forest-500" /> Buyers & sellers — one secure account
                  </p>
                  <label className={labelCls}>
                    Business email
                    <div className="relative">
                      <Mail size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input required type="email" autoComplete="email" value={form.email || ""} onChange={set("email")} placeholder="you@company.com" className={inputCls} />
                    </div>
                  </label>
                  <label className={labelCls}>
                    Password
                    <div className="relative">
                      <Lock size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input required type={showPw ? "text" : "password"} autoComplete="current-password" value={form.password || ""} onChange={set("password")} placeholder="••••••••••" className={`${inputCls} pr-10`} />
                      <button type="button" onClick={() => setShowPw((v) => !v)} aria-label="Toggle password visibility" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-forest-900">
                        {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </label>
                  <div className="-mt-1 flex justify-end">
                    <button type="button" onClick={() => { setMode("forgot"); setError(null); setForm({}); }} className="text-[12px] font-bold text-forest-700 transition hover:text-forest-900">
                      Forgot password?
                    </button>
                  </div>
                  <ErrorNote error={error} />
                  <button type="submit" disabled={busy} className="mt-1 w-full rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60">
                    {busy ? "Signing in…" : "Sign In"}
                  </button>
                  <p className="text-center text-[12px] text-muted">
                    New to Clisus?{" "}
                    <button type="button" onClick={() => { setMode("register"); setError(null); setForm({}); }} className="font-bold text-forest-700 transition hover:text-forest-900">
                      Create Account
                    </button>
                  </p>
                  <GoogleAuth onSuccess={doGoogle} onError={(msg) => setError(msg)} />
                </motion.form>            ) : mode === "register" ? (
              <motion.form
                key="buyer-register"
                initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.18 }}
                onSubmit={submit}
                className="grid gap-3"
                >
                <h3 className="text-xl font-extrabold tracking-tight text-slate-950">Create your account</h3>
                <p className="-mt-2 flex items-center gap-1.5 text-[12.5px] text-muted">
                  <ShoppingCart size={13} className="text-forest-500" /> Save products, track orders and check out in minutes
                </p>
                <label className={labelCls}>
                  Your name *
                  <div className="relative">
                    <User size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input required maxLength={120} value={form.name || ""} onChange={set("name")} placeholder="e.g. Priya Sharma" autoComplete="name" className={inputCls} />
                  </div>
                </label>
                <label className={labelCls}>
                  Email *
                  <div className="relative">
                    <Mail size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input required type="email" value={form.email || ""} onChange={set("email")} placeholder="you@example.com" autoComplete="email" className={inputCls} />
                  </div>
                </label>
                <label className={labelCls}>
                  Password *
                  <div className="relative">
                    <Lock size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input required type={showPw ? "text" : "password"} autoComplete="new-password" minLength={10} value={form.password || ""} onChange={set("password")} placeholder="Min 10 chars, upper + lower + digit" className={`${inputCls} pr-10`} />
                    <button type="button" onClick={() => setShowPw((v) => !v)} aria-label="Toggle password visibility" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-forest-900">
                      {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {form.password ? (
                    <div>
                      <div className="flex gap-1">
                        {[0, 1, 2, 3].map((i) => (
                          <span key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i < score ? STRENGTH[score].color : "bg-slate-200"}`} />
                        ))}
                      </div>
                      <p className={`mt-1 text-[11.5px] font-semibold ${STRENGTH[score].text}`}>
                        {form.password.length < 10 ? `Keep going — ${10 - form.password.length} more characters` : STRENGTH[score].label + " password"}
                      </p>
                    </div>
                  ) : null}
                </label>
                <ErrorNote error={error} />
                <button type="submit" disabled={busy} className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60">
                  {busy ? <Sparkles size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                  {busy ? "Creating account…" : "Create Account"}
                </button>
                <GoogleAuth onSuccess={doGoogle} onError={(msg) => setError(msg)} />
                {otpEnabled !== false && (
                  <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted">
                    <ShieldCheck size={11} /> We&apos;ll email a one-time code to verify your account before the first sign-in
                  </p>
                )}
                {/* the seller path stays out of the buyer flow — and out of
                    checkout entirely, where only sign in / sign up show */}
                {reason !== "checkout" && (
                  <p className="pt-1 text-center text-[12px] text-muted">
                    Want to list products?{" "}
                    <button type="button" onClick={() => { setMode("seller"); setError(null); }} className="font-bold text-forest-700 transition hover:text-forest-900">
                      Register your company
                    </button>
                  </p>
                )}
              </motion.form>
            ) : (
              <motion.form
                key="register"
                initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.18 }}
                onSubmit={submit}
                className="grid gap-3"
                >
                <h3 className="text-xl font-extrabold tracking-tight text-slate-950">Register your company</h3>
                  {/* tagline hidden on phones — every pixel counts toward
                      showing the whole form without scrolling */}
                  <p className="-mt-2 hidden items-center gap-1.5 text-[12.5px] text-muted sm:flex">
                    <Factory size={13} className="text-forest-500" /> List products &amp; sell to buyers across 140 countries
                  </p>

                  <label className={labelCls}>
                    Company name *
                    <div className="relative">
                      <Building2 size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input required maxLength={120} value={form.name || ""} onChange={set("name")} placeholder="e.g. GreenVolt Industries Pvt. Ltd." className={inputCls} />
                    </div>
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className={labelCls}>
                      Business email *
                      <div className="relative">
                        <Mail size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input required type="email" autoComplete="email" value={form.email || ""} onChange={set("email")} placeholder="you@company.com" className={inputCls} />
                      </div>
                    </label>
                    <label className={labelCls}>
                      GSTIN (optional)
                      <input maxLength={15} value={form.gstin || ""} onChange={set("gstin")} placeholder="27ABCDE1234F1Z5" className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13.5px] outline-none transition focus:border-slate-400 focus:ring-4 focus:ring-slate-100" />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className={labelCls}>
                      Legal business name
                      <input maxLength={200} value={form.gstLegalName || ""} onChange={set("gstLegalName")} placeholder="As registered with GST" className={inputCls} />
                    </label>
                    <label className={labelCls}>
                      Trade name (optional)
                      <input maxLength={200} value={form.gstTradeName || ""} onChange={set("gstTradeName")} placeholder="If different" className={inputCls} />
                    </label>
                  </div>
                  <label className={labelCls}>
                    Registered business address (optional)
                    <textarea maxLength={1000} value={form.gstAddress || ""} onChange={set("gstAddress")} className={`${inputCls} min-h-[68px] resize-y`} />
                  </label>
                  {/* min-w-0: without it this grid item's min-content width (the
                      nowrap placeholder text) is ~524px and blows the form out
                      horizontally on phones — the label can then shrink and
                      the span truncates as designed. */}
                  <div className={`${labelCls} min-w-0`}>
                    GST certificate *
                    <label className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-slate-300 px-3.5 py-3 text-[13px] text-slate-500 transition hover:border-forest-400 hover:text-forest-700">
                      <ShieldCheck size={16} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate">
                        {form.gstCertificate ? form.gstCertificate.name : "Upload GST registration certificate (PDF, JPG, PNG or WebP — max 4 MB)"}
                      </span>
                      {form.gstCertificate && (
                        <button
                          type="button"
                          onClick={(e) => { e.preventDefault(); setForm((f) => ({ ...f, gstCertificate: null })); }}
                          aria-label="Remove GST certificate"
                          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                        >
                          <X size={14} />
                        </button>
                      )}
                      {/* not `required`: the handler clears the DOM input after reading
                          the file, so HTML5 validation would block every submit — the
                          server enforces presence (and we pre-check below). */}
                      <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={onGstFile} />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className={labelCls}>
                      Phone
                      <div className="relative">
                        <Phone size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input maxLength={20} value={form.phone || ""} onChange={set("phone")} placeholder="+91 98XXXXXX21" className={inputCls} />
                      </div>
                    </label>
                    <label className={labelCls}>
                      City
                      <div className="relative">
                        <MapPin size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input maxLength={80} value={form.city || ""} onChange={set("city")} placeholder="Pune" className={inputCls} />
                      </div>
                    </label>
                  </div>
                  {/* sector + password share a row on ≥sm — one less vertical
                      row means the whole register form fits the viewport. */}
                  <div className="grid grid-cols-2 gap-3">
                    <label className={labelCls}>
                      Your sector
                      <select value={form.sector || ""} onChange={set("sector")} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13.5px] outline-none transition focus:border-slate-400 focus:ring-4 focus:ring-slate-100">
                        <option value="">Select a sector…</option>
                        {SECTOR_NAMES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                    <label className={labelCls}>
                      Password *
                      <div className="relative">
                        <Lock size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input required type={showPw ? "text" : "password"} autoComplete="new-password" minLength={10} value={form.password || ""} onChange={set("password")} placeholder="Min 10 chars, upper + lower + digit" className={`${inputCls} pr-10`} />
                        <button type="button" onClick={() => setShowPw((v) => !v)} aria-label="Toggle password visibility" className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-forest-900">
                          {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                      {form.password ? (
                        <div>
                          <div className="flex gap-1">
                            {[0, 1, 2, 3].map((i) => (
                              <div key={i} className={`h-1.5 flex-1 rounded-full transition-colors ${i < score ? STRENGTH[score].color : "bg-slate-200"}`} />
                            ))}
                          </div>
                          <p className={`mt-1 text-[11.5px] font-semibold ${STRENGTH[score].text}`}>
                            {form.password.length < 10 ? `Keep going — ${10 - form.password.length} more characters` : STRENGTH[score].label + " password"}
                          </p>
                        </div>
                      ) : null}
                    </label>
                  </div>

                  <ErrorNote error={error} />
                  <button type="submit" disabled={busy} className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99] disabled:opacity-60">
                    {busy ? <Sparkles size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                    {busy ? "Creating account…" : "Create Company Account"}
                  </button>
                  <GoogleAuth onSuccess={doGoogle} onError={(msg) => setError(msg)} />
                  {otpEnabled !== false && (
                    <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted">
                      <ShieldCheck size={11} /> We&apos;ll email a one-time code to verify your account before the first sign-in
                    </p>
                  )}
                  <p className="flex items-center justify-center gap-1.5 text-center text-[11px] text-muted">
                    <Factory size={11} /> New companies are reviewed by our admin — listing opens once your registration is accepted
                  </p>
                  <p className="hidden items-center justify-center gap-1.5 text-center text-[11px] text-muted sm:flex">
                    <Lock size={11} /> Passwords are hashed (scrypt) &amp; never stored in plain text
                  </p>
                </motion.form>
              )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ErrorNote({ error }) {
  if (!error) return null;
  return (
    <motion.div
      initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
      className="flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-[12.5px] font-medium text-red-600"
    >
      {error.toLowerCase().includes("locked") || error.toLowerCase().includes("incorrect")
        ? <XCircle size={15} className="mt-0.5 shrink-0" />
        : <XCircle size={15} className="mt-0.5 shrink-0" />}
      {error}
    </motion.div>
  );
}

function GoogleG() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.1h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.8c2.2-2 3.7-5 3.7-8.5z" />
      <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.8c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.9-5l-3.9 3c2 3.9 6 6.5 10.8 6.5z" />
      <path fill="#FBBC05" d="M5.1 14.3c-.3-.7-.4-1.5-.4-2.3s.2-1.6.4-2.3l-3.9-3C.4 8.4 0 10.1 0 12s.4 3.6 1.2 5.3l3.9-3z" />
      <path fill="#EA4335" d="M12 4.7c2.3 0 3.8 1 4.7 1.8l3.4-3.3C17.9 1.2 15.2 0 12 0 7.2 0 3.2 2.6 1.2 6.7l3.9 3c1-2.9 3.7-5 6.9-5z" />
    </svg>
  );
}

// Sign in / sign up with Google via @react-oauth/google. The OAuth client id
// is served by the server config endpoint (GOOGLE_CLIENT_ID in the server
// .env), so the provider mounts only once it's known; without one we show the
// setup guidance below. Both flows post the returned ID token to
// /api/auth/google — which signs the account in, or creates it on first use.
function GoogleAuth({ onSuccess, onError }) {
  const [clientId, setClientId] = useState(undefined); // undefined = loading, null = not configured

  useEffect(() => {
    let alive = true;
    api
      .googleConfig()
      .then((d) => alive && setClientId(d.clientId || null))
      .catch(() => alive && setClientId(null));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="grid gap-2.5 pt-1">
      <div className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
        <span className="h-px flex-1 bg-slate-200" /> or <span className="h-px flex-1 bg-slate-200" />
      </div>
      {clientId ? (
        <div className="flex justify-center">
          <GoogleOAuthProvider clientId={clientId}>
            <GoogleLogin
              onSuccess={(r) =>
                r.credential ? onSuccess(r.credential) : onError("Google sign-in returned no credential — try again")
              }
              onError={() => onError("Google sign-in failed — try again or sign in with your password")}
              theme="outline"
              size="large"
              text="continue_with"
              width={300}
            />
          </GoogleOAuthProvider>
        </div>
      ) : (
        <div className="grid gap-1.5">
          <button
            type="button" disabled
            className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white py-3 text-[13.5px] font-bold text-slate-400"
          >
            <GoogleG /> Continue with Google
          </button>
          {clientId === null && (
            <p className="text-center text-[11px] text-slate-400">
              Google sign-in activates once GOOGLE_CLIENT_ID is set in the server .env
            </p>
          )}
        </div>
      )}
    </div>
  );
}
