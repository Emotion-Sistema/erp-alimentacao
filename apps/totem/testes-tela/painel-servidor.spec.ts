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
  /** As mesas prontas (PR 6; D5): só o número e a hora. */
  mesas: { mesa: number; prontoEm: string }[] = [];
  semRede = false;
  status = 200;
  perguntas = 0;
  pareamentos: unknown[] = [];

  constructor(readonly page: Page) {}

  async abrir(caminho = "/painel?fonte=servidor") {
    await this.page.route("**/api/painel/fila", (r) => this.fila(r));
    await this.page.route("**/api/painel/parear", (r) => this.parear(r));
    await this.page.clock.install({ time: new Date(QUANDO.noite) });
    await this.page.goto(caminho);
    // O relógio da página para de andar sozinho: só o teste o avança (as esperas de 59 s e 60 s ficam exatas). O ponto da pausa
    // é um pouco à frente da hora da página; se a máquina demorar e ele ficar no passado, tenta de novo (o CI de 2e3b94c7).
    for (let vez = 0; ; vez++) {
      try {
        await this.page.clock.pauseAt((await this.page.evaluate(() => Date.now())) + 200);
        break;
      } catch (e) {
        if (vez >= 4 || !/to the past/.test(String(e))) throw e;
      }
    }
  }

  private fila(r: Route) {
    this.perguntas++;
    if (this.semRede) return r.abort("internetdisconnected");
    if (this.status !== 200) return r.fulfill({ status: this.status, json: { erro: this.status === 401 ? "nao_autenticado" : "erro", mensagem: "Esta TV é de outra unidade (tv 7, unidade 3)." } });
    return r.fulfill({ json: { preparando: this.preparando, prontos: this.prontos, mesas: this.mesas, lidoEm: new Date(this.agora).toISOString() } });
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

/**
 * Avança o relógio e ESPERA a pergunta chegar ao servidor imitado (o `fastForward` dispara cada temporizador uma vez por salto,
 * e a pergunta vai pela rede depois). Em seguida, dá tempo para a tela tratar a resposta e marcar a próxima.
 */
async function andarComPergunta(page: Page, s: FilaImitada, ms: number) {
  const antes = s.perguntas;
  await page.clock.fastForward(ms);
  await expect.poll(() => s.perguntas, { message: `uma pergunta depois de ${ms} ms` }).toBe(antes + 1);
  await page.waitForTimeout(200);
}
/** Avança o relógio e confere, de verdade (esperando a rede), que nenhuma pergunta saiu. */
async function andarSemPergunta(page: Page, s: FilaImitada, ms: number) {
  const antes = s.perguntas;
  await page.clock.fastForward(ms);
  await page.waitForTimeout(500);
  expect(s.perguntas, `nenhuma pergunta em ${ms} ms`).toBe(antes);
}
const estado = (page: Page) => page.locator(".painel-tv").getAttribute("data-desligada");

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

  // A cada 5 s: com a leitura feita, 4 s depois não pergunta; no 5º segundo, pergunta (e a 047 passa para o Pronto). A primeira
  // leitura do relógio parado acerta o passo (a da abertura foi antes da pausa).
  await andarComPergunta(page, s, 5_000);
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

test("sem rede (H6): o aviso no topo com as senhas; aos 110 s ainda não desliga; aos 125 s, TV desligada; volta sozinha", async ({ page }) => {
  const s = new FilaImitada(page);
  await s.abrir();
  await expect(senha(preparando(page), "047")).toBeVisible();
  s.semRede = true;
  // A primeira pergunta sem resposta começa a conta.
  await andarComPergunta(page, s, 5_000);
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toBeVisible();
  await expect(senha(preparando(page), "047")).toBeVisible();
  // 110 s depois da primeira sem resposta: ainda o aviso, com as senhas (um limite de 10 s ou 30 s deixaria isto vermelho).
  for (let i = 0; i < 22; i++) await andarComPergunta(page, s, 5_000);
  await expect(desligada(page)).toHaveCount(0);
  await expect(senha(preparando(page), "047")).toBeVisible();
  // 125 s: nada de senha velha na tela.
  for (let i = 0; i < 3; i++) await andarComPergunta(page, s, 5_000);
  await expect(desligada(page)).toBeVisible();
  await expect(desligada(page)).toContainText("sem resposta do sistema");
  await expect(page.locator("[data-senha]")).toHaveCount(0);
  // A rede volta: as senhas voltam sozinhas (no ritmo de 5 s).
  s.semRede = false;
  await andarComPergunta(page, s, 5_000);
  await expect(senha(preparando(page), "047")).toBeVisible();
  await expect(desligada(page)).toHaveCount(0);
});

test("os 2 minutos sem resposta (L3): acertar o relógio da TV no meio não desliga antes; o 401 zera a conta", async ({ page }) => {
  const s = new FilaImitada(page);
  await s.abrir();
  await expect(senha(preparando(page), "047")).toBeVisible();
  s.semRede = true;
  await andarComPergunta(page, s, 5_000);
  // O relógio da TV pula 3 horas (alguém acertou a hora): a conta é pelo relógio que só anda para a frente.
  await page.clock.setSystemTime(new Date(Date.parse(QUANDO.noite) + 3 * 3_600_000));
  await andarComPergunta(page, s, 5_000);
  await expect(desligada(page)).toHaveCount(0);
  await expect(senha(preparando(page), "047")).toBeVisible();
  // 100 s sem resposta e, então, o 401: a TV desligada por não estar pareada, com a conta zerada.
  for (let i = 0; i < 19; i++) await andarComPergunta(page, s, 5_000);
  s.semRede = false;
  s.status = 401;
  await andarComPergunta(page, s, 5_000);
  expect(await estado(page)).toBe("nao_pareada");
  // Sem rede de novo: a conta recomeça na 1ª sem resposta depois do 401 (60 s). Aos 60 s e aos 120 s de conta (sem zerar, já
  // seriam mais de 2 minutos na primeira), ainda "não pareada"; aos 120 s da nova conta, "sem resposta".
  s.semRede = true;
  await andarComPergunta(page, s, 60_000);
  expect(await estado(page)).toBe("nao_pareada");
  await andarComPergunta(page, s, 60_000);
  expect(await estado(page)).toBe("nao_pareada");
  await andarComPergunta(page, s, 60_000);
  expect(await estado(page)).toBe("sem_sinal");
});

for (const status of [401, 403] as const) {
  test(`revogada ou de outra unidade (${status}): TV desligada do sistema, sem dado interno, e o caminho para parear`, async ({ page }) => {
    const s = new FilaImitada(page);
    await s.abrir();
    await expect(senha(preparando(page), "047")).toBeVisible();
    s.status = status;
    await andarComPergunta(page, s, 5_000);
    await expect(desligada(page)).toBeVisible();
    await expect(page.locator("[data-senha]")).toHaveCount(0);
    // Nada da mensagem interna do servidor (o número da TV, da unidade).
    await expect(page.locator("body")).not.toContainText("unidade 3");
    await expect(page.locator("body")).not.toContainText("tv 7");
    await expect(desligada(page).getByRole("link", { name: "Parear esta TV" })).toHaveAttribute("href", "/painel/parear?fonte=servidor");
    expect(await estado(page)).toBe("nao_pareada");
    // Desligada (H7), pergunta só a cada minuto: em 59 s, nenhuma; aos 60 s, uma (e de novo).
    for (let i = 0; i < 2; i++) {
      await andarSemPergunta(page, s, 59_000);
      await andarComPergunta(page, s, 1_000);
    }
    await expect(desligada(page)).toBeVisible();
  });
}

test("desligada (L4): 429, 409 e 5xx não a fazem voltar aos 5 s; continua a cada minuto até a fila responder", async ({ page }) => {
  const s = new FilaImitada(page);
  s.status = 401;
  await s.abrir();
  await expect(desligada(page)).toBeVisible();
  // A leitura do minuto, já com o relógio parado, acerta o passo (a da abertura foi antes da pausa).
  await andarComPergunta(page, s, 60_000);
  // Cada erro: em 59 s nenhuma pergunta e, aos 60 s, uma (com o erro); a seguinte também só daqui a um minuto (não volta aos 5 s).
  for (const status of [429, 409, 500, 503]) {
    s.status = status;
    await andarSemPergunta(page, s, 5_000);
    await andarSemPergunta(page, s, 54_000);
    await andarComPergunta(page, s, 1_000);
    await expect(desligada(page), `com ${status}`).toBeVisible();
    expect(await estado(page), `com ${status}`).toBe("nao_pareada");
  }
  // A fila responde: as senhas e o ritmo de 5 s voltam.
  s.status = 200;
  await andarSemPergunta(page, s, 5_000);
  await andarSemPergunta(page, s, 54_000);
  await andarComPergunta(page, s, 1_000);
  await expect(senha(preparando(page), "047")).toBeVisible();
  await andarComPergunta(page, s, 5_000);
});

test("429 não é \"sem resposta\" (L4): as senhas ficam, sem o aviso de conexão, e a TV não desliga com o tempo", async ({ page }) => {
  const s = new FilaImitada(page);
  await s.abrir();
  await expect(senha(preparando(page), "047")).toBeVisible();
  s.status = 429;
  await andarComPergunta(page, s, 5_000);
  // Muitas perguntas: espera um minuto, por 3 minutos.
  for (let i = 0; i < 3; i++) {
    await andarSemPergunta(page, s, 59_000);
    await andarComPergunta(page, s, 1_000);
  }
  await expect(desligada(page)).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toHaveCount(0);
  await expect(senha(preparando(page), "047")).toBeVisible();
  s.status = 200;
  await andarSemPergunta(page, s, 59_000);
  await andarComPergunta(page, s, 1_000);
  await andarComPergunta(page, s, 5_000);
});

test("parear a TV na TV deitada (1920 x 1080, L6): duas colunas, letra grande, nada rola nem sai da tela", async ({ page }) => {
  const s = new FilaImitada(page);
  await s.abrir("/painel/parear?fonte=servidor");
  await expect(page.getByRole("heading", { name: "Parear esta TV" })).toBeVisible();
  const medidas = await page.evaluate(() => {
    const caixa = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const logo = caixa(".parear__logo");
    const form = caixa(".parear__form");
    const campo = document.querySelector(".parear__campo input")!;
    return {
      rolaV: document.documentElement.scrollHeight > document.documentElement.clientHeight,
      rolaH: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ladoALado: logo.right <= form.left,
      dentro: [logo, form].every((r) => r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth),
      letraDoCampo: Number.parseInt(getComputedStyle(campo).fontSize, 10),
      letraDoTitulo: Number.parseInt(getComputedStyle(document.querySelector(".parear--tv .titulo")!).fontSize, 10),
    };
  });
  expect(medidas).toMatchObject({ rolaV: false, rolaH: false, ladoALado: true, dentro: true });
  expect(medidas.letraDoCampo).toBeGreaterThanOrEqual(48);
  expect(medidas.letraDoTitulo).toBeGreaterThanOrEqual(56);
  await expect(page.getByRole("button", { name: "Parear" })).toBeInViewport();
});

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

const mesa = (onde: ReturnType<typeof pronto>, n: number) => onde.locator(`[data-mesa="${n}"]`);

test("a mesa pronta (PR 6; D5): \"Mesa 12\" só no Pronto, na ordem da hora do pronto, sem nome; a que fica pronta entra com o som", async ({ page }) => {
  const s = new FilaImitada(page);
  // A mesa 12 ficou pronta há 30 s (depois da 045, há 60 s).
  s.mesas = [{ mesa: 12, prontoEm: new Date(s.agora - 30_000).toISOString() }];
  await s.abrir();
  const doze = mesa(pronto(page), 12);
  await expect(doze).toBeVisible();
  await expect(doze).toContainText("Mesa");
  await expect(doze).toContainText("12");
  await expect(doze).toContainText("O atendente leva até a mesa");
  await expect(doze).toHaveAttribute("aria-label", "Mesa 12, pronto: o atendente leva até a mesa");
  // Nunca no Preparando, nunca como senha.
  await expect(preparando(page).locator("[data-mesa]")).toHaveCount(0);
  await expect(pronto(page).locator('[data-senha="12"]')).toHaveCount(0);
  // A ordem do Pronto: a que ficou pronta por último primeiro (a mesa 12, depois a 045).
  const ordem = () => pronto(page).locator(".senha-tv").evaluateAll((l) => l.map((e) => e.getAttribute("data-mesa") ? `mesa ${e.getAttribute("data-mesa")}` : `senha ${e.getAttribute("data-senha")}`));
  expect(await ordem()).toEqual(["mesa 12", "senha 045"]);
  // Cabe na TV deitada (nada sai da tela).
  const caixa = (await doze.boundingBox())!;
  expect(caixa.x + caixa.width).toBeLessThanOrEqual(1920);
  expect(caixa.y + caixa.height).toBeLessThanOrEqual(1080);

  // A mesa 7 fica pronta agora: entra no começo do Pronto, marcada como nova (a mesma animação das senhas).
  await andarComPergunta(page, s, 5_000);
  s.mesas = [{ mesa: 7, prontoEm: new Date(s.agora).toISOString() }, ...s.mesas];
  await andarComPergunta(page, s, 5_000);
  await expect(mesa(pronto(page), 7)).toBeVisible();
  await expect(mesa(pronto(page), 7)).toHaveClass(/senha-tv--nova/);
  expect(await ordem()).toEqual(["mesa 7", "mesa 12", "senha 045"]);
  // A casa entregou a 12: sai.
  s.mesas = s.mesas.filter((m) => m.mesa !== 12);
  await andarComPergunta(page, s, 5_000);
  await expect(mesa(pronto(page), 12)).toHaveCount(0);
  await expect(page.locator(".painel-tv")).not.toContainText("Fulano");
});

