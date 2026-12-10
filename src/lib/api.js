let csrfToken = null;

// A read is safe to repeat. The API can be unreachable for a moment (a restart,
// or the dev proxy answering 502 before the server is listening again) and one
// lost GET used to leave a screen empty — an admin console with no queues, a
// catalogue that looked deleted. Reads retry; writes never do, because a
// replay could place an order twice.
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(path, { method = "GET", body } = {}, attempt = 0) {
  const retry = method === "GET" && attempt < 2;
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: "include",
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      // A manual Refresh must always hit the server: never serve a read from
      // the browser's HTTP cache.
      ...(method === "GET" ? { cache: "no-store" } : {}),
    });
  } catch {
    if (retry) {
      await sleep(400 * (attempt + 1));
      return request(path, { method, body }, attempt + 1);
    }
    const err = new Error("Can't reach the Clisus server. Check your connection and try again.");
    err.offline = true;
    throw err;
  }
  // browsers hide Set-Cookie from JS; we read the csrf cookie instead after each response
  const m = document.cookie.match(/(?:^|;\s*)csrf=([^;]+)/);
  if (m) csrfToken = decodeURIComponent(m[1]);
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    if (retry && RETRYABLE_STATUS.has(res.status)) {
      await sleep(400 * (attempt + 1));
      return request(path, { method, body }, attempt + 1);
    }
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  me: () => request("/api/auth/me"),
  register: (payload) => request("/api/auth/register", { method: "POST", body: payload }),
  login: (payload) => request("/api/auth/login", { method: "POST", body: payload }),
  // OTP challenge flow: login/register return a short-lived challengeId,
  // never a session — only a successful mfa/verify response creates one.
  verifyOtp: (challengeId, code) => request("/api/auth/mfa/verify", { method: "POST", body: { challengeId, code } }),
  resendOtp: (challengeId) => request("/api/auth/otp/resend", { method: "POST", body: { challengeId } }),
  googleConfig: () => request("/api/auth/google/config"),
  // kind ("buyer" | "company") is only used when Google creates a new
  // account — the server whitelists it and never accepts a role from the
  // client. Password reset: forgot sends an emailed code (the response never
  // reveals whether the address exists); reset proves the code and replaces
  // the password, revoking every existing session.
  googleSignIn: (credential, kind) =>
    request("/api/auth/google", { method: "POST", body: { credential, ...(kind ? { kind } : {}) } }),
  forgotPassword: (email) => request("/api/auth/forgot", { method: "POST", body: { email } }),
  resetPassword: (email, code, newPassword) =>
    request("/api/auth/reset", { method: "POST", body: { email, code, newPassword } }),
  twofaEnable: () => request("/api/account/2fa/enable", { method: "POST", body: {} }),
  twofaConfirm: (code) => request("/api/account/2fa/confirm", { method: "POST", body: { code } }),
  twofaDisable: (password) => request("/api/account/2fa/disable", { method: "POST", body: { password } }),
  // Self-service account settings for every role. The server writes only the
  // session's own row and never accepts an account id from the client.
  updateProfile: (patch) => request("/api/account/profile", { method: "PUT", body: patch }),
  changePassword: (currentPassword, newPassword) =>
    request("/api/account/password", { method: "POST", body: { currentPassword, newPassword } }),
  // Account deletion is an admin decision: the account asks, the admin answers
  // by email, and only an approval removes the row. Every call is scoped to the
  // session account — no account id is ever sent.
  accountDeletionRequest: () => request("/api/account/deletion-request"),
  requestAccountDeletion: (reason) =>
    request("/api/account/deletion-request", { method: "POST", body: { reason } }),
  cancelAccountDeletion: () => request("/api/account/deletion-request", { method: "DELETE" }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  feed: () => request("/api/products"),
  myProducts: () => request("/api/my/products"),
  addProduct: (p) => request("/api/my/products", { method: "POST", body: p }),
  updateProduct: (id, p) => request(`/api/my/products/${encodeURIComponent(id)}`, { method: "PUT", body: p }),
  deleteProduct: (id) => request(`/api/my/products/${encodeURIComponent(id)}`, { method: "DELETE" }),
  // Checkout: the server re-reads price and stock, decrements stock for every
  // line in one transaction and returns the placed order.
  placeOrder: (items) => request("/api/orders", { method: "POST", body: { items } }),
  orders: () => request("/api/orders"),
  // Buyer-side changes: an order can be edited until Clisus verifies it and
  // cancelled until it ships. The server scopes both to the session account.
  updateOrderItems: (orderId, items) =>
    request(`/api/orders/${encodeURIComponent(orderId)}/items`, { method: "PUT", body: { items } }),
  cancelOrder: (orderId) =>
    request(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST", body: {} }),
  // Notifications for every signed-in role. The server scopes everything to
  // the session's own account; filters are all | unread | read.
  notifications: ({ filter = "all", types = [], offset = 0, limit = 20 } = {}) =>
    request(
      `/api/notifications?filter=${encodeURIComponent(filter)}&offset=${offset}&limit=${limit}${
        types.length ? `&types=${encodeURIComponent(types.join(","))}` : ""
      }`
    ),
  notificationUnreadCount: () => request("/api/notifications/unread-count"),
  notificationRead: (nid) =>
    request(`/api/notifications/${encodeURIComponent(nid)}/read`, { method: "POST", body: {} }),
  notificationsReadAll: () =>
    request("/api/notifications/read-all", { method: "POST", body: {} }),
  notificationDelete: (nid) =>
    request(`/api/notifications/${encodeURIComponent(nid)}`, { method: "DELETE" }),
  // Per-account delivery preferences (in-app chime, browser push, categories,
  // quiet hours). Stored server-side, so they follow the account everywhere.
  notificationPrefs: () => request("/api/notifications/prefs"),
  saveNotificationPrefs: (patch) =>
    request("/api/notifications/prefs", { method: "PUT", body: patch }),
  // Web Push: the public VAPID key is safe to hand to the browser; the private
  // key never leaves the server.
  pushPublicKey: () => request("/api/push/public-key"),
  pushSubscribe: (subscription) =>
    request("/api/push/subscribe", { method: "POST", body: subscription }),
  pushUnsubscribe: (endpoint) =>
    request("/api/push/unsubscribe", { method: "POST", body: { endpoint } }),
  pushTest: () => request("/api/push/test", { method: "POST", body: {} }),
  // Buyers accept or reject a quotation on their own RFQ.
  decideQuotation: (rfqId, quoteId, status) =>
    request(
      `/api/rfqs/${encodeURIComponent(rfqId)}/quotations/${encodeURIComponent(quoteId)}/decision`,
      { method: "POST", body: { status } }
    ),
  // Seller order desk: a company sees only its own suborder, and only the
  // server's transition table may move it (dispatch requires real tracking).
  sellerOrders: () => request("/api/seller/orders"),
  sellerOrderStatus: (id, payload) =>
    request(`/api/seller/orders/${encodeURIComponent(id)}/status`, { method: "PUT", body: payload }),
  sellerReportIssue: (id, message) =>
    request(`/api/seller/orders/${encodeURIComponent(id)}/report-issue`, {
      method: "POST",
      body: { message },
    }),
  // Admin order queue. A buyer's order lands with the admin first; confirming
  // and forwarding it creates the per-seller suborders and notifies them.
  adminOrders: () => request("/api/admin/orders"),
  adminVerifyOrder: (orderId) =>
    request(`/api/admin/orders/${encodeURIComponent(orderId)}/verify`, { method: "POST", body: {} }),
  // Admin order lifecycle: placed | confirmed | shipped | delivered | cancelled.
  adminOrderStatus: (orderId, status) =>
    request(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
      method: "PUT",
      body: { status },
    }),
  adminCompanies: () => request("/api/admin/companies"),
  // Buyer directory — separate from companies, with orders, spend and the
  // last order date per buyer account.
  adminBuyers: () => request("/api/admin/buyers"),
  // Deletion requests from companies and buyers, and the single decision that
  // emails the owner and (only when approved) removes the account.
  adminDeletionRequests: () => request("/api/admin/deletion-requests"),
  adminDecideDeletion: (id, approve, note) =>
    request(`/api/admin/deletion-requests/${encodeURIComponent(id)}/decision`, {
      method: "POST",
      body: { approve, note },
    }),
  // Companies awaiting the admin's accept/reject decision (header bell).
  adminNotifications: () => request("/api/admin/notifications"),
  // Persistent notification feed behind the bell: typed events, paginated,
  // marked read on open, deletable one-by-one or all at once.
  adminNotificationsFeed: (offset = 0, limit = 10) =>
    request(`/api/admin/notifications/feed?offset=${offset}&limit=${limit}`),
  adminNotificationsRead: () =>
    request("/api/admin/notifications/read", { method: "POST", body: {} }),
  adminDeleteNotification: (nid) =>
    request(`/api/admin/notifications/${encodeURIComponent(nid)}`, { method: "DELETE" }),
  adminClearNotifications: () => request("/api/admin/notifications", { method: "DELETE" }),
  verifyCompany: (id, verified, suspended = false) =>
    request(`/api/admin/companies/${encodeURIComponent(id)}/verify`, { method: "POST", body: { verified, suspended } }),
  adminCompanyDecision: (id, action, reason) =>
    request(`/api/admin/companies/${encodeURIComponent(id)}/decision`, {
      method: "POST",
      body: { action, ...(reason ? { reason } : {}) },
    }),
  adminVerifyGstin: (id) =>
    request(`/api/admin/companies/${encodeURIComponent(id)}/gst-verification`, { method: "POST", body: {} }),
  adminManualGstVerification: (id, details) =>
    request(`/api/admin/companies/${encodeURIComponent(id)}/gst-verification/manual`, { method: "POST", body: details }),
  adminGstVerificationHistory: (id) =>
    request(`/api/admin/companies/${encodeURIComponent(id)}/gst-verification/history`),
  adminGstCertificateUrl: (id) => `/api/admin/companies/${encodeURIComponent(id)}/gst-certificate`,
  // Product pricing review: a company submission only becomes public after
  // the admin approves it (optionally setting the Clisus additional amount).
  // Money leaves here in rupees; the server stores paise.
  adminProducts: () => request("/api/admin/products"),
  adminProduct: (id) => request(`/api/admin/products/${encodeURIComponent(id)}`),
  adminReviewProduct: (id, status, clisusAdditionalAmount) =>
    request(`/api/admin/products/${encodeURIComponent(id)}/review`, {
      method: "POST",
      body: { status, ...(clisusAdditionalAmount !== undefined ? { clisusAdditionalAmount } : {}) },
    }),
  adminUpdatePricing: (id, clisusAdditionalAmount) =>
    request(`/api/admin/products/${encodeURIComponent(id)}/pricing`, {
      method: "PUT",
      body: { clisusAdditionalAmount },
    }),
};
