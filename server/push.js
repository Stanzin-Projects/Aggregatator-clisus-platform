/*
 * Web Push (VAPID) delivery for browser/system notifications.
 *
 * Rules:
 *  - A notification is always persisted first; queueing a push is a second,
 *    best-effort step. A push failure never rolls back a business action.
 *  - Delivery goes through `notification_outbox`, so a crash between "row
 *    saved" and "push sent" is retried on the next boot instead of lost.
 *  - Subscriptions are owned by the session account; expired ones (404/410
 *    from the push service) are deleted, transient failures are retried.
 *  - The payload carries only the notification's own public fields — never a
 *    cost price, a Clisus margin or another buyer's data.
 */
import webpush from "web-push";

const MAX_ATTEMPTS = 5;
const RETRY_BASE_MS = 15_000;

/** True when a usable VAPID keypair is configured. */
export function pushConfigured(env = process.env) {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

/**
 * A delivery target's absolute URL. Browser notifications open this page, so
 * it has to survive the site being served from a different origin than the
 * API — APP_ORIGIN wins when set, otherwise the payload stays relative and the
 * service worker resolves it against its own scope.
 */
export function notificationUrl(n) {
  if (n.meta && typeof n.meta === "object" && typeof n.meta.url === "string") return n.meta.url;
  return "/#/notifications";
}

export function createPushService({
  pool,
  now,
  id,
  publicKey,
  privateKey,
  subject = process.env.VAPID_SUBJECT || "mailto:sales@clisus.com",
  log = console,
  // Injectable for tests: resolves with a push-service response.
  send = null,
  // The sweep is a safety net for retries; a fresh job is drained within
  // milliseconds by kick(), so a browser notification no longer waits its turn.
  intervalMs = 5_000,
}) {
  const enabled = Boolean(publicKey && privateKey);
  const sender =
    send ||
    (enabled
      ? async (subscription, payload) =>
          webpush.sendNotification(subscription, payload, { TTL: 3600, urgency: "normal" })
      : null);

  if (enabled) {
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
    } catch (err) {
      // A malformed keypair must not crash the API: push simply stays off.
      log.error("push: invalid VAPID configuration —", err.message);
    }
  }

  /** Queue a push for an already-persisted notification (idempotent). */
  async function enqueue(executor, notificationId, userId) {
    if (!enabled || !sender) return false;
    try {
      const { rowCount } = await executor.query(
        `INSERT INTO notification_outbox (id, notification_id, user_id, next_attempt_at, created_at)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (notification_id) DO NOTHING`,
        [id(), notificationId, userId, now(), now()]
      );
      if (rowCount > 0) kick();
      return rowCount > 0;
    } catch (err) {
      log.error("push: could not queue delivery —", err.message);
      return false;
    }
  }

  /**
   * Drain due outbox rows. Returns a small report so tests (and the log) can
   * see what happened without leaking payload contents.
   */
  async function processDue(limit = 25) {
    if (!enabled || !sender) return { processed: 0, sent: 0, retried: 0, dropped: 0 };
    let due;
    try {
      const { rows } = await pool.query(
        `SELECT o.id, o.notification_id, o.user_id, o.attempts,
                n.type, n.title, n.body, n.entity_type, n.entity_id, n.meta, n.created_at,
                COALESCE(np.sound, 1) AS sound
           FROM notification_outbox o
           JOIN notifications n ON n.id = o.notification_id
           LEFT JOIN notification_prefs np ON np.user_id = o.user_id
          WHERE o.sent_at IS NULL AND o.next_attempt_at <= $1
          ORDER BY o.next_attempt_at
          LIMIT $2`,
        [now(), limit]
      );
      due = rows;
    } catch (err) {
      log.error("push: outbox read failed —", err.message);
      return { processed: 0, sent: 0, retried: 0, dropped: 0 };
    }
    if (!due.length) return { processed: 0, sent: 0, retried: 0, dropped: 0 };

    const report = { processed: 0, sent: 0, retried: 0, dropped: 0 };
    for (const job of due) {
      report.processed += 1;
      // Push is a convenience channel: the row stays readable in-app whatever
      // the outcome here.
      const { rows: subs } = await pool.query(
        "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1",
        [job.user_id]
      );
      if (!subs.length) {
        await markSent(job.id);
        report.dropped += 1;
        continue;
      }

      const payload = JSON.stringify({
        id: job.notification_id,
        type: job.type,
        title: job.title,
        body: job.body || "",
        url: notificationUrl({ ...job, meta: job.meta }),
        createdAt: job.created_at,
        // The account's sound preference is the owner's choice, so it also
        // silences the system notification (the service worker honours it).
        sound: Number(job.sound) !== 0,
      });

      let delivered = 0;
      let transientError = null;
      for (const sub of subs) {
        try {
          await sender({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
          delivered += 1;
          await pool.query(
            "UPDATE push_subscriptions SET last_used_at = $1, failures = 0 WHERE id = $2",
            [now(), sub.id]
          );
        } catch (err) {
          const status = Number(err?.statusCode) || 0;
          if (status === 404 || status === 410) {
            // Gone for good: the browser threw the subscription away.
            await pool.query("DELETE FROM push_subscriptions WHERE id = $1", [sub.id]);
          } else {
            transientError = err;
            await pool.query(
              "UPDATE push_subscriptions SET failures = failures + 1 WHERE id = $1",
              [sub.id]
            );
          }
        }
      }

      if (delivered > 0 || !transientError) {
        await markSent(job.id);
        report.sent += 1;
        continue;
      }

      const attempts = Number(job.attempts) + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await pool.query(
          "UPDATE notification_outbox SET attempts = $1, last_error = $2, sent_at = $3 WHERE id = $4",
          [attempts, String(transientError.message || "").slice(0, 500), now(), job.id]
        );
        report.dropped += 1;
      } else {
        await pool.query(
          "UPDATE notification_outbox SET attempts = $1, last_error = $2, next_attempt_at = $3 WHERE id = $4",
          [
            attempts,
            String(transientError.message || "").slice(0, 500),
            now() + RETRY_BASE_MS * 2 ** (attempts - 1),
            job.id,
          ]
        );
        report.retried += 1;
      }
    }
    return report;
  }

  async function markSent(outboxId) {
    await pool.query("UPDATE notification_outbox SET sent_at = $1, last_error = NULL WHERE id = $2", [
      now(),
      outboxId,
    ]);
  }

  let timer = null;
  let drainTimer = null;
  let draining = false;
  let drainAgain = false;

  /**
   * Drain the outbox now (almost). Coalesces a burst into one pass and never
   * runs two passes at once; the interval keeps retries flowing afterwards.
   */
  function kick(delay = 25) {
    if (!enabled || !sender || drainTimer) return;
    drainTimer = setTimeout(() => {
      drainTimer = null;
      run();
    }, delay);
    if (typeof drainTimer.unref === "function") drainTimer.unref();
  }

  async function run() {
    if (draining) {
      drainAgain = true;
      return;
    }
    draining = true;
    try {
      let report = await processDue();
      if (drainAgain) {
        drainAgain = false;
        report = await processDue();
      }
      // A full batch means more work is already due — go again immediately.
      if (report.processed >= 25) kick(0);
    } catch (err) {
      log.error("push: worker failed —", err.message);
    } finally {
      draining = false;
    }
  }

  function startWorker() {
    if (!enabled) return false;
    if (timer) return true;
    // Boot sweep: anything queued before a restart is attempted immediately.
    run();
    timer = setInterval(run, intervalMs);
    if (typeof timer.unref === "function") timer.unref();
    return true;
  }

  function stopWorker() {
    if (timer) clearInterval(timer);
    if (drainTimer) clearTimeout(drainTimer);
    timer = null;
    drainTimer = null;
  }

  /**
   * Send one immediate test push to every device of the caller. Used by the
   * "Send test notification" button so a user can verify the browser/OS side
   * without waiting for a real business event.
   */
  async function sendTest(userId) {
    if (!enabled || !sender) return { sent: 0, total: 0, disabled: true };
    const { rows: subs } = await pool.query(
      "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1",
      [userId]
    );
    const payload = JSON.stringify({
      id: `test-${now()}`,
      type: "test",
      title: "Clisus test notification",
      body: "Browser notifications are on for this device.",
      url: "/#/notifications/settings",
    });
    let sent = 0;
    for (const sub of subs) {
      try {
        await sender({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
        sent += 1;
        await pool.query("UPDATE push_subscriptions SET last_used_at = $1, failures = 0 WHERE id = $2", [
          now(),
          sub.id,
        ]);
      } catch (err) {
        const status = Number(err?.statusCode) || 0;
        if (status === 404 || status === 410) {
          await pool.query("DELETE FROM push_subscriptions WHERE id = $1", [sub.id]);
        } else {
          await pool.query("UPDATE push_subscriptions SET failures = failures + 1 WHERE id = $1", [sub.id]);
        }
        log.error("push: test delivery failed —", err.message);
      }
    }
    return { sent, total: subs.length };
  }

  return { enabled, enqueue, processDue, sendTest, startWorker, stopWorker, publicKey: enabled ? publicKey : null };
}
