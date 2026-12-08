import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entrar, semEstouroDeLargura, sql } from "./ajudas";

// Potes de sorvete da 60 Sabores (E21 parte 2, RC-11, decisão 0045), no computador e no celular, claro e escuro.
// O supervisor cria um sabor com linhas, recebe potes pela gaveta, abre e troca o pote em um toque (o selo muda de
// Saudável para Repor e Sem reposição), a troca sem guardado é recusada com a mensagem clara, o pote acaba com a sobra
// registrada, a contagem com diferença pede justificativa, a perda tira do guardado e o histórico e o consumo mostram
// tudo. O gerente vê o pedido à franquia; o supervisor não vê a aba; a cozinheira não abre a tela. Estados: carregando,
// erro com "Tentar de novo" e vazio. Só sabores inventados.
// Com FOTOS_POTES=<pasta>, salva as fotos da tela (1440 e 390, claro e escuro).

test.describe.configure({ mode: "serial" });

const SUFIXO = Math.random().toString(36).slice(2, 8).replace(/[0-9]/g, (c) => "qrstuvwxyz"[Number(c)]!);
const MORANGO = `Morango ${SUFIXO}`;
const LIMAO = `Limão ${SUFIXO}`;
const PASTA = process.env.FOTOS_POTES;

const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const somar = (iso: string, dias: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
const dmY = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const linha = (page: Page, nome: string) => page.getByTestId(`sabor-${nome}`);

async function saborId(page: Page, nome: string): Promise<number> {
  const r = await page.request.get("/api/estoque/sorvete");
  expect(r.status()).toBe(200);
  const corpo = (await r.json()) as { sabores: { id: number; nome: string }[] };
  return corpo.sabores.find((s) => s.nome === nome)!.id;
}

async function receberPelaApi(page: Page, nome: string, quantidade: number, validade = somar(hoje(), 60)) {
  const r = await page.request.post("/api/estoque/sorvete/receber", { data: { chave: crypto.randomUUID(), itens: [{ saborId: await saborId(page, nome), quantidade, validade }] } });
  expect(r.status(), await r.text()).toBe(200);
}

async function abrirTela(page: Page) {
  await page.goto("/estoque/sorvete");
  await expect(page.getByRole("heading", { level: 1, name: "Potes de sorvete" })).toBeAttached();
  await expect(page.getByTestId("lista-carregando")).toHaveCount(0);
}

/** A lista inteira (página toda); com a gaveta aberta, só o que está na tela (a gaveta é fixa). */
async function foto(page: Page, nome: string, paginaToda = true) {
  if (!PASTA) return;
  mkdirSync(PASTA, { recursive: true });
  await page.screenshot({ path: join(PASTA, `${nome}.png`), fullPage: paginaToda, animations: "disabled" });
}

test.describe("computador (1280)", () => {
  test.use({ viewport: { width: 1280, height: 860 } });

  test("supervisor: sabor novo, receber, abrir e trocar em um toque, troca sem guardado recusada, acabou com sobra", async ({ page }) => {
    await entrar(page, "supervisor");
    await abrirTela(page);
    await expect(page.getByText("A venda e o peso ficam no sistema da franquia.")).toBeVisible();
    // O supervisor não compra: a aba do pedido à franquia nem aparece.
    await expect(page.getByRole("tab", { name: "Pedido à franquia" })).toHaveCount(0);

    // Sabor novo com linhas (saudável 3, emergência 1).
    await page.getByTestId("novo-sabor").click();
    const novo = page.getByTestId("gaveta-novo-sabor");
    await novo.getByLabel("Nome do sabor").fill(MORANGO);
    await novo.getByLabel("Linha saudável (potes guardados)").fill("3");
    await novo.getByLabel("Linha de emergência (potes guardados)").fill("1");
    await novo.getByRole("button", { name: "Criar sabor" }).click();
    await expect(page.getByTestId("mensagem-dos-potes")).toHaveText(`${MORANGO}: sabor criado.`);
    await page.getByLabel("Buscar sabor").fill(SUFIXO);
    await expect(linha(page, MORANGO).getByTestId("situacao-do-sabor")).toHaveText("Sem pote");

    // Receber pela gaveta: 3 potes com lote e validade.
    const validade = somar(hoje(), 30);
    await page.getByTestId("receber-potes").click();
    const receber = page.getByTestId("gaveta-receber");
    await receber.getByLabel("Sabor").selectOption({ label: MORANGO });
    await receber.getByLabel("Potes").fill("3");
    await receber.getByLabel("Validade").fill(validade);
    await receber.getByLabel("Lote (opcional)").fill("L77");
    await receber.getByTestId("confirmar-recebimento").click();
    await expect(page.getByTestId("mensagem-dos-potes")).toHaveText("3 potes recebidos.");
    const m = linha(page, MORANGO);
    await expect(m.getByTestId("guardado")).toHaveText("3 potes");
    await expect(m.getByTestId("situacao-do-sabor")).toHaveText("Saudável");

    // Um toque: abre o primeiro pote (o que vence antes).
    await m.getByRole("button", { name: `Abrir um pote de ${MORANGO}` }).click();
    await expect(page.getByTestId("mensagem-dos-potes")).toHaveText(`${MORANGO}: pote novo aberto. Pegue o de validade ${dmY(validade)}, lote L77.`);
    await expect(m.getByTestId("guardado")).toHaveText("2 potes");
    await expect(m.getByTestId("em-uso")).toHaveText(`Aberto, vence ${dmY(validade)}`);
    await expect(m.getByTestId("situacao-do-sabor")).toHaveText("Repor");
    // Troca: o antigo sai, outro abre.
    await m.getByRole("button", { name: `Trocar o pote de ${MORANGO}`, exact: true }).click();
    await expect(m.getByTestId("guardado")).toHaveText("1 pote");
    await m.getByRole("button", { name: `Trocar o pote de ${MORANGO}`, exact: true }).click();
    await expect(m.getByTestId("guardado")).toHaveText("0 potes");
    await expect(m.getByTestId("situacao-do-sabor")).toHaveText("Sem reposição");
    // Sem guardado: recusa com a mensagem do que fazer, e nada muda.
    await m.getByRole("button", { name: `Trocar o pote de ${MORANGO}`, exact: true }).click();
    await expect(page.getByTestId("erro-da-troca")).toHaveText(`Não há pote guardado de "${MORANGO}" para abrir. Registre o recebimento ou, se o pote do buffet acabou, toque em "Acabou".`);
    await expect(m.getByTestId("em-uso")).toHaveText(`Aberto, vence ${dmY(validade)}`);

    // "Com sobra" abre a gaveta na aba Potes: o pote acaba sem outro no lugar, com metade de sobra.
    await m.getByRole("button", { name: `Trocar o pote de ${MORANGO} registrando a sobra` }).click();
    const gaveta = page.getByTestId("gaveta-do-sabor");
    await expect(gaveta.getByTestId("pote-em-uso")).toContainText(`Vence ${dmY(validade)}, lote L77`);
    await gaveta.getByLabel("O pote que sai do buffet").selectOption({ label: "Sobrou metade" });
    await foto(page, "potes-gaveta-1280", false);
    await gaveta.getByTestId("pote-acabou").click();
    await expect(page.getByTestId("mensagem-dos-potes")).toHaveText(`${MORANGO}: o pote acabou e o sabor saiu do buffet.`);
    await expect(m.getByTestId("em-uso")).toHaveText("Nenhum aberto");
    await expect(m.getByTestId("situacao-do-sabor")).toHaveText("Sem pote");
    await semEstouroDeLargura(page);
  });

  test("supervisor: contagem com diferença pede justificativa; perda; histórico e consumo", async ({ page }) => {
    await entrar(page, "supervisor");
    await abrirTela(page);
    await receberPelaApi(page, MORANGO, 2);
    await page.reload();
    await page.getByLabel("Buscar sabor").fill(SUFIXO);
    const m = linha(page, MORANGO);
    await expect(m.getByTestId("guardado")).toHaveText("2 potes");

    // Contar: deu 4. Sem justificativa nem validade do pote a mais, o servidor recusa.
    await page.getByTestId("contar-potes").click();
    const contar = page.getByTestId("gaveta-contar");
    const item = contar.getByTestId(`contar-${MORANGO}`);
    await expect(item.getByTestId("no-sistema")).toHaveText("No sistema: 2 potes");
    await item.getByLabel(`Contados de ${MORANGO}`).fill("4");
    await expect(item.getByLabel(`Justificativa de ${MORANGO}`)).toBeVisible();
    await contar.getByTestId("gravar-contagem").click();
    await expect(contar.getByTestId("erro-da-contagem")).toContainText(`Escreva a justificativa de "${MORANGO}": o sistema tem 2 e a contagem deu 4. Escreva a validade dos potes a mais de "${MORANGO}".`);
    await item.getByLabel(`Justificativa de ${MORANGO}`).fill("Pote achado atrás da caixa.");
    await item.getByLabel(`Validade dos potes a mais de ${MORANGO}`).fill(somar(hoje(), 45));
    // Enquanto ela contava, chegou um pote: a contagem é recusada e a gaveta mostra o número novo.
    await receberPelaApi(page, MORANGO, 1);
    await contar.getByTestId("gravar-contagem").click();
    await expect(contar.getByTestId("erro-da-contagem")).toContainText(`Os potes de "${MORANGO}" mudaram enquanto você contava`);
    await expect(item.getByTestId("no-sistema")).toHaveText("No sistema: 3 potes");
    // O número digitado era de antes: some, junto com a justificativa e a validade, e a gaveta pede para contar de novo.
    await expect(item.getByTestId("recontar")).toContainText("Conte de novo");
    await expect(item.getByLabel(`Contados de ${MORANGO}`)).toHaveValue("");
    await expect(item.getByLabel(`Justificativa de ${MORANGO}`)).toHaveCount(0);
    await item.getByLabel(`Contados de ${MORANGO}`).fill("4");
    await expect(item.getByTestId("recontar")).toHaveCount(0);
    await expect(item.getByLabel(`Justificativa de ${MORANGO}`)).toHaveValue("");
    await item.getByLabel(`Justificativa de ${MORANGO}`).fill("Pote achado atrás da caixa.");
    await item.getByLabel(`Validade dos potes a mais de ${MORANGO}`).fill(somar(hoje(), 45));
    await contar.getByTestId("gravar-contagem").click();
    await expect(page.getByTestId("mensagem-dos-potes")).toHaveText("Contagem gravada: 1 sabor com diferença, já ajustado.");
    await expect(m.getByTestId("guardado")).toHaveText("4 potes");

    // Perda de 2 guardados (derreteram), pela gaveta do sabor.
    await m.getByRole("button", { name: `Abrir ${MORANGO}`, exact: true }).click();
    const gaveta = page.getByTestId("gaveta-do-sabor");
    await expect(gaveta.getByTestId("potes-guardados").locator("li")).toHaveCount(4);
    const perda = gaveta.getByTestId("formulario-de-perda");
    await perda.getByLabel("Quantos potes").fill("2");
    await perda.getByLabel("Motivo").selectOption({ label: "Derreteu" });
    await perda.getByTestId("registrar-perda").click();
    await expect(page.getByTestId("mensagem-dos-potes")).toHaveText(`${MORANGO}: perda registrada.`);
    await expect(m.getByTestId("guardado")).toHaveText("2 potes");

    // Histórico do sabor: os movimentos com autor, do mais novo ao mais antigo.
    await m.getByRole("button", { name: `Abrir ${MORANGO}`, exact: true }).click();
    await gaveta.getByRole("tab", { name: "Histórico" }).click();
    const historico = gaveta.getByTestId("historico-do-sabor");
    await expect(historico.locator("li").first()).toContainText("Perda");
    await expect(historico.locator("li").first()).toContainText("2 potes: Derreteu");
    await expect(historico).toContainText("Contagem");
    await expect(historico).toContainText("Sistema 3, contou 4: Pote achado atrás da caixa.");
    await expect(historico).toContainText("Sobrou metade. O sabor saiu do buffet");
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);

    // Consumo: 2 potes inteiros e meio (a sobra de metade desconta), por dia e por semana.
    await page.getByRole("tab", { name: "Consumo" }).click();
    const consumo = page.getByTestId(`consumo-${MORANGO}`);
    await expect(consumo.getByTestId("consumo-total")).toHaveText("2,5 potes");
    await page.getByRole("tab", { name: "Por semana" }).click();
    await expect(consumo.getByTestId("consumo-total")).toHaveText("2,5 potes");
    await semEstouroDeLargura(page);
  });

  test("gerente: pedido à franquia com o sabor abaixo da linha (Pedir) e a lista para baixar; ?aba=pedido abre nela", async ({ page }) => {
    await entrar(page, "gerente");
    await page.goto("/estoque/sorvete?aba=pedido");
    const pedido = page.getByTestId("pedido-a-franquia");
    await expect(pedido).toBeVisible();
    const m = pedido.getByTestId(`pedido-${MORANGO}`);
    await expect(m.getByTestId("situacao-no-pedido")).toHaveText("Repor");
    await expect(m.getByTestId("pedir")).toHaveText("1 pote");
    const baixa = page.waitForEvent("download");
    await pedido.getByTestId("baixar-pedido").click();
    expect((await baixa).suggestedFilename()).toMatch(/^pedido-60-sabores-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  test("cozinheira não abre a tela e a API recusa a troca dela (403)", async ({ page }) => {
    await entrar(page, "cozinheira");
    await page.goto("/estoque/sorvete");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId("potes-de-sorvete")).toHaveCount(0);
    const r = await page.request.post("/api/estoque/sorvete/trocar", { data: { chave: crypto.randomUUID(), saborId: 1, poteEmUsoId: null } });
    expect(r.status()).toBe(403);
  });

  test("estados: carregando, erro com Tentar de novo e vazio com o próximo passo", async ({ page }) => {
    await entrar(page, "supervisor");
    let falhar = true;
    await page.route("**/api/estoque/sorvete", async (rota) => {
      if (falhar) {
        await new Promise((r) => setTimeout(r, 400));
        return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste no servidor." }) });
      }
      return rota.continue();
    });
    await page.goto("/estoque/sorvete");
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste no servidor.");
    falhar = false;
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByTestId("lista-erro")).toHaveCount(0);
    await page.getByLabel("Buscar sabor").fill(SUFIXO);
    await expect(linha(page, MORANGO)).toBeVisible();

    await page.unroute("**/api/estoque/sorvete");
    await page.route("**/api/estoque/sorvete", (rota) => rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hoje: hoje(), sabores: [], podePedido: false }) }));
    await page.reload();
    await expect(page.getByTestId("lista-vazia")).toContainText("Nenhum sabor cadastrado.");
    await expect(page.getByTestId("lista-vazia").getByRole("button", { name: "Novo sabor" })).toBeVisible();
  });
});

test.describe("celular (390)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("cartões com Trocar pote de 48 px e a barra própria com o Receber (sem o + flutuante)", async ({ page }) => {
    await entrar(page, "supervisor");
    await page.goto("/estoque/sorvete");
    await expect(page.getByTestId("lista-carregando")).toHaveCount(0);
    // Sabor 2: cria pela API e recebe.
    const r = await page.request.post("/api/estoque/sorvete/sabores", { data: { chave: crypto.randomUUID(), nome: LIMAO, saudavel: 2 } });
    expect(r.status(), await r.text()).toBe(200);
    await receberPelaApi(page, LIMAO, 3);
    await page.reload();
    await page.getByLabel("Buscar sabor").fill(SUFIXO);
    const cartao = linha(page, LIMAO);
    await expect(cartao).toContainText("Guardado: 3 potes");
    const botao = cartao.getByRole("button", { name: `Abrir um pote de ${LIMAO}` });
    expect((await botao.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await botao.click();
    await expect(cartao).toContainText("Guardado: 2 potes");
    const trocar = cartao.getByRole("button", { name: `Trocar o pote de ${LIMAO}`, exact: true });
    expect((await trocar.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect((await cartao.getByRole("button", { name: `Trocar o pote de ${LIMAO} registrando a sobra` }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
    // A barra própria do celular (os botões do topo somem) e o + de receber.
    for (const id of ["novo-sabor", "contar-potes", "receber-potes"]) {
      const b = page.locator(".pts-acoes").getByTestId(id);
      await expect(b).toBeVisible();
      expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    await expect(page.locator(".lp-flutuante")).toHaveCount(0);
    await page.locator(".pts-acoes").getByTestId("receber-potes").click();
    await expect(page.getByTestId("gaveta-receber")).toBeVisible();
    await page.keyboard.press("Escape");
    await semEstouroDeLargura(page);
  });
});

for (const tema of ["claro", "escuro"] as const) {
  test(`tamanhos 390, 1280 e 1440 no ${tema}: sem estouro, selos com palavra e fotos`, async ({ page }) => {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = 'supervisor'`);
    try {
      await entrar(page, "supervisor");
      for (const [largura, altura] of [
        [390, 844],
        [1280, 800],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width: largura, height: altura });
        await abrirTela(page);
        await page.getByLabel("Buscar sabor").fill(SUFIXO);
        await expect(linha(page, MORANGO).getByTestId("situacao-do-sabor")).toHaveText("Repor");
        await expect(linha(page, LIMAO).getByTestId("situacao-do-sabor")).toHaveText("Saudável");
        await semEstouroDeLargura(page);
        await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
        if (largura !== 1280) {
          await page.getByLabel("Buscar sabor").fill("");
          await foto(page, `potes-${largura}-${tema}`);
          await linha(page, LIMAO).getByRole("button", { name: `Abrir ${LIMAO}`, exact: true }).click();
          await expect(page.getByTestId("gaveta-do-sabor")).toBeVisible();
          await foto(page, `potes-gaveta-${largura}-${tema}`, false);
          await page.keyboard.press("Escape");
        }
      }
    } finally {
      sql(`UPDATE usuario SET tema = 'claro' WHERE login = 'supervisor'`);
    }
  });
}
