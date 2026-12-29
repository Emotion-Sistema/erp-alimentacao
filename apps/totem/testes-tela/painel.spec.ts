import { expect, test, type Page } from "@playwright/test";
import { QUANDO } from "./ajudas";

/**
 * Painel de retirada (T4): a TV deitada, 1920 x 1080, com a fonte fictícia (roteiro em fonte/painel-ficticio.ts).
 * O relógio do navegador é controlado pelo teste; a TV lê a fonte a cada 3 s.
 */
test.use({ viewport: { width: 1920, height: 1080 } });

const preparando = (page: Page) => page.getByRole("region", { name: "Preparando" });
const pronto = (page: Page) => page.getByRole("region", { name: "Pronto", exact: true });
const senha = (onde: ReturnType<typeof preparando>, s: string) => onde.locator(`[data-senha="${s}"]`);

async function abrirPainel(page: Page, busca = "") {
  await page.clock.install({ time: new Date(QUANDO.noite) });
  await page.goto(`/painel${busca}`);
  // Espera a primeira leitura da fonte: as colunas (com rede) ou o aviso "Sem conexão" (sem). A fonte fictícia conta o roteiro
  // a partir de quando ELA nasce, depois que a página acorda; avançar o relógio antes disso não conta (com a máquina carregada,
  // o teste do balcão avançava 31 s antes de a fonte nascer e a 051 nunca entrava na cozinha).
  await expect(page.locator(".painel-colunas, .painel-sem-conexao").first()).toBeVisible();
}

/** Avança o relógio e deixa a TV fazer a leitura que venceu. */
async function andar(page: Page, ms: number) {
  await page.clock.fastForward(ms);
}

test("a senha passa de Preparando para Pronto e entra suave, sem piscar", async ({ page }) => {
  await abrirPainel(page);
  await expect(senha(preparando(page), "047")).toBeVisible();
  await expect(senha(pronto(page), "046")).toBeVisible();
  await expect(senha(pronto(page), "045")).toBeVisible();
  await expect(page.getByText("Dados de exemplo")).toBeVisible();
  // Ao ligar a TV, nada entra mexendo.
  await expect(pronto(page).locator(".senha-tv--nova")).toHaveCount(0);

  await andar(page, 11_000);
  await expect(senha(pronto(page), "047")).toBeVisible();
  await expect(senha(preparando(page), "047")).toHaveCount(0);
  // Entra no alto da coluna, com a animação de entrada (uma vez, sem repetir).
  await expect(pronto(page).locator(".senha-tv").first()).toHaveAttribute("data-senha", "047");
  await expect(senha(pronto(page), "047")).toHaveClass(/senha-tv--nova/);
  const animacao = await senha(pronto(page), "047").evaluate((e) => {
    const s = getComputedStyle(e);
    return { nome: s.animationName, vezes: s.animationIterationCount };
  });
  expect(animacao).toEqual({ nome: "senha-entra", vezes: "1" });
  await expect(senha(pronto(page), "046")).not.toHaveClass(/senha-tv--nova/);
  // O primeiro nome aparece junto da senha, e o modo embaixo (047 é Comer aqui, mesa 3).
  await expect(senha(pronto(page), "047").locator(".senha-tv-linha")).toHaveText("047Ana");
  await expect(senha(pronto(page), "047").locator(".senha-tv-modo")).toHaveText("O atendente leva até a mesa 3");
});

test("cada senha pronta diz o que acontece: Comer aqui, o atendente leva; Levar, retire no caixa", async ({ page }) => {
  await abrirPainel(page);
  // 045 é Comer aqui, mesa 7 (H90: o número aparece na TV); 046 é Levar.
  await expect(senha(pronto(page), "045")).toHaveAttribute("data-modo", "aqui");
  await expect(senha(pronto(page), "045").locator(".senha-tv-modo")).toHaveText("O atendente leva até a mesa 7");
  await expect(senha(pronto(page), "045")).toHaveAttribute("aria-label", "Senha 045, Carla, O atendente leva até a mesa 7");
  await expect(senha(pronto(page), "046")).toHaveAttribute("data-modo", "levar");
  await expect(senha(pronto(page), "046").locator(".senha-tv-modo")).toHaveText("Retire no caixa");
  await expect(senha(pronto(page), "046")).toHaveAttribute("aria-label", "Senha 046, Retire no caixa");
  // Em preparo não tem etiqueta (ainda não há o que fazer).
  await expect(preparando(page).locator(".senha-tv-modo")).toHaveCount(0);
  // Nenhuma frase manda ao balcão.
  await expect(page.locator("body")).not.toContainText(/balc[aã]o/i);
  // A etiqueta cabe numa linha, dentro do cartão.
  await semEstourar(page);
});

test("H96: o símbolo do app aparece só nas senhas feitas pelo app, nas duas colunas, sem cobrir o número", async ({ page }) => {
  await abrirPainel(page);
  // Ao abrir: a 048 (app) está em preparo; nenhuma outra tem o símbolo.
  await expect(page.locator(".senha-tv-app")).toHaveCount(1);
  await expect(senha(preparando(page), "048").getByRole("img", { name: "Pedido pelo app" })).toBeVisible();
  await expect(senha(preparando(page), "048")).toHaveAttribute("aria-label", /pedido pelo app/);
  await expect(senha(preparando(page), "047").locator(".senha-tv-app")).toHaveCount(0);
  await expect(senha(pronto(page), "045").locator(".senha-tv-app")).toHaveCount(0);
  // 51 s: a 048 ficou pronta (o símbolo vai junto) e a 050 (app) entrou na cozinha.
  await andar(page, 51_000);
  await expect(senha(pronto(page), "048").getByRole("img", { name: "Pedido pelo app" })).toBeVisible();
  await expect(senha(preparando(page), "050").getByRole("img", { name: "Pedido pelo app" })).toBeVisible();
  await expect(page.locator(".senha-tv-app")).toHaveCount(2);
  for (const s of await page.locator('[data-origem="totem"]').all()) await expect(s.locator(".senha-tv-app")).toHaveCount(0);
  await semEstourar(page);
});

test("balcão (ideia 28): o pedido feito com a equipe tem o próprio símbolo, nas duas colunas, sem cobrir o número", async ({ page }) => {
  await abrirPainel(page);
  // Ao abrir, nenhum pedido do balcão.
  await expect(page.locator(".senha-tv-balcao")).toHaveCount(0);
  // 31 s: a 051 (Comer aqui) e a 052 (Levar), feitas com a equipe, entram na cozinha.
  await andar(page, 31_000);
  for (const s of ["051", "052"]) {
    await expect(senha(preparando(page), s).getByRole("img", { name: "Pedido com a equipe" })).toBeVisible();
    await expect(senha(preparando(page), s)).toHaveAttribute("data-origem", "balcao");
    await expect(senha(preparando(page), s)).toHaveAttribute("aria-label", /pedido com a equipe/);
    // Não é o símbolo do app.
    await expect(senha(preparando(page), s).locator(".senha-tv-app")).toHaveCount(0);
  }
  await expect(senha(preparando(page), "051")).toHaveAttribute("aria-label", "Senha 051, Elisa, pedido com a equipe");
  await semEstourar(page);
  // 121 s: as duas ficam prontas (com a 049) e o símbolo vai junto, no canto do cartão.
  await andar(page, 87_000);
  await andar(page, 3_000);
  await expect(senha(pronto(page), "052")).toBeVisible();
  await expect(senha(pronto(page), "051").getByRole("img", { name: "Pedido com a equipe" })).toBeVisible();
  await expect(senha(pronto(page), "052").getByRole("img", { name: "Pedido com a equipe" })).toBeVisible();
  await expect(senha(pronto(page), "052")).toHaveAttribute("aria-label", "Senha 052, pedido com a equipe, Retire no caixa");
  // Os três tipos lado a lado: totem sem símbolo, app com o do app, balcão com o do balcão.
  await expect(senha(pronto(page), "049").locator(".senha-tv-origem")).toHaveCount(0);
  await expect(senha(pronto(page), "048").getByRole("img", { name: "Pedido pelo app" })).toBeVisible();
  // O símbolo é desenho com as cores do tema (nenhuma imagem de fora) e não escreve "balcão" na tela.
  await expect(page.locator("body")).not.toContainText(/balc[aã]o/i);
  await semEstourar(page);
});

test("balcão (ideia 28): no painel cheio e no cartão enxuto o símbolo também aparece e cabe", async ({ page }) => {
  await abrirPainel(page, "?simular=cheio");
  await expect(pronto(page).getByRole("img", { name: "Pedido com a equipe" }).first()).toBeVisible();
  await expect(preparando(page).getByRole("img", { name: "Pedido com a equipe" }).first()).toBeVisible();
  await semEstourar(page);
  await abrirPainel(page, "?senhas=30");
  await expect(pronto(page).locator(".senhas")).toHaveAttribute("data-nivel", "compacto");
  await expect(pronto(page).getByRole("img", { name: "Pedido com a equipe" }).first()).toBeVisible();
  await expect(preparando(page).getByRole("img", { name: "Pedido com a equipe" }).first()).toBeVisible();
  await semEstourar(page);
});

/**
 * Nada passa do cartão nem da TV: textos e símbolos dentro do cartão, etiqueta numa linha (duas no cartão grande), cartões
 * dentro da coluna, símbolo do app longe do número, número da senha com pelo menos 60 px (H99).
 */
async function semEstourar(page: Page) {
  // A troca de tamanho é suave (0,6 s): confere depois que ela termina.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  const problemas = await page.evaluate(() => {
    const ruins: string[] = [];
    const tv = document.querySelector(".painel-tv")!.getBoundingClientRect();
    for (const el of document.querySelectorAll<HTMLElement>(".senha-tv-modo")) {
      const cartao = el.closest(".senha-tv")!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 1) ruins.push(`etiqueta cortada: ${el.textContent}`);
      if (r.left < cartao.left - 1 || r.right > cartao.right + 1 || r.bottom > cartao.bottom + 1) ruins.push(`etiqueta fora do cartão: ${el.textContent}`);
      // Cartão pequeno: uma linha. Cartão grande (até 4 prontas): no máximo duas linhas.
      const limite = el.closest('.senhas[data-nivel="grande"]') ? 100 : 60;
      if (r.height > limite) ruins.push(`etiqueta alta demais: ${el.textContent}`);
    }
    const cruza = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    // O símbolo da origem: o do app (H96) e o do balcão (ideia 28).
    for (const img of document.querySelectorAll<HTMLElement>(".senha-tv-origem")) {
      const cartao = img.closest(".senha-tv")!;
      const r = img.getBoundingClientRect();
      const c = cartao.getBoundingClientRect();
      if (r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1) ruins.push(`símbolo fora do cartão ${cartao.getAttribute("data-senha")}`);
      if (cruza(r, cartao.querySelector("b")!.getBoundingClientRect())) ruins.push(`símbolo em cima do número ${cartao.getAttribute("data-senha")}`);
      // No canto, o símbolo também não cobre o nome nem a etiqueta.
      if (img.parentElement === cartao)
        for (const texto of cartao.querySelectorAll<HTMLElement>(".senha-tv-linha span, small"))
          if (cruza(r, texto.getBoundingClientRect())) ruins.push(`símbolo em cima do texto ${cartao.getAttribute("data-senha")}`);
    }
    const escala = tv.width / 1920;
    for (const cartao of document.querySelectorAll<HTMLElement>(".senha-tv")) {
      const c = cartao.getBoundingClientRect();
      const nome = cartao.getAttribute("data-senha");
      for (const parte of cartao.querySelectorAll<HTMLElement>("b, span, small, img")) {
        const r = parte.getBoundingClientRect();
        if (r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1) ruins.push(`${parte.tagName} fora do cartão ${nome}`);
      }
      for (const curta of cartao.querySelectorAll<HTMLElement>(".senha-tv-curta")) if (curta.scrollWidth > curta.clientWidth + 1) ruins.push(`etiqueta curta cortada ${nome}`);
      const numero = Number(getComputedStyle(cartao.querySelector("b")!).fontSize.replace("px", ""));
      if (numero < 59.5) ruins.push(`número pequeno demais (${numero}px) ${nome}`);
      if (c.height / escala > 341) ruins.push(`cartão maior que o ideal ${nome}`);
    }
    for (const col of document.querySelectorAll<HTMLElement>(".coluna")) {
      const c = col.getBoundingClientRect();
      if (c.bottom > tv.bottom + 1) ruins.push("coluna passou da TV");
      const area = col.querySelector(".coluna-area")!.getBoundingClientRect();
      if (col.querySelector(".coluna-area")!.scrollHeight > col.querySelector<HTMLElement>(".coluna-area")!.clientHeight + 1) ruins.push("a coluna rola");
      for (const filho of col.querySelectorAll<HTMLElement>(".senha-tv")) {
        const f = filho.getBoundingClientRect();
        if (f.bottom > area.bottom + 1 || f.right > area.right + 1 || f.left < area.left - 1) ruins.push(`passou da coluna: ${filho.getAttribute("data-senha")}`);
      }
    }
    return ruins;
  });
  expect(problemas).toEqual([]);
}

test("sai do Pronto quando o cliente retira ou depois do tempo", async ({ page }) => {
  await abrirPainel(page);
  await expect(senha(pronto(page), "046")).toBeVisible();
  // 40 s: a 046 foi retirada.
  await andar(page, 41_000);
  await expect(senha(pronto(page), "046")).toHaveCount(0);
  await expect(senha(preparando(page), "046")).toHaveCount(0);
  await expect(senha(pronto(page), "045")).toBeVisible();
  // 100 s: a 045 completou 5 minutos no Pronto e sai sozinha.
  await andar(page, 61_000);
  await expect(senha(pronto(page), "045")).toHaveCount(0);
  // A 047 ficou pronta aos 10 s: ainda está aos 300 s e sai depois dos 310 s.
  await andar(page, 198_000);
  await expect(senha(pronto(page), "047")).toBeVisible();
  await andar(page, 13_000);
  await expect(senha(pronto(page), "047")).toHaveCount(0);
});

test("sem conexão: aviso no topo, sem apagar as senhas; volta sozinho", async ({ page, context }) => {
  await abrirPainel(page);
  await expect(senha(pronto(page), "046")).toBeVisible();
  await context.setOffline(true);
  await andar(page, 3_500);
  const aviso = page.getByRole("alert").filter({ hasText: "Sem conexão" });
  await expect(aviso).toHaveText("Sem conexão: se precisar, pergunte no caixa.");
  await expect(senha(pronto(page), "046")).toBeVisible();
  await expect(page.locator(".painel-tv")).toHaveAttribute("data-sem-conexao", "");
  await context.setOffline(false);
  await andar(page, 3_500);
  await expect(aviso).toHaveCount(0);
  await expect(page.locator(".painel-tv")).not.toHaveAttribute("data-sem-conexao", "");
});

test("sem conexão desde o começo: manda perguntar no caixa", async ({ page }) => {
  await abrirPainel(page, "?simular=semrede");
  await expect(page.getByText("O painel está sem conexão. Se precisar, pergunte no caixa.")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Sem conexão" })).toBeVisible();
  await expect(preparando(page)).toHaveCount(0);
});

test("muitas senhas: todas aparecem (sem \"e mais\"), só senha, primeiro nome e modo", async ({ page }) => {
  await abrirPainel(page, "?simular=cheio");
  // Pedido do responsável (26/12/2026): toda senha fica exposta; os cartões se ajustam.
  await expect(preparando(page).locator(".senha-tv")).toHaveCount(16);
  await expect(pronto(page).locator(".senha-tv")).toHaveCount(10);
  await expect(page.getByText(/e mais \d/)).toHaveCount(0);
  // Cada cartão: a senha (3 dígitos) e, às vezes, UMA palavra (o primeiro nome). Nada de sobrenome, telefone ou e-mail.
  const textos = await preparando(page).locator(".senha-tv").allInnerTexts();
  for (const t of textos) expect(t.replace(/\s+/g, " ").trim()).toMatch(/^\d{3}( [A-Za-zÀ-ÿ]+)?$/);
  // Os prontos: o mesmo e a etiqueta do modo; os dois modos aparecem.
  const prontos = await pronto(page).locator(".senha-tv").allInnerTexts();
  for (const t of prontos) expect(t.replace(/\s+/g, " ").trim()).toMatch(/^\d{3}( [A-Za-zÀ-ÿ]+)? (O atendente leva até (a mesa( \d{1,3})?|a bancada)|Retire no caixa)$/);
  // Com mesa de 3 algarismos e sem mesa (Comer aqui sem número): os dois cabem.
  await expect(pronto(page).getByText("O atendente leva até a mesa 108", { exact: true })).toBeVisible();
  await expect(pronto(page).getByText("O atendente leva até a mesa", { exact: true })).toBeVisible();
  // H97: a bancada.
  await expect(pronto(page).getByText("O atendente leva até a bancada", { exact: true })).toBeVisible();
  // H96: o símbolo do app nas duas colunas.
  await expect(pronto(page).locator(".senha-tv-app").first()).toBeVisible();
  await expect(preparando(page).locator(".senha-tv-app").first()).toBeVisible();
  await expect(pronto(page).locator('[data-modo="aqui"]').first()).toBeVisible();
  await expect(pronto(page).locator('[data-modo="levar"]').first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/@|CPF|\(\d{2}\)/);
  await expect(page.locator("body")).not.toContainText(/balc[aã]o/i);
  // A TV cheia não estoura: etiquetas numa linha, cartões dentro das colunas.
  await semEstourar(page);
});

/** As senhas de uma coluna, passando pelas páginas (H98) quando há; confere o "1/2" e que nada estoura em cada página. */
async function senhasDaColuna(page: Page, coluna: ReturnType<typeof preparando>): Promise<{ senhas: Set<string>; paginas: number }> {
  const indicador = coluna.locator(".coluna-pagina");
  const lidas = new Set<string>();
  if ((await indicador.count()) === 0) {
    for (const s of await coluna.locator(".senha-tv").evaluateAll((l) => l.map((e) => e.getAttribute("data-senha")!))) lidas.add(s);
    return { senhas: lidas, paginas: 1 };
  }
  const total = Number((await indicador.innerText()).split("/")[1]);
  for (let p = 1; p <= total; p++) {
    await expect(indicador).toHaveText(`${p}/${total}`);
    await expect(indicador).toHaveAttribute("aria-label", `Página ${p} de ${total}`);
    await semEstourar(page);
    for (const s of await coluna.locator(".senha-tv").evaluateAll((l) => l.map((e) => e.getAttribute("data-senha")!))) lidas.add(s);
    // H98: a página troca a cada 8 s.
    await andar(page, 8_000);
  }
  await expect(indicador).toHaveText(`1/${total}`);
  return { senhas: lidas, paginas: total };
}

for (const n of [1, 6, 20, 40, 80])
  test(`ajuste automático com ${n} senha(s) em cada coluna: todas aparecem e nada estoura`, async ({ page }) => {
    await abrirPainel(page, `?senhas=${n}`);
    await expect(pronto(page).locator(".senha-tv").first()).toBeVisible();
    await semEstourar(page);
    const prep = await senhasDaColuna(page, preparando(page));
    const prt = await senhasDaColuna(page, pronto(page));
    // Nenhuma senha some: todas estão na tela ou nas páginas.
    expect(prep.senhas.size).toBe(n);
    expect(prt.senhas.size).toBe(n);
    if (n <= 20) expect([prep.paginas, prt.paginas]).toEqual([1, 1]);
    if (n === 80) expect(prep.paginas * prt.paginas).toBeGreaterThan(1);
    // Os cartões de uma coluna têm todos o mesmo tamanho.
    for (const col of [preparando(page), pronto(page)]) {
      const tamanhos = await col.locator(".senha-tv").evaluateAll((l) => [...new Set(l.map((e) => `${e.getBoundingClientRect().width}x${e.getBoundingClientRect().height}`))]);
      expect(tamanhos).toHaveLength(1);
    }
    if (n === 1) {
      // Poucas: o tamanho ideal (máximo) de hoje.
      await expect(pronto(page).locator(".senhas")).toHaveAttribute("data-nivel", "grande");
      expect(await pronto(page).locator(".senha-tv b").evaluate((e) => getComputedStyle(e).fontSize)).toBe("160px");
      expect(await preparando(page).locator(".senha-tv b").evaluate((e) => getComputedStyle(e).fontSize)).toBe("84px");
    }
    // A troca de tamanho é suave (nada pisca).
    expect(await pronto(page).locator(".senha-tv").first().evaluate((e) => getComputedStyle(e).transitionProperty)).toContain("width");
  });

test("cartão enxuto (H98): no Pronto fica o número e \"M12\", \"Bancada\", \"Mesa\" ou \"Caixa\"; o leitor de tela ouve tudo", async ({ page }) => {
  await abrirPainel(page, "?senhas=30");
  await expect(pronto(page).locator(".senhas")).toHaveAttribute("data-nivel", "compacto");
  await expect(pronto(page).locator(".senha-tv-modo")).toHaveCount(0);
  const curtas = await pronto(page).locator(".senha-tv-curta").allInnerTexts();
  for (const t of curtas) expect(t.trim()).toMatch(/^(M\d{1,3}|Bancada|Mesa|Caixa)$/);
  expect(new Set(curtas.map((t) => t.trim().replace(/\d+/, "N")))).toEqual(new Set(["MN", "Bancada", "Mesa", "Caixa"]));
  // O rótulo para o leitor de tela continua completo.
  await expect(pronto(page).locator('[data-senha="100"]')).toHaveAttribute("aria-label", "Senha 100, Ana, O atendente leva até a mesa 12");
  await expect(preparando(page).locator(".senhas")).toHaveAttribute("data-nivel", "compacto");
  await semEstourar(page);
});
