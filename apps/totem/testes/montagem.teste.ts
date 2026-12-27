import { afterEach, describe, expect, it, vi } from "vitest";
import { register } from "../instrumentation";
import { escolherFonte, escolherFonteDoPainel } from "../fonte";
import { acompanheDeExemploNoAr, conferirMontagem, fonteDaMontagem } from "../fonte/montagem";

/**
 * A fonte presa à montagem (decisão 0066, H201 e H202; revisão do PR 639, L2, L3 e L6): na montagem `servidor`, nada no endereço
 * volta o totem ou a TV para a fonte de exemplo; na homologação e na produção o servidor não sobe com a de exemplo; e o
 * "Acompanhe" de exemplo deste app some (404) na montagem real.
 */
afterEach(() => vi.unstubAllEnvs());

describe("a montagem escolhe a fonte do totem e da TV", () => {
  it("montagem servidor: o totem e a TV ficam na fonte real, com qualquer ?fonte= no endereço", () => {
    vi.stubEnv("NEXT_PUBLIC_TOTEM_FONTE", "servidor");
    expect(fonteDaMontagem()).toBe("servidor");
    for (const busca of ["", "?fonte=ficticia", "?fonte=exemplo", "?fonte=servidor"]) {
      expect(escolherFonte(busca).ficticia, `totem ${busca}`).toBe(false);
      expect(escolherFonteDoPainel(busca).ficticia, `TV ${busca}`).toBe(false);
    }
  });

  it("montagem de exemplo: a fictícia, e o ?fonte=servidor liga a real só para os testes de tela", () => {
    vi.stubEnv("NEXT_PUBLIC_TOTEM_FONTE", "");
    expect(fonteDaMontagem()).toBe("ficticia");
    expect(escolherFonte("").ficticia).toBe(true);
    expect(escolherFonteDoPainel("").ficticia).toBe(true);
    expect(escolherFonte("?fonte=servidor").ficticia).toBe(false);
    expect(escolherFonteDoPainel("?fonte=servidor").ficticia).toBe(false);
  });
});

describe("na homologação e na produção, só com a montagem real (L3)", () => {
  it.each(["homologacao", "producao"])("ERP_AMBIENTE=%s com a montagem de exemplo: não sobe; com a real, sobe", (ambiente) => {
    expect(() => conferirMontagem({ ERP_AMBIENTE: ambiente }, "ficticia")).toThrow(/TOTEM_FONTE=servidor/);
    expect(() => conferirMontagem({ ERP_AMBIENTE: ambiente }, "servidor")).not.toThrow();
  });
  it("a partida de verdade (instrumentation.ts): na homologação com a montagem de exemplo, o servidor do totem não sobe", async () => {
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      vi.stubEnv("NEXT_RUNTIME", "nodejs");
      vi.stubEnv("ERP_AMBIENTE", "homologacao");
      vi.stubEnv("NEXT_PUBLIC_TOTEM_FONTE", "");
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/o servidor não sobe\. ERP_AMBIENTE=homologacao com o totem montado com a fonte de EXEMPLO/);
    } finally {
      sair.mockRestore();
      erros.mockRestore();
    }
  });
  it("desenvolvimento e testes (sem ERP_AMBIENTE, ou outro): a de exemplo vale", () => {
    expect(() => conferirMontagem({}, "ficticia")).not.toThrow();
    expect(() => conferirMontagem({ ERP_AMBIENTE: "desenvolvimento" }, "ficticia")).not.toThrow();
  });
});

describe("o Acompanhe de exemplo deste app (L6)", () => {
  it("na montagem real some (404); na de exemplo fica", () => {
    expect(acompanheDeExemploNoAr("servidor")).toBe(false);
    expect(acompanheDeExemploNoAr("ficticia")).toBe(true);
  });
});
