"use client";

/**
 * "Aviso no celular" do motoboy (E29 parte 4, decisão 0073; RC-18): a saída nova chega como notificação mesmo com a tela
 * apagada ou o aplicativo fechado (Web Push, o mesmo par de chaves da loja online, decisão 0071). A permissão do navegador
 * só é pedida no TOQUE em "Avisar neste celular". O aviso sai com a sessão ("Sair" para os avisos deste aparelho).
 * Sem suporte no navegador ou com os avisos desligados no servidor: o cartão explica e o aplicativo continua tocando com a
 * tela aberta.
 */
import { useEffect, useState } from "react";
import { Botao } from "@erp/interface";
import { chamar } from "../chamar";

type Estado = "carregando" | "sem_suporte" | "desligado_no_servidor" | "desligado" | "ligando" | "ligado";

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

export const AVISOS_DA_EQUIPE_LIGADOS = "Pronto: a saída nova chega como aviso neste celular, mesmo com a tela apagada.";
export const AVISOS_DA_EQUIPE_BLOQUEADOS = "Os avisos estão bloqueados neste celular. Permita as notificações deste aplicativo nas configurações do navegador.";

export function AvisosNoCelular() {
  const [estado, setEstado] = useState<Estado>("carregando");
  const [chave, setChave] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");

  useEffect(() => {
    let parado = false;
    void (async () => {
      if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return setEstado("sem_suporte");
      const r = await chamar<{ chave: string | null }>("/api/entregas/avisos");
      if (parado) return;
      if (!r.ok || !r.dados?.chave) return setEstado("desligado_no_servidor");
      setChave(r.dados.chave);
      let ligado = false;
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const inscricao = await reg?.pushManager.getSubscription();
        if (inscricao && mesmaChave(inscricao.options.applicationServerKey, deBase64url(r.dados.chave))) {
          const c = await chamar<{ ligado: boolean }>("/api/entregas/avisos/conferir", "POST", { endpoint: inscricao.endpoint });
          ligado = !!c.dados?.ligado;
        }
      } catch {
        ligado = false;
      }
      if (!parado) setEstado(ligado ? "ligado" : "desligado");
    })();
    return () => {
      parado = true;
    };
  }, []);

  async function ligar() {
    setMensagem("");
    if (!chave) return;
    if (Notification.permission === "denied") return setMensagem(AVISOS_DA_EQUIPE_BLOQUEADOS);
    setEstado("ligando");
    try {
      const permissao = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permissao !== "granted") {
        setEstado("desligado");
        return setMensagem(AVISOS_DA_EQUIPE_BLOQUEADOS);
      }
      const reg = await servicoPronto();
      const bytes = deBase64url(chave);
      let inscricao = await reg.pushManager.getSubscription();
      if (inscricao && !mesmaChave(inscricao.options.applicationServerKey, bytes)) {
        await inscricao.unsubscribe().catch(() => undefined);
        inscricao = null;
      }
      inscricao ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      const r = await chamar("/api/entregas/avisos", "POST", inscricao.toJSON());
      if (!r.ok) {
        setEstado("desligado");
        return setMensagem(r.mensagem);
      }
      setEstado("ligado");
      setMensagem(AVISOS_DA_EQUIPE_LIGADOS);
    } catch {
      setEstado("desligado");
      setMensagem("Não deu para ligar os avisos agora. Tente de novo daqui a pouco.");
    }
  }

  async function parar() {
    setMensagem("");
    const reg = await navigator.serviceWorker.getRegistration();
    const inscricao = await reg?.pushManager.getSubscription();
    if (inscricao) {
      const r = await chamar("/api/entregas/avisos/parar", "POST", { endpoint: inscricao.endpoint });
      if (!r.ok) return setMensagem(r.mensagem);
    }
    setEstado("desligado");
    setMensagem("Os avisos deste celular foram desligados.");
  }

  if (estado === "carregando") return null;
  return (
    <section className="en-feitas" aria-labelledby="en-avisos-titulo" data-testid="avisos-no-celular">
      <h2 id="en-avisos-titulo">Aviso no celular</h2>
      {estado === "sem_suporte" && <p className="en-suave">Este navegador não recebe avisos com a tela apagada. Deixe o aplicativo aberto: a saída nova toca dois bipes.</p>}
      {estado === "desligado_no_servidor" && <p className="en-suave">Os avisos no celular estão desligados neste servidor. Deixe o aplicativo aberto: a saída nova toca dois bipes.</p>}
      {estado === "ligado" && (
        <>
          <p data-testid="avisos-ligados">Avisos ligados neste celular: a saída nova chega mesmo com a tela apagada. Ao sair do aplicativo, os avisos param.</p>
          <Botao variante="secundario" onClick={() => void parar()}>
            Parar os avisos
          </Botao>
        </>
      )}
      {(estado === "desligado" || estado === "ligando") && (
        <>
          <p className="en-suave">Receba a saída nova como aviso neste celular, mesmo com a tela apagada. O aviso não mostra nome nem endereço do cliente.</p>
          <Botao variante="secundario" disabled={estado === "ligando"} onClick={() => void ligar()}>
            {estado === "ligando" ? "Ligando…" : "Avisar neste celular"}
          </Botao>
        </>
      )}
      {mensagem && (
        <p role="status" className="en-suave" data-testid="avisos-mensagem">
          {mensagem}
        </p>
      )}
    </section>
  );
}
