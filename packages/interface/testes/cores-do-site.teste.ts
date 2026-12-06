import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
 * Contraste do site (decisão 0040), todo texto >= 4,5:1 e toda borda de controle >= 3:1:
 * 1) faixas do site (apps/site/app/tema-do-site.css), iguais no claro e no escuro;
 * 2) pares do tema usados no site.css, no claro (tema.css) e no escuro do aparelho (publico.css);
 * 3) o modo "Alto contraste", que troca o texto de apoio pelo texto principal.
 */
const ler = (caminho: string) => readFileSync(new URL(caminho, import.meta.url), "utf8");
const site = ler("../../../apps/site/app/tema-do-site.css");
const tema = ler("../src/tema.css");
const publico = ler("../src/publico.css");

function variavel(css: string, nome: string): string | undefined {
  return css.match(new RegExp(`--${nome}:\\s*(#[0-9a-fA-F]{6})\\b`))?.[1];
}
const blocoClaro = tema.match(/:root\s*\{([^}]*)\}/)![1]!;
const blocoEscuro = publico.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/)![1]!;

const corDoSite = (nome: string) => {
  const v = variavel(site, nome);
  if (!v) throw new Error(`variável --${nome} não achada em tema-do-site.css`);
  return v;
};
const corDoTema = (nome: string, escuro: boolean) => {
  const v = (escuro ? variavel(blocoEscuro, nome) : undefined) ?? variavel(blocoClaro, nome);
  if (!v) throw new Error(`variável --${nome} não achada no tema`);
  return v;
};

function luminancia(hex: string): number {
  const canais = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * canais[0]! + 0.7152 * canais[1]! + 0.0722 * canais[2]!;
}
function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a), luminancia(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

type Par = [frente: string, fundo: string];

// Faixas do site (creme sempre clara; abertura sempre escura). Também valem no alto contraste,
// onde o apoio vira o texto principal (creme: texto; escuro: título): já estão nesta lista.
const PARES_DO_SITE: Par[] = [
  ["site-creme-texto", "site-creme"],
  ["site-creme-apoio", "site-creme"],
  ["site-creme-link", "site-creme"],
  ["site-creme-link-forte", "site-creme"],
  ["site-creme-texto", "site-creme-cartao"],
  ["site-creme-apoio", "site-creme-cartao"],
  ["site-creme-link", "site-creme-cartao"],
  ["site-creme-botao-texto", "site-creme-link"],
  ["site-creme-botao-texto", "site-creme-link-forte"],
  ["site-escuro-titulo", "site-escuro"],
  ["site-escuro-texto", "site-escuro"],
  ["site-escuro-apoio", "site-escuro"],
  ["site-escuro-destaque", "site-escuro"],
  ["site-escuro-destaque", "site-escuro-cartao"],
  ["site-ambar-texto", "site-ambar"],
  ["site-ambar-texto", "site-ambar-forte"],
  ["site-escuro", "site-escuro-titulo"],
];

// Pares do tema usados no site.css (texto, apoio e links sobre fundo, faixa e cartão; botões; rodapé).
const PARES_DO_TEMA: Par[] = [
  ["cor-texto", "cor-fundo"],
  ["cor-texto", "cor-superficie"],
  ["cor-texto", "cor-cartao"],
  ["cor-texto-suave", "cor-fundo"],
  ["cor-texto-suave", "cor-superficie"],
  ["cor-texto-suave", "cor-cartao"],
  ["cor-primaria", "cor-fundo"],
  ["cor-primaria", "cor-cartao"],
  ["cor-primaria", "cor-superficie"],
  ["cor-primaria-texto", "cor-primaria"],
  ["cor-primaria-texto", "cor-primaria-hover"],
  ["cor-faixa-escura-suave", "cor-faixa-escura"],
  ["cor-faixa-escura-texto", "cor-faixa-escura"],
  ["cor-faixa-escura", "cor-faixa-escura-texto"],
];

// Bordas de controle (botão de contorno, menu, mapa): 3:1 basta (WCAG 1.4.11).
const BORDAS: Par[] = [
  ["cor-borda", "cor-fundo"],
  ["cor-borda", "cor-cartao"],
  ["cor-borda", "cor-superficie"],
];

describe("contraste das faixas do site (tema-do-site.css)", () => {
  for (const [frente, fundo] of PARES_DO_SITE) {
    it(`${frente} sobre ${fundo}`, () => {
      expect(contraste(corDoSite(frente), corDoSite(fundo))).toBeGreaterThanOrEqual(4.5);
    });
  }
});

for (const escuro of [false, true]) {
  const modo = escuro ? "escuro do aparelho" : "claro";
  describe(`contraste do tema no site, ${modo}`, () => {
    for (const [frente, fundo] of PARES_DO_TEMA) {
      it(`${frente} sobre ${fundo}`, () => {
        expect(contraste(corDoTema(frente, escuro), corDoTema(fundo, escuro))).toBeGreaterThanOrEqual(4.5);
      });
    }
    for (const [frente, fundo] of BORDAS) {
      it(`borda ${frente} sobre ${fundo} (3:1)`, () => {
        expect(contraste(corDoTema(frente, escuro), corDoTema(fundo, escuro))).toBeGreaterThanOrEqual(3);
      });
    }
  });

  describe(`alto contraste, ${modo} (site.css: html.alto-contraste)`, () => {
    // Apoio vira texto; divisões viram borda; rodapé usa o dourado em todo texto.
    it("apoio (= texto) sobre fundo, faixa e cartão com 7:1 ou mais", () => {
      for (const fundo of ["cor-fundo", "cor-superficie", "cor-cartao"])
        expect(contraste(corDoTema("cor-texto", escuro), corDoTema(fundo, escuro))).toBeGreaterThanOrEqual(7);
    });
    it("rodapé: texto dourado sobre a faixa escura com 7:1 ou mais", () => {
      expect(
        contraste(corDoTema("cor-faixa-escura-texto", escuro), corDoTema("cor-faixa-escura", escuro)),
      ).toBeGreaterThanOrEqual(7);
    });
    it("divisões (= borda) sobre cartão e fundo com 3:1 ou mais", () => {
      for (const fundo of ["cor-fundo", "cor-cartao"])
        expect(contraste(corDoTema("cor-borda", escuro), corDoTema(fundo, escuro))).toBeGreaterThanOrEqual(3);
    });
  });
}

describe("alto contraste nas faixas do site", () => {
  it("creme: apoio vira texto (7:1 ou mais)", () => {
    expect(contraste(corDoSite("site-creme-texto"), corDoSite("site-creme"))).toBeGreaterThanOrEqual(7);
  });
  it("abertura escura: texto e apoio viram título (7:1 ou mais)", () => {
    expect(contraste(corDoSite("site-escuro-titulo"), corDoSite("site-escuro"))).toBeGreaterThanOrEqual(7);
  });
});
