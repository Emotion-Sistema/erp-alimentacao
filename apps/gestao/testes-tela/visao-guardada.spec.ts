import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar } from "./ajudas";

/**
 * O que as listas lembram neste aparelho (faxina, item 26): visão, colunas escondidas e ordem, com o valor guardado certo e
 * com ele estragado. O Cofre e os Fechamentos lembram colunas e ordem, mas NÃO a visão: abrem sempre no que falta fazer.
 * A ordem aparece quando a lista tem linhas. As regras uma a uma: testes/preferencias-da-lista.teste.ts.
 */
type Lista = { nome: string; caminho: string; chave: string; aba?: string; guardado: Record<string, unknown>; mostra: { visao: string; escondidas?: string[]; ordem?: string }; visaoPadrao: string };
const LISTAS: Lista[] = [
  {
    nome: "Produtos", caminho: "/cadastros/produtos", chave: "produtos", visaoPadrao: "todos",
    guardado: { visao: "sem_ficha", escondidas: ["categoria"], ordem: { coluna: "preco", sentido: "desc" } },
    mostra: { visao: "sem_ficha", escondidas: ["Categoria"], ordem: "Preço descending" },
  },
  {
    nome: "Funcionários", caminho: "/funcionarios", chave: "funcionarios", visaoPadrao: "todos",
    guardado: { visao: "todos", escondidas: ["cargos"], ordem: { coluna: "pessoa", sentido: "desc" } },
    mostra: { visao: "todos", escondidas: ["Cargos"], ordem: "Funcionário descending" },
  },
  {
    nome: "Estoque da cozinha", caminho: "/estoque", chave: "estoque.cozinha", visaoPadrao: "todos",
    guardado: { visao: "repor", escondidas: ["valor"], ordem: null },
    mostra: { visao: "repor", escondidas: ["Valor"] },
  },
  // Sem nada para repor não há o botão Colunas: aqui só a aba.
  { nome: "Reposição", caminho: "/estoque/compras", chave: "reposicao", visaoPadrao: "cozinha", guardado: { aba: "salao", escondidas: [], ordem: null }, mostra: { visao: "salao" } },
  {
    nome: "Entradas", caminho: "/estoque/compras", chave: "entradas", aba: "Entradas", visaoPadrao: "todas",
    guardado: { visao: "estimadas", escondidas: ["fornecedor"], ordem: null },
    mostra: { visao: "estimadas", escondidas: ["Fornecedor"] },
  },
  { nome: "Cofre", caminho: "/cofre", chave: "cofre", visaoPadrao: "para_recontar", guardado: { visao: "todos", escondidas: ["origem"], ordem: null }, mostra: { visao: "para_recontar", escondidas: ["Origem"] } },
  {
    nome: "Fechamentos do caixa", caminho: "/fechamentos-do-caixa", chave: "fechamentos", visaoPadrao: "para_conferir",
    guardado: { visao: "todos", escondidas: ["operador"], ordem: null },
    mostra: { visao: "para_conferir", escondidas: ["Operador"] },
  },
];

const visao = (page: Page) => page.locator(".lp-visoes [role=tab][aria-selected=true]");

async function escondidas(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: /^Colunas/ }).click();
  const itens = page.getByRole("menuitemcheckbox");
  await expect(itens.first()).toBeVisible();
  const nomes = await itens.evaluateAll((l) => l.filter((x) => x.getAttribute("aria-checked") === "false").map((x) => x.textContent!.trim()));
  await page.keyboard.press("Escape");
  return nomes;
}

for (const l of LISTAS) {
  test(`${l.nome}: abre com o que ficou guardado; estragado, volta ao padrão`, async ({ page }) => {
    await entrar(page, "gerente");
    const chave = `erp.lista.${l.chave}.${consultar("SELECT id FROM usuario WHERE login = 'gerente'")}`;
    const abrirCom = async (guardado: unknown) => {
      await page.evaluate(([c, v]) => localStorage.setItem(c, v), [chave, JSON.stringify(guardado)] as const);
      await page.goto(l.caminho);
      if (l.aba) await page.getByRole("tab", { name: l.aba }).click();
    };
    await abrirCom(l.guardado);
    await expect(visao(page)).toHaveAttribute("data-visao", l.mostra.visao);
    if (l.mostra.escondidas) expect(await escondidas(page)).toEqual(l.mostra.escondidas);
    if (l.mostra.ordem) {
      const [coluna, sentido] = l.mostra.ordem.split(" ");
      await expect(page.locator(`th[aria-sort=${sentido}]`)).toContainText(coluna!);
    }

    // Visão que não existe, colunas que não são texto e ordem sem coluna: o que não vale cai fora, sem quebrar a tela.
    await abrirCom({ visao: "nao-existe", aba: 7, escondidas: [1, null], ordem: { coluna: 3, sentido: "asc" } });
    await expect(visao(page)).toHaveAttribute("data-visao", l.visaoPadrao);
    if (l.mostra.escondidas) expect(await escondidas(page)).toEqual([]);
    await expect(page.locator("th[aria-sort=ascending], th[aria-sort=descending]")).toHaveCount(0);
  });
}
