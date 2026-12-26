import { expect, test, type Page, type Response, type Route } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, fecharPedidosAbertos, voltarHorarioDaLoja } from "./ajudas";

/**
 * Duas leituras no ar e a mais antiga chega por último: ela não pode trocar o que a tela já mostra pelo de antes. O teste
 * segura a 1ª resposta e só a solta depois de a 2ª estar na tela: nada depende da velocidade da máquina.
 */
test.beforeAll(() => {
  abrirLojaParaOTeste();
  fecharPedidosAbertos();
});
test.afterAll(() => {
  fecharPedidosAbertos();
  voltarHorarioDaLoja();
});

/** Uma porta que o teste abre quando quer. */
function porta() {
  let abrir!: () => void;
  const aberta = new Promise<void>((ok) => (abrir = ok));
  return { aberta, abrir };
}

/** Solta a resposta segurada e espera a tela terminar de tratá-la (duas pinturas depois de o corpo chegar). */
async function soltar(page: Page, abrir: () => void, chegou: Promise<Response>) {
  abrir();
  await (await chegou).finished();
  await page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
}

test("Novo pedido: a comanda lida antes de lançar o 1º item chega atrasada e não esvazia a tela", async ({ page }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido?mesa=7");
  const cafe = page.getByRole("button", { name: /^Lançar Café expresso,/ });
  await expect(cafe).toBeEnabled();

  const primeiraLida = porta();
  const segurada = porta();
  let leituras = 0;
  let atrasada: Response | undefined;
  await page.route(
    (u) => u.pathname === "/api/pedidos/comanda",
    async (rota: Route) => {
      if (++leituras > 1) return rota.continue();
      // A 1ª leitura é feita na hora (comanda ainda vazia), mas a resposta só chega à tela quando o teste solta.
      const resposta = await rota.fetch();
      expect(((await resposta.json()) as { rodadas: { itens: unknown[] }[] }).rodadas.flatMap((r) => r.itens)).toEqual([]);
      primeiraLida.abrir();
      await segurada.aberta;
      await rota.fulfill({ response: resposta, headers: { ...resposta.headers(), "x-atrasada": "sim" } });
    },
  );
  // O item só é gravado depois da 1ª leitura: ela volta vazia sempre.
  await page.route(
    (u) => u.pathname === "/api/pedidos/itens",
    async (rota) => {
      await primeiraLida.aberta;
      await rota.continue();
    },
  );
  page.on("response", (r) => {
    if (r.headers()["x-atrasada"]) atrasada = r;
  });
  const quantidade = page.getByLabel("Quantidade de Café expresso");
  await cafe.click();
  await expect(quantidade).toHaveText("1");

  await soltar(page, segurada.abrir, page.waitForResponse((r) => !!r.headers()["x-atrasada"]));
  expect(atrasada).toBeDefined();
  await expect(quantidade, "a comanda vazia, mais antiga, não vale mais").toHaveText("1", { timeout: 1 });

  // O próximo toque soma na mesma linha (antes, com a tela vazia, lançava outra).
  await cafe.click();
  await expect(quantidade).toHaveText("2");
  await expect(page.getByTestId("item-na-comanda")).toHaveCount(1);
  expect(
    consultar(`SELECT count(*) || ':' || sum(i.quantidade) FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN pedido p ON p.id = r.pedido_id
      WHERE p.mesa = 'm7' AND i.removido_em IS NULL AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`),
  ).toBe("1:2");
});

test("Mesa pelo QR: a comanda lida antes de o cliente marcar chega atrasada e não apaga o que ele acabou de marcar", async ({ page, browser }) => {
  await entrar(page, "supervisor");
  await page.goto("/atendimento");
  await page.getByTestId("mesa-8").click();
  await page.getByRole("button", { name: "Gerar QR Code da mesa" }).click();
  const link = (await page.getByTestId("mesa-qr-link").textContent())!.trim();
  await page.goto("/atendimento/novo-pedido?mesa=8");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await expect(page.getByLabel("Quantidade de Café expresso")).toHaveText("1");

  const celular = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: "pt-BR" });
  const cliente = await celular.newPage();
  await cliente.goto(link);
  await cliente.getByRole("button", { name: "Entrar na comanda" }).click();
  const adicionar = cliente.getByRole("button", { name: "Adicionar Café expresso" });
  await expect(adicionar).toBeEnabled();

  const primeiraLida = porta();
  const segurada = porta();
  const conferido = porta();
  let leituras = 0;
  let marcado = false;
  const caminho = new URL(link).pathname.replace("/mesa/", "/api/mesa/");
  await cliente.route(
    (u) => u.pathname === caminho,
    async (rota: Route) => {
      if (++leituras > 1) {
        // Com o item já na tela, as leituras de 2 em 2 segundos esperam a conferência: elas trariam o item de volta.
        if (marcado) await conferido.aberta;
        return rota.continue();
      }
      // A 1ª leitura é feita na hora (o cliente ainda não marcou nada), mas só chega à tela quando o teste solta.
      const resposta = await rota.fetch();
      expect(((await resposta.json()) as { naComanda: { meu: boolean }[] }).naComanda.filter((i) => i.meu)).toEqual([]);
      primeiraLida.abrir();
      await segurada.aberta;
      await rota.fulfill({ response: resposta, headers: { ...resposta.headers(), "x-atrasada": "sim" } });
    },
  );
  // O item só é gravado depois da 1ª leitura: ela volta sem ele sempre.
  await cliente.route(
    (u) => u.pathname === `${caminho}/itens`,
    async (rota) => {
      await primeiraLida.aberta;
      await rota.continue();
    },
  );
  const tirar = cliente.getByRole("button", { name: "Tirar um Café expresso" });
  await adicionar.click();
  await expect(tirar).toHaveCount(1);
  marcado = true;

  await soltar(cliente, segurada.abrir, cliente.waitForResponse((r) => !!r.headers()["x-atrasada"]));
  await expect(tirar, "a comanda de antes do toque não vale mais").toHaveCount(1, { timeout: 1 });
  conferido.abrir();

  // O próximo toque soma na mesma linha (antes, com o item apagado da tela, o cliente marcava de novo).
  await cliente.getByRole("button", { name: "Mais um Café expresso" }).click();
  await expect(cliente.getByTestId("mq-na-comanda").filter({ hasText: "2x Café expresso" })).toHaveCount(1);
  expect(
    consultar(`SELECT count(*) || ':' || sum(i.quantidade) FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN pedido p ON p.id = r.pedido_id
      WHERE p.mesa = 'm8' AND i.sessao_id IS NOT NULL AND i.removido_em IS NULL AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`),
  ).toBe("1:2");
  await celular.close();
});

const LISTAS: { nome: string; login: string; tela: string; leitura: string; quantas?: number; doisFatores?: true }[] = [
  { nome: "Receber do caixa", login: "caixa", tela: "/caixa/receber", leitura: "/api/caixa/contas" },
  { nome: "Expedição", login: "caixa", tela: "/caixa/motoboys", leitura: "/api/caixa/expedicao" },
  { nome: "Prestação de contas", login: "caixa", tela: "/caixa/motoboys", leitura: "/api/caixa/prestacao" },
  { nome: "Dinheiro dos clientes", login: "caixa", tela: "/caixa/motoboys", leitura: "/api/caixa/prestacao/dinheiro" },
  { nome: "Autorizações", login: "gerente", tela: "/autorizacoes", leitura: "/api/caixa/autorizacoes/pendentes" },
  { nome: "O que está à venda", login: "gerente", tela: "/producao", leitura: "/api/producao/venda" },
  { nome: "Central de alertas", login: "gerente", tela: "/avisos", leitura: "/api/avisos/central" },
  { nome: "Devoluções online", login: "gerente", tela: "/devolucoes-online", leitura: "/api/devolucoes-online" },
  { nome: "Totens", login: "gerente.geral", doisFatores: true, tela: "/configuracoes?secao=totens", leitura: "/api/totens" },
  // Aparelhos liberados (decisão 0075): a mesma proteção da leitura atrasada.
  { nome: "Aparelhos", login: "gerente.geral", doisFatores: true, tela: "/configuracoes?secao=aparelhos", leitura: "/api/aparelhos" },
  // Ao abrir, a fila de toques sem internet também pergunta: três leituras de uma vez.
  { nome: "Minhas entregas", login: "motoboy", tela: "/entregas", leitura: "/api/entregas", quantas: 3 },
];
for (const l of LISTAS) {
  test(`${l.nome}: a leitura mais antiga que chega por último não vale mais`, async ({ page }) => {
    await entrar(page, l.login, l.doisFatores);
    // Sai da tela em que a pessoa entrou: ela também pergunta (o motoboy entra direto em Minhas entregas).
    await page.goto("/api/saude");
    // O relógio na mão do teste: a 2ª leitura só acontece quando o teste anda o tempo.
    await page.clock.install();
    const segurada = porta();
    let leituras = 0;
    await page.route(
      (u) => u.pathname === l.leitura,
      async (rota) => {
        if (++leituras > 1) return rota.continue();
        await segurada.aberta;
        await rota.fulfill({ status: 500, json: { erro: "interno", mensagem: "Leitura atrasada." } });
      },
    );
    const quantas = l.quantas ?? 2;
    let certas = 0;
    page.on("response", (r) => void (new URL(r.url()).pathname === l.leitura && r.ok() && r.finished().then(() => certas++)));
    await page.goto(l.tela);
    await expect.poll(() => leituras).toBeGreaterThan(0);
    // Só até a última esperada: outra, depois, apagaria o rastro da atrasada.
    while (leituras < 2) await page.clock.runFor(1_000);
    await expect.poll(() => certas).toBe(quantas - 1);
    const atrasada = page.waitForResponse((r) => new URL(r.url()).pathname === l.leitura && r.status() === 500);
    await soltar(page, segurada.abrir, atrasada);
    await expect(page.getByText("Leitura atrasada.")).toHaveCount(0, { timeout: 1 });
  });
}

// Estas duas não mostram erro de leitura: a resposta atrasada traz o que já não vale. A 2ª leitura vem de voltar à aba, que
// pergunta na hora mesmo com a 1ª ainda no ar (como a de depois de um toque).
const AGORA = "2026-12-01T12:00:00Z";
const PRONTO = { id: 1, pedidoId: 1, rodadaId: 1, rotulo: "Mesa 71", parte: "tudo", locais: ["cozinha"], itens: [{ descricao: "Café", quantidade: 1 }], criadaEm: AGORA, paraMim: true, subiu: false, paraQuem: "Teste", pegouQuem: null, pegouEm: null, entrega: false };
const AVISO = { id: "a1", criadoEm: AGORA, tipo: "comunicado", texto: "Aviso de teste", prioridade: "normal", natureza: "comunicado", autorNome: null, vistoEm: null, resolvidoEm: null };
const NO_TOPO = [
  {
    nome: "Pedidos prontos: depois do Peguei, o aviso não volta",
    leitura: "/api/retiradas",
    antes: { agora: AGORA, aguardando: [PRONTO], aEntregar: [], podePegar: true },
    depois: { agora: AGORA, aguardando: [], aEntregar: [PRONTO], podePegar: true },
    conferir: async (page: Page, timeout?: number) => {
      await expect(page.getByTestId("faixa-retiradas").getByRole("button", { name: "Entregar Mesa 71" })).toBeVisible({ timeout });
      await expect(page.getByTestId("aviso-retirada")).toBeHidden({ timeout });
      expect(await page.evaluate(() => window.__sons ?? [])).toEqual([]);
    },
  },
  {
    nome: "Sino: o aviso já visto não volta a contar",
    leitura: "/api/avisos",
    antes: [{ ...AVISO, situacao: "novo" }],
    depois: [{ ...AVISO, situacao: "visto", vistoEm: AGORA }],
    conferir: async (page: Page, timeout?: number) => {
      await expect(page.getByRole("link", { name: "Alertas: nenhum alerta novo" })).toBeVisible({ timeout });
    },
  },
];
for (const l of NO_TOPO) {
  test(l.nome, async ({ page }) => {
    await entrar(page, "atendente");
    await page.goto("/api/saude");
    // Uma aba nova, sem nada conhecido da tela em que a pessoa entrou.
    await page.evaluate(() => sessionStorage.clear());
    await page.clock.install();
    const segurada = porta();
    let leituras = 0;
    await page.route(
      (u) => u.pathname === l.leitura,
      async (rota) => {
        if (++leituras > 1) return rota.fulfill({ json: l.depois });
        await segurada.aberta;
        await rota.fulfill({ json: l.antes, headers: { "x-atrasada": "sim" } });
      },
    );
    await page.goto("/minha-conta");
    await expect.poll(() => leituras).toBe(1);
    const segunda = page.waitForResponse((r) => new URL(r.url()).pathname === l.leitura && !r.headers()["x-atrasada"]);
    await page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
    await (await segunda).finished();
    await l.conferir(page);
    await soltar(page, segurada.abrir, page.waitForResponse((r) => !!r.headers()["x-atrasada"]));
    await l.conferir(page, 1);
  });
}
