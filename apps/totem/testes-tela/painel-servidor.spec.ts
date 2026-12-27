import { expect, test, type Page, type Route } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * A TV ligada ao sistema (PR 5a do plano da senha; decisão 0077): o painel com a fonte REAL (`?fonte=servidor`) e as respostas
 * de `/api/painel/fila` e `/api/painel/parear` imitadas (as regras de verdade estão nos testes com o PostgreSQL). Cobre: o
 * Preparando e o Pronto vindos do servidor, sem "Dados de exemplo"; a pergunta a cada 5 s; o relógio do topo do servidor
 * (`lidoEm`), não o da TV; sem rede, o aviso no topo com as senhas e, depois de 2 minutos, "TV desligada do sistema" (sem senha
 * velha); a TV revogada (401) ou de outra unidade (403): "TV desligada do sistema", sem dado interno; e o pareamento da TV.
 */
test.use({ viewport: { width: 1920, height: 1080 } });

const preparando = (page: Page) => page.getByRole("region", { name: "Preparando" });
const pronto = (page: Page) => page.getByRole("region", { name: "Pronto", exact: true });
const senha = (onde: ReturnType<typeof preparando>, s: string) => onde.locator(`[data-senha="${s}"]`);
const desligada = (page: Page) => page.getByRole("alert").filter({ has: page.getByRole("heading", { name: "TV desligada do sistema" }) });

type Cartao = { senha: string; prontoEm: string | null; modo: "aqui" | "levar"; origem: "totem" | "app" | "balcao" };

/** O servidor da TV imitado. O relógio dele fica 3 horas à frente do da TV (a TV mostra o dele). */
class FilaImitada {
  /** O relógio do servidor (o da TV é o da página). */
  agora = Date.parse(QUANDO.noite) + 3 * 3_600_000;
  preparando: Cartao[] = [
    { senha: "047", prontoEm: null, modo: "aqui", origem: "totem" },
    { senha: "048", prontoEm: null, modo: "levar", origem: "balcao" },
  ];
  prontos: Cartao[] = [{ senha: "045", prontoEm: new Date(Date.parse(QUANDO.noite) + 3 * 3_600_000 - 60_000).toISOString(), modo: "levar", origem: "app" }];
  semRede = false;
  status: 200 | 401 | 403 = 200;
  perguntas = 0;
  pareamentos: unknown[] = [];

  constructor(readonly page: Page) {}

  async abrir(caminho = "/painel?fonte=servidor") {
    await this.page.route("**/api/painel/fila", (r) => this.fila(r));
    await this.page.route("**/api/painel/parear", (r) => this.parear(r));
    await this.page.clock.install({ time: new Date(QUANDO.noite) });
    await this.page.goto(caminho);
  }

  private fila(r: Route) {
    this.perguntas++;
    if (this.semRede) return r.abort("internetdisconnected");
    if (this.status !== 200) return r.fulfill({ status: this.status, json: { erro: this.status === 401 ? "nao_autenticado" : "sem_permissao", mensagem: "Esta TV é de outra unidade (tv 7, unidade 3)." } });
    return r.fulfill({ json: { preparando: this.preparando, prontos: this.prontos, lidoEm: new Date(this.agora).toISOString() } });
  }

  private parear(r: Route) {
    const corpo = r.request().postDataJSON() as { codigo?: string };
    this.pareamentos.push(corpo);
    if (corpo.codigo?.replace(/[-\s]/g, "").toUpperCase() !== "ABCDEFGHJK") return r.fulfill({ status: 409, json: { erro: "conflito", mensagem: "Código inválido ou vencido. Gere outro na gestão." } });
    this.status = 200;
    return r.fulfill({ json: { nome: "TV do balcão" } });
  }

  /** A cozinha terminou a 047. */
  ficarPronta(s: string) {
    const c = this.preparando.find((x) => x.senha === s)!;
    this.preparando = this.preparando.filter((x) => x !== c);
    this.prontos = [{ ...c, prontoEm: new Date(this.agora).toISOString() }, ...this.prontos];
  }
}

test("do servidor: Preparando e Pronto, sem dados de exemplo, a cada 5 s, com o relógio do servidor", async ({ page }) => {
  const s = new FilaImitada(page);
  await s.abrir();
  await expect(senha(preparando(page), "047")).toBeVisible();
  await expect(senha(preparando(page), "048")).toBeVisible();
  await expect(senha(pronto(page), "045")).toBeVisible();
  await expect(page.getByText("Dados de exemplo")).toHaveCount(0);
  // O relógio do topo é o do servidor (3 h à frente do da TV), no fuso do navegador.
  const hora = (ms: number) => page.evaluate((x) => new Date(x).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }), ms);
  await expect(page.getByLabel("Hora agora")).toHaveText(await hora(s.agora));
  expect(await hora(s.agora)).not.toBe(await hora(Date.parse(QUANDO.noite)));
  // Nada de nome: a fila nem manda (a TV também não inventa).
  await expect(page.locator(".painel-tv")).not.toContainText("Fulano");

  // A cada 5 s: com a leitura feita, 4 s depois não pergunta; no 5º segundo, pergunta (e a 047 passa para o Pronto).
  s.ficarPronta("047");
  for (let i = 0; i < 3; i++) {
    // A tela marca a próxima leitura logo depois de tratar a anterior.
    await page.waitForTimeout(300);
    const antes = s.perguntas;
    await page.clock.fastForward(4_000);
    await page.waitForTimeout(300);
    expect(s.perguntas, `volta ${i}: antes dos 5 s`).toBe(antes);
    const pergunta = page.waitForRequest("**/api/painel/fila");
    await page.clock.fastForward(1_000);
    await (await pergunta).response();
  }
  await expect(senha(pronto(page), "047")).toBeVisible();
  await expect(senha(preparando(page), "047")).toHaveCount(0);
});

test("sem rede: o aviso no topo com as senhas; depois de 2 minutos, TV desligada do sistema; volta sozinha", async ({ page }) => {
  const s = new FilaImitada(page);
  await s.abrir();
  await expect(senha(preparando(page), "047")).toBeVisible();
  s.semRede = true;
  await page.clock.fastForward(5_000);
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toBeVisible();
  await expect(senha(preparando(page), "047")).toBeVisible();
  await expect(desligada(page)).toHaveCount(0);
  // Passados 2 minutos sem resposta: nada de senha velha na tela.
  for (let i = 0; i < 25; i++) await page.clock.fastForward(5_000);
  await expect(desligada(page)).toBeVisible();
  await expect(desligada(page)).toContainText("sem resposta do sistema");
  await expect(page.locator("[data-senha]")).toHaveCount(0);
  // A rede volta: as senhas voltam sozinhas.
  s.semRede = false;
  await page.clock.fastForward(5_000);
  await expect(senha(preparando(page), "047")).toBeVisible();
  await expect(desligada(page)).toHaveCount(0);
});

for (const status of [401, 403] as const) {
  test(`revogada ou de outra unidade (${status}): TV desligada do sistema, sem dado interno, e o caminho para parear`, async ({ page }) => {
    const s = new FilaImitada(page);
    await s.abrir();
    await expect(senha(preparando(page), "047")).toBeVisible();
    s.status = status;
    await page.clock.fastForward(5_000);
    await expect(desligada(page)).toBeVisible();
    await expect(page.locator("[data-senha]")).toHaveCount(0);
    // Nada da mensagem interna do servidor (o número da TV, da unidade).
    await expect(page.locator("body")).not.toContainText("unidade 3");
    await expect(page.locator("body")).not.toContainText("tv 7");
    await expect(desligada(page).getByRole("link", { name: "Parear esta TV" })).toHaveAttribute("href", "/painel/parear?fonte=servidor");
    // Desligada, pergunta só a cada minuto.
    const antes = s.perguntas;
    await page.clock.fastForward(30_000);
    expect(s.perguntas).toBe(antes);
  });
}

test("parear a TV: o código errado mostra o motivo; o certo leva ao painel com as senhas", async ({ page }) => {
  const s = new FilaImitada(page);
  s.status = 401;
  await s.abrir();
  await expect(desligada(page)).toBeVisible();
  await desligada(page).getByRole("link", { name: "Parear esta TV" }).click();
  await expect(page.getByRole("heading", { name: "Parear esta TV" })).toBeVisible();
  const campo = page.getByLabel("Código da TV");
  const parear = page.getByRole("button", { name: "Parear" });
  // Botão só com os 10 caracteres.
  await campo.fill("ABCD");
  await expect(parear).toBeDisabled();
  await campo.fill("ZZZZZ-ZZZZZ");
  await parear.click();
  await expect(page.locator("#parear-tv-erro")).toHaveText("Código inválido ou vencido. Gere outro na gestão.");
  await expect(page.locator("#parear-tv-erro")).toHaveAttribute("role", "alert");
  await expect(campo).toHaveAttribute("aria-describedby", "parear-tv-erro");
  await campo.fill("abcde fghjk");
  await campo.press("Enter");
  await expect(page.getByRole("status")).toContainText("esta TV é a TV do balcão");
  expect(s.pareamentos).toEqual([{ codigo: "ZZZZZ-ZZZZZ" }, { codigo: "abcde fghjk" }]);
  await page.clock.fastForward(2_000);
  await expect(page).toHaveURL(/\/painel\?fonte=servidor$/);
  await expect(senha(preparando(page), "047")).toBeVisible();
});
