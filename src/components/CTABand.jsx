import { motion } from "motion/react";
import { ArrowRight } from "lucide-react";

export default function CTABand({ onEnquire }) {
  return (
    <section className="relative overflow-hidden bg-white py-16 lg:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: 0.5 }}
          className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-mint-100 via-forest-50 to-eco-100 px-7 py-12 text-center sm:px-10 lg:py-16"
        >
          <div aria-hidden className="pointer-events-none absolute -left-20 -top-20 h-64 w-64 rounded-full bg-white/60 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-24 -right-16 h-64 w-64 rounded-full bg-forest-200/40 blur-3xl" />

          <div className="relative mx-auto max-w-2xl">
            <h2 className="text-balance text-3xl font-extrabold tracking-tight text-slate-900 md:text-4xl">
              Ready to source the clean way?
            </h2>
            <p className="mx-auto mt-4 max-w-lg text-[14.5px] leading-relaxed text-slate-600">
              Join procurement teams across 140 countries buying EHS, renewable and
              monitoring equipment with escrow protection and GST invoices.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <button
                onClick={() => onEnquire("Custom machine requirement")}
                className="group inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-7 py-3.5 text-[14.5px] font-bold text-white shadow-lift transition hover:bg-slate-800 active:scale-[0.98] sm:w-auto"
              >
                Get a custom quote
                <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" />
              </button>
              <a
                href="#sectors"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-7 py-3.5 text-[14.5px] font-bold text-slate-900 transition hover:border-forest-400 sm:w-auto"
              >
                Explore marketplaces
              </a>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
