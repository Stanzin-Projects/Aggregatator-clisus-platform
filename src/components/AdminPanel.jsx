import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  BellRing,
  Building2,
  Check,
  ClipboardList,
  ExternalLink,
  FileText,
  History,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Package,
  Phone,
  Search,
  ShieldAlert,
  ShoppingCart,
  Trash2,
  Users,
  XCircle,
  RotateCw,
} from "lucide-react";
import { api } from "../lib/api.js";
import { useAuth } from "../auth.jsx";
import { useStore } from "../store.jsx";
import { useNotifications } from "../notifications.jsx";
import "./admin-glass.css";

// ---- shell ----------------------------------------------------------------

function Brand() {
  return (
    <div className="adm-brand">
      <span className="adm-logo" aria-hidden="true">
        <svg viewBox="0 0 28 28" fill="none">
          <path d="M14 3 24 8v12l-10 5L4 20V8l10-5Z" stroke="currentColor" strokeWidth="1.5" />
          <path d="M14 9.4 19 12v5l-4.9 2.6L9 17v-5l5-2.6Z" fill="currentColor" />
        </svg>
      </span>
      <span>
        <strong>CLISUS</strong>
        <small>Admin console</small>
      </span>
    </div>
  );
}

function TopBar({ hint, children }) {
  return (
    <header className="adm-top">
      <Brand />
      <div className="adm-ask">
        <span className="adm-orb" aria-hidden="true" />
        <span className="adm-prompt" key={hint}>
          {hint}
        </span>
        <Search size={14} className="adm-ask-icon" aria-hidden="true" />
      </div>
      <div className="adm-top-actions">{children}</div>
    </header>
  );
}

function Gate({ title, subtitle, children }) {
  return (
    <div className="adm-app">
      <div className="adm-scene" aria-hidden="true" />
      <div className="adm-wrap">
        <TopBar hint="Marketplace verification console">
          <span className="adm-chip">Admin</span>
        </TopBar>
        <section className="adm-state-card">
          <p className="adm-eyebrow">Admin</p>
          <h1>{title}</h1>
          <p>{subtitle}</p>
          {children}
        </section>
      </div>
    </div>
  );
}

function Panel({ title, subtitle, action, children }) {
  return (
    <section className="adm-panel">
      <header className="adm-panel-head">
        <div>
          {title && <h2>{title}</h2>}
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

function Loading({ label }) {
  return (
    <div className="adm-loading" role="status">
      <Loader2 size={15} className="adm-spin" aria-hidden="true" /> {label}
    </div>
  );
}

function Empty({ children }) {
  return <p className="adm-empty">{children}</p>;
}

// A tile is a button only when it opens a queue; the marketplace totals are
// read-only figures, so they render as plain tiles instead of dead buttons.
function Metric({ icon: Icon, label, value, caption, tone, onClick }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag {...(onClick ? { type: "button", onClick } : {})} className="adm-metric" data-tone={tone}>
      <span className="adm-metric-head">
        <span>{label}</span>
        <span className="adm-metric-icon" aria-hidden="true">
          <Icon />
        </span>
      </span>
      <span className="adm-metric-value">{value}</span>
      <span className="adm-metric-caption">{caption}</span>
    </Tag>
  );
}

// ---- directory cards ------------------------------------------------------

// Profile photo when the account uploaded one, otherwise its initial.
function Avatar({ name, url }) {
  return url ? (
    <span className="adm-avatar">
      <img src={url} alt={`${name} profile photo`} />
    </span>
  ) : (
    <span className="adm-avatar" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function CompanyCard({ c, busy, onDecision, onVerifyGstin, onManual, onHistory }) {
  const [manualOpen, setManualOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState(null);
  const [manual, setManual] = useState({
    outcome: "verified",
    officialGstin: "",
    legalName: "",
    tradeName: "",
    address: "",
    registrationDate: "",
    notes: "",
    reason: "",
  });
  const [decisionReason, setDecisionReason] = useState("");
  const statusLabels = {
    pending: "Manual verification pending",
    verified: "GSTIN verified",
    manual_verified: "GSTIN manually verified",
    invalid: "GSTIN invalid",
    inactive: "GST registration inactive/cancelled",
    unavailable: "Verification service unavailable",
    mismatch: "Details mismatch — admin review",
  };
  const official = c.gstOfficialDetails || {};
  const date = (timestamp) => timestamp
    ? new Date(timestamp).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })
    : "Not verified";
  const updateManual = (key) => (event) => setManual((current) => ({ ...current, [key]: event.target.value }));
  const toggleHistory = async () => {
    if (!historyOpen && history === null) {
      try {
        const result = await onHistory(c.id);
        setHistory(result.history);
        setHistoryError(null);
      } catch (error) {
        setHistory([]);
        setHistoryError(error.message);
      }
    }
    setHistoryOpen((open) => !open);
  };
  return (
    <div className="adm-card adm-company">
      <div className="adm-company-main">
        <Avatar name={c.name} url={c.avatarUrl} />
        <div className="adm-company-body">
          <p className="adm-company-name">{c.name}</p>
          <p className="adm-company-email">
            <Mail size={12} aria-hidden="true" />
            <span>{c.email}</span>
          </p>
          <div className="adm-meta">
            {c.phone && <a href={`tel:${c.phone}`}><Phone size={12} aria-hidden="true" /> <span>{c.phone}</span></a>}
            {c.city && <span><MapPin size={12} aria-hidden="true" /> <span>{c.city}</span></span>}
            {c.sector && <span>{c.sector}</span>}
            <span><Package size={12} aria-hidden="true" /> {c.productCount} products · {c.approvedProductCount || 0} live</span>
            {c.orderCount != null && <span><ShoppingCart size={12} aria-hidden="true" /> {c.orderCount} orders received</span>}
            <span>Joined {new Date(c.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
          </div>
          <div className="mt-3 grid gap-1 text-[12px] text-slate-700">
            <p><b>Submitted GSTIN:</b> <span className="adm-mono">{c.gstin || "Not supplied"}</span></p>
            <p><b>GST document:</b> {c.gstDocumentStatus || (c.hasGstCertificate ? "uploaded" : "missing")}</p>
            <p><b>GST verification:</b> {statusLabels[c.gstVerificationStatus] || c.gstVerificationStatus || "Manual verification pending"}{c.gstVerificationMethod ? ` · ${c.gstVerificationMethod}` : ""}</p>
            <p><b>Registration status:</b> {c.gstRegistrationStatus || "Unknown"}</p>
            <p><b>Submitted legal name:</b> {c.gstLegalName || c.name}</p>
            <p><b>Submitted trade name:</b> {c.gstTradeName || "Not supplied"}</p>
            <p><b>Submitted address:</b> {c.gstAddress || "Not supplied"}</p>
            <p><b>Official legal name:</b> {official.legalName || "Not available"}</p>
            <p><b>Official trade name:</b> {official.tradeName || "Not available"}</p>
            <p><b>Registration date:</b> {official.registrationDate || "Not available"}</p>
            <p><b>Registered address:</b> {official.address || "Not available"}</p>
            <p><b>Name match:</b> {c.gstMatchResults?.legalName == null ? "Not compared" : c.gstMatchResults.legalName ? "Match" : "Mismatch"}</p>
            <p><b>Trade name match:</b> {c.gstMatchResults?.tradeName == null ? "Not compared" : c.gstMatchResults.tradeName ? "Match" : "Mismatch"}</p>
            <p><b>Address match:</b> {c.gstMatchResults?.address == null ? "Not compared" : c.gstMatchResults.address ? "Match" : "Mismatch"}</p>
            <p><b>Last verification:</b> {date(c.gstVerifiedAt)}</p>
            <p><b>Approval:</b> {c.companyApprovalStatus || "pending"}{c.companyApprovalReason ? ` · ${c.companyApprovalReason}` : ""}</p>
            {c.gstRejectionReason && <p className="font-semibold text-red-700"><b>Verification reason:</b> {c.gstRejectionReason}</p>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {c.hasGstCertificate ? (
              <a className="adm-btn adm-btn-quiet" href={api.adminGstCertificateUrl(c.id)} target="_blank" rel="noopener noreferrer">
                <FileText aria-hidden="true" /> View certificate{c.gstCertificateName ? ` · ${c.gstCertificateName}` : ""}
              </a>
            ) : <span className="adm-pill" data-state="danger">Certificate missing</span>}
            <a className="adm-btn adm-btn-quiet" href="https://services.gst.gov.in/services/quicklinks/searchtxp" target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" /> Official GST taxpayer search
            </a>
            <button type="button" className="adm-btn adm-btn-quiet" onClick={toggleHistory}>
              <History aria-hidden="true" /> {historyOpen ? "Hide audit history" : "Audit history"}
            </button>
          </div>
          {historyOpen && (
            <div className="mt-3 rounded-xl bg-white/70 p-3 text-[11.5px]">
              {historyError && <p role="alert" className="text-red-700">{historyError}</p>}
              {!historyError && !history?.length ? <p>No verification or approval events recorded.</p> : history?.map((event) => (
                <p key={event.id} className="border-b border-slate-200 py-1.5 last:border-0">
                  {date(event.createdAt)} · {event.eventType} · {event.status || "—"} · {event.method || "admin"} · actor {event.actorId || "removed"}
                  {event.notes ? ` · ${event.notes}` : ""}
                  {event.reason ? ` · reason: ${event.reason}` : ""}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="adm-company-actions">
        {c.verified && !c.suspended && <span className="adm-pill" data-state="ok"><BadgeCheck aria-hidden="true" /> Approved</span>}
        {c.suspended && <span className="adm-pill" data-state="danger"><XCircle aria-hidden="true" /> Rejected</span>}
        <button type="button" disabled={busy} onClick={() => onVerifyGstin(c.id)} className="adm-btn adm-btn-primary">
          {busy ? <Loader2 className="adm-spin" aria-hidden="true" /> : <RotateCw aria-hidden="true" />}
          {c.gstVerifiedAt ? "Retry GSTIN verification" : "Verify GSTIN"}
        </button>
        <button type="button" disabled={busy || c.companyApprovalStatus === "approved"} onClick={() => onDecision(c.id, "approved")} className="adm-btn adm-btn-quiet">
          <BadgeCheck aria-hidden="true" /> Approve company
        </button>
        <label className="grid gap-1 text-[11px] font-semibold">
          Decision reason
          <input value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} maxLength={1000} className="rounded-lg border border-slate-300 px-2 py-1.5" />
        </label>
        <button type="button" disabled={busy || !decisionReason.trim()} onClick={() => onDecision(c.id, "rejected", decisionReason)} className="adm-btn adm-btn-quiet">
          <XCircle aria-hidden="true" /> Reject company
        </button>
        <button type="button" disabled={busy || !decisionReason.trim()} onClick={() => onDecision(c.id, "correction_requested", decisionReason)} className="adm-btn adm-btn-quiet">
          <ClipboardList aria-hidden="true" /> Request corrected documents
        </button>
        <details open={manualOpen} onToggle={(event) => setManualOpen(event.currentTarget.open)} className="w-full">
          <summary className="cursor-pointer py-2 font-bold">Record manual verification</summary>
          <div className="grid gap-2">
            <p className="text-[11px]">Search the GSTIN in the <a className="underline" href="https://services.gst.gov.in/services/quicklinks/searchtxp" target="_blank" rel="noopener noreferrer">official GST taxpayer search</a>, then record what it shows. This is a manual decision, not an API lookup.</p>
            <select aria-label="Manual verification outcome" value={manual.outcome} onChange={updateManual("outcome")} className="rounded-lg border border-slate-300 px-2 py-2">
              <option value="verified">Registration active and details match</option>
              <option value="invalid">GSTIN invalid</option>
              <option value="inactive">Inactive/cancelled</option>
              <option value="mismatch">Details mismatch</option>
            </select>
            <input aria-label="GSTIN from official search" placeholder="GSTIN shown by official search" value={manual.officialGstin} onChange={updateManual("officialGstin")} maxLength={15} className="rounded-lg border border-slate-300 px-2 py-2" />
            <input aria-label="Official legal business name" placeholder="Official legal business name" value={manual.legalName} onChange={updateManual("legalName")} maxLength={200} className="rounded-lg border border-slate-300 px-2 py-2" />
            <input aria-label="Official trade name" placeholder="Official trade name (if available)" value={manual.tradeName} onChange={updateManual("tradeName")} maxLength={200} className="rounded-lg border border-slate-300 px-2 py-2" />
            <textarea aria-label="Official registered address" placeholder="Official registered address (if available)" value={manual.address} onChange={updateManual("address")} maxLength={1000} className="rounded-lg border border-slate-300 px-2 py-2" />
            <input aria-label="Registration date" placeholder="Registration date (if available)" value={manual.registrationDate} onChange={updateManual("registrationDate")} maxLength={40} className="rounded-lg border border-slate-300 px-2 py-2" />
            <textarea aria-label="Manual verification notes" placeholder="Notes from the official search (required)" value={manual.notes} onChange={updateManual("notes")} maxLength={2000} className="rounded-lg border border-slate-300 px-2 py-2" />
            {manual.outcome !== "verified" && <textarea aria-label="Manual verification rejection reason" placeholder="Rejection reason (required)" value={manual.reason} onChange={updateManual("reason")} maxLength={1000} className="rounded-lg border border-slate-300 px-2 py-2" />}
            <button type="button" disabled={busy} onClick={() => onManual(c.id, manual)} className="adm-btn adm-btn-quiet">
              Record manual outcome
            </button>
          </div>
        </details>
      </div>
    </div>
  );
}

// A buyer in the admin's customer directory: who they are, plus the figures a
// marketplace operator checks first — orders, lifetime spend, deliveries and
// the last time they bought.
function BuyerCard({ b }) {
  const dateOpts = { day: "numeric", month: "short", year: "numeric" };
  const joined = new Date(b.createdAt).toLocaleDateString("en-IN", dateOpts);
  const last = b.lastOrderAt ? new Date(b.lastOrderAt).toLocaleDateString("en-IN", dateOpts) : null;
  return (
    <div className="adm-card adm-company">
      <div className="adm-company-main">
        <Avatar name={b.name} url={b.avatarUrl} />
        <div className="adm-company-body">
          <p className="adm-company-name">{b.name}</p>
          <p className="adm-company-email">
            <Mail size={12} aria-hidden="true" />
            <span>{b.email}</span>
          </p>
          <div className="adm-meta">
            {b.phone && (
              <a href={`tel:${b.phone}`}>
                <Phone size={12} aria-hidden="true" /> <span>{b.phone}</span>
              </a>
            )}
            {b.city && (
              <span>
                <MapPin size={12} aria-hidden="true" /> <span>{b.city}</span>
              </span>
            )}
            <span>Joined {joined}</span>
          </div>
        </div>
      </div>
      <div className="adm-buyer-stats">
        <span>
          <b>{b.orderCount}</b> order{b.orderCount === 1 ? "" : "s"}
        </span>
        <span>
          <b>₹{Number(b.totalSpent || 0).toLocaleString("en-IN")}</b> spent
        </span>
        <span>
          <b>{b.deliveredCount}</b> delivered
        </span>
        {b.cancelledCount > 0 && (
          <span>
            <b>{b.cancelledCount}</b> cancelled
          </span>
        )}
        <span className="adm-buyer-last">{last ? `Last order · ${last}` : "No orders yet"}</span>
      </div>
    </div>
  );
}

// The admin panel opens on these categories; each one drills into its own
// list, so registrations, accepted/revoked companies and product pricing are
// never mixed into one long page.
const ADMIN_SECTIONS = [
  {
    key: "orders",
    short: "Orders",
    title: "Order centre",
    desc: "Checkout orders land here first. Confirm and forward an order to release it to its sellers.",
    icon: ShoppingCart,
    tone: "cool",
    empty: "No orders waiting for verification.",
  },
  {
    key: "pending",
    short: "Pending",
    title: "Awaiting your decision",
    desc: "New company registrations that are not visible in the marketplace yet.",
    icon: ShieldAlert,
    tone: "accent",
    empty: "Nothing pending — every registration has been reviewed.",
  },
  {
    key: "accepted",
    short: "Accepted",
    title: "Accepted companies",
    desc: "Verified sellers whose listings are live on the catalogue.",
    icon: BadgeCheck,
    tone: "eco",
    empty: "No accepted companies yet.",
  },
  {
    key: "revoked",
    short: "Rejected",
    title: "Rejected / revoked",
    desc: "Companies whose access was revoked — their products are hidden.",
    icon: XCircle,
    tone: "danger",
    empty: "Nothing rejected — every company is currently visible in the marketplace.",
  },
  {
    key: "products",
    short: "Products",
    title: "Product pricing review",
    desc: "Submissions and price changes waiting for the Clisus amount and approval.",
    icon: Package,
    tone: "amber",
    empty: "No products awaiting price approval.",
  },
  {
    key: "deletions",
    short: "Deletions",
    title: "Account deletion requests",
    desc: "Companies and buyers who asked to leave. Nothing is removed until you decide — your answer is emailed to them.",
    icon: Trash2,
    tone: "danger",
    empty: "No account is waiting to be deleted.",
  },
];

// Whole-marketplace figures: seller accounts, buyer accounts and the listings
// sellers have created between them — independent of review state. Each tile
// opens its own directory, so companies and buyers are never mixed.
const TOTALS = [
  { key: "companies", section: "companies", label: "Registered companies", caption: "every seller account created", icon: Building2, tone: "cool" },
  { key: "buyers", section: "buyers", label: "Registered buyers", caption: "every buyer account created", icon: Users, tone: "eco" },
  { key: "products", section: "catalogue", label: "Total products", caption: "listed by registered companies", icon: Package, tone: "amber" },
];

// Directories, not review queues: they list everything registered whatever its
// state, which is why they are kept out of the queue panel. `dock` sections get
// their own button in the dock as well as their totals tile.
const DIRECTORY_SECTIONS = [
  {
    key: "buyers",
    short: "Buyers",
    title: "Registered buyers",
    desc: "Every buyer account on Clisus — contact details, orders placed, lifetime spend and last order date.",
    icon: Users,
    tone: "eco",
    dock: true,
  },
  {
    key: "companies",
    short: "Companies",
    title: "Registered companies",
    desc: "Every company account on Clisus — pending, accepted and revoked — with its contact details, GSTIN, listings and orders received.",
    icon: Building2,
    tone: "cool",
    dock: true,
  },
  {
    key: "catalogue",
    short: "Catalogue",
    title: "All products",
    desc: "Every listing submitted by a registered company, across all review states — open one to review its pricing.",
    icon: Package,
    tone: "amber",
  },
];

const METRICS = [
  { key: "orders", label: "Orders to verify", caption: "checkout orders held for release", icon: ShoppingCart, tone: "cool" },
  { key: "pending", label: "Awaiting decision", caption: "registrations not yet live", icon: ShieldAlert, tone: "accent" },
  { key: "accepted", label: "Accepted sellers", caption: "verified and visible on the catalogue", icon: BadgeCheck, tone: "eco" },
  { key: "revoked", label: "Rejected / revoked", caption: "access withdrawn, listings hidden", icon: XCircle, tone: "danger" },
  { key: "products", label: "Pricing reviews", caption: "submissions awaiting the Clisus amount", icon: Package, tone: "amber" },
  { key: "deletions", label: "Deletion requests", caption: "accounts waiting for your decision", icon: Trash2, tone: "danger" },
];

function Dock({ current, counts, ready, onSelect }) {
  // The two directories sit beside the queues so an admin can reach the
  // company and buyer lists directly, without going through the overview.
  const items = [
    { key: null, short: "Overview", title: "Overview", icon: LayoutDashboard },
    ...ADMIN_SECTIONS,
    ...DIRECTORY_SECTIONS.filter((s) => s.dock),
  ];
  return (
    <nav className="adm-dock" aria-label="Admin queues">
      {items.map(({ key, short, title, icon: Icon }) => (
        <button
          key={key ?? "overview"}
          type="button"
          onClick={() => onSelect(key)}
          className="adm-dock-btn"
          aria-current={current === key ? "page" : undefined}
          aria-label={title}
        >
          <Icon aria-hidden="true" />
          <span>{short}</span>
          {key && ready[key] && counts[key] > 0 && <span className="adm-dock-count">{counts[key]}</span>}
        </button>
      ))}
    </nav>
  );
}

// ---- admin panel ----------------------------------------------------------

export default function AdminPanel({ onOpenAuth }) {
  const { company, loading, logout } = useAuth();
  const { showToast } = useStore();
  const [companies, setCompanies] = useState(null);
  const [products, setProducts] = useState(null); // admin product queue
  const [selectedId, setSelectedId] = useState(null); // product open in review
  const [amountInput, setAmountInput] = useState(""); // Clisus amount (rupees)
  const [history, setHistory] = useState(null); // price history of selected
  const [busyPid, setBusyPid] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [section, setSection] = useState(null); // null = the category overview
  const [orders, setOrders] = useState(null); // admin order verification queue
  const [busyOid, setBusyOid] = useState(null);
  const [deletionRequests, setDeletionRequests] = useState(null); // left-the-platform requests
  const [busyDid, setBusyDid] = useState(null);
  const [buyers, setBuyers] = useState(null); // buyer directory (customers)

  const isAdmin = company?.role === "admin";

  // Each queue loads independently: one failing request used to blank the
  // whole console (no companies, no products to review) even though the other
  // queues were fine. A failed queue now keeps its previous rows and the
  // error is reported next to them.
  const load = useCallback(() => {
    return Promise.allSettled([
      api.adminCompanies(),
      api.adminBuyers(),
      api.adminProducts(),
      api.adminOrders(),
      api.adminDeletionRequests(),
    ]).then(([c, b, p, o, d]) => {
      if (c.status === "fulfilled") setCompanies(c.value.companies);
      if (b.status === "fulfilled") setBuyers(b.value.buyers);
      if (p.status === "fulfilled") setProducts(p.value.products);
      if (o.status === "fulfilled") setOrders(o.value.orders);
      if (d.status === "fulfilled") setDeletionRequests(d.value.requests);
      const failed = [c, b, p, o, d].filter((r) => r.status === "rejected");
      setError(failed.length ? failed[0].reason?.message || "Some queues could not be loaded" : null);
    });
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  // A registration or product submission arrives over the notification socket;
  // the queues then refresh themselves so the admin can review the new item
  // immediately instead of reloading the page.
  const { version: notifVersion } = useNotifications();
  const seenNotifVersion = useRef(null);
  useEffect(() => {
    if (!isAdmin) return;
    if (seenNotifVersion.current === null) {
      seenNotifVersion.current = notifVersion;
      return;
    }
    if (seenNotifVersion.current === notifVersion) return;
    seenNotifVersion.current = notifVersion;
    const t = setTimeout(load, 400);
    return () => clearTimeout(t);
  }, [isAdmin, notifVersion, load]);

  const reviewCompany = async (id, action, reason) => {
    setBusyId(id);
    try {
      await api.adminCompanyDecision(id, action, reason);
      await load();
      showToast(action === "approved" ? "Company approved" : action === "rejected" ? "Company rejected" : "Company review updated");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const verifyGstin = async (id) => {
    setBusyId(id);
    try {
      const { verification } = await api.adminVerifyGstin(id);
      await load();
      showToast(
        verification.status === "unavailable"
          ? "GST verification service unavailable — manual verification is available"
          : `GST verification result: ${verification.status}`,
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const recordManualVerification = async (id, details) => {
    setBusyId(id);
    try {
      const { verification } = await api.adminManualGstVerification(id, details);
      await load();
      showToast(`Manual GST verification recorded: ${verification.status}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const loadGstHistory = (id) => api.adminGstVerificationHistory(id);

  // ---- account deletion decisions ----
  // The server emails the owner first; an approval then deletes the account.
  const decideDeletion = async (id, approve, note) => {
    setBusyDid(id);
    try {
      await api.adminDecideDeletion(id, approve, note || undefined);
      load();
      showToast(
        approve
          ? "Account deleted — the owner has been emailed"
          : "Request declined — the owner has been emailed"
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyDid(null);
    }
  };

  // ---- order verification ----
  const verifyOrder = async (id) => {
    setBusyOid(id);
    try {
      await api.adminVerifyOrder(id);
      load();
      showToast("Order confirmed and forwarded — each seller can now accept its suborder");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyOid(null);
    }
  };

  // ---- product pricing review ----
  const openProduct = (p) => {
    setSelectedId(p.id);
    setAmountInput(String(p.clisusAdditionalAmount ?? 0));
    setHistory(null);
    api
      .adminProduct(p.id)
      .then((d) => setHistory(d.history))
      .catch(() => {});
  };

  const amountOrError = () => {
    const amt = Number(amountInput || 0);
    if (!Number.isFinite(amt) || amt < 0) {
      setError("Enter a valid Clisus amount");
      return null;
    }
    return amt;
  };

  const reviewProduct = async (id, status) => {
    const amt = status === "approved" ? amountOrError() : null;
    if (status === "approved" && amt === null) return;
    setBusyPid(id);
    try {
      await api.adminReviewProduct(id, status, status === "approved" ? amt : undefined);
      load();
      showToast(
        status === "approved"
          ? "Product approved — now live with the final price"
          : "Product rejected — hidden from the catalogue",
      );
      if (status === "rejected") {
        setSelectedId(null);
        setHistory(null);
      } else {
        // refresh the history under the newly approved product
        api
          .adminProduct(id)
          .then((d) => setHistory(d.history))
          .catch(() => {});
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyPid(null);
    }
  };

  const savePricing = async (id) => {
    const amt = amountOrError();
    if (amt === null) return;
    setBusyPid(id);
    try {
      await api.adminUpdatePricing(id, amt);
      load();
      api
        .adminProduct(id)
        .then((d) => setHistory(d.history))
        .catch(() => {});
      showToast("Clisus amount updated — recorded in price history");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyPid(null);
    }
  };

  if (loading) {
    return (
      <Gate title="Admin panel" subtitle="Checking your session…">
        <Loading label="Loading…" />
      </Gate>
    );
  }

  if (!company) {
    return (
      <Gate
        title="Admin panel"
        subtitle="This panel is for the marketplace administrator. Sign in with the admin account to review companies and products."
      >
        <button onClick={() => onOpenAuth?.("login")} className="adm-btn adm-btn-primary" style={{ marginBlockStart: 18 }}>
          <Lock aria-hidden="true" /> Sign in as admin
        </button>
      </Gate>
    );
  }

  if (!isAdmin) {
    return (
      <Gate
        title="Admins only"
        subtitle={`You are signed in as “${company.name}”, which is a regular account. Verification of new companies is restricted to the marketplace admin.`}
      >
        <p className="adm-gate">
          <ShieldAlert size={16} aria-hidden="true" /> Admin access required
        </p>
      </Gate>
    );
  }

  const all = companies || [];
  const pending = all.filter((c) => c.companyApprovalStatus !== "approved" && !c.suspended);
  const verified = all.filter((c) => c.companyApprovalStatus === "approved" && !c.suspended);
  const revoked = all.filter((c) => c.suspended);
  const prodList = products || [];
  const pendingProducts = prodList.filter((p) => p.approvalStatus === "pending");
  const reviewedProducts = prodList.filter((p) => p.approvalStatus !== "pending");
  const sel = prodList.find((p) => p.id === selectedId) || null;
  // Counts and readiness for the category overview tiles.
  const orderList = orders || [];
  const unverifiedOrders = orderList.filter((o) => o.verifiedAt == null);
  const deletionList = deletionRequests || [];
  const pendingDeletions = deletionList.filter((r) => r.status === "pending");
  const buyerList = buyers || [];
  const counts = {
    orders: unverifiedOrders.length,
    pending: pending.length,
    accepted: verified.length,
    revoked: revoked.length,
    products: pendingProducts.length,
    deletions: pendingDeletions.length,
    companies: all.length,
    buyers: buyerList.length,
  };
  // Registered companies and every product they listed, regardless of review
  // state. The product total is summed from the same rows as the per-company
  // cards, so the two figures always add up.
  const totals = {
    companies: all.length,
    buyers: buyerList.length,
    products: all.reduce((sum, c) => sum + Number(c.productCount || 0), 0),
  };
  const totalsReady = {
    companies: companies !== null,
    buyers: buyers !== null,
    products: companies !== null,
  };
  // The catalogue directory mirrors the total tile: listings of registered companies only.
  const catalogue = prodList.filter((p) => p.companyId !== company.id);
  const countsReady = {
    orders: orders !== null,
    pending: companies !== null,
    accepted: companies !== null,
    revoked: companies !== null,
    products: products !== null,
    deletions: deletionRequests !== null,
    companies: companies !== null,
    buyers: buyers !== null,
  };
  const openCount = counts.orders + counts.pending + counts.products + counts.deletions;
  const allReady =
    countsReady.orders && countsReady.pending && countsReady.products && countsReady.deletions;
  const active = section
    ? [...ADMIN_SECTIONS, ...DIRECTORY_SECTIONS].find((s) => s.key === section)
    : null;
  const isDirectory = DIRECTORY_SECTIONS.some((s) => s.key === section);

  const go = (key) => {
    setSelectedId(null);
    setHistory(null);
    setSection(key);
  };

  const onSignOut = async () => {
    try {
      await logout();
    } finally {
      window.location.hash = ""; // back to the storefront as a guest
    }
  };

  return (
    <div className="adm-app">
      <div className="adm-scene" aria-hidden="true" />
      <div className="adm-wrap">
        <TopBar hint={active ? active.desc : "Every registration and price change waits for your decision."}>
          <button
            onClick={() => {
              window.location.hash = "#/notifications/settings";
            }}
            className="adm-btn adm-btn-chip"
            title="Alert sound, browser pushes and quiet hours"
          >
            <BellRing aria-hidden="true" /> <span>Alerts</span>
          </button>
          <button onClick={onSignOut} className="adm-btn adm-btn-chip">
            <LogOut aria-hidden="true" /> Sign out
          </button>
        </TopBar>

        <div className="adm-stage-wrap">
          <Dock current={section} counts={counts} ready={countsReady} onSelect={go} />
          <div className="adm-stage">
            <div className="adm-stage-inner">
              <div className="adm-head">
                <div>
                  <p className="adm-eyebrow">
                    Admin · {!active ? "Console" : isDirectory ? "Directory" : "Queue"}
                  </p>
                  <h1>{active ? active.title : "Admin panel"}</h1>
                </div>
                <div className="adm-head-actions">
                  {active ? (
                    <button onClick={() => go(null)} className="adm-btn adm-btn-secondary">
                      <ArrowLeft aria-hidden="true" /> {isDirectory ? "Back to overview" : "All queues"}
                    </button>
                  ) : (
                    <span className="adm-chip adm-chip-live">
                      <span>{allReady ? openCount : "…"}</span> open
                    </span>
                  )}
                </div>
              </div>
              <p className="adm-lede">
                {active
                  ? active.desc
                  : "Every new company registration and every product submission lands here first: the header bell lights up and nothing goes public until you decide. Pick a category to see only the items waiting in it."}
              </p>

              {error && <div className="adm-error">{error}</div>}

              <div className="adm-content">
                {!section && (
                  <>
                    <div className="adm-metrics">
                      {TOTALS.map(({ key, section: target, label, caption, icon, tone }) => (
                        <Metric
                          key={key}
                          icon={icon}
                          tone={tone}
                          label={label}
                          caption={caption}
                          value={totalsReady[key] ? totals[key] : "…"}
                          onClick={() => go(target)}
                        />
                      ))}
                      {METRICS.map(({ key, label, caption, icon, tone }) => (
                        <Metric
                          key={key}
                          icon={icon}
                          tone={tone}
                          label={label}
                          caption={caption}
                          value={countsReady[key] ? counts[key] : "…"}
                          onClick={() => go(key)}
                        />
                      ))}
                    </div>
                    <Panel
                      title="Review queues"
                      subtitle="Nothing reaches the catalogue until you decide. Open a queue to review the items waiting in it."
                      action={<span className="adm-chip">{allReady ? `${openCount} open` : "Loading…"}</span>}
                    >
                      <div className="adm-queues">
                        {ADMIN_SECTIONS.map((s) => {
                          const Icon = s.icon;
                          return (
                            <button
                              key={s.key}
                              type="button"
                              onClick={() => go(s.key)}
                              className="adm-queue"
                              data-tone={s.tone}
                            >
                              <span className="adm-queue-icon" aria-hidden="true">
                                <Icon />
                              </span>
                              <span className="adm-queue-body">
                                <strong>{s.title}</strong>
                                <small>{s.desc}</small>
                              </span>
                              <span className="adm-queue-tail">
                                <span className="adm-chip">{countsReady[s.key] ? counts[s.key] : "…"}</span>
                                <ArrowRight aria-hidden="true" />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </Panel>
                  </>
                )}

                {section === "buyers" && (
                  <Panel
                    title="Registered buyers"
                    subtitle="Every buyer account — contact details, orders placed, lifetime spend and last order date."
                    action={
                      <span className="adm-chip">
                        {buyers ? `${buyerList.length} buyer${buyerList.length === 1 ? "" : "s"}` : "…"}
                      </span>
                    }
                  >
                    {buyers === null ? (
                      <Loading label="Loading buyers…" />
                    ) : buyerList.length === 0 ? (
                      <Empty>No buyers have registered yet.</Empty>
                    ) : (
                      <div className="adm-rows">
                        {buyerList.map((b) => (
                          <BuyerCard key={b.id} b={b} />
                        ))}
                      </div>
                    )}
                  </Panel>
                )}

                {section === "companies" && (
                  <Panel
                    title="Registered companies"
                    subtitle="Every company account — pending, accepted and revoked — with its contact details, products and orders received."
                    action={<span className="adm-chip">{companies ? `${all.length} companies` : "…"}</span>}
                  >
                    {companies === null ? (
                      <Loading label="Loading companies…" />
                    ) : all.length === 0 ? (
                      <Empty>No companies have registered yet.</Empty>
                    ) : (
                      <div className="adm-rows">
                        {all.map((c) => (
                          <CompanyCard key={c.id} c={c} busy={busyId === c.id} onDecision={reviewCompany} onVerifyGstin={verifyGstin} onManual={recordManualVerification} onHistory={loadGstHistory} />
                        ))}
                      </div>
                    )}
                  </Panel>
                )}

                {section === "catalogue" &&
                  (sel ? (
                    <ProductReview
                      p={sel}
                      amount={amountInput}
                      setAmount={setAmountInput}
                      history={history}
                      busy={busyPid === sel.id}
                      onApprove={() => reviewProduct(sel.id, "approved")}
                      onReject={() => reviewProduct(sel.id, "rejected")}
                      onSavePrice={() => savePricing(sel.id)}
                      onBack={() => {
                        setSelectedId(null);
                        setHistory(null);
                      }}
                    />
                  ) : (
                    <Panel
                      title="All products"
                      subtitle="Every listing from a registered company, newest first — pending, approved and rejected. Open one to review or reprice it."
                      action={<span className="adm-chip">{products ? `${catalogue.length} products` : "…"}</span>}
                    >
                      {products === null ? (
                        <Loading label="Loading products…" />
                      ) : catalogue.length === 0 ? (
                        <Empty>No products have been listed yet.</Empty>
                      ) : (
                        <div className="adm-rows">
                          {catalogue.map((p) => (
                            <ProductRow key={p.id} p={p} onOpen={openProduct} />
                          ))}
                        </div>
                      )}
                    </Panel>
                  ))}

                {section === "orders" && (
                  <Panel
                    title="Checkout queue"
                    subtitle="A buyer's checkout reaches Clisus first. Confirm and forward the order here to create one suborder per selling company; until then the seller sees nothing."
                    action={<span className="adm-chip">{orders ? `${unverifiedOrders.length} waiting` : "…"}</span>}
                  >
                    {orders === null ? (
                      <Loading label="Loading orders…" />
                    ) : orderList.length === 0 ? (
                      <Empty>No orders yet.</Empty>
                    ) : (
                      <div className="adm-rows">
                        {orderList.map((o) => (
                          <OrderCard key={o.id} o={o} busy={busyOid === o.id} onVerify={verifyOrder} />
                        ))}
                      </div>
                    )}
                  </Panel>
                )}

                {section === "pending" && (
                  <Panel
                    title="Registrations"
                    subtitle="Not visible in the marketplace until you accept them."
                    action={<span className="adm-chip">{companies ? `${pending.length} pending` : "…"}</span>}
                  >
                    {companies === null ? (
                      <Loading label="Loading companies…" />
                    ) : pending.length === 0 ? (
                      <Empty>Nothing pending — every registration has been reviewed.</Empty>
                    ) : (
                      <div className="adm-rows">
                        {pending.map((c) => (
                          <CompanyCard key={c.id} c={c} busy={busyId === c.id} onDecision={reviewCompany} onVerifyGstin={verifyGstin} onManual={recordManualVerification} onHistory={loadGstHistory} />
                        ))}
                      </div>
                    )}
                  </Panel>
                )}

                {section === "accepted" && (
                  <Panel
                    title="Live sellers"
                    subtitle="Verified companies whose listings are on the catalogue."
                    action={<span className="adm-chip">{companies ? `${verified.length} accepted` : "…"}</span>}
                  >
                    {companies === null ? (
                      <Loading label="Loading companies…" />
                    ) : verified.length === 0 ? (
                      <Empty>No accepted companies yet.</Empty>
                    ) : (
                      <div className="adm-rows">
                        {verified.map((c) => (
                          <CompanyCard key={c.id} c={c} busy={busyId === c.id} onDecision={reviewCompany} onVerifyGstin={verifyGstin} onManual={recordManualVerification} onHistory={loadGstHistory} />
                        ))}
                      </div>
                    )}
                  </Panel>
                )}

                {section === "revoked" && (
                  <Panel
                    title="Revoked companies"
                    subtitle="Access withdrawn — their products are hidden from buyers."
                    action={<span className="adm-chip">{companies ? `${revoked.length} revoked` : "…"}</span>}
                  >
                    {companies === null ? (
                      <Loading label="Loading companies…" />
                    ) : revoked.length === 0 ? (
                      <Empty>Nothing rejected — every company is currently visible in the marketplace.</Empty>
                    ) : (
                      <div className="adm-rows">
                        {revoked.map((c) => (
                          <CompanyCard key={c.id} c={c} busy={busyId === c.id} onDecision={reviewCompany} onVerifyGstin={verifyGstin} onManual={recordManualVerification} onHistory={loadGstHistory} />
                        ))}
                      </div>
                    )}
                  </Panel>
                )}

                {section === "products" && (
                  <>
                    {products === null ? (
                      <Panel title="Pending price approval" subtitle="Each product registration and each pricing change waits here first.">
                        <Loading label="Loading products…" />
                      </Panel>
                    ) : sel ? (
                      <ProductReview
                        p={sel}
                        amount={amountInput}
                        setAmount={setAmountInput}
                        history={history}
                        busy={busyPid === sel.id}
                        onApprove={() => reviewProduct(sel.id, "approved")}
                        onReject={() => reviewProduct(sel.id, "rejected")}
                        onSavePrice={() => savePricing(sel.id)}
                        onBack={() => {
                          setSelectedId(null);
                          setHistory(null);
                        }}
                      />
                    ) : (
                      <>
                        <Panel
                          title="Pending price approval"
                          subtitle="Set the Clisus charges, check the final price, then approve — the listing only appears on the catalogue after that."
                          action={<span className="adm-chip">{`${pendingProducts.length} pending`}</span>}
                        >
                          {pendingProducts.length === 0 ? (
                            <Empty>No products awaiting price approval.</Empty>
                          ) : (
                            <div className="adm-rows">
                              {pendingProducts.map((p) => (
                                <ProductRow key={p.id} p={p} onOpen={openProduct} />
                              ))}
                            </div>
                          )}
                        </Panel>
                        {reviewedProducts.length > 0 && (
                          <Panel
                            title="Reviewed"
                            subtitle="Approved and rejected submissions, newest first."
                            action={<span className="adm-chip">{reviewedProducts.length}</span>}
                          >
                            <div className="adm-rows">
                              {reviewedProducts.map((p) => (
                                <ProductRow key={p.id} p={p} onOpen={openProduct} />
                              ))}
                            </div>
                          </Panel>
                        )}
                      </>
                    )}
                  </>
                )}

                {section === "deletions" && (
                  <Panel
                    title="Account deletion requests"
                    subtitle="A company or buyer must be approved before anything is removed. Your decision is emailed to the account; approving deletes it (listings, orders and files included)."
                    action={
                      <span className="adm-chip">
                        {deletionRequests ? `${pendingDeletions.length} waiting` : "…"}
                      </span>
                    }
                  >
                    {deletionRequests === null ? (
                      <Loading label="Loading deletion requests…" />
                    ) : deletionList.length === 0 ? (
                      <Empty>No account is waiting to be deleted.</Empty>
                    ) : (
                      <div className="adm-rows">
                        {deletionList.map((r) => (
                          <DeletionCard key={r.id} r={r} busy={busyDid === r.id} onDecide={decideDeletion} />
                        ))}
                      </div>
                    )}
                  </Panel>
                )}
              </div>
            </div>
          </div>
        </div>

        <p className="adm-foot">
          <span>
            <Building2 aria-hidden="true" /> Signed in as {company.email} (admin)
          </span>
          <span>Clisus marketplace · verification console</span>
        </p>
      </div>
    </div>
  );
}

// One account asking to leave. Approving deletes it, so the destructive button
// asks for confirmation first and both buttons carry the admin's note into the
// email the owner receives.
function DeletionCard({ r, busy, onDecide }) {
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const pending = r.status === "pending";

  return (
    <div className="adm-card">
      <div className="adm-order-head">
        <div>
          <p className="adm-order-title">
            {r.accountName} · {r.accountRole === "buyer" ? "buyer" : "company"}
          </p>
          <p className="adm-order-sub">
            {r.accountEmail} · requested {new Date(r.createdAt).toLocaleString("en-IN")}
            {r.decidedAt ? ` · decided ${new Date(r.decidedAt).toLocaleString("en-IN")}` : ""}
          </p>
        </div>
        <span className="adm-pill" data-state={r.status === "approved" ? "ok" : r.status === "rejected" ? "danger" : "amber"}>
          {r.status}
        </span>
      </div>

      {r.reason && <p className="adm-note">Reason given: “{r.reason}”</p>}
      {r.adminNote && <p className="adm-note">Your note: {r.adminNote}</p>}

      {pending && (
        <div style={{ marginBlockStart: 10, display: "grid", gap: 8 }}>
          <input
            className="adm-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder="Optional note — it is included in the email to the account"
            aria-label="Note for the account"
          />
          {confirming ? (
            <div className="adm-review-actions">
              <button disabled={busy} onClick={() => onDecide(r.id, true, note)} className="adm-btn adm-btn-primary">
                {busy ? <Loader2 className="adm-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}
                Yes, delete this account
              </button>
              <button disabled={busy} onClick={() => setConfirming(false)} className="adm-btn adm-btn-secondary">
                Cancel
              </button>
            </div>
          ) : (
            <div className="adm-review-actions">
              <button disabled={busy} onClick={() => setConfirming(true)} className="adm-btn adm-btn-primary">
                <Check aria-hidden="true" /> Approve deletion
              </button>
              <button disabled={busy} onClick={() => onDecide(r.id, false, note)} className="adm-btn adm-btn-secondary">
                <XCircle aria-hidden="true" /> Decline &amp; keep account
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// One checkout order in the admin queue: who bought what, from which seller,
// and the single action that releases it to the selling company.
function OrderCard({ o, busy, onVerify }) {
  const verified = o.verifiedAt != null;
  return (
    <div className="adm-card">
      <div className="adm-order-head">
        <div>
          <p className="adm-order-title">
            #{o.id.slice(0, 8).toUpperCase()} · ₹{o.total.toLocaleString("en-IN")}
          </p>
          <p className="adm-order-sub">
            {o.buyerName} · {new Date(o.createdAt).toLocaleString("en-IN")} · {o.status}
          </p>
        </div>
        {verified ? (
          <span className="adm-pill" data-state={o.status === "delivered" ? "ok" : "cool"}>
            <BadgeCheck aria-hidden="true" /> Confirmed &amp; forwarded
            {o.suborders?.length ? ` · ${o.deliveredCount}/${o.suborders.length} delivered` : ""}
          </span>
        ) : (
          <button disabled={busy} onClick={() => onVerify(o.id)} className="adm-btn adm-btn-primary">
            {busy ? <Loader2 className="adm-spin" aria-hidden="true" /> : <Check aria-hidden="true" />} Confirm
            &amp; forward order
          </button>
        )}
      </div>
      <ul className="adm-order-items">
        {o.items.map((it) => (
          <li key={it.productId} className="adm-order-item">
            <span className="adm-item-name">
              {it.qty} × <b>{it.name}</b>
            </span>
            <span className="adm-item-tail">
              {it.sellerName} · ₹{(it.unitPrice * it.qty).toLocaleString("en-IN")}
            </span>
          </li>
        ))}
      </ul>
      {o.suborders?.length > 0 && (
        <ul className="adm-suborders">
          {o.suborders.map((s) => (
            <li key={s.id} className="adm-suborder">
              <span className="adm-suborder-seller">{s.sellerName}</span>
              <span className="adm-pill" data-state={suborderState(s.status)}>
                <i aria-hidden="true" /> {s.statusLabel}
              </span>
              {s.tracking && (
                <span className="adm-suborder-track">
                  {s.tracking.carrier} · {s.tracking.number}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Seller progress at a glance in the order centre. The wording comes from the
// server's state machine; only the tone is decided here.
function suborderState(status) {
  if (status === "delivered") return "ok";
  if (status === "cancelled") return "danger";
  if (["dispatched", "out_for_delivery"].includes(status)) return "cool";
  return "amber";
}

function ProductStatusPill({ status }) {
  const map = {
    pending: ["Pending review", "amber"],
    approved: ["Approved", "ok"],
    rejected: ["Rejected", "danger"],
  };
  const [label, state] = map[status] || map.pending;
  return (
    <span className="adm-pill" data-state={state}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}

function ProductRow({ p, onOpen }) {
  return (
    <button onClick={() => onOpen(p)} className="adm-card adm-product">
      <span className="adm-product-main">
        <span className="adm-thumb" aria-hidden="true">
          {p.image ? <img src={p.image} alt="" /> : <Package size={17} />}
        </span>
        <span style={{ minInlineSize: 0 }}>
          <span className="adm-product-name" style={{ display: "block" }}>
            {p.name}
          </span>
          <span className="adm-product-sub" style={{ display: "block" }}>
            {p.companyName} · Seller price ₹{(p.companySellingPrice ?? 0).toLocaleString("en-IN")}
          </span>
        </span>
      </span>
      <span className="adm-product-tail">
        <span className="adm-price">₹{(p.finalSellingPrice ?? 0).toLocaleString("en-IN")}</span>
        <ProductStatusPill status={p.approvalStatus} />
      </span>
    </button>
  );
}

// Full review view: the seller's price, the admin's editable Clisus amount and
// a live preview of the final price the buyer will pay. Approve publishes at
// that final price; reject keeps it off the catalogue.
function ProductReview({ p, amount, setAmount, history, busy, onApprove, onReject, onSavePrice, onBack }) {
  const amt = Number(amount) || 0;
  const finalPrice = (p.companySellingPrice || 0) + amt;
  const isApproved = p.approvalStatus === "approved";
  return (
    <section className="adm-panel adm-review">
      <div className="adm-review-head">
        <button onClick={onBack} aria-label="Back to product list" className="adm-btn adm-btn-ghost">
          <ArrowLeft aria-hidden="true" />
        </button>
        <div className="adm-review-head-body">
          <p className="adm-review-name">{p.name}</p>
          <p className="adm-review-sub">
            {p.companyName}
            {p.companyCity ? ` · ${p.companyCity}` : ""} · submitted{" "}
            {new Date(p.createdAt).toLocaleString("en-IN")}
          </p>
        </div>
        <ProductStatusPill status={p.approvalStatus} />
      </div>

      <div className="adm-review-grid">
        {/* four-row price table — the live preview */}
        <div className="adm-price-table">
          {/* the seller only declares its own price; a legacy cost price shows
              only when one was recorded */}
          {p.costPrice != null && (
            <div className="adm-price-row">
              <span className="adm-price-label">Product cost price</span>
              <span className="adm-price-value">₹{p.costPrice.toLocaleString("en-IN")}</span>
            </div>
          )}
          <div className="adm-price-row">
            <span className="adm-price-label">Seller price</span>
            <span className="adm-price-value">₹{(p.companySellingPrice ?? 0).toLocaleString("en-IN")}</span>
          </div>
          <div className="adm-price-row" data-tone="amount">
            <label htmlFor="clisus-amount" className="adm-price-label">
              Clisus additional amount
            </label>
            <div className="adm-amount">
              <span>₹</span>
              <input
                id="clisus-amount"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                disabled={busy}
              />
            </div>
          </div>
          <div className="adm-price-row" data-tone="total">
            <span className="adm-price-label">Final selling price</span>
            <span className="adm-price-value">₹{finalPrice.toLocaleString("en-IN")}</span>
          </div>
        </div>

        {/* actions + context */}
        <div className="adm-review-side">
          <div className="adm-facts">
            <p>
              <b>Category:</b> {p.category}
            </p>
            <p>
              <b>Stock:</b> {p.stock == null ? "not set" : p.stock}
            </p>
            {isApproved && p.approvedAt && (
              <p>
                <b>Approved:</b> {new Date(p.approvedAt).toLocaleString("en-IN")}
              </p>
            )}
          </div>
          {p.approvalStatus === "pending" ? (
            <div className="adm-review-actions">
              <button disabled={busy} onClick={onApprove} className="adm-btn adm-btn-primary">
                {busy ? <Loader2 className="adm-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}{" "}
                Approve &amp; publish
              </button>
              <button disabled={busy} onClick={onReject} className="adm-btn adm-btn-quiet">
                <XCircle aria-hidden="true" /> Reject
              </button>
            </div>
          ) : (
            <div className="adm-review-actions">
              <button disabled={busy} onClick={onSavePrice} className="adm-btn adm-btn-primary">
                {busy ? <Loader2 className="adm-spin" aria-hidden="true" /> : <Check aria-hidden="true" />}{" "}
                Save Clisus amount
              </button>
              {p.approvalStatus === "rejected" && (
                <button disabled={busy} onClick={onApprove} className="adm-btn adm-btn-secondary">
                  Approve &amp; publish
                </button>
              )}
            </div>
          )}
          <p className="adm-note">
            Buyers see only the final price — cost and Clisus amounts never leave the admin side. Every
            change is recorded in the price history.
          </p>
        </div>
      </div>

      {/* pricing audit trail */}
      <div className="adm-history">
        <p className="adm-history-title">
          <History size={13} aria-hidden="true" /> Price history
        </p>
        {!history ? (
          <Loading label="Loading…" />
        ) : history.length === 0 ? (
          <p className="adm-note" style={{ marginBlockStart: 8 }}>
            No price changes recorded yet.
          </p>
        ) : (
          <ul>
            {history.map((h) => (
              <li key={h.id}>
                <span className="adm-history-what">
                  {h.previousPriceDisplay ? `${h.previousPriceDisplay} → ` : "First approval: "}
                  <b>{h.newPriceDisplay}</b>
                  <span className="adm-tag">{h.changeType.replace("_", " ")}</span>
                </span>
                <span className="adm-history-when">
                  {h.changedByName || "system"} · {new Date(h.createdAt).toLocaleString("en-IN")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
