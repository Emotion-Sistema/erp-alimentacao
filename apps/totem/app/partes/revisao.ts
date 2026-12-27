import { useEffect } from "react";
import type { FonteDaTela } from "../../fonte";
import { ErroDoServidor } from "../../fonte/servidor";
import type { PedidoDoTotem, RevisaoDoPedido } from "../../fonte/tipos";
import type { Tela } from "../contexto";
import { FALHAS_DA_REVISAO, REVISAR_DE_NOVO_MS, semRede } from "./tempos";

/** Revisão do pedido pela fonte (o servidor confere preço, horário e o que está à venda) a cada mudança do pedido. */
export function useRevisao({
  fonte,
  pedido,
  temConta,
  recusas,
  setRevisao,
  setAvisoDaRevisao,
  setTela,
}: {
  fonte: FonteDaTela | null;
  pedido: PedidoDoTotem;
  /** A conta que entra ou sai muda os pontos do pedido (PR T3b parte 2a): revisa de novo. */
  temConta: boolean;
  /** Quantas vezes o servidor recusou o Pagar, ou o Pagar velho foi cancelado: a cada uma, o que ele mostrou antes já não vale. */
  recusas: number;
  setRevisao: (r: RevisaoDoPedido | null) => void;
  setAvisoDaRevisao: (texto: string | null) => void;
  setTela: (t: (t: Tela) => Tela) => void;
}) {
  useEffect(() => {
    setAvisoDaRevisao(null);
    if (!fonte || !pedido.itens.length) return setRevisao(null);
    let valendo = true;
    let falhas = 0;
    let espera: number | undefined;
    const revisar = async () => {
      try {
        const r = await fonte.revisar(pedido);
        if (!valendo) return;
        setRevisao(r);
        setAvisoDaRevisao(null);
      } catch (e) {
        if (!valendo) return;
        const status = e instanceof ErroDoServidor ? e.status : 0;
        const muitosToques = status === 429;
        // Sem revisão não há total: nada segue para o pagamento.
        setRevisao(null);
        if (status === 401 || status === 403) return setTela(semRede);
        // O servidor recusou este pedido: tentar de novo dá na mesma; a frase dele diz o motivo.
        if (status >= 400 && status < 500 && !muitosToques) return setAvisoDaRevisao((e as Error).message);
        if (!muitosToques && ++falhas >= FALHAS_DA_REVISAO) return setTela(semRede);
        setAvisoDaRevisao(muitosToques ? "Muitos toques seguidos. Espere um pouco: seu pedido está guardado." : "Estamos conferindo seu pedido. Um instante.");
        espera = window.setTimeout(revisar, muitosToques ? REVISAR_DE_NOVO_MS.muitosToques : REVISAR_DE_NOVO_MS.semResposta);
      }
    };
    void revisar();
    return () => {
      valendo = false;
      window.clearTimeout(espera);
    };
  }, [fonte, pedido, temConta, recusas]);
}
