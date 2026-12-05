import { useRef } from "react";
import { motion } from "motion/react";
import { ArrowRight, ChevronLeft, ChevronRight, Factory, FileText, PackageCheck } from "lucide-react";
import ProductCard from "./ProductCard.jsx";

const STEPS = [
  {
    icon: FileText,
    title: "Share your requirement",
    desc: "Browse 3,000+ products or post specs — capacity, compliance targets, site conditions.",
  },
  {
    icon: Factory,
    title: "Compare verified quotes",
    desc: "Audited manufacturers respond with pricing, drawings and timelines. Negotiate on-platform.",
  },
  {
    icon: PackageCheck,
    title: "Order with escrow",
    desc: "Funds release only after delivery confirmation — in India or 140 export countries.",
  },
];

export default function Capabilities({ onEnquire, onBrowseAll, products = [] }) {
  const rail = useRef(null);
  const scroll = (dir) => rail.current?.scrollBy({ left: dir * 560, behavior: "smooth" });

  return (
    <section id="capabilities" className="border-y border-slate-100 bg-slate-50/60 py-16 lg:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        {/* process — numbered, hairline-connected */}
        <div className="grid gap-10 lg:grid-cols-[minmax(0,320px)_1fr] lg:gap-14">
          <div>
            <p className="text-[11.5px] font-bold uppercase tracking-[0.18em] text-forest-600">How Clisus works</p>
            <h2 className="mt-3 text-balance text-3xl font-extrabold tracking-tight text-slate-900 md:text-4xl">
              Procurement in three honest steps
            </h2>
            <p className="mt-4 max-w-sm text-[14px] leading-relaxed text-slate-600">
              No catalog clutter — a guided path from requirement to running system, with every supplier audited before they quote.
            </p>
            <button
              onClick={() => onEnquire("Custom machine requirement")}
              className="group mt-6 inline-flex items-center gap-2 text-[14px] font-bold text-forest-800 transition hover:text-forest-600"
            >
              Post your requirement — free
              <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            {STEPS.map((s, i) => (
              <motion.div
                key={s.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.45, delay: i * 0.1 }}
                className="relative rounded-2xl border border-slate-200 bg-white p-6 shadow-card transition hover:-translate-y-1 hover:shadow-lift"
              >
                <span className="text-[11px] font-black tracking-[0.2em] text-forest-500">STEP {i + 1}</span>
                <div className="mt-4 flex h-11 w-11 items-center justify-center rounded-xl bg-forest-50 text-forest-700">
                  <s.icon size={20} />
                </div>
                <h3 className="mt-4 text-[15.5px] font-bold text-slate-900">{s.title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">{s.desc}</p>
                {i < 2 && (
                  <span
                    aria-hidden
                    className="absolute -right-2.5 top-1/2 hidden h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-300 sm:flex"
                  >
                    <ChevronRight size={12} />
                  </span>
                )}
              </motion.div>
            ))}
          </div>
        </div>

        {/* curated picks — quiet rail, no deal-bazaar pastels */}
        {products.length > 0 && (
        <div className="mt-16 lg:mt-20">
          <div className="mb-6 flex items-end justify-between gap-4">
            <div>
              <p className="text-[11.5px] font-bold uppercase tracking-[0.18em] text-forest-600">Curated this week</p>
              <h2 className="mt-3 text-balance text-2xl font-extrabold tracking-tight text-slate-900 md:text-3xl">
                Equipment teams are sourcing right now
              </h2>
            </div>
            <div className="hidden shrink-0 gap-2 sm:flex">
              <button onClick={() => scroll(-1)} aria-label="Previous products" className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-card transition hover:border-forest-300 hover:text-forest-700">
                <ChevronLeft size={17} />
              </button>
              <button onClick={() => scroll(1)} aria-label="Next products" className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-card transition hover:border-forest-300 hover:text-forest-700">
                <ChevronRight size={17} />
              </button>
              <button
                onClick={() => onBrowseAll?.()}
                className="ml-1 hidden items-center gap-2 rounded-full bg-slate-950 px-5 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800 lg:inline-flex"
              >
                Browse all
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
          <div ref={rail} className="rail -mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
            {products.map((p, i) => (
              <div key={p.id} className="w-[218px] shrink-0 snap-start sm:w-[236px]">
                <ProductCard product={p} index={i} />
              </div>
            ))}
          </div>
        </div>
        )}
      </div>
    </section>
  );
}
