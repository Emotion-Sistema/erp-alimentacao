/**
 * Layout novo da gestão (decisão 0042): toda tela (page.tsx) está no inventário da decisão, com parte e
 * modelo. Tela nova sem linha no inventário quebra o CI: ninguém fica sem parte.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(import.meta.dirname, "..", "app");
const DECISAO = readFileSync(join(import.meta.dirname, "..", "..", "..", "docs", "decisoes", "0042-layout-novo-da-gestao.md"), "utf8");

function telas(dir: string, saida: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const c = join(dir, nome);
    if (statSync(c).isDirectory()) {
      if (nome !== "api") telas(c, saida);
    } else if (nome === "page.tsx") saida.push("/" + relative(APP, dir).split("\\").join("/"));
  }
  return saida;
}

describe("inventário das telas (decisão 0042)", () => {
  const linhas = [...DECISAO.matchAll(/^\| \d+ \| `([^`]+)` \| [^|]+ \| (\d+) \| ([^|]+) \|$/gm)].map((m) => ({ caminho: m[1]!, parte: Number(m[2]), modelo: m[3]!.trim() }));

  it("cada page.tsx tem uma linha, e cada linha é uma tela que existe", () => {
    const existentes = telas(APP).map((c) => (c === "/" ? "/" : c.replace(/\/$/, ""))).sort();
    expect(linhas.map((l) => l.caminho).sort()).toEqual(existentes);
  });

  it("toda tela tem parte de 1 a 12 e um modelo conhecido", () => {
    const modelos = /^(Lista padrão|Gaveta|Configurações|Painel|Aplicativo de função|Sem casca)/;
    for (const l of linhas) {
      expect(l.parte, l.caminho).toBeGreaterThanOrEqual(1);
      expect(l.parte, l.caminho).toBeLessThanOrEqual(12);
      expect(l.modelo, l.caminho).toMatch(modelos);
    }
  });
});
