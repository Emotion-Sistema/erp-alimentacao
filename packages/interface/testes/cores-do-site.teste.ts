import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Cores das faixas do site (apps/site/app/tema-do-site.css, decisão 0040): todo par de texto >= 4,5:1.
const css = readFileSync(
  new URL("../../../apps/site/app/tema-do-site.css", import.meta.url),
  "utf8",
);
const cor = (nome: string) => {
  const v = css.match(new RegExp(`--${nome}:\\s*(#[0-9a-fA-F]{6})`))?.[1];
  if (!v) throw new Error(`variável --${nome} não achada em tema-do-site.css`);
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

const PARES: [texto: string, fundo: string][] = [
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

describe("contraste AA das faixas do site (tema-do-site.css)", () => {
  for (const [texto, fundo] of PARES) {
    it(`${texto} sobre ${fundo}`, () => {
      expect(contraste(cor(texto), cor(fundo))).toBeGreaterThanOrEqual(4.5);
    });
  }
});
