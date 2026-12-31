import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { abrirAdicionar, consultar, entrar, semEstouroDeLargura, SENHA, sql, zerarSegundoFator } from "./ajudas";
import { lerDados, rodarDados } from "./rodar-dados";

// Padrão do sistema (decisão 0012, 15/11/2026): todo campo de digitar ou escolher tem uma explicação
// sempre visível e um botão que abre e fecha um exemplo. Este teste FALHA se aparecer campo sem ajuda.

test.use({ viewport: { width: 390, height: 844 } });

let totalDeCampos = 0;

/** Confere todo input, select e textarea visível da página: explicação ligada por aria-describedby e botão de exemplo. */
async function conferirAjuda(page: Page, tela: string, minimo = 1) {
  const resultado = await page.evaluate(() => {
    const problemas: string[] = [];
    let conferidos = 0;
    const campos = Array.from(document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea"));
    for (const c of campos) {
      if (c instanceof HTMLInputElement && c.type === "hidden") continue;
      // Busca da barra de ferramentas (visual Balcão, decisão 0028): igual ao protótipo, só a lupa e um
      // exemplo dentro do campo. Precisa de nome acessível e do exemplo no placeholder.
      if (c instanceof HTMLInputElement && c.type === "search" && c.closest(".balcao-busca")) {
        if (!c.getAttribute("aria-label") || !/ex\.:/.test(c.placeholder)) problemas.push(`busca "${c.placeholder}": sem nome ou sem exemplo`);
        continue;
      }
      const visivel = c.getClientRects().length > 0 && getComputedStyle(c).visibility !== "hidden";
      if (!visivel) continue;
      conferidos++;
      const nome = c.getAttribute("id") ?? c.getAttribute("name") ?? c.tagName;
      const rotulo = (c.labels?.[0]?.textContent ?? "").trim() || nome;
      const ids = (c.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      const textos = ids.map((i) => document.getElementById(i)?.textContent?.trim() ?? "");
      if (ids.length === 0 || !textos.some((t) => t.length > 0)) {
        problemas.push(`"${rotulo}": sem explicação ligada por aria-describedby`);
        continue;
      }
      const bloco = c.closest("[data-campo-ajuda]");
      const botao = bloco?.querySelector<HTMLButtonElement>("button[aria-controls][aria-expanded]");
      const exemplo = botao ? document.getElementById(botao.getAttribute("aria-controls") ?? "") : null;
      if (!botao || !exemplo || !(exemplo.textContent ?? "").trim()) problemas.push(`"${rotulo}": sem botão de exemplo ou exemplo vazio`);
    }
    return { conferidos, problemas };
  });
  expect(resultado.problemas, `Campos sem ajuda na tela ${tela}`).toEqual([]);
  expect(resultado.conferidos, `A tela ${tela} deveria ter campos`).toBeGreaterThanOrEqual(minimo);
  totalDeCampos += resultado.conferidos;
}

test("entrada (login) tem ajuda em todos os campos", async ({ page }) => {
  await page.goto("/entrar");
  await expect(page.getByLabel("Usuário")).toBeVisible();
  await conferirAjuda(page, "entrar", 2);
  await semEstouroDeLargura(page);
});

test("aparelho liberado (decisão 0075): o código de liberação na entrada e em /liberar-aparelho tem ajuda", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByTestId("tenho-codigo-de-liberacao").click();
  await expect(page.getByTestId("codigo-de-liberacao")).toBeVisible();
  await conferirAjuda(page, "entrar (código de liberação)", 1);
  await page.goto("/liberar-aparelho");
  await expect(page.getByTestId("codigo-de-liberacao")).toBeVisible();
  await conferirAjuda(page, "liberar-aparelho", 1);
  await semEstouroDeLargura(page);
});

test("segundo fator tem ajuda no campo do código", async ({ page }) => {
  zerarSegundoFator("administrador");
  await page.goto("/entrar");
  await page.getByLabel("Usuário").fill("administrador");
  await page.getByLabel("Senha").fill(SENHA);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL("**/segundo-fator");
  await expect(page.getByLabel("Código do aplicativo autenticador")).toBeVisible();
  await conferirAjuda(page, "segundo-fator");
});

test.describe("telas internas do administrador", () => {
  test.beforeEach(async ({ page }) => {
    await entrar(page, "administrador", true);
  });

  test("cadastros: ingredientes e conversões", async ({ page }) => {
    await page.goto("/cadastros");
    await expect(page.getByTestId("ingrediente-Ovo")).toBeVisible();
    // Busca da barra: exceção da decisão 0028 (lupa, nome e "ex.:"); filtro em chips, sem campo.
    await expect(page.getByRole("searchbox", { name: "Buscar por nome" })).toHaveAttribute("placeholder", /ex\.:/);
    await abrirAdicionar(page, "Comum");
    await conferirAjuda(page, "novo ingrediente", 4);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Editar Ovo", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Editar Ovo" })).toBeVisible();
    // Gaveta com abas (decisão 0042, parte 11a). Dados: nome, unidade, área, fornecedor, validade, etiqueta e ativo.
    await conferirAjuda(page, "editar ingrediente (dados)", 6);
    // Alergênicos: os 10 da lista inicial (S1).
    await page.getByRole("tab", { name: "Alergênicos" }).click();
    await expect(page.getByTestId("alergenicos-do-ingrediente").getByRole("combobox", { name: "Glúten" })).toBeVisible();
    await conferirAjuda(page, "editar ingrediente (alergênicos)", 10);
    await page.getByRole("tab", { name: /^Embalagens/ }).click();
    await page.getByRole("button", { name: /^Mostrar Embalagens/ }).click();
    await page.getByRole("button", { name: "Escolher do catálogo" }).click();
    await page.getByRole("checkbox", { name: "Saco 25 kg" }).check();
    await expect(page.getByLabel("Quantas unidades (un) vêm em 1 saco 25 kg?")).toBeVisible();
    await conferirAjuda(page, "embalagens do ingrediente (escolher do catálogo)", 7);
    await page.getByRole("button", { name: "Criar nova embalagem" }).click();
    await expect(page.getByRole("dialog", { name: "Nova embalagem" })).toBeVisible();
    await conferirAjuda(page, "painel de nova embalagem", 8);
    await page.getByRole("button", { name: "Cancelar" }).last().click();
    await semEstouroDeLargura(page);
  });

  test("cadastros: cadastro rápido (catálogo, ajuste, lista colada) e embalagem de um toque", async ({ page }) => {
    await page.goto("/cadastros");
    await expect(page.getByTestId("ingrediente-Ovo")).toBeVisible();
    await abrirAdicionar(page, "Rápido");
    // Os corredores começam fechados: a busca abre o que tem resultado.
    await expect(page.getByRole("button", { name: "Hortifrúti", exact: true })).toHaveAttribute("aria-expanded", "false");
    await page.getByLabel("Procurar no catálogo").fill("tomate");
    await expect(page.getByRole("checkbox", { name: "Tomate", exact: true })).toBeVisible();
    await conferirAjuda(page, "cadastro rápido: catálogo", 2);
    await page.getByRole("checkbox", { name: "Tomate", exact: true }).check();
    await page.getByRole("button", { name: "Ajustar Tomate" }).click();
    await page.getByTestId("catalogo-Tomate").getByRole("button", { name: /^Mostrar Embalagens/ }).click();
    await page.getByTestId("catalogo-Tomate").getByRole("button", { name: "Escolher do catálogo" }).click();
    await conferirAjuda(page, "cadastro rápido: ajuste de um item", 8);
    await page.getByRole("tab", { name: "Colar uma lista" }).click();
    await conferirAjuda(page, "cadastro rápido: colar uma lista", 1);
    await page.getByLabel("Cole sua lista de ingredientes").fill("Alface\nSal - pacote");
    await page.getByRole("button", { name: "Ler a lista" }).click();
    await expect(page.getByTestId("linhas-lidas")).toBeVisible();
    await conferirAjuda(page, "cadastro rápido: prévia da lista", 6);
    await semEstouroDeLargura(page);
  });

  test("cadastros: formulário com sugestão do catálogo e salvar e próximo", async ({ page }) => {
    await page.goto("/cadastros");
    await abrirAdicionar(page, "Comum");
    await page.getByRole("combobox", { name: "Nome" }).pressSequentially("calabr");
    await expect(page.getByRole("option", { name: /Calabresa/ })).toBeVisible();
    await conferirAjuda(page, "novo ingrediente com sugestão aberta", 4);
    await page.getByRole("option", { name: /Calabresa/ }).click();
    await page.getByRole("button", { name: /^Mostrar Embalagens/ }).click();
    await page.getByRole("button", { name: "Escolher do catálogo" }).click();
    await conferirAjuda(page, "novo ingrediente com embalagem sugerida", 6);
  });

  test("cadastros: importar planilha (arquivo, mapa de colunas e resultado)", async ({ page }) => {
    await page.goto("/cadastros/importar?tipo=produtos");
    await expect(page.getByLabel("Arquivo da planilha")).toBeVisible();
    await conferirAjuda(page, "importar planilha (antes do arquivo)", 3);
    await page.getByLabel("Arquivo da planilha").setInputFiles(join(import.meta.dirname, "arquivos", "produtos-com-erros.csv"));
    await expect(page.getByTestId("resumo-da-conferencia")).toBeVisible();
    // O filtro do resultado virou as visões por situação (abas, decisão 0042, parte 11a): 5 campos a menos.
    await conferirAjuda(page, "importar planilha (mapa de colunas e resultado)", 10);
    await semEstouroDeLargura(page);
    // Corrigir no painel (ideia nº 13): um campo por coluna, todos com ajuda.
    await page.getByRole("button", { name: "Corrigir aqui a linha 4" }).click();
    await expect(page.getByTestId("corrigindo-4")).toBeVisible();
    await conferirAjuda(page, "importar planilha (corrigir no painel)", 16);
    await semEstouroDeLargura(page);
  });

  test("cadastros: aba Embalagens e o painel de editar", async ({ page }) => {
    await page.goto("/cadastros/embalagens");
    await expect(page.getByTestId("modelo-Saco 25 kg")).toBeVisible();
    // Lista padrão (decisão 0042, parte 11a): a busca é a da barra (lupa, nome e "ex.:"), sem outro campo.
    await conferirAjuda(page, "embalagens (busca)", 0);
    // No celular os corredores começam fechados; a busca abre os que têm resultado.
    await page.getByLabel("Procurar embalagem").fill("saco 25");
    await page.getByRole("button", { name: "Editar Saco 25 kg" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await conferirAjuda(page, "editar embalagem", 4);
    await semEstouroDeLargura(page);
  });

  test("calculadoras: o conversor na gaveta, com e sem a embalagem simulada (E32, decisão 0083)", async ({ page }) => {
    await page.goto("/calculadoras");
    await page.getByRole("button", { name: "Abrir Conversor de unidades e embalagens" }).click();
    const gaveta = page.getByTestId("calculadora-aberta-conversor");
    await expect(gaveta.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "calculadoras (conversor)", 4);
    await gaveta.getByLabel("De", { exact: true }).selectOption("simulada");
    await expect(gaveta.getByLabel("Quanto vem nela", { exact: true })).toBeVisible();
    await conferirAjuda(page, "calculadoras (conversor com embalagem simulada)", 7);
    await semEstouroDeLargura(page);
  });

  test("calculadoras: a escala de receita e o rendimento na gaveta (E32 PR 2, decisão 0083)", async ({ page }) => {
    await page.goto("/calculadoras");
    await page.getByRole("button", { name: "Abrir Escala de receita" }).click();
    const escala = page.getByTestId("calculadora-aberta-escala_de_receita");
    await expect(escala.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "calculadoras (escala de receita)", 3);
    await escala.getByRole("button", { name: "Fechar" }).first().click();
    await page.getByRole("button", { name: "Abrir Rendimento (fator de correção e de cocção)" }).click();
    const rendimento = page.getByTestId("calculadora-aberta-rendimento");
    await expect(rendimento.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    // Ingrediente, 4 pesos com a unidade de cada um e o custo para simular (o administrador vê custos).
    await conferirAjuda(page, "calculadoras (rendimento)", 10);
    await semEstouroDeLargura(page);
  });

  test("cadastros: horários de venda (grades e janelas) e categorias", async ({ page }) => {
    await page.goto("/cadastros/horarios");
    await expect(page.getByTestId("semana-da-loja")).toBeVisible();
    await conferirAjuda(page, "horários de venda (semana e canal)", 18);
    await page.getByTestId("canais").getByRole("group", { name: "Sexta" }).getByRole("radio", { name: "Horário próprio" }).check();
    await conferirAjuda(page, "horários de venda (canal com horário próprio)", 20);
    // Em Configurações (decisão 0042, parte 8) o "Desfazer mudanças" da grade virou o Descartar da barra.
    await page.getByTestId("barra-nao-salvas").getByRole("button", { name: "Descartar" }).click();
    await page.getByRole("button", { name: "Nova data especial" }).click();
    const data = page.getByRole("dialog", { name: "Nova data especial" });
    await data.getByRole("radio", { name: "Horário diferente" }).check();
    await conferirAjuda(page, "nova data especial (loja inteira)", 5);
    await data.getByRole("radio", { name: "Uma categoria num canal" }).check();
    await conferirAjuda(page, "nova data especial (categoria)", 6);
    await data.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Descartar" }).click();
    await page.getByRole("button", { name: "Pausar agora" }).click();
    await page.getByRole("dialog", { name: "Pausar agora" }).getByRole("radio", { name: "Uma categoria num canal" }).check();
    await conferirAjuda(page, "pausar agora", 3);
    await page.getByRole("dialog", { name: "Pausar agora" }).getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Descartar" }).click();
    await semEstouroDeLargura(page);

    await page.goto("/cadastros/categorias");
    // O horário da categoria fica na aba Horário da gaveta (decisão 0042, parte 11a).
    await page.getByRole("button", { name: "Editar Almoço", exact: true }).click();
    await page.getByRole("dialog", { name: "Editar Almoço" }).getByRole("tab", { name: "Horário" }).click();
    await conferirAjuda(page, "categorias (horário da categoria)", 7);
    await page.getByRole("dialog", { name: "Editar Almoço" }).getByRole("button", { name: "Fechar", exact: true }).click();
    await page.locator(".lp-flutuante").click();
    await conferirAjuda(page, "nova categoria", 3);
    await semEstouroDeLargura(page);
  });

  test("cadastros: produtos (janela com tipo de produção)", async ({ page }) => {
    await page.goto("/cadastros/produtos");
    await page.getByRole("button", { name: "Novo produto" }).click();
    const janela = page.getByRole("dialog", { name: "Novo produto" });
    await janela.getByLabel("Categoria", { exact: true }).selectOption({ label: "Hambúrgueres" });
    await janela.getByLabel("Passa pela produção?").selectOption({ label: "Hambúrgueres (Cozinha)" });
    // Gaveta com abas (decisão 0042, parte 4): a ajuda fica recolhida no "?", mas existe e está ligada.
    // Dados: nome, categoria, é combo, tipo, tempo, descrição e posição na categoria.
    await conferirAjuda(page, "novo produto (dados)", 7);
    // Preço por canal: preço e mesmo preço da loja.
    await janela.getByRole("tab", { name: "Preço por canal" }).click();
    await conferirAjuda(page, "novo produto (preço)", 2);
    await semEstouroDeLargura(page);
  });

  test("cadastros: adicionais (janela do grupo) e produto com tamanhos e grupos", async ({ page }) => {
    await page.goto("/cadastros/adicionais");
    await page.getByRole("button", { name: "Novo grupo" }).click();
    const janela = page.getByRole("dialog", { name: "Novo grupo de adicionais" });
    await janela.getByLabel("Escolha obrigatória?").check();
    await janela.getByRole("button", { name: "Adicionar item" }).click();
    await janela.getByLabel("Algum item tem preço diferente no delivery").check();
    // Nome, obrigatória, mínimo, máximo, item (nome, preço, delivery, vezes) e a caixa do delivery.
    await conferirAjuda(page, "novo grupo de adicionais", 9);
    await semEstouroDeLargura(page);
    await page.goto("/cadastros/produtos");
    await page.getByRole("button", { name: "Novo produto" }).click();
    const produto = page.getByRole("dialog", { name: "Novo produto" });
    await produto.getByRole("tab", { name: "Preço por canal" }).click();
    await produto.getByLabel("Mesmo preço da loja").uncheck();
    await produto.getByRole("button", { name: "Adicionar tamanho" }).click();
    // Preço, mesmo preço, preço no delivery, tamanho (nome, acréscimo, delivery) e grupo.
    await conferirAjuda(page, "novo produto com tamanhos (preço)", 7);
    // Nome, categoria, é combo, tipo e descrição.
    await produto.getByRole("tab", { name: "Dados" }).click();
    await conferirAjuda(page, "novo produto com tamanhos (dados)", 5);
  });

  test("cadastros: fichas técnicas (filtros, editor e custos)", async ({ page }) => {
    // A barra da lista padrão (busca, Tipo) aparece quando há alguma ficha: uma de exemplo, só deste teste.
    const sufixo = Math.random().toString(36).slice(2, 7);
    sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('Sal ajuda ${sufixo}', 'g', 'g', 'cozinha')`);
    const ing = ((await (await page.request.get("/api/fichas")).json()) as { ingredientes: { id: number; nome: string }[] }).ingredientes.find((g) => g.nome === `Sal ajuda ${sufixo}`)!;
    await page.request.post("/api/fichas", { data: { tipo: "preparo", nome: `Tempero ajuda ${sufixo}`, unidadeRendimento: "g", receita: { rende: "100", itens: [{ ingredienteId: ing.id, quantidade: "100" }] } } });
    await page.goto("/cadastros/fichas");
    await expect(page.getByLabel("Procurar ficha")).toBeVisible();
    // Lista padrão (decisão 0042, parte 5): busca com "ex.:"; tipo no chip; situação nas visões.
    await expect(page.getByRole("searchbox", { name: "Procurar ficha" })).toHaveAttribute("placeholder", /ex\.:/);
    await page.getByRole("button", { name: "Nova ficha" }).click();
    const janela = page.getByRole("dialog", { name: "Nova ficha técnica" });
    await janela.getByLabel("Tipo da ficha").selectOption("preparo");
    await janela.getByLabel("Procurar ingrediente ou preparo").fill("a");
    await janela.getByTestId("achados").getByRole("button").first().click();
    await janela.getByRole("button", { name: "Anotar pendência" }).click();
    await janela.getByRole("button", { name: "Adicionar etapa" }).click();
    await janela.getByRole("button", { name: "Adicionar equipamento" }).click();
    // Tipo, unidade do preparo, nome, rende e unidade, porção e unidade, tempo, validade, procurar,
    // item (quantidade, medida, opcional), pendência, etapa e minutos, equipamento, observações.
    await conferirAjuda(page, "nova ficha (preparo com item, pendência, etapa e equipamento)", 15);
    await semEstouroDeLargura(page);
    await janela.getByRole("button", { name: "Fechar" }).click();
    await page.getByRole("button", { name: "Descartar" }).click();
    await page.getByRole("tab", { name: "Custos" }).click();
    await page.getByRole("button", { name: /^Editar o preço de / }).first().click();
    // Limite do alerta, preço, quantidade e unidade.
    await conferirAjuda(page, "fichas (custos)", 4);
    await page.getByRole("tab", { name: /^Alergênicos/ }).click();
    await page.getByRole("button", { name: /^Editar / }).first().click();
    // Novo alergênico (nome e descrição) e a edição de um (nome e descrição).
    await conferirAjuda(page, "fichas (alergênicos)", 4);
    await page.getByRole("button", { name: "Importar fichas" }).click();
    await expect(page.getByRole("dialog", { name: "Importar fichas de uma planilha" })).toBeVisible();
    // Arquivo e as duas escolhas (criar ingredientes, gravar as boas).
    await conferirAjuda(page, "importar fichas", 3);
  });

  test("cadastros: edição da ficha técnica com revisão (decisão 0042, parte 5)", async ({ page }) => {
    // Ingrediente e produto só deste teste (dados fictícios).
    const sufixo = Math.random().toString(36).slice(2, 7);
    sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('Farinha ajuda ${sufixo}', 'g', 'g', 'cozinha')`);
    sql(`INSERT INTO produto (nome, categoria_id, preco_centavos, ordem) SELECT 'Bolo ajuda ${sufixo}', id, 1500, 0 FROM categoria WHERE ativo ORDER BY id LIMIT 1`);
    const painel = (await (await page.request.get("/api/fichas")).json()) as { ingredientes: { id: number; nome: string }[]; semFicha: { id: number; nome: string }[] };
    const criada = await page.request.post("/api/fichas", {
      data: {
        tipo: "produto",
        produtoId: painel.semFicha.find((p) => p.nome === `Bolo ajuda ${sufixo}`)!.id,
        receita: { rende: "1", itens: [{ ingredienteId: painel.ingredientes.find((g) => g.nome === `Farinha ajuda ${sufixo}`)!.id, quantidade: "200" }] },
      },
    });
    const id = ((await criada.json()) as { resumo: { id: number } }).resumo.id;
    await page.goto(`/cadastros/fichas/${id}`);
    await page.getByRole("button", { name: "Editar receita" }).click();
    const edicao = page.getByRole("region", { name: `Editar a receita de Bolo ajuda ${sufixo}` });
    await edicao.getByRole("button", { name: "Adicionar ingrediente" }).click();
    await edicao.getByRole("button", { name: `Mais de Farinha ajuda ${sufixo}` }).click();
    await edicao.getByRole("button", { name: "Adicionar etapa" }).click();
    await edicao.getByRole("button", { name: "Adicionar equipamento" }).click();
    await edicao.getByRole("button", { name: "Anotar pendência" }).click();
    // Rende, procurar, item, quantidade, unidade, medida caseira, opcional, porção e unidade, tempo, validade, etapa e
    // minutos, equipamento, pendência e observações.
    await conferirAjuda(page, "edição da ficha", 16);
    await semEstouroDeLargura(page);
    // A revisão tem o "O que mudou" (vai para o histórico).
    await edicao.getByRole("button", { name: "Remover Etapa 1" }).click();
    await edicao.getByRole("button", { name: "Tirar o equipamento 1" }).click();
    await edicao.getByRole("button", { name: "Tirar a pendência 1" }).click();
    await edicao.getByLabel(`Quantidade de Farinha ajuda ${sufixo}`).fill("250");
    await edicao.getByRole("button", { name: "Revisar e salvar" }).click();
    await expect(edicao.getByLabel("O que mudou")).toBeVisible();
    await conferirAjuda(page, "revisão da ficha", 1);
  });

  test("cadastros: produto combo (partes e opções)", async ({ page }) => {
    await page.goto("/cadastros/produtos");
    await page.getByRole("button", { name: "Novo produto" }).click();
    const produto = page.getByRole("dialog", { name: "Novo produto" });
    await produto.getByLabel("É um combo?").check();
    await produto.getByLabel("Produto da opção 1 da parte 1", { exact: true }).selectOption({ label: "Porção de batata frita" });
    await expect(produto.getByLabel("Tamanho da opção 1 da parte 1", { exact: true })).toBeVisible();
    // Nome, categoria, é combo, nome da parte, produto, tamanho, acréscimo, acréscimo diferente no delivery e descrição.
    await conferirAjuda(page, "novo produto combo (dados)", 9);
    // Preço, mesmo preço e grupo para adicionar.
    await produto.getByRole("tab", { name: "Preço por canal" }).click();
    await conferirAjuda(page, "novo produto combo (preço)", 3);
    await semEstouroDeLargura(page);
  });

  test("cadastros: fornecedores", async ({ page }) => {
    await page.goto("/cadastros/fornecedores");
    await page.getByRole("button", { name: "Novo fornecedor" }).click();
    await conferirAjuda(page, "novo fornecedor", 9);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: /^Editar / }).first().click();
    await conferirAjuda(page, "editar fornecedor", 9);
    await semEstouroDeLargura(page);
  });

  test("funcionários", async ({ page }) => {
    await page.goto("/funcionarios");
    // No celular a lista vira cartões (decisão 0042, parte 9).
    await expect(page.getByRole("list", { name: "Funcionários" })).toBeVisible();
    await page.getByRole("button", { name: "Novo funcionário" }).click();
    await conferirAjuda(page, "funcionários (novo)", 4);
    await page.getByRole("button", { name: "Cancelar" }).click();
    // Gaveta da pessoa: o "Dar cargo" (aba Cargos) e o código (aba Acesso).
    await page.getByTestId("linha-cozinheira").getByRole("button", { name: /^Abrir / }).click();
    const gaveta = page.getByTestId("gaveta-da-pessoa");
    await gaveta.getByRole("tab", { name: "Cargos" }).click();
    await conferirAjuda(page, "funcionários (cargos da pessoa)", 1);
    await gaveta.getByRole("tab", { name: "Acesso" }).click();
    await conferirAjuda(page, "funcionários (acesso da pessoa)", 1);
  });

  test("turnos, comunicados, estações, minha conta, auditoria e histórico de pedidos", async ({ page }) => {
    // Comunicados e Auditoria (lista padrão, decisão 0042, parte 11b) e o Histórico de pedidos ("Telas faltantes"): os campos
    // ficam na gaveta (Novo comunicado; Ação e período; Mais filtros), com a ajuda recolhida no "?".
    const gavetas: Record<string, string> = { "/comunicados": "Novo comunicado", "/auditoria": "Ação e período", "/historico": "Mais filtros" };
    for (const [url, minimo] of [
      ["/turnos", 1],
      ["/comunicados", 14],
      ["/estacoes", 1],
      ["/minha-conta", 1],
      ["/auditoria", 3],
      ["/historico", 3],
      ["/ajustes-do-caixa", 2],
      // Motoboys (E29, decisão 0073): o motoboy da saída. O motivo do "não entregue" (aplicativo do motoboy) é conferido em
      // entregas.spec.ts, porque só aparece com uma entrega na rua.
      ["/caixa/motoboys", 1],
    ] as const) {
      await page.goto(url);
      if (gavetas[url]) {
        await page.getByRole("button", { name: gavetas[url] }).click();
        await expect(page.locator("dialog[open]")).toBeVisible();
      }
      await expect(page.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
      // Os campos de algumas telas chegam depois da resposta da API: espera a rede ficar quieta.
      await page.waitForLoadState("networkidle");
      await conferirAjuda(page, url, minimo);
    }
  });

  test("Clube E-MOTION: as quatro abas e as janelas", async ({ page }) => {
    // Desde a parte 2 da decisão 0072, só os sócios (e o programador) mudam o Clube: o administrador vê só para ler, sem
    // os campos de gravar. Os campos com ajuda são conferidos com o sócio gerente.
    await page.context().clearCookies();
    await entrar(page, "gerente.geral", true);
    await page.goto("/clube");
    await expect(page.getByTestId("aba-desconto")).toBeVisible();
    // "Só nas categorias escolhidas" mostra as caixas das categorias.
    await page.getByLabel("Só nas categorias escolhidas").check();
    await page.getByTestId("desconto-dia-2").getByLabel("Só das ... às ...").check();
    // 13 com o "Começa a valer em" (agendar a troca, decisão 0072, parte 2).
    await conferirAjuda(page, "clube (desconto)", 13);
    await page.getByRole("tab", { name: "Pontos e prêmios" }).click();
    // 2 com a validade dos pontos (decisão 0072, parte 3); 3 com o valor de referência do ponto (parte 4).
    await conferirAjuda(page, "clube (pontos)", 3);
    await page.getByRole("button", { name: "Adicionar prêmio" }).click();
    await conferirAjuda(page, "clube (novo prêmio)", 4);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("tab", { name: "Presentes" }).click();
    // 20 com os 5 do presente de desconto em produto (parte 6a da 0072: nome, vale em, produto, percentual, vale até).
    await conferirAjuda(page, "clube (presentes)", 20);
    await page.getByRole("tab", { name: "Campanhas" }).click();
    await conferirAjuda(page, "clube (campanhas)", 1);
    await page.getByRole("button", { name: "Agendar campanha" }).click();
    await conferirAjuda(page, "clube (agendar campanha)", 4);
  });

  test("Clube: membros, a visão Comandas do Clube (ajuste 5c): o campo do dia", async ({ page }) => {
    await page.context().clearCookies();
    await entrar(page, "gerente.geral", true);
    await page.goto("/clube/membros");
    await page.getByRole("tab", { name: "Comandas do Clube" }).click();
    await expect(page.getByTestId("comandas-do-clube")).toBeVisible();
    await conferirAjuda(page, "/clube/membros (comandas)", 1);
  });

  test("Pagamento dos motoboys (Configurações, só os sócios): os três formatos", async ({ page }) => {
    // E29 parte 3 (decisão 0073): o formato, o valor por entrega e se a não entregue conta; a diária; os bairros.
    await page.context().clearCookies();
    await entrar(page, "gerente.geral", true);
    await page.goto("/configuracoes?secao=motoboys");
    const formato = page.getByTestId("motoboys-regra-formato");
    await expect(formato).toBeVisible();
    await formato.selectOption("por_entrega");
    await conferirAjuda(page, "configurações (motoboys, por entrega)", 3);
    await formato.selectOption("diaria");
    await conferirAjuda(page, "configurações (motoboys, diária)", 2);
    await formato.selectOption("por_bairro");
    await conferirAjuda(page, "configurações (motoboys, por bairro)", 3);
    await formato.selectOption("a_definir");
  });

  test("TVs de produtos (Configurações, decisão 0080): posição da TV, segundos, passagem, nome e preço", async ({ page }) => {
    // O vídeo do pendrive (E34): os campos do vídeo, cada um com a explicação e o exemplo (a lista dos produtos usa a do grupo).
    await page.context().clearCookies();
    await entrar(page, "gerente.geral", true);
    await page.goto("/configuracoes?secao=totens&tela=tvs-pendrive");
    await expect(page.getByTestId("segundos-por-produto")).toBeVisible();
    await conferirAjuda(page, "configurações (TVs de produtos, pendrive)", 6);
  });

  test("Aparelhos (Configurações, decisão 0075): nome deste aparelho, nome do aparelho novo, motivo de revogar, motivo e código de desligar", async ({ page }) => {
    // Este navegador ainda não tem aparelho liberado: em preparação, o formulário "Liberar este aparelho".
    await page.goto("/configuracoes?secao=aparelhos");
    await expect(page.getByTestId("form-liberar-este")).toBeVisible();
    await conferirAjuda(page, "configurações (aparelhos, liberar este)", 1);
    await page.getByTestId("nome-deste-aparelho").fill(`Celular da ajuda ${Date.now().toString(36)}`);
    await page.getByTestId("liberar-este-aparelho").click();
    await expect(page.getByText("Este aparelho foi liberado")).toBeVisible();
    // A gaveta do QR: o nome do aparelho novo.
    await page.getByTestId("liberar-aparelho-novo").click();
    await expect(page.getByTestId("nome-do-aparelho")).toBeVisible();
    await conferirAjuda(page, "configurações (aparelhos, gaveta do QR)", 1);
    await page.getByTestId("fechar-gaveta-qr").click();
    await expect(page.getByTestId("gaveta-qr")).toHaveCount(0);
    // Revogar: o motivo (o formulário só abre; nada é revogado).
    const linha = page.getByTestId("lista-de-aparelhos").locator("li").first();
    await linha.getByRole("button", { name: "Revogar" }).click();
    await expect(linha.getByLabel("Por que revogar")).toBeVisible();
    await conferirAjuda(page, "configurações (aparelhos, revogar)", 1);
    await linha.getByRole("button", { name: "Cancelar" }).click();
    // Desligar (só com a chave ligada): o motivo e o código do autenticador. A chave é ligada e desligada direto no banco
    // (só no banco de tela), para os outros testes continuarem entrando só com a senha.
    sql("INSERT INTO aparelho_portao (exigir, mudado_por, motivo) SELECT true, id, 'Teste da ajuda nos campos' FROM usuario WHERE login = 'administrador'");
    try {
      await page.reload();
      await page.getByTestId("desligar-portao").click();
      await expect(page.getByTestId("motivo-desligar")).toBeVisible();
      await conferirAjuda(page, "configurações (aparelhos, desligar)", 2);
    } finally {
      sql("INSERT INTO aparelho_portao (exigir, mudado_por, motivo) SELECT false, id, 'Fim do teste da ajuda nos campos' FROM usuario WHERE login = 'administrador'");
    }
  });

  test("exemplo abre e fecha, 'todos' vale para a tela e a escolha sobrevive ao recarregar", async ({ page }) => {
    // /turnos leva a Configurações › Loja e horários (decisão 0042, parte 8): o teste olha o bloco da margem.
    await page.goto("/turnos");
    const bloco = page.getByTestId("bloco-margem");
    const campo = bloco.getByLabel("Minutos (0 a 120)");
    const botao = bloco.getByRole("button", { name: /^Ver exemplo/ });
    const exemplo = bloco.locator("p.ajuda__exemplo");
    await expect(exemplo).toBeHidden();
    await expect(botao).toHaveAttribute("aria-expanded", "false");
    // Alvo de toque grande.
    expect((await botao.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await botao.click();
    await expect(exemplo).toBeVisible();
    await expect(exemplo).toContainText("30 =");
    await expect(bloco.getByRole("button", { name: /^Esconder exemplo/ })).toHaveAttribute("aria-expanded", "true");
    await expect(campo).toHaveAttribute("aria-describedby", /exemplo/);
    await bloco.getByRole("button", { name: /^Esconder exemplo/ }).click();
    await expect(exemplo).toBeHidden();

    // "Mostrar todos" abre tudo e a escolha fica guardada no aparelho.
    await page.getByRole("button", { name: "Mostrar todos os exemplos" }).click();
    await expect(exemplo).toBeVisible();
    await expect(page.getByRole("button", { name: "Esconder todos os exemplos" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("button", { name: "Esconder todos os exemplos" })).toBeVisible();
    await expect(exemplo).toBeVisible();

    // Um toque individual continua possível depois do "todos".
    await bloco.getByRole("button", { name: /^Esconder exemplo/ }).click();
    await expect(exemplo).toBeHidden();

    // "Esconder todos" fecha tudo e também fica guardado.
    await page.getByRole("button", { name: "Esconder todos os exemplos" }).click();
    await expect(exemplo).toBeHidden();
    await page.reload();
    await expect(page.getByRole("button", { name: "Mostrar todos os exemplos" })).toBeVisible();
    await expect(exemplo).toBeHidden();
    await semEstouroDeLargura(page);
  });

  test("a escolha também vale em outra tela do mesmo aparelho", async ({ page }) => {
    await page.goto("/turnos");
    await page.getByRole("button", { name: "Mostrar todos os exemplos" }).click();
    await page.goto("/comunicados");
    await page.getByRole("button", { name: "Novo comunicado" }).click();
    await expect(page.getByRole("button", { name: "Esconder todos os exemplos" })).toBeVisible();
    await expect(page.locator("p.ajuda__exemplo:visible").first()).toBeVisible();
    await page.getByRole("button", { name: "Esconder todos os exemplos" }).click();
  });
});

// Estoque (E09, decisão 0027): painel, detalhe do item, contagem, compras, saldo inicial e relatórios.
// Em ordem: a entrada de mercadoria cria os dois lotes que o detalhe e a correção de custo usam.
test.describe("telas do estoque (gerente)", () => {
  test.describe.configure({ mode: "serial" });
  const SUFIXO = Math.random().toString(36).slice(2, 9).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
  const ITEM = `Cebola ajuda ${SUFIXO}`;
  const diaDaqui = (dias: number) => new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 10);

  test.beforeAll(() => {
    sql(`INSERT INTO ingrediente (nome, unidade_base, unidade_exibicao, area_estoque) VALUES ('${ITEM}', 'g', 'kg', 'cozinha')`);
  });

  test.beforeEach(async ({ page }) => {
    await entrar(page, "gerente");
  });

  test("compras: entrada de mercadoria (dois itens), lista e correção de custo", async ({ page }) => {
    await page.goto("/estoque/compras");
    await page.getByRole("tab", { name: "Dar entrada" }).click();
    const form = page.getByTestId("form-entrada");
    await expect(form.getByLabel("Fornecedor")).toBeVisible();
    // Fornecedor, número, data e os 8 campos do item (com valor, pois o gerente vê custos).
    await conferirAjuda(page, "compras (dar entrada)", 11);
    await page.getByRole("button", { name: "Adicionar outro item" }).click();
    await expect(page.getByTestId("linha-da-entrada-2")).toBeVisible();
    await conferirAjuda(page, "compras (dar entrada, dois itens)", 19);
    // Dois lotes do mesmo item, com validades diferentes: o detalhe passa a pedir o lote.
    for (const [n, validade] of [[1, diaDaqui(30)], [2, diaDaqui(60)]] as const) {
      const linha = page.getByTestId(`linha-da-entrada-${n}`);
      await linha.getByLabel("Ingrediente").selectOption({ label: ITEM });
      await linha.getByLabel("Quantidade").fill("1");
      await linha.getByLabel("Validade").fill(validade);
      await linha.getByLabel("Valor pago (R$)").fill("8,00");
    }
    await page.getByRole("button", { name: "Dar entrada em 2 itens" }).click();
    await expect(page.getByTestId("entrada-gravada")).toBeVisible();
    await conferirAjuda(page, "compras (foto da nota)", 1);
    await semEstouroDeLargura(page);

    await page.getByRole("tab", { name: "Entradas" }).click();
    // Lista padrão (decisão 0042, parte 6): só a busca (com "ex.:") e chips, sem campo; a entrada abre na gaveta.
    const linha = page.getByTestId("lista-de-entradas").getByRole("listitem").filter({ hasText: ITEM }).first();
    await expect(linha).toBeVisible();
    await conferirAjuda(page, "compras (lista de entradas)", 0);
    await linha.getByRole("button", { name: /^Abrir compra de/ }).click();
    const entrada = page.getByTestId("gaveta-da-entrada");
    await entrada.getByRole("button", { name: "Anexar foto da nota" }).click();
    await entrada.getByRole("button", { name: "Corrigir o custo" }).click();
    await expect(entrada.getByLabel(`Valor certo de ${ITEM} (R$)`).first()).toBeVisible();
    // Foto da nota e o valor certo (o antigo campo "Só as com custo estimado" virou a visão Custo estimado).
    await conferirAjuda(page, "compras (foto e correção de custo)", 2);
    await semEstouroDeLargura(page);
  });

  test("compras: saldo inicial por planilha (arquivo, conferência e corrigir no painel)", async ({ page }) => {
    await page.goto("/estoque/compras");
    await page.getByRole("tab", { name: "Saldo inicial" }).click();
    await expect(page.getByLabel("Arquivo da planilha")).toBeVisible();
    await conferirAjuda(page, "saldo inicial (antes do arquivo)", 1);
    // Planilha inventada: uma linha boa e uma com item que não existe (vira erro para corrigir).
    const csv = `Item;Quantidade;Unidade;Local\n${ITEM};2;kg;Guardado\nItem que nao existe ${SUFIXO};1;kg;Guardado\n`;
    await page.getByLabel("Arquivo da planilha").setInputFiles({ name: "saldo-inicial.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    await expect(page.getByTestId("resumo-do-saldo")).toBeVisible();
    await conferirAjuda(page, "saldo inicial (conferência)", 2);
    await page.getByRole("button", { name: "Corrigir aqui a linha 3" }).click();
    await expect(page.getByTestId("corrigindo-3")).toBeVisible();
    await conferirAjuda(page, "saldo inicial (corrigir no painel)", 6);
    await semEstouroDeLargura(page);
  });

  test("painel da cozinha: itens e detalhe (mudar de lugar, perda, bloqueio, desbloqueio, desfazer)", async ({ page }) => {
    await page.goto("/estoque");
    await expect(page.getByLabel("Buscar item")).toBeVisible();
    // Barra do Balcão (decisão 0028): busca com "ex.:" e filtros em chips, sem campo com ajuda.
    await expect(page.getByRole("searchbox", { name: "Buscar item" })).toHaveAttribute("placeholder", /ex\.:/);
    await page.getByLabel("Buscar item").fill(ITEM);
    await page.getByRole("button", { name: `Abrir ${ITEM}` }).click();
    const detalhe = page.getByTestId("detalhe-do-item");
    await expect(detalhe.getByTestId("lotes")).toBeVisible();

    await detalhe.getByRole("button", { name: "Mudar de lugar" }).click();
    const mover = detalhe.getByTestId("form-transferencia");
    // A janela abre sobre o painel (busca e "vence logo" contam). Na janela: sai de, vai para, fica em,
    // quantidade, unidade, lote (dois lotes no guardado) e observação.
    await expect(mover.getByLabel("Lote")).toBeVisible();
    await conferirAjuda(page, "estoque (mudar de lugar)", 7);
    await mover.getByLabel("Vai para").selectOption("cafeteria");
    await expect(mover.getByLabel("Quem recebe")).toBeVisible();
    await conferirAjuda(page, "estoque (mudar de lugar para outra área)", 8);
    await semEstouroDeLargura(page);

    await detalhe.getByRole("button", { name: "Perda", exact: true }).click();
    await expect(detalhe.getByTestId("form-perda")).toBeVisible();
    await conferirAjuda(page, "estoque (perda)", 6);
    await detalhe.getByRole("button", { name: "Bloquear", exact: true }).click();
    await expect(detalhe.getByTestId("form-bloqueio")).toBeVisible();
    await conferirAjuda(page, "estoque (bloquear)", 5);
    // Grava um bloqueio pequeno para ter o que desbloquear e o que desfazer.
    const bloqueio = detalhe.getByTestId("form-bloqueio");
    await bloqueio.getByLabel("Onde está").selectOption("guardado");
    await bloqueio.getByLabel("Quantidade").fill("100");
    await bloqueio.getByLabel("Unidade").selectOption("g");
    await bloqueio.getByRole("button", { name: "Gravar" }).click();
    await expect(detalhe.getByTestId("lancamento-feito")).toBeVisible();
    await detalhe.getByRole("button", { name: "Desbloquear", exact: true }).click();
    await expect(detalhe.getByTestId("form-desbloqueio")).toBeVisible();
    await conferirAjuda(page, "estoque (desbloquear)", 4);
    await detalhe.getByRole("button", { name: "Desbloquear", exact: true }).click();
    await detalhe.getByTestId("historico").getByRole("button", { name: /^Desfazer/ }).first().click();
    await expect(detalhe.getByTestId("form-desfazer")).toBeVisible();
    await conferirAjuda(page, "estoque (desfazer)", 1);
    await semEstouroDeLargura(page);

    // Linhas de reposição (E10): saudável, emergência, abastecimento, unidade, aviso e observação.
    await detalhe.getByTestId("linhas-de-reposicao").getByRole("button", { name: /^Mudar linhas/ }).first().click();
    await expect(detalhe.getByTestId("form-linhas")).toBeVisible();
    await conferirAjuda(page, "estoque (linhas de reposição)", 6);
    await semEstouroDeLargura(page);
  });

  test("painel do salão: a receber (confirmar e recusar)", async ({ page }) => {
    // O gerente manda 100 g para a Cafeteria, com o supervisor como quem recebe. Quem mandou nunca
    // confirma nem recusa o próprio envio: o gerente vê o aviso, e o supervisor (outra pessoa) é quem
    // confirma ou recusa.
    await page.goto("/estoque");
    await page.getByLabel("Buscar item").fill(ITEM);
    await page.getByRole("button", { name: `Abrir ${ITEM}` }).click();
    const detalhe = page.getByTestId("detalhe-do-item");
    await detalhe.getByRole("button", { name: "Mudar de lugar" }).click();
    const mover = detalhe.getByTestId("form-transferencia");
    await mover.getByLabel("Vai para").selectOption("cafeteria");
    await mover.getByLabel("Quantidade").fill("100");
    await mover.getByLabel("Unidade").selectOption("g");
    await mover.getByLabel("Quem recebe").selectOption({ label: "Teste supervisor" });
    await mover.getByRole("button", { name: "Gravar" }).click();
    await expect(detalhe.getByTestId("lancamento-feito")).toHaveText("Fica a receber na Cafeteria até Teste supervisor confirmar.");

    await page.goto("/estoque/salao");
    const doGerente = page.getByTestId("a-receber").getByTestId(`receber-${ITEM}`);
    await expect(doGerente).toContainText("Você mandou: outra pessoa confirma ou recusa.");
    await expect(doGerente.getByRole("button", { name: `Confirmar ${ITEM}` })).toHaveCount(0);
    await expect(doGerente.getByRole("button", { name: `Recusar ${ITEM}` })).toHaveCount(0);

    await page.context().clearCookies();
    await entrar(page, "supervisor");
    await page.goto("/estoque/salao");
    const linha = page.getByTestId("a-receber").getByTestId(`receber-${ITEM}`);
    await linha.getByRole("button", { name: `Confirmar ${ITEM}` }).click();
    await expect(linha.getByLabel("Onde fica")).toBeVisible();
    // Busca, área e "vence logo" do painel, mais o "Onde fica".
    await conferirAjuda(page, "salão (confirmar recebimento)", 1);
    await linha.getByRole("button", { name: `Recusar ${ITEM}` }).click();
    await expect(linha.getByLabel("Por que recusar")).toBeVisible();
    await conferirAjuda(page, "salão (recusar recebimento)", 1);
    await semEstouroDeLargura(page);
    // Recusa: volta para a cozinha (o resto dos testes conta só a cozinha).
    await linha.getByLabel("Por que recusar").fill("Teste da ajuda nos campos");
    await linha.getByRole("button", { name: "Recusar e devolver" }).click();
    await expect(page.getByTestId("recebimento-feito")).toHaveText(`Recusado: ${ITEM} voltou para Alimentos da cozinha.`);
  });

  test("painel da cozinha: dar entrada e contagem (escolher, contar e cancelar)", async ({ page }) => {
    await page.goto("/estoque");
    await page.getByRole("tab", { name: "Dar entrada" }).click();
    await expect(page.getByTestId("form-entrada")).toBeVisible();
    await conferirAjuda(page, "estoque (dar entrada)", 11);

    await page.getByRole("tab", { name: "Contagem" }).click();
    await page.getByLabel("Buscar item para contar").fill(ITEM);
    await expect(page.getByRole("checkbox", { name: ITEM })).toBeVisible();
    await conferirAjuda(page, "estoque (contagem: escolher itens)", 3);
    await page.getByRole("checkbox", { name: ITEM }).check();
    await page.getByRole("button", { name: "Começar a contar 1 item" }).click();
    const tela = page.getByTestId("tela-de-contar");
    await expect(tela.getByTestId("situacao-da-contagem")).toHaveText("Aberta");
    await conferirAjuda(page, "estoque (contar)", 4);
    await tela.getByRole("button", { name: "Cancelar a contagem" }).click();
    await conferirAjuda(page, "estoque (cancelar a contagem)", 5);
    await semEstouroDeLargura(page);
    // Fecha sem acertar nada: o item não fica em contagem.
    await tela.getByLabel("Por que cancelar").fill("Teste da ajuda nos campos");
    await tela.locator("form").getByRole("button", { name: "Cancelar a contagem" }).click();
    await expect(tela.getByTestId("situacao-da-contagem")).toHaveText("Cancelada");
  });

  test("painel do salão: itens (com área), dar entrada e contagem", async ({ page }) => {
    await page.goto("/estoque/salao");
    await expect(page.getByLabel("Buscar item")).toBeVisible();
    // Busca, área (o salão tem três) e "só o que vence logo".
    await expect(page.getByRole("searchbox", { name: "Buscar item" })).toHaveAttribute("placeholder", /ex\.:/);
    await page.getByRole("tab", { name: "Dar entrada" }).click();
    await expect(page.getByTestId("form-entrada")).toBeVisible();
    await conferirAjuda(page, "salão (dar entrada)", 11);
    await page.getByRole("tab", { name: "Contagem" }).click();
    await expect(page.getByLabel("Buscar item para contar")).toBeVisible();
    await conferirAjuda(page, "salão (contagem)", 4);
    await semEstouroDeLargura(page);
  });

  test("custos: relatórios (período e área)", async ({ page }) => {
    await page.goto("/estoque/custos");
    await expect(page.getByTestId("relatorio-valor")).toBeVisible();
    // Modelo Painel (decisão 0042, parte 10): as datas ficam na janela do período personalizado. A área virou pílulas
    // na conferência final do layout novo (não é mais campo): sobram as duas datas.
    await page.locator('.pn-periodo[data-periodo="personalizado"]').click();
    await expect(page.getByTestId("janela-personalizado").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "custos (relatórios)", 2);
    await semEstouroDeLargura(page);
  });

  test("consumo dos funcionários: o mês na janela de outro mês (pelo financeiro: dado do financeiro, decisão 0044)", async ({ page }) => {
    await page.context().clearCookies();
    await entrar(page, "financeiro");
    await page.goto("/consumo-funcionarios");
    await page.locator('.pn-periodo[data-periodo="outro"]').click();
    await expect(page.getByTestId("janela-mes").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/consumo-funcionarios", 1);
    await semEstouroDeLargura(page);
  });

  test("devoluções online: a gaveta Cancelar pedido online (E27 parte 2, decisão 0058)", async ({ page }) => {
    await page.context().clearCookies();
    await entrar(page, "gerente");
    await page.goto("/devolucoes-online");
    // No celular, o botão flutuante (as ações do topo somem).
    await page.getByRole("button", { name: "Cancelar pedido online" }).filter({ visible: true }).click();
    await expect(page.getByTestId("janela-cancelar-pedido").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/devolucoes-online (cancelar)", 1);
    await semEstouroDeLargura(page);
  });

  test("entradas no Clube para conferir: o motivo de liberar (decisão 0072, H44)", async ({ page }) => {
    // Uma entrada para conferir, montada aqui (contas fictícias; sem cadastro guardado: só abre a gaveta, não libera).
    const conta = (nome: string) => {
      const id = consultar("INSERT INTO cliente_conta DEFAULT VALUES RETURNING id");
      sql(`INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${id}, '${nome} ${SUFIXO}', '${nome.toLowerCase()}.ajuda.${SUFIXO}@exemplo.com', '32912345678')`);
      return id;
    };
    const quem = conta("Dora");
    const outra = conta("Eva");
    const id = consultar(`INSERT INTO clube_entrada_conferencia (conta_id) VALUES (${quem}) RETURNING id`);
    sql(`INSERT INTO clube_entrada_conferencia_conta (conferencia_id, conta_id, criterios) VALUES (${id}, ${outra}, '{nascimento,telefone}')`);
    await page.goto("/clube/entradas");
    await page.getByTestId(`entrada-${id}`).getByRole("button", { name: `Abrir a entrada de Dora ${SUFIXO}` }).click();
    await page.getByTestId("liberar-entrada").click();
    await expect(page.getByTestId("janela-entrada").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/clube/entradas (liberar)", 1);
    await semEstouroDeLargura(page);
  });

  test("contas a pagar (E30 PR 5): lançar, registrar pagamento e cancelar", async ({ page }) => {
    const d = lerDados<{ atrasada: { id: number; descricao: string } }>("contas-a-pagar-dados.ts");
    await page.context().clearCookies();
    await entrar(page, "financeiro");
    await page.goto("/financeiro/contas-a-pagar");
    // No celular, o botão flutuante (as ações do topo somem).
    await page.getByRole("button", { name: "Lançar conta" }).filter({ visible: true }).click();
    const form = page.getByTestId("janela-lancar-conta");
    await expect(form.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/contas-a-pagar (lançar)", 7);
    await semEstouroDeLargura(page);
    await form.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: `Abrir a conta ${d.atrasada.descricao}` }).filter({ visible: true }).click();
    const gaveta = page.getByTestId("janela-conta-a-pagar");
    await gaveta.getByTestId("registrar-pagamento").click();
    await expect(gaveta.getByTestId("form-pagar").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/contas-a-pagar (pagar)", 7);
    await semEstouroDeLargura(page);
    await gaveta.getByRole("button", { name: "Voltar" }).click();
    await gaveta.getByTestId("cancelar-conta").click();
    await expect(gaveta.getByTestId("form-cancelar").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/contas-a-pagar (cancelar)", 1);
  });

  test("valores a receber (E30 PR 12): cadastrar e mudar a taxa do cartão", async ({ page }) => {
    await page.context().clearCookies();
    await entrar(page, "financeiro");
    await page.goto("/financeiro/valores-a-receber?aba=taxas");
    await page.getByRole("button", { name: "Cadastrar taxa" }).filter({ visible: true }).click();
    const form = page.getByTestId("janela-formulario-da-taxa");
    await expect(form.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/valores-a-receber (cadastrar a taxa)", 7);
    await semEstouroDeLargura(page);
  });

  test("movimento dos sócios (E30 PR 9b): lançar (pela conta e pela conta a pagar) e estornar", async ({ page }) => {
    // Uma conta do financeiro e contas a pagar fictícias para o formulário ter o que escolher.
    lerDados("socios-dados.ts");
    await page.context().clearCookies();
    await entrar(page, "gerente.geral", true);
    await page.goto("/financeiro/socios");
    await page.getByRole("button", { name: "Lançar movimento" }).filter({ visible: true }).click();
    const form = page.getByTestId("janela-lancar-movimento");
    await expect(form.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await form.getByTestId("campo-tipo").selectOption("aporte");
    await conferirAjuda(page, "/financeiro/socios (lançar pela conta)", 8);
    await form.getByTestId("caminho-pagar").check();
    await conferirAjuda(page, "/financeiro/socios (lançar pela conta a pagar)", 8);
    await semEstouroDeLargura(page);
    await form.getByTestId("caminho-conta").check();
    await form.getByTestId("campo-socio").selectOption({ index: 1 });
    await form.getByTestId("campo-conta").selectOption({ index: 1 });
    await form.getByTestId("campo-valor").fill("12,34");
    await form.getByTestId("campo-descricao").fill(`Aporte da ajuda ${SUFIXO}`);
    await form.getByTestId("salvar-movimento").click();
    const gaveta = page.getByTestId("janela-movimento");
    await gaveta.getByTestId("estornar-movimento").click();
    await expect(gaveta.getByTestId("form-estornar-movimento").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/socios (estornar)", 1);
    await semEstouroDeLargura(page);
  });

  test("conciliação do extrato (E30 PR 15): a conta, importar, o modelo do CSV, conciliar à mão, desfazer e estornar a importação", async ({ page }) => {
    // Contas de banco, extratos e pagamentos fictícios (conciliacao-dados.ts).
    const c = lerDados<{ contas: Record<"A" | "B" | "C" | "D", { id: number }>; linhas: { L4: number }; importacoes: { B: number } }>("conciliacao-dados.ts");
    await page.context().clearCookies();
    await entrar(page, "financeiro");
    await page.goto(`/financeiro/conciliacao?conta=${c.contas.A.id}`);
    await expect(page.getByTestId("numero-sem-par")).toBeVisible();
    await conferirAjuda(page, "/financeiro/conciliacao (a conta)", 1);
    await semEstouroDeLargura(page);
    // Importar e o modelo de colunas do CSV.
    await page.getByRole("button", { name: "Importar extrato" }).filter({ visible: true }).first().click();
    const importar = page.getByTestId("janela-importar");
    await expect(importar.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/conciliacao (importar)", 2);
    await semEstouroDeLargura(page);
    await importar.getByTestId("abrir-cadastrar-modelo").click();
    const modelo = page.getByTestId("janela-modelo");
    await expect(modelo.getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/conciliacao (modelo do CSV)", 11);
    await semEstouroDeLargura(page);
    await modelo.getByRole("button", { name: "Cancelar" }).click();
    // Conciliar à mão (o depósito do cofre pede a observação) e desfazer.
    await page.getByTestId(`linha-${c.linhas.L4}`).getByRole("button").click();
    const linha = page.getByTestId("janela-linha");
    await linha.getByTestId("escolher-a-mao").click();
    await linha.getByTestId("campo-tipo-do-par").selectOption("deposito_cofre");
    await conferirAjuda(page, "/financeiro/conciliacao (conciliar à mão)", 2);
    await semEstouroDeLargura(page);
    await linha.getByTestId("campo-observacao").fill("Dinheiro do cofre do teste da ajuda");
    await linha.getByTestId("conciliar").click();
    await linha.getByTestId("desfazer").click();
    await expect(linha.getByTestId("form-desfazer").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/conciliacao (desfazer)", 1);
    await linha.getByRole("button", { name: "Voltar" }).click();
    await linha.getByRole("button", { name: "Fechar" }).first().click();
    // Estornar uma importação (a da conta B, sem linha conciliada).
    await page.goto(`/financeiro/conciliacao?conta=${c.contas.B.id}&aba=extratos`);
    await page.getByTestId(`abrir-importacao-${c.importacoes.B}`).click();
    const imp = page.getByTestId("janela-importacao");
    await imp.getByTestId("estornar-importacao").click();
    await expect(imp.getByTestId("form-estornar-importacao").getByRole("button", { name: /todos os exemplos/ })).toBeVisible();
    await conferirAjuda(page, "/financeiro/conciliacao (estornar a importação)", 1);
    await semEstouroDeLargura(page);
    // As conciliações destes dados saem do caminho (a limpeza das contas a pagar estorna os pagamentos em aberto; D136).
    rodarDados("conciliacao-dados.ts", ["limpar", ...Object.values(c.contas).map((x) => String(x.id))]);
  });
});

test("sem armazenamento no aparelho, a ajuda funciona (só não lembra a escolha)", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("armazenamento bloqueado");
      },
    });
  });
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Mostrar todos os exemplos" }).click();
  await expect(page.getByRole("button", { name: "Esconder todos os exemplos" })).toBeVisible();
  await expect(page.locator("p.ajuda__exemplo:visible")).toHaveCount(2);
  await conferirAjuda(page, "entrar sem armazenamento", 2);
});

test.afterAll(() => {
  console.log(`Campos com ajuda conferidos: ${totalDeCampos}`);
});
