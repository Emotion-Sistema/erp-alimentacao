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

const LISTAS = [
  { nome: "Receber do caixa", login: "caixa", tela: "/caixa/receber", leitura: "/api/caixa/contas" },
  { nome: "Expedição", login: "caixa", tela: "/caixa/motoboys", leitura: "/api/caixa/expedicao" },
  { nome: "Prestação de contas", login: "caixa", tela: "/caixa/motoboys", leitura: "/api/caixa/prestacao" },
  { nome: "Dinheiro dos clientes", login: "caixa", tela: "/caixa/motoboys", leitura: "/api/caixa/prestacao/dinheiro" },
  { nome: "Autorizações", login: "gerente", tela: "/autorizacoes", leitura: "/api/caixa/autorizacoes/pendentes" },
  { nome: "O que está à venda", login: "gerente", tela: "/producao", leitura: "/api/producao/venda" },
];
for (const l of LISTAS) {
  test(`${l.nome}: a leitura mais antiga que chega por último não vale mais`, async ({ page }) => {
    await entrar(page, l.login);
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
    await page.goto(l.tela);
    await expect.poll(() => leituras).toBe(1);
    const segunda = page.waitForResponse((r) => new URL(r.url()).pathname === l.leitura && r.ok());
    // Só até a 2ª: uma 3ª, depois, apagaria o rastro da atrasada.
    while (leituras < 2) await page.clock.runFor(1_000);
    await (await segunda).finished();
    const atrasada = page.waitForResponse((r) => new URL(r.url()).pathname === l.leitura && r.status() === 500);
    await soltar(page, segurada.abrir, atrasada);
    await expect(page.getByText("Leitura atrasada.")).toHaveCount(0, { timeout: 1 });
  });
}
