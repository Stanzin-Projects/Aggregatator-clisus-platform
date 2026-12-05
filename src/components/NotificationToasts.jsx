import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { notificationMeta, timeAgo } from "./notificationMeta.js";

/*
 * Live "new notification" toasts, rendered by the notification provider rather
 * than the store context (the provider wraps the app's data layer).
 * At most three stack up; each is dismissed after a few seconds and a click
 * opens the related page through the hash router.
 */

const LIFETIME_MS = 6000;

export default function NotificationToasts({ toasts, onDismiss, onOpen }) {
  return (
    <div
      className="pointer-events-none fixed bottom-5 right-4 z-[80] flex w-[min(340px,calc(100vw-2rem))] flex-col gap-2"
      aria-live="polite"
      aria-atomic="false"
    >
      <AnimatePresence initial={false}>
        {toasts.map((n) => {
          const meta = notificationMeta(n.type);
          const Icon = meta.Icon;
          return (
            <motion.div
              key={n.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="pointer-events-auto flex gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-lift"
            >
              <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${meta.tone}`}>
                <Icon size={15} />
              </span>
              <button onClick={() => onOpen(n)} className="min-w-0 flex-1 text-left">
                <p className="text-[10px] font-black uppercase tracking-wide text-slate-400">
                  {meta.label} · {timeAgo(n.createdAt)}
                </p>
                <p className="truncate text-[13px] font-bold text-slate-900">{n.title}</p>
                {n.body && <p className="line-clamp-2 text-[12px] text-slate-500">{n.body}</p>}
              </button>
              <button
                onClick={() => onDismiss(n.id)}
                aria-label="Dismiss notification"
                className="h-6 w-6 shrink-0 self-start rounded-md text-slate-300 transition hover:bg-slate-100 hover:text-slate-600"
              >
                <X size={13} className="mx-auto" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export { LIFETIME_MS };
