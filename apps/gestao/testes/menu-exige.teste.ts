/**
 * Menu agrupado (decisão 0042): a ação de cada item é a mesma que a página confere no servidor. Lê o
 * page.tsx de cada endereço e acha o `exige` da Casca, seja escrito direto (exige="..."), seja vindo do
 * catálogo do aplicativo (paginaDoItem, paginaDeMesas, itemDoCaminho). Item sem `exige` na página
 * (a tela Hoje e os avisos, abertas a todos) precisa ter ação null.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACOES_DAS_CONFIGURACOES, aplicativoPorCodigo, itemDoCaminho, ITENS_DO_MENU_AGRUPADO } from "@erp/dominio";

const APP = join(import.meta.dirname, "..", "app");

function exigeDaPagina(caminho: string): string | null {
  const arquivo = join(APP, caminho === "/" ? "" : caminho, "page.tsx");
  expect(existsSync(arquivo), arquivo).toBe(true);
  const fonte = readFileSync(arquivo, "utf8");
  const achados = new Set<string>();
  for (const m of fonte.matchAll(/exige="([a-z_.]+)"/g)) achados.add(m[1]!);
  // Do catálogo do aplicativo: paginaDoItem("app", "/c"), paginaDeMesas("app", "/c"), itemDoCaminho(aplicativoPorCodigo("app"), "/c").
  for (const m of fonte.matchAll(/(?:paginaDoItem|paginaDeMesas)\("([a-z]+)", "([^"]+)"/g)) achados.add(itemDoCaminho(aplicativoPorCodigo(m[1]!), m[2]!)!.acao);
  for (const m of fonte.matchAll(/itemDoCaminho\(aplicativoPorCodigo\("([a-z]+)"\), "([^"]+)"\)/g)) achados.add(itemDoCaminho(aplicativoPorCodigo(m[1]!), m[2]!)!.acao);
  // Histórico: quem usa a gestão inteira entra pelo primeiro ramo (["gestao", "<ação>"]).
  for (const m of fonte.matchAll(/\["gestao", "([a-z_.]+)"\]/g)) achados.add(m[1]!);
  if (/exige=\{/.test(fonte) && achados.size === 0) throw new Error(`${caminho}: exige calculado que o teste não sabe ler`);
  expect(achados.size, `${caminho}: mais de uma ação possível ${[...achados]}`).toBeLessThanOrEqual(1);
  return [...achados][0] ?? null;
}

describe("menu agrupado: ação do item = exige da página (decisão 0042)", () => {
  for (const item of ITENS_DO_MENU_AGRUPADO) {
    it(`${item.caminho} (${item.texto})`, () => {
      if (typeof item.acao === "string" || item.acao === null) return expect(item.acao).toBe(exigeDaPagina(item.caminho));
      const fonte = readFileSync(join(APP, item.caminho, "page.tsx"), "utf8");
      // Notas fiscais (decisão 0048, H2 de 18/12/2026): a página pede a mesma lista do item, escrita nela (basta uma).
      const lista = fonte.match(/exige=\{\[([^\]]*)\]\}/);
      if (lista) return expect([...lista[1]!.matchAll(/"([a-z_.]+)"/g)].map((m) => m[1])).toEqual([...item.acao]);
      // Configurações (parte 8): a página pede a mesma lista do item (basta uma das ações).
      expect(item.acao).toEqual(ACOES_DAS_CONFIGURACOES);
      expect(fonte).toContain("exige={ACOES_DAS_CONFIGURACOES}");
    });
  }
});
