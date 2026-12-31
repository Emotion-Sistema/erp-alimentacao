import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, loginDoCargo, nomesDoMenu, semEstouroDeLargura } from "./ajudas";
import { lerDados, rodarDados } from "./rodar-dados";
import { reais } from "../../../packages/dominio/src/dinheiro-comum";
import { taxaDoValor } from "../../../packages/dominio/src/financeiro-valores-a-receber-comum";

// Valores a receber (E30 PR 12, decisão 0079, adendo do PR 11; D71 a D85): a agenda (o que cai em cada dia e forma, o que está
// sem taxa à parte e em destaque, nunca como zero; o "calculando" em destaque), o cadastro das taxas em versões (a gaveta com o
// histórico), a proteção do envio (a resposta perdida, a taxa já cadastrada) e quem pode (o caixa e o gerente não veem nada).
// Só dados e taxas FICTÍCIOS (a-receber-dados.ts e a própria tela).

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

type Dados = { dia: string; totem: { quantidade: number; brutoCentavos: number; valores: number[] }; online: { quantidade: number; brutoCentavos: number } };
let d: Dados;
test.beforeAll(() => {
  d = lerDados<Dados>("a-receber-dados.ts", ["vendas"]);
});
const worker = () => rodarDados("a-receber-dados.ts", ["worker"]);
const maisDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const curta = (dia: string) => dia.split("-").reverse().join("/");
/** O bruto sem taxa de uma maquininha, como o banco soma (o previsto que vale de cada valor a receber). */
const semTaxaNoBanco = (maquininha: string) =>
  Number(
    consultar(`SELECT coalesce(sum(r.bruto_centavos), 0) FROM fin_recebivel r
      CROSS JOIN LATERAL (SELECT x.taxa_id FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
      WHERE r.maquininha = '${maquininha}' AND a.taxa_id IS NULL`),
  );
const regras = (maquininha: string) => consultar(`SELECT count(*) FROM fin_taxa WHERE maquininha = '${maquininha}'`);
async function abrirTela(page: Page, aba = "") {
  await page.goto(`/financeiro/valores-a-receber${aba}`);
  await expect(page.getByRole("heading", { level: 1, name: "Valores a receber" })).toBeAttached();
}
/** O envio chega ao servidor e grava, mas a resposta se perde (como a rede caindo na volta). */
async function perderAResposta(page: Page, caminho: string) {
  await page.route(`**${caminho}`, async (r) => {
    if (r.request().method() !== "POST" || new URL(r.request().url()).pathname !== caminho) return r.fallback();
    expect((await r.fetch()).ok()).toBe(true);
    await r.abort("internetdisconnected");
  });
}

test("o que está sem taxa fica à parte e em destaque, com \"Taxa não cadastrada\", nunca como zero; nada calculando", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page);
  const bloco = page.getByTestId("sem-taxa");
  await expect(bloco).toBeVisible();
  const totem = bloco.getByTestId("sem-taxa-totem-credito-todas");
  await expect(totem).toContainText("Taxa não cadastrada");
  await expect(totem).toContainText(reais(semTaxaNoBanco("totem")));
  await expect(totem).toContainText(curta(d.dia));
  await expect(bloco.getByTestId("sem-taxa-online-credito-todas")).toContainText(reais(semTaxaNoBanco("online")));
  // Nunca como zero: a linha não mostra taxa nem líquido.
  await expect(totem).not.toContainText("R$ 0,00");
  await expect(page.getByTestId("aviso-calculando")).toHaveCount(0);
});

test("cadastrar a taxa pela linha do que está sem taxa; o \"calculando\" em destaque até o worker; depois o dia com bruto, taxa e líquido", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page);
  await page.getByTestId("cadastrar-taxa-totem-credito-todas").click();
  const form = page.getByTestId("janela-formulario-da-taxa");
  await janelaEmGaveta(page, form);
  // A regra já vem escolhida: totem, crédito, todas as bandeiras (no totem só existe essa).
  await expect(form.getByTestId("campo-maquininha")).toHaveValue("totem");
  await expect(form.getByTestId("campo-forma")).toHaveValue("credito");
  await expect(form.getByTestId("campo-forma")).toBeDisabled();
  await expect(form.getByTestId("campo-bandeira")).toHaveValue("");
  // Nenhum número de taxa que pareça de verdade nos exemplos (só o claramente fictício).
  await form.getByRole("button", { name: "Mostrar todos os exemplos" }).click();
  expect(await form.textContent()).not.toMatch(/\b[0-5],\d{1,2}\s?%/);
  await form.getByTestId("campo-empresa").fill("Empresa fictícia do totem");
  await form.getByTestId("campo-taxa").fill("2,5");
  await form.getByTestId("campo-prazo").fill("3");
  await form.getByTestId("campo-desde").fill(maisDias(d.dia, -10));
  await form.getByTestId("salvar-taxa").click();
  const gaveta = page.getByTestId("janela-taxa");
  await expect(gaveta.getByTestId("taxa-de-hoje")).toContainText("2,5%, cai em 3 dias");
  await gaveta.getByRole("tab", { name: "Versões" }).click();
  await expect(gaveta.getByTestId("versao-1")).toContainText("Versão 1: 2,5%");
  await gaveta.getByRole("button", { name: "Fechar" }).first().click();
  // O worker ainda não passou: o sistema está calculando (em destaque), e as vendas continuam sem taxa até lá.
  await expect(page.getByTestId("aviso-calculando")).toContainText(/Calculando \d+ venda/);
  await expect(page.getByTestId("aviso-calculando")).toContainText("cerca de 20 minutos");
  await expect(page.getByTestId("sem-taxa-totem-credito-todas")).toBeVisible();
  // A taxa vale desde 10 dias antes das vendas, e o worker ainda não passou (revisão do PR 792, M1): a linha diz que já foi
  // cadastrada e que está calculando, nunca que a versão começa depois das vendas.
  await expect(page.getByTestId("situacao-totem-credito-todas")).toHaveText("A taxa já foi cadastrada. Calculando: os valores aparecem em alguns minutos.");
  // A volta do worker; "Ler de novo": nada calculando, o totem saiu do "sem taxa" (o online continua).
  worker();
  await page.getByTestId("ler-de-novo").click();
  await expect(page.getByTestId("aviso-calculando")).toHaveCount(0);
  await expect(page.getByTestId("sem-taxa-totem-credito-todas")).toHaveCount(0);
  await expect(page.getByTestId("sem-taxa-online-credito-todas")).toBeVisible();
  // As vendas de 100 dias atrás caem 3 dias depois: nos últimos 12 meses, o dia com bruto, taxa e líquido (a taxa por venda).
  await page.getByRole("button", { name: "Últimos 12 meses" }).click();
  const cai = maisDias(d.dia, 3);
  const taxa = d.totem.valores.reduce((t, v) => t + taxaDoValor(v, 2500), 0);
  const linha = page.getByTestId(`dia-${cai}`);
  await expect(linha).toContainText(reais(d.totem.brutoCentavos));
  await expect(linha).toContainText(reais(taxa));
  await expect(linha).toContainText(reais(d.totem.brutoCentavos - taxa));
  await linha.getByRole("button", { name: `Abrir o dia ${curta(cai)}` }).click();
  const dia = page.getByTestId("janela-dia");
  await expect(dia.getByTestId("itens-do-dia").locator("li")).toHaveCount(d.totem.quantidade);
  await expect(dia.getByTestId("itens-do-dia")).toContainText("2,5% (Empresa fictícia do totem, versão 1)");
});

test("mudar a taxa grava uma versão nova; a gaveta mostra o histórico das duas, com o motivo; nada se apaga", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, "?aba=taxas");
  await page.getByRole("button", { name: /^Abrir a taxa Totem, crédito/ }).click();
  const gaveta = page.getByTestId("janela-taxa");
  await gaveta.getByTestId("mudar-taxa").click();
  const form = page.getByTestId("janela-formulario-da-taxa");
  await expect(form.getByTestId("campo-taxa")).toHaveValue("2,5");
  await form.getByTestId("salvar-taxa").click();
  await expect(form.getByTestId("erro-da-taxa")).toContainText("motivo");
  await form.getByTestId("campo-taxa").fill("3");
  await form.getByTestId("campo-motivo").fill("Contrato novo (fictício)");
  await form.getByTestId("salvar-taxa").click();
  await expect(gaveta.getByTestId("aviso-da-taxa")).toContainText("Versão 2 gravada");
  await expect(gaveta.getByTestId("taxa-de-hoje")).toContainText("3%, cai em 3 dias");
  await gaveta.getByRole("tab", { name: "Versões" }).click();
  await expect(gaveta.getByTestId("versao-2")).toContainText("Versão 2: 3%");
  await expect(gaveta.getByTestId("versao-2")).toContainText("Motivo: Contrato novo (fictício)");
  await expect(gaveta.getByTestId("versao-1")).toContainText("Versão 1: 2,5%");
  expect(consultar("SELECT count(*) FROM fin_taxa_versao v JOIN fin_taxa t ON t.id = v.taxa_id WHERE t.maquininha = 'totem'")).toBe("2");
  await gaveta.getByRole("button", { name: "Fechar" }).first().click();
  // A versão nova muda o que vale para as vendas de antes: o sistema calcula de novo (em destaque na agenda).
  await page.getByRole("tab", { name: "Agenda" }).click();
  await expect(page.getByTestId("aviso-calculando")).toBeVisible();
  worker();
});

test("a resposta perdida no cadastro: a lista avisa, Conferir abre o mesmo conteúdo e grava uma regra só; a mesma regra de novo leva à que existe", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, "?aba=taxas");
  await page.getByTestId("cadastrar-taxa").click();
  let form = page.getByTestId("janela-formulario-da-taxa");
  await form.getByTestId("campo-maquininha").selectOption("online");
  await expect(form.getByTestId("campo-bandeira")).toBeDisabled();
  await form.getByTestId("campo-empresa").fill("Empresa fictícia da loja online");
  await form.getByTestId("campo-taxa").fill("4,321");
  await form.getByTestId("campo-prazo").fill("12");
  // A taxa da loja online começa um dia DEPOIS das vendas dela (M1: a linha do sem taxa diz isso).
  await form.getByTestId("campo-desde").fill(maisDias(d.dia, 1));
  await perderAResposta(page, "/api/financeiro/taxas");
  await form.getByTestId("salvar-taxa").click();
  await expect(form.getByTestId("erro-da-taxa")).toContainText("Sem conexão com o servidor.");
  expect(regras("online")).toBe("1");
  await page.unroute("**/api/financeiro/taxas");
  await form.getByRole("button", { name: "Cancelar" }).click();
  await form.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(page.getByTestId("aviso-cadastro-pendente")).toBeVisible();
  await page.getByTestId("conferir-cadastro-pendente").click();
  form = page.getByTestId("janela-formulario-da-taxa");
  await expect(form.getByTestId("aviso-pendente")).toBeVisible();
  await expect(form.getByTestId("campo-taxa")).toHaveValue("4,321");
  await form.getByTestId("salvar-taxa").dblclick();
  await expect(page.getByTestId("janela-taxa").getByTestId("taxa-de-hoje")).toContainText("4,321%, cai em 12 dias");
  expect(regras("online")).toBe("1");
  expect(consultar("SELECT count(*) FROM fin_taxa_versao v JOIN fin_taxa t ON t.id = v.taxa_id WHERE t.maquininha = 'online'")).toBe("1");
  await page.getByTestId("janela-taxa").getByRole("button", { name: "Fechar" }).first().click();
  await expect(page.getByTestId("aviso-cadastro-pendente")).toHaveCount(0);
  // A mesma regra de novo (outra chave): "já cadastrada", com o botão para abrir a que existe; nada entra.
  await page.getByTestId("cadastrar-taxa").click();
  form = page.getByTestId("janela-formulario-da-taxa");
  await form.getByTestId("campo-maquininha").selectOption("online");
  await form.getByTestId("campo-empresa").fill("Outra empresa fictícia");
  await form.getByTestId("campo-taxa").fill("1");
  await form.getByTestId("campo-prazo").fill("1");
  await form.getByTestId("salvar-taxa").click();
  await expect(form.getByTestId("erro-da-taxa")).toContainText("já está cadastrada");
  await form.getByTestId("abrir-taxa-existente").click();
  await expect(page.getByTestId("janela-taxa").getByTestId("taxa-de-hoje")).toContainText("4,321%");
  expect(regras("online")).toBe("1");
  await expect(page.getByTestId("aviso-cadastro-pendente")).toHaveCount(0);
  worker();
  // Depois do worker, as vendas do online continuam sem taxa: a versão começa depois delas (M1).
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Agenda" }).click();
  await expect(page.getByTestId("situacao-online-credito-todas")).toContainText("a versão cadastrada começa depois dessas vendas");
});

test("o formulário recusa em vez de cortar (L1), pede vírgula (L2) e não repete o % (L3)", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page, "?aba=taxas");
  await page.getByTestId("cadastrar-taxa").click();
  const form = page.getByTestId("janela-formulario-da-taxa");
  await form.getByTestId("campo-empresa").fill("Empresa fictícia do caixa");
  await form.getByTestId("campo-prazo").fill("2");
  await form.getByTestId("campo-taxa").fill("2.5");
  await form.getByTestId("salvar-taxa").click();
  await expect(form.getByTestId("erro-da-taxa")).toHaveText("Use vírgula, não ponto (exemplo: 2,5).");
  await form.getByTestId("campo-taxa").fill("2%");
  await expect(form).toContainText("2%");
  expect(await form.textContent()).not.toContain("2%%");
  // Com espaços na frente, o campo guarda tudo (nada cortado em silêncio) e a taxa vale; o prazo de 4 dígitos é recusado.
  await form.getByTestId("campo-taxa").fill("   12,345");
  await expect(form.getByTestId("campo-taxa")).toHaveValue("   12,345");
  await form.getByTestId("campo-prazo").fill("1000");
  await expect(form.getByTestId("campo-prazo")).toHaveValue("1000");
  await form.getByTestId("salvar-taxa").click();
  await expect(form.getByTestId("erro-da-taxa")).toHaveText("O prazo vai de 0 a 365 dias.");
  expect(regras("caixa")).toBe("0");
});

test("a leitura que falha com números na tela: o erro com \"Tentar de novo\" e o aviso de que são da leitura anterior (M2)", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  await abrirTela(page);
  await expect(page.getByTestId("agenda")).toBeVisible();
  await page.route("**/api/financeiro/valores-a-receber?*", (r) => r.abort("internetdisconnected"));
  await page.getByRole("button", { name: "Últimos 12 meses" }).click();
  const aviso = page.getByTestId("erro-com-dados-anteriores");
  await expect(aviso).toContainText("Sem conexão com o servidor.");
  await expect(aviso).toContainText("Os números abaixo são da leitura anterior");
  await expect(page.getByTestId("agenda")).toBeVisible();
  await page.unroute("**/api/financeiro/valores-a-receber?*");
  await aviso.getByTestId("tentar-de-novo").click();
  await expect(page.getByTestId("erro-com-dados-anteriores")).toHaveCount(0);
  await expect(page.getByTestId(`dia-${maisDias(d.dia, 3)}`)).toBeVisible();
});

test("quem vê e não cadastra: sem o botão de cadastrar, sem o Mudar, e o que está sem taxa diz quem cadastra", async ({ page }) => {
  await entrar(page, loginDoCargo("financeiro"));
  // O servidor diria que a pessoa não pode cadastrar (financeiro.gerenciar): a tela só esconde.
  await page.route("**/api/financeiro/taxas", async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const resposta = await r.fetch();
    await r.fulfill({ response: resposta, json: { ...(await resposta.json()), podeGerenciar: false } });
  });
  // Uma venda nova sem taxa: o online já tem taxa; o débito do caixa (sem regra) aparece se houver; senão, nenhuma linha.
  await abrirTela(page);
  await expect(page.getByTestId("cadastrar-taxa")).toHaveCount(0);
  await expect(page.locator('[data-testid^="cadastrar-taxa-"]')).toHaveCount(0);
  await page.getByRole("tab", { name: /^Taxas do cartão/ }).click();
  await page.getByRole("button", { name: /^Abrir a taxa Totem, crédito/ }).click();
  await expect(page.getByTestId("janela-taxa").getByTestId("dados-da-taxa")).toBeVisible();
  await expect(page.getByTestId("mudar-taxa")).toHaveCount(0);
});

for (const cargo of ["caixa", "gerente"])
  test(`${cargo} não vê o item do menu nem a tela, e a API recusa`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo));
    const nomes = await nomesDoMenu(page);
    expect(nomes.length).toBeGreaterThan(0);
    expect(nomes).not.toContain("Valores a receber");
    expect(nomes).not.toContain("A receber");
    await page.goto("/financeiro/valores-a-receber");
    await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
    await expect(page.getByTestId("valores-a-receber")).toHaveCount(0);
    expect((await page.request.get("/api/financeiro/valores-a-receber")).status()).toBe(403);
    expect((await page.request.get("/api/financeiro/taxas")).status()).toBe(403);
    const cadastrar = await page.request.post("/api/financeiro/taxas", {
      data: { chave: `tela-recusa-${cargo}-xxxxxxxxxxxx`, maquininha: "caixa", forma: "debito", bandeira: null, empresa: "Não pode", taxaMilesimos: 1, prazoDias: 1, vigenteDesde: d.dia },
    });
    expect(cadastrar.status()).toBe(403);
  });

test.describe("no celular", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("a agenda e as taxas sem estouro de largura, e o botão flutuante de cadastrar", async ({ page }) => {
    await entrar(page, loginDoCargo("financeiro"));
    await abrirTela(page);
    await expect(page.getByTestId("agenda")).toBeVisible();
    await semEstouroDeLargura(page);
    await page.getByRole("tab", { name: /^Taxas do cartão/ }).click();
    await expect(page.getByRole("button", { name: /^Abrir a taxa Totem, crédito/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cadastrar taxa" })).toBeVisible();
    await semEstouroDeLargura(page);
  });
});
