import { expect, test, type Locator } from "@playwright/test";
import { abrirLojaParaOTeste, consultar, entrar, itensDoMenuAgrupado, SENHA, semEstouroDeLargura, sql, voltarHorarioDaLoja } from "./ajudas";

// Caixa (E17 parte 1, decisão 0038): o caixa confere a lista, conta o troco, abre, faz uma sangria com a
// senha do supervisor e fecha às cegas. O gerente muda o limite da gaveta. Só dados fictícios.

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1280, height: 900 } });

// Os testes lançam café: a loja abre o dia todo (o teste pode rodar fora do horário) e volta no fim.
test.afterAll(() => voltarHorarioDaLoja());

test.beforeAll(() => {
  abrirLojaParaOTeste();
  // Repetição do teste: o caixa da semente pode ter ficado aberto.
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'caixa')`);
});

test("o caixa abre com o troco contado, faz uma sangria autorizada e fecha às cegas", async ({ page }) => {
  await entrar(page, "caixa");
  await page.goto("/caixa");
  const form = page.getByTestId("abrir-caixa");
  await expect(form).toBeVisible();
  // Sem a lista conferida não abre.
  await page.getByTestId("fundo-5000").fill("2");
  await page.getByTestId("fundo-1000").fill("5");
  await expect(page.getByTestId("fundo-total")).toHaveText("R$ 150,00");
  const chips = form.getByRole("group", { name: "Terminal" }).getByRole("button");
  if ((await chips.count()) > 1) await chips.first().click();
  await page.getByTestId("abrir").click();
  await expect(page.getByText("Confira todos os itens da lista antes de abrir.")).toBeVisible();
  for (const caixa of await page.getByTestId("checklist").getByRole("checkbox").all()) await caixa.check();
  await page.getByTestId("abrir").click();
  // Se o último fechamento do terminal deixou outro valor, pede o motivo.
  // Espera a resposta: ou o caixa abre, ou o servidor pede o motivo (sem isso, a conferência corria antes da resposta).
  const motivo = page.getByTestId("motivo-fundo");
  await expect(page.getByTestId("caixa-aberto").or(motivo)).toBeVisible();
  if (await motivo.isVisible()) {
    await motivo.fill("Teste de tela");
    await page.getByTestId("abrir").click();
  }
  await expect(page.getByTestId("caixa-aberto")).toBeVisible();
  // Depois de aberto, o operador não vê mais o fundo nem o valor das sangrias (E18).
  await expect(page.getByTestId("caixa-aberto")).not.toContainText("R$");
  await semEstouroDeLargura(page);

  await page.getByRole("button", { name: "Sangria" }).click();
  const janela = page.getByTestId("janela-movimento");
  await janela.getByTestId("valor").fill("40,00");
  await janela.getByTestId("motivo").fill("Levado ao cofre");
  await janela.getByTestId("envelope").fill(`S${Date.now() % 1000000000}`);
  await janela.getByTestId("login-autoriza").fill("caixa");
  await janela.getByTestId("senha-autoriza").fill("senha-de-teste-123");
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(janela.getByText("Quem autoriza precisa ser outra pessoa")).toBeVisible();
  await janela.getByTestId("login-autoriza").fill("supervisor");
  await janela.getByTestId("senha-autoriza").fill("senha-de-teste-123");
  await janela.getByRole("button", { name: "Lançar sangria" }).click();
  await expect(page.getByText("Sangria de R$ 40,00 lançada.")).toBeVisible();
  await expect(page.getByTestId("movimentos")).toContainText("Levado ao cofre");
  await expect(page.getByTestId("movimentos")).not.toContainText("R$");

  await page.getByRole("button", { name: "Fechar o caixa" }).click();
  const fechar = page.getByTestId("janela-fechar");
  await fechar.getByTestId("contado-5000").fill("2");
  await fechar.getByTestId("contado-1000").fill("1");
  await fechar.getByTestId("deixado-5000").fill("2");
  await expect(fechar.getByTestId("contado-total")).toHaveText("R$ 110,00");
  await fechar.getByTestId("envelope-fechar").fill(`F${Date.now() % 1000000000}`);
  await fechar.getByTestId("confirmar-fechar").click();
  await expect(page.getByText("Caixa fechado.")).toBeVisible();
  // Às cegas: em nenhum momento a tela diz quanto deveria haver.
  await expect(page.getByText(/esperado|deveria haver R\$/i)).toHaveCount(0);
  await expect(page.getByTestId("abrir-caixa")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await semEstouroDeLargura(page);
  // O caixa não abre a tela dos fechamentos.
  const bloqueio = await page.request.get("/api/caixa/fechamentos");
  expect(bloqueio.status()).toBe(403);
});

test("o gerente reconta os envelopes, vê o fechamento com diferença e confere com justificativa (decisão 0069)", async ({ page, browser }) => {
  // Um caixa abre com R$ 70,00, faz uma sangria de R$ 20,00 (envelope) e fecha contando R$ 30,00: esperado R$ 50,00,
  // falta R$ 20,00 (acima da tolerância).
  // Decisão 0069 (H8): o fundo deste caixa é o troco do anterior do mesmo terminal; se um envelope daquele ainda estiver no
  // cofre, os números deste também esperam. Só no teste: os envelopes que já estavam no cofre (dos testes de antes e da
  // semente) ficam recontados, direto no banco, pelo administrador.
  sql(`INSERT INTO caixa_envelope_recontagem (envelope_id, encontrado, contado_centavos, contado_detalhe, diferenca_centavos, por)
    SELECT en.id, true, en.valor_centavos, '{}', 0, (SELECT id FROM usuario WHERE login = 'administrador') FROM caixa_envelope en
    WHERE NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id)`);
  const ctx = await browser.newContext();
  const caixa = await ctx.newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
    const r = await caixa.request.post("/api/caixa/abrir", { data: { terminalId: livre, fundo: { "5000": 1, "2000": 1 }, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-abrir-${Date.now()}` } });
    expect(r.ok()).toBe(true);
  }
  const numero = `T${Date.now() % 1000000000}`;
  const daSangria = `G${Date.now() % 1000000000}`;
  const sangria = await caixa.request.post("/api/caixa/movimento", {
    data: { tipo: "sangria", valorCentavos: 2000, motivo: "Teste de tela", envelope: daSangria, autorizacao: { login: "supervisor", senha: SENHA }, chave: `tela-sangria-${Date.now()}` },
  });
  expect(sangria.ok()).toBe(true);
  const fim = await caixa.request.post("/api/caixa/fechar", { data: { contado: { "1000": 3 }, deixado: {}, envelope: numero, chave: `tela-fechar-${Date.now()}` } });
  expect(fim.ok()).toBe(true);
  const { sessaoId } = (await fim.json()) as { sessaoId: number };
  await ctx.close();

  // O financeiro vê o relatório, mas não confere (sem `caixa.conferir`): a gaveta não tem justificativa nem botão.
  // Decisão 0069: com os envelopes no cofre, ninguém vê esperado, contado nem diferença.
  const ctxFin = await browser.newContext();
  const fin = await ctxFin.newPage();
  await entrar(fin, "financeiro");
  await fin.goto("/fechamentos-do-caixa");
  await fin.getByTestId(`fechamento-${sessaoId}`).getByRole("button", { name: /^Ver o fechamento/ }).click();
  const janelaFin = fin.getByTestId("janela-fechamento");
  await expect(janelaFin.getByTestId("relatorio")).toBeVisible();
  await expect(janelaFin.getByTestId("gaveta-cega")).toBeVisible();
  await expect(janelaFin.getByTestId("espera-recontagem")).toContainText("Reconte antes, no Cofre, os envelopes deste caixa.");
  await expect(janelaFin.getByTestId("justificativa")).toHaveCount(0);
  await expect(janelaFin.getByTestId("conferir")).toHaveCount(0);
  await ctxFin.close();

  await entrar(page, "gerente");
  await page.goto("/fechamentos-do-caixa");
  // Layout novo (decisão 0042, parte 7): a aba inicial é "Para conferir", com o número.
  await expect(page.getByRole("tab", { name: /^Para conferir/ })).toHaveAttribute("aria-selected", "true");
  // Antes da recontagem (decisão 0069): na lista, "Recontar o envelope antes" e nenhum número da gaveta.
  const cega = page.getByTestId(`fechamento-${sessaoId}`);
  await expect(cega).toContainText("Recontar o envelope antes");
  await expect(cega).toContainText("Depois da recontagem");
  await expect(cega).not.toContainText("R$");
  await cega.getByRole("button", { name: /^Ver o fechamento/ }).click();
  const janelaCega = page.getByTestId("janela-fechamento");
  await expect(janelaCega.getByTestId("gaveta-cega")).toContainText("depois que os envelopes deste caixa forem recontados");
  await expect(janelaCega.getByTestId("esperado")).toHaveCount(0);
  await expect(janelaCega.getByTestId("diferenca")).toHaveCount(0);
  await expect(janelaCega.getByTestId("conferir")).toHaveCount(0);
  // O envelope do fechamento, com a situação da recontagem (e sem o valor declarado).
  const envelopeDoFechamento = janelaCega.getByTestId("envelope-do-fechamento");
  await expect(envelopeDoFechamento).toContainText(`Envelope ${numero}`);
  await expect(janelaCega.getByTestId(`recontagem-${numero}`)).toHaveText("Para recontar");
  await expect(envelopeDoFechamento).not.toContainText("R$");
  // Recontagem cega: a sangria com o envelope no cofre aparece sem o número do envelope e sem o valor.
  const sangrias = janelaCega.getByTestId("sangrias");
  await expect(sangrias.getByTestId("sangria-para-recontar")).toContainText("Sangria (envelope no cofre, para recontar)");
  await expect(sangrias.getByTestId("sangria-para-recontar")).toContainText("Para recontar");
  await expect(sangrias).not.toContainText("R$");
  await expect(sangrias).not.toContainText(daSangria);
  await page.keyboard.press("Escape");
  await expect(janelaCega).toBeHidden();

  // Cofre (parte 2): o gerente reconta o envelope às cegas; o valor só aparece depois de gravar.
  await page.goto("/cofre");
  await expect(page.getByRole("tab", { name: /^Para recontar/ })).toHaveAttribute("aria-selected", "true");
  const envelope = page.getByTestId(`envelope-${numero}`);
  await expect(envelope).toContainText("Para recontar");
  await expect(envelope).not.toContainText("R$");
  await envelope.getByRole("button", { name: `Recontar o envelope ${numero}` }).click();
  const recontar = page.getByTestId("janela-recontar");
  // Às cegas: a gaveta da recontagem não mostra valor nenhum antes de gravar.
  await expect(recontar).toBeVisible();
  await expect(recontar.locator(".janela__cabeca")).not.toContainText("R$");
  await recontar.getByTestId("recontado-1000").fill("3");
  await recontar.getByTestId("gravar-recontagem").click();
  // Decisão 0069 (H8): com a sangria ainda no cofre, o resultado deste envelope também espera (não revela o outro).
  await expect(page.getByText(`Envelope ${numero} recontado. O resultado aparece quando todos os envelopes deste caixa forem recontados.`)).toBeVisible();
  // O envelope da sangria também, às cegas.
  await page.getByTestId(`envelope-${daSangria}`).getByRole("button", { name: `Recontar o envelope ${daSangria}` }).click();
  await expect(recontar).toBeVisible();
  await expect(recontar.locator(".janela__cabeca")).not.toContainText("R$");
  await recontar.getByTestId("recontado-2000").fill("1");
  await recontar.getByTestId("gravar-recontagem").click();
  await expect(page.getByText(`Envelope ${daSangria} conferido: R$ 20,00, igual ao declarado.`)).toBeVisible();
  // Recontado, sai de "Para recontar" e aparece em "Todos" com o resultado; a gaveta só mostra.
  await expect(page.getByTestId(`envelope-${numero}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /^Todos/ }).click();
  const recontado = page.getByTestId(`envelope-${numero}`);
  await expect(recontado).toContainText("Sem diferença");
  await recontado.getByRole("button", { name: `Ver o envelope ${numero}` }).click();
  const verEnvelope = page.getByTestId("janela-envelope");
  await expect(verEnvelope).toContainText("Declarado pelo caixa");
  await expect(verEnvelope).toContainText("R$ 30,00");
  await expect(verEnvelope.getByTestId("gravar-recontagem")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(verEnvelope).toBeHidden();
  await semEstouroDeLargura(page);

  // Com os envelopes recontados, a gaveta aparece e o gerente confere.
  await page.goto("/fechamentos-do-caixa");
  const linha = page.getByTestId(`fechamento-${sessaoId}`);
  await expect(linha).toContainText("Para conferir");
  await expect(linha).toContainText("Falta R$ 20,00");
  await expect(linha).toContainText("R$ 50,00"); // esperado
  await expect(linha).toContainText("R$ 30,00"); // contado
  await linha.getByRole("button", { name: /^Ver o fechamento/ }).click();
  const janela = page.getByTestId("janela-fechamento");
  await expect(janela.getByTestId("diferenca")).toHaveText("Falta R$ 20,00");
  await expect(janela.getByTestId("esperado")).toHaveText("R$ 50,00");
  await expect(janela.getByTestId("contado")).toHaveText("R$ 30,00");
  // O relatório mostra a recontagem; a sangria, recontada, mostra o número do envelope, o valor e o selo.
  await expect(janela.getByTestId(`recontagem-${numero}`)).toHaveText("Sem diferença");
  await expect(janela.getByTestId(`sangria-${daSangria}`)).toContainText(`Sangria, envelope ${daSangria}`);
  await expect(janela.getByTestId(`sangria-${daSangria}`)).toContainText("R$ 20,00");
  await expect(janela.getByTestId(`recontagem-${daSangria}`)).toHaveText("Sem diferença");
  await expect(janela.getByTestId("sangria-para-recontar")).toHaveCount(0);
  // O botão fica no rodapé fixo da gaveta, sempre à vista (o relatório rola por cima dele).
  await expect(janela.getByTestId("conferir")).toBeInViewport();
  await janela.getByTestId("justificativa").fill("Teste de tela: troco dado a mais");
  await janela.getByTestId("conferir").click();
  await expect(page.getByText("Fechamento conferido.")).toBeVisible();
  await expect(page.getByTestId(`fechamento-${sessaoId}`)).toHaveCount(0);
  await page.getByRole("tab", { name: /^Todos/ }).click();
  await expect(page.getByTestId(`fechamento-${sessaoId}`)).toContainText("Conferido pelo gerente");
  await semEstouroDeLargura(page);
});

test("fechamentos e cofre no celular: cartões e a gaveta de baixo para cima", async ({ page }) => {
  await entrar(page, "gerente");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/fechamentos-do-caixa");
  await page.getByRole("tab", { name: /^Todos/ }).click();
  const cartao = page.locator(".lp-cartoes [data-testid^='fechamento-']").first();
  await expect(cartao).toBeVisible();
  await expect(page.locator(".lp-tabela")).toHaveCount(0);
  await cartao.getByRole("button", { name: /^Ver o fechamento/ }).click();
  const folha = page.getByTestId("janela-fechamento");
  await expect(folha.getByTestId("relatorio")).toBeVisible();
  // Folha de baixo: encostada no fim da tela, com a largura toda.
  await expect(folha.locator(".janela__fechar")).toBeInViewport();
  const caixa = (await folha.boundingBox())!;
  expect(Math.round(caixa.y + caixa.height)).toBeGreaterThanOrEqual(843);
  expect(Math.round(caixa.width)).toBeGreaterThanOrEqual(389);
  await page.keyboard.press("Escape");
  await expect(folha).toBeHidden();
  await semEstouroDeLargura(page);
  await page.goto("/cofre");
  await page.getByRole("tab", { name: /^Todos/ }).click();
  await expect(page.locator(".lp-cartoes [data-testid^='envelope-']").first()).toBeVisible();
  await semEstouroDeLargura(page);
});

test("o gerente muda o limite da gaveta e a lista; tudo volta ao que era", async ({ page }) => {
  await entrar(page, "gerente");
  // Ajustes do caixa virou a seção Caixa de Configurações (decisão 0042, parte 8); o endereço antigo leva até ela.
  await page.goto("/ajustes-do-caixa");
  const limite = page.getByTestId("limite-gaveta");
  const antes = await limite.inputValue();
  const salvar = page.getByTestId("salvar-configuracoes");
  await limite.fill("abc");
  await salvar.click();
  await expect(page.getByText("Digite o limite em reais")).toBeVisible();
  await limite.fill("300,00");
  await salvar.click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Limite da gaveta.");
  await page.reload();
  await expect(page.getByTestId("limite-gaveta")).toHaveValue("300,00");
  // Terminal novo, desativado e desfeito pela própria mensagem.
  const nome = `Tela ${Date.now() % 100000}`;
  await page.getByRole("button", { name: "Novo terminal" }).click();
  await page.getByTestId("novo-terminal").fill(nome);
  await page.getByRole("button", { name: "Criar terminal" }).click();
  await page.getByRole("button", { name: `Desativar o terminal ${nome}` }).click();
  await expect(page.getByText(`Terminal ${nome} desativado`)).toBeVisible();
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByText(`Terminal ${nome} reativado.`)).toBeVisible();
  await page.getByRole("button", { name: `Desativar o terminal ${nome}` }).click();
  await expect(page.getByTestId("terminais-desativados")).toContainText(nome);
  await page.getByTestId("limite-gaveta").fill(antes);
  await salvar.click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Limite da gaveta.");
  await semEstouroDeLargura(page);
});

test("o atendente pede a conta; o caixa recebe em dinheiro com troco e a conta fica paga", async ({ page, browser }) => {
  // Atendente: lança um café no balcão, envia e pede a conta.
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/pedir-conta"));
  await page.getByTestId("pedir-conta").click();
  const pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;
  await expect(page.getByTestId("conta-pedida")).toBeVisible();

  // Caixa: abre o caixa pela API e recebe pela tela.
  const caixa = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const r = await caixa.request.post("/api/caixa/abrir", { data: { terminalId: sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id, fundo: { "5000": 1 }, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-abrir-${Date.now()}` } });
    expect(r.ok()).toBeTruthy();
  }
  await caixa.goto("/caixa/receber");
  const linha = caixa.getByTestId(`conta-${pedidoId}`);
  await expect(linha).toContainText("Conta pedida");
  await linha.getByRole("button", { name: /^Receber/ }).click();
  const janela = caixa.getByTestId("janela-conta");
  await expect(janela.getByTestId("itens-da-conta")).toContainText("Café expresso");
  const falta = (await janela.getByTestId("falta-pagar").innerText()).replace(/[^\d,]/g, "");
  await janela.getByRole("button", { name: "Dinheiro" }).click();
  await janela.getByTestId("valor-recebido").fill("100,00");
  await expect(janela.getByTestId("troco")).toContainText("Troco");
  expect(falta.length).toBeGreaterThan(0);
  await janela.getByTestId("confirmar-receber").click();
  await expect(caixa.getByText(/conta paga/)).toBeVisible();
  await semEstouroDeLargura(caixa);
  // Fecha o caixa do teste (às cegas).
  await caixa.request.post("/api/caixa/fechar", { data: { contado: {}, deixado: {}, chave: `tela-fechar-${Date.now()}` } });
  await caixa.context().close();
});

test("o programador (19/12/2026: \"Programador pode fazer tudo!!!\") abre o caixa pelo menu, recebe e marca Pago; o pagamento fica em nome dele; fecha às cegas", async ({ page, browser }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await page.getByTestId("enviar-cozinha").click();
  await expect(page.getByRole("status")).toContainText("Enviado para a cozinha");
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/pedir-conta"));
  await page.getByTestId("pedir-conta").click();
  const pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;

  const prog = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await entrar(prog, "programador", true);
  // No menu agrupado, as telas do caixa (só o programador as tem entre os cargos do menu agrupado).
  const menu = await itensDoMenuAgrupado(prog);
  for (const item of ["Caixa: início do turno", "Receber", "Conta do funcionário"]) expect(menu).toContain(item);
  // Repetição do teste: o caixa do programador pode ter ficado aberto.
  sql(`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'tela-prog-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'programador')`);
  sql(`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = (SELECT id FROM usuario WHERE login = 'programador')`);
  const lado = prog.locator(".menu-g__lado");
  await lado.getByRole("button", { name: "Vendas e caixa" }).click();
  await lado.getByRole("link", { name: "Caixa: início do turno" }).click();
  await expect(prog).toHaveURL(/\/caixa$/);
  const sit = await (await prog.request.get("/api/caixa")).json();
  const r = await prog.request.post("/api/caixa/abrir", { data: { terminalId: sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id, fundo: { "5000": 1 }, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-prog-abrir-${Date.now()}` } });
  expect(r.ok()).toBeTruthy();
  await prog.reload();
  await expect(prog.getByTestId("caixa-aberto")).toBeVisible();
  // Às cegas, como qualquer operador: depois de aberto, nada de valor na tela do caixa.
  await expect(prog.getByTestId("caixa-aberto")).not.toContainText("R$");

  await prog.goto("/caixa/receber");
  const linha = prog.getByTestId(`conta-${pedidoId}`);
  await expect(linha).toContainText("Conta pedida");
  await linha.getByRole("button", { name: /^Receber/ }).click();
  const janela = prog.getByTestId("janela-conta");
  await expect(janela.getByTestId("itens-da-conta")).toContainText("Café expresso");
  await janela.getByRole("button", { name: "Dinheiro" }).click();
  await janela.getByTestId("valor-recebido").fill("100,00");
  await janela.getByTestId("confirmar-receber").click();
  await expect(prog.getByText(/conta paga/)).toBeVisible();
  await semEstouroDeLargura(prog);
  // O pagamento e a sessão ficam em nome do programador (o operador daquele caixa).
  expect(consultar(`SELECT u.login FROM pedido_pagamento p JOIN usuario u ON u.id = p.por WHERE p.pedido_id = ${pedidoId}`)).toBe("programador");
  expect(consultar(`SELECT u.login FROM pedido_pagamento p JOIN caixa_sessao s ON s.id = p.sessao_id JOIN usuario u ON u.id = s.operador_id WHERE p.pedido_id = ${pedidoId}`)).toBe("programador");

  // Fecha às cegas pela tela: em nenhum momento diz quanto deveria haver.
  await prog.goto("/caixa");
  await prog.getByRole("button", { name: "Fechar o caixa" }).click();
  const fechar = prog.getByTestId("janela-fechar");
  await fechar.getByTestId("contado-5000").fill("1");
  await fechar.getByTestId("deixado-5000").fill("1");
  const envelope = fechar.getByTestId("envelope-fechar");
  if (await envelope.isVisible()) await envelope.fill(`P${Date.now() % 1000000000}`);
  await fechar.getByTestId("confirmar-fechar").click();
  await expect(prog.getByText("Caixa fechado.")).toBeVisible();
  await expect(prog.getByText(/esperado|deveria haver R\$/i)).toHaveCount(0);
  await prog.context().close();
});

test("o caixa divide a conta em partes iguais e recebe a parte de cada um", async ({ page, browser }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/enviar"));
  await page.getByTestId("enviar-cozinha").click();
  const pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;

  const caixa = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const r = await caixa.request.post("/api/caixa/abrir", { data: { terminalId: sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-abrir-${Date.now()}` } });
    expect(r.ok()).toBeTruthy();
  }
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  await janela.getByTestId("dividir").click();
  await janela.getByTestId("confirmar-dividir").click();
  await expect(janela.getByText("Conta dividida.")).toBeVisible();
  const quem = janela.getByTestId("quem-paga");
  await expect(quem).toContainText("Pessoa 1");
  await expect(quem).toContainText("Pessoa 2");
  for (const p of ["Pessoa 1", "Pessoa 2"]) {
    await janela.getByRole("button", { name: `Receber de ${p}` }).click();
    await expect(janela.getByRole("heading", { name: `Receber de ${p}` })).toBeVisible();
    await janela.getByRole("button", { name: "Pix", exact: true }).click();
    await janela.getByTestId("confirmar-receber").click();
    if (p === "Pessoa 1") await expect(quem).toContainText("Parte paga.");
  }
  await expect(caixa.getByText(/conta paga/)).toBeVisible();
  await caixa.request.post("/api/caixa/fechar", { data: { contado: {}, deixado: {}, chave: `tela-fechar-${Date.now()}` } });
  await caixa.context().close();
});

test("desconto de funcionário, conta do funcionário e quitação no caixa", async ({ page, browser }) => {
  await entrar(page, "atendente");
  await page.goto("/atendimento/novo-pedido");
  await page.getByRole("button", { name: /^Lançar Café expresso,/ }).click();
  const resposta = page.waitForResponse((r) => r.url().endsWith("/api/pedidos/enviar"));
  await page.getByTestId("enviar-cozinha").click();
  const pedidoId = ((await (await resposta).json()) as { pedidoId: number }).pedidoId;

  const caixa = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await entrar(caixa, "caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const r = await caixa.request.post("/api/caixa/abrir", { data: { terminalId: sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id, fundo: {}, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-abrir-${Date.now()}` } });
    expect(r.ok()).toBeTruthy();
  }
  await caixa.goto(`/caixa/receber?pedido=${pedidoId}`);
  const janela = caixa.getByTestId("janela-conta");
  await janela.getByRole("button", { name: "Desconto ou cortesia" }).click();
  await janela.getByRole("button", { name: "Funcionário", exact: true }).click();
  await janela.getByTestId("login-autoriza").fill("atendente");
  await janela.getByTestId("senha-autoriza").fill("senha-de-teste-123");
  await janela.getByRole("button", { name: "Aplicar" }).click();
  await expect(janela.getByText(/Desconto de funcionário \(15%\)/)).toBeVisible();
  await janela.getByRole("button", { name: "Conta do funcionário", exact: true }).click();
  await janela.getByTestId("login-funcionario").fill("atendente");
  await janela.getByTestId("senha-funcionario").fill("senha-de-teste-123");
  await janela.getByTestId("confirmar-receber").click();
  await expect(caixa.getByText(/conta paga/)).toBeVisible();

  await caixa.goto("/caixa/funcionario");
  await caixa.getByTestId("login-funcionario").fill("atendente");
  await caixa.getByRole("button", { name: "Ver a conta" }).click();
  const conta = caixa.getByTestId("conta-funcionario");
  await expect(conta).toContainText(/deve R\$/);
  // O caixa vê só quanto ele deve; os itens ficam com o funcionário e a gestão.
  await expect(conta).toContainText("ficam com o funcionário");
  await conta.getByRole("button", { name: "Pix", exact: true }).click();
  await conta.getByTestId("confirmar-quitar").click();
  await expect(conta).toContainText("deve R$ 0,00");
  await semEstouroDeLargura(caixa);
  await caixa.request.post("/api/caixa/fechar", { data: { contado: {}, deixado: {}, chave: `tela-fechar-${Date.now()}` } });
  await caixa.context().close();
});

test("sem ninguém ao lado: o caixa pede a sangria pelo sistema e o gerente aprova pelo celular", async ({ page, browser }) => {
  await entrar(page, "caixa");
  await page.goto("/caixa");
  const sit = await (await page.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
    expect((await page.request.post("/api/caixa/abrir", { data: { terminalId: livre, fundo: { "5000": 2 }, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-abrir-${Date.now()}` } })).ok()).toBe(true);
    await page.reload();
  }
  await page.getByRole("button", { name: "Sangria" }).click();
  const janela = page.getByTestId("janela-movimento");
  await janela.getByTestId("valor").fill("12,00");
  await janela.getByTestId("motivo").fill("Cofre pelo celular");
  await janela.getByTestId("envelope").fill(`C${Date.now() % 1000000000}`);
  await janela.getByRole("button", { name: "Pedir ao gerente pelo celular" }).click();
  await expect(janela.getByText(/Esperando a resposta/)).toBeVisible();

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const gerente = await ctx.newPage();
  await entrar(gerente, "gerente");
  await gerente.goto("/autorizacoes");
  // Cartões com ação (decisão 0042, "Telas faltantes"): o pedido e os botões no cartão. Decisão 0069: o gerente pode
  // recontar envelopes, então a sangria chega sem o valor; ele toca em "Ver o valor" (fica gravado) e só então aprova.
  const lista = (await (await gerente.request.get("/api/caixa/autorizacoes/pendentes")).json()) as { id: number; situacao: string; resumo: string; valorEscondido: boolean }[];
  const meu = lista.filter((x) => x.situacao === "esperando" && x.valorEscondido).sort((x, y) => y.id - x.id)[0]!;
  expect(meu.resumo).toBe("Sangria");
  const pedido = gerente.getByTestId(`autorizacao-${meu.id}`);
  await expect(pedido).toBeVisible();
  await expect(pedido).not.toContainText("R$");
  await expect(gerente.getByTestId(`valor-escondido-${meu.id}`)).toContainText("não reconta o envelope dela");
  await expect(pedido.getByRole("button", { name: /^Aprovar/ })).toHaveCount(0);
  await gerente.getByTestId(`ver-valor-${meu.id}`).click();
  await expect(pedido).toContainText("Sangria de R$ 12,00");
  await pedido.getByRole("button", { name: /^Aprovar/ }).click();
  await expect(gerente.getByText(/Aprovado: Sangria de R\$ 12,00/)).toBeVisible();
  await semEstouroDeLargura(gerente);
  await ctx.close();

  await expect(page.getByText("Sangria de R$ 12,00 lançada.")).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("movimentos")).toContainText("Cofre pelo celular");
});

test("contagem surpresa do gerente e passagem de caixa", async ({ page, browser }) => {
  const ctx = await browser.newContext();
  const caixa = await ctx.newPage();
  await entrar(caixa, "caixa");
  await caixa.goto("/caixa");
  const sit = await (await caixa.request.get("/api/caixa")).json();
  if (!sit.sessao) {
    const livre = sit.terminais.find((t: { ocupadoPor: string | null }) => !t.ocupadoPor).id;
    expect((await caixa.request.post("/api/caixa/abrir", { data: { terminalId: livre, fundo: { "5000": 2 }, checklist: sit.checklist, justificativa: "Teste de tela", chave: `tela-abrir-${Date.now()}` } })).ok()).toBe(true);
    await caixa.reload();
  }

  await entrar(page, "gerente");
  await page.goto("/fechamentos-do-caixa");
  const abertos = page.getByTestId("caixas-abertos");
  await expect(abertos).toBeVisible();
  await abertos.getByRole("button", { name: /^Contagem surpresa no/ }).first().click();
  const janela = page.getByTestId("janela-surpresa");
  // Às cegas: antes de gravar, a gaveta não mostra o esperado (só a soma do que o gerente digita, que começa em zero).
  await expect(janela).toBeVisible();
  await expect(janela.getByTestId("surpresa-total")).toHaveText("R$ 0,00");
  await expect(janela).not.toContainText(/esperado:? R\$/i);
  await expect(janela.locator(".janela__cabeca")).not.toContainText("R$");
  await janela.getByTestId("surpresa-5000").fill("2");
  await janela.getByTestId("gravar-surpresa").click();
  await expect(page.getByRole("status").filter({ hasText: /contou R\$ 100,00, esperado/ })).toBeVisible();
  await semEstouroDeLargura(page);

  // O caixa passa o caixa: todo o dinheiro fica, sem envelope.
  await caixa.getByRole("button", { name: "Fechar o caixa" }).click();
  const fechar = caixa.getByTestId("janela-fechar");
  await fechar.getByTestId("contado-5000").fill("2");
  await fechar.getByTestId("passagem").check();
  await fechar.getByTestId("confirmar-fechar").click();
  await expect(caixa.getByText("Caixa fechado.")).toBeVisible();
  await ctx.close();
});

test("o caixa parado bloqueia e só volta com a senha do operador", async ({ page }) => {
  await page.clock.install();
  await entrar(page, "caixa");
  await page.goto("/caixa");
  await page.clock.fastForward("05:10");
  const bloqueio = page.getByTestId("caixa-bloqueado");
  await expect(bloqueio).toBeVisible();
  // Esc (ou o voltar do Android) duas vezes não tira o bloqueio.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(bloqueio).toBeVisible();
  await expect(page.getByRole("button", { name: "Fechar o caixa" })).toHaveCount(0);
  await bloqueio.getByTestId("senha-desbloquear").fill("errada-123456");
  await bloqueio.getByRole("button", { name: "Desbloquear" }).click();
  await expect(bloqueio.getByText("Senha incorreta.")).toBeVisible();
  // Recarregar não tira o bloqueio.
  await page.reload();
  await expect(page.getByTestId("caixa-bloqueado")).toBeVisible();
  await page.getByTestId("senha-desbloquear").fill("senha-de-teste-123");
  await page.getByRole("button", { name: "Desbloquear" }).click();
  await expect(page.getByTestId("caixa-bloqueado")).toHaveCount(0);
});

test("a resposta que se perde depois de gravar não lança o suprimento duas vezes nem atrapalha abrir e fechar o caixa", async ({ page }) => {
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
  await expect(page.getByTestId("abrir-caixa").or(page.getByTestId("caixa-aberto"))).toBeVisible();
  if (await page.getByTestId("caixa-aberto").isVisible()) {
    await page.getByRole("button", { name: "Fechar o caixa" }).click();
    await page.getByTestId("passagem").check();
    await page.getByTestId("confirmar-fechar").click();
  }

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
    // A recusa pela regra (senha errada) foi respondida: a próxima tentativa é outro pedido, com outra chave.
    await janela.getByTestId("senha-autoriza").fill("senha-errada-1234");
    const [recusado] = await Promise.all([page.waitForRequest("**/api/caixa/movimento"), janela.getByRole("button", { name: "Lançar suprimento" }).click()]);
    await expect(janela.getByTestId("senha-autoriza")).toHaveValue("");
    const chaves = await perderAResposta("/api/caixa/movimento", como);
    await janela.getByTestId("senha-autoriza").fill(SENHA);
    await janela.getByRole("button", { name: "Lançar suprimento" }).click();
    await expect(janela.getByText(como === "erro" ? NAO_CONCLUIU : "Sem conexão com o servidor.")).toBeVisible({ timeout: 20_000 });
    expect(new Set(chaves).size).toBe(1);
    expect(chaves).toHaveLength(como === "erro" ? 1 : 4);
    expect(chaves[0]).not.toBe((recusado.postDataJSON() as { chave: string }).chave);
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
  await expect(janela.getByText("O lançamento anterior já tinha entrado, com outro valor ou motivo.")).toBeVisible();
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
  // Outro lançamento depois de uma resposta perdida: entra, com chave própria.
  await perderEFechar();
  expect(suprimentos()).toBe("6:36000");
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
});
