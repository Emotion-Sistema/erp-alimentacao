"use client";

import { useEffect, useState } from "react";
import { BOTAO_PARAR_OFERTAS, OFERTAS_PARADAS, OFERTAS_PARAR_NAO_DEU, PAGINA_DO_DESCADASTRO } from "@erp/dominio/clube-campanhas";

const CODIGO = /^[0-9a-f]{64}$/;
type Estado = "carregando" | "pronto" | "enviando" | "parou" | "nao_deu";

/** O botão "Não quero mais ofertas" com o código que veio na notificação; o resultado sempre aparece. */
export function Descadastro() {
  const [codigo, setCodigo] = useState<string | null>(null);
  const [estado, setEstado] = useState<Estado>("carregando");
  useEffect(() => {
    // Sem o código certo no endereço (aberta à mão, link cortado): o caminho é a conta.
    const c = window.location.hash.slice(1);
    setCodigo(CODIGO.test(c) ? c : null);
    setEstado(CODIGO.test(c) ? "pronto" : "nao_deu");
  }, []);
  async function parar() {
    if (!codigo || estado === "enviando") return;
    setEstado("enviando");
    try {
      const r = await fetch("/api/loja/ofertas/parar", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ codigo }), credentials: "omit" });
      setEstado(r.ok ? "parou" : "nao_deu");
    } catch {
      setEstado("nao_deu");
    }
  }
  return (
    <section className="lo lo-conta" data-testid="pagina-do-descadastro">
      <div className="lo-cartao">
        {estado === "parou" ? (
          <p role="status" data-testid="descadastro-pronto">
            {OFERTAS_PARADAS}
          </p>
        ) : estado === "nao_deu" ? (
          <p role="alert" data-testid="descadastro-nao-deu">
            {OFERTAS_PARAR_NAO_DEU}
          </p>
        ) : (
          <p>{PAGINA_DO_DESCADASTRO}</p>
        )}
        <div className="lo-acoes lo-acoes--inicio">
          {codigo && (estado === "pronto" || estado === "enviando") && (
            <button type="button" className="lo-botao lo-botao--secundario" data-testid="descadastrar" onClick={() => void parar()} disabled={estado === "enviando"}>
              {BOTAO_PARAR_OFERTAS}
            </button>
          )}
          <a className="lo-botao" href="/cardapio">
            Ver o cardápio
          </a>
          <a className="lo-botao lo-botao--secundario" href="/entrar">
            Ir para a sua conta
          </a>
        </div>
      </div>
    </section>
  );
}
