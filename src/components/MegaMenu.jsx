import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { imgFallback } from "../data/ui.js";

export default function MegaMenu({ open, categories, onOpenCategory, onClose }) {
  const [active, setActive] = useState(0);
  const cat = categories[active];
  // Every category/topic opens its public listing; choosing one closes the menu.
  const pick = (name) => {
    onOpenCategory?.(name);
    onClose?.();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: 0.18 }}
          className="absolute left-0 top-full z-50 mt-2 w-[min(1080px,92vw)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        >
          <div className="grid grid-cols-[270px_1fr]">
            {/* L1 rail */}
            <div className="max-h-[480px] overflow-y-auto border-r border-slate-100 bg-slate-50/60 py-2">
              {categories.map((c, i) => (
                <button
                  key={c.name}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => setActive(i)}
                  className={`flex w-full items-center gap-3 border-l-[3px] px-4 py-2.5 text-left text-[13px] transition ${
                    i === active
                      ? "border-slate-900 bg-white font-semibold text-slate-900"
                      : "border-transparent text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  <img src={c.icon} onError={imgFallback} alt="" loading="lazy" decoding="async" className="h-8 w-8 rounded-lg object-cover" />
                  <span className="flex-1 leading-snug">{c.name}</span>
                  <ArrowRight size={14} className={i === active ? "text-slate-900" : "text-slate-300"} />
                </button>
              ))}
            </div>

            {/* right panel */}
            <div className="max-h-[480px] overflow-y-auto p-6" onMouseEnter={(e) => e.stopPropagation()}>
              <div className="mb-4 flex items-center justify-between">
                <p className="text-[13px] font-semibold text-forest-900">
                  {cat.name} <span className="font-normal text-muted">· top categories</span>
                </p>
                <button onClick={() => pick(cat.name)} className="text-[13px] font-semibold text-slate-900 underline underline-offset-4 hover:text-forest-700">
                  View all
                </button>
              </div>

              <div className="mb-5 flex flex-wrap gap-3">
                {cat.featured.map((f) => (
                  <button
                    key={f.name}
                    onClick={() => pick(f.name)}
                    className="flex items-center gap-3 rounded-xl border border-slate-200 p-2 pr-4 transition hover:border-forest-300 hover:shadow-card"
                  >
                    <img src={f.img} onError={imgFallback} alt="" loading="lazy" decoding="async" className="h-11 w-14 rounded-lg object-cover" />
                    <span className="text-[12.5px] font-semibold text-forest-900">{f.name}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-x-6 gap-y-5">
                {cat.groups.map((g) => (
                  <div key={g.title}>
                    <button onClick={() => pick(g.title)} className="mb-1.5 text-left text-[13px] font-bold text-forest-900 hover:text-forest-600">
                      {g.title}
                    </button>
                    <ul className="space-y-1">
                      {g.items.slice(0, 6).map((it) => (
                        <li key={it}>
                          <button onClick={() => pick(it)} className="text-left text-[12.5px] text-slate-500 hover:text-forest-600">
                            {it}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
