import { afterEach, describe, expect, it, vi } from "vitest";
import { BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS } from "../../../packages/dominio/src/totens-comum";
import { BATIMENTO_A_CADA_MS, iniciarBatimento } from "../fonte/batimento";
import { criarFonteFicticia } from "../fonte/ficticia";
import { criarFonteDoServidor } from "../fonte/servidor";
import type { FonteDoTotem } from "../fonte/tipos";

/**
 * O relógio da batida do totem (decisão 0066, PR T1b, H50): com a fonte de verdade, bate já e a cada 30 s, uma de cada vez,
 * sem derrubar a tela no erro; com a fictícia, não liga nem chama nada.
 */
afterEach(() => vi.useRealTimers());

/** Uma fonte "de verdade" de mentira: só conta as batidas (o resto não é usado aqui). */
function fonteDeVerdade(batimento: () => Promise<void>): FonteDoTotem {
  return { ...criarFonteFicticia(), ficticia: false, batimento };
}

describe("batimento do totem (relógio no app)", () => {
  it("o mesmo intervalo do domínio (30 s)", () => {
    expect(BATIMENTO_A_CADA_MS).toBe(BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS * 1000);
  });

  it("com a fonte de verdade: bate ao ligar e a cada 30 s; desligado, para", async () => {
    vi.useFakeTimers();
    const batimento = vi.fn(async () => undefined);
    const desligar = iniciarBatimento(fonteDeVerdade(batimento));
    expect(batimento).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS - 1);
    expect(batimento).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(batimento).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS * 3);
    expect(batimento).toHaveBeenCalledTimes(5);
    desligar();
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS * 5);
    expect(batimento).toHaveBeenCalledTimes(5);
  });

  it("uma batida de cada vez: a lenta não se acumula; o erro não para o relógio", async () => {
    vi.useFakeTimers();
    let soltar: () => void = () => undefined;
    let vez = 0;
    const batimento = vi.fn(() => {
      vez++;
      if (vez === 1) return new Promise<void>((r) => (soltar = r));
      if (vez === 2) return Promise.reject(new Error("sem internet"));
      return Promise.resolve();
    });
    const desligar = iniciarBatimento(fonteDeVerdade(batimento));
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS * 2);
    // A primeira ainda não respondeu: as do meio foram puladas.
    expect(batimento).toHaveBeenCalledTimes(1);
    soltar();
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS);
    expect(batimento).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS);
    expect(batimento).toHaveBeenCalledTimes(3);
    desligar();
  });

  it("com a fonte fictícia: não liga o relógio nem chama a batida", async () => {
    vi.useFakeTimers();
    const fonte = criarFonteFicticia();
    const batimento = vi.spyOn(fonte, "batimento");
    const intervalo = vi.spyOn(globalThis, "setInterval");
    const desligar = iniciarBatimento(fonte);
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS * 10);
    expect(batimento).not.toHaveBeenCalled();
    expect(intervalo).not.toHaveBeenCalled();
    desligar();
  });

  it("com a fonte REAL: o relógio chama POST /api/totem/batimento ao ligar e a cada 30 s, com o corpo pequeno", async () => {
    vi.useFakeTimers();
    const chamadas: { url: string; metodo: string; corpo: string; credenciais: string; quando: number }[] = [];
    const inicio = Date.now();
    const buscar = (async (url: string, init: RequestInit) => {
      chamadas.push({ url, metodo: init.method ?? "GET", corpo: String(init.body), credenciais: String(init.credentials), quando: Date.now() - inicio });
      return new Response(JSON.stringify({ proximaEmSegundos: 30, agora: new Date().toISOString() }), { status: 200 });
    }) as unknown as typeof fetch;
    const desligar = iniciarBatimento(criarFonteDoServidor({ buscar, gaveta: null }));
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS * 2 + 1);
    expect(chamadas.map((c) => c.quando)).toEqual([0, BATIMENTO_A_CADA_MS, BATIMENTO_A_CADA_MS * 2]);
    for (const c of chamadas) expect(c).toMatchObject({ url: "/api/totem/batimento", metodo: "POST", corpo: "{}", credenciais: "same-origin" });
    desligar();
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS * 3);
    expect(chamadas).toHaveLength(3);
  });

  it("com a fonte REAL e o aparelho recusado (revogado, sem parear): a batida volta a perguntar só depois de 1 minuto", async () => {
    vi.useFakeTimers();
    let chamadas = 0;
    const buscar = (async () => {
      chamadas++;
      return new Response(JSON.stringify({ erro: "nao_autenticado", mensagem: "Este aparelho não está pareado como totem." }), { status: 401 });
    }) as unknown as typeof fetch;
    const desligar = iniciarBatimento(criarFonteDoServidor({ buscar, gaveta: null }));
    await vi.advanceTimersByTimeAsync(BATIMENTO_A_CADA_MS * 4 + 1);
    // Batidas em 0, 30, 60, 90 e 120 s: só a de 0 e a de 60 s (passado o minuto) e a de 120 s perguntam ao servidor.
    expect(chamadas).toBe(3);
    desligar();
  });
});
