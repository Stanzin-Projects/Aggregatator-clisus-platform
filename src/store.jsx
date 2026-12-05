import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "./auth.jsx";

const StoreContext = createContext(null);

const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, val) => {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* ignore */
  }
};

const rupee = (s) => {
  if (typeof s !== "string") return 0;
  if (/on request/i.test(s)) return 0;
  return Number(s.replace(/[₹,]/g, "")) || 0;
};

export const fmtINR = (n) =>
  "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function StoreProvider({ children, products = [], loaded = false }) {
  const { company } = useAuth();
  const [cart, setCart] = useState(() => read("em_cart_v2", {}));
  const [wishlist, setWishlist] = useState(() => read("em_wish_v2", []));
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  const priceMap = useMemo(() => {
    const m = {};
    for (const p of products) m[p.id] = p;
    return m;
  }, [products]);

  // Once the live feed has loaded, drop cart/wishlist entries whose products
  // no longer exist (removed listings or legacy demo catalogue items).
  useEffect(() => {
    if (!loaded) return;
    setCart((c) => {
      const next = Object.fromEntries(Object.entries(c).filter(([id]) => priceMap[id]));
      if (Object.keys(next).length === Object.keys(c).length) return c;
      write("em_cart_v2", next);
      return next;
    });
    setWishlist((w) => {
      const next = w.filter((id) => priceMap[id]);
      if (next.length === w.length) return w;
      write("em_wish_v2", next);
      return next;
    });
  }, [loaded, priceMap]);

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  const addToCart = useCallback(
    (product) => {
      // Inventory guard — the count shown to buyers is the seller's own stock.
      const stock = product.stock;
      if (stock === 0) {
        showToast(`${product.name.slice(0, 40)} is out of stock`);
        return;
      }
      const have = cart[product.id] || 0;
      if (typeof stock === "number" && have >= stock) {
        showToast(`Only ${stock} in stock — that's all you can add`);
        return;
      }
      setCart((c) => {
        const next = { ...c, [product.id]: (c[product.id] || 0) + 1 };
        write("em_cart_v2", next);
        return next;
      });
      showToast(`Added to cart — ${product.name.slice(0, 48)}${product.name.length > 48 ? "…" : ""}`);
    },
    [showToast, cart]
  );

  // Quantity can never exceed the seller's live stock for that listing.
  const setQty = useCallback(
    (id, delta) => {
      const stock = priceMap[id]?.stock;
      setCart((c) => {
        const next = { ...c };
        let q = (next[id] || 0) + delta;
        if (typeof stock === "number" && q > stock) q = stock;
        if (q <= 0) delete next[id];
        else next[id] = q;
        write("em_cart_v2", next);
        return next;
      });
    },
    [priceMap]
  );

  // Cleared after a successful order — the server has already decremented stock.
  const clearCart = useCallback(() => {
    setCart({});
    write("em_cart_v2", {});
  }, []);

  const removeFromCart = useCallback((id) => {
    setCart((c) => {
      const next = { ...c };
      delete next[id];
      write("em_cart_v2", next);
      return next;
    });
  }, []);

  const toggleWishlist = useCallback(
    (id) => {
      // Saving to a wishlist is account-scoped — visitors get told why it
      // didn't save instead of a silent local-only toggle.
      if (!company) {
        showToast("You need to be logged in to save products in your wishlist.");
        return;
      }
      setWishlist((w) => {
        const has = w.includes(id);
        const next = has ? w.filter((x) => x !== id) : [...w, id];
        write("em_wish_v2", next);
        showToast(has ? "Removed from wishlist" : "Saved to wishlist");
        return next;
      });
    },
    [showToast, company]
  );

  const { count, total } = useMemo(() => {
    let c = 0;
    let t = 0;
    for (const [id, qty] of Object.entries(cart)) {
      c += qty;
      const p = priceMap[id];
      if (p) t += rupee(p.price) * qty;
    }
    return { count: c, total: t };
  }, [cart, priceMap]);

  const value = useMemo(
    () => ({ cart, wishlist, addToCart, setQty, removeFromCart, clearCart, toggleWishlist, count, total, toast, showToast }),
    [cart, wishlist, addToCart, setQty, removeFromCart, clearCart, toggleWishlist, count, total, toast, showToast]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used inside StoreProvider");
  return ctx;
}

export { rupee };
