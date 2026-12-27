import { useEffect } from "react";
import type { FonteDaTela } from "../../fonte";
import type { MotivoParaDesconectar } from "../../fonte/tipos";
import type { Tela } from "../contexto";
import { ATUALIZAR_O_DESCANSO_MS, FIM_DO_PAGAMENTO, semRede, TENTAR_VOLTAR_MS } from "./tempos";

/** O totem que fica ligado o dia todo: o descanso não envelhece, o fora do ar volta sozinho e a internet que cai e volta. */
export function useRede({
  fonte,
  tela,
  telaRef,
  setTela,
  cobrancaRef,
  carregar,
  voltarAoDescanso,
}: {
  fonte: FonteDaTela | null;
  tela: Tela;
  telaRef: { readonly current: Tela };
  setTela: (t: Tela | ((t: Tela) => Tela)) => void;
  cobrancaRef: { readonly current: object | null };
  carregar: (f: FonteDaTela, o?: { soNoDescanso?: boolean }) => Promise<void>;
  voltarAoDescanso: (motivo?: MotivoParaDesconectar) => void;
}) {
  // Parado no descanso, o turno e o cardápio não envelhecem (DF5).
  useEffect(() => {
    if (!fonte || tela !== "descanso") return;
    const t = window.setInterval(() => void carregar(fonte, { soNoDescanso: true }), ATUALIZAR_O_DESCANSO_MS);
    return () => window.clearInterval(t);
  }, [fonte, tela, carregar]);

  // Fora do ar: tenta de novo sozinho, sem ninguém reiniciar o totem (DF4). Com um Pix aberto, quem traz de volta é a consulta
  // do pagamento.
  useEffect(() => {
    if (!fonte || tela !== "semrede") return;
    const t = window.setInterval(async () => {
      if (cobrancaRef.current || navigator.onLine === false) return;
      const s = await fonte.situacao().catch(() => null);
      if (s?.noAr && telaRef.current === "semrede" && !cobrancaRef.current) voltarAoDescanso();
    }, TENTAR_VOLTAR_MS);
    return () => window.clearInterval(t);
  }, [fonte, tela, voltarAoDescanso]);

  // O totem abriu (ou reabriu): nenhuma conta fica ligada de antes (H16).
  useEffect(() => {
    if (fonte) void fonte.desconectarConta("reinicio").catch(() => undefined);
  }, [fonte]);

  // H6: sem internet não vende. Volta sozinho quando a rede voltar. Com um Pix aberto (DF2), não zera: a consulta do pagamento,
  // logo abaixo, volta para a tela certa (a senha, o Pix ou o vencido).
  useEffect(() => {
    // A senha ou a devolução na tela: fica, e a volta ao descanso segue a conta dela (sem rede, daí vai ao fora do ar).
    const caiu = () => setTela(semRede);
    const voltou = () => {
      if (!cobrancaRef.current && !FIM_DO_PAGAMENTO.has(telaRef.current)) voltarAoDescanso();
    };
    window.addEventListener("offline", caiu);
    window.addEventListener("online", voltou);
    return () => {
      window.removeEventListener("offline", caiu);
      window.removeEventListener("online", voltou);
    };
  }, [voltarAoDescanso]);
}
