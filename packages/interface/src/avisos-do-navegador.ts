/**
 * A conversa com o navegador para os avisos no celular (Web Push; decisões 0071 e 0073), a mesma nas três telas que os ligam:
 * o pedido e as ofertas do Clube, na loja, e a saída nova do motoboy, na gestão. Há suporte, a inscrição ainda é da chave de
 * agora do servidor, pedir a permissão e inscrever. Os textos, as rotas e o que cada tela faz com o resultado ficam na tela.
 */

/** "iphone": o Safari só dá avisos ao aplicativo instalado na Tela de Início, e este está aberto no navegador. */
export function suporteDosAvisos(): "tem" | "iphone" | "nao_tem" {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "tem";
  const instalado = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) && !instalado ? "iphone" : "nao_tem";
}

const deBase64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const mesmaChave = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
};

/** A inscrição deste navegador, se houver (de qualquer chave). */
export async function inscricaoDoNavegador(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** A inscrição deste navegador, só se foi feita com esta chave do servidor (outra chave: os avisos não chegam mais por ela). */
export async function inscricaoDaChave(chave: string): Promise<PushSubscription | null> {
  const inscricao = await inscricaoDoNavegador();
  return inscricao && mesmaChave(inscricao.options.applicationServerKey, deBase64url(chave)) ? inscricao : null;
}

/** Pede a permissão (só chame no toque da pessoa). */
export const pedirPermissao = async (): Promise<NotificationPermission> => (Notification.permission === "granted" ? "granted" : Notification.requestPermission());

/** O service worker pronto, com tempo máximo (no navegador que nunca o ativa, não fica girando para sempre). */
async function servicoPronto(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js");
  return Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, nao) => setTimeout(() => nao(new Error("service worker sem resposta")), 10_000))]);
}

/** Inscreve este navegador com a chave do servidor (já inscrito com ela: a mesma; com outra, refaz). */
export async function inscrever(chave: string): Promise<PushSubscription> {
  const reg = await servicoPronto();
  const bytes = deBase64url(chave);
  let inscricao = await reg.pushManager.getSubscription();
  if (inscricao && !mesmaChave(inscricao.options.applicationServerKey, bytes)) {
    await inscricao.unsubscribe().catch(() => undefined);
    inscricao = null;
  }
  return inscricao ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }));
}
