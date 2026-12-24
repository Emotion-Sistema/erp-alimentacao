"use client";

/**
 * "Receber ofertas neste celular" (decisão 0072, parte 6b; migração 0108): o membro com as ofertas ligadas escolhe, NESTE
 * aparelho, receber as campanhas do Clube por notificação (Web Push, o mesmo da decisão 0071). A permissão do navegador só é
 * pedida no toque. Sem suporte (ou iPhone sem o aplicativo na Tela de Início, ou os avisos desligados no servidor), só a
 * explicação. "Parar neste celular" para só este aparelho; "Desligar as ofertas" (na conta) e o "Não quero mais ofertas" da
 * própria notificação param todos.
 */
import { useEffect, useState } from "react";
import { OFERTAS_NAVEGADOR } from "@erp/dominio/clube-campanhas";
import { AVISOS_BLOQUEADOS, AVISOS_NAO_PERMITIDOS, AVISOS_NO_IPHONE } from "@erp/dominio/loja-avisos";

type Estado = "carregando" | "escondido" | "iphone" | "desligado" | "ligando" | "ligado";

const deBase64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
const mesmaChave = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
};
async function servicoPronto(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js");
  return Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, nao) => setTimeout(() => nao(new Error("service worker sem resposta")), 10_000))]);
}
const postar = (acao: string, corpo: unknown) => fetch(`/api/loja/conta/${acao}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });

export function OfertasNoCelular() {
  const [estado, setEstado] = useState<Estado>("carregando");
  const [chave, setChave] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");

  useEffect(() => {
    let parado = false;
    void (async () => {
      const suporta = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      if (!suporta) {
        const instalado = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
        setEstado(/iPhone|iPad|iPod/.test(navigator.userAgent) && !instalado ? "iphone" : "escondido");
        return;
      }
      try {
        const r = await fetch("/api/loja/avisos", { cache: "no-store" });
        const j = (await r.json().catch(() => ({}))) as { chave?: unknown };
        if (parado) return;
        if (!r.ok || typeof j.chave !== "string") return setEstado("escondido");
        setChave(j.chave);
        const reg = await navigator.serviceWorker.getRegistration();
        const inscricao = await reg?.pushManager.getSubscription();
        let ligado = false;
        if (inscricao && mesmaChave(inscricao.options.applicationServerKey, deBase64url(j.chave))) {
          const c = await postar("clube-ofertas-conferir", { endpoint: inscricao.endpoint });
          const x = (await c.json().catch(() => ({}))) as { ligadas?: unknown };
          ligado = c.ok && x.ligadas === true;
        }
        if (!parado) setEstado(ligado ? "ligado" : "desligado");
      } catch {
        if (!parado) setEstado("escondido");
      }
    })();
    return () => {
      parado = true;
    };
  }, []);

  async function ligar() {
    setMensagem("");
    if (!chave) return;
    if (Notification.permission === "denied") return setMensagem(AVISOS_BLOQUEADOS);
    setEstado("ligando");
    try {
      const permissao = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permissao !== "granted") {
        setEstado("desligado");
        return setMensagem(permissao === "denied" ? AVISOS_BLOQUEADOS : AVISOS_NAO_PERMITIDOS);
      }
      const reg = await servicoPronto();
      const bytes = deBase64url(chave);
      let inscricao = await reg.pushManager.getSubscription();
      if (inscricao && !mesmaChave(inscricao.options.applicationServerKey, bytes)) {
        await inscricao.unsubscribe().catch(() => undefined);
        inscricao = null;
      }
      inscricao ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      const r = await postar("clube-ofertas-ligar", inscricao.toJSON());
      const j = (await r.json().catch(() => ({}))) as { ref?: unknown; mensagem?: unknown };
      if (!r.ok || typeof j.ref !== "string") {
        setEstado("desligado");
        return setMensagem(typeof j.mensagem === "string" ? j.mensagem : OFERTAS_NAVEGADOR);
      }
      setEstado("ligado");
      setMensagem("Pronto: as ofertas do Clube chegam neste celular.");
    } catch {
      setEstado("desligado");
      setMensagem(OFERTAS_NAVEGADOR);
    }
  }

  async function parar() {
    setMensagem("");
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const inscricao = await reg?.pushManager.getSubscription();
      if (inscricao) {
        const r = await postar("clube-ofertas-parar", { endpoint: inscricao.endpoint });
        if (!r.ok) return setMensagem("Não deu para parar agora. Tente de novo.");
      }
      setEstado("desligado");
      setMensagem("As ofertas não chegam mais neste celular.");
    } catch {
      setMensagem("Não deu para parar agora. Tente de novo.");
    }
  }

  if (estado === "carregando" || estado === "escondido") return null;
  return (
    <div className="lo-form" data-testid="ofertas-no-celular">
      <h4>Ofertas neste celular</h4>
      {estado === "iphone" ? (
        <p className="lo-suave">{AVISOS_NO_IPHONE}</p>
      ) : estado === "ligado" ? (
        <>
          <p data-testid="ofertas-ligadas-no-celular">As ofertas do Clube chegam neste celular (no máximo uma por dia). Na notificação, “Não quero mais ofertas” desliga em um toque.</p>
          <button type="button" className="lo-botao lo-botao--secundario" onClick={() => void parar()} data-testid="parar-ofertas-no-celular">
            Parar neste celular
          </button>
        </>
      ) : (
        <>
          <p className="lo-suave">Receba as ofertas do Clube por notificação neste celular, mesmo com o aplicativo fechado.</p>
          <button type="button" className="lo-botao lo-botao--secundario" disabled={estado === "ligando"} onClick={() => void ligar()} data-testid="receber-ofertas-no-celular">
            {estado === "ligando" ? "Ligando…" : "Receber ofertas neste celular"}
          </button>
        </>
      )}
      <p className="lo-suave" role="status" aria-live="polite" data-testid="ofertas-mensagem">
        {mensagem}
      </p>
    </div>
  );
}
