import { motion } from "motion/react";
import { ArrowRight, Cog, Layers, Ruler, ShieldCheck, Truck } from "lucide-react";

const PROOF = [
  { icon: Ruler, title: "Specs to drawings", desc: "OEM engineers respond with dimensioned drawings, not brochure PDFs." },
  { icon: ShieldCheck, title: "Escrow-protected", desc: "Milestone payments held until factory acceptance or delivery." },
  { icon: Truck, title: "Installed at site", desc: "Freight, customs and commissioning coordinated by Clisus partners." },
];

export default function CustomBuild({ onEnquire }) {
  return (
    <section className="bg-slate-50 py-16 lg:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: 0.55 }}
          className="relative overflow-hidden rounded-[2rem] bg-slate-950 p-7 text-white sm:p-10 lg:p-14"
        >
          {/* texture: grid + glow, no rainbow */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 [background-image:linear-gradient(to_right,rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.05)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(ellipse_at_top_right,black_30%,transparent_75%)]"
          />
          <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-eco-500/15 blur-3xl" />

          <div className="relative grid items-start gap-10 lg:grid-cols-2 lg:gap-14">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-eco-400/25 bg-white/[0.06] px-3.5 py-1.5 text-[11.5px] font-bold uppercase tracking-[0.14em] text-eco-300">
                <Cog size={13} /> Custom manufacturing
              </p>
              <h2 className="mt-5 text-balance text-3xl font-extrabold leading-[1.12] tracking-tight md:text-4xl">
                One brief in — competing OEM quotes out.
              </h2>
              <p className="mt-4 max-w-md text-[14.5px] leading-relaxed text-forest-100">
                ETP &amp; STP plants, ZLD systems, rooftop solar, wind–solar hybrids. Share specs once and let verified
                engineers bid for the work — you award the order only when the numbers work.
              </p>

              <div className="mt-8 space-y-4">
                {PROOF.map((f, i) => (
                  <motion.div
                    key={f.title}
                    initial={{ opacity: 0, x: -16 }}
                    whileInView={{ opacity: 1, x: 0 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.4, delay: 0.1 + i * 0.08 }}
                    className="flex gap-3.5"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.07] text-eco-300">
                      <f.icon size={18} />
                    </span>
                    <div>
                      <p className="text-[14px] font-bold">{f.title}</p>
                      <p className="mt-0.5 text-[12.5px] leading-relaxed text-forest-200">{f.desc}</p>
                    </div>
 </motion.div>
                ))}
              </div>

              <button
                onClick={() => onEnquire("Custom machine requirement")}
                className="group mt-9 inline-flex items-center gap-2 rounded-xl bg-eco-500 px-6 py-3.5 text-[15px] font-bold text-forest-950 shadow-glow transition hover:bg-eco-400 active:scale-[0.98]"
              >
                Start a custom request
                <ArrowRight size={17} className="transition-transform group-hover:translate-x-1" />
              </button>
            </div>

            {/* quote comparison — looks like the real product */}
            <div className="lg:pt-2">
              <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur sm:p-6">
                <div className="mb-4 flex items-center justify-between">
                  <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.14em] text-forest-200">
                    <Layers size={14} className="text-eco-300" /> Live quote board
                  </p>
                  <span className="rounded-full bg-eco-500/15 px-2.5 py-1 text-[10.5px] font-black text-eco-300">ETP · 100 KLD · ZLD</span>
                </div>
                <div className="space-y-3">
                  {[
                    { name: "VoltEdge Engg. Works", price: "₹18,50,000", days: "10 weeks", best: true },
                    { name: "AquaPure Systems Pvt Ltd", price: "₹19,90,000", days: "12 weeks" },
                    { name: "HydroFab Industries", price: "₹21,20,000", days: "9 weeks" },
                  ].map((q, i) => (
                    <motion.div
                      key={q.name}
                      initial={{ opacity: 0, x: 26 }}
                      whileInView={{ opacity: 1, x: 0 }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.4, delay: 0.15 + i * 0.12 }}
                      className={`flex items-center justify-between gap-3 rounded-2xl border p-4 ${
                        q.best ? "border-eco-400/50 bg-eco-500/10" : "border-white/10 bg-white/[0.04]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-bold">{q.name}</p>
                        <p className="mt-0.5 text-[11.5px] text-forest-200">incl. installation &amp; 1-yr AMC</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[15px] font-extrabold">{q.price}</p>
                        <p className="text-[11px] text-forest-200">{q.days}</p>
                      </div>
                      {q.best && (
                        <span className="shrink-0 rounded-full bg-eco-400 px-2.5 py-1 text-[10px] font-black text-forest-950">
                          BEST
                        </span>
                      )}
                    </motion.div>
                  ))}
                </div>
                <div className="mt-5 grid grid-cols-3 divide-x divide-white/10 rounded-2xl border border-white/10 bg-white/[0.03] py-3.5 text-center">
                  {[
                    ["48h", "Median first quote"],
                    ["3.2×", "More bids than direct RFQ"],
                    ["₹0", "Cost to buyers"],
                  ].map(([v, l]) => (
                    <div key={l} className="px-2">
                      <p className="text-[17px] font-extrabold text-eco-300">{v}</p>
                      <p className="mt-0.5 text-[10.5px] font-semibold text-forest-200">{l}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
