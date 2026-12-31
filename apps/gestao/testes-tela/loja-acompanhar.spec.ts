import { randomBytes } from "node:crypto";
import { expect, test, type Page, type Request } from "@playwright/test";
import { CODIGO_DO_SIMULADOR, URL_LOJA } from "./playwright.config";
import { abrirLojaParaOTeste, consultar, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { perguntarDeNovo } from "./perguntar-de-novo";
import { rodarDados } from "./rodar-dados";

/**
 * Acompanhamento do pedido online (E28 parte 1, decisão 0068; RC-08 critério 6). O cliente paga pelo Pix de SIMULAÇÃO e
 * fica na página do link: ela mostra o link para guardar, as etapas, cada item e a previsão, e SE ATUALIZA SOZINHA (sem
 * recarregar) quando a cozinha toca no tablet e o atendente toca Peguei e Entregue (pelo caminho de verdade, em
 * loja-acompanhar-dados.ts). Com a aba escondida, não pergunta; terminou, para. No celular (retirada, claro) e no
 * computador (entrega, escuro). Também: link errado, "Meu pedido" e o "Acompanhar" da conta.
 */
test.describe.configure({ mode: "serial" });

/**
 * Um IP e um telefone fictícios NOVOS a cada uso. A loja limita "Receber o código" a 10 por minuto por IP
 * (LIMITES_DA_CONTA.codigo.ip) e aceita só 2 pedidos esperando o Pix por telefone, por conta e por IP (abertosPorCliente;
 * cada um espera até 15 minutos). Com todos os testes no mesmo IP, os 11 "Entrar" dos testes de conta (em uns 45 s) às
 * vezes caíam no mesmo minuto e o 11º recebia "Muitos toques seguidos": a corrida do 'Sair' falhava no CI antes de chegar
 * à corrida (PRs 352 e 358). Com o mesmo telefone e o mesmo IP, os pedidos deixados esperando o Pix (a conta em OUTRA
 * aba, a chave vencida) barravam o "Pagar" ao repetir o arquivo. O número do processo entra na conta: um processo novo
 * (depois de uma falha) não repete o IP nem o telefone do anterior. IP em 198.18.0.0/15 (faixa reservada para testes;
 * nenhum outro arquivo usa).
 */
let usados = 0;
const numeroNovo = () => test.info().workerIndex * 4096 + ++usados;
const ipNovo = () => {
  const n = numeroNovo();
  return `198.${18 + ((n >> 16) & 1)}.${(n >> 8) & 255}.${n & 255}`;
};
const telefoneNovo = () => {
  const d = String(70_000_000 + numeroNovo());
  return `(32) 9${d.slice(0, 4)}-${d.slice(4)}`;
};
// Cada teste no seu IP (a página e as outras abas do mesmo navegador).
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": ipNovo() });
});

// A configuração da loja online com o pagamento ligado ou desligado (a última linha vale; num banco novo, sem nenhuma, nasce
// a padrão da loja: revisão do PR 344, B1).
const ligarPagamento = (ligado: boolean) =>
  sql(`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa,
         faixa_minutos, prazo_extra_min, pagamento_online, por)
       SELECT * FROM (
         SELECT unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, frete_gratis_acima_centavos, limite_por_faixa, faixa_minutos,
           prazo_extra_min, ${ligado}, por FROM loja_online_config ORDER BY id DESC LIMIT 1) atual
       UNION ALL
       SELECT (SELECT id FROM site_unidade LIMIT 1), true, true, 0, NULL, NULL, 30, 0, ${ligado}, (SELECT id FROM usuario WHERE login = 'gerente')
       WHERE NOT EXISTS (SELECT 1 FROM loja_online_config)`);
/**
 * Lê o armazenamento da página. Desde a revisão do PR 353, a aba recarrega sozinha quando a conta sai em outra aba (ou a
 * geração muda): a leitura que cai no meio da recarga espera a página e tenta de novo. A espera tem prazo e o erro
 * aparece: antes, o erro era engolido e uma aba que não terminava de carregar (ou caía) consumia os 60 s sem dizer nada.
 */
async function noArmazenamento<T>(page: Page, ler: () => T): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await page.evaluate(ler);
    } catch (e) {
      if (i >= 20 || !/context was destroyed|navigat/i.test(String(e))) throw e;
      await page.waitForLoadState("load", { timeout: 15_000 });
    }
  }
}
/** Os links de pedidos guardados neste navegador (Meu pedido). */
const guardados = (page: Page) =>
  noArmazenamento(page, () => JSON.parse(localStorage.getItem("emotion-loja-pedidos-v1") ?? "[]") as { segredo: string; ref?: number; daConta?: boolean }[]);

test.beforeAll(() => {
  abrirLojaParaOTeste();
  ligarPagamento(true);
});
test.afterAll(() => {
  ligarPagamento(false);
  voltarHorarioDaLoja();
});

/** A cozinha e o atendente agem pelo caminho de verdade (o domínio), fora da tela do cliente. */
const dados = (...args: string[]) => rodarDados("loja-acompanhar-dados.ts", args);
const produto = (page: Page, nome: string) => page.locator(".lo-produto", { has: page.getByText(nome, { exact: true }) });

/** Monta o pedido (X-Bacon ao ponto) e paga com o Pix de simulação. Devolve o número do pedido (só para o teste). */
async function pedirEPagar(page: Page, o: { receber: "entrega" | "retirada"; nome: string; telefone: string }): Promise<number> {
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "X-Bacon").getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await expect(janela).toBeHidden();
  if ((page.viewportSize()?.width ?? 1440) < 1000) await page.getByTestId("barra-do-carrinho").click();
  if (o.receber === "retirada") await page.getByLabel("Retirar na loja").check();
  else {
    await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
    await page.getByLabel("Rua", { exact: true }).fill("Rua Secreta das Palmeiras");
    await page.getByLabel("Número (ou S/N)").fill("4321");
  }
  const nome = page.getByLabel("Seu nome");
  if (await nome.count()) {
    await nome.fill(o.nome);
    await page.getByLabel("Telefone com DDD").fill(o.telefone);
  }
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  // Antes de pagar: nada de etapas nem de link para guardar (o pedido ainda não está na cozinha).
  await expect(page.getByTestId("etapa-do-pedido")).toHaveCount(0);
  await expect(page.getByTestId("link-do-pedido")).toHaveCount(0);
  // Nem a senha do dia: ela nasce só com o pagamento confirmado pelo banco (H132).
  await expect(page.getByTestId("senha-do-pedido")).toHaveCount(0);
  await page.getByTestId("codigo-de-teste").fill(CODIGO_DO_SIMULADOR);
  await page.getByTestId("simular-pagamento").click();
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Pedido confirmado");
  const segredo = page.url().split("/").at(-1)!;
  return Number(consultar(`SELECT o.pedido_id FROM loja_pedido o JOIN loja_pedido_link l ON l.loja_pedido_id = o.id
    WHERE l.resumo = sha256(convert_to('loja-acompanhar:${segredo}', 'UTF8'))`));
}

for (const t of [
  { nome: "celular", width: 390, height: 844, tema: "claro", receber: "retirada" },
  { nome: "computador", width: 1440, height: 900, tema: "escuro", receber: "entrega" },
] as const) {
  test(`${t.nome}, ${t.tema}, ${t.receber}: o link, as etapas e cada item, atualizados sozinhos até o fim`, async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL_LOJA });
    await page.emulateMedia({ colorScheme: t.tema === "escuro" ? "dark" : "light" });
    await page.setViewportSize({ width: t.width, height: t.height });
    // O relógio da página anda como o de verdade até o teste adiantar (perguntasEmUmMinuto).
    await page.clock.install();
    const telefone = telefoneNovo();
    const pedidoId = await pedirEPagar(page, { receber: t.receber, nome: "Gabriela Tela Sobrenome", telefone });

    // Confirmado: o primeiro nome, a etapa, a previsão, cada item e o link para guardar.
    await expect(page.getByTestId("nome-do-pedido")).toHaveText("Pedido de Gabriela");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Recebido");
    await expect(page.getByTestId("previsao-do-pedido")).toContainText(t.receber === "entrega" ? "Chega por volta das" : "Pronto por volta das");
    await expect(page.getByTestId("itens-do-pedido")).toContainText("X-Bacon");
    await expect(page.getByTestId("itens-do-pedido")).toContainText("Recebido");
    await expect(page.getByTestId("etapas-do-pedido").locator("li")).toHaveText(
      t.receber === "entrega"
        ? ["Recebido (agora)", "Na fila", "Em preparo", "Pronto", "Saiu para entrega", "Entregue"]
        : ["Recebido (agora)", "Na fila", "Em preparo", "Pronto", "Pronto para retirada", "Entregue"],
    );
    await expect(page.getByTestId("link-do-pedido")).toHaveValue(page.url());
    // A senha do dia (decisão 0066, H130 a H137; migração 0147): na retirada, a do banco, grande e lida inteira pelo leitor
    // de tela; na entrega, nenhuma.
    if (t.receber === "retirada") {
      const numero = Number(consultar(`SELECT numero FROM pedido_senha WHERE pedido_id = ${pedidoId}`));
      expect(numero).toBeGreaterThan(0);
      const senha = numero < 1000 ? String(numero).padStart(3, "0") : String(numero);
      await expect(page.getByTestId("senha-numeros")).toHaveText(senha);
      await expect(page.getByTestId("senha-numeros")).toHaveAttribute("aria-label", `Sua senha: ${senha.split("").join(" ")}`);
      await expect(page.getByTestId("senha-do-pedido")).toContainText("Retire no caixa.");
    } else await expect(page.getByTestId("senha-do-pedido")).toHaveCount(0);
    // Quem tiver o link vê o pedido; na entrega, o aviso diz que o endereço vai junto (2ª rodada da revisão, item 7).
    if (t.receber === "entrega") await expect(page.getByTestId("aviso-do-link")).toContainText("inclusive o endereço de entrega");
    else await expect(page.getByTestId("aviso-do-link")).not.toContainText("endereço");
    await page.getByTestId("copiar-link").click();
    await expect(page.getByText("Link copiado.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
    // Na entrega, o endereço que importa (H3 respondida pelo responsável em 17/12/2026: rua, número e bairro).
    await expect(page.getByTestId("como-receber")).toHaveText(t.receber === "entrega" ? "Entrega em Rua Secreta das Palmeiras, 4321 · Centro (exemplo)." : "Retirada na loja.");
    // Nunca o sobrenome nem o telefone.
    const texto = await page.locator("main").innerText();
    for (const proibido of ["Sobrenome", telefone, telefone.replace(/\D/g, "")]) expect(texto, proibido).not.toContain(proibido);
    await semEstouroDeLargura(page);

    // A cozinha toca no tablet: a página muda SOZINHA (sem recarregar), a cada poucos segundos.
    const recargas: string[] = [];
    page.on("framenavigated", (f) => f === page.mainFrame() && recargas.push(f.url()));
    dados("cozinha", String(pedidoId), "preparo");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Em preparo", { timeout: 15_000 });
    await expect(page.getByTestId("itens-do-pedido")).toContainText("Em preparo");
    await expect(page.locator('[data-etapa="recebido"]')).toHaveClass(/lo-etapa--feita/);
    dados("cozinha", String(pedidoId), "pronto");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Pronto", { timeout: 15_000 });
    dados("peguei", String(pedidoId));
    if (t.receber === "retirada") {
      await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Pronto para retirada", { timeout: 15_000 });
      await expect(page.getByTestId("previsao-do-pedido")).toHaveCount(0);
    }
    await semEstouroDeLargura(page);

    // Aba escondida: a página não pergunta; ao voltar, pergunta na hora.
    const leituras: string[] = [];
    page.on("request", (r) => r.url().includes("/api/loja/pedido/") && leituras.push(r.url()));
    /** Passa um minuto no relógio da página (mais que qualquer intervalo dela) e conta as perguntas que saíram. */
    const perguntasEmUmMinuto = async () => {
      // Uma leitura que ainda estava no ar termina antes.
      await page.waitForTimeout(500);
      leituras.length = 0;
      await page.clock.runFor(61_000);
      await page.waitForTimeout(300);
      return leituras.length;
    };
    // À vista, o mesmo minuto faz a página perguntar: o relógio do teste move mesmo os intervalos dela.
    expect(await perguntasEmUmMinuto()).toBeGreaterThan(0);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await perguntasEmUmMinuto()).toBe(0);
    dados("entregar", String(pedidoId));
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    if (t.receber === "entrega") {
      // E29 (decisão 0073): o Entregue do atendente é o "Levei ao caixa" e não muda a etapa; o Saí do motoboy vira "Saiu
      // para entrega" (a página continua perguntando) e o Entregue dele, "Entregue".
      await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Pronto", { timeout: 3_000 });
      dados("sair", String(pedidoId));
      await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Saiu para entrega", { timeout: 15_000 });
      await expect(page.getByTestId("previsao-do-pedido")).toContainText("Chega por volta das");
      dados("motoboy-entregue", String(pedidoId));
      // Na rua a página pergunta a cada 20 s; ao reaparecer a aba, pergunta na hora.
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Entregue", { timeout: 25_000 });
    } else {
      await expect(page.getByTestId("etapa-do-pedido")).toHaveText("Entregue", { timeout: 3_000 });
      await expect(page.getByTestId("itens-do-pedido")).toContainText("Pronto");
    }
    // Terminou (entregue): não pergunta mais.
    expect(await perguntasEmUmMinuto()).toBe(0);
    expect(recargas).toEqual([]);
    await semEstouroDeLargura(page);

    // "Meu pedido": o pedido deste aparelho, com o caminho de volta para o link.
    const link = page.url();
    await page.goto(URL_LOJA + "/meu-pedido");
    await expect(page.getByTestId("pedidos-deste-aparelho").locator("li")).toHaveCount(1);
    await page.getByTestId("pedidos-deste-aparelho").getByRole("link", { name: "Acompanhar" }).click();
    await expect(page).toHaveURL(link);
    await semEstouroDeLargura(page);
  });
}

test("link errado ou inventado: mensagem clara, nada de pedido, e o caminho para Meu pedido", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const errado of [randomBytes(32).toString("base64url"), "curto"]) {
    await page.goto(`${URL_LOJA}/pedido/${errado}`);
    await expect(page.getByTestId("pedido-sem-dados")).toHaveText("Não encontramos este pedido. Confira o link: ele vale até 24 horas depois da entrega.");
    await expect(page.getByTestId("etapa-do-pedido")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Ver meus pedidos" })).toBeVisible();
  }
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByTestId("sem-pedidos")).toBeVisible();
  await semEstouroDeLargura(page);
});

/** Entra na conta da loja pelo código do simulador; na primeira vez, cria a conta. */
async function entrarNaConta(page: Page, email: string, criar: boolean) {
  await page.goto(URL_LOJA + "/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByRole("button", { name: "Receber o código" }).click();
  // O código ou o erro da tela (ex.: o limite por minuto): com erro, o teste para na hora e diz qual foi.
  const codigoNaTela = page.getByTestId("codigo-de-teste").locator("strong");
  const erro = page.locator(".lo-erro[role=alert]");
  await expect(codigoNaTela.or(erro).first()).toBeVisible();
  if (await erro.count()) throw new Error(`"Receber o código" recusado: ${await erro.first().innerText()}`);
  const codigo = (await codigoNaTela.textContent())!.trim();
  await page.getByLabel("Código").fill(codigo);
  await page.getByRole("button", { name: "Entrar" }).click();
  if (criar) {
    await page.getByRole("textbox", { name: "Nome", exact: true }).fill("Helena Conta Tela");
    await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
    await page.getByRole("checkbox", { name: /Autorizo a E-MOTION/ }).check();
    await page.getByRole("button", { name: "Criar a conta" }).click();
  }
  await expect(page.getByTestId("conta-dados")).toBeVisible();
}

test("conta: 'Seus pedidos' em Sua conta e em Meu pedido; 'Acompanhar' de outro aparelho abre um link novo; sair tira do aparelho os links da conta", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `tela.acompanhar.${Date.now()}@exemplo.com`;
  await entrarNaConta(page, email, true);
  await pedirEPagar(page, { receber: "retirada", nome: "Helena", telefone: telefoneNovo() });
  const link = page.url();
  // Pago com a conta logada: o link fica guardado neste aparelho, marcado como da conta.
  expect(await guardados(page)).toEqual([expect.objectContaining({ segredo: link.split("/").at(-1), daConta: true })]);

  await page.goto(URL_LOJA + "/entrar");
  await expect(page.getByTestId("pedidos-da-conta").locator("li")).toHaveCount(1);
  await expect(page.getByTestId("pedidos-da-conta")).toContainText("Em andamento");
  await semEstouroDeLargura(page);
  // Em Meu pedido, o mesmo pedido aparece uma vez só (na lista da conta).
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByTestId("pedidos-da-conta").locator("li")).toHaveCount(1);
  await expect(page.getByTestId("pedidos-deste-aparelho")).toHaveCount(0);

  // Outro aparelho, que entra na mesma conta e não tem o link: "Acompanhar" pede um link novo do mesmo pedido.
  const outro = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ipNovo() } });
  const p2 = await outro.newPage();
  await p2.setViewportSize({ width: 1440, height: 900 });
  await entrarNaConta(p2, email, false);
  await p2.goto(URL_LOJA + "/meu-pedido");
  await expect(p2.getByTestId("pedidos-da-conta").locator("li")).toHaveCount(1);
  await p2.getByTestId("pedidos-da-conta").getByRole("button", { name: "Acompanhar" }).click();
  await expect(p2).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  expect(p2.url()).not.toBe(link);
  await expect(p2.getByTestId("etapa-do-pedido")).toHaveText("Recebido");
  await expect(p2.getByTestId("nome-do-pedido")).toHaveText("Pedido de Helena");
  expect(await guardados(p2)).toEqual([expect.objectContaining({ segredo: p2.url().split("/").at(-1), ref: expect.any(Number) })]);
  // De volta ao Meu pedido: o link novo não aparece em dobro.
  await p2.goto(URL_LOJA + "/meu-pedido");
  await expect(p2.getByTestId("pedidos-deste-aparelho")).toHaveCount(0);
  await semEstouroDeLargura(p2);

  // Sair deste aparelho (revisão do PR 344, M2): os links que vieram da conta saem do aparelho.
  await p2.goto(URL_LOJA + "/entrar");
  await p2.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(p2.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  expect(await guardados(p2)).toEqual([]);
  await p2.goto(URL_LOJA + "/meu-pedido");
  await expect(p2.getByTestId("sem-pedidos")).toBeVisible();
  await outro.close();

  // Sair de todos os aparelhos: o link do pedido pago com a conta sai deste aparelho também.
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair de todos os aparelhos" }).click();
  await expect(page.getByText("Você saiu da conta em todos os aparelhos.")).toBeVisible();
  expect(await guardados(page)).toEqual([]);
});

test("conta: a sessão termina por fora (Sair de todos em outro aparelho) e os links dela somem deste; Sair com erro do servidor também limpa", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `tela.acompanhar.fora.${Date.now()}@exemplo.com`;
  await entrarNaConta(page, email, true);
  await pedirEPagar(page, { receber: "entrega", nome: "Helena", telefone: telefoneNovo() });
  const segredo = page.url().split("/").at(-1)!;
  expect(await guardados(page)).toEqual([expect.objectContaining({ segredo, daConta: true })]);
  // Outro aparelho, na mesma conta, toca "Sair de todos os aparelhos": a sessão deste termina sem ninguém tocar aqui.
  const outro = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ipNovo() } });
  const p2 = await outro.newPage();
  await entrarNaConta(p2, email, false);
  await p2.getByRole("button", { name: "Sair de todos os aparelhos" }).click();
  await expect(p2.getByText("Você saiu da conta em todos os aparelhos.")).toBeVisible();
  await outro.close();
  // Este aparelho abre "Meu pedido": a conta não está mais aqui, e o link (com rua e número) sai do aparelho.
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByTestId("sem-pedidos")).toBeVisible();
  expect(await guardados(page)).toEqual([]);

  // De novo na conta, outro pedido; o servidor responde com erro ao "Sair": o link sai do aparelho do mesmo jeito.
  await entrarNaConta(page, email, false);
  await pedirEPagar(page, { receber: "retirada", nome: "Helena", telefone: telefoneNovo() });
  expect(await guardados(page)).toHaveLength(1);
  // A rota ANTES do goto (revisão do PR 806): ligada depois, ela liga a interceptação do navegador com a leitura da conta
  // (/api/loja/conta) talvez ainda no ar, e a tela podia ficar em "Carregando…".
  await page.route("**/api/loja/conta/sair", (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ erro: "interno", mensagem: "Algo deu errado." }) }));
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByText("Não conseguimos sair da conta. Você continua conectado neste aparelho; tente de novo.")).toBeVisible();
  expect(await guardados(page)).toEqual([]);
  await page.unroute("**/api/loja/conta/sair");
});

/**
 * Um carrinho neste aparelho com a chave de um pedido de 8 dias atrás (o link já não vale): a resposta do Pagar se perdeu,
 * por exemplo. Devolve a chave antiga. Só no banco de teste: a data recua sem os gatilhos.
 */
async function carrinhoComChaveVencida(page: Page, nome: string, telefone: string): Promise<string> {
  // A chave em texto só existe no aparelho (no banco, só o resumo; Portão 3, M5): pega a que foi no "Pagar".
  let chave = "";
  const pegar = (r: Request) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/loja/pedir") chave = (r.postDataJSON() as { chave: string }).chave;
  };
  page.on("request", pegar);
  const antigo = await pedirEPagar(page, { receber: "retirada", nome, telefone });
  page.off("request", pegar);
  expect(chave).toMatch(/^[A-Za-z0-9_-]{20,100}$/);
  sql(`SET session_replication_role = replica; UPDATE loja_pedido SET criado_em = criado_em - interval '8 days' WHERE pedido_id = ${antigo};`);
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "X-Bacon").getByRole("button", { name: "Adicionar X-Bacon" }).click();
  const janela = page.getByRole("dialog", { name: "X-Bacon" });
  await janela.getByLabel("Ao ponto").check();
  await janela.getByRole("button", { name: /^Adicionar/ }).click();
  await page.evaluate((c) => {
    const k = "emotion-loja-carrinho-v1";
    localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)!), chave: c }));
    // Um aparelho que não lembra desse pedido (a lista dos carrinhos que viraram pedido saiu): só o servidor sabe. Lembrando, a
    // loja troca a chave sozinha antes do Pagar (loja-pagamento.spec.ts, "a resposta do Pagar se perde").
    localStorage.removeItem("emotion-loja-carrinhos-gerados-v1");
  }, chave);
  await page.reload();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await page.getByLabel("Seu nome").fill(nome);
  await page.getByLabel("Telefone com DDD").fill(telefone);
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  return chave;
}
const chaveDoCarrinho = (page: Page) =>
  noArmazenamento(page, () => (JSON.parse(localStorage.getItem("emotion-loja-carrinho-v1") ?? "null") as { chave: string } | null)?.chave ?? null);

test("'Pagar' com a chave de um carrinho cujo pedido já não vale: aviso, a loja troca a chave e o próximo 'Pagar' faz outro pedido", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const chave = await carrinhoComChaveVencida(page, "Ivo Tela", telefoneNovo());
  const pedidos = () => consultar(`SELECT count(*) FROM loja_pedido`);
  const antes = pedidos();
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByText("Este carrinho já virou um pedido. Toque em Pagar de novo para fazer um pedido novo.")).toBeVisible();
  await expect(page).toHaveURL(/\/cardapio/);
  expect(pedidos()).toBe(antes);
  // A chave mudou sozinha; o próximo Pagar faz outro pedido.
  const nova = await chaveDoCarrinho(page);
  expect(nova).not.toBe(chave);
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("situacao-do-pedido")).toHaveText("Aguardando o pagamento");
  expect(Number(pedidos())).toBe(Number(antes) + 1);
  expect(consultar(`SELECT count(*) FROM loja_pedido WHERE chave = loja_chave_resumo('${nova}')`)).toBe("1");
});

test("a troca da chave usa o CÓDIGO da resposta, não o texto: com outra mensagem e o mesmo motivo, a chave troca", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const chave = await carrinhoComChaveVencida(page, "Joana Tela", telefoneNovo());
  // A resposta 409 de verdade, com o texto trocado (o motivo fica).
  await page.route("**/api/loja/pedir", async (rota) => {
    const r = await rota.fetch();
    const j = (await r.json()) as Record<string, unknown>;
    if (r.status() === 409 && j.motivo === "carrinho_encerrado") j.mensagem = "Outro texto qualquer, escrito de outro jeito.";
    await rota.fulfill({ response: r, body: JSON.stringify(j) });
  });
  await page.getByTestId("botao-pagar").click();
  await expect(page.getByText("Outro texto qualquer, escrito de outro jeito.")).toBeVisible();
  await expect.poll(() => chaveDoCarrinho(page)).not.toBe(chave);
  await page.unroute("**/api/loja/pedir");
});

test("conta entra em OUTRA aba e esta paga: o link fica marcado como da conta (pela resposta do servidor) e sai com o 'Sair'", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Aba 1: o cardápio aberto como convidado, com o carrinho pronto.
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Retirar na loja").check();
  await page.getByLabel("Seu nome").fill("Karen Aba");
  await page.getByLabel("Telefone com DDD").fill(telefoneNovo());
  await expect(page.getByText("Tudo certo com o pedido.")).toBeVisible();
  // Aba 2 (mesmo navegador): entra na conta A.
  const aba2 = await page.context().newPage();
  await entrarNaConta(aba2, `tela.acompanhar.aba.${Date.now()}@exemplo.com`, true);
  // Aba 1, sem recarregar, paga: o servidor usa a conta (cookie) e diz isso na resposta.
  await page.getByTestId("botao-pagar").click();
  await expect(page).toHaveURL(/\/pedido\/[A-Za-z0-9_-]{43}$/);
  const segredo = page.url().split("/").at(-1)!;
  expect(await guardados(page)).toEqual([expect.objectContaining({ segredo, daConta: true })]);
  // "Sair" na aba 2: o link sai do aparelho (antes, ficava como se fosse de convidado).
  await aba2.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(aba2.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  // O que está guardado no aparelho é um só (o mesmo armazenamento das duas abas): lido pela aba 2, que não recarrega. A
  // aba 1 recarrega sozinha uma ou duas vezes agora (vigiarAparelho: o "Sair" sobe a geração antes e depois do servidor), e
  // uma leitura nela no meio da recarga morria ("Execution context was destroyed"; CI do PR 636).
  expect(await guardados(aba2)).toEqual([]);
  // A aba 1 continua na página do link, que relê o pedido a cada poucos segundos: depois de mais duas leituras, o link da
  // conta (com nome e endereço) continua fora do aparelho (revisão do PR 353, item 1). Se uma recarga da aba 1 interromper
  // as duas leituras, elas são feitas de novo, inteiras, no documento novo (toPass); um erro de verdade falha sempre.
  await expect(async () => {
    await perguntarDeNovo(page, `/api/loja/pedido/${segredo}`);
  }).toPass({ timeout: 30_000 });
  await expect(page.getByTestId("situacao-do-pedido")).toBeVisible();
  expect(await guardados(aba2)).toEqual([]);
  await aba2.close();
});

test("sair da conta limpa o carrinho inteiro (endereço, nome e a chave); a sessão terminada por fora também; o carrinho do convidado fica", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const email = `tela.acompanhar.carrinho.${Date.now()}@exemplo.com`;
  const montarComEndereco = async () => {
    await page.goto(URL_LOJA + "/cardapio");
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
    await page.getByTestId("barra-do-carrinho").click();
    await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
    await page.getByLabel("Rua", { exact: true }).fill("Rua Particular da Conta A");
    await page.getByLabel("Número (ou S/N)").fill("77");
    await expect.poll(async () => JSON.stringify(await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1")))).toContain("Rua Particular da Conta A");
    return (await chaveDoCarrinho(page))!;
  };
  const carrinhoVazioNaTela = async (chaveAntiga: string) => {
    await page.goto(URL_LOJA + "/cardapio");
    await expect(page.getByTestId("loja-situacao")).toBeVisible();
    await expect.poll(() => chaveDoCarrinho(page)).not.toBe(chaveAntiga);
    expect(JSON.stringify(await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1")))).not.toContain("Rua Particular");
    // Na tela também: nenhum item (a barra do carrinho só aparece com item).
    await expect(page.getByTestId("barra-do-carrinho")).toHaveCount(0);
  };

  // 1. Entrou, montou com endereço, "Sair deste aparelho": o carrinho inteiro sai (o próximo nasce com chave nova).
  await entrarNaConta(page, email, true);
  const chave1 = await montarComEndereco();
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1"))).toBeNull();
  await carrinhoVazioNaTela(chave1);

  // 2. De novo na conta; outro aparelho toca "Sair de todos": ao abrir o cardápio aqui, o carrinho dela some.
  await entrarNaConta(page, email, false);
  const chave2 = await montarComEndereco();
  const outro = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": ipNovo() } });
  const p2 = await outro.newPage();
  await entrarNaConta(p2, email, false);
  await p2.getByRole("button", { name: "Sair de todos os aparelhos" }).click();
  await expect(p2.getByText("Você saiu da conta em todos os aparelhos.")).toBeVisible();
  await outro.close();
  await carrinhoVazioNaTela(chave2);

  // 3. Convidado (nenhuma conta esteve aqui depois da saída): o carrinho fica ao passar por Meu pedido e Sua conta.
  const chave3 = await montarComEndereco();
  await page.goto(URL_LOJA + "/meu-pedido");
  await expect(page.getByTestId("meus-pedidos")).toBeVisible();
  await page.goto(URL_LOJA + "/entrar");
  await expect(page.getByLabel("E-mail")).toBeVisible();
  expect(await chaveDoCarrinho(page)).toBe(chave3);
  expect(JSON.stringify(await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1")))).toContain("Rua Particular da Conta A");
});

/** Monta no cardápio um carrinho de entrega com o endereço dado (o aparelho guarda). */
async function carrinhoComEndereco(page: Page, rua: string) {
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await page.getByTestId("barra-do-carrinho").click();
  await page.getByLabel("Bairro").selectOption({ label: "Centro (exemplo) (R$ 5,00)" });
  await page.getByLabel("Rua", { exact: true }).fill(rua);
  await page.getByLabel("Número (ou S/N)").fill("88");
  await expect.poll(async () => (await page.evaluate(() => localStorage.getItem("emotion-loja-carrinho-v1"))) ?? "").toContain(rua);
  return (await chaveDoCarrinho(page))!;
}
const carrinhoGuardado = async (page: Page) => (await noArmazenamento(page, () => localStorage.getItem("emotion-loja-carrinho-v1"))) ?? "";

test("duas abas: o 'Sair' numa aba e um toque na outra (cardápio de antes): o carrinho de quem saiu não volta", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarNaConta(page, `tela.acompanhar.abas.${Date.now()}@exemplo.com`, true);
  const chave = await carrinhoComEndereco(page, "Rua da Aba Esquecida");
  // A aba 2 sai da conta; a aba 1 continua no cardápio, com o carrinho na memória.
  const aba2 = await page.context().newPage();
  await aba2.goto(URL_LOJA + "/entrar");
  await aba2.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(aba2.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  expect(await carrinhoGuardado(page)).toBe("");
  // Sem ninguém tocar na aba 1: ela recarrega sozinha (evento storage) e larga o carrinho de quem saiu (a rua some da tela).
  await expect(page.getByLabel("Rua", { exact: true })).toBeHidden({ timeout: 10_000 });
  // Um toque na aba 1 (acrescentar um item): nada do carrinho de antes volta ao aparelho.
  await page.bringToFront();
  await expect(async () => {
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await page.waitForTimeout(1_500);
  const guardado = await carrinhoGuardado(page);
  expect(guardado).not.toContain("Rua da Aba Esquecida");
  expect(guardado).not.toContain(chave);
  await aba2.close();
});

test("pedido da conta: o endereço só com a conta dona; depois do 'Sair', o 'Voltar' e o histórico levam à página do pedido só com o bairro; outro aparelho, só o bairro", async ({ page, browser }) => {
  // Resposta do responsável (18/12/2026, decisão 0068): num celular emprestado, quem pega o aparelho depois do "Sair" não vê
  // a rua e o número de quem pediu com a conta.
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarNaConta(page, `tela.acompanhar.endereco.${Date.now()}@exemplo.com`, true);
  await pedirEPagar(page, { receber: "entrega", nome: "", telefone: "" });
  const link = page.url();
  await expect(page.getByTestId("como-receber")).toHaveText("Entrega em Rua Secreta das Palmeiras, 4321 · Centro (exemplo).");
  // Com conta, o aviso do link diz que a rua e o número ficam na conta.
  await expect(page.getByTestId("aviso-do-link")).toContainText("a rua e o número, só quem entrar na sua conta");
  // Outro aparelho, só com o link: o bairro.
  const outro = await browser.newContext({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  try {
    const p2 = await outro.newPage();
    await p2.goto(link);
    await expect(p2.getByTestId("como-receber")).toHaveText("Entrega no bairro Centro (exemplo). A rua e o número aparecem para quem entrar na conta que fez o pedido.");
    expect(await p2.locator("main").innerText()).not.toContain("Palmeiras");
  } finally {
    await outro.close();
  }
  // "Sair deste aparelho" e o "Voltar" até a página do pedido: só o bairro.
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(link);
  await expect(page.getByTestId("como-receber")).toHaveText("Entrega no bairro Centro (exemplo). A rua e o número aparecem para quem entrar na conta que fez o pedido.");
  expect(await page.locator("main").innerText()).not.toContain("Palmeiras");
  // Pelo histórico (o endereço digitado de novo): o mesmo.
  await page.goto(link);
  await expect(page.getByTestId("como-receber")).toContainText("Entrega no bairro Centro (exemplo).");
  expect(await page.locator("main").innerText()).not.toContain("4321");
  await semEstouroDeLargura(page);
});

test("'Voltar' depois do 'Sair': o cardápio que volta da memória do navegador não regrava o carrinho de quem saiu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarNaConta(page, `tela.acompanhar.voltar.${Date.now()}@exemplo.com`, true);
  const chave = await carrinhoComEndereco(page, "Rua do Voltar Esquecido");
  await page.goto(URL_LOJA + "/entrar");
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByText("Você saiu da conta neste aparelho.")).toBeVisible();
  expect(await carrinhoGuardado(page)).toBe("");
  await page.goBack();
  await expect(page).toHaveURL(/\/cardapio/);
  await expect(async () => {
    await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click({ timeout: 2_000 });
  }).toPass({ timeout: 15_000 });
  await page.waitForTimeout(1_500);
  const guardado = await carrinhoGuardado(page);
  expect(guardado).not.toContain("Rua do Voltar Esquecido");
  expect(guardado).not.toContain(chave);
  // O Chromium dos testes não guarda esta página na memória do "Voltar" (ela volta recarregada). Os navegadores que guardam
  // mostram a página de antes e avisam com "pageshow" (persisted): a conta saiu depois (a geração mudou), a página recarrega.
  // Uma marca na própria página: só some se ela recarregar de verdade.
  await page.evaluate(() => {
    (window as unknown as { marcaDoTeste?: number }).marcaDoTeste = 1;
    const k = "emotion-loja-geracao-v1";
    localStorage.setItem(k, String((Number(localStorage.getItem(k)) || 0) + 1));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { marcaDoTeste?: number }).marcaDoTeste ?? "recarregou").catch(() => "recarregando"), { timeout: 10_000 })
    .toBe("recarregou");
});

test("com conta no aparelho, o carrinho só aparece depois de a conta confirmar; se a conta não responde, aparece sem o endereço", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarNaConta(page, `tela.acompanhar.lenta.${Date.now()}@exemplo.com`, true);
  await carrinhoComEndereco(page, "Rua Que Não Aparece");
  // A conta só responde quando o teste deixar, e com erro.
  let liberar = () => undefined as void;
  const resposta = new Promise<void>((ok) => (liberar = ok));
  await page.route("**/api/loja/conta", async (r) => {
    await resposta;
    await r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ erro: "interno", mensagem: "Algo deu errado." }) });
  });
  await page.goto(URL_LOJA + "/cardapio");
  // Antes da resposta: a loja espera a conta ("Carregando"), sem nada do carrinho guardado na tela (nem depois de um tempo).
  await page.waitForTimeout(2_000);
  await expect(page.getByText("Carregando o cardápio…")).toBeVisible();
  await expect(page.getByTestId("barra-do-carrinho")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Rua Que Não Aparece");
  liberar();
  await expect(page.getByTestId("loja-situacao")).toBeVisible();
  // Sem resposta: os itens voltam, sem o endereço.
  await expect(page.getByTestId("barra-do-carrinho")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("barra-do-carrinho").click();
  await expect(page.getByLabel("Rua", { exact: true })).toHaveValue("");
  await expect(page.locator("main")).not.toContainText("Rua Que Não Aparece");
  await page.unroute("**/api/loja/conta");
});

test("o 'Sair' sem rede: a tela diz que a pessoa continua conectada e o botão fica", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarNaConta(page, `tela.acompanhar.semrede.${Date.now()}@exemplo.com`, true);
  await page.route("**/api/loja/conta/sair", (r) => r.abort("internetdisconnected"));
  await page.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(page.getByText("Não conseguimos sair da conta. Você continua conectado neste aparelho; tente de novo.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sair deste aparelho" })).toBeVisible();
  await expect(page.getByTestId("conta-dados")).toBeVisible();
  await page.unroute("**/api/loja/conta/sair");
});

test("só a conferência na gravação (sem evento storage): a geração sobe na própria aba e a gravação do carrinho é recusada", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_LOJA + "/cardapio");
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await expect.poll(() => carrinhoGuardado(page)).toContain("Refrigerante lata");
  const antes = await carrinhoGuardado(page);
  expect(antes).toContain('"quantidade":1');
  // Outra aba (fingida) subiu a geração: na própria aba, o setItem não dispara o evento storage. Daqui em diante, toda
  // gravação do carrinho nesta aba fica anotada na sessionStorage (passa pela recarga).
  await page.evaluate(() => {
    (window as unknown as { marcaDoTeste?: number }).marcaDoTeste = 1;
    const k = "emotion-loja-geracao-v1";
    localStorage.setItem(k, String((Number(localStorage.getItem(k)) || 0) + 1));
    const gravar = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, chave: string, valor: string) {
      if (this === localStorage && chave === "emotion-loja-carrinho-v1") sessionStorage.setItem("teste-gravou-o-carrinho", valor);
      return gravar.call(this, chave, valor);
    };
  });
  // Mais um toque: a aba é de antes, não grava (e recarrega).
  await produto(page, "Refrigerante lata").getByRole("button", { name: "Adicionar Refrigerante lata" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { marcaDoTeste?: number }).marcaDoTeste ?? "recarregou").catch(() => "recarregando"), { timeout: 10_000 })
    .toBe("recarregou");
  expect(await page.evaluate(() => sessionStorage.getItem("teste-gravou-o-carrinho"))).toBeNull();
  // E o carrinho de antes da subida sai do aparelho quando a aba recarrega (a loja o descarta e apaga ao ler).
  await expect.poll(() => carrinhoGuardado(page)).toBe("");
});

test("a geração sobe 3 vezes seguidas (o 'Sair' faz isso): a aba recarrega UMA vez só, sem cancelar a própria recarga", async ({ page }) => {
  // Antes, cada evento storage chamava o reload de novo, que cancelava o anterior; no Chromium, isso às vezes derrubava a aba.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(URL_LOJA + "/cardapio");
  await expect(page.getByTestId("loja-situacao")).toBeVisible();
  const recargas: string[] = [];
  page.on("request", (r) => r.isNavigationRequest() && r.frame() === page.mainFrame() && recargas.push(r.url()));
  let caiu = false;
  page.on("crash", () => (caiu = true));
  // A página nova demora 300 ms a chegar: a de antes fica viva e recebe os 3 eventos (sem isso, às vezes ela já saiu).
  await page.route(URL_LOJA + "/cardapio", async (r) => {
    await new Promise((ok) => setTimeout(ok, 300));
    await r.continue().catch(() => undefined); // a recarga cancelada (o defeito) já não tem a quem responder
  });
  // Como outra aba: a geração sobe e o evento storage chega, 3 vezes, a cada 15 ms (sem esperar: a página vai recarregar).
  await page.evaluate(() => {
    const k = "emotion-loja-geracao-v1";
    for (let i = 0; i < 3; i++)
      setTimeout(() => {
        localStorage.setItem(k, String((Number(localStorage.getItem(k)) || 0) + 1));
        window.dispatchEvent(new StorageEvent("storage", { key: k }));
      }, i * 15);
  });
  await expect.poll(() => recargas.length).toBeGreaterThan(0);
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId("loja-situacao")).toBeVisible();
  expect(caiu).toBe(false);
  expect(recargas).toEqual([URL_LOJA + "/cardapio"]);
  await page.unroute(URL_LOJA + "/cardapio");
});

test("a corrida do 'Sair': a outra aba recebe a conta (pedida antes da saída) só depois de o servidor confirmar; nada da conta fica", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrarNaConta(page, `tela.acompanhar.corrida.${Date.now()}@exemplo.com`, true);
  await carrinhoComEndereco(page, "Rua da Corrida");
  const aba2 = await page.context().newPage();
  await aba2.goto(URL_LOJA + "/entrar");
  // Aba 1: a primeira pergunta "qual a conta?" depois daqui vai ao servidor na hora (o cookie ainda vale: conta A), mas a
  // resposta só chega quando o teste deixar.
  let perguntou = () => undefined as void;
  const jaPerguntou = new Promise<void>((ok) => (perguntou = ok));
  let liberar = () => undefined as void;
  const segura = new Promise<void>((ok) => (liberar = ok));
  let primeira = true;
  await page.route("**/api/loja/conta", async (r) => {
    if (!primeira) return r.continue();
    primeira = false;
    const resposta = await r.fetch();
    perguntou();
    await segura;
    await r.fulfill({ response: resposta });
  });
  // Aba 2: o "Sair" só vai ao servidor depois que a aba 1 já perguntou da conta.
  await aba2.route("**/api/loja/conta/sair", async (r) => {
    await jaPerguntou;
    await r.continue();
  });
  // A marca "uma conta esteve aqui" só vale na geração em que foi posta (guardados.ts). A aba 1 de antes pode gravá-la com
  // a geração velha um instante depois da subida (a mudança ainda não tinha chegado à aba); a loja a ignora. Medido numa
  // falha: {"marca":"g:1","g":"2"}. O que importa: nenhuma marca valendo agora.
  const marca = () =>
    noArmazenamento(page, () => {
      const m = localStorage.getItem("emotion-loja-conta-no-aparelho-v1");
      return m === `g:${localStorage.getItem("emotion-loja-geracao-v1") ?? "0"}` ? m : null;
    });
  await aba2.getByRole("button", { name: "Sair deste aparelho" }).click();
  await expect(aba2.getByText("Você saiu da conta neste aparelho.")).toBeVisible({ timeout: 15_000 });
  // Agora chega à aba 1 a resposta de antes ("conta A"): ela tenta marcar o aparelho e mostrar o carrinho de A.
  liberar();
  await page.waitForTimeout(3_000);
  // Confirmada a saída, a geração subiu de novo: a aba 1 não grava (recarrega) e nada da conta fica no aparelho.
  await expect.poll(marca, { timeout: 15_000 }).toBeNull();
  // O carrinho, como a marca, a aba 1 de antes às vezes grava com a geração velha um instante depois da 2ª subida (falha
  // local de 25/12: {"linhas":[],"endereco":{"rua":"Rua da Corrida",...},"geracao":"1"}). Ao contrário da marca, ele traz o
  // endereço: a loja o apaga ao ler (lerGuardado), quando a aba recarrega pela subida. Por isso a conferência é estrita.
  await expect.poll(() => carrinhoGuardado(page)).not.toContain("Rua da Corrida");
  await page.unroute("**/api/loja/conta");
  // A recarga que a própria aba 1 pediu pode ainda estar a caminho (máquina ocupada, 26/12/2026): ela cancela a ida do teste
  // (net::ERR_ABORTED). Vai de novo até chegar.
  await expect(() => page.goto(URL_LOJA + "/meu-pedido")).toPass({ timeout: 30_000 });
  await expect(page.getByTestId("sem-pedidos")).toBeVisible();
  expect(await marca()).toBeNull();
  await aba2.close();
});
