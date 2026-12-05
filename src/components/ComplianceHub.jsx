import { useState } from "react";
import { motion } from "motion/react";
import {
  ArrowRight, BadgeCheck, Building2, CheckCircle2, Droplets, Factory,
  Leaf, ShieldCheck,
} from "lucide-react";
import { COMPLIANCE_STANDARDS } from "../data/compliance.js";

const ICONS = { factory: Factory, droplets: Droplets, leaf: Leaf };

export default function ComplianceHub({ onEnquire }) {
  const [tab, setTab] = useState("cpcb");
  const std = COMPLIANCE_STANDARDS.find((s) => s.id === tab);
  const StdIcon = ICONS[std.icon];

  return (
    <div className="bg-white">
      {/* header band — light editorial */}
      <section className="relative overflow-hidden border-b border-slate-100 bg-slate-50/60 py-14 md:py-16">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-forest-50 blur-3xl" />
        </div>
        <div className="relative mx-auto max-w-7xl px-4">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="mx-auto max-w-3xl text-center"
          >
            <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-forest-200 bg-white px-3.5 py-1.5 text-[11.5px] font-bold uppercase tracking-[0.14em] text-forest-700">
              <ShieldCheck size={13} /> Compliance Hub
            </p>
            <h1 className="text-balance text-3xl font-extrabold leading-tight tracking-tight text-slate-900 md:text-[42px]">
              Pass every inspection — CPCB, ZLD &amp; ISO 14001
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-[14.5px] leading-relaxed text-slate-600">
              Plain-language guides to India&apos;s environmental compliance frameworks, each paired with a curated
              equipment bundle so you can go from &ldquo;what applies to us?&rdquo; to a purchase order in one afternoon.
            </p>
          </motion.div>
        </div>
      </section>

      {/* standard tabs */}
      <section className="scroll-mt-32 border-b border-slate-100 bg-white">
        <div className="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-4 py-3">
          {COMPLIANCE_STANDARDS.map((s) => {
            const TabIcon = ICONS[s.icon];
            return (
              <button
                key={s.id}
                onClick={() => { setTab(s.id); }}
                className={`flex shrink-0 items-center gap-2 rounded-xl border px-4 py-2.5 text-[13px] font-bold transition ${
                  tab === s.id
                    ? "border-slate-950 bg-slate-950 text-white shadow-card"
                    : "border-slate-200 text-slate-700 hover:border-slate-400 hover:bg-white"
                }`}
              >
                <TabIcon size={15} />
                {s.name}
              </button>
            );
          })}
        </div>
      </section>

      {/* standard detail */}
      <section className="mx-auto max-w-7xl px-4 py-12">
        <motion.div
          key={std.id}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
        >
          <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr]">
            <div>
              <p className={`inline-flex items-center gap-2 rounded-full bg-gradient-to-r ${std.accent} px-3.5 py-1.5 text-[11px] font-black uppercase tracking-[0.12em] text-white`}>
                <StdIcon size={13} /> {std.full}
              </p>
              <h2 className="mt-4 text-balance text-2xl font-extrabold tracking-tight text-forest-950 md:text-3xl">
                {std.summary}
              </h2>
              <p className="mt-4 flex items-start gap-2 rounded-2xl border border-forest-100 bg-forest-50 p-4 text-[13px] text-forest-900">
                <Building2 size={16} className="mt-0.5 shrink-0 text-forest-500" />
                <span><b>Who needs this:</b> {std.who}</span>
              </p>
            </div>

            {/* requirements checklist */}
            <div className="rounded-3xl border border-slate-200 bg-slate-50/60 p-6">
              <h3 className="mb-4 flex items-center gap-2 text-[14px] font-extrabold uppercase tracking-wider text-forest-950">
                <CheckCircle2 size={16} className="text-eco-600" /> What you must have in place
              </h3>
              <ul className="space-y-2.5">
                {std.requirements.map((r, i) => (
                  <motion.li
                    key={r}
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.3, delay: i * 0.05 }}
                    className="flex items-start gap-2.5 text-[13px] leading-snug text-slate-700"
                  >
                    <BadgeCheck size={15} className="mt-0.5 shrink-0 text-eco-500" />
                    {r}
                  </motion.li>
                ))}
              </ul>
            </div>
          </div>

          {/* custom requirement CTA */}
          <div className="mt-8 flex flex-col items-center justify-between gap-4 rounded-3xl bg-slate-950 p-6 text-white sm:flex-row md:p-8">
            <div className="text-center sm:text-left">
              <h3 className="text-lg font-extrabold tracking-tight">Need a turnkey plant instead?</h3>
              <p className="mt-1 max-w-lg text-[13px] text-forest-200">
                ETPs, ZLD trains, OCEMS stations and rooftop solar are quoted by verified OEM engineers — with
                drawings and timelines, not just catalogue pages.
              </p>
            </div>
            <button
              onClick={() => onEnquire(`${std.name} requirement`)}
              className="group flex w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-eco-500 px-6 py-3.5 text-[14px] font-bold text-forest-950 shadow-glow transition hover:bg-eco-400 sm:w-auto"
            >
              Get a compliance quote
              <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" />
            </button>
          </div>
        </motion.div>
      </section>
    </div>
  );
}
