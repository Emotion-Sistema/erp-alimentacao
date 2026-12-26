/**
 * Bipe, vibração e "o que esta aba já avisou", num lugar só (faxina, item 17). Tudo opcional: aparelho sem som, sem vibração
 * ou sem armazenamento nunca quebra a tela. Cada aviso continua com o seu som.
 */
declare global {
  interface Window {
    /** Só para teste de tela: os avisos sonoros pedidos. */
    __sons?: string[];
  }
}

export type SaidaDeSom = { current: AudioContext | null };

/** Um bipe por nota (em Hz), todos com o mesmo volume e duração; `aCada` é o tempo entre um começo e o outro, em segundos. */
export async function tocarBipes(audio: SaidaDeSom, notas: number[], { volume, duracao, aCada }: { volume: number; duracao: number; aCada: number }): Promise<void> {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio.current ??= new Ctx();
    const ctx = audio.current;
    if (ctx.state === "suspended") await ctx.resume();
    notas.forEach((hz, i) => {
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.frequency.value = hz;
      ganho.gain.value = volume;
      osc.connect(ganho).connect(ctx.destination);
      const ini = ctx.currentTime + i * aCada;
      osc.start(ini);
      osc.stop(ini + duracao);
    });
  } catch {
    /* sem som: segue */
  }
}

export function vibrar(padrao: number | number[]): void {
  try {
    navigator.vibrate?.(padrao);
  } catch {
    /* sem vibração */
  }
}

/** Dois bipes (grave e agudo) e vibração: o pedido pronto do atendente ("retirada") e a saída nova do motoboy ("saida"). */
export async function avisarComDoisBipes(audio: SaidaDeSom, qual: "retirada" | "saida"): Promise<void> {
  window.__sons = [...(window.__sons ?? []), qual];
  await tocarBipes(audio, [660, 990], { volume: 0.18, duracao: 0.18, aCada: 0.22 });
  vibrar([250, 120, 250]);
}

/**
 * O que esta aba já conhece (sessionStorage): trocar de página monta a tela de novo e não pode perder nem repetir o aviso.
 * `ler` devolve nulo quando ainda não há nada guardado (a primeira leitura da aba).
 */
export function conhecidosNaAba<T extends string | number>(chave: string): { ler: () => Set<T> | null; gravar: (ids: Set<T>) => void } {
  return {
    ler() {
      try {
        const v = sessionStorage.getItem(chave);
        return v ? new Set(JSON.parse(v) as T[]) : null;
      } catch {
        return null;
      }
    },
    gravar(ids) {
      try {
        sessionStorage.setItem(chave, JSON.stringify([...ids]));
      } catch {
        /* sem armazenamento: só perde o aviso ao trocar de página */
      }
    },
  };
}
