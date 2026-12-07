/**
 * Cores de situação e do menu agrupado (decisão 0042): contraste AA (4,5 ou mais) no claro e no escuro
 * da gestão, calculado das variáveis do tema.css. Sempre com palavra junto (o componente garante).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PALAVRA_DA_SITUACAO } from "../src/SeloDeSituacao";

const css = readFileSync(new URL("../src/tema.css", import.meta.url), "utf8");
const claro = css.match(/:root\s*\{([^}]*)\}/)![1]!;
const escuro = css.match(/:root\[data-tema="escuro"\]\s*\{([^}]*)\}/)![1]!;
const ler = (bloco: string, nome: string) => bloco.match(new RegExp(`--${nome}:\\s*(#[0-9a-f]{6})\\s*;`, "i"))?.[1];
const MODOS = {
  claro: (n: string) => ler(claro, n),
  escuro: (n: string) => ler(escuro, n) ?? ler(claro, n),
};

function luminancia(hex: string): number {
  const c = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
export function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a), luminancia(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const SITUACOES = ["ok", "atencao", "urgente", "info", "inativo"] as const;

describe("contraste das situações e do menu (decisão 0042)", () => {
  it("a conta do contraste confere com valores conhecidos", () => {
    expect(contraste("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contraste("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  for (const [modo, valor] of Object.entries(MODOS)) {
    describe(`modo ${modo}`, () => {
      for (const s of SITUACOES) {
        it(`situação ${s}: texto sobre o fundo do selo`, () => {
          const fundo = valor(`situacao-${s}-fundo`);
          const texto = valor(`situacao-${s}-texto`);
          expect(fundo, `falta --situacao-${s}-fundo`).toMatch(/^#[0-9a-f]{6}$/i);
          expect(texto, `falta --situacao-${s}-texto`).toMatch(/^#[0-9a-f]{6}$/i);
          expect(contraste(fundo!, texto!)).toBeGreaterThanOrEqual(4.5);
        });
      }
      it("as cinco situações têm cores diferentes entre si", () => {
        expect(new Set(SITUACOES.map((s) => valor(`situacao-${s}-fundo`))).size).toBe(5);
      });
      it("gráficos: as duas séries com 3:1 ou mais sobre o cartão e o fundo, e diferentes entre si", () => {
        for (const serie of ["grafico-atual", "grafico-anterior"])
          for (const f of ["cor-cartao", "cor-fundo"]) expect(contraste(valor(serie)!, valor(f)!), `${serie} sobre ${f}`).toBeGreaterThanOrEqual(3);
        expect(valor("grafico-atual")).not.toBe(valor("grafico-anterior"));
      });
      it("item aberto do menu: letra sobre o fundo marrom suave", () =>
        expect(contraste(valor("menu-ativo-texto")!, valor("menu-ativo-fundo")!)).toBeGreaterThanOrEqual(4.5));
      it("texto de apoio sobre fundo, superfície e cartão", () => {
        for (const f of ["cor-fundo", "cor-superficie", "cor-cartao"])
          expect(contraste(valor("cor-texto-suave")!, valor(f)!), f).toBeGreaterThanOrEqual(4.5);
      });
      it("botão principal: letra sobre o laranja (e ao passar o mouse)", () => {
        expect(contraste(valor("cor-primaria-texto")!, valor("cor-primaria")!)).toBeGreaterThanOrEqual(4.5);
        expect(contraste(valor("cor-primaria-texto")!, valor("cor-primaria-hover")!)).toBeGreaterThanOrEqual(4.5);
      });
      it("o fundo do item aberto não é o laranja do botão principal", () => {
        expect(valor("menu-ativo-fundo")).not.toBe(valor("cor-primaria"));
        expect(valor("menu-ativo-fundo")).not.toBe(valor("cor-marca"));
      });
    });
  }

  it("modo escuro com as cores da marca (05-marca-e-regras.md)", () => {
    expect(MODOS.escuro("cor-fundo")).toBe("#1b1411");
    expect(MODOS.escuro("cor-superficie")).toBe("#221915");
    expect(MODOS.escuro("cor-texto")).toBe("#f6eadb");
    expect(MODOS.escuro("cor-texto-suave")).toBe("#cdb8a3");
    expect(MODOS.escuro("cor-primaria")).toBe("#e77019");
  });

  it("toda situação tem uma palavra", () => {
    for (const s of SITUACOES) expect(PALAVRA_DA_SITUACAO[s].length).toBeGreaterThan(1);
  });
});
