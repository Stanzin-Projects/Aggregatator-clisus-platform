import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  ChevronRight,
  Clock3,
  FileText,
  Globe,
  HardHat,
  LayoutGrid,
  Leaf,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Sprout,
  Sun,
  Truck,
  Users,
  Wind,
} from "lucide-react";

// Rotating third headline line — the text animation is kept from the old hero.
const ROTATING_LINES = [
  "Solar. Safety. Sustainability.",
  "Scrubbers to solar street lights.",
  "Escrow-protected, always.",
];

// `category` is the catalogue's own category name (the value listings carry in
// `cat`), so each rail item can open the marketplace already scoped to it.
const HERO_CATEGORIES = [
  { icon: HardHat, name: "EHS & Safety", sub: "Explore products", category: "Environmental Health & Safety", chip: "bg-amber-100 text-amber-700" },
  { icon: Sun, name: "Renewable Energy", sub: "Solar, Wind & More", category: "Renewable Energy", chip: "bg-forest-100 text-forest-700" },
  { icon: Wind, name: "Air Quality", sub: "Monitoring Solutions", category: "Environmental Monitoring", chip: "bg-sky-100 text-sky-700" },
  { icon: Sprout, name: "Climate Tech", sub: "Innovative Solutions", category: "Climate & Carbon Tech", chip: "bg-eco-100 text-eco-700" },
];

const TRUST_POINTS = [
  { icon: BadgeCheck, title: "Verified & Trusted", sub: "Only quality-assured suppliers" },
  { icon: Lock, title: "Secure Transactions", sub: "Escrow protection on every order" },
  { icon: Globe, title: "Global Reach", sub: "Shipping to 140+ countries" },
];

const HERO_STATS = [
  { icon: ShieldCheck, value: "3,000+", label: "Products" },
  { icon: Users, value: "600+", label: "Verified Manufacturers" },
  { icon: Globe, value: "140+", label: "Countries Served" },
  { icon: Clock3, value: "24h", label: "First Quote Guarantee" },
];

const LOGOS = [
  { name: "adani", cls: "text-[19px] font-extrabold lowercase tracking-tight" },
  { name: "TATA", cls: "text-[15px] font-black tracking-[0.18em]" },
  { name: "vedanta", cls: "text-[17px] font-semibold lowercase" },
  { name: "WÄRTSILÄ", cls: "text-[12.5px] font-bold tracking-[0.12em]" },
  { name: "LARSEN & TOUBRO", cls: "text-[10px] font-bold tracking-[0.08em]" },
];

const ASSURANCES = [
  { icon: ShieldCheck, label: "Escrow-protected orders" },
  { icon: FileText, label: "GST invoices" },
  { icon: Truck, label: "PAN-India freight" },
];

// Chips orbiting the Clisus hub in the right-hand illustration panel.
const ORBIT_CHIPS = [
  { icon: BadgeCheck, label: "Verified Manufacturers", pos: "left-[3%] top-[7%]" },
  { icon: LayoutGrid, label: "Diverse Product Categories", pos: "right-[3%] top-[5%]" },
  { icon: SlidersHorizontal, label: "Smart Comparison", pos: "left-[1.5%] top-1/2 -translate-y-1/2" },
  { icon: Lock, label: "Secure Transactions", pos: "right-[1.5%] top-1/2 -translate-y-1/2" },
  { icon: Truck, label: "Global Delivery", pos: "right-[10%] bottom-[8%]" },
];

// Connector lines radiating from the Clisus hub — endpoints match ORBIT_CHIPS.
// Endpoints are in the svg's 0–100 viewBox; the hub sits at (50,50).
const HUB_LINES = [
  { x1: 50, y1: 50, x2: 17, y2: 15 },
  { x1: 50, y1: 50, x2: 83, y2: 13 },
  { x1: 50, y1: 50, x2: 9, y2: 50 },
  { x1: 50, y1: 50, x2: 91, y2: 50 },
  { x1: 50, y1: 50, x2: 76, y2: 85 },
];

const fadeUp = (delay) => ({
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.5, delay },
});

export default function Hero({ onEnquire, onOpenCategory }) {
  const [line, setLine] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setLine((i) => (i + 1) % ROTATING_LINES.length), 3600);
    return () => clearInterval(t);
  }, []);

  return (
    <section id="top" className="relative overflow-hidden bg-gradient-to-b from-mint-50 via-white to-white">
      {/* soft brand blobs */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-forest-50 blur-3xl" />
        <div className="absolute -right-24 top-24 h-80 w-80 rounded-full bg-mint-100 blur-3xl" />
      </div>

      <div className="relative mx-auto max-w-[1400px] px-4 pt-10 sm:px-6 lg:px-8 lg:pt-14">
        <div className="grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-8 xl:grid-cols-[1.02fr_1.12fr] xl:gap-10">
          {/* ── copy column ─────────────────────────────────────────── */}
          <div className="flex flex-col justify-center">
            <motion.div
              {...fadeUp(0)}
              className="inline-flex w-fit items-center gap-2 rounded-full border border-forest-200 bg-forest-50 px-3.5 py-1.5"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-forest-100 text-forest-700">
                <Leaf size={11} />
              </span>
              <span className="text-[11.5px] font-bold uppercase tracking-[0.14em] text-forest-800">
                Climate-tech B2B marketplace
              </span>
            </motion.div>

            {/* two-tone static headline + rotating animated line */}
            <motion.h1 {...fadeUp(0.06)} className="mt-6 tracking-tight">
              <span className="block text-[clamp(34px,4.2vw,50px)] font-extrabold leading-[1.08] text-slate-900">
                One Marketplace.
              </span>
              <span className="block text-[clamp(34px,4.2vw,50px)] font-extrabold leading-[1.08] text-forest-700">
                Endless Climate Solutions.
              </span>
              <span
                aria-live="polite"
                className="mt-2.5 block min-h-[1.6em] text-[19px] font-bold leading-snug text-forest-500 sm:text-[22px] xl:text-[25px]"
              >
                <AnimatePresence mode="wait">
                  <motion.span
                    key={line}
                    initial={{ opacity: 0, y: 16 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -16 }}
                    transition={{ duration: 0.45, ease: "easeOut" }}
                    className="block"
                  >
                    {ROTATING_LINES[line]}
                  </motion.span>
                </AnimatePresence>
              </span>
            </motion.h1>

            <motion.p
              {...fadeUp(0.12)}
              className="mt-5 max-w-xl text-[15px] leading-relaxed text-slate-600 sm:text-base"
            >
              Source EHS, renewable energy and environmental-monitoring products from verified
              manufacturers worldwide. Compare, negotiate and buy — all in one secure platform.
            </motion.p>

            <motion.div
              {...fadeUp(0.18)}
              className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center"
            >
              <button
                onClick={() => onEnquire("Custom machine requirement")}
                className="group inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-6 py-3.5 text-[14.5px] font-bold text-white shadow-lift transition hover:bg-slate-800 active:scale-[0.98]"
              >
                Source Products
                <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" />
              </button>
              <a
                href="#capabilities"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-6 py-3.5 text-[14.5px] font-bold text-slate-900 transition hover:border-forest-400 hover:text-forest-800"
              >
                <SlidersHorizontal size={16} className="text-forest-600" />
                Explore Capabilities
              </a>
            </motion.div>

            {/* trust trio */}
            <motion.ul {...fadeUp(0.24)} className="mt-10 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:gap-x-7 sm:gap-y-4">
              {TRUST_POINTS.map((t) => (
                <li key={t.title} className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-forest-700 shadow-card">
                    <t.icon size={17} />
                  </span>
                  <span>
                    <span className="block text-[13px] font-bold leading-tight text-slate-900">{t.title}</span>
                    <span className="block text-[11.5px] leading-tight text-slate-500">{t.sub}</span>
                  </span>
                </li>
              ))}
            </motion.ul>
          </div>

          {/* ── visual column: hub illustration + category rail ─────── */}
          <motion.div
            initial={{ opacity: 0, scale: 0.985 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.65, delay: 0.1 }}
            className="flex items-center"
          >
            <div className="w-full rounded-[24px] border border-slate-200/80 bg-white p-2.5 shadow-lift sm:p-3">
              <div className="flex items-stretch gap-2.5">
                {/* illustration panel */}
                <div className="relative min-h-[300px] flex-1 overflow-hidden rounded-2xl border border-slate-100 bg-gradient-to-br from-mint-100/70 via-white to-forest-50 sm:min-h-[360px] xl:min-h-[400px]">
                  {/* dashed connectors — dashes flow outward from the hub,
                      with a red pulse travelling each line */}
                  <svg
                    aria-hidden
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 h-full w-full"
                  >
                    <g stroke="var(--color-forest-300)" strokeWidth="0.35" strokeDasharray="1.6 1.6" fill="none">
                      {HUB_LINES.map((l, i) => (
                        <line key={i} {...l} className="hero-flow-line" style={{ animationDelay: `${i * -0.32}s` }} />
                      ))}
                    </g>
                    <g fill="var(--color-forest-600)">
                      {HUB_LINES.map((l, i) => (
                        <circle key={i} r="1.1" className="hero-flow-dot">
                          <animateMotion
                            dur="2.4s"
                            begin={`${i * 0.48}s`}
                            repeatCount="indefinite"
                            path={`M${l.x1},${l.y1} L${l.x2},${l.y2}`}
                          />
                          <animate
                            attributeName="opacity"
                            values="0;1;1;0"
                            keyTimes="0;0.12;0.78;1"
                            dur="2.4s"
                            begin={`${i * 0.48}s`}
                            repeatCount="indefinite"
                          />
                        </circle>
                      ))}
                    </g>
                  </svg>

                  {/* orbiting capability chips */}
                  {ORBIT_CHIPS.map((chip, i) => (
                    <motion.span
                      key={chip.label}
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.4, delay: 0.35 + i * 0.08 }}
                      className={`absolute ${chip.pos} flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-[10.5px] font-semibold text-slate-700 shadow-card sm:text-[11.5px]`}
                    >
                      <chip.icon size={13} className="shrink-0 text-forest-600" />
                      <span className="whitespace-nowrap">{chip.label}</span>
                    </motion.span>
                  ))}

                  {/* Clisus hub */}
                  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                    <div
                      aria-hidden
                      className="absolute left-1/2 top-1/2 h-32 w-32 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-forest-200"
                    />
                    <div className="relative flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-full bg-white text-slate-900 shadow-lift ring-4 ring-forest-100/70">
                      <Leaf size={20} className="text-forest-700" />
                      <span className="text-[12px] font-extrabold tracking-tight">Clisus</span>
                    </div>
                  </div>
                </div>

                {/* category rail (wide screens) */}
                <div className="hidden w-[228px] shrink-0 flex-col justify-center gap-1 rounded-2xl border border-slate-100 bg-slate-50/70 p-2.5 xl:flex">
                  {HERO_CATEGORIES.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => onOpenCategory?.(c.category)}
                      aria-label={`Browse ${c.name} products`}
                      className="group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-300"
                    >
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${c.chip}`}>
                        <c.icon size={16} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-bold leading-tight text-slate-900">
                          {c.name}
                        </span>
                        <span className="block truncate text-[10.5px] leading-tight text-slate-400">{c.sub}</span>
                      </span>
                      <ChevronRight size={14} className="shrink-0 text-slate-300 transition group-hover:text-forest-600" />
                    </button>
                  ))}
                  <a
                    href="#sectors"
                    className="mt-1 flex items-center justify-between rounded-xl px-2.5 py-1.5 text-[12px] font-bold text-forest-700 transition hover:bg-white"
                  >
                    View all categories
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-forest-100 text-forest-700">
                      <ArrowUpRight size={13} />
                    </span>
                  </a>
                </div>
              </div>

              {/* assurance footer */}
              <div className="mt-2.5 flex flex-col items-center justify-center gap-2 rounded-xl bg-slate-50/80 px-4 py-3 sm:flex-row sm:gap-0 sm:divide-x sm:divide-slate-200/70">
                {ASSURANCES.map((a) => (
                  <span
                    key={a.label}
                    className="flex items-center justify-center gap-2 px-5 text-[11.5px] font-semibold text-slate-700 sm:text-[12px]"
                  >
                    <a.icon size={15} className="shrink-0 text-forest-600" />
                    {a.label}
                  </span>
                ))}
              </div>
            </div>
          </motion.div>
        </div>

        {/* ── stats + trusted-by strip ───────────────────────────────── */}
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.3 }}
          className="mt-10 pb-14 lg:pb-16"
        >
          <div className="flex flex-col gap-6 rounded-2xl border border-slate-200/80 bg-white px-6 py-5 shadow-card lg:flex-row lg:items-center">
            <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4 lg:divide-x lg:divide-slate-100">
              {HERO_STATS.map((s) => (
                <div key={s.label} className="flex items-center gap-3 lg:px-5 first:lg:pl-0">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-forest-50 text-forest-700 ring-1 ring-forest-100">
                    <s.icon size={18} />
                  </span>
                  <span>
                    <dd className="text-[20px] font-extrabold leading-tight tracking-tight text-slate-900 xl:text-[22px]">
                      {s.value}
                    </dd>
                    <dt className="text-[11.5px] font-medium leading-tight text-slate-500">{s.label}</dt>
                  </span>
                </div>
              ))}
            </dl>
            <div className="hidden h-12 w-px bg-slate-100 lg:block" />
            <div className="lg:pl-2">
              <p className="text-center text-[12px] font-semibold text-slate-500 lg:text-left">
                Trusted by 500+ businesses globally
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 lg:justify-start">
                {LOGOS.map((l) => (
                  <span key={l.name} className={`whitespace-nowrap text-slate-500/80 ${l.cls}`}>
                    {l.name}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
