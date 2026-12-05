"use client";

/**
 * Autorizações do caixa (E18 parte 3; decisão 0039): os pedidos do caixa (sangria, suprimento, estorno,
 * desconto) com Aprovar e Recusar. A lista se atualiza sozinha a cada 5 segundos.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Selo } from "@erp/interface";
import type { PedidoDeAutorizacao } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { formatarDataHora } from "../formatar";

const NOME: Record<PedidoDeAutorizacao["situacao"], string> = {
  esperando: "Esperando você",
  aprovada: "Aprovada",
  recusada: "Recusada",
  vencida: "Venceu",
  usada: "Usada",
};
const VARIANTE: Record<PedidoDeAutorizacao["situacao"], "alerta" | "sucesso" | "perigo" | "neutro" | "info"> = {
  esperando: "alerta",
  aprovada: "sucesso",
  recusada: "perigo",
  vencida: "neutro",
  usada: "info",
};

export function Autorizacoes({ podeResponder }: { podeResponder: boolean }) {
  const [lista, setLista] = useState<PedidoDeAutorizacao[] | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [gravando, setGravando] = useState<number | null>(null);

  const carregar = useCallback(async () => {
    const r = await chamar<PedidoDeAutorizacao[]>("/api/caixa/autorizacoes/pendentes");
    if (r.ok && r.dados) {
      setLista(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), 5000);
    return () => clearInterval(t);
  }, [carregar]);

  async function responder(p: PedidoDeAutorizacao, aprovado: boolean) {
    setGravando(p.id);
    setOk("");
    const r = await chamar<PedidoDeAutorizacao>("/api/caixa/autorizacoes/responder", "POST", { id: p.id, aprovado });
    setGravando(null);
    if (!r.ok) return setErro(r.mensagem);
    setOk(`${aprovado ? "Aprovado" : "Recusado"}: ${p.resumo} (${p.pedidoPor}).`);
    void carregar();
  }

  const esperando = (lista ?? []).filter((p) => p.situacao === "esperando");
  const outros = (lista ?? []).filter((p) => p.situacao !== "esperando");

  return (
    <>
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {!lista && !erro && <p className="hor-vazio">Carregando os pedidos…</p>}
      {lista && esperando.length === 0 && <p className="hor-vazio">Nenhum pedido esperando. Quando o caixa pedir, chega um alerta e o pedido aparece aqui.</p>}
      {esperando.length > 0 && (
        <div className="balcao-lista" data-testid="autorizacoes">
          <div className="balcao-lista__cab" aria-hidden="true">
            <span>Pedido</span>
            <span>Resposta</span>
          </div>
          <ul className="hor-cats">
            {esperando.map((p) => (
              <li key={p.id} className="hor-cats__item">
                <article className="hor-cat" data-testid={`autorizacao-${p.id}`}>
                  <header className="hor-cat__cabeca">
                    <h3 className="hor-cat__nome">{p.resumo}</h3>
                    <Selo variante={VARIANTE[p.situacao]}>{NOME[p.situacao]}</Selo>
                  </header>
                  <p className="hor-cat__descricao">
                    {p.pedidoPor} no {p.terminal}, às {formatarDataHora(p.criadoEm)}. Vence às {formatarDataHora(p.expiraEm)}.
                  </p>
                  {podeResponder && <span className="hor-cat__acoes">
                    <Botao variante="secundario" disabled={gravando === p.id} onClick={() => void responder(p, false)}>
                      Recusar
                    </Botao>
                    <Botao variante="primario" disabled={gravando === p.id} onClick={() => void responder(p, true)} data-testid={`aprovar-${p.id}`}>
                      Aprovar
                    </Botao>
                  </span>}
                </article>
              </li>
            ))}
          </ul>
        </div>
      )}
      {outros.length > 0 && (
        <section className="hor-secao">
          <h2>Respondidos nas últimas 24 horas</h2>
          <ul>
            {outros.map((p) => (
              <li key={p.id}>
                {p.resumo} ({p.pedidoPor}): {NOME[p.situacao].toLowerCase()}
                {p.respondidoPor ? `, por ${p.respondidoPor}` : ""}.
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
