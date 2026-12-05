/*
 * Clisus email service — delivers OTP verification codes.
 *
 * Configuration (all read from environment variables, never hard-coded):
 *   SMTP_HOST, SMTP_PORT, SMTP_SECURE ('true'|'false'), SMTP_USER, SMTP_PASS,
 *   EMAIL_FROM          — primary transport: Nodemailer over SMTP.
 *   RESEND_API_KEY      — optional fallback transport (Resend REST API).
 *   MAIL_FROM           — legacy alias for EMAIL_FROM.
 *
 * Contract with callers:
 *   - `sendVerificationEmail({ to, code })` resolves on delivery and THROWS on
 *     failure so the OTP layer can invalidate the challenge and refuse login.
 *   - The plaintext code exists only inside this process (message construction)
 *     and is never written to any log by this module.
 *   - No SMTP credentials or provider errors are ever returned to a client;
 *     callers log/translate failures themselves.
 */
import nodemailer from "nodemailer";

const OTP_TTL_MINUTES = 5; // codes are valid for five minutes

function buildTransport(env) {
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
    const port = Number(env.SMTP_PORT) > 0 ? Number(env.SMTP_PORT) : 465;
    // SMTP_SECURE wins when present; otherwise SMTPS-style ports default secure.
    const secure =
      env.SMTP_SECURE === "true" ? true
      : env.SMTP_SECURE === "false" ? false
      : port === 465;
    return {
      kind: "smtp",
      transport: nodemailer.createTransport({
        host: env.SMTP_HOST,
        port,
        secure,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
        // provider errors surface to the caller; nothing is logged here
      }),
    };
  }
  if (env.RESEND_API_KEY) return { kind: "resend" };
  return null;
}

function brandEmail(code) {
  const text =
    `Your Clisus verification code\n\n` +
    `${code}\n\n` +
    `This code expires in ${OTP_TTL_MINUTES} minutes.\n` +
    `If you did not try to sign in to Clisus, ignore this email — ` +
    `nobody can access your account without it. Don't share this code with anyone.\n\n` +
    `— Team Clisus\nEnvironmental Health · Renewable Energy · Climate Technology`;
  const html = `
  <div style="background:#f1f5f9;padding:28px 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0">
      <tr><td style="background:#0b3d2e;padding:22px 28px">
        <div style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:.5px">CLISUS</div>
        <div style="font-size:12px;color:#9ae6c4;margin-top:4px">Environmental Health · Renewable Energy · Climate Tech</div>
      </td></tr>
      <tr><td style="padding:30px 28px">
        <h1 style="margin:0 0 10px;font-size:19px;color:#0f172a">Verify your email</h1>
        <p style="margin:0 0 22px;font-size:14px;color:#475569;line-height:1.6">
          Enter this code to finish signing in to Clisus. It is valid for
          <b>${OTP_TTL_MINUTES} minutes</b> and can be used once.
        </p>
        <div style="text-align:center;background:#f8fafc;border:1px dashed #94a3b8;border-radius:12px;padding:18px 0;margin-bottom:22px">
          <span style="font-size:34px;font-weight:800;letter-spacing:12px;color:#0f172a;padding-left:12px">${code}</span>
        </div>
        <p style="margin:0;font-size:13px;color:#64748b;line-height:1.6">
          Didn't request this? Ignore this email — nobody can access your account
          without this code. Never share it; Clisus staff will never ask for it.
        </p>
      </td></tr>
      <tr><td style="padding:16px 28px 26px;font-size:11px;color:#94a3b8">
        © Clisus — this is an automated security email.
      </td></tr>
    </table>
  </div>`;
  return { text, html };
}

/** Minimal HTML escaping — account names and admin notes end up in markup. */
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

/**
 * A plain branded notice (account decisions, not codes). Same shell as the OTP
 * mail so every message from Clisus looks like it comes from the same place.
 */
function brandNotice({ heading, lines = [] }) {
  const text = [
    heading,
    "",
    ...lines,
    "",
    "— Team Clisus",
    "Environmental Health · Renewable Energy · Climate Technology",
  ].join("\n");
  const body = lines
    .map((line) => `<p style="margin:0 0 14px;font-size:14px;color:#475569;line-height:1.65">${esc(line)}</p>`)
    .join("");
  const html = `
  <div style="background:#f1f5f9;padding:28px 14px;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0">
      <tr><td style="background:#0b3d2e;padding:22px 28px">
        <div style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:.5px">CLISUS</div>
        <div style="font-size:12px;color:#9ae6c4;margin-top:4px">Environmental Health · Renewable Energy · Climate Tech</div>
      </td></tr>
      <tr><td style="padding:30px 28px">
        <h1 style="margin:0 0 16px;font-size:19px;color:#0f172a">${esc(heading)}</h1>
        ${body}
      </td></tr>
      <tr><td style="padding:16px 28px 26px;font-size:11px;color:#94a3b8">
        © Clisus — this is an automated account email.
      </td></tr>
    </table>
  </div>`;
  return { text, html };
}

/**
 * Create a mailer bound to the given environment.
 * @param {object} env process.env-like object (injectable for tests)
 */
export function createMailer(env = process.env) {
  const from = env.EMAIL_FROM || env.MAIL_FROM || env.SMTP_USER || "Clisus <no-reply@clisus.com>";
  const target = buildTransport(env);

  async function deliver({ to, subject, text, html }) {
    if (!target) {
      // Deliberately a bare operational error: no code, no credentials.
      throw new Error("email transport not configured (set SMTP_* or RESEND_API_KEY)");
    }
    if (target.kind === "smtp") {
      await target.transport.sendMail({ from, to, subject, text, html });
      return;
    }

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
    });
    if (!r.ok) throw new Error(`email delivery failed (${r.status})`);
  }

  return {
    /** True when a delivery transport is configured. */
    configured: !!target,
    /**
     * Send a six-digit verification code. Resolves on delivery, throws on failure.
     * @param {{ to: string, code: string }} opts
     */
    async sendVerificationEmail({ to, code }) {
      await deliver({ to, subject: "Your Clisus verification code", ...brandEmail(code) });
    },
    /**
     * Send an account notice (e.g. the admin's decision on a deletion request).
     * Resolves on delivery and throws on failure, so the caller can leave the
     * account untouched when its owner cannot be told about the decision.
     * @param {{ to: string, subject: string, heading: string, lines?: string[] }} opts
     */
    async sendAccountNoticeEmail({ to, subject, heading, lines = [] }) {
      await deliver({ to, subject, ...brandNotice({ heading, lines }) });
    },
  };
}

/* Active mailer singleton — swapped in tests via setMailer(). */
let active = null;
export function getMailer() {
  if (!active) active = createMailer(process.env);
  return active;
}
export function setMailer(mailer) {
  active = mailer;
}
