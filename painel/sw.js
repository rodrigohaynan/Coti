// Avisos no celular: mostra o chamado da assistente e abre a conversa da pessoa.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let a = {};
  try { a = e.data.json(); } catch { /* aviso sem conteúdo */ }
  e.waitUntil(self.registration.showNotification(a.titulo || "Cotidiana Atende", {
    body: a.texto || "", icon: "icone-192.png", badge: "icone-192.png", tag: a.cliente || "atende-" + Date.now(), renotify: true, data: { cliente: a.cliente || "" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const cliente = e.notification.data?.cliente || "";
  e.waitUntil((async () => {
    const [janela] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!janela) return self.clients.openWindow(cliente ? "/?cliente=" + encodeURIComponent(cliente) : "/");
    janela.postMessage({ cliente });
    return janela.focus();
  })());
});
