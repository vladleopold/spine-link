/* Consent-based Web Push handler for Spine-Link. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: "Your upload has an update." };
  }

  const title = String(payload.title || "Spine-Link upload status").slice(0, 80);
  const body = String(payload.body || "Your upload has an update.").slice(0, 180);
  let target = "/";
  try {
    const candidate = new URL(String(payload.url || "/"), self.location.origin);
    if (candidate.origin === self.location.origin) target = candidate.pathname + candidate.search + candidate.hash;
  } catch {
    target = "/";
  }

  event.waitUntil(self.registration.showNotification(title, {
    body,
    data: { url: target },
    tag: String(payload.tag || "spine-link-upload").slice(0, 100),
    renotify: false,
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let target = "/";
  try {
    const candidate = new URL(String(event.notification.data?.url || "/"), self.location.origin);
    if (candidate.origin === self.location.origin) target = candidate.href;
  } catch {
    target = self.location.origin + "/";
  }

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        if (client.url !== target && "navigate" in client) await client.navigate(target);
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});
