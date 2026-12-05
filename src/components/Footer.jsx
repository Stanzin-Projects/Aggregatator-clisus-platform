import BeamWordmarkFooter from "./ui/beam-wordmark-footer.jsx";
import { useStore } from "../store.jsx";
import { useAuth } from "../auth.jsx";

// Same navigation the old footer had, expressed in the component's shape.
// Company + Policies live as extra columns; the contact block moved into the
// credit lines above the columns.
const FACEBOOK_PATH =
  "M13.5 21v-7h2.4l.4-3h-2.8V9.1c0-.9.2-1.5 1.5-1.5h1.4V4.9c-.3 0-1.2-.1-2.2-.1-2.2 0-3.7 1.3-3.7 3.8V11H8v3h2.5v7h3z";

const COLS = [
  {
    title: "Marketplaces",
    links: [
      "Environmental Health & Safety",
      "Environmental Monitoring",
      "Air Pollution Control",
      "Solar & Renewable",
    ],
  },
  {
    title: "For Buyers",
    links: ["Post a Requirement", "Compliance Hub", "How It Works", "Buyer Protection", "Bulk Enquiry", "Request for Quote"],
  },
  {
    title: "For Sellers",
    links: ["Become a Seller", "Seller Guidelines", "Commission & Fees", "Logistics Support", "Seller Login"],
  },
  {
    title: "Company",
    links: ["About Us", "Blogs & Insights", "Testimonials", "Careers", "Contact Us"],
  },
  {
    title: "Policies",
    links: ["Privacy Policy", "Terms & Conditions", "Refund Policy", "Copyright Policy", "Complaints"],
  },
].map((c) => ({ title: c.title, links: c.links.map((label) => ({ label, href: "#" })) }));

const SOCIALS = [
  { label: "X", href: "#", icon: "x" },
  { label: "LinkedIn", href: "#", icon: "linkedin" },
  { label: "YouTube", href: "#", icon: "youtube" },
  { label: "Instagram", href: "#", icon: "instagram" },
  { label: "Facebook", href: "#", icon: <path d={FACEBOOK_PATH} fill="currentColor" /> },
];

// Footer marketplace names map to the catalogue categories they list under.
const MARKETPLACE_CATEGORY = {
  "Environmental Health & Safety": "Environmental Health & Safety",
  "Environmental Monitoring": "Environmental Monitoring",
  "Air Pollution Control": "Air Pollution Control",
  "Solar & Renewable": "Renewable Energy",
};

export default function Footer({ onOpenAuth, onOpenHub, onOpenCategory }) {
  const { showToast } = useStore();
  const { company } = useAuth();

  // The component reports (label, href); we keep the old footer's behaviour.
  const go = (label) => {
    if (MARKETPLACE_CATEGORY[label]) {
      onOpenCategory?.(MARKETPLACE_CATEGORY[label]);
      return;
    }
    if (label === "Become a Seller" || label === "Seller Login") {
      company ? onOpenHub() : onOpenAuth(label === "Seller Login" ? "login" : "register");
      return;
    }
    if (label === "Compliance Hub") {
      window.location.hash = "#/compliance";
      return;
    }
    showToast(`${label} — coming soon in this demo`);
  };

  return (
    <BeamWordmarkFooter
      brand="Clisus"
      wordmark="Clisus"
      company="Clisus Sustainability Pvt. Ltd."
      year={new Date().getFullYear()}
      socials={SOCIALS}
      columns={COLS}
      credits={[
        { lead: "sales@clisus.com · +91 98XXXXXX21 — ", label: "Gurugram, Haryana, India" },
        { lead: "EHS · Renewable Energy · Climate — ", label: "demo storefront for illustration" },
      ]}
      onLinkClick={go}
      background="#02040b"
      accent="#f0612d"
      wordTop="#a4360e"
      wordFoot="#100401"
      className="border-t border-slate-200"
    />
  );
}
