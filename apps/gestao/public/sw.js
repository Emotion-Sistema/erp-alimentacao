// Service worker mínimo da gestão: o toque na notificação e o aviso no celular da equipe (Web Push; E29 parte 4, decisão
// 0073: a saída nova do motoboy chega mesmo com a tela apagada). Sem cache e sem fetch.
/* global self */

/** Só caminhos da própria gestão ("/entregas"), nunca outro site. Nulo: só traz o aplicativo para a frente. */
const caminhoProprio = (c) => (typeof c === "string" && /^\/[a-z0-9/-]*$/.test(c) && !c.startsWith("//") ? c : null);

self.addEventListener("push", (evento) => {
  let c;
  try {
    c = evento.data ? evento.data.json() : null;
  } catch {
    c = null;
  }
  // O Chrome exige mostrar algo a cada aviso que chega (userVisibleOnly): sem conteúdo legível, um aviso genérico.
  const titulo = c && typeof c.titulo === "string" ? c.titulo.slice(0, 60) : "E-MOTION";
  const texto = c && typeof c.texto === "string" ? c.texto.slice(0, 200) : "Você tem um aviso novo. Abra o aplicativo.";
  const etiqueta = c && typeof c.etiqueta === "string" ? c.etiqueta.slice(0, 60) : "equipe-aviso";
  evento.waitUntil(
    self.registration.showNotification(titulo, {
      body: texto,
      tag: etiqueta,
      renotify: true,
      requireInteraction: true,
      vibrate: [250, 120, 250],
      icon: "/marca/icone-192.png",
      data: { abrir: caminhoProprio(c && c.abrir) },
    }),
  );
});

self.addEventListener("notificationclick", (evento) => {
  evento.notification.close();
  const abrir = caminhoProprio(evento.notification.data && evento.notification.data.abrir);
  evento.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((janelas) => {
      for (const j of janelas) {
        if (!("focus" in j)) continue;
        // A navegação pode falhar (janela de outra origem, navegação recusada): ao menos traz o aplicativo para a frente.
        if (abrir && "navigate" in j) return j.navigate(abrir).then((x) => (x || j).focus()).catch(() => j.focus());
        return j.focus();
      }
      return self.clients.openWindow(abrir || "/");
    }),
  );
});
