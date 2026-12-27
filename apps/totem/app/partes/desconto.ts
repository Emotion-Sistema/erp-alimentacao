import { useCallback, useEffect, useRef, useState } from "react";
import type { FonteDaTela } from "../../fonte";
import type { ModoDeComer, PedidoDoTotem } from "../../fonte/tipos";
import { PREMIOS_POR_PEDIDO, type ConfirmacaoNaTela, type ContextoDoTotem, type LinhaDoCarrinho } from "../contexto";
import { VIGIA_DA_CONFIRMACAO_MS } from "./tempos";

/** O desconto e a troca de pontos da conta (PR T3b parte 2b): os prêmios escolhidos e a confirmação no celular. */
export function useBeneficios() {
  /** PR T3b parte 2b: os prêmios do Clube escolhidos e a confirmação no celular (os 2 números na tela). */
  const [premios, setPremios] = useState<number[]>([]);
  const [confirmacao, setConfirmacao] = useState<ConfirmacaoNaTela | null>(null);
  /** Muda quando a confirmação deixa de valer: os 2 números pedidos antes disso, se chegarem depois, não aparecem. */
  const pedidaRef = useRef(0);
  const esquecerConfirmacao = useCallback(() => {
    pedidaRef.current += 1;
    setConfirmacao(null);
  }, []);
  /** Sem a conta (ou com outra), nada de desconto nem troca (PR T3b parte 2b). */
  const esquecerBeneficios = useCallback(() => {
    setPremios([]);
    esquecerConfirmacao();
  }, [esquecerConfirmacao]);
  return { premios, setPremios, confirmacao, setConfirmacao, pedidaRef, esquecerConfirmacao, esquecerBeneficios };
}
export type Beneficios = ReturnType<typeof useBeneficios>;

/** A confirmação que deixa de valer quando o pedido muda, e a pergunta ao servidor enquanto a tela mostra os 2 números. */
export function useConfirmacaoNoCelular({
  fonte,
  modo,
  carrinho,
  beneficios: { premios, confirmacao, setConfirmacao, esquecerConfirmacao },
  setToast,
}: {
  fonte: FonteDaTela | null;
  modo: ModoDeComer;
  carrinho: LinhaDoCarrinho[];
  beneficios: Beneficios;
  setToast: (texto: string) => void;
}) {
  // O pedido mudou (itens, modo, prêmios) depois de pedir a confirmação: ela não vale mais (o valor é outro); pede de novo.
  const pedidoDaConfirmacao = JSON.stringify([modo, carrinho.map(({ chave: _c, ...it }) => it), premios]);
  const pedidoDaConfirmacaoRef = useRef(pedidoDaConfirmacao);
  useEffect(() => {
    if (pedidoDaConfirmacaoRef.current !== pedidoDaConfirmacao) esquecerConfirmacao();
    pedidoDaConfirmacaoRef.current = pedidoDaConfirmacao;
  }, [pedidoDaConfirmacao, esquecerConfirmacao]);
  // Esperando o celular: pergunta a cada 2 s. Autorizada: o pedido revisa de novo com ela (o total cai). Vencida ou encerrada
  // (3 números errados, a conta saiu): a tela avisa e oferece pedir de novo.
  const esperandoCelular = confirmacao?.estado === "aguardando" ? confirmacao.autorizacaoId : null;
  useEffect(() => {
    if (!fonte || !esperandoCelular) return;
    const id = window.setInterval(() => {
      fonte
        .situacaoDaConfirmacao(esperandoCelular)
        .then((estado) => {
          if (estado === "aguardando") return;
          setConfirmacao((c) => (c && c.autorizacaoId === esperandoCelular ? (estado === "autorizada" ? { ...c, estado } : null) : c));
          if (estado === "autorizada") setToast("Confirmado no seu celular");
          else setToast("A confirmação não vale mais. Toque em Confirmar no celular de novo.");
        })
        .catch(() => undefined);
    }, VIGIA_DA_CONFIRMACAO_MS);
    return () => window.clearInterval(id);
  }, [fonte, esperandoCelular]);
}

export function acoesDoDesconto({
  fonte,
  pedido,
  beneficios: { premios, setPremios, confirmacao, setConfirmacao, pedidaRef, esquecerConfirmacao },
  setErro,
}: {
  fonte: FonteDaTela;
  pedido: PedidoDoTotem;
  beneficios: Beneficios;
  setErro: (texto: string) => void;
}): Pick<ContextoDoTotem, "premios" | "alternarPremio" | "confirmacao" | "pedirConfirmacao" | "cancelarConfirmacao"> {
  return {
    premios,
    alternarPremio: (premioId) =>
      setPremios((p) => (p.includes(premioId) ? p.filter((x) => x !== premioId) : p.length >= PREMIOS_POR_PEDIDO ? p : [...p, premioId])),
    confirmacao,
    pedirConfirmacao: () => {
      setErro("");
      const pedida = (pedidaRef.current += 1);
      const vale = () => pedidaRef.current === pedida;
      fonte
        .pedirConfirmacao({ ...pedido, autorizacaoId: null })
        .then((c) => vale() && setConfirmacao({ ...c, estado: "aguardando" }))
        .catch((e) => vale() && setErro(e instanceof Error ? e.message : "Não deu para pedir a confirmação agora. Tente de novo."));
    },
    cancelarConfirmacao: esquecerConfirmacao,
  };
}
