import { afterEach, describe, expect, it, vi } from "vitest";
import { BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS } from "../../../packages/dominio/src/totens-comum";
import { BATIMENTO_A_CADA_MS, iniciarBatimento } from "../fonte/batimento";
import { criarFonteFicticia } from "../fonte/ficticia";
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
});
