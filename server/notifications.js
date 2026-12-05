/*
 * Notification service — the one place that writes, deduplicates and delivers
 * in-app notifications.
 *
 * Design rules (see AGENTS §6–§9):
 *  - A row is persisted BEFORE its live event is emitted, so a client that
 *    reconnects can always recover the missed event from the database.
 *  - delivery failures are logged and swallowed: a broken socket must never
 *    roll back the business action that produced the notification.
 *  - the recipient list is always resolved server-side (session role / row
 *    ownership), never accepted from the client.
 *  - dedupe_key + the partial unique index on (user_id, dedupe_key) turn a
 *    retried request into a no-op instead of a duplicate feed entry.
 *  - preferences gate DELIVERY only (socket alert, browser push, chime). A
 *    muted category is still written, so the history and the unread count stay
 *    truthful and a later settings change cannot rewrite the past.
 */

/**
 * Wire shape of a notification. Fields keep the names the existing bell and
 * its tests already use (`type`, `body`, `entityId`, `read`) and add the
 * entity type / company context the notification centre needs.
 */
export function notificationOut(n) {
  return {
    id: n.id,
    type: n.type, // notification_type
    title: n.title,
    body: n.body,
    entityType: n.entity_type || null,
    entityId: n.entity_id || null,
    companyId: n.company_id || null,
    read: n.read_at != null,
    createdAt: n.created_at,
    readAt: n.read_at ?? null,
    meta: n.meta || null,
  };
}

/*
 * Which switch in `notification_prefs` owns a type. Unlisted types fall under
 * `orders`-like "everything else is on": only a muted category is suppressed,
 * and a new type must never silently disappear from a user's switchboard.
 */
const CATEGORY_BY_TYPE = {
  order_placed: "orders",
  order_confirmation: "orders",
  order_received: "orders",
  order_status_updated: "orders",
  order_cancelled: "orders",
  order_reminder: "orders",
  product_submitted: "products",
  product_resubmitted: "products",
  product_approved: "products",
  product_rejected: "products",
  product_price_updated: "products",
  product_changes_requested: "products",
  payment_succeeded: "payments",
  payment_failed: "payments",
  settlement_updated: "payments",
  company_registration: "company",
  company_approved: "company",
  account_deletion_requested: "company",
  account_alert: "company",
  enquiry_received: "enquiries",
  rfq_posted: "enquiries",
  quotation_received: "enquiries",
  quotation_accepted: "enquiries",
  quotation_rejected: "enquiries",
};

export const categoryForType = (type) => CATEGORY_BY_TYPE[type] || null;

export const DEFAULT_PREFS = {
  inApp: true,
  sound: true,
  push: false,
  orders: true,
  products: true,
  payments: true,
  company: true,
  enquiries: true,
  quietStart: null,
  quietEnd: null,
};

export function prefsOut(row) {
  if (!row) return { ...DEFAULT_PREFS };
  return {
    inApp: row.in_app !== 0,
    sound: row.sound !== 0,
    push: row.push !== 0,
    orders: row.orders !== 0,
    products: row.products !== 0,
    payments: row.payments !== 0,
    company: row.company !== 0,
    enquiries: row.enquiries !== 0,
    quietStart: row.quiet_start ?? null,
    quietEnd: row.quiet_end ?? null,
  };
}

/** Quiet hours are wall-clock minutes; a wrapping window is supported. */
export function inQuietHours(prefs, date = new Date()) {
  const start = prefs?.quietStart;
  const end = prefs?.quietEnd;
  if (start == null || end == null || start === end) return false;
  const minutes = date.getHours() * 60 + date.getMinutes();
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

const INSERT_SQL = `
  INSERT INTO notifications
    (id, user_id, company_id, type, title, body, entity_type, entity_id, dedupe_key, meta, created_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
  RETURNING *`;

/**
 * @param {object} deps
 * @param {import("pg").Pool} deps.pool
 * @param {() => number} deps.now
 * @param {() => string} deps.id
 * @param {(userId: string, payload: object) => void} deps.emit live delivery
 * @param {(entry: { userId: string, row: object }) => Promise<void>|void} [deps.onPersisted]
 *        called once per stored row, after commit — used to queue browser push
 */
export function createNotificationService({ pool, now, id, emit, log = console, onPersisted }) {
  // Inserts one row per recipient on the given executor (pool or a
  // transaction client). A duplicate business event returns no row.
  async function stage(executor, recipientIds, n) {
    const unique = [...new Set((recipientIds || []).filter(Boolean))];
    const rows = [];
    for (const userId of unique) {
      const { rows: inserted } = await executor.query(INSERT_SQL, [
        id(),
        userId,
        n.companyId || null,
        n.type,
        n.title,
        n.body ?? null,
        n.entityType || null,
        n.entityId || null,
        n.dedupeKey || null,
        n.meta ? JSON.stringify(n.meta) : null,
        now(),
      ]);
      if (inserted[0]) rows.push({ userId, row: inserted[0] });
    }
    return rows;
  }

  // One query for every recipient's preferences instead of one per row.
  async function loadPrefs(userIds) {
    const map = new Map();
    if (!userIds.length) return map;
    try {
      const { rows } = await pool.query(
        `SELECT user_id, in_app, sound, push, orders, products, payments, company, enquiries,
                quiet_start, quiet_end
           FROM notification_prefs WHERE user_id = ANY($1::text[])`,
        [userIds]
      );
      for (const row of rows) map.set(row.user_id, prefsOut(row));
    } catch (err) {
      // Losing the preference read must not drop notifications: fall back to
      // the defaults (everything on) and log.
      log.error("notification preferences read failed:", err.message);
    }
    return map;
  }

  // Emits staged rows. Call only after the transaction that wrote them
  // committed, so no client can see an event that later rolls back.
  function deliver(staged) {
    for (const { userId, row } of staged || []) {
      try {
        emit(userId, notificationOut(row));
      } catch (err) {
        log.error("notification emit failed:", err.message);
      }
    }
  }

  /**
   * Standalone write + delivery for events outside a transaction.
   * Returns the stored rows (empty when the event was a duplicate).
   */
  async function notify(recipientIds, n) {
    let staged;
    try {
      staged = await stage(pool, recipientIds, n);
    } catch (err) {
      log.error("notification insert failed:", err.message);
      return [];
    }
    if (!staged.length) return [];

    const prefs = await loadPrefs(staged.map((s) => s.userId));
    const category = categoryForType(n.type);
    const quiet = inQuietHours;

    for (const entry of staged) {
      const p = prefs.get(entry.userId) || { ...DEFAULT_PREFS };
      const categoryOn = !category || p[category] !== false;
      const muted = !categoryOn;

      // `sound` is a client concern (the chime), but a quiet hour must silence
      // it too — the payload tells the bell what to do.
      const silent = muted || quiet(p);
      if (p.inApp !== false && categoryOn) {
        try {
          emit(entry.userId, { ...notificationOut(entry.row), silent });
        } catch (err) {
          log.error("notification emit failed:", err.message);
        }
      }
      if (p.push && categoryOn && !quiet(p)) {
        try {
          await onPersisted?.({ userId: entry.userId, row: entry.row, notification: n });
        } catch (err) {
          log.error("notification push queue failed:", err.message);
        }
      }
    }
    return staged.map((s) => s.row);
  }

  return { stage, deliver, notify };
}
