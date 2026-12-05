/*
 * Clisus service worker — browser push only.
 *
 * Scope: shows a system notification for a push sent by the API and opens the
 * right Clisus page when it is clicked. It deliberately does not cache or
 * intercept page requests, so it can never serve a stale build.
 */

self.addEventListener("install", () => {
  // A new worker takes over without waiting for every tab to close.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Clisus", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Clisus";
  const options = {
    body: data.body || "",
    icon: "/favicon.svg",
    badge: "/favicon.svg",
    // One tag per notification id keeps a burst from stacking silently.
    tag: data.id ? `clisus-${data.id}` : undefined,
    data: { url: data.url || "/#/notifications", id: data.id || null },
    timestamp: data.createdAt || Date.now(),
    // Silent notifications are deliberate: the account switched the sound off,
    // so the system banner appears without playing anything.
    silent: data.sound === false,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/#/notifications";
  const url = new URL(target, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        if (new URL(client.url).origin === self.location.origin) {
          // An open Clisus tab is focused and navigated to the target page.
          await client.focus();
          if ("navigate" in client) {
            try {
              await client.navigate(url);
            } catch {
              /* cross-origin or closed — fall through to openWindow */
            }
          }
          return;
        }
      }
      await self.clients.openWindow(url);
    })()
  );
});
