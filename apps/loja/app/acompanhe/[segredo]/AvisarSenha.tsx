"use client";

/**
 * "Avisar no celular" no Acompanhe sem conta (plano da senha, PR 10; S6 e D8): o cliente do balcão, do totem ou do app liga,
 * NESTE aparelho, UM aviso quando a senha ficar pronta ("Senha 047 pronta", só a senha). A permissão do navegador só é pedida
 * no TOQUE, nunca ao abrir a página. Sem suporte (ou com os avisos desligados no servidor), o cartão não aparece; no iPhone
 * sem o aplicativo na Tela de Início, só a explicação. O link continua sendo o canal garantido.
 * A conversa com o navegador é a mesma do link do pedido online (`@erp/interface/avisos-do-navegador`, decisão 0071).
 */
import { useEffect, useState } from "react";
import { AVISO_DA_SENHA_ESTA_LIGADO, AVISO_DA_SENHA_EXPLICA, AVISO_DA_SENHA_LIGADO } from "@erp/dominio/acompanhe";
import { AVISOS_BLOQUEADOS, AVISOS_FALHARAM, AVISOS_NAO_PERMITIDOS, AVISOS_NO_IPHONE, AVISOS_PARADOS } from "@erp/dominio/loja-avisos";
import { inscrever, inscricaoDoNavegador, pedirPermissao, suporteDosAvisos } from "@erp/interface/avisos-do-navegador";
import { chaveDosAvisos } from "../../chave-dos-avisos";
import { esquecerLigacaoDaSenha, guardarLigacaoDaSenha, ligacaoDaSenha } from "../../meu-pedido/avisos";

type Estado = "carregando" | "escondido" | "iphone" | "desligado" | "ligando" | "ligado";

export function AvisarSenha({ segredo }: { segredo: string }) {
  const [estado, setEstado] = useState<Estado>("carregando");
  const [chave, setChave] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState("");

  useEffect(() => {
    let parado = false;
    void (async () => {
      const suporte = suporteDosAvisos();
      if (suporte !== "tem") return setEstado(suporte === "iphone" ? "iphone" : "escondido");
      try {
        const k = await chaveDosAvisos();
        if (parado) return;
        if (k === null) return setEstado("escondido");
        setChave(k);
        const ligado = !!(await ligacaoDaSenha(segredo));
        if (!parado) setEstado(ligado ? "ligado" : "desligado");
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
    if (Notification.permission === "denied") return setMensagem(AVISOS_BLOQUEADOS);
    setEstado("ligando");
    try {
      const permissao = await pedirPermissao();
      if (permissao !== "granted") {
        setEstado("desligado");
        return setMensagem(permissao === "denied" ? AVISOS_BLOQUEADOS : AVISOS_NAO_PERMITIDOS);
      }
      const inscricao = await inscrever(chave);
      const r = await fetch(`/api/loja/acompanhe/${encodeURIComponent(segredo)}/avisos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(inscricao.toJSON()),
      });
      const j = (await r.json().catch(() => ({}))) as { ref?: unknown; mensagem?: unknown };
      if (!r.ok || typeof j.ref !== "string") {
        setEstado("desligado");
        return setMensagem(typeof j.mensagem === "string" ? j.mensagem : AVISOS_FALHARAM);
      }
      await guardarLigacaoDaSenha(j.ref, segredo);
      setEstado("ligado");
      setMensagem(AVISO_DA_SENHA_LIGADO);
    } catch {
      setEstado("desligado");
      setMensagem(AVISOS_FALHARAM);
    }
  }

  async function parar() {
    setMensagem("");
    try {
      const inscricao = await inscricaoDoNavegador();
      if (inscricao) {
        const r = await fetch(`/api/loja/acompanhe/${encodeURIComponent(segredo)}/avisos/parar`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: inscricao.endpoint }),
        });
        if (!r.ok && r.status !== 404) return setMensagem("Não deu para desligar o aviso agora. Tente de novo.");
      }
      await esquecerLigacaoDaSenha(segredo);
      setEstado("desligado");
      setMensagem(AVISOS_PARADOS);
    } catch {
      setMensagem("Não deu para desligar o aviso agora. Tente de novo.");
    }
  }

  if (estado === "carregando" || estado === "escondido") return null;
  return (
    <section className="lo-cartao lo-avisos" aria-labelledby="lo-avisos-titulo" data-testid="avisos-da-senha">
      <h2 id="lo-avisos-titulo">Aviso no celular</h2>
      {estado === "iphone" ? (
        <p className="lo-suave">{AVISOS_NO_IPHONE}</p>
      ) : estado === "ligado" ? (
        <>
          <p data-testid="aviso-da-senha-ligado">{AVISO_DA_SENHA_ESTA_LIGADO}</p>
          <button type="button" className="lo-botao lo-botao--secundario" onClick={() => void parar()} data-testid="parar-aviso-da-senha">
            Parar o aviso
          </button>
        </>
      ) : (
        <>
          <p className="lo-suave">{AVISO_DA_SENHA_EXPLICA}</p>
          <button type="button" className="lo-botao" disabled={estado === "ligando"} onClick={() => void ligar()} data-testid="avisar-senha">
            {estado === "ligando" ? "Ligando…" : "Avisar no celular"}
          </button>
        </>
      )}
      <p className={mensagem === AVISO_DA_SENHA_LIGADO || mensagem === AVISOS_PARADOS ? "lo-ok" : "lo-suave"} role="status" aria-live="polite">
        {mensagem}
      </p>
    </section>
  );
}
