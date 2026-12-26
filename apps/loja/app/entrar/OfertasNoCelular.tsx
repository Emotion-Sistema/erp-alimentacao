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
import { inscrever, inscricaoDaChave, inscricaoDoNavegador, pedirPermissao, suporteDosAvisos } from "@erp/interface/avisos-do-navegador";
import { chaveDosAvisos } from "../chave-dos-avisos";

type Estado = "carregando" | "escondido" | "iphone" | "desligado" | "ligando" | "ligado";

const postar = (acao: string, corpo: unknown) => fetch(`/api/loja/conta/${acao}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) });

export function OfertasNoCelular() {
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
        const inscricao = await inscricaoDaChave(k);
        let ligado = false;
        if (inscricao) {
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
      const permissao = await pedirPermissao();
      if (permissao !== "granted") {
        setEstado("desligado");
        return setMensagem(permissao === "denied" ? AVISOS_BLOQUEADOS : AVISOS_NAO_PERMITIDOS);
      }
      const r = await postar("clube-ofertas-ligar", (await inscrever(chave)).toJSON());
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
      const inscricao = await inscricaoDoNavegador();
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
