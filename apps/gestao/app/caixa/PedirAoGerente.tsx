"use client";

/**
 * "Pedir ao gerente pelo celular" (E18 parte 3; decisão 0039): sem ninguém ao lado para digitar a senha, o
 * caixa pede pelo sistema. O pedido leva a operação exata (valor, pagamento, comanda); a tela pergunta a cada
 * 3 segundos e, aprovado, segue sozinha. Mudou o valor: o pedido antigo não vale, peça de novo.
 */
import { useEffect, useRef, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import type { PedidoDeAutorizacao } from "@erp/dominio/caixa";
import { chamar } from "../chamar";
import { novaChave } from "../atendimento/acoes-do-pedido";

export function PedirAoGerente({ contexto, aoAprovar }: { contexto: Record<string, unknown> | null; aoAprovar: (autorizacaoId: number) => void }) {
  const [pedido, setPedido] = useState<PedidoDeAutorizacao | null>(null);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const chaveDoContexto = contexto ? JSON.stringify(contexto) : "";
  const pedidoPara = useRef("");
  const usado = useRef(false);

  // Mudou a operação: o pedido feito não vale para ela.
  useEffect(() => {
    if (pedido && pedidoPara.current !== chaveDoContexto) setPedido(null);
  }, [chaveDoContexto, pedido]);

  useEffect(() => {
    if (!pedido || pedido.situacao !== "esperando") return;
    const t = setInterval(async () => {
      const r = await chamar<PedidoDeAutorizacao>(`/api/caixa/autorizacoes/situacao?id=${pedido.id}`);
      if (r.ok && r.dados) setPedido(r.dados);
    }, 3000);
    return () => clearInterval(t);
  }, [pedido]);

  useEffect(() => {
    if (pedido?.situacao === "aprovada" && !usado.current) {
      usado.current = true;
      aoAprovar(pedido.id);
    }
  }, [pedido, aoAprovar]);

  async function pedir() {
    setErro("");
    if (!contexto) return setErro("Preencha a operação (valor, itens) antes de pedir.");
    setEnviando(true);
    usado.current = false;
    pedidoPara.current = chaveDoContexto;
    const r = await chamar<PedidoDeAutorizacao>("/api/caixa/autorizacoes", "POST", { contexto, chave: novaChave("caixa-autorizacao") });
    setEnviando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setPedido(r.dados);
  }

  return (
    <div className="cx-pedir" data-testid="pedir-ao-gerente">
      {(!pedido || pedido.situacao === "recusada" || pedido.situacao === "vencida") && (
        <Botao type="button" variante="secundario" disabled={enviando} onClick={() => void pedir()}>
          {enviando ? "Pedindo..." : "Pedir ao gerente pelo celular"}
        </Botao>
      )}
      {pedido?.situacao === "esperando" && (
        <Aviso tipo="info">
          <span role="status">Pedido enviado ao gerente e ao supervisor: {pedido.resumo}. Esperando a resposta…</span>
        </Aviso>
      )}
      {pedido?.situacao === "aprovada" && (
        <Aviso tipo="sucesso">
          <span role="status">Aprovado por {pedido.respondidoPor}. Lançando…</span>
        </Aviso>
      )}
      {pedido?.situacao === "recusada" && <Aviso tipo="perigo">Recusado por {pedido.respondidoPor}.</Aviso>}
      {pedido?.situacao === "vencida" && <Aviso tipo="atencao">O pedido venceu sem resposta. Peça de novo.</Aviso>}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
    </div>
  );
}
