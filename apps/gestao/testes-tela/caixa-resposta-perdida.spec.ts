import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, operadorDoCaixa, SENHA, sql, voltarHorarioDaLoja } from "./ajudas";

/**
 * O caixa quando a resposta se perde DEPOIS de gravar (faxina, defeito 2): abrir, suprimento e fechar repetidos não gravam em
 * dobro, e a tela nunca diz "feito" para o que não foi gravado. Sangria e suprimento com o valor corrigido depois da
 * resposta perdida: o servidor recusa (409, a 1ª já entrou), a chave fica a mesma e tocar de novo não lança em dobro.
 * Só dados fictícios.
 */
test.use({ viewport: { width: 1280, height: 900 } });

const fecharOCaixaAberto = () => {
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-perdida-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
};
// O caixa que ficou aberto de outro arquivo (ou de uma repetição) fecha antes; e nenhum fica aberto para o próximo.
test.beforeEach(fecharOCaixaAberto);
test.afterEach(fecharOCaixaAberto);

test("a resposta que se perde depois de gravar não lança o suprimento duas vezes nem atrapalha abrir e fechar o caixa", async ({ page }) => {
  test.setTimeout(120_000);
  const doCaixa = "(SELECT id FROM caixa_sessao WHERE operador_id = (SELECT id FROM usuario WHERE login = 'caixa') ORDER BY id DESC LIMIT 1)";
  const suprimentos = () => consultar(`SELECT count(*) || ':' || coalesce(sum(valor_centavos), 0) FROM caixa_movimento WHERE tipo = 'suprimento' AND sessao_id = ${doCaixa}`);
  /**
   * O servidor recebe e grava, mas a resposta não chega ao aparelho: `erro` = chega um 502 (o proxy caiu); `nada` = a
   * internet cai (a chamada e as 3 repetições automáticas ficam sem resposta). Devolve as chaves que a tela mandou.
   */
  const perderAResposta = async (rota: string, como: "erro" | "nada") => {
    const chaves: string[] = [];
    await page.route(`**${rota}`, async (r) => {
      chaves.push((r.request().postDataJSON() as { chave: string }).chave);
      expect((await r.fetch()).ok()).toBe(true);
      if (como === "erro") await r.fulfill({ status: 502, contentType: "text/html", body: "<h1>502</h1>" });
      else await r.abort("internetdisconnected");
    });
    return chaves;
  };
  const NAO_CONCLUIU = "Não foi possível concluir. Tente de novo.";

  await entrar(page, "caixa");
  await page.goto("/caixa");

  /** Preenche a abertura e perde a resposta depois de gravar (se o servidor pede o motivo da diferença, escreve e tenta de novo). */
  const abrirPerdendoAResposta = async (notasDe50: string) => {
    await expect(page.getByTestId("abrir-caixa")).toBeVisible();
    const chips = page.getByTestId("abrir-caixa").getByRole("group", { name: "Terminal" }).getByRole("button");
    if ((await chips.count()) > 1) await chips.first().click();
    for (const caixa of await page.getByTestId("checklist").getByRole("checkbox").all()) await caixa.check();
    await page.getByTestId("fundo-5000").fill(notasDe50);
    await page.route("**/api/caixa/abrir", async (r) => {
      const resposta = await r.fetch();
      await r.fulfill(resposta.ok() ? { status: 502, contentType: "text/html", body: "<h1>502</h1>" } : { response: resposta });
    });
    await page.getByTestId("abrir").click();
    const motivo = page.getByTestId("motivo-fundo");
    await expect(page.getByText(NAO_CONCLUIU).or(motivo)).toBeVisible();
    if (await motivo.isVisible()) {
      await motivo.fill("Teste de tela");
      await page.getByTestId("abrir").click();
    }
    await expect(page.getByText(NAO_CONCLUIU)).toBeVisible();
    await page.unroute("**/api/caixa/abrir");
    return consultar(`SELECT ${doCaixa}`);
  };
  /** Fecha (passagem: o dinheiro todo fica) e perde a resposta depois de gravar. */
  const fechar = page.getByTestId("janela-fechar");
  const fecharPerdendoAResposta = async (notasDe50: string) => {
    await page.getByRole("button", { name: "Fechar o caixa" }).click();
    await fechar.getByTestId("contado-5000").fill(notasDe50);
    await fechar.getByTestId("passagem").check();
    await perderAResposta("/api/caixa/fechar", "erro");
    await fechar.getByTestId("confirmar-fechar").click();
    await expect(fechar.getByText(NAO_CONCLUIU)).toBeVisible();
    await page.unroute("**/api/caixa/fechar");
  };
  const fecharAJanela = async (janela: Locator) => {
    await janela.getByRole("button", { name: "Cancelar" }).click();
    await janela.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(janela).toBeHidden();
  };

  // Abrir: gravou e veio 502. Tocar de novo abre (a mesma abertura), em vez de "Você já tem um caixa aberto".
  const sessao = await abrirPerdendoAResposta("3");
  await page.getByTestId("abrir").click();
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  expect(consultar(`SELECT ${doCaixa}`)).toBe(sessao);

  // Suprimento: nas duas formas de perder a resposta, a segunda tentativa vai com a MESMA chave e nada entra de novo.
  for (const [i, como] of (["erro", "nada"] as const).entries()) {
    await page.getByRole("button", { name: "Suprimento" }).click();
    const janela = page.getByTestId("janela-movimento");
    await janela.getByTestId("valor").fill("50,00");
    await janela.getByTestId("motivo").fill("Troco miúdo");
    await janela.getByTestId("login-autoriza").fill("supervisor");
    // A recusa pela regra (senha errada) foi respondida e não guardou a chave: a próxima tentativa vai com a MESMA chave e
    // entra normal (a chave só troca quando o servidor grava; revisão do PR 711).
    await janela.getByTestId("senha-autoriza").fill("senha-errada-1234");
    const [recusado] = await Promise.all([page.waitForRequest("**/api/caixa/movimento"), janela.getByRole("button", { name: "Lançar suprimento" }).click()]);
    await expect(janela.getByTestId("senha-autoriza")).toHaveValue("");
    const chaves = await perderAResposta("/api/caixa/movimento", como);
    await janela.getByTestId("senha-autoriza").fill(SENHA);
    await janela.getByRole("button", { name: "Lançar suprimento" }).click();
    await expect(janela.getByText(como === "erro" ? NAO_CONCLUIU : "Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
    expect(new Set(chaves).size).toBe(1);
    expect(chaves).toHaveLength(como === "erro" ? 1 : 4);
    expect(chaves[0]).toBe((recusado.postDataJSON() as { chave: string }).chave);
    expect(suprimentos()).toBe(`${i + 1}:${(i + 1) * 5000}`);
    await page.unroute("**/api/caixa/movimento");
    await janela.getByTestId("senha-autoriza").fill(SENHA);
    const [denovo] = await Promise.all([page.waitForRequest("**/api/caixa/movimento"), janela.getByRole("button", { name: "Lançar suprimento" }).click()]);
    expect((denovo.postDataJSON() as { chave: string }).chave).toBe(chaves[0]);
    await expect(page.getByText("Suprimento de R$ 50,00 lançada.")).toBeVisible();
    expect(suprimentos()).toBe(`${i + 1}:${(i + 1) * 5000}`);
    await expect(page.getByTestId("numero-suprimentos")).toContainText(String(i + 1));
  }

  // Mudou o valor depois da resposta perdida: a tela não diz "lançado" para um valor que não entrou.
  await page.getByRole("button", { name: "Suprimento" }).click();
  const janela = page.getByTestId("janela-movimento");
  await janela.getByTestId("valor").fill("50,00");
  await janela.getByTestId("motivo").fill("Troco miúdo");
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await perderAResposta("/api/caixa/movimento", "erro");
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText(NAO_CONCLUIU)).toBeVisible();
  await page.unroute("**/api/caixa/movimento");
  await janela.getByTestId("valor").fill("60,00");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText("O lançamento anterior já tinha entrado, com outro valor, motivo ou envelope.")).toBeVisible();
  expect(suprimentos()).toBe("3:15000");
  await page.reload();
  await expect(page.getByTestId("numero-suprimentos")).toContainText("3");

  // Fechou a janela depois da resposta perdida: a lista já mostra o que entrou, e lançar o MESMO de novo não entra em dobro.
  const lancar = async (valor: string, motivoDoTeste: string) => {
    await page.getByRole("button", { name: "Suprimento" }).click();
    await janela.getByTestId("valor").fill(valor);
    await janela.getByTestId("motivo").fill(motivoDoTeste);
    await janela.getByTestId("login-autoriza").fill("supervisor");
    await janela.getByTestId("senha-autoriza").fill(SENHA);
    await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  };
  const perderEFechar = async () => {
    await perderAResposta("/api/caixa/movimento", "erro");
    await lancar("70,00", "Moedas");
    await expect(janela.getByText(NAO_CONCLUIU)).toBeVisible();
    await page.unroute("**/api/caixa/movimento");
    await fecharAJanela(janela);
  };
  await perderEFechar();
  await expect(page.getByTestId("numero-suprimentos")).toContainText("4");
  expect(suprimentos()).toBe("4:22000");
  await lancar("70,00", "Moedas");
  await expect(page.getByText("a tentativa anterior já tinha entrado, e nada foi lançado de novo")).toBeVisible();
  expect(suprimentos()).toBe("4:22000");
  // E a chave guardada não gruda: o mesmo valor e motivo, agora de verdade outro lançamento, entra.
  await lancar("70,00", "Moedas");
  await expect(page.getByText("Suprimento de R$ 70,00 lançada.")).toBeVisible();
  expect(suprimentos()).toBe("5:29000");
  // Outro lançamento depois de uma resposta perdida: a janela volta com a chave pendente; com outro motivo, o servidor diz que
  // o anterior já entrou (409) e a pendência some. Depois de fechar e conferir, o outro lançamento entra, com chave própria.
  await perderEFechar();
  expect(suprimentos()).toBe("6:36000");
  await lancar("70,00", "Cédulas miúdas");
  await expect(janela.getByText("O lançamento anterior já tinha entrado, com outro valor, motivo ou envelope.")).toBeVisible();
  expect(suprimentos()).toBe("6:36000");
  await janela.getByTestId("fechar-e-conferir").click();
  await expect(janela).toBeHidden();
  await lancar("70,00", "Cédulas miúdas");
  await expect(page.getByText("Suprimento de R$ 70,00 lançada.")).toBeVisible();
  expect(suprimentos()).toBe("7:43000");

  // Fechar: gravou e veio 502; a pessoa recontou. A tela não diz que a contagem nova ficou registrada, nem mostra valor.
  await fecharPerdendoAResposta("2");
  await fechar.getByTestId("contado-5000").fill("5");
  await fechar.getByTestId("confirmar-fechar").click();
  const recusa = fechar.getByText("O seu caixa já tinha sido fechado na primeira tentativa");
  await expect(recusa).toBeVisible();
  await expect(recusa).not.toContainText("R$");
  await expect(page.getByText("Caixa fechado.")).toHaveCount(0);
  expect(consultar(`SELECT contado_centavos FROM caixa_fechamento WHERE sessao_id = ${sessao}`)).toBe("10000");
  // Fechando a janela, a tela já mostra o caixa fechado.
  await fecharAJanela(fechar);

  // Abrir com o troco recontado depois da resposta perdida: não diz "aberto" para a contagem que não foi gravada.
  const outra = await abrirPerdendoAResposta("4");
  expect(outra).not.toBe(sessao);
  await page.getByTestId("fundo-5000").fill("9");
  await page.getByTestId("abrir").click();
  await expect(page.getByText("O seu caixa já tinha sido aberto na primeira tentativa")).toBeVisible();
  await expect(page.getByTestId("caixa-aberto")).toHaveCount(0);
  expect(consultar(`SELECT fundo_centavos FROM caixa_sessao WHERE id = ${outra}`)).toBe("20000");
  await page.reload();
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();

  // Fechar de novo com a MESMA contagem: confirma, em vez de "Não há caixa aberto para fechar".
  await fecharPerdendoAResposta("4");
  await fechar.getByTestId("confirmar-fechar").click();
  await expect(page.getByText("Caixa fechado.")).toBeVisible();
  expect(consultar(`SELECT count(*) FROM caixa_fechamento WHERE sessao_id = ${outra}`)).toBe("1");

  // Turno novo na mesma tela, com o suprimento e o fechamento do anterior sem resposta: o suprimento igual, agora de verdade, entra.
  await abrirPerdendoAResposta("4");
  await page.getByTestId("abrir").click();
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  await perderEFechar();
  expect(suprimentos()).toBe("1:7000");
  await fecharPerdendoAResposta("4");
  await fecharAJanela(fechar);
  await abrirPerdendoAResposta("4");
  await page.getByTestId("abrir").click();
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  expect(suprimentos()).toBe("0:0");
  await lancar("70,00", "Moedas");
  await expect(page.getByText("Suprimento de R$ 70,00 lançada.")).toBeVisible();
  expect(suprimentos()).toBe("1:7000");

  // A repetição, na segunda janela, também perde a resposta: a terceira tentativa continua dizendo que a de antes já tinha entrado.
  await perderEFechar();
  await perderAResposta("/api/caixa/movimento", "erro");
  await lancar("70,00", "Moedas");
  await expect(janela.getByText(NAO_CONCLUIU)).toBeVisible();
  await page.unroute("**/api/caixa/movimento");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(page.getByText("a tentativa anterior já tinha entrado, e nada foi lançado de novo")).toBeVisible();
  expect(suprimentos()).toBe("2:14000");
});

/** Entra como caixa e abre o caixa com 3 notas de 50 (R$ 150,00). */
async function abrirComTresNotas(page: Page) {
  await entrar(page, "caixa");
  await page.goto("/caixa");
  await expect(page.getByTestId("abrir-caixa")).toBeVisible();
  const chips = page.getByTestId("abrir-caixa").getByRole("group", { name: "Terminal" }).getByRole("button");
  if ((await chips.count()) > 1) await chips.first().click();
  for (const caixa of await page.getByTestId("checklist").getByRole("checkbox").all()) await caixa.check();
  await page.getByTestId("fundo-5000").fill("3");
  await page.getByTestId("abrir").click();
  const motivo = page.getByTestId("motivo-fundo");
  await expect(page.getByTestId("caixa-aberto").or(motivo)).toBeVisible();
  if (await motivo.isVisible()) {
    await motivo.fill("Teste de tela");
    await page.getByTestId("abrir").click();
  }
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
}
const DO_CAIXA = "(SELECT id FROM caixa_sessao WHERE operador_id = (SELECT id FROM usuario WHERE login = 'caixa') AND fechada_em IS NULL)";
const JA_ENTROU = "O lançamento anterior já tinha entrado, com outro valor, motivo ou envelope.";
/** A 1ª chamada chega ao servidor, que grava; a resposta é cortada (a chamada e as 3 repetições automáticas). Depois, de verdade. */
async function cortarAPrimeira(page: Page) {
  const chaves: string[] = [];
  await page.route("**/api/caixa/movimento", async (r) => {
    chaves.push((r.request().postDataJSON() as { chave: string }).chave);
    if (chaves.length > 4) return r.continue();
    if (chaves.length === 1) expect((await r.fetch()).ok()).toBe(true);
    return r.abort("internetdisconnected");
  });
  return chaves;
}

/**
 * A 1ª chamada chega ao servidor, que grava, e a resposta fica PRESA (a tela fica em "Lançando...") até `soltar()`; as outras
 * vão ao servidor de verdade. Guarda a chave de cada chamada.
 */
async function prenderAPrimeira(page: Page) {
  const chaves: string[] = [];
  let soltar!: () => void;
  const solta = new Promise<void>((ok) => (soltar = ok));
  let entregue!: () => void;
  const foiEntregue = new Promise<void>((ok) => (entregue = ok));
  await page.route("**/api/caixa/movimento", async (r) => {
    chaves.push((r.request().postDataJSON() as { chave: string }).chave);
    if (chaves.length > 1) return r.continue();
    const resposta = await r.fetch();
    expect(resposta.ok()).toBe(true);
    await solta;
    await r.fulfill({ response: resposta }).catch(() => undefined);
    entregue();
  });
  return { chaves, soltar, foiEntregue };
}
/** Preenche a janela de movimento aberta (com a autorização do supervisor). */
async function preencher(janela: Locator, valor: string, motivo: string, envelope?: string) {
  await janela.getByTestId("valor").fill(valor);
  await janela.getByTestId("motivo").fill(motivo);
  if (envelope) await janela.getByTestId("envelope").fill(envelope);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
}
const contar = (tipo: "sangria" | "suprimento") =>
  consultar(`SELECT count(*) || ':' || coalesce(sum(valor_centavos), 0) FROM caixa_movimento WHERE tipo = '${tipo}' AND sessao_id = ${DO_CAIXA}`);
const AVISO = /^O lançamento anterior \(R\$ 50,00 às \d{2}:\d{2}\) pode ter entrado\. Toque em Lançar para conferir: se já entrou, nada é lançado de novo\.$/;

for (const tipo of ["suprimento", "sangria"] as const) {
  test(`${tipo}: gravou e a resposta se perdeu; com o valor corrigido vem o 409, a chave fica e tocar de novo não lança em dobro`, async ({ page }) => {
    test.setTimeout(120_000);
    const nome = tipo === "sangria" ? "Sangria" : "Suprimento";
    const doCaixa = "(SELECT id FROM caixa_sessao WHERE operador_id = (SELECT id FROM usuario WHERE login = 'caixa') AND fechada_em IS NULL)";
    const movimentos = () => consultar(`SELECT count(*) || ':' || coalesce(sum(valor_centavos), 0) FROM caixa_movimento WHERE tipo = '${tipo}' AND sessao_id = ${doCaixa}`);
    // O dinheiro que deveria estar na gaveta (fundo + suprimentos - sangrias; o teste não recebe nada em dinheiro).
    const saldo = () =>
      consultar(`SELECT s.fundo_centavos + coalesce((SELECT sum(CASE m.tipo WHEN 'suprimento' THEN m.valor_centavos ELSE -m.valor_centavos END)
        FROM caixa_movimento m WHERE m.sessao_id = s.id), 0) FROM caixa_sessao s WHERE s.id = ${doCaixa}`);
    await abrirComTresNotas(page);
    expect(saldo()).toBe("15000");

    await page.getByRole("button", { name: nome }).click();
    const janela = page.getByTestId("janela-movimento");
    await janela.getByTestId("valor").fill("50,00");
    await janela.getByTestId("motivo").fill("Teste da chave");
    if (tipo === "sangria") await janela.getByTestId("envelope").fill(`T${Date.now().toString(36).toUpperCase()}`);
    await janela.getByTestId("login-autoriza").fill("supervisor");
    await janela.getByTestId("senha-autoriza").fill(SENHA);
    // A 1ª chamada chega ao servidor, que grava; a resposta é cortada (a internet cai: a chamada e as 3 repetições automáticas).
    const chaves: string[] = [];
    await page.route("**/api/caixa/movimento", async (r) => {
      chaves.push((r.request().postDataJSON() as { chave: string }).chave);
      if (chaves.length > 4) return r.continue();
      if (chaves.length === 1) expect((await r.fetch()).ok()).toBe(true);
      return r.abort("internetdisconnected");
    });
    const lancar = janela.getByRole("button", { name: `Lançar ${tipo}` });
    await lancar.click();
    await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
    expect(movimentos()).toBe("1:5000");
    // A pessoa corrige o valor para 60,00 e toca: a 1ª já entrou, o servidor recusa com a frase e a janela leva a conferir.
    await janela.getByTestId("valor").fill("60,00");
    await janela.getByTestId("senha-autoriza").fill(SENHA);
    await lancar.click();
    const jaEntrou = janela.getByText("O lançamento anterior já tinha entrado, com outro valor, motivo ou envelope.");
    await expect(jaEntrou).toBeVisible();
    await expect(janela.getByTestId("fechar-e-conferir")).toBeVisible();
    // Tocar de novo em Lançar: a mesma chave, recusado de novo; nada entra em dobro.
    await janela.getByTestId("senha-autoriza").fill(SENHA);
    await lancar.click();
    await expect.poll(() => chaves.length).toBe(6);
    await expect(jaEntrou).toBeVisible();
    expect(new Set(chaves).size).toBe(1);
    expect(movimentos()).toBe("1:5000");
    expect(saldo()).toBe(tipo === "suprimento" ? "20000" : "10000");
    await page.unroute("**/api/caixa/movimento");
    // Fechar e conferir: a janela fecha e a lista mostra o lançamento que entrou (um só).
    await janela.getByTestId("fechar-e-conferir").click();
    await expect(janela).toBeHidden();
    // A lista relida mostra um lançamento só, nos dois tipos.
    await expect(page.getByTestId(tipo === "suprimento" ? "numero-suprimentos" : "numero-sangrias")).toHaveText("1");
    expect(movimentos()).toBe("1:5000");
  });
}

test("suprimento: resposta perdida, a pessoa cancela e descarta, reabre e lança R$ 60,00: a janela volta com a mesma chave e avisa; um movimento só, de R$ 50,00", async ({ page }) => {
  test.setTimeout(120_000);
  const movimentos = () => consultar(`SELECT count(*) || ':' || coalesce(sum(valor_centavos), 0) FROM caixa_movimento WHERE tipo = 'suprimento' AND sessao_id = ${DO_CAIXA}`);
  await abrirComTresNotas(page);
  await page.getByRole("button", { name: "Suprimento" }).click();
  const janela = page.getByTestId("janela-movimento");
  await janela.getByTestId("valor").fill("50,00");
  await janela.getByTestId("motivo").fill("Troco da reabertura");
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  const chaves = await cortarAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  expect(movimentos()).toBe("1:5000");
  // Cancela e descarta.
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toBeHidden();
  // Reabre: volta com o que ficou sem resposta e o aviso, com o valor e a hora.
  await page.getByRole("button", { name: "Suprimento" }).click();
  const aviso = janela.getByTestId("aviso-pendente");
  await expect(aviso).toHaveText(/^O lançamento anterior \(R\$ 50,00 às \d{2}:\d{2}\) pode ter entrado\. Toque em Lançar para conferir: se já entrou, nada é lançado de novo\.$/);
  await expect(janela.getByTestId("valor")).toHaveValue("50,00");
  await expect(janela.getByTestId("motivo")).toHaveValue("Troco da reabertura");
  // Corrige para R$ 60,00 e lança: vai com a MESMA chave, o servidor diz que o anterior já entrou.
  await janela.getByTestId("valor").fill("60,00");
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText(JA_ENTROU)).toBeVisible();
  await expect.poll(() => chaves.length).toBe(5);
  expect(new Set(chaves).size).toBe(1);
  await expect(aviso).toHaveCount(0);
  expect(movimentos()).toBe("1:5000");
  await page.unroute("**/api/caixa/movimento");
  await janela.getByTestId("fechar-e-conferir").click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("numero-suprimentos")).toHaveText("1");
  // A pendência sumiu com a resposta do servidor: a próxima janela abre vazia, sem aviso.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("valor")).toHaveValue("");
  await expect(janela.getByTestId("aviso-pendente")).toHaveCount(0);
  expect(movimentos()).toBe("1:5000");
});

test("sangria: resposta perdida e a pessoa troca o envelope: o servidor diz que o anterior já entrou; um movimento só", async ({ page }) => {
  test.setTimeout(120_000);
  const movimentos = () => consultar(`SELECT count(*) || ':' || coalesce(sum(valor_centavos), 0) FROM caixa_movimento WHERE tipo = 'sangria' AND sessao_id = ${DO_CAIXA}`);
  await abrirComTresNotas(page);
  await page.getByRole("button", { name: "Sangria" }).click();
  const janela = page.getByTestId("janela-movimento");
  const sufixo = Date.now().toString(36).toUpperCase();
  await janela.getByTestId("valor").fill("50,00");
  await janela.getByTestId("motivo").fill("Gaveta cheia");
  await janela.getByTestId("envelope").fill(`A${sufixo}`);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  const chaves = await cortarAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  expect(movimentos()).toBe("1:5000");
  // Troca o número do envelope e lança: a mesma chave; antes, só "Chave já usada."; agora a frase do anterior que já entrou.
  await janela.getByTestId("envelope").fill(`B${sufixo}`);
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(janela.getByText(JA_ENTROU)).toBeVisible();
  await expect(janela.getByTestId("fechar-e-conferir")).toBeVisible();
  await expect.poll(() => chaves.length).toBe(5);
  expect(new Set(chaves).size).toBe(1);
  expect(movimentos()).toBe("1:5000");
  await page.unroute("**/api/caixa/movimento");
  await janela.getByTestId("fechar-e-conferir").click();
  await expect(janela).toBeHidden();
  await expect(page.getByTestId("numero-sangrias")).toHaveText("1");
  expect(movimentos()).toBe("1:5000");
});

test("B1: fecha a janela durante \"Lançando...\" (o servidor gravou, a resposta presa) e reabre: mesma chave e aviso; R$ 60,00 é recusado; um movimento só", async ({ page }) => {
  test.setTimeout(120_000);
  await abrirComTresNotas(page);
  await page.getByRole("button", { name: "Suprimento" }).click();
  const janela = page.getByTestId("janela-movimento");
  await preencher(janela, "50,00", "Troco preso");
  const presa = await prenderAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByRole("button", { name: "Lançando..." })).toBeVisible();
  await expect.poll(() => contar("suprimento")).toBe("1:5000");
  // Fecha a janela com o envio no ar.
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toBeHidden();
  // Reabre: a pendência foi guardada antes de enviar; volta com o mesmo conteúdo, o aviso e a mesma chave.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await expect(janela.getByTestId("valor")).toHaveValue("50,00");
  await janela.getByTestId("valor").fill("60,00");
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText(JA_ENTROU)).toBeVisible();
  expect(presa.chaves).toHaveLength(2);
  expect(new Set(presa.chaves).size).toBe(1);
  expect(contar("suprimento")).toBe("1:5000");
  presa.soltar();
  await presa.foiEntregue;
  await page.unroute("**/api/caixa/movimento");
  await janela.getByTestId("fechar-e-conferir").click();
  await expect(page.getByTestId("numero-suprimentos")).toHaveText("1");
  expect(contar("suprimento")).toBe("1:5000");
});

test("B2: uma pendência por tipo: a sangria sem resposta não apaga a do suprimento sem resposta; nada entra em dobro", async ({ page }) => {
  test.setTimeout(150_000);
  await abrirComTresNotas(page);
  const janela = page.getByTestId("janela-movimento");
  const fechar = async () => {
    await janela.getByRole("button", { name: "Cancelar" }).click();
    await janela.getByRole("button", { name: "Descartar", exact: true }).click();
    await expect(janela).toBeHidden();
  };
  // Suprimento de R$ 50,00: gravou e a resposta se perdeu; fecha.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await preencher(janela, "50,00", "Troco do B2");
  const chaves = await cortarAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  const chaveDoSuprimento = chaves[0];
  await page.unroute("**/api/caixa/movimento");
  await fechar();
  // Sangria de R$ 50,00: também sem resposta; fecha.
  await page.getByRole("button", { name: "Sangria" }).click();
  await preencher(janela, "50,00", "Gaveta do B2", `B2${Date.now().toString(36).toUpperCase()}`);
  await cortarAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  await page.unroute("**/api/caixa/movimento");
  await fechar();
  expect(contar("suprimento")).toBe("1:5000");
  expect(contar("sangria")).toBe("1:5000");
  // Reabre o suprimento: a pendência dele continua (a da sangria é outra); com R$ 60,00, o servidor recusa.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await janela.getByTestId("valor").fill("60,00");
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  const [envio] = await Promise.all([page.waitForRequest("**/api/caixa/movimento"), janela.getByRole("button", { name: "Lançar suprimento" }).click()]);
  expect((envio.postDataJSON() as { chave: string }).chave).toBe(chaveDoSuprimento);
  await expect(janela.getByText(JA_ENTROU)).toBeVisible();
  expect(contar("suprimento")).toBe("1:5000");
  await janela.getByTestId("fechar-e-conferir").click();
  // E a sangria também continua pendente.
  await page.getByRole("button", { name: "Sangria" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  expect(contar("sangria")).toBe("1:5000");
});

test("resposta atrasada: chega com a janela nova aberta; relê a lista sem fechar nem mexer na janela nova; um movimento só", async ({ page }) => {
  test.setTimeout(120_000);
  await abrirComTresNotas(page);
  await page.getByRole("button", { name: "Suprimento" }).click();
  const janela = page.getByTestId("janela-movimento");
  await preencher(janela, "50,00", "Troco atrasado");
  const presa = await prenderAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByRole("button", { name: "Lançando..." })).toBeVisible();
  await expect.poll(() => contar("suprimento")).toBe("1:5000");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toBeHidden();
  // A janela nova (com a pendência), e a pessoa começa a mexer no motivo.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await janela.getByTestId("motivo").fill("Troco atrasado (conferindo)");
  // A resposta presa (2xx) chega agora: a lista é relida; a janela nova continua aberta, com o que a pessoa escreveu.
  presa.soltar();
  await presa.foiEntregue;
  await expect(page.getByTestId("numero-suprimentos")).toHaveText("1");
  await expect(janela).toBeVisible();
  await expect(janela.getByTestId("motivo")).toHaveValue("Troco atrasado (conferindo)");
  await expect(page.getByText("Suprimento de R$ 50,00 lançada.")).toHaveCount(0);
  await page.unroute("**/api/caixa/movimento");
  // Lança da janela nova: a mesma chave; com o motivo mudado, o servidor diz que o anterior já entrou. Um movimento só.
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText(JA_ENTROU)).toBeVisible();
  expect(contar("suprimento")).toBe("1:5000");
});

/** Suprimento de R$ 50,00 que grava e perde a resposta (a chamada e as 3 repetições); fecha a janela. Devolve a chave. */
async function suprimentoSemResposta(page: Page, motivo: string) {
  const janela = page.getByTestId("janela-movimento");
  await page.getByRole("button", { name: "Suprimento" }).click();
  await preencher(janela, "50,00", motivo);
  const chaves = await cortarAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  await page.unroute("**/api/caixa/movimento");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toBeHidden();
  expect(contar("suprimento")).toBe("1:5000");
  return chaves[0]!;
}
/** Reabre o suprimento (tem de voltar com o aviso e o conteúdo), lança com `valor` e confere a chave enviada. */
async function reabrirELancar(page: Page, valor: string, chave: string) {
  const janela = page.getByTestId("janela-movimento");
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await expect(janela.getByTestId("valor")).toHaveValue("50,00");
  await janela.getByTestId("valor").fill(valor);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  const [envio] = await Promise.all([page.waitForRequest("**/api/caixa/movimento"), janela.getByRole("button", { name: "Lançar suprimento" }).click()]);
  expect((envio.postDataJSON() as { chave: string }).chave).toBe(chave);
  if (valor === "50,00") await expect(page.getByText("Suprimento de R$ 50,00: a tentativa anterior já tinha entrado, e nada foi lançado de novo.")).toBeVisible();
  else await expect(janela.getByText(JA_ENTROU)).toBeVisible();
  expect(contar("suprimento")).toBe("1:5000");
}

for (const valor of ["60,00", "50,00"]) {
  test(`B3: resposta perdida, vai a "Receber" e volta pelo menu: a pendência continua; com R$ ${valor}, um movimento só`, async ({ page }) => {
    test.setTimeout(120_000);
    await abrirComTresNotas(page);
    const chave = await suprimentoSemResposta(page, `Troco B3 ${valor}`);
    // Sai pelo menu (navegação dentro do aplicativo: a tela do turno desmonta) e volta.
    await page.getByRole("link", { name: "Receber", exact: true }).first().click();
    await expect(page).toHaveURL(/\/caixa\/receber/);
    await page.getByRole("link", { name: "Início do turno" }).first().click();
    await expect(page).toHaveURL(/\/caixa$/);
    await expect(page.getByTestId("caixa-aberto")).toBeVisible();
    await reabrirELancar(page, valor, chave);
    // Nada de senha guardada na aba.
    const guardado = await page.evaluate(() => JSON.stringify(sessionStorage));
    expect(guardado).not.toContain(SENHA);
  });
}

test("F5 com pendência: recarregar a página não perde o suprimento sem resposta; um movimento só", async ({ page }) => {
  test.setTimeout(120_000);
  await abrirComTresNotas(page);
  const chave = await suprimentoSemResposta(page, "Troco do F5");
  await page.reload();
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  await reabrirELancar(page, "50,00", chave);
});

test("B4: o 403 atrasado do 1º envio não apaga a pendência do 2º envio (que gravou e perdeu a resposta); um movimento só", async ({ page }) => {
  test.setTimeout(150_000);
  await abrirComTresNotas(page);
  const janela = page.getByTestId("janela-movimento");
  // 1º envio: senha errada, o servidor recusa (403) e a resposta fica presa. 2º: grava e a resposta se perde (e as 3
  // repetições). Depois, de verdade.
  const chaves: string[] = [];
  let soltar!: () => void;
  const solta = new Promise<void>((ok) => (soltar = ok));
  let entregue!: () => void;
  const foiEntregue = new Promise<void>((ok) => (entregue = ok));
  let statusDoPrimeiro = 0;
  await page.route("**/api/caixa/movimento", async (r) => {
    chaves.push((r.request().postDataJSON() as { chave: string }).chave);
    const n = chaves.length;
    if (n === 1) {
      const resposta = await r.fetch();
      statusDoPrimeiro = resposta.status();
      await solta;
      await r.fulfill({ response: resposta }).catch(() => undefined);
      return entregue();
    }
    if (n === 2) expect((await r.fetch()).ok()).toBe(true);
    if (n <= 5) return r.abort("internetdisconnected");
    return r.continue();
  });
  await page.getByRole("button", { name: "Suprimento" }).click();
  await janela.getByTestId("valor").fill("50,00");
  await janela.getByTestId("motivo").fill("Troco do B4");
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill("senha-errada-1234");
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByRole("button", { name: "Lançando..." })).toBeVisible();
  await expect.poll(() => statusDoPrimeiro).toBe(403);
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toBeHidden();
  // Reabre (a pendência do 1º envio, ainda sem resposta), com a senha certa: grava e perde a resposta.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  expect(contar("suprimento")).toBe("1:5000");
  // Chega agora o 403 do 1º envio: a chave foi enviada duas vezes, então a recusa não apaga a pendência.
  soltar();
  await foiEntregue;
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toBeHidden();
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(page.getByText("Suprimento de R$ 50,00: a tentativa anterior já tinha entrado, e nada foi lançado de novo.")).toBeVisible();
  expect(new Set(chaves).size).toBe(1);
  expect(contar("suprimento")).toBe("1:5000");
  await page.unroute("**/api/caixa/movimento");
});

/** Vai a "Receber" pelo menu e volta ao turno: a tela do turno desmonta e monta de novo. */
async function irAReceberEVoltar(page: Page) {
  await page.getByRole("link", { name: "Receber", exact: true }).first().click();
  await expect(page).toHaveURL(/\/caixa\/receber/);
  await page.getByRole("link", { name: "Início do turno" }).first().click();
  await expect(page).toHaveURL(/\/caixa$/);
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
}
/** As chamadas de movimento, pela ordem: `presa` (grava e a resposta fica presa até soltar), `perdida` (grava e a resposta
 * se perde), `cortada` (nem chega), `real` (vai ao servidor). Depois da lista, de verdade. */
async function roteiroDoMovimento(page: Page, roteiro: ("presa" | "perdida" | "cortada")[]) {
  const chaves: string[] = [];
  const status: number[] = [];
  let soltar!: () => void;
  const solta = new Promise<void>((ok) => (soltar = ok));
  let entregue!: () => void;
  const foiEntregue = new Promise<void>((ok) => (entregue = ok));
  await page.route("**/api/caixa/movimento", async (r) => {
    chaves.push((r.request().postDataJSON() as { chave: string }).chave);
    const passo = roteiro[chaves.length - 1];
    if (!passo) return r.continue();
    if (passo === "cortada") return r.abort("internetdisconnected");
    const resposta = await r.fetch();
    status.push(resposta.status());
    if (passo === "perdida") return r.abort("internetdisconnected");
    await solta;
    await r.fulfill({ response: resposta }).catch(() => undefined);
    entregue();
  });
  return { chaves, status, soltar, foiEntregue };
}
const fecharEDescartar = async (janela: Locator) => {
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(janela).toBeHidden();
};

test("B5 caso 1: a resposta do suprimento chega (tela antiga) depois de a sangria ficar pendente: a sangria continua pendente; 1 sangria", async ({ page }) => {
  test.setTimeout(150_000);
  await abrirComTresNotas(page);
  const janela = page.getByTestId("janela-movimento");
  // Suprimento: grava e a resposta fica presa; fecha a janela e troca de tela (a tela antiga continua esperando a resposta).
  const rota = await roteiroDoMovimento(page, ["presa", "perdida", "cortada", "cortada", "cortada"]);
  await page.getByRole("button", { name: "Suprimento" }).click();
  await preencher(janela, "50,00", "Troco do B5");
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByRole("button", { name: "Lançando..." })).toBeVisible();
  await expect.poll(() => contar("suprimento")).toBe("1:5000");
  await fecharEDescartar(janela);
  await irAReceberEVoltar(page);
  // Sangria: grava e perde a resposta (e as 3 repetições); fecha.
  await page.getByRole("button", { name: "Sangria" }).click();
  await preencher(janela, "50,00", "Gaveta do B5", `B5${Date.now().toString(36).toUpperCase()}`);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  await fecharEDescartar(janela);
  expect(contar("sangria")).toBe("1:5000");
  // Chega a resposta presa do suprimento (na tela antiga, já desmontada): limpa só a pendência do suprimento.
  rota.soltar();
  await rota.foiEntregue;
  await page.getByRole("button", { name: "Sangria" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(page.getByText("Sangria de R$ 50,00: a tentativa anterior já tinha entrado, e nada foi lançado de novo.")).toBeVisible();
  expect(contar("sangria")).toBe("1:5000");
  expect(contar("suprimento")).toBe("1:5000");
  await page.unroute("**/api/caixa/movimento");
});

test("B5 caso 2: o B4 com troca de tela no meio: o 403 atrasado (tela antiga) não apaga a pendência do 2º envio; 1 suprimento", async ({ page }) => {
  test.setTimeout(150_000);
  await abrirComTresNotas(page);
  const janela = page.getByTestId("janela-movimento");
  const rota = await roteiroDoMovimento(page, ["presa", "perdida", "cortada", "cortada", "cortada"]);
  // 1º envio, com a senha errada: o servidor recusa (403) e a resposta fica presa.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await janela.getByTestId("valor").fill("50,00");
  await janela.getByTestId("motivo").fill("Troco do B5 caso 2");
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill("senha-errada-1234");
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect.poll(() => rota.status[0]).toBe(403);
  await fecharEDescartar(janela);
  await irAReceberEVoltar(page);
  // 2º envio (tela nova), com a senha certa: grava e perde a resposta.
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  expect(contar("suprimento")).toBe("1:5000");
  // Chega o 403 do 1º envio, na tela antiga: a chave foi enviada duas vezes; a pendência fica.
  rota.soltar();
  await rota.foiEntregue;
  await fecharEDescartar(janela);
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(page.getByText("Suprimento de R$ 50,00: a tentativa anterior já tinha entrado, e nada foi lançado de novo.")).toBeVisible();
  expect(new Set(rota.chaves).size).toBe(1);
  expect(contar("suprimento")).toBe("1:5000");
  await page.unroute("**/api/caixa/movimento");
});

test("B6: A tem uma pendência; B entra na mesma aba e abre o caixa dele; A volta e vê o aviso; 1 suprimento", async ({ page }) => {
  test.setTimeout(150_000);
  const fecharDoProgramador = () => {
    sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      SELECT id, 0, '{}', 0, '{}', 'tela-b6-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'programador')`);
    sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'programador')`);
  };
  fecharDoProgramador();
  // Um segundo terminal (fictício) para o caixa de B; no fim ele é desativado (a semente tem um só).
  const nomeDoTerminal = `Caixa B6 ${Date.now().toString(36)}`;
  sql(`INSERT INTO caixa_terminal (unidade_id, nome) SELECT unidade_id, '${nomeDoTerminal}' FROM caixa_terminal ORDER BY id LIMIT 1`);
  const terminalDeB = Number(consultar(`SELECT id FROM caixa_terminal WHERE nome = '${nomeDoTerminal}'`));
  // O menu de B guarda as telas visitadas; no fim volta ao que era (o teste do programador em caixa.spec.ts conta os links).
  const DO_PROGRAMADOR = "(SELECT id FROM usuario WHERE login = 'programador')";
  const visitadosAntes = consultar(`SELECT coalesce((SELECT visitados::text FROM menu_preferencia WHERE usuario_id = ${DO_PROGRAMADOR}), 'nenhum')`);
  try {
    await abrirComTresNotas(page);
    const chave = await suprimentoSemResposta(page, "Troco do B6");
    // B (o programador) entra na MESMA aba, abre o caixa dele e vê a tela do turno.
    await page.context().clearCookies();
    await entrar(page, "programador", true);
    const sit = await (await page.request.get("/api/caixa")).json();
    const r = await page.request.post("/api/caixa/abrir", {
      data: { operador: await operadorDoCaixa(page.request), terminalId: terminalDeB, fundo: { "5000": 1 }, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-b6-abrir-${Date.now()}` },
    });
    expect(r.ok(), await r.text()).toBeTruthy();
    await page.goto("/caixa");
    await expect(page.getByTestId("caixa-aberto")).toBeVisible();
    // A pendência de B é outra: a janela dele abre vazia.
    await page.getByRole("button", { name: "Suprimento" }).click();
    await expect(page.getByTestId("janela-movimento").getByTestId("aviso-pendente")).toHaveCount(0);
    await page.getByTestId("janela-movimento").getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByTestId("janela-movimento")).toBeHidden();
    // A volta: a pendência dele continua.
    await page.context().clearCookies();
    await entrar(page, "caixa");
    await page.goto("/caixa");
    await expect(page.getByTestId("caixa-aberto")).toBeVisible();
    await reabrirELancar(page, "50,00", chave);
  } finally {
    fecharDoProgramador();
    sql(`INSERT INTO caixa_terminal_estado (terminal_id, ativo, por) SELECT ${terminalDeB}, false, id FROM usuario WHERE login = 'gerente'`);
    if (visitadosAntes === "nenhum") sql(`DELETE FROM menu_preferencia WHERE usuario_id = ${DO_PROGRAMADOR}`);
    else sql(`UPDATE menu_preferencia SET visitados = '${visitadosAntes}'::text[] WHERE usuario_id = ${DO_PROGRAMADOR}`);
  }
});

test("outra aba: B entra em outra aba do mesmo navegador; a tela de A recebe a situação de B e não apaga a pendência de A; 1 suprimento", async ({ page }) => {
  test.setTimeout(150_000);
  const DO_PROGRAMADOR = "(SELECT id FROM usuario WHERE login = 'programador')";
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-outra-aba-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = ${DO_PROGRAMADOR}`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${DO_PROGRAMADOR}`);
  // O menu de B guarda as telas visitadas; no fim volta ao que era (o teste do programador em caixa.spec.ts conta os links).
  const visitadosAntes = consultar(`SELECT coalesce((SELECT visitados::text FROM menu_preferencia WHERE usuario_id = ${DO_PROGRAMADOR}), 'nenhum')`);
  try {
    // A (o caixa), na 1ª aba: o suprimento grava e a resposta se perde.
    await abrirComTresNotas(page);
    const chave = await suprimentoSemResposta(page, "Troco da outra aba");
    // B (o programador) entra numa 2ª aba do MESMO navegador: o login de B vale para as duas abas.
    const outra = await page.context().newPage();
    await page.context().clearCookies();
    await entrar(outra, "programador", true);
    await outra.close();
    // A tela de A (ainda aberta) relê o caixa: recebe a situação de B (sem caixa aberto). Não pode apagar a pendência de A.
    const janela = page.getByTestId("janela-movimento");
    await page.getByRole("button", { name: "Suprimento" }).click();
    await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
    const relida = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/caixa" && r.request().method() === "GET");
    await janela.getByRole("button", { name: "Cancelar" }).click();
    expect(((await (await relida).json()) as { sessao: unknown }).sessao).toBeNull();
    // A tela de A vê que o operador mudou: avisa e não mostra o caixa de B (nem o "Abrir o caixa").
    await expect(page.getByTestId("outra-pessoa")).toHaveText(OUTRA_PESSOA);
    await expect(page.getByTestId("abrir-caixa")).toHaveCount(0);
    // A entra de novo na 1ª aba: a pendência dele continua.
    await page.context().clearCookies();
    await entrar(page, "caixa");
    await page.goto("/caixa");
    await expect(page.getByTestId("caixa-aberto")).toBeVisible();
    await reabrirELancar(page, "50,00", chave);
  } finally {
    if (visitadosAntes === "nenhum") sql(`DELETE FROM menu_preferencia WHERE usuario_id = ${DO_PROGRAMADOR}`);
    else sql(`UPDATE menu_preferencia SET visitados = '${visitadosAntes}'::text[] WHERE usuario_id = ${DO_PROGRAMADOR}`);
  }
});

const OUTRA_PESSOA = "Outra pessoa entrou neste navegador. Entre de novo para continuar.";
const DO_PROGRAMADOR = "(SELECT id FROM usuario WHERE login = 'programador')";
/** Fecha o caixa que o programador deixou aberto (repetição ou outro arquivo). */
function fecharOCaixaDoProgramador() {
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-409-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = ${DO_PROGRAMADOR}`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${DO_PROGRAMADOR}`);
}
/**
 * B (o programador) entra numa 2ª aba do MESMO navegador (o login dele vale para as duas abas) e, com `comCaixa`, abre o
 * caixa dele num terminal fictício. Devolve o que desfazer no fim (fechar o caixa, desativar o terminal, as telas
 * visitadas do programador como eram: o teste do programador em caixa.spec.ts conta os links do menu).
 */
async function bEntraEmOutraAba(page: Page, comCaixa: boolean) {
  fecharOCaixaDoProgramador();
  const visitadosAntes = consultar(`SELECT coalesce((SELECT visitados::text FROM menu_preferencia WHERE usuario_id = ${DO_PROGRAMADOR}), 'nenhum')`);
  const nomeDoTerminal = `Caixa 409 ${Date.now().toString(36)}`;
  sql(`INSERT INTO caixa_terminal (unidade_id, nome) SELECT unidade_id, '${nomeDoTerminal}' FROM caixa_terminal ORDER BY id LIMIT 1`);
  const terminal = Number(consultar(`SELECT id FROM caixa_terminal WHERE nome = '${nomeDoTerminal}'`));
  const desfazer = () => {
    fecharOCaixaDoProgramador();
    sql(`INSERT INTO caixa_terminal_estado (terminal_id, ativo, por) SELECT ${terminal}, false, id FROM usuario WHERE login = 'gerente'`);
    if (visitadosAntes === "nenhum") sql(`DELETE FROM menu_preferencia WHERE usuario_id = ${DO_PROGRAMADOR}`);
    else sql(`UPDATE menu_preferencia SET visitados = '${visitadosAntes}'::text[] WHERE usuario_id = ${DO_PROGRAMADOR}`);
  };
  const outra = await page.context().newPage();
  await page.context().clearCookies();
  await entrar(outra, "programador", true);
  if (comCaixa) {
    const sit = await (await outra.request.get("/api/caixa")).json();
    const r = await outra.request.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(outra.request), terminalId: terminal, fundo: { "5000": 1 }, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-409-abrir-${Date.now()}` } });
    expect(r.ok(), await r.text()).toBeTruthy();
  }
  await outra.close();
  return desfazer;
}
const movimentosDoProgramador = () =>
  consultar(`SELECT count(*) FROM caixa_movimento m JOIN caixa_sessao s ON s.id = m.sessao_id WHERE s.operador_id = ${DO_PROGRAMADOR} AND s.fechada_em IS NULL`);

for (const comCaixa of [true, false]) {
  test(`L3, a brecha: A tem a pendência, B entra em outra aba ${comCaixa ? "COM" : "SEM"} caixa entre a conferência e o envio; o envio de A sai com o login de B e o turno de A: turno_outro, nada entra, a aba bloqueia e a pendência fica; 1 suprimento`, async ({ page }) => {
    test.setTimeout(150_000);
    await abrirComTresNotas(page);
    const chave = await suprimentoSemResposta(page, `Troco do 409 ${comCaixa ? "com" : "sem"} caixa`);
    // A situação de A, como a tela a viu por último (a conferência do operador antes de lançar vê esta: a corrida).
    const deA = await (await page.request.get("/api/caixa")).json();
    const desfazer = await bEntraEmOutraAba(page, comCaixa);
    try {
      await page.route(
        (u) => u.pathname === "/api/caixa",
        (r) => (r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(deA) }) : r.continue()),
      );
      const janela = page.getByTestId("janela-movimento");
      await page.getByRole("button", { name: "Suprimento" }).click();
      await expect(janela.getByTestId("aviso-pendente")).toHaveText(AVISO);
      await janela.getByTestId("login-autoriza").fill("supervisor");
      await janela.getByTestId("senha-autoriza").fill(SENHA);
      const [envio] = await Promise.all([page.waitForRequest("**/api/caixa/movimento"), janela.getByRole("button", { name: "Lançar suprimento" }).click()]);
      expect((envio.postDataJSON() as { chave: string }).chave).toBe(chave);
      // O turno que vai é o da tela de A (a conferência viu A: a brecha de milissegundos); o servidor recusa.
      expect((envio.postDataJSON() as { turno: number }).turno).toBe(deA.sessao.id);
      await expect(janela.getByText(TELA_ANTIGA)).toBeVisible();
      await expect(janela.getByTestId("fechar-e-conferir")).toHaveCount(0);
      await expect(janela.getByRole("button", { name: "Lançar suprimento" })).toBeDisabled();
      await expect(page.getByTestId("outra-pessoa")).toHaveText(TELA_ANTIGA);
      expect(movimentosDoProgramador()).toBe("0");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      // A entra de novo nesta aba: a pendência continua; lançar devolve o já gravado.
      await page.context().clearCookies();
      await entrar(page, "caixa");
      await page.goto("/caixa");
      await expect(page.getByTestId("caixa-aberto")).toBeVisible();
      await reabrirELancar(page, "50,00", chave);
    } finally {
      desfazer();
    }
  });
}

test("a aba antiga de A não lança no caixa de B: B entrou em outra aba; a conferência do operador antes de lançar avisa e nada é enviado", async ({ page }) => {
  test.setTimeout(150_000);
  await abrirComTresNotas(page);
  const desfazer = await bEntraEmOutraAba(page, true);
  try {
    const envios: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === "/api/caixa/movimento") envios.push(r.url());
    });
    // A tela de A ainda mostra o caixa de A; ele abre o suprimento e lança.
    const janela = page.getByTestId("janela-movimento");
    await page.getByRole("button", { name: "Suprimento" }).click();
    await preencher(janela, "50,00", "Troco na aba antiga");
    await janela.getByRole("button", { name: "Lançar suprimento" }).click();
    await expect(janela.getByText(OUTRA_PESSOA)).toBeVisible();
    await expect(janela.getByRole("button", { name: "Lançar suprimento" })).toBeDisabled();
    await expect(page.getByTestId("outra-pessoa")).toHaveText(OUTRA_PESSOA);
    // Nada foi enviado, e o caixa de B continua sem movimento.
    await page.waitForTimeout(500);
    expect(envios).toHaveLength(0);
    expect(movimentosDoProgramador()).toBe("0");
    expect(contar("suprimento")).toBe("0:0");
  } finally {
    desfazer();
  }
});

/** A frase do `turno_outro` (MSG_TURNO_OUTRO em caixa-comum.ts). */
const TELA_ANTIGA = "O caixa mudou desde que esta tela abriu (outra pessoa entrou neste navegador, ou o turno mudou). Atualize a página para continuar.";
const TURNO_MUDOU = "O turno deste caixa mudou. Nada foi lançado: confira o valor e toque de novo para lançar no turno de agora.";
const OUTRO_TURNO = "A tentativa anterior entrou no turno passado. Confira o valor e lance de novo, se precisar.";

test("B1: a resposta se perde no turno 1, o turno troca com a janela aberta; tocar de novo não deixa o operador preso: chave nova, lança no turno 2; F5 sem pendência", async ({ page }) => {
  test.setTimeout(150_000);
  await abrirComTresNotas(page);
  const turno1 = consultar(DO_CAIXA);
  const janela = page.getByTestId("janela-movimento");
  await page.getByRole("button", { name: "Suprimento" }).click();
  await preencher(janela, "50,00", "Troco do B1");
  const chaves = await cortarAPrimeira(page);
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText("Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
  await page.unroute("**/api/caixa/movimento");
  expect(contar("suprimento")).toBe("1:5000");
  const chave = chaves[0]!;
  // Com a janela aberta, o turno 1 fecha e o mesmo operador abre o turno 2 (em outro lugar).
  const terminal = consultar(`SELECT terminal_id FROM caixa_sessao WHERE id = ${turno1}`);
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-b1-' || id, operador_id FROM caixa_sessao WHERE id = ${turno1}`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${turno1}`);
  const sit = await (await page.request.get("/api/caixa")).json();
  const aberto = await page.request.post("/api/caixa/abrir", { data: { operador: await operadorDoCaixa(page.request), terminalId: Number(terminal), fundo: {}, checklist: sit.checklist, chave: `tela-b1-abrir-${Date.now()}` } });
  expect(aberto.ok(), await aberto.text()).toBeTruthy();
  const turno2 = consultar(DO_CAIXA);
  expect(turno2).not.toBe(turno1);
  const envios: { chave: string; turno?: number }[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/caixa/movimento") envios.push(r.postDataJSON() as { chave: string; turno?: number });
  });
  const lancar = janela.getByRole("button", { name: "Lançar suprimento" });
  // 1º toque: a conferência vê o turno novo; nada é enviado.
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await lancar.click();
  await expect(janela.getByText(TURNO_MUDOU)).toBeVisible();
  expect(envios).toHaveLength(0);
  // 2º toque, antes de fechar: vai a chave do turno 1 com o turno 2; o servidor diz que ela entrou no turno passado.
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await lancar.click();
  await expect(janela.getByText(OUTRO_TURNO)).toBeVisible();
  expect(envios).toEqual([expect.objectContaining({ chave, turno: Number(turno2) })]);
  await expect(janela.getByTestId("fechar-e-conferir")).toHaveCount(0);
  // 3º toque: chave nova; lança no turno 2 (o operador não fica preso).
  await janela.getByTestId("senha-autoriza").fill(SENHA);
  await lancar.click();
  await expect(page.getByText("Suprimento de R$ 50,00 lançada.")).toBeVisible();
  expect(envios).toHaveLength(2);
  expect(envios[1]!.chave).not.toBe(chave);
  expect(contar("suprimento")).toBe("1:5000");
  expect(consultar(`SELECT count(*) || ':' || coalesce(sum(valor_centavos), 0) FROM caixa_movimento WHERE sessao_id = ${turno1}`)).toBe("1:5000");
  // F5: nenhuma pendência volta (nem a do turno 1, nem a do 2).
  await page.reload();
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  await page.getByRole("button", { name: "Suprimento" }).click();
  await expect(janela.getByTestId("valor")).toBeVisible();
  await expect(janela.getByTestId("aviso-pendente")).toHaveCount(0);
  await expect(janela.getByTestId("valor")).toHaveValue("");
  expect(contar("suprimento")).toBe("1:5000");
});

test("L1: sangria com envelope já usado: \"Este envelope já foi usado. Confira a lista de sangrias...\"; a recusa de um envio só apaga a pendência; com outro envelope, lança", async ({ page }) => {
  test.setTimeout(120_000);
  await abrirComTresNotas(page);
  const janela = page.getByTestId("janela-movimento");
  const usado = `L1${Date.now().toString(36).toUpperCase()}`;
  await page.getByRole("button", { name: "Sangria" }).click();
  await preencher(janela, "50,00", "Cofre do L1", usado);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(page.getByText("Sangria de R$ 50,00 lançada.")).toBeVisible();
  // O mesmo envelope em outra sangria: recusa clara.
  await page.getByRole("button", { name: "Sangria" }).click();
  await preencher(janela, "20,00", "Cofre do L1, de novo", usado.toLowerCase());
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(janela.getByText("Este envelope já foi usado. Confira a lista de sangrias; se for outra, use outro envelope.")).toBeVisible();
  await expect(janela.getByTestId("fechar-e-conferir")).toHaveCount(0);
  expect(contar("sangria")).toBe("1:5000");
  // Fecha e reabre: nada pendente (a recusa apagou a pendência do envio único).
  await fecharEDescartar(janela);
  await page.getByRole("button", { name: "Sangria" }).click();
  await expect(janela.getByTestId("valor")).toBeVisible();
  await expect(janela.getByTestId("aviso-pendente")).toHaveCount(0);
  await expect(janela.getByTestId("valor")).toHaveValue("");
  await preencher(janela, "20,00", "Cofre do L1, outro envelope", `${usado}B`);
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(page.getByText("Sangria de R$ 20,00 lançada.")).toBeVisible();
  expect(contar("sangria")).toBe("2:7000");
});

test("L2: A com a janela de fechar aberta, B entra em outra aba com o caixa dele, A confirma: recusado; nada fecha (nem o de B com a contagem de A)", async ({ page }) => {
  test.setTimeout(150_000);
  await abrirComTresNotas(page);
  const turnoDeA = consultar(DO_CAIXA);
  const fechar = page.getByTestId("janela-fechar");
  await page.getByRole("button", { name: "Fechar o caixa" }).click();
  await fechar.getByTestId("contado-5000").fill("3");
  await fechar.getByTestId("passagem").check();
  const desfazer = await bEntraEmOutraAba(page, true);
  try {
    const caixaDeB = consultar(`SELECT id FROM caixa_sessao WHERE operador_id = ${DO_PROGRAMADOR} AND fechada_em IS NULL`);
    const [envio] = await Promise.all([page.waitForRequest("**/api/caixa/fechar"), fechar.getByTestId("confirmar-fechar").click()]);
    expect((envio.postDataJSON() as { turno: number }).turno).toBe(Number(turnoDeA));
    await expect(fechar.getByText(TELA_ANTIGA)).toBeVisible();
    await expect(fechar.getByTestId("confirmar-fechar")).toBeDisabled();
    await expect(page.getByTestId("outra-pessoa")).toHaveText(TELA_ANTIGA);
    // Os dois caixas continuam abertos, sem fechamento.
    expect(consultar(`SELECT count(*) FROM caixa_sessao WHERE id IN (${turnoDeA}, ${caixaDeB}) AND fechada_em IS NULL`)).toBe("2");
    expect(consultar(`SELECT count(*) FROM caixa_fechamento WHERE sessao_id IN (${turnoDeA}, ${caixaDeB})`)).toBe("0");
  } finally {
    desfazer();
  }
});

test("L2 no Receber: A com a conta aberta, B entra em outra aba com o caixa dele, A confirma: recusado; nada é pago no caixa de B; a aba bloqueia", async ({ page, browser }) => {
  test.setTimeout(150_000);
  // O teste lança café: a loja abre o dia todo (o teste pode rodar fora do horário) e volta no fim.
  abrirLojaParaOTeste();
  let pedidoId = 0;
  let desfazer = () => {};
  try {
    // Atendente (outro navegador): um café no balcão, enviado, com a conta pedida.
    const atendente = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await entrar(atendente, "atendente");
    await atendente.goto("/atendimento/novo-pedido");
    await atendente.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
    await atendente.getByTestId("enviar-cozinha").click();
    await expect(atendente.getByRole("status")).toContainText("Enviado para a cozinha");
    const resposta = atendente.waitForResponse((r) => r.url().endsWith("/api/pedidos/pedir-conta"));
    await atendente.getByTestId("pedir-conta").click();
    pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;
    await atendente.context().close();
    await abrirComTresNotas(page);
    const turnoDeA = consultar(DO_CAIXA);
    await page.goto("/caixa/receber");
    const linha = page.getByTestId(`conta-${pedidoId}`);
    await linha.getByRole("button", { name: /^Receber/ }).click();
    const janela = page.getByTestId("janela-conta");
    await expect(janela.getByTestId("itens-da-conta")).toContainText("Café expresso");
    await janela.getByRole("button", { name: "Dinheiro" }).click();
    await janela.getByTestId("valor-recebido").fill("100,00");
    desfazer = await bEntraEmOutraAba(page, true);
    const [envio] = await Promise.all([page.waitForRequest("**/api/caixa/receber"), janela.getByTestId("confirmar-receber").click()]);
    expect((envio.postDataJSON() as { turno: number }).turno).toBe(Number(turnoDeA));
    await expect(janela.getByText(TELA_ANTIGA)).toBeVisible();
    await expect(page.getByTestId("tela-antiga")).toHaveText(TELA_ANTIGA);
    expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`)).toBe("0");
    // Outro toque: a aba ficou antiga e nada é enviado.
    const envios: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === "/api/caixa/receber") envios.push(r.url());
    });
    await janela.getByTestId("confirmar-receber").click();
    await expect(janela.getByText(TELA_ANTIGA)).toBeVisible();
    await page.waitForTimeout(500);
    expect(envios).toHaveLength(0);
    expect(consultar(`SELECT count(*) FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`)).toBe("0");
  } finally {
    desfazer();
    voltarHorarioDaLoja();
    if (pedidoId) sql(`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT ${pedidoId}, 'fechado', id FROM usuario WHERE login = 'gerente'
      AND NOT EXISTS (SELECT 1 FROM pedido_fim WHERE pedido_id = ${pedidoId})`);
  }
});

test("aba com o JavaScript antigo (não manda o turno): o servidor recusa com turno_outro, a aba bloqueia e nada entra", async ({ page }) => {
  test.setTimeout(120_000);
  await abrirComTresNotas(page);
  // A tela de antes desta regra: o mesmo pedido, sem o campo `turno`.
  const semTurno: unknown[] = [];
  await page.route("**/api/caixa/movimento", async (r) => {
    const corpo = r.request().postDataJSON() as Record<string, unknown>;
    delete corpo.turno;
    semTurno.push(corpo);
    await r.continue({ postData: JSON.stringify(corpo) });
  });
  const janela = page.getByTestId("janela-movimento");
  await page.getByRole("button", { name: "Suprimento" }).click();
  await preencher(janela, "50,00", "Troco da aba antiga");
  await janela.getByRole("button", { name: "Lançar suprimento" }).click();
  await expect(janela.getByText(TELA_ANTIGA)).toBeVisible();
  await expect(janela.getByRole("button", { name: "Lançar suprimento" })).toBeDisabled();
  await expect(page.getByTestId("outra-pessoa")).toHaveText(TELA_ANTIGA);
  expect(semTurno).toHaveLength(1);
  expect(contar("suprimento")).toBe("0:0");
  await page.unroute("**/api/caixa/movimento");
});

test("L-b: A e B sem caixa; A está em \"Abrir o caixa\", B entra em outra aba e A confirma: recusado (operador_outro), a aba bloqueia e nada abre", async ({ page }) => {
  test.setTimeout(150_000);
  await entrar(page, "caixa");
  await page.goto("/caixa");
  await expect(page.getByTestId("abrir-caixa")).toBeVisible();
  const chips = page.getByTestId("abrir-caixa").getByRole("group", { name: "Terminal" }).getByRole("button");
  if ((await chips.count()) > 1) await chips.first().click();
  for (const caixa of await page.getByTestId("checklist").getByRole("checkbox").all()) await caixa.check();
  await page.getByTestId("fundo-5000").fill("3");
  const operadorDeA = Number(consultar("SELECT id FROM usuario WHERE login = 'caixa'"));
  const desfazer = await bEntraEmOutraAba(page, false);
  try {
    const [envio] = await Promise.all([page.waitForRequest("**/api/caixa/abrir"), page.getByTestId("abrir").click()]);
    expect((envio.postDataJSON() as { operador: number }).operador).toBe(operadorDeA);
    await expect(page.getByTestId("outra-pessoa")).toHaveText(OPERADOR_OUTRO);
    await expect(page.getByTestId("abrir-caixa")).toHaveCount(0);
    // Nada abriu: nem para A, nem para B.
    expect(consultar(`SELECT count(*) FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id IN (${operadorDeA}, ${DO_PROGRAMADOR})`)).toBe("0");
  } finally {
    desfazer();
  }
});
/** A frase do `operador_outro` (MSG_OPERADOR_OUTRO em caixa-comum.ts). */
const OPERADOR_OUTRO = "Outra pessoa entrou neste navegador desde que esta tela abriu. Atualize a página para continuar.";
