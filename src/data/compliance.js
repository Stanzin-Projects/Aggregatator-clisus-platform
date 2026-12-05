// EHS compliance hub — standards guides & curated product bundles.
// Bundle items reference ids from catalog.js so cart, search & pricing work out of the box.
import { ALL_PRODUCTS } from "./catalog.js";

const byId = Object.fromEntries(ALL_PRODUCTS.map((p) => [p.id, p]));

const bundle = (name, desc, ids) => ({
  name,
  desc,
  items: ids.map((id) => byId[id]).filter(Boolean),
});

export const COMPLIANCE_STANDARDS = [
  {
    id: "cpcb",
    name: "CPCB Compliance",
    full: "Central Pollution Control Board — Air (1981) & Water (1974) Act norms",
    icon: "factory",
    accent: "from-sky-500 to-eco-500",
    summary:
      "Every red/orange-category unit needs valid Consent to Establish & Operate, in-limit stack emissions, compliant effluent discharge and periodic monitoring records that survive SPCB inspection.",
    who: "Manufacturing plants, boilers & DG sets, ETP/STP operators, hazardous-waste handlers.",
    requirements: [
      "Valid Consent to Establish / Operate (Air & Water Acts) — renewals up to date",
      "Stack emissions within prescribed limits, tested by NABL-accredited labs",
      "Effluent at outfall meeting CPCB/SPCB discharge standards",
      "OCEMS online monitoring with CPCB server connectivity for the 17 highly-polluting categories",
      "Hazardous waste managed under HWM Rules — manifests, 90-day storage, TSDF disposal",
      "Environmental Statement (Form V) filed every year before 30 September",
    ],
    bundle: bundle(
      "CPCB Monitoring Starter Kit",
      "Ambient & stack spot-checks, gas leaks, effluent quality and noise — the field instruments inspectors ask for first.",
      ["a1", "a2", "a6", "d2"]
    ),
  },
  {
    id: "iso",
    name: "ISO 14001:2015 — EMS",
    full: "Environmental Management Systems certification",
    icon: "leaf",
    accent: "from-eco-400 to-lime-500",
    summary:
      "The certifiable management system behind your environmental promises: policy, aspect–impact register, operational controls, calibrated monitoring and a living audit cycle.",
    who: "Any organisation seeking certification — increasingly a tender & export-buyer requirement.",
    requirements: [
      "Environmental policy & documented aspect–impact register",
      "Compliance obligations register with evaluation of fulfilment",
      "Operational controls: PPE programme, spill response, waste segregation",
      "Calibrated monitoring & measurement of air, water, noise parameters",
      "Internal audit programme plus management review with actions tracked",
      "Emergency preparedness — drills, eyewash/showers, fire response",
    ],
    bundle: bundle(
      "ISO 14001 EHS Foundation Kit",
      "Noise, dust, gas and climate monitoring plus PPE — the measurable controls clause 9.1 auditors sample first.",
      ["d3", "d2", "a2", "a1"]
    ),
  },
];
