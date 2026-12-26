import { expect, test, type Page } from "@playwright/test";
import { ITENS_DO_MENU_AGRUPADO, temAcaoDoItem } from "../../../packages/dominio/src/menu-da-gestao";
import { entrar, itensDoMenuAgrupado, loginDoCargo, semEstouroDeLargura, sql } from "./ajudas";

/**
 * Menu agrupado da gestão (decisão 0042, layout novo, parte 1): entra com cada cargo e confere que o menu
 * só mostra o que a matriz deixa; favoritos, visitados e esconder; a barra de baixo do celular.
 */
test.describe.configure({ mode: "serial" });

/** Ação de cada item pelo nome (o catálogo); o teste confere contra a matriz de permissoes.ts. */
const acaoDe = (texto: string) => ITENS_DO_MENU_AGRUPADO.find((i) => i.texto === texto)!.acao;

const CASOS: { cargo: string; doisFatores: boolean; ve: string[]; naoVe: string[] }[] = [
  { cargo: "dono", doisFatores: true, ve: ["Contas", "Faturamento", "Pacote contábil", "Convênios de empresas", "Faturas das empresas", "Auditoria", "Configurações"], naoVe: ["Ajustes do caixa", "Turnos"] },
  { cargo: "gerente_geral", doisFatores: true, ve: ["Contas", "Faturamento", "Pacote contábil", "Auditoria", "Configurações"], naoVe: [] },
  { cargo: "gerente", doisFatores: false, ve: ["Fechamentos do caixa", "Cofre", "Auditoria", "Configurações"], naoVe: ["Contas", "Faturamento", "Pacote contábil", "Convênios de empresas", "Faturas das empresas"] },
  { cargo: "supervisor", doisFatores: false, ve: ["Autorizações", "Histórico de pedidos", "Estoque do salão", "Funcionários", "Configurações"], naoVe: ["Auditoria", "Cofre", "Fechamentos do caixa", "Estoque da cozinha", "Turnos", "Contas", "Comunicados"] },
];

const zerarMenu = (login: string) => sql(`UPDATE menu_preferencia SET favoritos = '{}', escondidos = '{}', visitados = '{}' WHERE usuario_id = (SELECT id FROM usuario WHERE login = '${login}')`);

for (const caso of CASOS) {
  test(`${caso.cargo}: o menu agrupado só mostra o que o cargo pode`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    zerarMenu(loginDoCargo(caso.cargo));
    await entrar(page, loginDoCargo(caso.cargo), caso.doisFatores);
    const itens = await itensDoMenuAgrupado(page);
    expect(itens.length).toBeGreaterThan(0);
    for (const t of itens) {
      const acao = acaoDe(t);
      expect(temAcaoDoItem(caso.cargo, acao), `${caso.cargo} vê ${t}`).toBe(true);
    }
    for (const t of caso.ve) expect(itens, `${caso.cargo} vê ${t}`).toContain(t);
    for (const t of caso.naoVe) expect(itens, `${caso.cargo} não vê ${t}`).not.toContain(t);
    // O que não aparece continua recusado no servidor (a página mostra a recusa).
    if (caso.naoVe.includes("Auditoria")) {
      await page.goto("/auditoria");
      await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    }
    // O item aberto usa o fundo marrom suave, não o laranja do botão principal.
    await page.goto("/cadastros/produtos");
    const ativo = page.locator(".menu-g__lado .menu-g__link[aria-current='page']").first();
    await expect(ativo).toHaveText("Produtos");
    const [fundo, laranja] = await ativo.evaluate((e) => {
      const css = getComputedStyle(document.documentElement);
      return [getComputedStyle(e).backgroundColor, css.getPropertyValue("--cor-primaria")];
    });
    expect(fundo).not.toBe(laranja);
    await semEstouroDeLargura(page);
  });
}

test("caixa: continua com o menu simples do aplicativo dele (sem menu agrupado)", async ({ page }) => {
  for (const tamanho of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(tamanho);
    await entrar(page, "caixa");
    expect(new URL(page.url()).pathname).toBe("/caixa");
    await expect(page.locator(".menu-g")).toHaveCount(0);
    await expect(page.locator("#menu-mais")).toHaveCount(0);
    await page.context().clearCookies();
  }
});

/** A resposta do servidor a uma mudança do menu (estrela ou esconder). Espera por ela antes de recarregar. */
const guardou = (page: Page, campo: "favorito" | "esconder") =>
  page.waitForResponse((r) => r.url().endsWith("/api/eu/menu") && r.request().method() === "POST" && campo in (r.request().postDataJSON() ?? {}));

async function estrela(page: Page, texto: string) {
  const linha = page.locator(".menu-g__lado .menu-g__item", { has: page.getByRole("link", { name: texto, exact: true }) }).first();
  await linha.hover();
  return linha.getByRole("button", { name: new RegExp(`${texto}`) }).first();
}

test("favoritos, visitados por último e esconder ficam guardados por pessoa", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  zerarMenu("gerente");
  await entrar(page, "gerente");
  const lado = page.locator(".menu-g__lado");

  // Favorito: marca a estrela no item; aparece em Favoritos e continua depois de recarregar.
  await lado.getByRole("button", { name: "Cardápio" }).click();
  const marcar = await estrela(page, "Fichas técnicas");
  await expect(marcar).toHaveAccessibleName("Marcar Fichas técnicas como favorito");
  // Recarrega só depois de o servidor confirmar (a estrela só acende com a confirmação; veja o teste da rede lenta).
  const gravouFavorito = guardou(page, "favorito");
  await marcar.click();
  expect((await gravouFavorito).status()).toBe(200);
  const favoritos = lado.getByRole("region", { name: "Favoritos" });
  await expect(favoritos.getByRole("link", { name: "Fichas técnicas" })).toBeVisible();
  await page.reload();
  await expect(lado.getByRole("region", { name: "Favoritos" }).getByRole("link", { name: "Fichas técnicas" })).toBeVisible();

  // Visitados por último: as 3 últimas telas, a mais recente primeiro.
  const visitar = async (c: string) => {
    const gravou = page.waitForResponse((r) => r.url().endsWith("/api/eu/menu") && r.request().method() === "POST");
    await page.goto(c);
    expect((await gravou).status()).toBe(200);
  };
  for (const c of ["/turnos", "/cofre", "/comunicados", "/auditoria", "/"]) await visitar(c);
  const visitados = lado.getByRole("region", { name: "Visitados por último" });
  await expect(visitados.getByRole("link")).toHaveText(["Hoje", "Auditoria", "Comunicados"]);

  // Esconder: some do menu; a tela continua no endereço e abre normalmente.
  await lado.getByRole("button", { name: "Arrumar o menu" }).click();
  const gravouEscondido = guardou(page, "esconder");
  await lado.getByRole("button", { name: "Esconder Auditoria do menu" }).click();
  expect((await gravouEscondido).status()).toBe(200);
  await expect(lado.getByRole("button", { name: "Mostrar Auditoria no menu" })).toBeVisible();
  await lado.getByRole("button", { name: "Pronto" }).click();
  await page.reload();
  expect(await itensDoMenuAgrupado(page)).not.toContain("Auditoria");
  await expect(lado.getByRole("region", { name: "Visitados por último" }).getByRole("link", { name: "Auditoria" })).toHaveCount(0);
  await page.goto("/auditoria");
  await expect(page.getByRole("heading", { level: 1, name: "Auditoria" })).toBeAttached();
  await expect(page.getByTestId("titulo-da-tela")).toHaveText("Auditoria");

  // Mostrar de novo. Como no esconder, a tela só muda quando o servidor confirma (PR 392): espera a resposta antes de
  // conferir. Sem esperar, com o servidor um pouco lento (o CI), o "Pronto" fechava a edição antes da confirmação e a
  // lista, lida na hora, ainda vinha sem a Auditoria (falha no CI do PR 559).
  await lado.getByRole("button", { name: "Arrumar o menu" }).click();
  const gravouMostrar = guardou(page, "esconder");
  await lado.getByRole("button", { name: "Mostrar Auditoria no menu" }).click();
  expect((await gravouMostrar).status()).toBe(200);
  await expect(lado.getByRole("button", { name: "Esconder Auditoria do menu" })).toBeVisible();
  await lado.getByRole("button", { name: "Pronto" }).click();
  await expect.poll(() => itensDoMenuAgrupado(page)).toContain("Auditoria");

  // Outra pessoa não vê as escolhas do gerente.
  await page.context().clearCookies();
  zerarMenu("supervisor");
  await entrar(page, "supervisor");
  await expect(page.locator(".menu-g__lado").getByRole("region", { name: "Favoritos" })).toHaveCount(0);
  zerarMenu("gerente");
});

test("a estrela só acende quando o servidor guarda: com a rede lenta, recarregar logo depois mostra o mesmo", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  zerarMenu("gerente");
  await entrar(page, "gerente");
  const lado = page.locator(".menu-g__lado");
  // Rede lenta: o pedido da estrela fica parado até o teste soltar.
  let soltar!: () => void;
  const solto = new Promise<void>((r) => (soltar = r));
  await page.route("**/api/eu/menu", async (rota) => {
    if ("favorito" in (rota.request().postDataJSON() ?? {})) await solto;
    await rota.continue();
  });
  await lado.getByRole("button", { name: "Cardápio" }).click();
  await estrela(page, "Fichas técnicas");
  // A estrela na lista do grupo (o item que entra em Favoritos não tem estrela).
  const marcar = page.locator("#menu-lado-cardapio").getByRole("button", { name: /Fichas técnicas/ });
  const saiu = page.waitForRequest((r) => r.url().endsWith("/api/eu/menu") && "favorito" in (r.postDataJSON() ?? {}));
  await marcar.click();
  await saiu;
  // Ainda não guardou: a estrela fica "ocupada", sem acender, e nada aparece em Favoritos.
  await expect(marcar).toHaveAttribute("aria-busy", "true");
  await expect(marcar).toHaveAttribute("aria-pressed", "false");
  await expect(lado.getByRole("region", { name: "Favoritos" })).toHaveCount(0);
  // O servidor guardou: agora acende e aparece; recarregando, continua lá.
  const gravou = guardou(page, "favorito");
  soltar();
  expect((await gravou).status()).toBe(200);
  await expect(marcar).toHaveAttribute("aria-pressed", "true");
  await expect(marcar).not.toHaveAttribute("aria-busy", "true");
  await expect(lado.getByRole("region", { name: "Favoritos" }).getByRole("link", { name: "Fichas técnicas" })).toBeVisible();
  await page.unroute("**/api/eu/menu");
  await page.reload();
  await expect(lado.getByRole("region", { name: "Favoritos" }).getByRole("link", { name: "Fichas técnicas" })).toBeVisible();
  zerarMenu("gerente");
});

test("celular: barra de baixo fixa com Hoje, Alertas, Buscar, ★ e Mais; Mais abre o menu inteiro", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  zerarMenu("gerente");
  await entrar(page, "gerente");
  await expect(page.locator(".menu-g__lado")).toBeHidden();
  const barra = page.getByRole("navigation", { name: "Menu" });
  const nomes = await barra.locator(".barra__item").evaluateAll((els) => els.map((e) => (e.textContent ?? "").trim()));
  // Sem favorito, o ★ leva ao Estoque.
  expect(nomes).toEqual(["Hoje", "Alertas", "Buscar", "Estoque", "Mais"]);
  await expect(page.getByTestId("barra-estrela")).toHaveAttribute("href", "/estoque");
  await expect(page.getByTestId("barra-alertas")).toHaveAttribute("href", "/avisos");
  // Buscar abre a busca geral (decisão 0042, parte 3).
  await page.getByTestId("barra-buscar").click();
  await expect(page.getByRole("combobox", { name: "Busca geral" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("busca")).toBeHidden();
  for (const b of await barra.locator(".barra__item").all()) {
    const caixa = (await b.boundingBox())!;
    expect(caixa.height).toBeGreaterThanOrEqual(48);
    expect(caixa.width).toBeGreaterThanOrEqual(48);
  }

  // Mais: o menu agrupado em tela cheia; marcar um favorito troca o ★.
  await page.getByTestId("botao-mais").click();
  const mais = page.locator("#menu-mais");
  await expect(mais).toBeVisible();
  const caixaMais = (await mais.boundingBox())!;
  expect(caixaMais.width).toBeGreaterThanOrEqual(389);
  expect(caixaMais.height).toBeGreaterThanOrEqual(843);
  await mais.getByRole("button", { name: "Cardápio" }).click();
  const linha = mais.locator("#menu-mais-cardapio").getByRole("link", { name: "Produtos", exact: true });
  await expect(linha).toBeVisible();
  expect((await linha.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await mais.getByRole("button", { name: "Marcar Produtos como favorito" }).click();
  await expect(mais.getByRole("button", { name: "Tirar Produtos dos favoritos" })).toBeVisible();
  await linha.click();
  await page.waitForURL("**/cadastros/produtos");
  await expect(mais).toBeHidden();
  await expect(page.getByTestId("barra-estrela")).toHaveAttribute("href", "/cadastros/produtos");
  await expect(page.getByTestId("barra-estrela")).toHaveText("Produtos");
  await semEstouroDeLargura(page);
  zerarMenu("gerente");
});

test("celular: o supervisor, sem favorito, tem o Novo pedido no ★", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  zerarMenu("supervisor");
  await entrar(page, "supervisor");
  await expect(page.getByTestId("barra-estrela")).toHaveAttribute("href", "/atendimento/novo-pedido");
  await expect(page.getByTestId("barra-estrela")).toHaveText("Novo pedido");
});
