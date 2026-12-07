import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, janelaNoCentro, janelaSemEstouro, mostrarColuna, semEstouroDeLargura } from "./ajudas";

// Cadastros na LISTA PADRÃO (decisão 0042, parte 11a): Ingredientes, Adicionais, Categorias, Embalagens e Fornecedores.
// O que é igual em todas (visões que somam, busca sem acento, chips, Colunas guardadas, teclado, um laranja só,
// carregando e erro com "Tentar de novo", celular com cartões, o "+" e a folha de baixo) e quem pode o quê.
// Só dados fictícios da semente.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const LISTAS = [
  { caminho: "/cadastros", api: "/api/cadastros/ingredientes", linha: "ingrediente-Ovo", id: "lista-ingredientes" },
  { caminho: "/cadastros/adicionais", api: "/api/cadastros/adicionais", linha: "grupo-Ponto da carne", id: "lista-de-grupos" },
  { caminho: "/cadastros/categorias", api: "/api/cadastros/categorias", linha: "categoria-Almoço", id: "lista-categorias" },
  { caminho: "/cadastros/embalagens", api: "/api/cadastros/embalagens", linha: "modelo-Saco 25 kg", id: "catalogo-de-embalagens" },
  { caminho: "/cadastros/fornecedores", api: "/api/cadastros/fornecedores", linha: "fornecedor-Atacado Exemplo (fictício)", id: "lista-fornecedores" },
] as const;

const numero = async (page: Page, visao: RegExp) => Number(((await page.getByRole("tab", { name: visao }).textContent()) ?? "").replace(/\D/g, ""));
/** Botões fortes (laranja) à vista na tela. */
const fortes = (page: Page) => page.locator(".erp-botao--primario:visible, .lp-flutuante:visible");

test("ingredientes: visões que somam, busca sem acento, chips, Colunas guardadas e teclado", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros");
  await expect(page.getByTestId("ingrediente-Ovo")).toBeVisible();
  // Visões: Todos = Ativos + Desativados; "Sem embalagem" são ativos sem embalagem de compra.
  expect(await numero(page, /^Todos/)).toBe((await numero(page, /^Ativos/)) + (await numero(page, /^Desativados/)));
  // Busca sem acento.
  await page.getByLabel("Buscar por nome").fill("acucar");
  await expect(page.locator("#lista-ingredientes tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("ingrediente-Açúcar")).toBeVisible();
  await page.getByLabel("Buscar por nome").fill("");
  // Chip Fornecedor: só os do Laticínios.
  await page.locator(".lp-barra").getByRole("button", { name: "Fornecedor", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Laticínios Exemplo (fictício)" }).click();
  await expect(page.getByTestId("ingrediente-Leite integral")).toBeVisible();
  await expect(page.getByTestId("ingrediente-Ovo")).toHaveCount(0);
  await page.getByRole("button", { name: "Fornecedor: Laticínios Exemplo (fictício)" }).click();
  await page.getByRole("menuitemradio", { name: "Todos os fornecedores" }).click();
  // Colunas: "Validade mínima" começa escondida; ligada, fica guardada neste aparelho.
  await expect(page.getByRole("columnheader", { name: /^Validade mínima/ })).toHaveCount(0);
  await mostrarColuna(page, "Validade mínima");
  await page.reload();
  await expect(page.getByRole("columnheader", { name: /^Validade mínima/ })).toBeVisible();
  // Ordem por coluna.
  const cabecalho = page.getByRole("columnheader", { name: /^Ingrediente/ });
  await cabecalho.getByRole("button").click();
  await expect(cabecalho).toHaveAttribute("aria-sort", "ascending");
  expect((await page.locator("#lista-ingredientes .lp-nome__botao").first().textContent())?.trim()).toBe("Açúcar");
  // Um laranja só: o "Adicionar ingrediente"; com a gaveta aberta, o forte é o Salvar dela.
  await expect(fortes(page)).toHaveCount(1);
  // Teclado: Enter no nome abre a gaveta (aba Dados, com o foco), setas trocam de aba, Esc fecha e o foco volta.
  await page.getByRole("button", { name: "Editar Ovo", exact: true }).focus();
  await page.keyboard.press("Enter");
  const gaveta = page.getByRole("dialog", { name: "Editar Ovo" });
  await janelaNoCentro(page, gaveta);
  await expect(gaveta.getByRole("tab", { name: "Dados" })).toBeFocused();
  await expect(fortes(page)).toHaveText(["Salvar ingrediente"]);
  await page.keyboard.press("ArrowRight");
  await expect(gaveta.getByRole("tab", { name: /^Embalagens/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(gaveta).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar Ovo", exact: true })).toBeFocused();
  await semEstouroDeLargura(page);
});

for (const l of LISTAS) {
  test(`${l.caminho}: carregando e erro com "Tentar de novo"`, async ({ page }) => {
    await entrar(page, "gerente");
    // A primeira leitura demora e depois falha: a tela mostra "carregando", depois o erro e o "Tentar de novo".
    let falhar = true;
    await page.route(`**${l.api}`, async (rota) => {
      if (rota.request().method() !== "GET" || !falhar) return rota.fallback();
      await new Promise((r) => setTimeout(r, 600));
      await rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler a lista." }) });
    });
    await page.goto(l.caminho);
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler a lista.");
    falhar = false;
    await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId(l.linha)).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toHaveCount(0);
  });
}

test("celular: cartões, o \"+\" acima da barra de baixo e a gaveta como folha de baixo, em todas", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  for (const l of LISTAS) {
    await page.goto(l.caminho);
    await expect(page.locator(`ul#${l.id}`)).toBeVisible();
    await expect(page.getByTestId(l.linha)).toBeVisible();
    await expect(page.locator(".lp-flutuante")).toBeVisible();
    await semEstouroDeLargura(page);
  }
  // A gaveta do fornecedor sobe de baixo, sem estouro.
  await page.goto("/cadastros/fornecedores");
  await page.getByRole("button", { name: "Editar Atacado Exemplo (fictício)" }).click();
  const gaveta = page.getByRole("dialog", { name: "Editar Atacado Exemplo (fictício)" });
  await janelaNoCentro(page, gaveta);
  await janelaSemEstouro(page);
  await expect(gaveta.getByRole("button", { name: "Salvar fornecedor" })).toBeInViewport();
});

test("permissão: supervisor e cozinheira só leem; atendente não entra; ninguém vê custo nestas telas", async ({ page }) => {
  for (const cargo of ["supervisor", "cozinheira"]) {
    await page.context().clearCookies();
    await entrar(page, cargo);
    for (const l of LISTAS) {
      await page.goto(l.caminho);
      await expect(page.getByTestId(l.linha)).toBeVisible();
      // Nenhum botão de criar, nenhum interruptor e nada de "Editar" (a categoria abre só para ver).
      await expect(page.getByRole("button", { name: /^(Adicionar ingrediente|Novo grupo|Nova categoria|Nova embalagem|Novo fornecedor)$/ })).toHaveCount(0);
      await expect(page.getByRole("switch")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^(Editar|Duplicar) / })).toHaveCount(0);
      await expect(page.locator(".lp-flutuante")).toHaveCount(0);
    }
    // Importar planilha pede cadastros.gerenciar: a casca recusa e o servidor também.
    await page.goto("/cadastros/importar");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    // As gravações são recusadas pelo servidor mesmo se alguém mandar direto.
    expect((await page.request.post("/api/cadastros/fornecedores", { data: { nome: "Proibido (tela)" } })).status()).toBe(403);
    expect((await page.request.post("/api/cadastros/embalagens", { data: { tipo: "tonel" } })).status()).toBe(403);
    // Custo não aparece em nenhuma destas listas nem nas leituras que elas fazem (produtos, para o "usado em" dos
    // adicionais, e horários, para as categorias). Custo é só da ficha, da lista de Produtos e de Custos do estoque,
    // com custos.ver.
    for (const api of [...LISTAS.map((l) => l.api), "/api/cadastros/produtos", "/api/horarios"]) {
      const r = await page.request.get(api);
      expect(r.ok(), `${cargo} ${api}`).toBe(true);
      expect(await r.text(), `${cargo} ${api}`).not.toMatch(/"custo/i);
    }
  }
  await page.context().clearCookies();
  await entrar(page, "atendente");
  for (const caminho of [...LISTAS.map((l) => l.caminho), "/cadastros/importar"]) {
    await page.goto(caminho);
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  }
  for (const l of LISTAS) expect((await page.request.get(l.api)).status()).toBe(403);
});

test("atalhos não disparam com um menu de filtro aberto (Ingredientes e Embalagens)", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros");
  await expect(page.getByTestId("ingrediente-Ovo")).toBeVisible();
  await page.locator(".lp-barra").getByRole("button", { name: "Área", exact: true }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("a");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  // Fechado o menu, a tecla A abre de novo.
  await page.locator("body").press("a");
  await expect(page.getByRole("dialog", { name: "Adicionar ingrediente" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/cadastros/embalagens");
  await expect(page.getByTestId("modelo-Saco 25 kg")).toBeVisible();
  await page.locator(".lp-barra").getByRole("button", { name: "Tipo", exact: true }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("n");
  await page.keyboard.press("/");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByLabel("Procurar embalagem")).not.toBeFocused();
});

test("ingredientes: mudar a busca, o filtro ou a visão volta à página 1 e tira o destaque do que foi salvo", async ({ page }) => {
  // 55 ingredientes fictícios a mais, só na resposta que a tela lê (nada no banco): a lista passa de uma página.
  await page.route("**/api/cadastros/ingredientes", async (rota) => {
    if (rota.request().method() !== "GET") return rota.fallback();
    const resposta = await rota.fetch();
    const corpo = (await resposta.json()) as { ingredientes: Record<string, unknown>[] };
    const modelo = corpo.ingredientes[0]!;
    const extras = Array.from({ length: 55 }, (_, i) => ({ ...modelo, id: 900000 + i, nome: `Item de página ${String(i + 1).padStart(2, "0")} (tela)`, codigoEtiqueta: null, conversoes: [] }));
    await rota.fulfill({ response: resposta, json: { ...corpo, ingredientes: [...corpo.ingredientes, ...extras].sort((x, y) => String(x.nome).localeCompare(String(y.nome), "pt-BR")) } });
  });
  await entrar(page, "gerente");
  await page.goto("/cadastros");
  await expect(page.getByTestId("ingrediente-Açúcar")).toBeVisible();
  // "Refrigerante lata" fica na página 2 (os 55 "Item de página" vêm antes, pelo nome): salvar mostra a página dele.
  // (Os falsos ficam só na tela; o que é gravado é um ingrediente de verdade.)
  await page.getByRole("button", { name: "Próxima página" }).click();
  const nome = "Refrigerante lata";
  await page.getByRole("button", { name: `Editar ${nome}`, exact: true }).click();
  await page.getByRole("dialog", { name: `Editar ${nome}` }).getByRole("button", { name: "Salvar ingrediente" }).click();
  await expect(page.getByTestId(`ingrediente-${nome}`)).toHaveAttribute("data-realce", "sim");
  await expect(page.locator(".lp-paginacao")).toContainText(/Página 2 de \d/);
  // Mudar a visão: página 1 e sem destaque.
  await page.getByRole("tab", { name: /^Ativos/ }).click();
  await expect(page.locator(".lp-paginacao")).toContainText(/Página 1 de \d/);
  await expect(page.locator('[data-realce="sim"]')).toHaveCount(0);
  // Na página 2 de novo, a busca também volta à 1.
  await page.getByRole("button", { name: "Próxima página" }).click();
  await expect(page.locator(".lp-paginacao")).toContainText(/Página 2 de \d/);
  await page.getByLabel("Buscar por nome").fill("e");
  await expect(page.locator(".lp-paginacao")).toContainText(/Página 1 de \d/);
});

test("categorias: releitura que falha com a lista na tela mostra o aviso e o Tentar de novo", async ({ page }) => {
  await entrar(page, "gerente");
  // Uma categoria só deste teste (reativar põe a categoria no fim do cardápio: as da semente ficam onde estão).
  const NOME = `Releitura ${Math.random().toString(36).slice(2, 7)} (tela)`;
  expect((await page.request.post("/api/cadastros/categorias", { data: { nome: NOME } })).ok()).toBe(true);
  await page.goto("/cadastros/categorias");
  await expect(page.getByTestId(`categoria-${NOME}`)).toBeVisible();
  let falhar = true;
  await page.route("**/api/cadastros/categorias", (rota) =>
    rota.request().method() === "GET" && falhar ? rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao reler." }) }) : rota.fallback(),
  );
  // Desativar grava e relê: a releitura falha, a lista continua e o aviso aparece.
  await page.getByRole("switch", { name: `Categoria ${NOME} ativa` }).click();
  const aviso = page.getByTestId("erro-da-releitura");
  await expect(aviso).toContainText("Falha de teste ao reler.");
  await expect(page.getByTestId("categoria-Almoço")).toBeVisible();
  falhar = false;
  await aviso.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(aviso).toHaveCount(0);
  await expect(page.getByRole("switch", { name: `Categoria ${NOME} ativa` })).toHaveAttribute("aria-checked", "false");
});

test("categorias: horário mexido e não gravado faz a gaveta perguntar antes de fechar", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros/categorias");
  await page.getByRole("button", { name: "Editar Almoço", exact: true }).click();
  const gaveta = page.getByRole("dialog", { name: "Editar Almoço" });
  await gaveta.getByRole("tab", { name: "Horário" }).click();
  await gaveta.getByRole("group", { name: "Terça", exact: true }).getByRole("radio", { name: "Fechado" }).check();
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  const pergunta = page.getByRole("alertdialog", { name: "Descartar o que foi digitado?" });
  await expect(pergunta).toBeVisible();
  await pergunta.getByRole("button", { name: "Continuar editando" }).click();
  // Volta como estava: sem mudança, fecha sem perguntar.
  await gaveta.getByRole("group", { name: "Terça", exact: true }).getByRole("radio", { name: "Igual ao canal" }).check();
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(gaveta).toHaveCount(0);
});

test("embalagens: gravar pela gaveta não troca a visão guardada da pessoa", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros/embalagens");
  await expect(page.getByRole("tab", { name: /^Ativas/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Editar Balde 5 kg" }).click();
  const painel = page.getByRole("dialog", { name: "Editar Balde 5 kg" });
  await painel.getByLabel(/^Ativa/).uncheck();
  await painel.getByRole("button", { name: "Salvar alteração" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Balde 5 kg desativada.");
  await expect(page.getByRole("tab", { name: /^Ativas/ })).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(page.getByRole("tab", { name: /^Ativas/ })).toHaveAttribute("aria-selected", "true");
  // Volta como estava.
  await page.getByRole("tab", { name: /^Desativadas/ }).click();
  await page.getByRole("switch", { name: "Embalagem Balde 5 kg ativa" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText("Balde 5 kg reativada.");
});

test("as visões sempre controlam algo que existe, mesmo com a lista vazia (e na importação)", async ({ page }) => {
  await entrar(page, "gerente");
  const alvoExiste = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll('[role="tab"][aria-controls]')).every((t) => !!document.getElementById(t.getAttribute("aria-controls") ?? "")),
    );
  const busca: Record<string, string> = {
    "/cadastros": "Buscar por nome",
    "/cadastros/adicionais": "Buscar grupo ou item",
    "/cadastros/categorias": "Buscar categoria",
    "/cadastros/embalagens": "Procurar embalagem",
    "/cadastros/fornecedores": "Buscar fornecedor",
  };
  for (const l of LISTAS) {
    await page.goto(l.caminho);
    await expect(page.getByTestId(l.linha)).toBeVisible();
    expect(await alvoExiste(), l.caminho).toBe(true);
    await page.getByLabel(busca[l.caminho]!).fill("zzz nada parecido");
    await expect(page.getByTestId("lista-vazia")).toBeVisible();
    await expect(page.getByTestId("lista-vazia")).toHaveAttribute("id", l.id);
    expect(await alvoExiste(), l.caminho).toBe(true);
  }
  // Importação: a visão "Puladas" sem nenhuma linha.
  await page.goto("/cadastros/importar?tipo=produtos");
  await page.getByLabel("Arquivo da planilha").setInputFiles(join(import.meta.dirname, "arquivos", "produtos-com-erros.csv"));
  await page.getByRole("tab", { name: /^Puladas/ }).click();
  await expect(page.getByText("Nenhuma linha neste filtro.")).toBeVisible();
  expect(await alvoExiste()).toBe(true);
});
