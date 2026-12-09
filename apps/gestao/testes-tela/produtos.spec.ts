import { expect, test, type Page } from "@playwright/test";
import {
  abrirLojaParaOTeste,
  avisoNaTela,
  entrar,
  janelaNoCentro,
  janelaSemEstouro,
  semEstouroDeLargura,
  voltarHorarioDaLoja,
} from "./ajudas";

// Produtos (E07 parte 2, decisão 0018) na LISTA PADRÃO (decisão 0042, parte 4): novo produto com preço em
// reais, produto sem tipo (sem tempo), posição na categoria com a prévia, editar o preço, o "Vende" (o mesmo
// desativar de antes) com "Desfazer", o supervisor só lendo (sem custo nem margem), visões com contagem,
// ordenação, colunas, seleção em massa com Desfazer, teclado, estados e celular. Só dados fictícios.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });
// A situação de venda depende do horário: a loja fica aberta o dia todo só durante o teste.
test.beforeAll(() => abrirLojaParaOTeste());
test.afterAll(() => voltarHorarioDaLoja());

const SUFIXO = Math.random().toString(36).slice(2, 7);
const BURGER = `Burger tela ${SUFIXO}`;
const SUCO = `Suco tela ${SUFIXO}`;

/** Quantos produtos com esse nome o servidor tem (para conferir que nada foi gravado). */
async function quantosComNome(page: Page, nome: string) {
  const r = await page.request.get("/api/cadastros/produtos");
  expect(r.ok()).toBe(true);
  return ((await r.json()) as { nome: string }[]).filter((p) => p.nome === nome).length;
}

const tabela = (page: Page) => page.getByRole("table", { name: "Produtos" });
/** Nomes das linhas da tabela, na ordem em que aparecem. */
const nomesNaTabela = (page: Page) => tabela(page).locator("tbody tr .prod-celula__nome").allTextContents();
/** Só os ligados ("Vende" ligado), na ordem: os desligados vêm depois, como no cardápio. */
const nomesLigados = (page: Page) =>
  tabela(page)
    .locator("tbody tr")
    .filter({ has: page.locator('[role=switch][aria-checked="true"]') })
    .locator(".prod-celula__nome")
    .allTextContents();

async function filtrar(page: Page, chip: string, opcao: string) {
  await page.locator(".lp-barra").getByRole("button", { name: new RegExp(`^${chip}`) }).click();
  await page.getByRole("menuitemradio", { name: opcao, exact: true }).click();
}

async function listaPronta(page: Page) {
  await expect(page.getByTestId("produto-X-Salada")).toBeVisible();
}

test("gerente cria, edita o preço, desliga o Vende e desfaz; a posição na categoria vale", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros/produtos");
  await expect(page.getByRole("heading", { name: "Produtos", level: 1 })).toBeAttached();
  await listaPronta(page);
  const xSalada = page.getByTestId("produto-X-Salada");
  await expect(xSalada.getByTestId("preco-do-produto")).toHaveText("R$ 25,90");

  // Setor começa escondido; "Colunas" liga e ele mostra o tipo de produção e o tempo.
  await expect(page.getByRole("columnheader", { name: /Setor/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Colunas" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Setor" }).click();
  await page.keyboard.press("Escape");
  await expect(xSalada.getByTestId("producao-do-produto")).toContainText("Hambúrgueres (Cozinha)");
  await expect(xSalada.getByTestId("producao-do-produto")).toContainText("12 min");
  await expect(page.getByTestId("produto-Refrigerante lata").getByTestId("producao-do-produto")).toHaveText("Não passa pela produção");

  // Só os hambúrgueres, na ordem do cardápio (outros testes podem ter posto produtos no fim da categoria).
  await filtrar(page, "Categoria", "Hambúrgueres");
  await expect.poll(async () => (await nomesNaTabela(page)).slice(0, 2)).toEqual(["X-Salada", "X-Bacon"]);

  // Novo produto: a gaveta abre; o "Novo produto" deixa de ser o botão forte (o forte é o Salvar).
  const novo = page.getByRole("button", { name: "Novo produto" });
  await expect(novo).toHaveClass(/erp-botao--primario/);
  await novo.click();
  const janela = page.getByRole("dialog", { name: "Novo produto" });
  await janelaNoCentro(page, janela);
  await expect(novo).toHaveClass(/erp-botao--secundario/);
  await expect(janela.getByRole("tab", { name: "Dados" })).toHaveAttribute("aria-selected", "true");
  for (const aba of ["Preço por canal", "Ficha técnica", "Foto", "Fiscal"]) await expect(janela.getByRole("tab", { name: aba })).toBeVisible();
  // A ajuda fica recolhida no "?" (a explicação existe e abre ao tocar).
  const explicacao = janela.getByText("Aparece no site. Uma frase curta sobre o produto, até 300 letras.");
  await expect(explicacao).toBeHidden();
  await janela.getByRole("button", { name: "Ajuda de Descrição (opcional)" }).click();
  await expect(explicacao).toBeVisible();
  await expect(janela.getByTestId("posicao-na-lista")).toHaveCount(0);
  await janela.getByLabel("Nome").fill(BURGER);
  await janela.getByLabel("Categoria", { exact: true }).selectOption({ label: "Hambúrgueres" });
  const previa = janela.getByRole("list", { name: "Como a lista vai ficar:" });
  await expect(previa).toContainText("X-Salada");
  await expect(previa).toContainText("X-Bacon");
  await expect(janela.getByLabel("Posição na categoria").locator("option:checked")).toContainText("(no fim)");
  await expect(previa.locator("li").last()).toContainText(`${BURGER} ← este`);
  await janela.getByLabel("Posição na categoria").selectOption({ index: 0 });
  await expect(previa.locator("li").first()).toContainText(`${BURGER} ← este`);

  // Trocar a categoria troca a lista da posição e volta para "no fim".
  await janela.getByLabel("Categoria", { exact: true }).selectOption({ label: "Porções" });
  await expect(previa).toContainText("Porção de batata frita");
  await expect(previa).not.toContainText("X-Salada");
  await expect(janela.getByLabel("Posição na categoria").locator("option:checked")).toContainText("(no fim)");
  await janela.getByLabel("Categoria", { exact: true }).selectOption({ label: "Hambúrgueres" });
  await expect(previa).toContainText("X-Salada");
  await janela.getByLabel("Posição na categoria").selectOption({ index: 0 });
  await expect(previa.locator("li").first()).toContainText(`${BURGER} ← este`);

  // O tempo de preparo só aparece quando o produto passa pela produção.
  const tempo = janela.getByLabel("Tempo de preparo (minutos)");
  await expect(tempo).toHaveCount(0);
  await janela.getByLabel("Passa pela produção?").selectOption({ label: "Hambúrgueres (Cozinha)" });
  await expect(tempo).toBeVisible();
  await janela.getByLabel("Passa pela produção?").selectOption({ label: "Não passa pela produção (ex.: bebida da geladeira)" });
  await expect(tempo).toHaveCount(0);
  await janela.getByLabel("Passa pela produção?").selectOption({ label: "Hambúrgueres (Cozinha)" });
  await tempo.fill("10");
  await janela.getByLabel("Descrição (opcional)").fill("Lanche inventado para o teste.");

  // Preço inválido (na outra aba): a gaveta leva até ela, explica e nada é gravado.
  const precoAba = janela.getByRole("tab", { name: "Preço por canal" });
  await precoAba.click();
  await janela.getByLabel("Preço (R$)").fill("25,9a");
  await janela.getByRole("tab", { name: "Dados" }).click();
  await janela.getByRole("button", { name: "Criar produto" }).click();
  await expect(avisoNaTela(page)).toHaveText("Preço inválido. Escreva em reais, com vírgula nos centavos, por exemplo 12,50.");
  await expect(precoAba).toHaveAttribute("aria-selected", "true");
  await expect(janela.getByLabel("Preço (R$)")).toBeVisible();
  expect(await quantosComNome(page, BURGER)).toBe(0);
  await janela.getByLabel("Preço (R$)").fill("0");
  await janela.getByRole("button", { name: "Criar produto" }).click();
  await expect(avisoNaTela(page)).toHaveText("O preço precisa ser de R$ 0,01 até R$ 9.999,99.");
  expect(await quantosComNome(page, BURGER)).toBe(0);

  await janela.getByLabel("Preço (R$)").fill("25,90");
  await janelaSemEstouro(page);
  await janela.getByRole("button", { name: "Criar produto" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Produto ${BURGER} criado.`);
  const linha = page.getByTestId(`produto-${BURGER}`);
  await expect(linha.getByTestId("preco-do-produto")).toHaveText("R$ 25,90");
  await expect(linha.getByTestId("producao-do-produto")).toContainText("Hambúrgueres (Cozinha)");
  await expect(linha.getByTestId("producao-do-produto")).toContainText("10 min");
  // 1º na categoria: na ordem do cardápio, antes do X-Salada.
  await expect.poll(async () => (await nomesNaTabela(page)).slice(0, 3)).toEqual([BURGER, "X-Salada", "X-Bacon"]);

  // Nome igual a um ativo: o servidor recusa e a mensagem aparece.
  await page.getByRole("button", { name: "Novo produto" }).click();
  const repetido = page.getByRole("dialog", { name: "Novo produto" });
  await repetido.getByLabel("Nome").fill("x-salada");
  await repetido.getByLabel("Categoria", { exact: true }).selectOption({ label: "Hambúrgueres" });
  await repetido.getByLabel("Passa pela produção?").selectOption({ label: "Não passa pela produção (ex.: bebida da geladeira)" });
  await repetido.getByRole("tab", { name: "Preço por canal" }).click();
  await repetido.getByLabel("Preço (R$)").fill("10");
  await repetido.getByRole("button", { name: "Criar produto" }).click();
  await expect(avisoNaTela(page)).toHaveText("Já existe um produto ativo com esse nome.");
  await repetido.getByRole("button", { name: "Fechar" }).click();
  await page.getByRole("button", { name: "Descartar" }).click();

  // Produto que não passa pela produção: sem tempo de preparo. Faltou o tipo: a gaveta volta para Dados.
  await page.getByRole("button", { name: "Novo produto" }).click();
  const suco = page.getByRole("dialog", { name: "Novo produto" });
  await suco.getByLabel("Nome").fill(SUCO);
  await suco.getByLabel("Categoria", { exact: true }).selectOption({ label: "Bebidas" });
  await suco.getByRole("tab", { name: "Preço por canal" }).click();
  await suco.getByLabel("Preço (R$)").fill("7,5");
  await suco.getByRole("button", { name: "Criar produto" }).click();
  await expect(avisoNaTela(page)).toHaveText("Escolha se passa pela produção (e em qual tipo) ou que não passa.");
  await expect(suco.getByRole("tab", { name: "Dados" })).toHaveAttribute("aria-selected", "true");
  await suco.getByLabel("Passa pela produção?").selectOption({ label: "Não passa pela produção (ex.: bebida da geladeira)" });
  await expect(suco.getByLabel("Tempo de preparo (minutos)")).toHaveCount(0);
  await suco.getByRole("button", { name: "Criar produto" }).click();
  await expect(suco).toBeHidden();
  await filtrar(page, "Categoria", "Bebidas");
  const linhaSuco = page.getByTestId(`produto-${SUCO}`);
  await expect(linhaSuco.getByTestId("preco-do-produto")).toHaveText("R$ 7,50");
  await expect(linhaSuco.getByTestId("producao-do-produto")).toHaveText("Não passa pela produção");
  expect((await nomesLigados(page)).at(-1)).toBe(SUCO);

  // Editar o preço pela linha: o resto (e o lugar na categoria) fica como está.
  await filtrar(page, "Categoria", "Hambúrgueres");
  await page.getByRole("button", { name: `Editar ${BURGER}` }).click();
  const editar = page.getByRole("dialog", { name: `Editar ${BURGER}` });
  await janelaNoCentro(page, editar);
  await expect(page.getByTestId(`produto-${BURGER}`)).toHaveAttribute("data-aberta", "true");
  await expect(editar.getByLabel("Nome")).toHaveValue(BURGER);
  await expect(editar.getByLabel("Tempo de preparo (minutos)")).toHaveValue("10");
  await expect(editar.getByLabel("Posição na categoria").locator("option:checked")).toContainText("1º: no começo");
  await expect(editar.getByTestId("vende-na-gaveta")).toContainText("À venda no cardápio.");
  await editar.getByRole("tab", { name: "Ficha técnica" }).click();
  await expect(editar.getByTestId("ficha-na-gaveta")).toContainText("ainda não tem ficha técnica");
  await editar.getByRole("tab", { name: "Preço por canal" }).click();
  await expect(editar.getByLabel("Preço (R$)")).toHaveValue("25,90");
  await editar.getByLabel("Preço (R$)").fill("27,00");
  await editar.getByRole("button", { name: "Salvar alteração" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Produto ${BURGER} salvo.`);
  await expect(linha.getByTestId("preco-do-produto")).toHaveText("R$ 27,00");
  await expect.poll(async () => (await nomesNaTabela(page)).slice(0, 3)).toEqual([BURGER, "X-Salada", "X-Bacon"]);
  await expect(linha.getByTestId("producao-do-produto")).toContainText("10 min");

  // "Vende" desligado (o mesmo desativar de antes) com Desfazer: nada se apaga, o preço fica.
  const vende = page.getByRole("switch", { name: `Vende ${BURGER}` });
  await expect(vende).toHaveAttribute("aria-checked", "true");
  await vende.click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Produto ${BURGER} desativado.`);
  await expect(vende).toHaveAttribute("aria-checked", "false");
  await expect(linha.getByTestId("situacao-do-produto")).toHaveText("Não vende");
  await expect(linha.getByTestId("preco-do-produto")).toHaveText("R$ 27,00");
  await page.getByRole("tab", { name: /^Fora de venda/ }).click();
  await expect(linha).toBeVisible();
  await page.getByRole("tab", { name: /^Todos/ }).click();
  await page.getByTestId("aviso-rapido").getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Pronto: ${BURGER} voltou.`);
  await expect(vende).toHaveAttribute("aria-checked", "true");
  await expect(linha.getByTestId("situacao-do-produto")).toHaveText("À venda");

  // Desligar de novo e religar pelo interruptor.
  await vende.click();
  await expect(vende).toHaveAttribute("aria-checked", "false");
  await vende.click();
  await expect(page.getByTestId("aviso-rapido")).toContainText(`Produto ${BURGER} reativado.`);
  await expect(vende).toHaveAttribute("aria-checked", "true");
  await semEstouroDeLargura(page);
});

test("supervisor vê os produtos só para ler, sem custo nem margem", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/cadastros/produtos");
  await expect(page.getByTestId(`produto-${BURGER}`).getByTestId("preco-do-produto")).toHaveText("R$ 27,00");
  await expect(page.getByRole("button", { name: "Novo produto" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Editar ${BURGER}` })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: `Vende ${BURGER}` })).toBeDisabled();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  // Custo e margem: nem a coluna, nem a visão, nem o dado na resposta do servidor.
  await expect(page.getByRole("columnheader", { name: /Custo|Margem/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /^Margem baixa/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Colunas" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /Custo|Margem/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const lista = await page.request.get("/api/cadastros/produtos/lista");
  expect(lista.ok()).toBe(true);
  expect(await lista.text()).not.toMatch(/"custo"|custoCentavos|custoPb|limiteCustoPb/);
  // O servidor recusa mesmo se alguém mandar direto.
  const r = await page.request.post("/api/cadastros/produtos", { data: { nome: "Proibido tela", categoriaId: 1, precoCentavos: 100 } });
  expect(r.status()).toBe(403);
  const m = await page.request.post("/api/cadastros/produtos/em-massa", { data: { acao: "tirar_de_venda", ids: [1] } });
  expect(m.status()).toBe(403);
});

test("lista padrão: visões com contagem, ordem, colunas guardadas, seleção em massa com Desfazer e teclado", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await entrar(page, "gerente");
  await page.goto("/cadastros/produtos");
  await listaPronta(page);

  // Visões: as cinco abas (o gerente vê custo), com o número; À venda + Fora de venda = Todos.
  const contagem = async (nome: string) => Number(await page.getByRole("tab", { name: new RegExp(`^${nome}`) }).locator(".lp-contagem").textContent());
  for (const v of ["Todos", "À venda", "Fora de venda", "Sem ficha técnica", "Margem baixa"]) await expect(page.getByRole("tab", { name: new RegExp(`^${v}`) })).toBeVisible();
  expect((await contagem("À venda")) + (await contagem("Fora de venda"))).toBe(await contagem("Todos"));
  await expect(page.getByRole("columnheader", { name: /Custo/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Margem/ })).toBeVisible();
  // As setas andam pelas abas.
  await page.getByRole("tab", { name: /^Todos/ }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: /^À venda/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: /^À venda/ })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: /^Todos/ })).toHaveAttribute("aria-selected", "true");

  // Ordem por preço: crescente, decrescente e de volta à do cardápio.
  await filtrar(page, "Categoria", "Bebidas");
  const cabecalho = page.getByRole("columnheader", { name: /Preço/ });
  const precos = async () =>
    (await tabela(page).getByTestId("preco-do-produto").allTextContents()).map((t) => Number(t.replace(/[^\d,]/g, "").replace(",", ".")));
  await cabecalho.getByRole("button").click();
  await expect(cabecalho).toHaveAttribute("aria-sort", "ascending");
  const subindo = await precos();
  expect(subindo).toEqual([...subindo].sort((a, b) => a - b));
  await cabecalho.getByRole("button").click();
  await expect(cabecalho).toHaveAttribute("aria-sort", "descending");
  const descendo = await precos();
  expect(descendo).toEqual([...descendo].sort((a, b) => b - a));
  await cabecalho.getByRole("button").click();
  await expect(cabecalho).toHaveAttribute("aria-sort", "none");

  // Colunas: esconder a Categoria fica guardado (por pessoa, neste aparelho).
  await page.getByRole("button", { name: "Colunas" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /Produto/ })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("menuitemcheckbox", { name: "Categoria" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: /Categoria/ })).toHaveCount(0);
  await page.reload();
  await listaPronta(page);
  await expect(page.getByRole("columnheader", { name: /Categoria/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Colunas" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Categoria" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: /Categoria/ })).toBeVisible();

  // Seleção em massa: as bebidas; tira de venda e desfaz (os ligados voltam, na mesma ordem; os que já estavam
  // desligados ficam como estavam).
  await filtrar(page, "Categoria", "Bebidas");
  const ordemAntes = await nomesNaTabela(page);
  const ligadosAntes = await nomesLigados(page);
  expect(ligadosAntes.length).toBeGreaterThanOrEqual(2);
  await page.getByRole("checkbox", { name: "Selecionar todos desta página" }).click();
  const barra = page.getByTestId("barra-de-selecao");
  await expect(barra).toContainText(`${ordemAntes.length} selecionados:`);
  await barra.getByRole("button", { name: "Tirar de venda" }).click();
  await expect(barra).toContainText(`${ligadosAntes.length} produtos tirados de venda.`);
  for (const nome of ordemAntes) await expect(page.getByRole("switch", { name: `Vende ${nome}` })).toHaveAttribute("aria-checked", "false");
  await barra.getByRole("button", { name: "Desfazer" }).click();
  await expect(barra).toContainText(`Desfeito: ${ligadosAntes.length} produtos voltaram como estavam.`);
  await expect.poll(() => nomesLigados(page)).toEqual(ligadosAntes);
  expect(await nomesNaTabela(page)).toEqual(ordemAntes);
  await expect(barra.getByRole("button", { name: "Desfazer" })).toHaveCount(0);

  // Mudar a categoria de um e desfazer (pela busca, para ele continuar à vista na categoria nova).
  await filtrar(page, "Categoria", "Todas as categorias");
  const busca = page.getByRole("searchbox", { name: "Buscar produto" });
  await busca.fill(SUCO);
  await page.getByRole("checkbox", { name: `Selecionar ${SUCO}` }).click();
  await expect(barra).toContainText("1 selecionado:");
  await barra.getByRole("button", { name: "Mudar categoria" }).click();
  await page.getByRole("menuitemradio", { name: "Salgados", exact: true }).click();
  await expect(barra).toContainText("1 produto mudou de categoria.");
  await expect(page.getByTestId(`produto-${SUCO}`)).toContainText("Salgados");
  await barra.getByRole("button", { name: "Desfazer" }).click();
  await expect(barra).toContainText("Desfeito: 1 produto voltou como estava.");
  await expect(page.getByTestId(`produto-${SUCO}`)).toContainText("Bebidas");
  await busca.fill("");
  await filtrar(page, "Categoria", "Bebidas");
  await expect.poll(() => nomesNaTabela(page)).toEqual(ordemAntes);

  // Teclado: o nome da linha abre a gaveta com Enter; as setas trocam a aba; Esc fecha e o foco volta.
  const nome = page.getByRole("button", { name: `Editar ${SUCO}` });
  await nome.focus();
  await page.keyboard.press("Enter");
  const gaveta = page.getByRole("dialog", { name: `Editar ${SUCO}` });
  await expect(gaveta.getByRole("tab", { name: "Dados" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(gaveta.getByRole("tab", { name: "Preço por canal" })).toHaveAttribute("aria-selected", "true");
  await expect(gaveta.getByLabel("Preço (R$)")).toBeVisible();
  await page.keyboard.press("End");
  // A última aba é a Fiscal (E20, decisão 0048).
  await expect(gaveta.getByRole("tab", { name: "Fiscal" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(gaveta).toBeHidden();
  await expect(nome).toBeFocused();
  // Clicar na linha (fora dos botões) também abre.
  await page.getByTestId(`produto-${SUCO}`).locator("td[data-coluna=preco]").click();
  await expect(gaveta).toBeVisible();
  await page.keyboard.press("Escape");
  await semEstouroDeLargura(page);
});

test("filtro por categoria e busca sem acento; vazio com Limpar filtros", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/cadastros/produtos");
  await listaPronta(page);
  const busca = page.getByRole("searchbox", { name: "Buscar produto" });
  await busca.fill("pao");
  await expect(page.getByTestId("produto-Pão de queijo")).toBeVisible();
  await expect(page.getByTestId("produto-Café expresso")).toHaveCount(0);
  await expect(page.getByTestId("produto-Refrigerante lata")).toHaveCount(0);
  await busca.fill("zzz nada");
  await expect(page.getByTestId("lista-vazia")).toContainText('Nenhum produto com "zzz nada".');
  await page.getByTestId("lista-vazia").getByRole("button", { name: "Limpar filtros" }).click();
  await expect(busca).toHaveValue("");
  await expect(page.getByTestId("produto-Café expresso")).toBeVisible();

  // Chip de uma categoria: só ela aparece (o chip mostra o que está escolhido).
  await filtrar(page, "Categoria", "Bebidas");
  await expect(page.getByRole("button", { name: "Categoria: Bebidas" })).toBeVisible();
  const categorias = await tabela(page).locator("td[data-coluna=categoria]").allTextContents();
  expect(new Set(categorias)).toEqual(new Set(["Bebidas"]));
  await filtrar(page, "Categoria", "Todas as categorias");
  await expect(page.getByTestId("produto-Café expresso")).toBeVisible();
});

test("estados: carregando e erro com Tentar de novo", async ({ page }) => {
  await entrar(page, "gerente");
  let falhar = true;
  await page.route("**/api/cadastros/produtos/lista", async (rota) => {
    if (falhar) return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao carregar." }) });
    await new Promise((r) => setTimeout(r, 600));
    return rota.continue();
  });
  await page.goto("/cadastros/produtos");
  await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao carregar.");
  falhar = false;
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await listaPronta(page);
  await page.unroute("**/api/cadastros/produtos/lista");
  // Carregando: aparece enquanto a lista não chega.
  await page.route("**/api/cadastros/produtos/lista", async (rota) => {
    await new Promise((r) => setTimeout(r, 1500));
    return rota.continue();
  });
  await page.goto("/cadastros/produtos");
  await expect(page.getByTestId("lista-carregando")).toBeVisible();
  await listaPronta(page);
});

test("celular (390 px): cartões, abas que rolam, busca no topo, + que não cobre o último e a folha de baixo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  await page.goto("/cadastros/produtos");
  const cartoes = page.getByRole("list", { name: "Produtos" });
  await expect(cartoes.getByTestId("produto-X-Salada")).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("searchbox", { name: "Buscar produto" })).toBeVisible();
  // As abas das visões rolam para o lado (não quebram a tela).
  const abas = page.getByRole("tablist", { name: "Visões dos produtos" });
  expect(await abas.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  await semEstouroDeLargura(page);

  // O "+" flutuante abre o novo; no fim da lista ele não cobre o interruptor do último cartão.
  const mais = page.getByRole("button", { name: "Novo produto" });
  await expect(mais).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const ultimo = cartoes.getByRole("switch").last();
  await ultimo.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const a = (await ultimo.boundingBox())!;
  const b = (await mais.boundingBox())!;
  const cobre = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  expect(cobre, "o + cobre o interruptor do último cartão").toBe(false);

  // Tocar no cartão abre a folha de baixo, com as abas.
  await cartoes.getByRole("button", { name: "Editar X-Salada" }).click();
  const folha = page.getByRole("dialog", { name: "Editar X-Salada" });
  await expect(folha).toBeVisible();
  await expect(folha.getByRole("tab", { name: "Preço por canal" })).toBeVisible();
  await expect
    .poll(async () => {
      const c = (await folha.boundingBox())!;
      return [Math.round(c.y + c.height), c.y > 20];
    })
    .toEqual([844, true]);
  await janelaSemEstouro(page);
  await page.keyboard.press("Escape");
  await expect(folha).toBeHidden();

  await mais.click();
  const janela = page.getByRole("dialog", { name: "Novo produto" });
  await janela.getByLabel("Categoria", { exact: true }).selectOption({ label: "Hambúrgueres" });
  await janela.getByLabel("Passa pela produção?").selectOption({ label: "Hambúrgueres (Cozinha)" });
  await janelaSemEstouro(page);
});
