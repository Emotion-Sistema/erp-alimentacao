/**
 * Prévia do desconto do Clube na gestão com o relógio do aparelho ERRADO: ela usa a hora da loja que o `GET /api/clube`
 * manda (`agoraNaLoja`, relógio do servidor, o mesmo do valor cobrado), mais o tempo passado no contador do navegador
 * (`performance.now()`), nunca a data e a hora do aparelho. Só dados fictícios.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AbaDesconto } from "../app/clube/AbaDesconto";
import { momentoNaLoja, type PainelDoClube } from "../app/clube/contas";
import type { PropsDaAba } from "../app/clube/TelaDoClube";

/** Desconto de 10% só na quarta (dia 3), das 11:00 às 14:00; nos outros dias, sem desconto. */
const regras: PainelDoClube["regras"] = {
  ligado: true,
  descontoPb: 1000,
  todasAsCategorias: true,
  categorias: [],
  tetoDescontoCentavos: null,
  pontosPorReal: 1,
  pontosValidadeMeses: 12,
  campanhasPorSemana: 2,
  horarios: [1, 2, 3, 4, 5, 6, 7].map((dia) =>
    dia === 3 ? { dia, modo: "janela" as const, inicio: "11:00", fim: "14:00" } : { dia, modo: "sem_desconto" as const, inicio: null, fim: null },
  ),
  atualizadoEm: "2026-12-01T12:00:00.000Z",
};

function frase(agoraNaLoja: PainelDoClube["agoraNaLoja"], recebidoEm?: number): string {
  const painel: PainelDoClube = { regras, premios: [], presentes: [], campanhas: [], categorias: [], produtos: [], unidades: [{ id: 1, nome: "Loja de teste" }], agoraNaLoja, recebidoEm };
  const props: PropsDaAba = { painel, podeGerenciar: true, avisar: () => undefined, recarregar: async () => undefined, usuarioId: 1 };
  const html = renderToStaticMarkup(createElement(AbaDesconto, props));
  return /data-testid="frase-da-previa"[^>]*>([^<]*)</.exec(html)?.[1] ?? "";
}

describe("Clube: a prévia do desconto usa a hora da loja (servidor), não a do aparelho", () => {
  beforeEach(() => {
    // O aparelho acha que é domingo, 03:00 (dia sem desconto e fora do horário): se a prévia usasse este relógio, nunca daria desconto.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 27, 3, 0, 0));
  });
  afterEach(() => vi.useRealTimers());

  it("na loja é quarta 12:00: a prévia mostra o desconto, mesmo com o aparelho no domingo de madrugada", () => {
    expect(new Date().getDay()).toBe(0);
    expect(frase({ dia: 3, hora: "12:00", segundo: 0 })).toBe("Num pedido de R$ 50,00 agora: desconto de R$ 5,00");
  });

  it("na loja é quarta 15:00 (fora da janela) ou domingo: sem desconto, como cobraria o servidor", () => {
    expect(frase({ dia: 3, hora: "15:00", segundo: 0 })).toBe("Num pedido de R$ 50,00 agora: sem desconto, agora está fora do horário do desconto.");
    expect(frase({ dia: 7, hora: "12:00", segundo: 0 })).toBe("Num pedido de R$ 50,00 agora: sem desconto, hoje o desconto não vale.");
  });

  it("o tempo passado desde a resposta conta pelo contador do navegador: 13:59:30 + 40 s = 14:00:10, já fora da janela", () => {
    const agora = performance.now();
    expect(frase({ dia: 3, hora: "13:59", segundo: 30 }, agora)).toBe("Num pedido de R$ 50,00 agora: desconto de R$ 5,00");
    expect(frase({ dia: 3, hora: "13:59", segundo: 30 }, agora - 40_000)).toBe("Num pedido de R$ 50,00 agora: sem desconto, agora está fora do horário do desconto.");
  });

  it("sem a hora da loja na resposta, não mostra prévia nenhuma (nunca cai no relógio do aparelho)", () => {
    expect(frase(null)).toBe("");
    expect(frase(undefined)).toBe("");
  });

  it("momentoNaLoja: vira o minuto, o dia e a semana (domingo 23:59:50 + 15 s = segunda 00:00)", () => {
    expect(momentoNaLoja({ dia: 3, hora: "12:00", segundo: 0 }, 0)).toEqual({ dia: 3, hora: "12:00" });
    expect(momentoNaLoja({ dia: 3, hora: "12:00", segundo: 59 }, 1_000)).toEqual({ dia: 3, hora: "12:01" });
    expect(momentoNaLoja({ dia: 3, hora: "23:59", segundo: 0 }, 60_000)).toEqual({ dia: 4, hora: "00:00" });
    expect(momentoNaLoja({ dia: 7, hora: "23:59", segundo: 50 }, 15_000)).toEqual({ dia: 1, hora: "00:00" });
    // Contador para trás (não acontece com performance.now(), mas não pode voltar a hora): fica no momento do servidor.
    expect(momentoNaLoja({ dia: 1, hora: "00:00", segundo: 0 }, -5_000)).toEqual({ dia: 1, hora: "00:00" });
  });
});
