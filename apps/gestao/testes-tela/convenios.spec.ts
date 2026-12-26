import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { nomeDoMes } from "../../../packages/dominio/src/financeiro-comum";
import { abrirLojaParaOTeste, consultar, entrar, janelaEmGaveta, loginDoCargo, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";
import { BANCO } from "./playwright.config";

// Convênio de almoço para empresas (E21 parte 4, S9, decisão 0047): o cadastro (lista padrão com gaveta, as 6 escolhas,
// revisar antes de salvar, a lista de pessoas e o histórico), o uso no caixa (identificação errada recusada, o desconto
// calculado pelo servidor e o pagamento na fatura da empresa) e as faturas no Financeiro (fechar o mês, registrar o
// pagamento em partes, estornar). Estados carregando, vazio e erro; 390, 1280 e 1440; claro e escuro; quem pode.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Dados = {
  convenioId: number;
  empresa: string;
  pessoa: string;
  cpf: string;
  caixa: string;
  sessaoId: number;
  pedidoDoCaixa: number;
  pedidos: number[];
  mesPassado: string;
  faturaPassadaCentavos: number;
  faturaDesteMesCentavos: number;
};
let d: Dados;
const reais = (c: number) => `R$ ${Math.floor(c / 100).toLocaleString("pt-BR")},${String(c % 100).padStart(2, "0")}`;

test.beforeAll(() => {
  // A loja aberta só enquanto os pedidos são lançados; o horário volta como estava.
  abrirLojaParaOTeste();
  let saida: string;
  try {
    saida = execFileSync("pnpm", ["exec", "tsx", "apps/gestao/testes-tela/convenios-dados.ts"], {
      cwd: join(import.meta.dirname, "..", "..", ".."),
      env: { ...process.env, DATABASE_URL: BANCO },
      encoding: "utf8",
    });
  } finally {
    voltarHorarioDaLoja();
  }
  d = JSON.parse(saida.trim().split("\n").at(-1)!) as Dados;
});

test.afterAll(() => {
  // Não deixa pedido nem caixa aberto para os outros arquivos.
  sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(ARRAY[${[d.pedidoDoCaixa, ...d.pedidos].join(",")}]::int[]), 'cancelado', (SELECT id FROM usuario WHERE login = 'gerente')
       ON CONFLICT (pedido_id) DO NOTHING`);
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
       SELECT id, 0, '{}', 0, '{}', 'tela-conv-' || id, operador_id FROM caixa_sessao WHERE id = ${d.sessaoId} AND fechada_em IS NULL`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${d.sessaoId} AND fechada_em IS NULL`);
});

const gaveta = (page: Page) => page.getByTestId("janela-convenio");

test.describe("Convênios de empresas (cadastro)", () => {
  test("lista com a situação; novo convênio com revisar antes de salvar; pessoas com o CPF só no final; mudança vira versão com motivo", async ({ page }) => {
    await entrar(page, loginDoCargo("dono"), true);
    await page.goto("/convenios");
    await expect(page.getByRole("heading", { level: 1, name: "Convênios de empresas" })).toBeAttached();
    const linha = page.getByTestId(`convenio-${d.convenioId}`);
    await expect(linha).toContainText(d.empresa);
    await expect(linha).toContainText("Vigente");
    await expect(linha).toContainText("A empresa (fatura)");

    // Novo convênio: a gaveta com as abas; o erro leva à aba certa.
    const nome = `Metalúrgica Tela ${Date.now() % 100000}`;
    await page.getByTestId("novo-convenio").click();
    const g = gaveta(page);
    await janelaEmGaveta(page, g);
    await g.getByTestId("empresa").fill(nome);
    await g.getByTestId("revisar-convenio").click();
    await expect(g.getByText("Percentual do desconto: um número inteiro de 1 a 100.")).toBeVisible();
    await expect(g.getByRole("tab", { name: "Regras" })).toHaveAttribute("aria-selected", "true");
    await g.getByTestId("porcento").fill("15");
    await g.getByTestId("revisar-convenio").click();
    await expect(g.getByTestId("revisao-do-convenio")).toContainText("15% de desconto");
    await g.getByTestId("confirmar-convenio").click();
    await expect(page.getByText(`Convênio de ${nome} criado.`)).toBeVisible();

    // Pessoas: o CPF aparece só no final; o documento inteiro não volta.
    await g.getByRole("tab", { name: /^Pessoas/ }).click();
    await g.getByTestId("nome-pessoa").fill("Ana Teste Tela");
    await g.getByTestId("documento-pessoa").fill("390.533.447-05");
    await g.getByTestId("salvar-pessoa").click();
    await expect(g.getByTestId("lista-de-pessoas")).toContainText("Ana Teste Tela");
    await expect(g.getByTestId("lista-de-pessoas")).toContainText("CPF final 05");
    await expect(g).not.toContainText("390.533.447");
    await g.getByTestId("lista-colada").fill("Bruno Tela; 111.444.777-35\nCarla Tela; 000");
    await g.getByTestId("colar-pessoas").click();
    await expect(g.getByText(/Linha 2: CPF inválido/)).toBeVisible();
    await g.getByTestId("lista-colada").fill("Bruno Tela; 111.444.777-35");
    await g.getByTestId("colar-pessoas").click();
    await expect(g.getByText("1 pessoa entrou na lista.")).toBeVisible();
    await g.getByRole("button", { name: "Tirar Bruno Tela da lista" }).click();
    await expect(g.getByTestId("lista-de-pessoas").locator("li", { hasText: "Bruno Tela" })).toContainText("Saiu da lista");

    // Mudar a regra: versão nova com motivo; o histórico guarda as duas.
    await g.getByRole("tab", { name: "Regras" }).click();
    await g.getByTestId("porcento").fill("12");
    await g.getByTestId("revisar-convenio").click();
    await g.getByTestId("confirmar-convenio").click();
    await expect(g.getByText("Escreva o motivo da mudança (fica no histórico).")).toBeVisible();
    await g.getByTestId("motivo-convenio").fill("Renegociado na tela");
    await g.getByTestId("confirmar-convenio").click();
    await expect(page.getByText(`Convênio de ${nome} atualizado (versão 2).`)).toBeVisible();
    await g.getByRole("tab", { name: "Histórico" }).click();
    await expect(g.getByTestId("historico-do-convenio").locator("li")).toHaveCount(2);
    await expect(g.getByTestId("historico-do-convenio")).toContainText("Renegociado na tela");
    await page.keyboard.press("Escape");
    await expect(g).toHaveCount(0);
    await expect(page.locator("#convenios tr", { hasText: nome })).toContainText("12% de desconto");
    await semEstouroDeLargura(page);
  });

  test("pedidos de vínculo da loja online: aguardando com o e-mail mascarado; aprovar e desfazer ficam com autor; recusar", async ({ page }) => {
    // Duas contas fictícias da loja online pedem o vínculo com a mesma pessoa (só a dona de verdade deve ser aprovada).
    const pessoa = consultar(`SELECT id FROM convenio_pessoa WHERE convenio_id = ${d.convenioId} ORDER BY id LIMIT 1`);
    const sufixo = Date.now() % 1000000;
    // Cada pedido tem o seu código (o que a pessoa vê na conta dela e informa à loja).
    const codigos = ["K7Q-4MP", "R2D-9XY"];
    const pedidos = [`maria.${sufixo}@exemplo.com`, `outro.${sufixo}@exemplo.com`].map((email, i) =>
      consultar(`WITH c AS (INSERT INTO cliente_conta DEFAULT VALUES RETURNING id),
                      dd AS (INSERT INTO cliente_dados (conta_id, nome, email, telefone) SELECT id, 'Cliente Tela', '${email}', '32999990000' FROM c)
                 INSERT INTO cliente_convenio_pedido (conta_id, convenio_id, pessoa_id, codigo) SELECT id, ${d.convenioId}, ${pessoa}, '${codigos[i]}' FROM c RETURNING id`),
    );
    await entrar(page, loginDoCargo("dono"), true);
    await page.goto("/convenios");
    const secao = page.getByTestId("pedidos-de-vinculo");
    await expect(secao.getByRole("heading", { level: 2 })).toContainText(/\d+ aguardando/);
    const certo = secao.getByTestId(`vinculo-${pedidos[0]}`);
    const errado = secao.getByTestId(`vinculo-${pedidos[1]}`);
    await expect(certo).toContainText(d.pessoa);
    await expect(certo).toContainText(`ma***@exemplo.com`);
    await expect(certo).toContainText("Aguardando");
    await expect(secao).not.toContainText(`maria.${sufixo}`);
    // O código não aparece na gestão: quem aprova digita o que a pessoa informou.
    await expect(secao).not.toContainText(codigos[0]!);

    const aprovarCerto = certo.getByRole("button", { name: `Aprovar o vínculo de ${d.pessoa} (${d.empresa})` });
    await expect(aprovarCerto).toBeDisabled();
    await certo.getByLabel(`Código que ${d.pessoa} informou`).fill("ZZZ-ZZZ");
    await aprovarCerto.click();
    await expect(secao.getByText("O código não confere com o deste pedido.", { exact: false })).toBeVisible();
    await expect(certo).toContainText("Aguardando");
    // Digitado em minúsculas e sem o traço: confere.
    await certo.getByLabel(`Código que ${d.pessoa} informou`).fill("k7q4mp");
    await aprovarCerto.click();
    await expect(secao.getByRole("status")).toHaveText(`Vínculo de ${d.pessoa} aprovado.`);
    await expect(certo).toContainText("Ligado");
    await expect(certo).toContainText(/Aprovado por .+ em /);
    // A outra conta da mesma pessoa: o aviso para desfazer antes; recusar.
    await expect(errado).toContainText("Outra conta já está ligada a esta pessoa");
    await errado.getByRole("button", { name: /^Recusar o vínculo/ }).click();
    await expect(errado).toContainText("Recusado");
    await expect(errado.getByRole("button")).toHaveCount(0);
    // Desfazer o vínculo: fica registrado quem desfez.
    await certo.getByRole("button", { name: /^Desfazer o vínculo/ }).click();
    await expect(certo).toContainText("Desfeito");
    await expect(certo).toContainText(/desfeito por .+ em /);
    expect(consultar(`SELECT motivo || ':' || (por IS NOT NULL) FROM cliente_convenio_fim WHERE pedido_id = ${pedidos[0]}`)).toBe("gestao:true");
    await semEstouroDeLargura(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await semEstouroDeLargura(page);
  });

  test("carregando, erro com \"Tentar de novo\" e vazio", async ({ page }) => {
    let modo: "erro" | "vazio" = "erro";
    await page.route("**/api/convenios", async (rota) => {
      await new Promise((r) => setTimeout(r, 600));
      if (modo === "erro") return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler os convênios." }) });
      return rota.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });
    await entrar(page, loginDoCargo("administrador"), true);
    await page.goto("/convenios");
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler os convênios.");
    modo = "vazio";
    await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByText("Nenhum convênio ainda.")).toBeVisible();
  });
});

test.describe("No caixa", () => {
  test("a pessoa se identifica; CPF errado é recusado; o servidor calcula o desconto e o valor vai para a fatura da empresa", async ({ page }) => {
    await entrar(page, d.caixa);
    await page.goto(`/caixa/receber?pedido=${d.pedidoDoCaixa}`);
    const conta = page.getByTestId("janela-conta");
    await janelaEmGaveta(page, conta);
    await expect(conta.getByTestId("total-da-conta")).toHaveText("R$ 32,00");
    // Sem o convênio, a forma "Fatura da empresa" nem aparece.
    await expect(conta.getByRole("button", { name: "Fatura da empresa", exact: true })).toHaveCount(0);
    await conta.getByRole("button", { name: "Desconto ou cortesia" }).click();
    await conta.getByRole("group", { name: "Tipo de desconto" }).getByRole("button", { name: "Convênio" }).click();
    await conta.getByTestId("convenio-empresa").selectOption({ label: d.empresa });
    await expect(conta.getByTestId("convenio-regra")).toContainText("10% de desconto");
    await expect(conta.getByTestId("convenio-regra")).toContainText("a empresa paga na fatura do mês");
    // O limite no meio da frase: só a primeira letra vira minúscula (o "R$" continua maiúsculo).
    await expect(conta.getByTestId("convenio-regra")).toContainText("; até R$ 100,00 por dia, por pessoa.");
    // Um só item que vale: ele já vem marcado como da pessoa do convênio.
    await expect(conta.getByTestId("itens-do-convenio").getByRole("checkbox")).toBeChecked();
    await conta.getByTestId("convenio-identificacao").fill("111.444.777-35");
    await conta.getByTestId("aplicar-desconto").click();
    await expect(conta.getByText(/Não encontrado na lista do convênio/)).toBeVisible();
    await conta.getByTestId("convenio-identificacao").fill(d.cpf);
    await conta.getByTestId("aplicar-desconto").click();
    await expect(conta.getByText(`Convênio de ${d.empresa} aplicado.`)).toBeVisible();
    await expect(conta.getByTestId("total-da-conta")).toHaveText("R$ 28,80");
    await expect(conta.getByTestId("itens-da-conta")).toContainText(`Convênio ${d.empresa} (10%)`);
    // A forma "Fatura da empresa" já vem escolhida, no valor que cabe nela.
    await expect(conta.getByRole("button", { name: "Fatura da empresa", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(conta.getByTestId("fatura-explica")).toContainText(d.pessoa);
    await expect(conta.getByTestId("valor-pagar")).toHaveValue("28,80");
    await conta.getByTestId("confirmar-receber").click();
    await expect(page.getByText(/conta paga/)).toBeVisible();
    await semEstouroDeLargura(page);
  });
});

test.describe("Faturas das empresas (Financeiro)", () => {
  test("este mês soma o consumo; o mês passado fecha, recebe em partes e estorna o pagamento lançado errado", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro/faturas");
    await expect(page.getByRole("heading", { level: 1, name: "Faturas das empresas" })).toBeAttached();
    const linha = page.getByTestId(`fatura-${d.convenioId}`);
    await expect(linha).toContainText("Mês em andamento");
    // Este mês: o almoço dos dados mais o da tela do caixa (R$ 28,80).
    await expect(linha).toContainText(reais(d.faturaDesteMesCentavos + 2880));

    // Mês passado: para fechar.
    await page.getByRole("button", { name: /^Mês/ }).click();
    await page.getByRole("menuitemradio", { name: nomeDoMes(d.mesPassado) }).click();
    await expect(linha).toContainText("Para fechar");
    await linha.getByRole("button", { name: `Ver a fatura de ${d.empresa}` }).focus();
    await page.keyboard.press("Enter");
    const g = page.getByTestId("janela-fatura");
    await janelaEmGaveta(page, g);
    await expect(g.getByTestId("consumo-da-fatura")).toHaveText(reais(d.faturaPassadaCentavos));
    await expect(g.getByTestId("por-pessoa")).toContainText(d.pessoa);
    await expect(g.getByTestId("pedidos-da-fatura")).toContainText(`pedido ${d.pedidos[0]}`);
    await g.getByTestId("fechar-fatura").click();
    await expect(g.getByText(`Fatura de ${nomeDoMes(d.mesPassado)} fechada.`)).toBeVisible();
    await expect(g.getByTestId("falta-da-fatura")).toHaveText(reais(d.faturaPassadaCentavos));
    // Em partes; o estorno devolve o que falta.
    await g.getByTestId("valor-quitacao").fill("20,00");
    await g.getByTestId("registrar-pagamento").click();
    await expect(g.getByText("Pagamento de R$ 20,00 registrado.")).toBeVisible();
    await expect(g.getByTestId("falta-da-fatura")).toHaveText(reais(d.faturaPassadaCentavos - 2000));
    await g.getByRole("button", { name: "Estornar o pagamento de R$ 20,00" }).click();
    await g.getByTestId("motivo-estorno").fill("Lançado errado na tela");
    await g.getByTestId("confirmar-estorno").click();
    await expect(g.getByText("Pagamento estornado: o valor voltou a faltar.")).toBeVisible();
    await expect(g.getByTestId("falta-da-fatura")).toHaveText(reais(d.faturaPassadaCentavos));
    await g.getByTestId("valor-quitacao").fill(reais(d.faturaPassadaCentavos).replace("R$ ", ""));
    await g.getByTestId("registrar-pagamento").click();
    await expect(g.getByTestId("falta-da-fatura")).toHaveText("R$ 0,00");
    await expect(g.getByTestId("registrar-pagamento")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(g).toHaveCount(0);
    await expect(linha).toContainText("Paga");
  });

  test("carregando, erro com \"Tentar de novo\" e vazio", async ({ page }) => {
    let modo: "erro" | "vazio" = "erro";
    await page.route("**/api/financeiro/faturas*", async (rota) => {
      if (new URL(rota.request().url()).pathname !== "/api/financeiro/faturas") return rota.fallback();
      await new Promise((r) => setTimeout(r, 600));
      if (modo === "erro") return rota.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ mensagem: "Falha de teste ao ler as faturas." }) });
      return rota.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mes: "2026-12", mesAberto: true, faturas: [], podeGerenciar: true }) });
    });
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/financeiro/faturas");
    await expect(page.getByTestId("lista-carregando")).toBeVisible();
    await expect(page.getByTestId("lista-erro")).toContainText("Falha de teste ao ler as faturas.");
    modo = "vazio";
    await page.getByTestId("lista-erro").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByText("Nenhuma empresa com convênio pago pela empresa.")).toBeVisible();
  });
});

test("tamanhos (390, 1280, 1440) e temas (claro e escuro): sem estouro, cartões no celular", async ({ page }) => {
  for (const [login, caminho, lista, doisFatores] of [
    // O financeiro também entra com o segundo fator (decisão 0041, item 9).
    [loginDoCargo("financeiro"), "/financeiro/faturas", "#faturas", true],
    [loginDoCargo("gerente_geral"), "/convenios", "#convenios", true],
  ] as const) {
    await page.context().clearCookies();
    await entrar(page, login, doisFatores);
    for (const tema of ["claro", "escuro"] as const) {
      sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${login}'`);
      for (const largura of [390, 1280, 1440]) {
        await page.setViewportSize({ width: largura, height: 900 });
        await page.goto(caminho);
        await expect(page.locator("html")).toHaveAttribute("data-tema", tema);
        await expect(page.locator(lista)).toBeVisible();
        await semEstouroDeLargura(page);
        if (largura === 390) await expect(page.locator(`${lista} tbody`)).toHaveCount(0);
      }
    }
    sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${login}'`);
  }
});

test.describe("quem pode", () => {
  for (const cargo of ["gerente", "caixa", "supervisor"])
    test(`${cargo} é recusado nas duas telas e na API`, async ({ page }) => {
      await entrar(page, loginDoCargo(cargo));
      for (const caminho of ["/convenios", "/financeiro/faturas"]) {
        await page.goto(caminho);
        await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
      }
      for (const api of ["/api/convenios", `/api/convenios/convenio?id=${d.convenioId}`, "/api/financeiro/faturas", `/api/financeiro/faturas/extrato?convenio=${d.convenioId}&mes=${d.mesPassado}`])
        expect((await page.request.get(api)).status(), api).toBe(403);
    });

  test("o financeiro vê as faturas, mas não o cadastro dos convênios", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await page.goto("/convenios");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    expect((await page.request.get("/api/convenios")).status()).toBe(403);
    expect((await page.request.post("/api/convenios", { data: {} })).status()).toBe(403);
  });
});
