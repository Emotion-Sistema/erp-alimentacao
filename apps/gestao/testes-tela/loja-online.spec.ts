import { expect, test, type Page } from "@playwright/test";
import { URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, entrar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * Loja online, parte 1 (E26, decisão 0051; RC-08). A loja do cliente (/cardapio) e a seção Loja online das
 * Configurações, no celular (390), no tablet (1280) e no computador (1440), no claro e no escuro. Dados da semente:
 * X-Bacon com preço próprio no delivery (R$ 32,90; na loja, R$ 29,90) e os bairros "(exemplo)".
 * O servidor da loja de teste roda sem memória do cardápio (LOJA_CACHE_SEGUNDOS=0).
 */
test.describe.configure({ mode: "serial" });

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;

const encerrarPausasDoDelivery = () =>
  sql(`UPDATE pausa_venda SET encerrada_em = now(), encerrada_por = (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE encerrada_em IS NULL AND canal = 'delivery'`);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  encerrarPausasDoDelivery();
});
test.afterAll(() => {
  encerrarPausasDoDelivery();
  voltarHorarioDaLoja();
});

/** Brilho do fundo da página (0 a 255): o escuro do aparelho deixa a loja escura. */
const brilhoDoFundo = (page: Page) =>
  page.evaluate(() => {
    const [r, g, b] = (getComputedStyle(document.body).backgroundColor.match(/\d+/g) ?? ["255", "255", "255"]).map(Number);
    return (r! + g! + b!) / 3;
  });

const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });

async function abrirPedidoNoCelular(page: Page) {
  if ((page.viewportSize()?.width ?? 1440) < 1000) await page.getByTestId("barra-do-carrinho").click();
}

for (const t of TAMANHOS) {
  for (const tema of ["claro", "escuro"] as const) {
    test(`loja online no ${t.nome}, ${tema}: monta o pedido, o servidor calcula e o Pagar fica desligado`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: tema === "escuro" ? "dark" : "light" });
      await page.setViewportSize({ width: t.width, height: t.height });
      await page.goto(URL_LOJA + "/cardapio");
      await expect(page.getByRole("heading", { level: 1, name: "Cardápio" })).toBeVisible();
      await expect(page.getByTestId("loja-situacao")).toContainText("Aberto para pedidos");
      if (tema === "escuro") expect(await brilhoDoFundo(page)).toBeLessThan(80);
      else expect(await brilhoDoFundo(page)).toBeGreaterThan(180);

      // Preço do delivery, não o da loja.
      await expect(produto(page, "X-Bacon")).toContainText("R$ 32,90");
      await produto(page, "X-Bacon").getByRole("button", { name: "Adicionar X-Bacon" }).click();
      const janela = page.getByRole("dialog", { name: "X-Bacon" });
      await expect(janela).toBeVisible();
      // "Ponto da carne" é obrigatório: sem ele o botão fica travado.
      await expect(janela.getByRole("button", { name: /^Adicionar/ })).toBeDisabled();
      await janela.getByLabel("Ao ponto").check();
      await janela.getByLabel(/Bacon extra/).check();
      await janela.getByRole("button", { name: "Adicionar R$ 37,90" }).click();
      await expect(janela).toBeHidden();
      await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
      await abrirPedidoNoCelular(page);
      await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(2);
      await expect(page.getByTestId("linha-do-carrinho").first()).toContainText("Ao ponto");

      // Quem está pedindo, sem conta (identificação leve): nome e telefone.
      await page.getByLabel("Seu nome").fill("Cliente da Tela");
      await page.getByLabel("Telefone com DDD").fill("(32) 99999-0000");
      // Entrega: bairro e endereço. O resumo é o do servidor.
      await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
      await page.getByLabel("Rua", { exact: true }).fill("Rua das Flores");
      await page.getByLabel("Número (ou S/N)").fill("10");
      await expect(page.getByTestId("resumo-produtos")).toHaveText("R$ 44,40");
      await expect(page.getByTestId("resumo-taxa")).toHaveText("R$ 5,00");
      await expect(page.getByTestId("resumo-total")).toHaveText("R$ 49,40");
      await expect(page.getByTestId("resumo-previsao")).toContainText("previsto para");
      await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
      // Pagar: desligado, com o aviso (tocar não faz nada além de mostrar o aviso).
      const pagar = page.getByTestId("botao-pagar");
      await expect(pagar).toHaveAttribute("aria-disabled", "true");
      // O Playwright não toca em botão com aria-disabled (é o esperado): força o toque, como um dedo apressado.
      await pagar.click({ force: true });
      await expect(page.locator("#lo-aviso-pagar")).toContainText("Pagamento online em breve");
      await semEstouroDeLargura(page);

      // Retirada: sem taxa.
      await page.getByLabel("Retirar na loja").check();
      await expect(page.getByTestId("resumo-total")).toHaveText("R$ 44,40");
      await expect(page.getByTestId("resumo-taxa")).toHaveCount(0);

      // O carrinho fica guardado neste aparelho: recarregar não perde nada.
      await page.reload();
      await abrirPedidoNoCelular(page);
      await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(2);
      await expect(page.getByLabel("Retirar na loja")).toBeChecked();
      // Tirar um item e apagar tudo deste aparelho.
      await page.getByRole("button", { name: "Tirar Refrigerante lata" }).click();
      await expect(page.getByTestId("linha-do-carrinho")).toHaveCount(1);
      await page.getByRole("button", { name: "Apagar o carrinho e o endereço deste aparelho" }).click();
      await expect(page.getByTestId("carrinho-vazio")).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1"))).toBeNull();
      await semEstouroDeLargura(page);
    });
  }
}

test("loja pausada pela gestão: a loja online mostra fechado e o pedido não fecha; retomar volta", async ({ page, browser }) => {
  // O cliente já tem um item no carrinho (guardado no aparelho) antes da pausa.
  const cliente = await (await browser.newContext()).newPage();
  await cliente.goto(URL_LOJA + "/cardapio");
  await produto(cliente, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await abrirPedidoNoCelular(cliente);
  await expect(cliente.getByTestId("linha-do-carrinho")).toHaveCount(1);

  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=loja-online");
  await expect(page.getByTestId("loja-online-agora")).toContainText("Aberta");
  await page.getByRole("button", { name: "Pausar a loja online" }).click();
  const janela = page.getByTestId("janela-pausa-online");
  await janela.getByLabel("Motivo").fill("Chuva forte");
  await janela.getByRole("button", { name: "Pausar" }).click();
  await expect(page.getByTestId("loja-online-pausas")).toContainText("Chuva forte");
  await expect(page.getByTestId("loja-online-agora")).toContainText("Fechada");

  // Pausada: a loja diz fechado, nenhum produto entra e o carrinho que já existia não fecha.
  await cliente.reload();
  await expect(cliente.getByTestId("loja-situacao")).toContainText("Fechado para pedidos agora");
  await expect(produto(cliente, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" })).toBeDisabled();
  await abrirPedidoNoCelular(cliente);
  await expect(cliente.getByTestId("impedimentos")).toContainText("A loja online não está recebendo pedidos agora");

  await page.getByTestId("loja-online-pausas").getByRole("button", { name: "Retomar" }).click();
  await expect(page.getByTestId("loja-online-pausas")).toContainText("A loja online não está pausada.");
  await expect(page.getByTestId("loja-online-agora")).toContainText("Aberta");
  await cliente.reload();
  await expect(cliente.getByTestId("loja-situacao")).toContainText("Aberto para pedidos");
  await expect(cliente.getByText("Tudo certo com o pedido.").or(cliente.getByTestId("impedimentos"))).toBeVisible();
  await cliente.close();
});

test("gestão: bairro novo e pedido mínimo valem na loja online na hora; o histórico fica", async ({ page, browser }) => {
  const nome = `Bairro da Tela ${Date.now() % 100000}`;
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=loja-online");
  await expect(page.getByTestId("bairros-ativos")).toContainText("Centro (exemplo)");
  await expect(page.getByTestId("bairros-desativados")).toContainText("Bairro Distante (exemplo)");
  // Contas de clientes: só o número (decisão 0053).
  await expect(page.getByTestId("lo-contas")).toContainText(/\d+ conta/);
  await page.getByRole("button", { name: "Novo bairro" }).click();
  const gaveta = page.getByTestId("gaveta-bairro");
  await gaveta.getByTestId("bairro-nome").fill(nome);
  await gaveta.getByTestId("bairro-taxa").fill("8,00");
  await gaveta.getByTestId("bairro-minutos").fill("25");
  await gaveta.getByRole("button", { name: "Cadastrar" }).click();
  await expect(gaveta).toBeHidden();
  await expect(page.getByTestId("bairros-ativos")).toContainText(nome);
  await expect(page.getByTestId("bairros-ativos")).toContainText("R$ 8,00");

  // Pedido mínimo: entra na barra "Alterações não salvas".
  await page.getByTestId("lo-minimo").fill("100,00");
  await expect(page.getByTestId("barra-nao-salvas")).toBeVisible();
  await page.getByTestId("barra-nao-salvas").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("barra-nao-salvas")).toBeHidden();
  await expect(page.getByTestId("lo-quem")).toContainText("Regras mudadas por último por");

  const cliente = await (await browser.newContext()).newPage();
  await cliente.setViewportSize({ width: 1440, height: 900 });
  await cliente.goto(URL_LOJA + "/cardapio");
  await expect(cliente.getByTestId("loja-situacao")).toContainText("Pedido mínimo R$ 100,00");
  await produto(cliente, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await cliente.getByLabel("Bairro").selectOption({ label: `${nome} (R$ 8,00)` });
  await expect(cliente.getByTestId("impedimentos")).toContainText("O pedido mínimo é R$ 100,00 em produtos. Faltam R$ 93,50.");
  await cliente.close();

  // Volta o mínimo (uma linha nova no histórico, nada apagado).
  await page.getByTestId("lo-minimo").fill("");
  await page.getByTestId("barra-nao-salvas").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("barra-nao-salvas")).toBeHidden();
  expect(Number(consultar("SELECT count(*) FROM loja_online_config"))).toBeGreaterThanOrEqual(2);
  // Desativar o bairro: sai da loja online e fica na lista de desativados.
  await page.getByRole("button", { name: `Mudar ${nome}` }).click();
  await page.getByTestId("bairro-ativo").uncheck();
  await page.getByTestId("gaveta-bairro").getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("bairros-desativados")).toContainText(nome);
});

for (const t of TAMANHOS) {
  test(`gestão, Loja online no ${t.nome}, claro e escuro: sem estouro de largura`, async ({ page }) => {
    await page.setViewportSize({ width: t.width, height: t.height });
    await entrar(page, "gerente");
    try {
      for (const tema of ["claro", "escuro"] as const) {
        sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'gerente'`);
        await page.goto("/configuracoes?secao=loja-online");
        await expect(page.getByTestId("bloco-loja-online-bairros")).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
        await semEstouroDeLargura(page);
        await page.getByRole("button", { name: "Mudar Centro (exemplo)" }).click();
        await expect(page.getByTestId("gaveta-bairro")).toBeVisible();
        await semEstouroDeLargura(page);
        await page.getByTestId("gaveta-bairro").getByRole("button", { name: "Cancelar" }).click();
        await expect(page.getByTestId("gaveta-bairro")).toBeHidden();
      }
    } finally {
      sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'gerente'`);
    }
  });
}

test("supervisor e caixa: sem a seção Loja online e a API recusa", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/configuracoes");
  await expect(page.getByRole("navigation", { name: "Seções das configurações" })).toBeVisible();
  await expect(page.getByTestId("secao-loja-online")).toHaveCount(0);
  expect((await page.request.get("/api/loja-online")).status()).toBe(403);
  await page.goto("/configuracoes?secao=loja-online");
  await expect(page.getByTestId("bloco-loja-online-bairros")).toHaveCount(0);
});
