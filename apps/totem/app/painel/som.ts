"use client";

/**
 * Som da TV (ideia 28, PR 5b): um "plim" curto quando uma senha passa para "Pronto". Gerado pelo próprio navegador
 * (Web Audio): nenhum arquivo de som, nada de terceiros.
 *
 * O navegador não deixa tocar som antes de alguém tocar na tela. Por isso a TV mostra o botão "Ligar som" até o primeiro
 * toque; depois, guarda no aparelho que o som foi ligado e o botão some. Se o navegador voltar a bloquear (a TV foi
 * reiniciada e ele exige um novo toque), o botão volta, porque sem ele o som não sairia.
 */
import { useCallback, useEffect, useRef, useState } from "react";

/** Onde o aparelho guarda que o som foi ligado. */
export const CHAVE_DO_SOM = "erp-tv-som";

function somGuardado(): boolean {
  try {
    return window.localStorage.getItem(CHAVE_DO_SOM) === "ligado";
  } catch {
    return false;
  }
}

function guardarSom() {
  try {
    window.localStorage.setItem(CHAVE_DO_SOM, "ligado");
  } catch {
    // Sem armazenamento (modo privado): o som vale até a página recarregar.
  }
}

function criarContexto(): AudioContext | null {
  const Construtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Construtor) return null;
  try {
    return new Construtor();
  } catch {
    return null;
  }
}

/** As duas notas do "plim" (mi e lá agudos), em hertz, e quando cada uma começa (segundos). */
const NOTAS: readonly (readonly [number, number])[] = [
  [1318.5, 0],
  [1760, 0.11],
];
const DURACAO_DA_NOTA_S = 0.55;
const VOLUME = 0.22;

/** Um "plim": duas notas suaves, menos de 1 segundo. Uma única saída para o alto-falante por som. */
export function tocarPlim(ctx: AudioContext) {
  const t = ctx.currentTime;
  const saida = ctx.createGain();
  saida.gain.value = VOLUME;
  saida.connect(ctx.destination);
  for (const [frequencia, atraso] of NOTAS) {
    const nota = ctx.createOscillator();
    nota.type = "sine";
    nota.frequency.value = frequencia;
    const envelope = ctx.createGain();
    const inicio = t + atraso;
    envelope.gain.setValueAtTime(0.0001, inicio);
    envelope.gain.exponentialRampToValueAtTime(1, inicio + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, inicio + DURACAO_DA_NOTA_S);
    nota.connect(envelope);
    envelope.connect(saida);
    nota.start(inicio);
    nota.stop(inicio + DURACAO_DA_NOTA_S + 0.05);
  }
}

export type SomDaTV = {
  /** Mostrar o botão "Ligar som"? Falso até saber o que o aparelho guardou (nada pisca ao abrir). */
  mostrarBotao: boolean;
  /** O toque no botão: libera o som, guarda no aparelho e toca um "plim" de confirmação. */
  ligar: () => void;
  /** Pede UM "plim" (só toca se o som estiver ligado e o navegador deixar). */
  plim: () => void;
};

export function useSomDaTV(): SomDaTV {
  const ctx = useRef<AudioContext | null>(null);
  // null: ainda não leu o que o aparelho guardou.
  const [ligado, setLigado] = useState<boolean | null>(null);
  const [liberado, setLiberado] = useState(false);
  const [temSom, setTemSom] = useState(true);

  const acompanhar = useCallback((c: AudioContext) => {
    setLiberado(c.state === "running");
    c.addEventListener("statechange", () => setLiberado(c.state === "running"));
  }, []);

  useEffect(() => {
    const guardado = somGuardado();
    setLigado(guardado);
    if (!guardado) {
      setTemSom(typeof window.AudioContext === "function" || "webkitAudioContext" in window);
      return;
    }
    // O som já foi ligado neste aparelho: tenta continuar sem toque (o navegador pode deixar ou não).
    const c = criarContexto();
    if (!c) {
      setTemSom(false);
      return;
    }
    ctx.current = c;
    acompanhar(c);
    void c.resume().catch(() => undefined);
    return () => {
      ctx.current = null;
      void c.close().catch(() => undefined);
    };
  }, [acompanhar]);

  const ligar = useCallback(() => {
    let c = ctx.current;
    if (!c) {
      c = criarContexto();
      if (!c) {
        setTemSom(false);
        return;
      }
      ctx.current = c;
      acompanhar(c);
    }
    guardarSom();
    setLigado(true);
    const contexto = c;
    void contexto
      .resume()
      .then(() => {
        setLiberado(contexto.state === "running");
        if (contexto.state === "running") tocarPlim(contexto);
      })
      .catch(() => undefined);
  }, [acompanhar]);

  const ligadoRef = useRef(ligado);
  ligadoRef.current = ligado;
  const plim = useCallback(() => {
    const c = ctx.current;
    if (ligadoRef.current && c && c.state === "running") tocarPlim(c);
  }, []);

  return { mostrarBotao: temSom && ligado !== null && (!ligado || !liberado), ligar, plim };
}
