import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, Clock3, X } from "lucide-react";
import { useStore } from "../store.jsx";

export default function EnquiryModal({ open, onClose, title }) {
  const { showToast } = useStore();
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (open) setDone(false);
  }, [open]);

  const submit = (e) => {
    e.preventDefault();
    setDone(true);
    showToast("Requirement submitted — sellers will reach out shortly");
    setTimeout(onClose, 1800);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 18 }}
            transition={{ duration: 0.22 }}
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-md rounded-3xl bg-white p-7 shadow-2xl"
          >
            <button onClick={onClose} aria-label="Close" className="absolute right-4 top-4 rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-forest-950">
              <X size={18} />
            </button>

            {done ? (
              <div className="py-8 text-center">
                <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 260, damping: 18 }}>
                  <CheckCircle2 size={54} className="mx-auto text-eco-500" />
                </motion.div>
                <h3 className="mt-4 text-xl font-extrabold tracking-tight text-slate-950">Request received!</h3>
                <p className="mt-1.5 text-[13.5px] text-muted">Verified sellers will contact you with quotes.</p>
              </div>
            ) : (
              <>
                <h3 className="pr-8 text-xl font-extrabold tracking-tight text-slate-950">{title || "Post Your Requirement"}</h3>
                <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-muted">
                  <Clock3 size={13} className="text-forest-500" /> Average first quote within 24 hours · Free for buyers
                </p>
                <form onSubmit={submit} className="mt-5 grid gap-3.5">
                  <label className="grid gap-1.5 text-[12.5px] font-bold text-slate-900">
                    Your name
                    <input required placeholder="e.g. Rahul Sharma" className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13.5px] font-normal outline-none transition focus:border-slate-400 focus:ring-4 focus:ring-slate-100" />
                  </label>
                  <label className="grid gap-1.5 text-[12.5px] font-bold text-slate-900">
                    Email or phone
                    <input required placeholder="you@company.com / +91…" className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13.5px] font-normal outline-none transition focus:border-slate-400 focus:ring-4 focus:ring-slate-100" />
                  </label>
                  <label className="grid gap-1.5 text-[12.5px] font-bold text-slate-900">
                    What do you need?
                    <textarea required rows={3} placeholder="Equipment type, capacity, compliance target (CPCB/ZLD/net-zero), quantity, budget…" className="resize-none rounded-xl border border-slate-200 px-3.5 py-2.5 text-[13.5px] font-normal outline-none transition focus:border-slate-400 focus:ring-4 focus:ring-slate-100" />
                  </label>
                  <button type="submit" className="mt-1 w-full rounded-xl bg-slate-950 py-3.5 text-[14px] font-bold text-white transition hover:bg-slate-800 active:scale-[0.99]">
                    Submit Requirement
                  </button>
                  <p className="text-center text-[11px] text-muted">By submitting you agree to be contacted by verified sellers.</p>
                </form>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
