import { expect, test, type Browser, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { perguntarDeNovo } from "./perguntar-de-novo";

// Aviso ao atendente, Peguei e Entregue (E15; RC-10 critérios 4 a 6; decisão 0036): "tudo junto" dá um
// aviso com os dois lugares; "pode trazer" dá um por área; sem Peguei o aviso sobe para os outros;
// Entregue na mesa aparece na comanda; Entregue da rodada inteira não deixa aviso depois.

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
  // Sem Elevador na unidade: a cozinha conta quando fica pronta (com Elevador, o teste da E14 cobre).
  sql(`UPDATE estacao SET revogada_em = now(), revogada_por = (SELECT id FROM usuario WHERE login = 'gerente') WHERE revogada_em IS NULL`);
  sql(`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'estacao_revogada' WHERE saiu_em IS NULL`);
  // Um segundo atendente fictício (a semente tem um por cargo), com a mesma senha de teste.
  sql(`INSERT INTO usuario (nome, login, senha_hash) SELECT 'Teste atendente dois', 'atendente.dois', senha_hash FROM usuario
       WHERE login = 'atendente' AND NOT EXISTS (SELECT 1 FROM usuario WHERE login = 'atendente.dois')`);
  sql(`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id)
       SELECT (SELECT id FROM usuario WHERE login = 'atendente.dois'), 'atendente', p.unidade_id FROM usuario_perfil p JOIN usuario u ON u.id = p.usuario_id
       WHERE u.login = 'atendente' AND NOT EXISTS (SELECT 1 FROM usuario_perfil x JOIN usuario y ON y.id = x.usuario_id WHERE y.login = 'atendente.dois')`);
});
test.afterAll(() => {
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
});

const sufixo = Date.now().toString(36).slice(-4);

async function digitar(page: Page, codigo: string) {
  const teclado = page.getByRole("dialog");
  for (const d of codigo) await teclado.getByRole("button", { name: d, exact: true }).click();
}

async function novoTablet(browser: Browser, nome: string, pessoa: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await entrar(page, "gerente");
  await page.goto("/estacoes");
  await page.getByLabel("Nome da estação").fill(nome);
  await page.getByRole("button", { name: "Cadastrar ESTE aparelho como estação" }).click();
  await page.waitForURL("**/estacao");
  await page.getByRole("region", { name: "Equipe da cozinha" }).getByRole("button", { name: new RegExp(pessoa) }).click();
  await digitar(page, "2580");
  await expect(page.getByRole("list", { name: "Quem está aqui" }).getByRole("button", { name: `${pessoa}, ativa agora` })).toBeVisible();
  return page;
}

async function lancarXSaladaECafe(page: Page) {
  await page.getByRole("button", { name: /^Escolher X-Salada,/ }).click();
  const janela = page.getByTestId("janela-escolher");
  await janela.getByRole("checkbox", { name: "Bem passado" }).check();
  await janela.getByRole("button", { name: /^Lançar/ }).click();
  await expect(janela).toBeHidden();
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
}

/** Iniciar e Pronto no cartão da mesa e do tipo, no tablet. */
async function ficarPronto(tablet: Page, mesa: number, tipo: "Hambúrgueres" | "Cafeteria") {
  // A mesa pode ter apelido: "Mesa 9 (Mesão)".
  const c = tablet.getByRole("listitem", { name: new RegExp(`^Mesa ${mesa}( \\(.*\\))?, ${tipo}$`) });
  await expect(c).toBeVisible({ timeout: 10_000 });
  await c.getByRole("button", { name: "Iniciar" }).click();
  await c.getByRole("button", { name: "Pronto" }).click();
  await expect(c.locator(".producao-item--pronto")).toBeVisible();
}

let tablet: Page;
let atendente: Page;
let gerente: Page;
let colega: Page;

test("tudo junto: um aviso só quando as duas áreas acabam, com os dois lugares; Peguei e Entregue", async ({ browser }) => {
  tablet = await novoTablet(browser, `Tudo ${sufixo}`, "Teste cozinheira");
  // O atendente no celular.
  atendente = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await entrar(atendente, "atendente");
  await atendente.goto("/atendimento/novo-pedido?mesa=8");
  await lancarXSaladaECafe(atendente);
  const receber = atendente.getByRole("group", { name: "Como o cliente quer receber" });
  await expect(receber.getByRole("button", { name: "Tudo junto" })).toHaveAttribute("aria-pressed", "true");
  await semEstouroDeLargura(atendente);
  await atendente.getByTestId("enviar-cozinha").click();
  await expect(atendente.getByRole("status")).toContainText("Enviado para a cozinha");
  await expect(atendente.getByTestId("marcar-entregue")).toBeVisible();

  await ficarPronto(tablet, 8, "Hambúrgueres");
  // Só a cozinha pronta: nada de aviso ainda.
  await perguntarDeNovo(atendente, "/api/retiradas");
  await expect(atendente.getByTestId("faixa-retiradas")).toHaveCount(0);
  await ficarPronto(tablet, 8, "Cafeteria");

  const aviso = atendente.getByTestId("aviso-retirada");
  await expect(aviso).toBeVisible({ timeout: 10_000 });
  await expect(aviso.getByRole("heading")).toHaveText("Pronto: Mesa 8");
  await expect(aviso).toContainText("Buscar em: Cafeteria e Cozinha");
  await expect(aviso).toContainText("X-Salada");
  await expect(aviso).toContainText("Café expresso");
  await expect.poll(() => atendente.evaluate(() => window.__sons ?? [])).toContain("retirada");
  await semEstouroDeLargura(atendente);
  await aviso.getByRole("button", { name: "Peguei" }).click();
  // Peguei: o mesmo aviso vira "a entregar".
  await expect(aviso.getByRole("button", { name: "Entregue" })).toBeVisible();
  await aviso.getByRole("button", { name: "Depois" }).click();
  await expect(atendente.getByTestId("faixa-retiradas").getByRole("button", { name: "Entregar Mesa 8" })).toBeVisible();
  await atendente.getByTestId("faixa-retiradas").getByRole("button", { name: "Entregar Mesa 8" }).click();
  await aviso.getByRole("button", { name: "Entregue" }).click();
  await expect(aviso).toBeHidden();
  await expect(atendente.getByTestId("faixa-retiradas")).toHaveCount(0);
  await atendente.reload();
  await expect(atendente.getByTestId("rodada-entregue")).toContainText("Entregue às");
  // Um aviso só, um Peguei e um Entregue (critério 6).
  const pedido = consultar(`SELECT id FROM pedido WHERE mesa = 'm8' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  expect(consultar(`SELECT string_agg(r.parte || ':' || e.tipo, ',' ORDER BY e.id) FROM retirada r JOIN retirada_evento e ON e.retirada_id = r.id WHERE r.pedido_id = ${pedido}`)).toBe(
    "tudo:peguei,tudo:entregue",
  );
});

test("o que ficar pronto, pode trazer: um aviso por área; sem Peguei, sobe para os outros", async ({ browser }) => {
  gerente = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await entrar(gerente, "gerente");
  await gerente.goto("/");
  colega = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
  await entrar(colega, "atendente.dois");
  await colega.goto("/atendimento");
  await atendente.goto("/atendimento/novo-pedido?mesa=9");
  await lancarXSaladaECafe(atendente);
  await atendente.getByRole("button", { name: "O que ficar pronto, pode trazer" }).click();
  await expect(atendente.getByRole("button", { name: "O que ficar pronto, pode trazer" })).toHaveAttribute("aria-pressed", "true");
  await atendente.getByTestId("enviar-cozinha").click();
  await expect(atendente.getByRole("status")).toContainText("Enviado para a cozinha");

  await ficarPronto(tablet, 9, "Cafeteria");
  const aviso = atendente.getByTestId("aviso-retirada");
  await expect(aviso.getByRole("heading")).toHaveText(/^Pronto: Mesa 9.*, parte da cafeteria$/, { timeout: 10_000 });
  await expect(aviso).toContainText("Buscar em: Cafeteria");
  await expect(aviso).not.toContainText("X-Salada");
  await aviso.getByRole("button", { name: "Depois" }).click();
  await expect(atendente.getByTestId("faixa-retiradas").getByRole("button", { name: /Pronto: Mesa 9/ })).toBeVisible();
  // O colega ainda não recebe (é de quem enviou).
  await perguntarDeNovo(colega, "/api/retiradas");
  await expect(colega.getByTestId("faixa-retiradas")).toHaveCount(0);

  // Passou 1 minuto sem Peguei (o worker grava "subiu"; aqui gravado direto).
  const pedido = consultar(`SELECT id FROM pedido WHERE mesa = 'm9' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  sql(`INSERT INTO retirada_evento (retirada_id, tipo) SELECT id, 'subiu' FROM retirada WHERE pedido_id = ${pedido}`);
  const avisoDoColega = colega.getByTestId("aviso-retirada");
  await expect(avisoDoColega).toBeVisible({ timeout: 10_000 });
  await expect(avisoDoColega).toContainText("Aviso para todos");
  await expect.poll(() => colega.evaluate(() => window.__sons ?? [])).toContain("retirada");
  // O gerente vê o que subiu (para chamar alguém), mas não pega: Peguei e Entregue são de quem atende.
  const chipDoGerente = gerente.getByTestId("faixa-retiradas").getByRole("button", { name: /Pronto: Mesa 9/ });
  await expect(chipDoGerente).toBeVisible({ timeout: 10_000 });
  await chipDoGerente.click();
  await expect(gerente.getByTestId("aviso-retirada").getByRole("button", { name: "Peguei" })).toHaveCount(0);
  await gerente.getByTestId("aviso-retirada").getByRole("button", { name: "Fechar" }).click();
  // O atendente abre o mesmo aviso (a consulta dele fica parada um instante) e o colega pega antes.
  await atendente.getByTestId("faixa-retiradas").getByRole("button", { name: /Pronto: Mesa 9/ }).click();
  await atendente.route("**/api/retiradas", (r) => r.abort());
  await avisoDoColega.getByRole("button", { name: "Peguei" }).click();
  await expect(avisoDoColega.getByRole("button", { name: "Entregue" })).toBeVisible();
  await aviso.getByRole("button", { name: "Peguei" }).click();
  await expect(aviso).toContainText("já pegou");
  await atendente.unroute("**/api/retiradas");
  // Para o atendente, sai da faixa (outra pessoa pegou) e o recado fica à vista.
  await expect(atendente.getByTestId("faixa-retiradas")).toHaveCount(0, { timeout: 10_000 });
  await expect(atendente.getByTestId("recado-retirada")).toContainText("Teste atendente dois já pegou");

  // A cozinha fica pronta: segundo aviso, de novo para quem enviou.
  await ficarPronto(tablet, 9, "Hambúrgueres");
  await expect(aviso.getByRole("heading")).toHaveText(/^Pronto: Mesa 9.*, parte da cozinha$/, { timeout: 10_000 });
  await aviso.getByRole("button", { name: "Peguei" }).click();
  await aviso.getByRole("button", { name: "Entregue" }).click();
  // O aviso só fecha depois que o servidor gravou o Entregue: sem esperar, o reload cortava o pedido no meio (o servidor
  // registrava "aborted"), a parte da cozinha ficava "a entregar" e o "Entregue às" do fim não aparecia (CI do PR 630).
  await expect(aviso).toBeHidden();
  await atendente.reload();
  await expect(atendente.getByTestId("rodada-entregue")).toHaveCount(0);
  await avisoDoColega.getByRole("button", { name: "Entregue" }).click();
  await expect(avisoDoColega).toBeHidden();
  await expect(gerente.getByTestId("faixa-retiradas")).toHaveCount(0, { timeout: 10_000 });
  await atendente.reload();
  await expect(atendente.getByTestId("rodada-entregue")).toContainText("Entregue às");
});

test("Marcar entregue na comanda: a rodada fica entregue e não sai aviso depois", async () => {
  await atendente.goto("/atendimento/novo-pedido?mesa=10");
  await atendente.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  // Uma área só: não pergunta como receber.
  await expect(atendente.getByRole("group", { name: "Como o cliente quer receber" })).toHaveCount(0);
  await atendente.getByTestId("enviar-cozinha").click();
  await expect(atendente.getByRole("status")).toContainText("Enviado para a cozinha");
  await atendente.getByTestId("marcar-entregue").click();
  await atendente.getByTestId("confirmar-entregue").click();
  await expect(atendente.getByTestId("rodada-entregue")).toContainText("Entregue às");
  await ficarPronto(tablet, 10, "Cafeteria");
  await perguntarDeNovo(atendente, "/api/retiradas");
  await expect(atendente.getByTestId("faixa-retiradas")).toHaveCount(0);
  const pedido = consultar(`SELECT id FROM pedido WHERE mesa = 'm10' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = pedido.id)`);
  expect(consultar(`SELECT count(*) FROM retirada WHERE pedido_id = ${pedido}`)).toBe("0");
});
