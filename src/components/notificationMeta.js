import {
  BadgeCheck,
  Bell,
  Building2,
  Check,
  Clock,
  History,
  MessageCircle,
  Package,
  ShieldAlert,
  ShoppingCart,
  Truck,
  Wallet,
  XCircle,
} from "lucide-react";

/*
 * Presentation metadata for every notification type the server can emit.
 * Keeping it in one place means the bell dropdown and the notification centre
 * can never disagree about an icon or a label.
 */
export const NOTIFICATION_META = {
  // admin
  company_registration: { label: "New company", Icon: Building2, tone: "bg-violet-50 text-violet-600" },
  account_deletion_requested: { label: "Deletion request", Icon: ShieldAlert, tone: "bg-rose-50 text-rose-600" },
  product_submitted: { label: "New product", Icon: Package, tone: "bg-amber-50 text-amber-600" },
  product_resubmitted: { label: "Price review", Icon: Package, tone: "bg-amber-50 text-amber-600" },
  rfq_posted: { label: "New enquiry", Icon: MessageCircle, tone: "bg-sky-50 text-sky-600" },
  order_placed: { label: "Order to verify", Icon: ShoppingCart, tone: "bg-sky-50 text-sky-600" },
  // company
  company_approved: { label: "Company verified", Icon: BadgeCheck, tone: "bg-emerald-50 text-emerald-600" },
  product_approved: { label: "Product approved", Icon: BadgeCheck, tone: "bg-emerald-50 text-emerald-600" },
  product_rejected: { label: "Product rejected", Icon: XCircle, tone: "bg-rose-50 text-rose-600" },
  product_price_updated: { label: "Price updated", Icon: History, tone: "bg-sky-50 text-sky-600" },
  enquiry_received: { label: "Buyer enquiry", Icon: MessageCircle, tone: "bg-sky-50 text-sky-600" },
  order_received: { label: "New order", Icon: ShoppingCart, tone: "bg-emerald-50 text-emerald-600" },
  // buyer
  quotation_received: { label: "Quotation received", Icon: MessageCircle, tone: "bg-indigo-50 text-indigo-600" },
  quotation_accepted: { label: "Quotation accepted", Icon: Check, tone: "bg-emerald-50 text-emerald-600" },
  quotation_rejected: { label: "Quotation rejected", Icon: XCircle, tone: "bg-rose-50 text-rose-600" },
  order_confirmation: { label: "Order confirmed", Icon: ShoppingCart, tone: "bg-emerald-50 text-emerald-600" },
  order_status_updated: { label: "Order status", Icon: Truck, tone: "bg-sky-50 text-sky-600" },
  order_cancelled: { label: "Order cancelled", Icon: XCircle, tone: "bg-rose-50 text-rose-600" },
  order_reminder: { label: "Fulfilment reminder", Icon: Clock, tone: "bg-amber-50 text-amber-600" },
  product_changes_requested: { label: "Changes requested", Icon: ShieldAlert, tone: "bg-amber-50 text-amber-600" },
  payment_succeeded: { label: "Payment received", Icon: Wallet, tone: "bg-emerald-50 text-emerald-600" },
  payment_failed: { label: "Payment failed", Icon: Wallet, tone: "bg-rose-50 text-rose-600" },
  settlement_updated: { label: "Settlement", Icon: Wallet, tone: "bg-sky-50 text-sky-600" },
  account_alert: { label: "Account", Icon: ShieldAlert, tone: "bg-rose-50 text-rose-600" },
  test: { label: "Test", Icon: Bell, tone: "bg-slate-100 text-slate-500" },
};

export const notificationMeta = (type) =>
  NOTIFICATION_META[type] || { label: type, Icon: Bell, tone: "bg-slate-100 text-slate-500" };

/*
 * Coarse categories used by the notification centre filter. They group the
 * fine-grained server types so the UI never hard-codes type lists:
 *  - alerts    → something was rejected or needs attention
 *  - reminders → a new request/order is waiting on the reader
 *  - updates   → informational state changes
 * `all` is expressed as an empty list (no `types` filter is sent).
 */
export const NOTIFICATION_CATEGORY_TYPES = {
  updates: [
    "company_registration",
    "company_approved",
    "product_submitted",
    "product_resubmitted",
    "product_approved",
    "product_price_updated",
    "order_placed",
    "order_confirmation",
  ],
  alerts: [
    "product_rejected",
    "product_changes_requested",
    "quotation_rejected",
    "order_cancelled",
    "payment_failed",
    "account_alert",
  ],
  reminders: [
    "rfq_posted",
    "enquiry_received",
    "quotation_received",
    "quotation_accepted",
    "order_received",
    "order_status_updated",
    "order_reminder",
    "payment_succeeded",
    "settlement_updated",
  ],
};

export const typesForCategory = (key) => NOTIFICATION_CATEGORY_TYPES[key] || [];

export function timeAgo(ts) {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
