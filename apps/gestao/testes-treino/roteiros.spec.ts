/**
 * Conferência automática dos roteiros de treino (E24, decisão 0050): cada tarefa de cada roteiro é feita NA TELA do
 * ambiente de treino, passo a passo, do jeito que está escrito em docs/treinamento (a fonte é
 * packages/dominio/src/treino-roteiros.ts). A ordem é a de uma loja de verdade: o gerente cadastra o tablet, o atendente
 * lança, a cozinha prepara, o atendente entrega, o caixa recebe... No fim, cada pessoa marca o roteiro em Meu treino e o
 * gerente vê "cada cargo fez seu roteiro". Só dados fictícios do treino.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { ROTEIROS, type Tarefa } from "../../../packages/dominio/src/treino-roteiros";
import { codigoDoAutenticador, consultarTreino, entrarNoTreino, executarTarefa, type Executor } from "./passos";

test.describe.configure({ mode: "serial" });

const CELULAR = { width: 390, height: 844 };
const COMPUTADOR = { width: 1280, height: 900 };
const TABLET = { width: 1280, height: 800 };
/** Quem usa o celular da loja (os outros, o computador). */
const NO_CELULAR = new Set(["atendente", "supervisor", "cozinheira", "motoboy"]);

const tarefaPorCodigo = new Map<string, Tarefa>(ROTEIROS.flatMap((r) => r.tarefas.map((t) => [t.codigo, t] as const)));
const feitas = new Set<string>();

/** Um aparelho por pessoa (e o tablet da cozinha, que é da estação). */
const aparelhos = new Map<string, { ctx: BrowserContext; page: Page }>();
let navegador: Browser;
async function aparelho(nome: string, entrarComo?: string): Promise<Page> {
  let a = aparelhos.get(nome);
  if (!a) {
    const ctx = await navegador.newContext({ viewport: nome === "tablet" ? TABLET : NO_CELULAR.has(nome) ? CELULAR : COMPUTADOR });
    a = { ctx, page: await ctx.newPage() };
    aparelhos.set(nome, a);
    if (entrarComo !== null) await entrarNoTreino(a.page, entrarComo ?? nome);
  }
  return a.page;
}

/** O que o teste lembra entre as tarefas, como a pessoa lembraria (a mesa do pedido, o cartão que iniciou). */
const memoria: { mesa?: number; cartaoDoAuxiliar?: string } = {};

async function tocarTodos(page: Page, cartao: string, botao: "Iniciar" | "Pronto") {
  const c = page.locator(`[aria-label="${cartao}"]`);
  await expect(c).toBeVisible();
  const botoes = c.getByRole("button", { name: botao, exact: true });
  await expect(botoes.first()).toBeEnabled();
  while ((await botoes.count()) > 0) {
    const antes = await botoes.count();
    await botoes.first().click();
    await expect(botoes).toHaveCount(antes - 1);
  }
}

const EXECUTORES: Record<string, Executor> = {
  "receber-uma-conta": async (page) => {
    await page.getByRole("tab", { name: /^Esperando pagamento/ }).click();
    await page.locator("main").getByRole("button", { name: /^Receber Mesa \d+$/ }).first().click();
    await expect(page.getByRole("dialog", { name: /^Conta: / })).toBeVisible();
  },
  "supervisor-aprova": async (page) => {
    // Outro aparelho: o supervisor faz a tarefa dele (roteiro do supervisor, tarefa 1) e a tela do caixa segue sozinha.
    await fazer("supervisor", "supervisor-autorizar");
    await page.bringToFront();
  },
  "mesa-livre": async (page) => {
    const livre = page.locator("main").getByRole("button", { name: /^Mesa \d+( \(.+\))?, Livre/ }).first();
    const nome = (await livre.getAttribute("aria-label")) ?? "";
    memoria.mesa = Number(/^Mesa (\d+)/.exec(nome)?.[1]);
    expect(memoria.mesa, `mesa livre sem número: "${nome}"`).toBeGreaterThan(0);
    await livre.click();
  },
  "minha-mesa": async (page) => {
    await page.locator("main").getByRole("button", { name: new RegExp(`^Mesa ${memoria.mesa}( \\(.+\\))?, `) }).first().click();
  },
  "pronto-minha-mesa": async (page) => {
    // O aviso abre sozinho; se não abriu, toca na mesa da faixa.
    const aviso = page.getByTestId("aviso-retirada").filter({ visible: true });
    await page.waitForTimeout(1500);
    if ((await aviso.count()) === 0) await page.getByRole("button", { name: new RegExp(`^Pronto: Mesa ${memoria.mesa}\\.`) }).click();
    await expect(aviso.first()).toContainText(`Mesa ${memoria.mesa}`);
  },
  "codigo-da-cozinha": async (page) => {
    const teclado = page.getByRole("dialog");
    for (const d of "2580") await teclado.getByRole("button", { name: d, exact: true }).click();
    await expect(teclado).toBeHidden();
  },
  "iniciar-pedido": (page) => tocarTodos(page, `Mesa ${memoria.mesa}, Hambúrgueres`, "Iniciar"),
  "pronto-pedido": (page) => tocarTodos(page, `Mesa ${memoria.mesa}, Hambúrgueres`, "Pronto"),
  "iniciar-mais-antigo": async (page) => {
    const cartao = page.locator("li[aria-label]").filter({ has: page.getByRole("button", { name: "Iniciar", exact: true }) }).first();
    memoria.cartaoDoAuxiliar = (await cartao.getAttribute("aria-label"))!;
    await tocarTodos(page, memoria.cartaoDoAuxiliar, "Iniciar");
  },
  "pronto-mais-antigo": (page) => tocarTodos(page, memoria.cartaoDoAuxiliar!, "Pronto"),
  "codigo-do-autenticador": codigoDoAutenticador,
  "aba-com-motoboy": async (page) => {
    // O nome da aba muda quando a contagem chega ("Com motoboy" e depois "Com motoboy 1"): espera a contagem e toca.
    const aba = page.locator("main").getByRole("tab", { name: /^Com motoboy \d+$/ });
    await expect(aba).toBeVisible();
    await aba.click();
    await expect(aba).toHaveAttribute("aria-selected", "true");
  },
  "motoboy-no-turno": async (page) => {
    // O motoboy entra no celular dele (outro aparelho): fica no turno e a tela do caixa segue.
    await aparelho("motoboy");
    await page.bringToFront();
  },
};

async function fazer(quem: string, codigo: string, entrarComo?: string) {
  const tarefa = tarefaPorCodigo.get(codigo);
  if (!tarefa) throw new Error(`tarefa ${codigo} não existe nos roteiros`);
  const page = await aparelho(quem, entrarComo);
  await page.bringToFront();
  await executarTarefa(page, tarefa, EXECUTORES);
  feitas.add(codigo);
}

/** A ordem de uma loja de verdade: [aparelho, tarefa, com quem entrar no aparelho (o tablet entra como o gerente)]. */
const ORDEM: [string, string, string?][] = [
  ["gerente", "gerente-hoje"],
  ["tablet", "gerente-tablet", "gerente"],
  ["atendente", "atendente-lancar"],
  ["atendente", "atendente-alterar"],
  ["supervisor", "supervisor-alteracao"],
  ["tablet", "cozinheira-entrar"],
  ["tablet", "cozinheira-preparar"],
  ["atendente", "atendente-entregar"],
  ["atendente", "atendente-conta"],
  ["tablet", "auxiliar-entrar"],
  ["tablet", "auxiliar-preparar"],
  ["tablet", "auxiliar-sair"],
  ["tablet", "cozinheira-sair"],
  ["cozinheira", "cozinheira-acabou"],
  ["cozinheira", "cozinheira-perda"],
  ["caixa", "caixa-abrir"],
  ["caixa", "caixa-dinheiro"],
  ["caixa", "caixa-misto"],
  ["caixa", "caixa-pix"],
  ["caixa", "caixa-sangria"],
  // Dentro dela, o supervisor faz "supervisor-autorizar" no celular dele.
  ["caixa", "caixa-autorizacao"],
  // As entregas (E29 parte 4): o caixa monta a saída, o motoboy faz a dele, o caixa libera a entrega sem o código.
  ["caixa", "caixa-saida"],
  ["motoboy", "motoboy-saida"],
  ["motoboy", "motoboy-problema"],
  ["motoboy", "motoboy-nao-entregue"],
  ["caixa", "caixa-sem-codigo"],
  ["motoboy", "motoboy-entregar"],
  ["motoboy", "motoboy-dia"],
  ["caixa", "caixa-fechar"],
  ["supervisor", "supervisor-perda"],
  ["gerente", "gerente-conferir"],
  ["gerente", "gerente-repor"],
  ["gerente", "gerente-funcionario"],
  ["financeiro", "financeiro-entrar"],
  ["financeiro", "financeiro-faturamento"],
  ["financeiro", "financeiro-fechamentos"],
  ["financeiro", "financeiro-cofre"],
  ["financeiro", "financeiro-contas"],
  ["gerente.geral", "socio-gerente-entrar"],
  ["gerente.geral", "socio-gerente-mes"],
  ["gerente.geral", "socio-gerente-faturamento"],
  ["gerente.geral", "socio-gerente-relatorio"],
  ["dono", "socio-investidor-entrar"],
  ["dono", "socio-investidor-mes"],
  ["dono", "socio-investidor-faturamento"],
  ["dono", "socio-investidor-relatorio"],
  ["administrador", "administrador-entrar"],
  ["administrador", "administrador-funcionario"],
  ["administrador", "administrador-limite"],
  ["administrador", "administrador-auditoria"],
];

test.beforeAll(async ({ browser }) => {
  navegador = browser;
  // O treino de teste nasceu agora (scripts/treino.ts zerar): banco de treino, com a marca.
  expect(consultarTreino("SELECT banco FROM treino_ambiente")).toMatch(/treino_teste$/);
});
test.afterAll(async () => {
  for (const a of aparelhos.values()) await a.ctx.close();
});

for (const [quem, codigo, entrarComo] of ORDEM) {
  const tarefa = tarefaPorCodigo.get(codigo);
  test(`${codigo}: ${tarefa?.titulo ?? "?"}`, async () => {
    test.setTimeout(180_000);
    await fazer(quem, codigo, entrarComo);
  });
}

test("toda tarefa de todo roteiro foi feita na tela (nenhuma ficou sem conferência)", () => {
  const todas = ROTEIROS.flatMap((r) => r.tarefas.map((t) => t.codigo));
  expect([...feitas].sort()).toEqual([...new Set(todas)].sort());
});

test("cada pessoa marca o roteiro em Meu treino e o gerente vê que cada cargo fez o seu", async () => {
  test.setTimeout(300_000);
  // Quem tem tarefas só no tablet (auxiliar) marca no próprio celular.
  for (const r of ROTEIROS) {
    const login = r.logins[0]!;
    const page = await aparelho(login === "auxiliar.cozinha" ? "auxiliar" : login, login);
    await page.goto("/treino");
    await expect(page.getByRole("heading", { level: 2, name: r.titulo })).toBeVisible();
    // O banco de teste pode ter vindo de um "zerar" que devolveu marcas de antes (quem já fez continua registrado):
    // marca só o que falta.
    for (const t of r.tarefas) {
      const caixa = page.getByRole("checkbox", { name: `Fiz a tarefa: ${t.titulo}` });
      await expect(caixa).toBeEnabled();
      if (await caixa.isChecked()) continue;
      const antes = Number(((await page.getByTestId("treino-contagem").textContent()) ?? "0").split(" ")[0]);
      // A caixinha muda quando o servidor confirma a gravação (cada toque é uma linha nova).
      await caixa.click();
      await expect(page.getByTestId("treino-contagem")).toHaveText(`${antes + 1} de ${r.tarefas.length} tarefas feitas`);
      await expect(caixa).toBeChecked();
    }
    await expect(page.getByTestId("treino-contagem")).toHaveText(`${r.tarefas.length} de ${r.tarefas.length} tarefas feitas`);
    await expect(page.getByTestId("treino-completo")).toContainText("Roteiro completo em");
  }
  // Cada marca é uma linha com quem, o cargo e a hora (nada se apaga).
  expect(
    Number(consultarTreino("SELECT count(*) FROM (SELECT DISTINCT ON (usuario_id, cargo, tarefa) feita FROM treino_registro ORDER BY usuario_id, cargo, tarefa, id DESC) x WHERE feita")),
  ).toBe(ROTEIROS.reduce((n, r) => n + r.tarefas.length, 0));
  const gerente = await aparelho("gerente");
  await gerente.goto("/treino");
  await expect(gerente.getByTestId("cargos-completos")).toHaveText(`${ROTEIROS.length} de ${ROTEIROS.length} cargos completos`);
  for (const r of ROTEIROS) await expect(gerente.getByTestId(`quem-${r.cargo}`)).toContainText("Feito");
});
