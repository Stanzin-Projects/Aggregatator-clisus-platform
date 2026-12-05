import { useState } from "react";
import { motion } from "motion/react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { SECTORS } from "../data/catalog.js";
import { imgFallback } from "../data/ui.js";
import ProductCard from "./ProductCard.jsx";

export default function SectorExplorer({ onEnquire, onOpenCategory, products = [] }) {
  const [active, setActive] = useState(0);
  const sector = SECTORS[active];
  // Live listings uploaded by registered companies in this sector's categories
  const sectorProducts = products.filter((p) => sector.categories.includes(p.cat));

  return (
    <section id="sectors" className="bg-white py-16 lg:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <p className="text-[11.5px] font-bold uppercase tracking-[0.18em] text-forest-600">Shop by sector</p>
            <h2 className="mt-3 text-balance text-3xl font-extrabold tracking-tight text-slate-900 md:text-4xl">
              Nine specialist marketplaces, one account
            </h2>
            <p className="mt-4 text-[14.5px] leading-relaxed text-slate-600">
              Jump straight to the equipment your plant needs — every sector is stocked by audited manufacturers with compliance documentation.
            </p>
          </div>
          <button
            onClick={() => onEnquire("General requirement")}
            className="group inline-flex items-center gap-2 text-[14px] font-bold text-forest-800 transition hover:text-forest-600"
          >
            Talk to a sourcing expert
            <ArrowRight size={15} className="transition-transform group-hover:translate-x-1" />
          </button>
        </div>

        {/* sector switcher — scrollable pills on mobile */}
        <div className="no-scrollbar -mx-4 mb-8 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="tablist" aria-label="Product sectors">
          {SECTORS.map((s, i) => (
            <button
              key={s.id}
              role="tab"
              aria-selected={active === i}
              onClick={() => setActive(i)}
              className={`shrink-0 rounded-full px-4 py-2.5 text-[13px] font-bold transition ${
                active === i
                  ? "bg-slate-900 text-white shadow-lift"
                  : "border border-slate-200 bg-white text-slate-600 hover:border-forest-300 hover:text-forest-800"
              }`}
            >
              {s.name}
            </button>
          ))}
        </div>

        {/* active sector panel — keyed fade-in on switch (no exit choreography) */}
        <motion.div
          key={sector.id}
          id={`sector-${sector.id}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.25 }}
          className="grid gap-6 lg:grid-cols-[360px_1fr]"
        >
            {/* dark editorial panel */}
            <div className="relative min-h-64 overflow-hidden rounded-3xl bg-slate-950 shadow-lift lg:min-h-full">
              <img
                src={sector.promo}
                onError={imgFallback}
                alt={sector.name}
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover opacity-45"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-forest-950 via-forest-950/50 to-transparent" />
              <div className="relative flex h-full min-h-64 flex-col justify-end p-6 text-white lg:p-7">
                <h3 className="text-2xl font-extrabold tracking-tight">{sector.name}</h3>
                <p className="mt-2 max-w-xs text-[13px] leading-relaxed text-forest-100">{sector.tagline}</p>
                <button
                  onClick={() => onOpenCategory?.(sector.name)}
                  className="group mt-5 inline-flex w-fit items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13px] font-bold text-forest-950 transition hover:bg-eco-200"
                >
                  Explore {sector.name}
                  <ArrowUpRight size={15} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>
              </div>
            </div>

            {/* right column: category chips + product grid */}
            <div className="min-w-0">
              <div className="mb-5 flex flex-wrap gap-2">
                {sector.tiles.map((t) => (
                  <button
                    key={t.name}
                    onClick={() => onOpenCategory?.(t.name)}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3.5 py-2 text-[12px] font-semibold text-slate-600 transition hover:border-forest-300 hover:bg-forest-50 hover:text-forest-800"
                  >
                    {t.name}
                  </button>
                ))}
              </div>
              {sectorProducts.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {sectorProducts.map((p, i) => (
                    <ProductCard key={p.id} product={p} index={i} />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-start justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-6 sm:min-h-52">
                  <p className="text-[14px] font-bold text-slate-700">No live listings in {sector.name} yet</p>
                  <p className="mt-1 max-w-sm text-[12.5px] leading-relaxed text-slate-500">
                    Every product here is uploaded by a registered company. Be the first — or post a
                    requirement and verified sellers respond with quotes.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-2.5">
                    <button
                      onClick={() => onOpenCategory?.(sector.name)}
                      className="rounded-xl bg-slate-950 px-4 py-2.5 text-[13px] font-bold text-white transition hover:bg-slate-800"
                    >
                      Browse {sector.name}
                    </button>
                    <button
                      onClick={() => onEnquire(`Explore ${sector.name} sector`)}
                      className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-[13px] font-bold text-slate-700 transition hover:border-slate-400"
                    >
                      Post a requirement
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
      </div>
    </section>
  );
}
