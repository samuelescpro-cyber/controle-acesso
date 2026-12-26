// Service worker do painel: só cuida dos botões das notificações de chamada.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("notificationclick", (e) => {
  const id = e.notification.data && e.notification.data.id;
  const acao = e.action || "ver";
  e.notification.close();
  e.waitUntil((async () => {
    const abas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const aba = abas.find((c) => new URL(c.url).origin === self.location.origin);
    if (aba) {
      await aba.focus();
      aba.postMessage({ tipo: "chamada", acao, id });
    } else {
      await self.clients.openWindow(`/?chamada=${id}&acao=${acao}`);
    }
  })());
});
