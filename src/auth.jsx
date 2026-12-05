import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "./lib/api.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [company, setCompany] = useState(null);
  const [otpEnabled, setOtpEnabled] = useState(null); // null until /auth/me answers
  const [loading, setLoading] = useState(true);

  // Session bootstrap. The API can blink (a restart, a proxy 502) at exactly
  // the moment a page opens; treating that single failure as "signed out"
  // showed a signed-in admin an empty, logged-out app until a manual reload.
  // Retry a couple of times before settling on the guest state.
  useEffect(() => {
    let alive = true;
    const RETRY_DELAYS = [0, 400, 1200];
    (async () => {
      for (const delay of RETRY_DELAYS) {
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (!alive) return;
        try {
          const d = await api.me();
          if (!alive) return;
          setCompany(d.company);
          if (typeof d.otpEnabled === "boolean") setOtpEnabled(d.otpEnabled);
          break;
        } catch {
          // try again; the last attempt falls through to the loading-off state
        }
      }
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Returns the raw response: {requiresOtp, challengeId, maskedEmail} — a
  // correct password only ever yields a challenge, never a session.
  const login = useCallback(async (email, password) => {
    const d = await api.login({ email, password });
    if (d.company) setCompany(d.company);
    return d;
  }, []);

  // Verifies the emailed OTP for a challenge id. Access is granted ONLY when
  // the server confirms — React state never proves authentication.
  const loginWithOtp = useCallback(async (challengeId, code) => {
    const d = await api.verifyOtp(challengeId, code);
    setCompany(d.company);
    return d.company;
  }, []);

  // kind is the account type for a brand-new Google-created account only
  // ("buyer" | "company") — the server whitelists it, never a role.
  const googleSignIn = useCallback(async (credential, kind) => {
    const d = await api.googleSignIn(credential, kind);
    setCompany(d.company);
    return d.company;
  }, []);

  // Returns {requiresOtp, challengeId, maskedEmail}: registration emails a
  // code first and no session exists until loginWithOtp confirms it.
  const register = useCallback(async (payload) => {
    const d = await api.register(payload);
    if (d.company) setCompany(d.company);
    return d;
  }, []);

  // Re-reads the session. An admin decision (company accepted or revoked)
  // changes what this account may do, so the shell asks the server again
  // instead of trusting the row it loaded at sign-in. A failed refresh keeps
  // the current session rather than signing the user out.
  const refreshSession = useCallback(async () => {
    try {
      const d = await api.me();
      setCompany(d.company);
      if (typeof d.otpEnabled === "boolean") setOtpEnabled(d.otpEnabled);
      return d.company;
    } catch {
      return null;
    }
  }, []);

  // Profile edits (photo, contact details) return the canonical row, so every
  // surface showing the account updates without a reload.
  const saveProfile = useCallback(async (patch) => {
    const d = await api.updateProfile(patch);
    if (d.company) setCompany(d.company);
    return d.company;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setCompany(null);
    }
  }, []);

  const value = useMemo(
    () => ({ company, otpEnabled, loading, login, loginWithOtp, googleSignIn, register, saveProfile, refreshSession, logout }),
    [company, otpEnabled, loading, login, loginWithOtp, googleSignIn, register, saveProfile, refreshSession, logout]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
