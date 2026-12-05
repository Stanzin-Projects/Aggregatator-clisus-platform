import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Star } from "lucide-react";
import { TESTIMONIALS } from "../data/ui.js";

export default function Testimonials() {
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setIdx((i) => (i + 1) % TESTIMONIALS.length), 5600);
    return () => clearInterval(t);
  }, []);

  const item = TESTIMONIALS[idx];

  return (
    <section className="bg-white py-16 lg:py-20">
      <div className="mx-auto max-w-4xl px-4 text-center sm:px-6">
        <p className="text-[11.5px] font-bold uppercase tracking-[0.18em] text-forest-600">Trusted by industry</p>
        <h2 className="mt-3 text-balance text-3xl font-extrabold tracking-tight text-slate-900 md:text-4xl">
          Procurement teams run on Clisus
        </h2>

        <div className="relative mt-12 min-h-52">
          <AnimatePresence mode="wait">
            <motion.figure
              key={idx}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.4 }}
              className="mx-auto max-w-2xl"
            >
              <blockquote className="text-balance text-lg font-medium leading-relaxed text-slate-800 md:text-xl">
                “{item.quote}”
              </blockquote>
              <figcaption className="mt-6">
                <div className="mb-3 flex justify-center gap-0.5 text-amber-400">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} size={15} fill="currentColor" />
                  ))}
                </div>
                <p className="text-sm font-bold text-slate-900">{item.name}</p>
                <p className="mt-0.5 text-[12.5px] text-slate-500">{item.role}</p>
              </figcaption>
            </motion.figure>
          </AnimatePresence>
        </div>

        <div className="mt-6 flex justify-center gap-2">
          {TESTIMONIALS.map((_, i) => (
            <button
              key={i}
              onClick={() => setIdx(i)}
              aria-label={`Show testimonial ${i + 1}`}
              className={`h-2 rounded-full transition-all ${i === idx ? "w-7 bg-forest-700" : "w-2 bg-slate-200 hover:bg-slate-300"}`}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
