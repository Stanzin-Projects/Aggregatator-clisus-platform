import { useEffect, useRef, useState } from "react";
import { AlertCircle, Bell, Calendar, Filter, Info } from "lucide-react";

/*
 * NotificationsFilter — bell + popover with category filtering.
 *
 * Adapted from the shadcn TSX snippet for this codebase:
 *  - plain JavaScript (.jsx): the project has no TypeScript or `@/` alias;
 *  - no Radix / class-variance-authority: the popover is the same lightweight
 *    outside-click + Escape pattern used by `NotificationBell.jsx`, so this
 *    component adds zero dependencies;
 *  - Clisus design tokens (forest/amber/slate) instead of shadcn CSS variables
 *    (`bg-popover`, `text-muted-foreground`), which this app does not define.
 *
 * The public API matches the original: `items` and `placement`.
 */

export const NOTIFICATION_CATEGORIES = [
  { key: "all", label: "All" },
  { key: "updates", label: "Updates" },
  { key: "alerts", label: "Alerts" },
  { key: "reminders", label: "Reminders" },
];

// Demo data used only when the component is rendered without `items`.
const defaultNotifications = [
  {
    id: "1",
    category: "updates",
    icon: <Info className="h-4 w-4" />,
    title: "System Update",
    description: "A new feature has been deployed.",
    time: "just now",
  },
  {
    id: "2",
    category: "alerts",
    icon: <AlertCircle className="h-4 w-4" />,
    title: "Security Alert",
    description: "Suspicious login detected.",
    time: "1h ago",
  },
  {
    id: "3",
    category: "reminders",
    icon: <Calendar className="h-4 w-4" />,
    title: "Meeting Reminder",
    description: "Project sync at 3 PM.",
    time: "2h ago",
  },
  {
    id: "4",
    category: "updates",
    icon: <Info className="h-4 w-4" />,
    title: "Weekly Report",
    description: "Your weekly summary is ready.",
    time: "1d ago",
  },
];

const SIDE = {
  bottom: "right-0 top-12",
  top: "right-0 bottom-12",
  left: "right-12 top-0",
  right: "left-12 top-0",
};

export function NotificationCategoryChips({ value = "all", onChange, className = "" }) {
  return (
    <div className={`flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 ${className}`}>
      {NOTIFICATION_CATEGORIES.map((cat) => (
        <button
          key={cat.key}
          type="button"
          onClick={() => onChange?.(cat.key)}
          aria-pressed={value === cat.key}
          className={`shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-bold transition ${
            value === cat.key ? "bg-forest-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-50"
          }`}
        >
          {cat.label}
        </button>
      ))}
    </div>
  );
}

export default function NotificationsFilter({
  items = defaultNotifications,
  placement = "bottom",
  onSelect,
}) {
  const [selected, setSelected] = useState("all");
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const filteredItems = selected === "all" ? items : items.filter((item) => item.category === selected);
  const label = items.length ? `${items.length} notification${items.length === 1 ? "" : "s"}` : "Notifications";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        title={label}
        className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:border-slate-300"
      >
        <Bell size={17} />
        {items.length > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-white shadow">
            {items.length > 99 ? "99+" : items.length}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute z-50 w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lift ${
            SIDE[placement] || SIDE.bottom
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <h2 className="flex items-center gap-2 text-[13px] font-extrabold text-slate-900">
              <Filter size={14} /> Notifications
            </h2>
          </div>

          <div className="border-b border-slate-100 p-1">
            <NotificationCategoryChips value={selected} onChange={setSelected} className="border-0" />
          </div>

          {filteredItems.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-slate-500">
              No notifications in this category
            </div>
          ) : (
            <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
              {filteredItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onSelect?.(item);
                  }}
                  className="block w-full px-4 py-3 text-left transition hover:bg-slate-50"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 text-[13.5px] font-bold text-slate-900">
                      <span className="shrink-0 text-slate-400">{item.icon}</span>
                      <span className="truncate">{item.title}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-400">{item.time}</span>
                  </div>
                  <p className="text-[12px] leading-relaxed text-slate-500">{item.description}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
