// Small shared helpers for the UI.

// Renders a subtle placeholder when a remote image fails (offline etc.)
export const imgFallback = (e) => {
  const el = e.currentTarget;
  if (!el.dataset.fbk) {
    el.dataset.fbk = "1";
    el.src =
      "data:image/svg+xml;utf8," +
      encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' width='200' height='150'><rect width='100%' height='100%' fill='#fee6dc'/><text x='50%' y='52%' font-family='Arial' font-size='13' fill='#ec4710' text-anchor='middle'>Clisus</text></svg>`
      );
  }
};

// Sector choices offered when a company registers or edits its profile.
// Distinct from `catalog.js` SECTORS, which are marketplace categories.
export const SECTOR_NAMES = [
  "Environmental Health & Safety",
  "Renewable Energy & Solar",
  "Air Pollution Control",
  "Environmental Monitoring & Labs",
  "Climate & Carbon Tech",
  "Other",
];

export const TESTIMONIALS = [
  {
    quote:
      "We sourced a complete ETP upgrade — scrubbers, monitors and PPE for 300 staff — from three verified sellers in one week. Procurement that used to take months.",
    name: "Rajiv Menon",
    role: "EHS Head, Textile Manufacturing",
  },
  {
    quote:
      "The custom-build request flow is brilliant. Sent our rooftop solar specs on Monday, had three engineering quotes with drawings by Thursday.",
    name: "Dr. Ananya Rao",
    role: "Renewable Energy Consultant",
  },
  {
    quote:
      "Genuine brands, GST invoices, and CPCB-compliant monitors delivered to our plant gate 400 km away. Clisus is now our default for EHS gear.",
    name: "Suresh Patel",
    role: "Compliance Manager, Water Utility",
  },
];

export const FAQS = [
  {
    q: "What exactly does Clisus sell?",
    a: "Clisus is a climate-tech B2B marketplace focused on three verticals: Environmental Health & Safety (PPE, gas detection, spill response), Renewable Energy (solar, wind, storage) and Climate & Environmental Monitoring (air, water, weather, emissions). Every product on the platform supports compliance or the energy transition.",
  },
  {
    q: "How does custom manufacturing work?",
    a: "Post your requirement with specs, capacity and compliance targets — ETP/STP plants, ZLD systems, rooftop solar or wind–solar hybrids. Verified OEMs respond with quotes, drawings and timelines — usually within 24–48 hours. You compare, negotiate and award the order on-platform.",
  },
  {
    q: "Do you deliver outside India?",
    a: "Yes. We serve 27,000+ PIN codes in India and export to 140 countries with freight, customs paperwork and installation coordination handled through our logistics partners.",
  },
  {
    q: "How are sellers verified?",
    a: "Every seller passes GST/Udyam verification, factory audits for machinery categories, and a performance review cycle. Buyer protection covers quality disputes and non-delivery.",
  },
  {
    q: "What payment options are supported?",
    a: "Cards, UPI, net-banking, credit lines and bank transfer for large orders. Payment is held in escrow until you confirm delivery for eligible orders.",
  },
];
