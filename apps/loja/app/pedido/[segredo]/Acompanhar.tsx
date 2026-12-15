"use client";

/**
 * O pedido online pelo link (E27, decisão 0057). Só LÊ o que o servidor diz, a cada poucos segundos enquanto o pagamento
 * não se resolve: a tela nunca libera o pedido (quem libera é a confirmação autenticada do banco). No simulador
 * (homologação e treino), o botão "Simular pagamento (teste)" faz o papel do banco pelo caminho de verdade.
 */
import { useCallback, useEffect, useState } from "react";
import type { PedidoOnlinePublico } from "@erp/dominio/loja-pagamento";
import { textoDosCentavos } from "@erp/dominio/produtos";

const CARRINHO = "emotion-loja-carrinho-v1";
const A_CADA_MS = 3000;
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function Acompanhar({ segredo }: { segredo: string }) {
  const [pedido, setPedido] = useState<PedidoOnlinePublico | null>(null);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [simulando, setSimulando] = useState(false);
  const [codigo, setCodigo] = useState("");

  const ler = useCallback(async () => {
    try {
      const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}`, { cache: "no-store" });
      if (r.status === 404) return setErro("Pedido não encontrado. Confira o endereço do link.");
      if (!r.ok) return setErro("Não deu para ver o pedido agora. Tentando de novo…");
      setErro("");
      setPedido((await r.json()) as PedidoOnlinePublico);
    } catch {
      setErro("Sem conexão. Tentando de novo…");
    }
  }, [segredo]);

  // A devolver também se atualiza: vira "devolvido" quando o provedor confirma (E27 parte 2).
  const aberto = !pedido || pedido.situacao === "gerando" || pedido.situacao === "aguardando_pagamento" || pedido.situacao === "a_devolver";
  useEffect(() => {
    void ler();
    if (!aberto) return;
    const t = setInterval(() => void ler(), A_CADA_MS);
    return () => clearInterval(t);
  }, [ler, aberto]);

  // Pago: o carrinho deste aparelho já virou pedido.
  useEffect(() => {
    if (pedido?.situacao !== "pago" && pedido?.situacao !== "na_fatura") return;
    try {
      localStorage.removeItem(CARRINHO);
    } catch {
      /* sem memória: nada guardado */
    }
  }, [pedido?.situacao]);

  async function copiar(texto: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setAviso("Código Pix copiado. Cole no aplicativo do seu banco.");
    } catch {
      setAviso("Não deu para copiar: selecione o código e copie.");
    }
  }

  async function simular() {
    setSimulando(true);
    try {
      const r = await fetch(`/api/loja/pedido/${encodeURIComponent(segredo)}/simular`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(pedido?.simulacaoPedeCodigo ? { codigo } : {}) });
      const j = (await r.json().catch(() => ({}))) as PedidoOnlinePublico & { mensagem?: string };
      if (r.ok) setPedido(j);
      else setAviso(j.mensagem ?? "O banco simulado recusou.");
    } finally {
      setSimulando(false);
    }
  }

  if (!pedido)
    return (
      <section className="lo-cartao lo-conta" aria-busy={!erro}>
        <p className={erro ? "lo-aviso" : "lo-suave"} role={erro ? "alert" : undefined}>
          {erro || "Carregando o seu pedido…"}
        </p>
      </section>
    );

  return (
    <div className="lo-conta" data-testid="pedido-online">
      <section className={`lo-cartao lo-pedido lo-pedido--${pedido.situacao}`} aria-live="polite">
        <h2 data-testid="situacao-do-pedido">{TITULO[pedido.situacao]}</h2>
        <p>{pedido.texto}</p>
        {pedido.pix && (
          <div className="lo-pix">
            <p>
              Valor: <strong>{textoDosCentavos(pedido.aPagarCentavos)}</strong>. Pague até as <strong>{hora(pedido.pix.expiraEm)}</strong>.
            </p>
            <label className="lo-campo">
              Pix copia e cola
              <textarea className="lo-entrada lo-pix__codigo" readOnly rows={3} value={pedido.pix.copiaECola} data-testid="pix-copia-e-cola" />
            </label>
            <button type="button" className="lo-botao" onClick={() => void copiar(pedido.pix!.copiaECola)}>
              Copiar o código Pix
            </button>
            {pedido.simulacao && (
              <div className="lo-teste">
                <p className="lo-suave">Ambiente de teste: este Pix é de mentira e nada é cobrado.</p>
                {pedido.simulacaoPedeCodigo && (
                  <label className="lo-campo">
                    Código de teste da homologação
                    <input className="lo-entrada" type="password" autoComplete="off" maxLength={200} value={codigo} onChange={(e) => setCodigo(e.target.value)} data-testid="codigo-de-teste" />
                  </label>
                )}
                <button
                  type="button"
                  className="lo-botao lo-botao--secundario"
                  disabled={simulando || (pedido.simulacaoPedeCodigo && !codigo)}
                  onClick={() => void simular()}
                  data-testid="simular-pagamento"
                >
                  Simular pagamento (teste)
                </button>
              </div>
            )}
          </div>
        )}
        {(pedido.situacao === "expirado" || pedido.situacao === "falhou" || pedido.situacao === "recusado" || pedido.situacao === "sem_confirmacao") && (
          <a className="lo-botao" href="/cardapio">
            Voltar ao carrinho
          </a>
        )}
        {erro && <p className="lo-aviso">{erro}</p>}
        {aviso && (
          <p className="lo-ok" role="status">
            {aviso}
          </p>
        )}
      </section>

      <section className="lo-cartao" aria-labelledby="lo-resumo-titulo">
        <h2 id="lo-resumo-titulo">Resumo</h2>
        <ul className="lo-resumo" data-testid="resumo-do-pedido">
          {pedido.itens.map((i, n) => (
            <li key={n}>
              <span>
                {i.quantidade} × {i.nome}
              </span>
              <span>{textoDosCentavos(i.totalCentavos)}</span>
            </li>
          ))}
        </ul>
        <dl className="lo-contas">
          <dt>Produtos</dt>
          <dd>{textoDosCentavos(pedido.subtotalCentavos)}</dd>
          {pedido.receber === "entrega" && (
            <>
              <dt>Entrega</dt>
              <dd>{pedido.taxaEntregaCentavos ? textoDosCentavos(pedido.taxaEntregaCentavos) : "Grátis"}</dd>
            </>
          )}
          {pedido.descontoCentavos > 0 && (
            <>
              <dt>Desconto</dt>
              <dd>− {textoDosCentavos(pedido.descontoCentavos)}</dd>
            </>
          )}
          <dt>Total</dt>
          <dd data-testid="total-do-pedido">{textoDosCentavos(pedido.totalCentavos)}</dd>
          {pedido.faturaEmpresaCentavos > 0 && (
            <>
              <dt>A empresa paga na fatura</dt>
              <dd data-testid="fatura-do-pedido">− {textoDosCentavos(pedido.faturaEmpresaCentavos)}</dd>
              <dt>Você paga</dt>
              <dd data-testid="a-pagar-do-pedido">{textoDosCentavos(pedido.aPagarCentavos)}</dd>
            </>
          )}
        </dl>
        <p className="lo-suave">{pedido.receber === "entrega" ? "Entrega no endereço informado." : "Retirada na loja."}</p>
      </section>
    </div>
  );
}

const TITULO: Record<PedidoOnlinePublico["situacao"], string> = {
  gerando: "Gerando o pagamento",
  aguardando_pagamento: "Aguardando o pagamento",
  pago: "Pedido confirmado",
  expirado: "O tempo para pagar acabou",
  falhou: "Não deu para gerar o pagamento",
  recusado: "Cartão recusado",
  sem_confirmacao: "Pagamento não confirmado",
  a_devolver: "Pagamento a devolver",
  devolvido: "Pagamento devolvido",
  na_fatura: "Pedido confirmado",
  cancelado: "Pedido cancelado",
};
