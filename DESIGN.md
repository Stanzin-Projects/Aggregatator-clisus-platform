# DESIGN.md — Clisus Design System

**Source of truth for:** all visual and UX decisions. Derived from the live tokens in
`src/index.css` (Tailwind CSS v4 `@theme`). Where this document and the code disagree,
**the code is wrong — fix the code, not this document** (unless a decision in §13 is
re-approved).

---

## 1. Visual direction & principles

Clisus is an **industrial-trust** aesthetic: procurement buyers need to feel they are
dealing with an audited supplier, not a lifestyle brand.

1. **Evidence over decoration.** Every visual element earns its place by answering a
   buyer question (price, MOQ, location, verification, compliance).
2. **One accent, used sparingly.** The copper/orange `forest-600` accent marks the single
   primary action per view. Never two competing primaries on screen.
3. **Dense but scannable.** B2B catalogues are information-rich; use rows, rails and
   cards with strict alignment rather than oversized marketing whitespace.
4. **Trust signals are permanent.** Verified badges, GST/escrow statements and pricing
   never animate away or hide behind hover.
5. **No generic SaaS.** No gradient hero blobs, no glassmorphism, no emoji icons, no
   purple-on-white templates. Icons come from `lucide-react` only.

## 2. Color

Tailwind v4 `@theme` tokens — **use the token, never a raw hex**, except in `@theme` itself.

| Token | Value | Role |
|---|---|---|
| `ink` | `#101828` | Primary text, headings |
| `muted` | `#667085` | Secondary text, labels, placeholders |
| `forest-50…950` | orange/copper ramp, `forest-600 = #ec4710` | **Brand + primary action** ramp |
| `eco-50…700` | amber/gold ramp, `eco-500 = #eca009` | Highlight, "best price", badges |
| `mint-50…200` | warm pale ramp | Soft backgrounds, success surfaces |

Semantic usage rules:
- **Primary button:** `forest-600` background, white text; hover `forest-700`; focus ring
  `forest-600/40`. Exactly one per view.
- **Secondary button:** white/surface background, `ink` text, `forest-200` border,
  hover border `forest-600`.
- **Success:** `eco`/`mint` family only — never green literals outside `@theme`.
- **Danger/ destructive:** `forest-900` text on `forest-50`, with an explicit confirm step.
- **Verified badge:** `eco` family + shield icon; must include a text label, not color alone.
- **Surfaces:** page `white`; cards white with `--shadow-card`; elevated overlays
  `--shadow-lift`; modals use `--shadow-glow` only when the action is consequential.

*Naming caveat (existing code):* the orange ramp is called `forest-*`. That name is
historical. **[NEEDS APPROVAL]** before renaming to `copper-*` — a rename touches every
utility class and is not part of MVP.

### Contrast
Body text and links must meet **WCAG AA (4.5:1)**; large display text 3:1. `muted`
(`#667085`) is only permitted on white or `forest-50` — never on `forest-100` or darker.

## 3. Typography

- **Family:** Inter (400/500/600/700/800/900), loaded from Google Fonts in `index.html`
  with `preconnect`; fallback `ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`.
- Set only through `--font-sans`.

| Level | Weight | Rule |
|---|---|---|
| Display (hero) | 800–900, tight leading (`leading-tight`), slight negative tracking | Once per page |
| H1 / section title | 700 | One per section |
| H2 / card title | 600 | |
| Body | 400, `15–16px`, `1.5` line-height | Never below 14px |
| Label / eyebrow | 600, uppercase, `tracking-widest`, `text-[11–12px]`, `muted` | Eyebrow above every section title |
| Price | 700, `ink`; currency symbol same size, no superscript | |

Number formatting: Indian grouping (`toLocaleString('en-IN')`), always prefixed `₹`;
server sends paise, UI divides by 100 (see ARCHITECTURE.md §5).

## 4. Spacing & layout system

- **Scale:** use Tailwind's default scale only (`4,8,12,16,24,32,48,64…`). No arbitrary
  pixel values outside of one-off optical fixes, which get a code comment.
- **Section rhythm:** vertical sections separated by `py-16` (mobile `py-10`), each with
  eyebrow → title → supporting copy → content.
- **Container:** one shared max-width wrapper (`max-w-7xl px-4 sm:px-6 lg:px-8 mx-auto`).
  Never hardcode a different width inside a section.
- **Grids:** product grids `grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4/6`;
  cards stretch evenly (`h-full`).
- **Rails:** horizontal product rails scroll with snap and use the existing
  `.rail` scrollbar styling (`forest-200` thumb, rounded, transparent track).
- **Sticky elements:** header only. Modals/drawers overlay with a dim backdrop.

## 5. Reusable components

Component inventory lives in `src/components/`. Rules per component — build to these
contracts, do not fork styling per page:

| Component | Contract | States required |
|---|---|---|
| `ProductCard` | image, category eyebrow, title, price, "Incl. GST · Free delivery" line, wishlist toggle, add-to-cart | default, hover (lift), focus-visible, wishlist-on, out-of-stock (future) |
| `Header` | logo, search, account button, cart | signed-out, signed-in (name), search collapsed on mobile |
| `MegaMenu` | category → subcategory flyout | open/closed, keyboard esc closes |
| `MobileDrawer` | full-height nav | open/closed, focus trapped |
| `CartDrawer` | line items, quantity, total and a checkout CTA that animates after the order API accepts the purchase | empty, filled, submitting, success receipt, server error |
| `AuthModal` | register / login / OTP / Google | each step, loading, server error, resend cooldown |
| `SellerHub` | product table + form | empty (no products), list, editing, saving, error |
| `AdminPanel` | category tiles (pending / accepted / revoked / products) → single category list + verify/suspend, product pricing review | loading, empty, action pending, 403 |
| `EnquiryModal` | form (demo-only) | idle, submitting, success, error |
| `ProductDetail` | full spec + purchase actions | loading, not-found, loaded |
| `Footer` | link columns, trust strip | static |

**Rules**
- A component receives data via props; it never fetches directly except through the
  shared `src/lib/api.js` client.
- Reuse before creating: if two views need the same block, extract it into `components/`
  rather than duplicating JSX.
- Icon-only buttons **must** carry `aria-label` (e.g. "Toggle wishlist", "Open cart").

## 6. Navigation

- **Header** is the persistent anchor: logo → search → account → cart.
- **Hash routing** only: `#/`, `#/products`, `#/search`, `#/product/<id>`, `#/compliance`, `#/admin`.
  New screens must be added to `viewFor()` in `src/App.jsx` and documented in PRD §7.
- Admin entry is visible only to admins, but the route still enforces `requireAdmin`
  server-side — hiding UI is never a security control.
- Every view must restore scroll sensibly and support browser Back (hash changes).

## 7. Forms

- **Fields:** label above input (never placeholder-as-label); `16px` font to prevent
  mobile zoom; consistent `rounded-lg border` control height (`h-10`/`h-11`).
- **Validation:** validate on submit first, then per-field on blur; show the message
  under the field in `forest-900`, and link it with `aria-describedby`.
- **Server errors:** render the server's message verbatim (it may contain lockout minutes
  or OTP expiry). Never invent client-side wording for a server condition.
- **Buttons:** submit buttons disable + show spinner while pending; never allow double
  submit. Destructive actions require explicit confirmation.
- **Required fields:** marked with `*` and enforced by both client and server.
- **Passwords:** show/hide toggle, live rule checklist matching the server policy
  (≥10 chars, lowercase, uppercase, digit) so the client never disagrees with the API.

## 8. Loading, empty, error states

Uniform pattern for every async surface:

1. **Loading** — skeleton matching the final layout (not a lone spinner) for feeds;
   button spinner for actions. Loading must not shift layout.
2. **Empty** — one sentence explaining what's empty + the primary action that fills it.
   Never render an unexplained blank region.
3. **Error** — inline banner with the cause, a **Retry** button, and no stack traces.
4. **Success** — subtle confirmation (toast or inline check); destructive success should
   be undoable where cheap.

Offline/API-down: keep the shell rendered, show a compact notice, and retry on
re-focus (the feed already refetches when the tab regains focus — preserve that).

## 9. Interactions & animation

- Library: `motion` (installed). Use it for entrance/exit choreography only.
- Durations: `150–200 ms` for micro-interactions, `250–350 ms` for drawers/modals.
  Easing: ease-out in, ease-in out.
- Transform/opacity only — never animate `width`, `height` or `top` (layout thrash).
- Hover lift on cards: subtle shadow change via `--shadow-lift`, max `translate-y -2px`.
- `prefers-reduced-motion: reduce` must disable all non-essential animation, including
  the logo marquee (`--animate-marquee`).
- Nothing may delay access to content: animate on enter, never gate interactivity.

## 10. Responsive behavior

| Breakpoint | Behavior |
|---|---|
| `< 640px` | Single column; hamburger → `MobileDrawer`; 2-up product grid; rails scroll horizontally; modals become bottom sheets/full-screen |
| `640–1024px` | 2–3 column grids; mega menu collapses to grouped list |
| `> 1024px` | 4-column grids, full mega menu, multi-column footer |

- Mobile-first class ordering: base styles then `sm:`/`md:`/`lg:` overrides.
- Minimum tap target `44×44 px`; icon buttons keep their label/tooltip.
- Tables (Admin, Seller Hub) become stacked cards or horizontal scroll with sticky
  first column — never clip actions off-screen.
- Test at **360 px, 768 px, 1280 px** before calling a screen done.

## 11. Accessibility requirements

- Semantic landmarks: `header`, `nav`, `main`, `footer`; one `h1` per view.
- All interactive elements keyboard reachable with a visible `focus-visible` ring.
- Modals/drawers: focus moves in on open, is trapped while open, returns to the trigger
  on close, `Escape` closes.
- Images have meaningful `alt` (product name); decorative icons `aria-hidden`.
- Icon-only controls carry `aria-label`.
- Color is never the only signal (verified/suspended states include text).
- Live regions (`aria-live="polite"`) for async results: OTP errors, save confirmations.
- Forms: programmatic labels + `aria-invalid` / `aria-describedby` on error.
- Contrast per §2. Test with keyboard-only navigation and 200% zoom.

## 12. Page-level layout guidance

- **Home:** hero → trust strip → curated rail → sectors → custom-build → testimonials →
  FAQ → CTA band → footer. Exactly one primary CTA per viewport.
- **Search:** sticky filter/query bar, result count, grid, pagination (once FR-15 lands),
  empty state with suggestions.
- **Product detail:** gallery left / purchase panel right on desktop, stacked on mobile;
  price and seller verification above the fold; sticky add-to-cart on mobile.
- **Admin:** compact table-first console; no marketing components; actions always visible
  (not hover-revealed).
- **Seller Hub:** form + list split view; destructive actions kept away from save.
- **Compliance Hub:** long-form reading layout, `max-w-3xl` text column, sticky in-page nav.

## 13. Open decisions **[NEEDS APPROVAL]**

1. Rename the `forest-*` (orange) ramp to a truthful name — touches every utility class.
2. Dark mode: not implemented; `color-scheme` currently follows the system. Decide before
   any component ships dual-tone styles.
3. Whether the "checkout" CTA in `CartDrawer` stays visible given no payments exist.
