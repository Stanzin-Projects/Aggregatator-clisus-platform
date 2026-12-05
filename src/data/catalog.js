// Catalog data — EHS, renewable-energy & climate products for the Clisus marketplace.

export const L1_CATEGORIES = [
  {
    name: "Environmental Health & Safety",
    icon: "/img/1cd4220fd213.webp",
    featured: [
      { name: "Noise Dosimeters", img: "/img/1155ae2bde14.webp" },
      { name: "Heat Stress Monitors", img: "/img/44cc401b342e.webp" },
    ],
    groups: [
      { title: "Occupational Health", items: ["Noise Dosimeters", "Heat Stress Monitors", "Indoor Air Quality Monitors", "Radiation Survey Meters"] },
    ],
  },
  {
    name: "Environmental Monitoring",
    icon: "/img/479d9b5f336c.webp",
    featured: [
      { name: "Air Quality Monitors", img: "/img/1155ae2bde14.webp" },
      { name: "Stack Monitoring Kits", img: "/img/446ad0d17b22.webp" },
    ],
    groups: [
      { title: "Air & Emissions", items: ["Air Quality Monitors", "Dust Monitors", "Stack Monitoring Kits", "Continuous Emission Monitors", "Particle Counters", "Nephelometers"] },
      { title: "Water & Soil", items: ["Water Quality Meters", "pH Meters", "TDS Meters", "Dissolved Oxygen Meters", "Soil Testing Kits"] },
      { title: "Noise & Vibration", items: ["Sound Level Meters", "Noise Dosimeters", "Vibration Meters"] },
      { title: "Data & Telemetry", items: ["Data Loggers", "IoT Sensor Gateways", "Environmental Dashboards", "Cloud Telemetry Systems"] },
    ],
  },
  {
    name: "Renewable Energy",
    icon: "/img/7a844b41777f.webp",
    featured: [
      { name: "Solar Panels", img: "/img/73303d61f4b5.webp" },
      { name: "Solar Inverters", img: "/img/5077dc6845dc.webp" },
    ],
    groups: [
      { title: "Solar Equipment", items: ["Solar Panels", "Solar Inverters", "Solar Batteries", "Solar Pumps", "Solar Street Lights", "Solar Water Heaters"] },
      { title: "Wind & Hybrid", items: ["Wind Turbines", "Wind–Solar Hybrids", "Micro Hydro Turbines"] },
      { title: "Storage & Balance of System", items: ["Battery Banks", "Mounting Structures", "Solar Cables & Connectors", "Combiner Boxes"] },
      { title: "Monitoring & Meters", items: ["Solar Power Meters", "Energy Meters", "Data Loggers", "Pyranometers"] },
    ],
  },
  {
    name: "Climate & Carbon Tech",
    icon: "/img/2e48de795095.webp",
    featured: [
      { name: "GHG Analyzers", img: "/img/626ec4e4fa35.webp" },
      { name: "Flue Gas Analyzers", img: "/img/b7c403ff0843.webp" },
    ],
    groups: [
      { title: "Emissions Measurement", items: ["Flue Gas Analyzers", "GHG Analyzers", "Methane Detectors", "Opacity Monitors"] },
      { title: "Carbon Capture & Offset", items: ["Carbon Capture Modules", "CO2 Scrubbers", "Biochar Units", "Direct Air Capture Pilots"] },
      { title: "Climate Risk & Data", items: ["Climate Sensors", "Flood Sensors", "Heat Stress Index Meters", "Climate Data Platforms"] },
    ],
  },
  {
    name: "Air Pollution Control",
    icon: "/img/7154ff95e470.webp",
    featured: [
      { name: "Wet Scrubbers", img: "/img/7154ff95e470.webp" },
      { name: "Dust Collectors", img: "/img/8daadf0aa18c.webp" },
    ],
    groups: [
      { title: "Scrubbers & Absorbers", items: ["Wet Scrubbers", "Dry Scrubbers", "Packed Bed Scrubbers", "Venturi Scrubbers"] },
      { title: "Dust Collection", items: ["Bag Filters", "Cyclone Separators", "Cartridge Dust Collectors", "Fume Extractors"] },
      { title: "Sampling & Analysis", items: ["High Volume Air Samplers", "Stack Sampling Kits", "Ambient Air Stations"] },
    ],
  },
  {
    name: "Air Handling Unit (AHU)",
    icon: "/img/8daadf0aa18c.webp",
    featured: [
      { name: "Clean Room AHU", img: "/img/e348848d92d9.webp" },
      { name: "Smart AHU", img: "/img/1155ae2bde14.webp" },
    ],
    groups: [
      { title: "Air Handling Units", items: ["Clean Room AHU", "Smart AHU", "Packaged Vertical AHU", "Ceiling Suspended AHU"] },
      { title: "Heat Recovery & Ventilation", items: ["Heat Recovering Unit (HRU)", "Ventilation Unit", "Exhaust/Fresh Air"] },
      { title: "Air Treatment & Cooling", items: ["Air Washer", "Evaporative Cooling Unit"] },
    ],
  },
];

export const HOT_DEALS = [
  { id: "d2", name: "Metravi SL-4010 Digital Sound Level Meter", cat: "Sound Level Meters", old: "₹12,545.00", price: "₹9,246.80", off: "26% OFF", img: "/img/446ad0d17b22.webp" },
  { id: "d3", name: "ISI FFP2 Respirator Masks — Box of 20", cat: "Respirators", old: "₹2,399.00", price: "₹1,499.00", off: "38% OFF", img: "/img/44cc401b342e.webp" },
  { id: "d4", name: "All-in-One Solar Street Light 24W with Motion Sensor", cat: "Solar Street Lights", old: "₹8,499.00", price: "₹5,999.00", off: "29% OFF", img: "/img/73303d61f4b5.webp" },
  { id: "d6", name: "Solar Home Lighting Kit — 4 Lights + DC Fan", cat: "Solar Home Systems", old: "₹14,999.00", price: "₹9,999.00", off: "33% OFF", img: "/img/9f39c1fe0db6.webp" },
];

export const SECTORS = [
  {
    id: "air",
    name: "Air Pollution Control",
    categories: ["Air Pollution Control"],
    tagline: "Scrubbers, samplers & air-quality monitoring for CPCB-compliant plants",
    promo: "/img/e348848d92d9.webp",
    tiles: [
      { name: "High Volume Air Sampler", img: "/img/e640745568a4.webp" },
      { name: "Air Quality Monitor", img: "/img/1155ae2bde14.webp" },
      { name: "Particle Counter", img: "/img/f53c7fe552a0.webp" },
      { name: "Dust Monitor", img: "/img/8daadf0aa18c.webp" },
      { name: "Gas Detector", img: "/img/b7c403ff0843.webp" },
      { name: "Wet Scrubber", img: "/img/7154ff95e470.webp" },
    ],
    products: [
      { id: "a1", name: "Mextech Portable Dust Monitor DM-101", cat: "Dust Monitors", old: "₹5,265.16", price: "₹4,039.96", off: "23% OFF", img: "/img/8daadf0aa18c.webp" },
      { id: "a2", name: "HTC Mini Gas Leak Detector GD-03", cat: "Gas Detectors", old: "₹2,080.34", price: "₹1,585.22", off: "24% OFF", img: "/img/6b1686188ec9.webp" },
      { id: "a3", name: "Lutron Anemometer AM-4237SD", cat: "Anemometers", old: "₹27,811.42", price: "₹18,038.49", off: "35% OFF", img: "/img/474c4d47e0fc.webp" },
      { id: "a4", name: "Metravi Air Quality Meter APC-81", cat: "Air Quality", old: "₹1,26,899.56", price: "₹94,083.33", off: "26% OFF", img: "/img/74aa7d3df745.webp" },
      { id: "a5", name: "CEM Particle Counter + Gas Detector DT-9883M", cat: "Particle Counters", old: "₹1,34,498.76", price: "₹1,34,202.86", img: "/img/b24140fb1fb3.webp", enquire: true },
      { id: "a6", name: "Kusam Meco 4-Gas Portable Detector KMGD4", cat: "Gas Detectors", old: "₹28,999.68", price: "₹22,379.05", off: "23% OFF", img: "/img/9684835b0a69.webp" },
    ],
  },
  {
    id: "renewable",
    name: "Solar & Renewable",
    categories: ["Renewable Energy"],
    tagline: "Panels, inverters & solar pumps — power your plant with the sun",
    promo: "/img/e562ad4c1f9c.webp",
    tiles: [
      { name: "Wind Turbine", img: "/img/959c2c2f661c.webp" },
      { name: "Solar Generator", img: "/img/9f39c1fe0db6.webp" },
      { name: "Solar Batteries", img: "/img/af7ebf6b612b.webp" },
      { name: "Solar Tracker", img: "/img/5426f7c83edf.webp" },
      { name: "Solar Inverter", img: "/img/5077dc6845dc.webp" },
      { name: "Solar Pump", img: "/img/847ddf75584a.webp" },
    ],
    products: [
      { id: "n1", name: "Hawksun E6X-ASP-5070 5 HP AC Borewell Solar Pump", cat: "Solar Pumps", old: "₹17,299.52", price: "₹13,908.81", off: "20% OFF", img: "/img/6398db5aee65.webp" },
      { id: "n2", name: "Eastman SOLAR-PROMAX 3000VA 48V Inverter", cat: "Solar Inverters", old: "₹48,625.44", price: "₹34,572.69", off: "29% OFF", img: "/img/ad4e74747b20.webp" },
      { id: "n3", name: "Solar Universe 265W Mono Solar Panel 24V", cat: "Solar Panels", old: "₹23,000.32", price: "₹12,749.08", off: "45% OFF", img: "/img/b747dca5eac1.webp" },
      { id: "n4", name: "Eastman EM200SB 200Ah Tubular Solar Battery", cat: "Solar Batteries", old: "₹33,450.24", price: "₹21,732.62", off: "35% OFF", img: "/img/9825af7eacd4.webp" },
      { id: "n5", name: "Kusam-Meco KM-SPM-11 BTU Solar Power Meter", cat: "Solar Meters", old: "₹16,249.78", price: "₹12,268.58", off: "25% OFF", img: "/img/04454338daaf.webp" },
      { id: "n6", name: "Hawksun UHX-AOSP-1020 1 HP Openwell Solar Pump", cat: "Solar Pumps", old: "₹25,000.00", price: "₹20,100.00", off: "20% OFF", img: "/img/aa055b7135de.webp" },
    ],
  },
];

export const ALL_PRODUCTS = [...HOT_DEALS, ...SECTORS.flatMap((s) => s.products)];

export const STATS = [
  { value: "3,000+", label: "EHS & climate products" },
  { value: "600+", label: "Verified green manufacturers" },
  { value: "6", label: "Specialist marketplaces" },
  { value: "140", label: "Countries served" },
];
