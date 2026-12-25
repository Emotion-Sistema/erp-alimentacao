/**
 * O relógio da batida do totem (decisão 0066, PR T1b, H50): a cada 30 segundos o aparelho diz "estou vivo" pela fonte de
 * dados. SÓ com a fonte de verdade: com a fictícia (exemplo), não liga e não chama nada. Uma batida de cada vez (a lenta não
 * se acumula) e o erro não derruba a tela (sem sinal, quem avisa é o servidor: a gestão recebe "totem sem sinal").
 */
import type { FonteDoTotem } from "./tipos";

/** O mesmo número de BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS (packages/dominio/src/totens-comum.ts; o app não importa o domínio). */
export const BATIMENTO_A_CADA_MS = 30_000;

type Relogio = { setInterval: (fn: () => void, ms: number) => unknown; clearInterval: (id: unknown) => void };

/** Liga o relógio da batida (bate já e depois a cada 30 s). Devolve como desligar. */
export function iniciarBatimento(
  fonte: FonteDoTotem,
  relogio: Relogio = { setInterval: (fn, ms) => globalThis.setInterval(fn, ms), clearInterval: (id) => globalThis.clearInterval(id as number) },
): () => void {
  if (fonte.ficticia) return () => undefined;
  let emAndamento = false;
  const bater = () => {
    if (emAndamento) return;
    emAndamento = true;
    fonte
      .batimento()
      .catch(() => undefined)
      .finally(() => (emAndamento = false));
  };
  bater();
  const id = relogio.setInterval(bater, BATIMENTO_A_CADA_MS);
  return () => relogio.clearInterval(id);
}
