import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowUp, MessageCircle } from "lucide-react";
import { StoreProvider, useStore } from "./store.jsx";
import { AuthProvider, useAuth } from "./auth.jsx";
import { NotificationProvider } from "./notifications.jsx";
import AuthModal from "./components/AuthModal.jsx";
import SellerHub from "./components/SellerHub.jsx";
import ComplianceHub from "./components/ComplianceHub.jsx";
import AdminPanel from "./components/AdminPanel.jsx";
import NotificationCenter from "./components/NotificationCenter.jsx";
import NotificationSettings from "./components/NotificationSettings.jsx";
import AccountSettings from "./components/AccountSettings.jsx";
import OrderHistory from "./components/OrderHistory";
import BuyerDashboard from "./components/BuyerDashboard.jsx";
import ProductDetail from "./components/ProductDetail.jsx";
import Header from "./components/Header.jsx";
import SearchResults from "./components/SearchResults.jsx";
import Hero from "./components/Hero.jsx";
import Capabilities from "./components/Capabilities.jsx";
import SectorExplorer from "./components/SectorExplorer.jsx";
import CustomBuild from "./components/CustomBuild.jsx";
import Testimonials from "./components/Testimonials.jsx";
import FAQ from "./components/FAQ.jsx";
import CTABand from "./components/CTABand.jsx";
import Footer from "./components/Footer.jsx";
import CartDrawer from "./components/CartDrawer.jsx";
import WishlistDrawer from "./components/WishlistDrawer.jsx";
import EnquiryModal from "./components/EnquiryModal.jsx";

function Toast() {
  const { toast } = useStore();
  return (
    <motion.div
      initial={false}
      animate={toast ? { opacity: 1, y: 0, pointerEvents: "none" } : { opacity: 0, y: 16 }}
      transition={{ duration: 0.22 }}
      className="fixed bottom-6 left-1/2 z-[70] max-w-[92vw] -translate-x-1/2 rounded-xl bg-slate-950 px-5 py-3 text-center text-[13px] font-semibold text-white shadow-2xl"
      style={{ pointerEvents: "none" }}
    >
      {toast}
    </motion.div>
  );
}

function Floaters() {
  const { showToast } = useStore();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <div className="fixed bottom-5 right-5 z-40 flex flex-col gap-2.5">
      <motion.button
        initial={false}
        animate={{ opacity: scrolled ? 1 : 0, scale: scrolled ? 1 : 0.6 }}
        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        aria-label="Back to top"
        className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-200 bg-white text-forest-900 shadow-lift transition hover:bg-forest-50"
      >
        <ArrowUp size={18} />
      </motion.button>
      <button
        onClick={() => showToast("WhatsApp chat — +91 98XXXXXX21 (demo)")}
        aria-label="Chat on WhatsApp"
        className="flex items-center justify-center rounded-full bg-eco-500 p-3.5 text-white shadow-lift transition hover:scale-105 hover:bg-eco-400"
      >
        <MessageCircle size={24} />
      </button>
    </div>
  );
}

const PRODUCT_PREFIX = "#/product/";
const CATEGORY_PREFIX = "#/category/";

const viewFor = (hash) =>
  hash === "#/compliance"
    ? "compliance"
    : hash === "#/admin"
      ? "admin"
    : hash === "#/orders"
      ? "orders"
      : hash === "#/dashboard"
        ? "dashboard"
      : hash === "#/notifications/settings"
        ? "notification-settings"
      : hash === "#/notifications"
        ? "notifications"
        : hash === "#/account"
          ? "account"
          : hash === "#/products"
            ? "products"
          : hash.startsWith(CATEGORY_PREFIX)
            ? "category"
          : hash.startsWith("#/search")
        ? "search"
        : hash.startsWith(PRODUCT_PREFIX)
          ? "product"
          : "home";

const productIdFor = (hash) =>
  hash.startsWith(PRODUCT_PREFIX) ? decodeURIComponent(hash.slice(PRODUCT_PREFIX.length)) : null;

const categoryFor = (hash) =>
  hash.startsWith(CATEGORY_PREFIX) ? decodeURIComponent(hash.slice(CATEGORY_PREFIX.length)) : "";

function Shell({ products, apiProducts }) {
  const { company } = useAuth();
  const { showToast } = useStore();
  const [view, setView] = useState(() => viewFor(window.location.hash));
  const [productId, setProductId] = useState(() => productIdFor(window.location.hash));
  const [categoryName, setCategoryName] = useState(() => categoryFor(window.location.hash));
  const [searchQuery, setSearchQuery] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [wishlistOpen, setWishlistOpen] = useState(false);
  const [enquiry, setEnquiry] = useState(null); // string title | null
  const [authMode, setAuthMode] = useState(null); // "login" | "register" | null
  const [authReason, setAuthReason] = useState(null); // "checkout" | null
  const [hubOpen, setHubOpen] = useState(false);
  const openAuth = (mode, reason = null) => {
    setAuthMode(mode || "login");
    setAuthReason(reason);
  };

  // The Seller Hub is each seller's own admin: companies and the platform admin
  // both manage their own listings there. Buyers are told to register a
  // business, guests go to the register form.
  const openSellerHub = () => {
    if (!company) return openAuth("register");
    if (company.role === "buyer") {
      showToast("Listing products needs a registered company — buyer accounts can shop and save, not sell.");
      return;
    }
    setHubOpen(true);
  };

  // A signed-in *seller* (role "company") lands in its own admin straight
  // away. Buyers and the platform admin stay on the storefront / admin panel;
  // session restore on page load never opens it either — only a completed
  // sign-in in the modal sets the flag.
  const openHubAfterSignIn = useRef(false);
  useEffect(() => {
    if (company && openHubAfterSignIn.current) {
      openHubAfterSignIn.current = false;
      if (company.role === "company") setHubOpen(true);
    }
  }, [company]);

  useEffect(() => {
    const onHash = () => {
      setView(viewFor(window.location.hash));
      setProductId(productIdFor(window.location.hash));
      setCategoryName(categoryFor(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const openEnquiry = (title) => setEnquiry(title);
  const openProduct = (id) => {
    window.location.hash = `${PRODUCT_PREFIX}${encodeURIComponent(id)}`;
  };
  // Category/topic browsing is public: the admin, buyers and registered
  // companies all open the same filtered listing, never a sign-in prompt.
  const openCategory = (name) => {
    const next = `${CATEGORY_PREFIX}${encodeURIComponent(name)}`;
    if (window.location.hash === next) {
      setCategoryName(name);
      setView("category");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    window.location.hash = next;
  };

  const goHome = () => {
    if (window.location.hash && window.location.hash !== "#top") window.location.hash = "";
    else setView("home");
  };

  // Amazon-style: submitting a search navigates to the results view;
  // typing while there re-filters the grid live.
  const runSearch = (q) => {
    const t = q.trim();
    if (!t) return;
    setSearchQuery(t);
    if (viewFor(window.location.hash) !== "search") window.location.hash = "#/search";
    else setView("search");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const clearSearch = () => {
    setSearchQuery("");
    window.location.hash = "";
  };

  // Where a notification sends you. Only destinations this role can actually
  // open are used: admins land in the admin panel, companies in their Seller
  // Hub, buyers on the public product page. Anything else (RFQs, quotations,
  // orders, which have no detail screen) opens the notification centre, which
  // carries the full message — no private id is exposed in the URL.
  const openNotification = (n) => {
    if (!n) return;
    if (company?.role === "admin") {
      window.location.hash =
        n.entityType === "product" || n.entityType === "company" ? "#/admin" : "#/notifications";
      return;
    }
    // A decision about the company itself (accepted / revoked) belongs in the
    // seller hub, where the newly unlocked listing tools live.
    if (n.entityType === "company" && company?.role === "company") {
      setHubOpen(true);
      return;
    }
    // Order events land on the reader's own order screen: buyers on their
    // purchase history, companies in the seller desk (their suborders).
    if (n.entityType === "order") {
      window.location.hash = company?.role === "company" ? "#/admin" : "#/orders";
      return;
    }
    if (n.entityType === "product") {
      if (company?.role === "company") {
        setHubOpen(true);
        return;
      }
      if (n.entityId) {
        window.location.hash = `${PRODUCT_PREFIX}${encodeURIComponent(n.entityId)}`;
        return;
      }
    }
    window.location.hash = "#/notifications";
  };

  return (
    <div className="min-h-screen">
      <Header
        products={products}
        onEnquire={openEnquiry}
        onOpenCart={() => setCartOpen(true)}
        onOpenWishlist={() => setWishlistOpen(true)}
        onOpenAuth={openAuth}
        onOpenHub={openSellerHub}
        onOpenCategory={openCategory}
        view={view}
        onNavigate={goHome}
        query={searchQuery}
        onQueryChange={setSearchQuery}
        onSearch={runSearch}
        onClearSearch={clearSearch}
        onOpenProduct={openProduct}
        onOpenNotifications={() => {
          window.location.hash = "#/notifications";
        }}
        onOpenNotification={openNotification}
      />
      <main>
        {view === "compliance" ? (
          <ComplianceHub onEnquire={openEnquiry} />
        ) : view === "notification-settings" ? (
          <NotificationSettings onOpenAuth={openAuth} />
        ) : view === "notifications" ? (
          <NotificationCenter onOpenAuth={openAuth} onOpenNotification={openNotification} />
        ) : view === "account" ? (
          <AccountSettings onOpenAuth={openAuth} />
        ) : view === "admin" ? (
          <AdminPanel onOpenAuth={openAuth} />
        ) : view === "dashboard" ? (
          <BuyerDashboard products={products} onOpenAuth={openAuth} />
        ) : view === "orders" ? (
          <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:py-14">
            <p className="text-[11.5px] font-black uppercase tracking-[0.16em] text-forest-600">My purchases</p>
            <h1 className="mt-1 text-[clamp(26px,3.4vw,36px)] font-extrabold text-slate-900">Orders</h1>
            <OrderHistory />
          </div>
        ) : view === "products" ? (
          <SearchResults
            products={products}
            browseAll
            onEnquire={openEnquiry}
            onClearSearch={clearSearch}
          />
        ) : view === "category" ? (
          <SearchResults
            products={products}
            topic={categoryName || ""}
            onEnquire={openEnquiry}
            onClearSearch={clearSearch}
            onBrowseAll={() => {
              window.location.hash = "#/products";
            }}
          />
        ) : view === "search" ? (
          <SearchResults
            products={products}
            query={searchQuery}
            onEnquire={openEnquiry}
            onClearSearch={clearSearch}
          />
        ) : view === "product" ? (
          <ProductDetail
            productId={productId}
            products={products}
            apiProducts={apiProducts}
            onEnquire={openEnquiry}
            onSearch={runSearch}
            onBack={() => {
              if (searchQuery.trim()) window.location.hash = "#/search";
              else goHome();
            }}
          />
        ) : (
          <>
            <Hero onEnquire={openEnquiry} onOpenCategory={openCategory} />
            <Capabilities
              onEnquire={openEnquiry}
              onBrowseAll={() => {
                window.location.hash = "#/products";
              }}
              products={products}
            />
            <SectorExplorer
              onEnquire={openEnquiry}
              onOpenCategory={openCategory}
              products={products}
            />
            <CustomBuild onEnquire={openEnquiry} />
            <Testimonials />
            <FAQ />
            <CTABand onEnquire={openEnquiry} />
          </>
        )}
      </main>
      <Footer onOpenAuth={openAuth} onOpenHub={openSellerHub} onOpenCategory={openCategory} />

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        products={products}
        onRequireSignIn={() => {
          setCartOpen(false);
          openAuth("login", "checkout");
        }}
      />
      <WishlistDrawer
        open={wishlistOpen}
        onClose={() => setWishlistOpen(false)}
        products={products}
        onRequireSignIn={() => {
          setWishlistOpen(false);
          openAuth("login");
        }}
        onOpenProduct={(id) => {
          setWishlistOpen(false);
          openProduct(id);
        }}
      />
      <EnquiryModal open={!!enquiry} title={enquiry} onClose={() => setEnquiry(null)} />
      <AuthModal
        open={!!authMode}
        initialMode={authMode || "login"}
        reason={authReason}
        onClose={() => {
          setAuthMode(null);
          setAuthReason(null);
        }}
        onSuccess={() => {
          // Signing in from the checkout gate resumes the cart, so the buyer
          // confirms the order and checkout continues; every other sign-in
          // opens the seller's own admin instead.
          if (authReason === "checkout") {
            openHubAfterSignIn.current = false;
            setCartOpen(true);
            return;
          }
          openHubAfterSignIn.current = true;
        }}
      />
      <SellerHub open={hubOpen} onClose={() => setHubOpen(false)} />
      <Toast />
      <Floaters />
    </div>
  );
}

export default function App() {
  const [apiProducts, setApiProducts] = useState([]);
  const [feedLoaded, setFeedLoaded] = useState(false);

  // Live product feed — refetch when the tab regains focus or a seller
  // changes their listings, so search suggestions always show fresh data.
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/products")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          // keep the last good feed on transient errors; only a successful
          // response marks the feed as loaded (and prunes stale cart items)
          if (alive && d) {
            setApiProducts(d.products || []);
            setFeedLoaded(true);
          }
        })
        .catch(() => {});
    load();
    window.addEventListener("focus", load);
    window.addEventListener("clisus:products-changed", load);
    return () => {
      alive = false;
      window.removeEventListener("focus", load);
      window.removeEventListener("clisus:products-changed", load);
    };
  }, []);

  // live seller listings from the API, mapped to the catalog card shape
  const sellerProducts = useMemo(
    () =>
      apiProducts.map((p) => ({
        id: p.id,
        companyId: p.companyId,
        name: p.name,
        cat: p.category,
        price: p.priceDisplay,
        img: p.image || "/favicon.svg",
        seller: p.companyName,
        description: p.description || "",
        stock: p.stock ?? null,
        enquire: false,
      })),
    [apiProducts]
  );

  // The marketplace shows only products uploaded by registered companies.
  const products = sellerProducts;
  return (
    <AuthProvider>
      <NotificationProvider>
        <StoreProvider products={products} loaded={feedLoaded}>
          <Shell products={products} apiProducts={apiProducts} />
        </StoreProvider>
      </NotificationProvider>
    </AuthProvider>
  );
}
