"use client";

/**
 * "Avisar no celular" (E28 parte 3, decisão 0071): o cliente liga, NESTE aparelho, um aviso a cada etapa do pedido (Web
 * Push). A permissão do navegador só é pedida no TOQUE do botão, nunca ao abrir a página. Sem suporte (navegador antigo,
 * iPhone sem o aplicativo na Tela de Início) ou com os avisos desligados no servidor, o cartão não aparece (ou explica o
 * iPhone): o link continua sendo o canal garantido (RC-08).
 *
 * - O navegador dá a inscrição (o endereço do servidor de push dele e duas chaves públicas); a loja grava no banco ligada
 *   ao pedido (e, no pedido da conta, à sessão da conta dona: sai com a conta).
 * - O aparelho guarda a ligação "inscrição -> link" (`../../meu-pedido/avisos.ts`) para o toque no aviso abrir o pedido.
 * - "Parar os avisos": só este aparelho e só este pedido (a inscrição do navegador continua para os outros pedidos).
 * - Ao abrir a página com os avisos ligados, o aparelho confere a inscrição do navegador: se ela não existe mais, ou foi
 *   feita com outra chave do servidor (o par foi trocado, ex.: servidor restaurado sem o kit; o servidor de push recusa e
 *   o worker encerra a inscrição, motivo "chave_recusada"), a ligação sai e a página oferece de novo "Avisar no celular"
 *   (revisão do PR 363, item 3). E pergunta ao servidor se a inscrição de AGORA do navegador (o endereço dela) está ligada
 *   a ESTE pedido (revisão do PR 363, rodada 2, item 7): a inscrição do navegador pode ter sido refeita com outro endereço
 *   (ligada a outro pedido) ou terminada no servidor; a mesma chave não basta para dizer "ligado". A resposta é só sim ou
 *   não (o servidor compara o resumo do endereço). Sem resposta (rede, limite), fica como estava.
 */
import { useEffect, useState } from "react";
import type { PedidoOnlinePublico } from "@erp/dominio/loja-pagamento";
import { AVISOS_ACABARAM, AVISOS_BLOQUEADOS, AVISOS_FALHARAM, AVISOS_LIGADOS, AVISOS_NAO_PERMITIDOS, AVISOS_NO_IPHONE, AVISOS_PARADOS, pedidoAindaAvisa } from "@erp/dominio/loja-avisos";
import { esquecerLigacaoDoAviso, guardarLigacaoDoAviso, ligacaoDoAviso } from "../../meu-pedido/avisos";
import { geracaoDaAba, podeGravar } from "../../meu-pedido/guardados";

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
/** O service worker pronto, com tempo máximo (no navegador que nunca o ativa, não fica girando para sempre). */
async function servicoPronto(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js");
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, nao) => setTimeout(() => nao(new Error("service worker sem resposta")), 10_000)),
  ]);
}

/**
 * Os avisos deste pedido ainda chegam a este navegador: ele tem a inscrição, feita com a chave pública de agora do
 * servidor, e o servidor diz que ESTA inscrição (pelo endereço) está ligada a este pedido.
 */
async function avisosAindaLigados(segredo: string, chave: string): Promise<boolean> {
  let endpoint: string;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const inscricao = await reg?.pushManager.getSubscription();
    if (!inscricao || !mesmaChave(inscricao.options.applicationServerKey, deBase64url(chave))) return false;
    endpoint = inscricao.endpoint;
  } catch {
    // Não deu para conferir: fica como estava (o worker encerra a inscrição se o servidor de push recusar).
    return true;
  }
  try {
    const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}/avisos/conferir`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
    if (!r.ok) return true;
    const j = (await r.json().catch(() => ({}))) as { ligados?: unknown };
    return j.ligados !== false;
  } catch {
    return true;
  }
}

export function AvisarNoCelular({ segredo, pedido }: { segredo: string; pedido: PedidoOnlinePublico }) {
  const [estado, setEstado] = useState<Estado>("carregando");
  const [chave, setChave] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");
  const aindaAvisa = pedidoAindaAvisa(pedido);

  useEffect(() => {
    let parado = false;
    void (async () => {
      const suporta = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      if (!suporta) {
        // iPhone no navegador (sem o aplicativo na Tela de Início): o Safari só dá avisos ao aplicativo instalado.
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
        let ligado = !!(await ligacaoDoAviso(segredo, geracaoDaAba()));
        if (ligado && !(await avisosAindaLigados(segredo, j.chave))) {
          // A inscrição deste navegador acabou, é de outra chave do servidor ou não é a deste pedido: os avisos deste
          // pedido não chegam mais aqui.
          await esquecerLigacaoDoAviso(segredo);
          ligado = false;
          if (!parado) setMensagem(AVISOS_ACABARAM);
        }
        if (parado) return;
        setEstado(ligado ? "ligado" : "desligado");
      } catch {
        if (!parado) setEstado("escondido");
      }
    })();
    return () => {
      parado = true;
    };
  }, [segredo]);

  async function ligar() {
    setMensagem("");
    if (!chave) return;
    // Aba de antes da saída da conta: não liga nada (recarrega).
    if (pedido.logado && !podeGravar()) return;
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
      // Inscrição feita com outra chave do servidor (troca de chave): refaz.
      if (inscricao && !mesmaChave(inscricao.options.applicationServerKey, bytes)) {
        await inscricao.unsubscribe().catch(() => undefined);
        inscricao = null;
      }
      inscricao ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}/avisos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(inscricao.toJSON()),
      });
      const j = (await r.json().catch(() => ({}))) as { ref?: unknown; mensagem?: unknown };
      if (!r.ok || typeof j.ref !== "string") {
        setEstado("desligado");
        return setMensagem(typeof j.mensagem === "string" ? j.mensagem : AVISOS_FALHARAM);
      }
      if (pedido.logado && !podeGravar()) return;
      await guardarLigacaoDoAviso(j.ref, segredo, { daConta: pedido.logado, g: geracaoDaAba() });
      setEstado("ligado");
      setMensagem(AVISOS_LIGADOS);
    } catch {
      setEstado("desligado");
      setMensagem(AVISOS_FALHARAM);
    }
  }

  async function parar() {
    setMensagem("");
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const inscricao = await reg?.pushManager.getSubscription();
      if (inscricao) {
        const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}/avisos/parar`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: inscricao.endpoint }),
        });
        if (!r.ok && r.status !== 404) return setMensagem("Não deu para desligar os avisos agora. Tente de novo.");
      }
      await esquecerLigacaoDoAviso(segredo);
      setEstado("desligado");
      setMensagem(AVISOS_PARADOS);
    } catch {
      setMensagem("Não deu para desligar os avisos agora. Tente de novo.");
    }
  }

  if (!aindaAvisa || estado === "carregando" || estado === "escondido") return null;
  return (
    <section className="lo-cartao lo-avisos" aria-labelledby="lo-avisos-titulo" data-testid="avisos-no-celular">
      <h2 id="lo-avisos-titulo">Avisos no celular</h2>
      {estado === "iphone" ? (
        <p className="lo-suave" data-testid="avisos-iphone">
          {AVISOS_NO_IPHONE}
        </p>
      ) : estado === "ligado" ? (
        <>
          <p data-testid="avisos-ligados">Avisos ligados neste aparelho: você recebe um aviso a cada etapa do pedido.</p>
          <button type="button" className="lo-botao lo-botao--secundario" onClick={() => void parar()} data-testid="parar-avisos">
            Parar os avisos
          </button>
        </>
      ) : (
        <>
          <p className="lo-suave">Receba um aviso neste aparelho a cada etapa do pedido, mesmo com esta página fechada. O aviso mostra só o primeiro nome e a etapa.</p>
          <button type="button" className="lo-botao" disabled={estado === "ligando"} onClick={() => void ligar()} data-testid="avisar-no-celular">
            {estado === "ligando" ? "Ligando…" : "Avisar no celular"}
          </button>
        </>
      )}
      <p className={mensagem === AVISOS_LIGADOS || mensagem === AVISOS_PARADOS ? "lo-ok" : "lo-suave"} role="status" aria-live="polite" data-testid="avisos-mensagem">
        {mensagem}
      </p>
    </section>
  );
}
