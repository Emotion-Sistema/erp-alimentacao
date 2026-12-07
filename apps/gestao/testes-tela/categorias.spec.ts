import { expect, test } from "@playwright/test";
import { entrar, janelaNoCentro, janelaSemEstouro, semEstouroDeLargura } from "./ajudas";

// Categorias (E07 parte 2), na lista padrão (decisão 0042, parte 11a): a situação agora, a ordem do cardápio,
// nova categoria, editar na gaveta, desativar pelo interruptor com "Desfazer" e o horário de cada categoria por canal
// (aba Horário da gaveta; a mesma grade de 7 dias da tela de horários).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

const NOME = "Sobremesas (tela)";

test("gerente cria uma categoria, dá um horário a ela no delivery, edita, desativa e desfaz", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros/categorias");
  await expect(page.getByRole("heading", { name: "Categorias", level: 1 })).toBeVisible();
  // As da semente, na ordem do cardápio, com a situação agora nos dois canais.
  const almoco = page.getByTestId("categoria-Almoço");
  await expect(almoco.getByTestId("ordem-da-categoria")).toHaveText("2ª");
  await expect(almoco.getByTestId("situacao-da-categoria")).toContainText("Loja:");
  await expect(almoco.getByTestId("situacao-da-categoria")).toContainText("Delivery:");
  const nomes = await page.locator("#lista-categorias .lp-nome__botao").allTextContents();
  expect(nomes.slice(0, 3)).toEqual(["Cafeteria", "Almoço", "Porções"]);
  // Ordenar por nome e voltar à ordem do cardápio (terceiro clique).
  const cabecalho = page.getByRole("columnheader", { name: /^Categoria/ });
  await cabecalho.getByRole("button").click();
  await expect(cabecalho).toHaveAttribute("aria-sort", "ascending");
  expect((await page.locator("#lista-categorias .lp-nome__botao").allTextContents())[0]).toBe("Almoço");
  await cabecalho.getByRole("button").click();
  await cabecalho.getByRole("button").click();
  await expect(cabecalho).toHaveAttribute("aria-sort", "none");
  expect((await page.locator("#lista-categorias .lp-nome__botao").allTextContents()).slice(0, 3)).toEqual(["Cafeteria", "Almoço", "Porções"]);

  // Nova categoria: a posição vem no fim e a janela mostra a lista que já existe.
  await page.getByRole("button", { name: "Nova categoria" }).click();
  const janela = page.getByRole("dialog", { name: "Nova categoria" });
  await janelaNoCentro(page, janela);
  const previa = janela.getByRole("list", { name: "Como a lista vai ficar:" });
  await expect(previa).toContainText("Cafeteria");
  await expect(previa).toContainText("Bebidas");
  await expect(janela.getByLabel("Posição no cardápio").locator("option:checked")).toContainText("(no fim)");
  await janela.getByLabel("Nome").fill("x");
  await janela.getByRole("button", { name: "Criar categoria" }).click();
  await expect(janela.getByRole("alert")).toHaveText("Escreva o nome (pelo menos 2 letras).");
  await janela.getByLabel("Nome").fill(NOME);
  await janela.getByLabel("Descrição (opcional)").fill("Doces da casa.");
  await expect(previa.locator("li").last()).toContainText(`${NOME} ← este`);
  await janelaSemEstouro(page);
  await janela.getByRole("button", { name: "Criar categoria" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Categoria ${NOME} criada.`);
  const cartao = page.getByTestId(`categoria-${NOME}`);
  await expect(cartao.getByTestId("ordem-da-categoria")).toHaveText(/^\d+ª$/);
  const nomes2 = await page.locator("#lista-categorias .lp-nome__botao").allTextContents();
  // A última ativa (as desativadas vêm depois, na visão Todas).
  await page.getByRole("tab", { name: /^No cardápio/ }).click();
  expect((await page.locator("#lista-categorias .lp-nome__botao").allTextContents()).at(-1)).toBe(NOME);
  expect(nomes2).toContain(NOME);
  await expect(cartao).toContainText("Doces da casa.");
  await expect(cartao.getByTestId("situacao-da-categoria")).toContainText("Delivery:");

  // Mesmo nome de uma ativa: o servidor recusa e a mensagem aparece.
  await page.getByRole("button", { name: "Nova categoria" }).click();
  const repetida = page.getByRole("dialog", { name: "Nova categoria" });
  await repetida.getByLabel("Nome").fill("almoço");
  await repetida.getByRole("button", { name: "Criar categoria" }).click();
  await expect(repetida.getByRole("alert")).toHaveText("Já existe uma categoria ativa com esse nome.");
  await repetida.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Descartar" }).click();

  // Horário da categoria no delivery: aba Horário da gaveta (grava pelo botão da grade, na hora).
  await page.getByRole("button", { name: `Editar ${NOME}` }).click();
  const gaveta = page.getByRole("dialog", { name: `Editar ${NOME}` });
  await gaveta.getByRole("tab", { name: "Horário" }).click();
  // Na aba Horário o forte é o "Salvar horário" da grade: o do rodapé some.
  await expect(gaveta.getByRole("button", { name: "Salvar alteração" })).toHaveCount(0);
  await gaveta.getByRole("tab", { name: "Delivery" }).click();
  await expect(gaveta.getByRole("group", { name: `Horário de ${NOME} no delivery em cada dia` })).toBeVisible();
  const sabado = gaveta.getByRole("group", { name: "Sábado", exact: true });
  await expect(sabado.getByRole("radio", { name: "Igual ao canal" })).toBeChecked();
  await sabado.getByRole("radio", { name: "Fechado" }).check();
  await expect(sabado.getByTestId("vale")).toContainText("Não vende");
  const domingo = gaveta.getByRole("group", { name: "Domingo", exact: true });
  await domingo.getByRole("radio", { name: "Horário próprio" }).check();
  await domingo.getByLabel("Início (domingo)").fill("14:00");
  await domingo.getByLabel("Fim (domingo)").fill("18:00");
  await domingo.getByLabel("Fim (domingo)").blur();
  await expect(domingo.getByTestId("vale")).toContainText("14h às 18h");
  await gaveta.getByRole("button", { name: `Salvar horário de ${NOME} no delivery` }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Horário de ${NOME} no delivery salvo.`);
  // A grade grava na hora: fechar não pergunta nada.
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(gaveta).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: `Editar ${NOME}` }).click();
  const deNovo = page.getByRole("dialog", { name: `Editar ${NOME}` });
  await deNovo.getByRole("tab", { name: "Horário" }).click();
  await deNovo.getByRole("tab", { name: "Delivery" }).click();
  await expect(deNovo.getByRole("group", { name: "Domingo", exact: true }).getByLabel("Início (domingo)")).toHaveValue("14:00");
  await deNovo.getByRole("tab", { name: "Loja" }).click();
  await expect(deNovo.getByRole("group", { name: "Domingo", exact: true }).getByRole("radio", { name: "Igual ao canal" })).toBeChecked();
  await deNovo.getByRole("button", { name: "Fechar", exact: true }).click();

  // Editar a descrição.
  await page.getByRole("button", { name: `Editar ${NOME}` }).click();
  const editar = page.getByRole("dialog", { name: `Editar ${NOME}` });
  await expect(editar.getByLabel("Nome")).toHaveValue(NOME);
  await editar.getByLabel("Descrição (opcional)").fill("Doces e tortas da casa.");
  await editar.getByRole("button", { name: "Salvar alteração" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Categoria ${NOME} salva.`);
  await expect(page.getByTestId(`categoria-${NOME}`)).toContainText("Doces e tortas da casa.");

  // Desativar pelo interruptor com Desfazer (nada se apaga; a descrição fica).
  await page.getByRole("tab", { name: /^No cardápio/ }).click();
  await page.getByRole("switch", { name: `Categoria ${NOME} ativa` }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Categoria ${NOME} desativada.`);
  await expect(page.getByTestId(`categoria-${NOME}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /^Desativadas/ }).click();
  await expect(page.getByTestId(`categoria-${NOME}`)).toContainText("Desativada");
  await page.getByTestId("aviso-rapido").getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Pronto: ${NOME} voltou.`);
  await page.getByRole("tab", { name: /^No cardápio/ }).click();
  await expect(page.getByTestId(`categoria-${NOME}`)).toContainText("Doces e tortas da casa.");
  await semEstouroDeLargura(page);
});

test("supervisor vê as categorias e o horário delas só para ler", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/cadastros/categorias");
  const linha = page.getByTestId(`categoria-${NOME}`);
  await expect(linha).toBeVisible();
  await expect(page.getByRole("button", { name: "Nova categoria" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Editar ${NOME}` })).toHaveCount(0);
  await expect(page.getByRole("switch")).toHaveCount(0);
  // Abre só para ver: os dados em texto, sem Salvar, e o horário para ler.
  await linha.getByRole("button", { name: `Ver ${NOME}` }).click();
  const gaveta = page.getByRole("dialog", { name: `Ver ${NOME}` });
  await expect(gaveta).toContainText("Doces e tortas da casa.");
  await expect(gaveta.getByRole("textbox")).toHaveCount(0);
  await expect(gaveta.getByRole("button", { name: /^Salvar/ })).toHaveCount(0);
  await gaveta.getByRole("tab", { name: "Horário" }).click();
  await expect(gaveta).toContainText("Só os sócios, o administrador e o gerente mudam horários.");
  await gaveta.getByRole("tab", { name: "Delivery" }).click();
  await expect(gaveta.getByRole("group", { name: "Sábado", exact: true }).getByRole("radio", { name: "Fechado" })).toBeChecked();
  await expect(gaveta.getByRole("group", { name: "Sábado", exact: true }).getByRole("radio", { name: "Fechado" })).toBeDisabled();
  await expect(gaveta.getByRole("button", { name: /^Salvar horário/ })).toHaveCount(0);
  // O servidor recusa mesmo se alguém mandar direto.
  const r = await page.request.post("/api/cadastros/categorias", { data: { nome: "Proibida (tela)" } });
  expect(r.status()).toBe(403);
});

test("busca sem acento, visões que somam e Colunas guardadas", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros/categorias");
  await expect(page.getByTestId("categoria-Almoço")).toBeVisible();
  const numero = async (v: RegExp) => Number(((await page.getByRole("tab", { name: v }).textContent()) ?? "").replace(/\D/g, ""));
  expect(await numero(/^Todas/)).toBe((await numero(/^No cardápio/)) + (await numero(/^Desativadas/)));
  await page.getByLabel("Buscar categoria").fill("almoco");
  await expect(page.locator("#lista-categorias tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("categoria-Almoço")).toBeVisible();
  await page.getByLabel("Buscar categoria").fill("sem nada parecido");
  await expect(page.getByTestId("lista-vazia")).toContainText('Nenhuma categoria com "sem nada parecido".');
  await page.getByRole("button", { name: "Limpar a busca" }).click();
  // Esconde a coluna "Agora"; a escolha fica neste aparelho.
  await page.getByRole("button", { name: "Colunas" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Agora", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: "Agora" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("categoria-Almoço")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Agora" })).toHaveCount(0);
  // Teclado: Enter no nome abre a gaveta, Esc fecha e o foco volta.
  await page.getByRole("button", { name: "Editar Almoço" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Editar Almoço" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar Almoço" })).toBeFocused();
});

test("cozinheira e atendente: a cozinheira só lê; o atendente nem entra (o servidor recusa)", async ({ page }) => {
  await entrar(page, "cozinheira");
  await page.goto("/cadastros/categorias");
  await expect(page.getByTestId("categoria-Almoço")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nova categoria" })).toHaveCount(0);
  await expect(page.getByRole("switch")).toHaveCount(0);
  await page.context().clearCookies();
  await entrar(page, "atendente");
  await page.goto("/cadastros/categorias");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  const r = await page.request.get("/api/cadastros/categorias");
  expect(r.status()).toBe(403);
});

test("celular (390 px): cartões, o + e o horário na folha de baixo, sem estouro", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  await page.goto("/cadastros/categorias");
  await expect(page.locator("ul#lista-categorias")).toBeVisible();
  await page.getByRole("button", { name: "Editar Almoço", exact: true }).click();
  const gaveta = page.getByRole("dialog", { name: "Editar Almoço" });
  await janelaNoCentro(page, gaveta);
  await gaveta.getByRole("tab", { name: "Horário" }).click();
  await gaveta.getByRole("group", { name: "Terça", exact: true }).getByRole("radio", { name: "Horário próprio" }).check();
  await janelaSemEstouro(page);
  // O horário mexido e não gravado: fechar pergunta antes; descartar fecha sem gravar.
  await gaveta.getByRole("button", { name: "Fechar", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Descartar o que foi digitado?" }).getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(gaveta).toHaveCount(0);
  await semEstouroDeLargura(page);
  // O "+" flutuante abre a nova categoria.
  await page.locator(".lp-flutuante").click();
  await expect(page.getByRole("dialog", { name: "Nova categoria" })).toBeVisible();
  await janelaSemEstouro(page);
});
