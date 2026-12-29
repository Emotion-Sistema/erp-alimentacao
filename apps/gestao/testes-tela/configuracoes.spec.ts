import { expect, test, type Page } from "@playwright/test";
import { consultar, entrar, semEstouroDeLargura } from "./ajudas";

/**
 * Configurações num lugar só (decisão 0042, parte 8; imagem `configuracoes-caixa-v1.png`): cada cargo vê só as suas
 * seções; o gerente vê o desconto de funcionário só para ler; a barra "Alterações não salvas" aparece e some; Salvar
 * grava só o que mudou e o erro do servidor fica no bloco; sair da seção ou da página com mudança pergunta antes; a
 * busca filtra; os endereços antigos levam à seção certa; o celular funciona. Só dados fictícios.
 */
test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 1440, height: 900 } });

const barra = (p: Page) => p.getByTestId("barra-nao-salvas");
const secoes = (p: Page) => p.getByRole("navigation", { name: "Seções das configurações" }).getByRole("button");
const visivel = (p: Page, testid: string) => p.locator(`[data-testid="${testid}"]:visible`);

test("gerente: as 5 seções (com a Loja online, decisão 0051), o desconto só para ler e a barra aparece e some", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes");
  await expect(page.getByTestId("cargo-ativo")).toBeVisible();
  await expect(secoes(page)).toHaveText(["Caixa", "Loja e horários", "Cozinha e previsão", "Cardápio e site", "Loja online"]);
  await expect(page.getByTestId("secao-caixa")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Caixa", level: 2 })).toBeVisible();

  // Desconto de funcionário: o gerente não é sócio. Só lê, com o nome de quem muda (da matriz; o programador desde 18/12/2026).
  const desconto = page.getByTestId("desconto-funcionario");
  await expect(desconto.getByTestId("desconto-so-leitura")).toContainText("Quem muda: Sócio investidor, Administrador, Sócio gerente ou Programador.");
  await expect(desconto.getByTestId("porcento-funcionario")).toHaveCount(0);

  // Mexer mostra a barra; voltar ao valor de antes tira a barra; Descartar volta tudo.
  const limite = page.getByTestId("limite-gaveta");
  const antes = await limite.inputValue();
  await expect(barra(page)).toHaveCount(0);
  await limite.fill("650,00");
  await expect(barra(page)).toBeVisible();
  await expect(barra(page).getByTestId("pendencias")).toHaveText("Limite da gaveta");
  await limite.fill(antes);
  await expect(barra(page)).toHaveCount(0);
  await limite.fill("650,00");
  await page.getByTestId("lista-turno").getByRole("textbox").first().fill("Conferir a maquininha (teste)");
  await expect(barra(page).getByTestId("pendencias")).toHaveText("Limite da gaveta e Lista do início do turno");
  await barra(page).getByRole("button", { name: "Descartar" }).click();
  await expect(barra(page)).toHaveCount(0);
  await expect(limite).toHaveValue(antes);

  // Um só laranja forte: sem mudança, nenhum; com mudança, só o Salvar da barra.
  await expect(page.locator(".cfg .erp-botao--primario:visible")).toHaveCount(0);
  await limite.fill("650,00");
  await expect(page.locator(".cfg .erp-botao--primario:visible")).toHaveCount(1);
  await barra(page).getByRole("button", { name: "Descartar" }).click();
  await semEstouroDeLargura(page);
});

test("gerente salva: só o que mudou, o erro fica no bloco e a tolerância avisa os sócios", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=caixa");
  const limite = page.getByTestId("limite-gaveta");
  const tolerancia = page.getByTestId("tolerancia");
  const limiteAntes = await limite.inputValue();
  const tolAntes = await tolerancia.inputValue();

  // Erro na tela: fica no bloco do limite e a barra continua.
  await limite.fill("abc");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("bloco-limite-gaveta").getByRole("alert")).toHaveText("Digite o limite em reais, como 500,00.");
  await expect(barra(page)).toContainText("Não deu para salvar: Limite da gaveta.");
  // Erro do servidor: limite abaixo de R$ 10,00 (regra do servidor), no próprio bloco.
  await limite.fill("5,00");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("bloco-limite-gaveta").getByRole("alert")).toHaveText("O limite da gaveta é de pelo menos R$ 10,00.");

  // Tolerância: antes de salvar, a tela diz quem será avisado (Sócio investidor, Sócio gerente e Administrador).
  await limite.fill(limiteAntes);
  const novaTol = tolAntes === "3,00" ? "4,00" : "3,00";
  await tolerancia.fill(novaTol);
  await expect(page.getByTestId("aviso-tolerancia")).toContainText("Ao salvar, Sócio investidor, Sócio gerente e Administrador recebem um alerta");
  const gravacoes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname.startsWith("/api/")) gravacoes.push(new URL(r.url()).pathname);
  });
  const alertasAntes = Number(consultar(`SELECT count(*) FROM aviso WHERE tipo = 'caixa.tolerancia'`));
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Tolerância do fechamento.");
  await expect(barra(page)).toHaveCount(0);
  // Só a rota do que mudou (o desconto e os terminais não foram chamados).
  expect(gravacoes).toEqual(["/api/caixa/ajustes"]);
  expect(Number(consultar(`SELECT count(*) FROM aviso WHERE tipo = 'caixa.tolerancia'`))).toBe(alertasAntes + 1);
  expect(consultar(`SELECT acao FROM auditoria WHERE alvo_tipo = 'caixa_config' ORDER BY id DESC LIMIT 1`)).toBe("caixa.configurar");
  await page.reload();
  await expect(page.getByTestId("tolerancia")).toHaveValue(novaTol);
  await page.getByTestId("tolerancia").fill(tolAntes);
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();

  // Lista do início do turno: adicionar, salvar e tirar de novo.
  const item = `Item de teste ${Date.now() % 100000}`;
  await page.getByRole("button", { name: "Adicionar item" }).click();
  await page.getByTestId("lista-turno").getByRole("textbox").last().fill(item);
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Lista do início do turno.");
  await page.reload();
  const campos = page.getByTestId("lista-turno").getByRole("textbox");
  await expect(campos.last()).toHaveValue(item);
  const n = await campos.count();
  await page.getByRole("button", { name: `Tirar o item ${n} da lista` }).click();
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();
});

test("erro ao salvar: a barra leva ao bloco com erro, mas não tira o foco de quem já voltou a digitar", async ({ page }) => {
  // O relógio da página fica parado: o passo curto que leva ao bloco com erro corre só quando o teste manda, como
  // num aparelho lento em que ele chega depois de a pessoa já ter clicado num campo (falha do CI no PR 268).
  await page.clock.install();
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=caixa");
  const limite = page.getByTestId("limite-gaveta");
  const antes = await limite.inputValue();
  await page.clock.pauseAt(Date.now() + 1000);
  await limite.fill("abc");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(barra(page)).toContainText("Não deu para salvar: Limite da gaveta.");
  // Ninguém mexeu: o foco vai para o bloco com erro.
  await page.clock.runFor(200);
  await expect(page.getByTestId("bloco-limite-gaveta")).toBeFocused();

  // De novo, mas a pessoa clica no campo antes de esse passo correr e digita depois: o foco e o que ela digitou ficam.
  await page.getByTestId("salvar-configuracoes").click();
  await limite.click();
  await page.clock.runFor(200);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("650,00");
  await expect(limite).toBeFocused();
  await expect(limite).toHaveValue("650,00");
  await barra(page).getByRole("button", { name: "Descartar" }).click();
  await expect(limite).toHaveValue(antes);
});

test("salvar só o limite não leva a tolerância: a mudança de outra pessoa fica e ninguém é alertado", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=caixa");
  const limite = page.getByTestId("limite-gaveta");
  const tolerancia = page.getByTestId("tolerancia");
  await expect(limite).toBeVisible();
  const original = (await (await page.request.get("/api/caixa/ajustes")).json()) as { limiteGavetaCentavos: number; toleranciaCentavos: number; checklist: string[] };
  // "2" e "2,00" são o mesmo valor: nada a salvar e nenhum aviso de alerta.
  const tolTexto = await tolerancia.inputValue();
  await tolerancia.fill(tolTexto.replace(/,00$/, ""));
  await expect(barra(page)).toHaveCount(0);
  await expect(page.getByTestId("aviso-tolerancia")).toHaveCount(0);
  await tolerancia.fill(tolTexto);

  // Outra pessoa muda a tolerância depois que a tela abriu (aqui, pela rota, com a mesma lista e o mesmo limite).
  const outra = original.toleranciaCentavos === 500 ? 600 : 500;
  const b = await page.request.post("/api/caixa/ajustes", { data: { limiteGavetaCentavos: original.limiteGavetaCentavos, toleranciaCentavos: outra, checklist: original.checklist } });
  expect(b.ok()).toBe(true);
  const alertas = Number(consultar(`SELECT count(*) FROM aviso WHERE tipo = 'caixa.tolerancia'`));

  // A tela ainda mostra a tolerância antiga; a pessoa muda só o limite e salva.
  const corpos: Record<string, unknown>[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/caixa/ajustes")) corpos.push(r.postDataJSON());
  });
  await limite.fill("654,00");
  await expect(barra(page).getByTestId("pendencias")).toHaveText("Limite da gaveta");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Limite da gaveta.");
  expect(corpos).toHaveLength(1);
  expect(corpos[0]).not.toHaveProperty("toleranciaCentavos");
  const depois = (await (await page.request.get("/api/caixa/ajustes")).json()) as { limiteGavetaCentavos: number; toleranciaCentavos: number };
  expect(depois).toMatchObject({ limiteGavetaCentavos: 65400, toleranciaCentavos: outra });
  expect(Number(consultar(`SELECT count(*) FROM aviso WHERE tipo = 'caixa.tolerancia'`))).toBe(alertas);
  // A tela passa a mostrar a tolerância da outra pessoa (sem virar mudança pendente).
  await expect(tolerancia).toHaveValue(`${outra / 100},00`);
  await expect(barra(page)).toHaveCount(0);

  // Volta ao que era.
  // (A rota só aceita os três campos; a leitura traz também os terminais.)
  const volta = await page.request.post("/api/caixa/ajustes", { data: { limiteGavetaCentavos: original.limiteGavetaCentavos, toleranciaCentavos: original.toleranciaCentavos, checklist: original.checklist } });
  expect(volta.ok()).toBe(true);
});

test("terminais: Novo terminal e Desativar valem na hora, com Desfazer", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=caixa");
  const nome = `Tela ${Date.now() % 100000}`;
  await page.getByRole("button", { name: "Novo terminal" }).click();
  await page.getByTestId("novo-terminal").fill(nome);
  await page.getByRole("button", { name: "Criar terminal" }).click();
  await expect(page.getByText(`Terminal ${nome} criado.`)).toBeVisible();
  await expect(page.getByTestId("terminais")).toContainText(nome);
  await expect(barra(page)).toHaveCount(0);
  await page.getByRole("button", { name: `Desativar o terminal ${nome}` }).click();
  await expect(page.getByText(`Terminal ${nome} desativado`)).toBeVisible();
  await page.getByRole("button", { name: "Desfazer" }).click();
  await expect(page.getByText(`Terminal ${nome} reativado.`)).toBeVisible();
  await page.getByRole("button", { name: `Desativar o terminal ${nome}` }).click();
  await expect(page.getByTestId("terminais-desativados")).toContainText(nome);
  // Mexer num terminal não apaga o que está sendo digitado em outro bloco.
  await page.getByTestId("limite-gaveta").fill("777,00");
  await page.getByRole("button", { name: `Reativar o terminal ${nome}` }).click();
  await expect(page.getByTestId("limite-gaveta")).toHaveValue("777,00");
  await barra(page).getByRole("button", { name: "Descartar" }).click();
  await page.getByRole("button", { name: `Desativar o terminal ${nome}` }).click();
});

test("sair da seção ou da página com mudança pendente pergunta antes", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=caixa");
  const limite = page.getByTestId("limite-gaveta");
  const antes = await limite.inputValue();
  await limite.fill("651,00");

  // Outra seção: Continuar aqui fica; Descartar e ir vai e volta o valor.
  await page.getByTestId("secao-loja").click();
  const pergunta = page.getByTestId("confirmar-saida");
  await expect(pergunta).toContainText("Há alterações não salvas em Caixa. Antes de ir para Loja e horários:");
  await pergunta.getByRole("button", { name: "Continuar aqui" }).click();
  await expect(page.getByTestId("secao-caixa")).toHaveAttribute("aria-current", "page");
  await expect(limite).toHaveValue("651,00");
  await page.getByTestId("secao-loja").click();
  await pergunta.getByRole("button", { name: "Descartar e ir" }).click();
  await expect(page.getByTestId("secao-loja")).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/secao=loja/);
  await expect(visivel(page, "semana-da-loja")).toBeVisible();
  await expect(barra(page)).toHaveCount(0);
  await page.getByTestId("secao-caixa").click();
  await expect(limite).toHaveValue(antes);

  // Outra tela pelo menu: pergunta; Sair sem salvar vai.
  await limite.fill("652,00");
  await page.getByRole("link", { name: "E-MOTION: Hoje" }).click();
  await expect(pergunta).toContainText("Antes de sair desta tela:");
  await expect(page).toHaveURL(/\/configuracoes/);
  await pergunta.getByRole("button", { name: "Sair sem salvar" }).click();
  await expect(page).toHaveURL((u) => u.pathname === "/");
  await page.goto("/configuracoes?secao=caixa");
  await expect(page.getByTestId("limite-gaveta")).toHaveValue(antes);
});

test("a busca filtra os blocos pelo título e pela explicação, em todas as seções", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes");
  await expect(page.getByTestId("limite-gaveta")).toBeVisible();
  const busca = page.getByRole("searchbox", { name: "Buscar configuração" });
  await busca.fill("tolerancia");
  await expect(page.getByTestId("bloco-tolerancia")).toBeVisible();
  await expect(page.getByTestId("bloco-limite-gaveta")).toBeHidden();
  await expect(page.getByTestId("secao-caixa").locator(".cfg-nav__contagem")).toHaveText("1");
  // Pela explicação, em outra seção: "tablet" só está na explicação das Estações.
  await busca.fill("tablet");
  await expect(page.getByTestId("conteudo-cozinha")).toBeVisible();
  await expect(page.getByTestId("bloco-estacoes")).toBeVisible();
  await expect(page.getByTestId("conteudo-caixa")).toBeHidden();
  await expect(page.getByTestId("bloco-tipos")).toBeHidden();
  await busca.fill("palavra que não existe");
  await expect(page.getByTestId("busca-vazia")).toBeVisible();
  // Limpar a busca volta à seção aberta.
  await busca.fill("");
  await expect(page.getByTestId("bloco-limite-gaveta")).toBeVisible();
  await expect(page.getByTestId("conteudo-cozinha")).toBeHidden();
});

test("os endereços antigos levam à seção e à tela certas", async ({ page }) => {
  await entrar(page, "gerente");
  for (const [antigo, secao, tela] of [
    ["/ajustes-do-caixa", "caixa", "caixa"],
    ["/cadastros/horarios", "loja", "horarios"],
    ["/turnos", "loja", "turnos"],
    ["/cadastros/tipos-producao", "cozinha", "tipos-producao"],
    ["/estacoes", "cozinha", "estacoes"],
    ["/site/precos", "cardapio", "precos-site"],
  ] as const) {
    await page.goto(antigo);
    await expect(page, antigo).toHaveURL(new RegExp(`/configuracoes\\?secao=${secao}&tela=${tela}$`));
    await expect(page.getByTestId(`secao-${secao}`)).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId(`tela-${tela}`)).toBeInViewport();
  }
  // O item do menu é um só: "Configurações", no grupo Configurações, e fica aberto em todas as seções.
  await expect(page.locator(".menu-g__lado").getByRole("link", { name: "Configurações" }).first()).toHaveAttribute("aria-current", "page");
});

test("Loja e horários: a semana e o canal vão pela barra; turnos e margem", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=loja");
  const semana = visivel(page, "semana-da-loja");
  await expect(semana).toBeVisible();
  await expect(page.getByRole("button", { name: "Salvar semana" })).toHaveCount(0);
  const domingo = semana.getByRole("group", { name: "Domingo", exact: true });
  const fecha = domingo.getByLabel("Fecha (domingo)");
  const antes = await fecha.inputValue();
  await fecha.fill("23:45");
  await fecha.blur();
  await expect(barra(page).getByTestId("pendencias")).toHaveText("Semana da loja");
  // Mudança no delivery sem perder a da semana (as duas abas ficam montadas).
  await page.getByTestId("canais").getByRole("tab", { name: "Delivery" }).click();
  await page.getByTestId("canais").getByRole("group", { name: "Sexta", exact: true }).getByRole("radio", { name: "Fechado" }).check();
  await page.getByTestId("canais").getByRole("tab", { name: "Loja" }).click();
  await expect(barra(page).getByTestId("pendencias")).toHaveText("Semana da loja e Horário do delivery");
  await barra(page).getByRole("button", { name: "Descartar" }).click();
  await expect(fecha).toHaveValue(antes);
  await expect(barra(page)).toHaveCount(0);

  // Margem de troca de turno: pela barra.
  await expect(page.getByTestId("lista-turnos")).toBeVisible();
  const margem = page.getByTestId("margem-minutos");
  const m = await margem.inputValue();
  await margem.fill(m === "40" ? "35" : "40");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Margem de troca de turno.");
  await page.reload();
  await expect(page.getByTestId("margem-minutos")).toHaveValue(m === "40" ? "35" : "40");
  await page.getByTestId("margem-minutos").fill(m);
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();
});

test("Cardápio e site: o interruptor vai pela barra e grava só a página que mudou", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=cardapio");
  const produto = page.getByRole("switch", { name: "Preço em Produto" });
  await expect(produto).toBeVisible();
  const ligado = (await produto.getAttribute("aria-checked")) === "true";
  await produto.click();
  await expect(barra(page).getByTestId("pendencias")).toHaveText("Preço no site: Produto");
  const gravacoes: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/site/precos")) gravacoes.push(r.postDataJSON());
  });
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Preço no site: Produto.");
  expect(gravacoes).toEqual([{ pagina: "produto", ligado: !ligado }]);
  await expect(page.getByTestId("preco-produto")).toContainText(/Última mudança: Teste gerente/);
  await produto.click();
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();
  await expect(produto).toHaveAttribute("aria-checked", String(ligado));
});

test("Cardápio e site: a página que outra pessoa mudou acompanha o servidor, sem mudança fantasma", async ({ page }) => {
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=cardapio");
  const inicio = page.getByRole("switch", { name: "Preço em Início" });
  const produto = page.getByRole("switch", { name: "Preço em Produto" });
  await expect(inicio).toBeVisible();
  const inicioAntes = (await inicio.getAttribute("aria-checked")) === "true";
  const produtoAntes = (await produto.getAttribute("aria-checked")) === "true";
  // Outra pessoa muda o Início depois que a tela abriu.
  expect((await page.request.post("/api/site/precos", { data: { pagina: "inicio", ligado: !inicioAntes } })).ok()).toBe(true);
  // Esta pessoa muda só o Produto e salva: o Início passa a mostrar o valor novo e não fica pendente.
  await produto.click();
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Preço no site: Produto.");
  await expect(inicio).toHaveAttribute("aria-checked", String(!inicioAntes));
  await expect(barra(page)).toHaveCount(0);
  // Volta ao que era.
  for (const [pagina, ligado] of [["inicio", inicioAntes], ["produto", produtoAntes]] as const)
    expect((await page.request.post("/api/site/precos", { data: { pagina, ligado } })).ok()).toBe(true);
});

test("sócio investidor muda o desconto de funcionário (e volta)", async ({ page }) => {
  await entrar(page, "dono", true);
  await page.goto("/configuracoes?secao=caixa");
  const campo = page.getByTestId("porcento-funcionario");
  await expect(campo).toBeVisible();
  const antes = await campo.inputValue();
  await campo.fill(antes === "16" ? "17" : "16");
  await expect(barra(page).getByTestId("pendencias")).toHaveText("Desconto de funcionário");
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toHaveText("Salvo: Desconto de funcionário.");
  await campo.fill(antes);
  await page.getByTestId("salvar-configuracoes").click();
  await expect(page.getByTestId("configuracoes-salvas")).toBeVisible();
});

test("supervisor: só Loja e horários e Cozinha e previsão, para ler; o servidor recusa o resto", async ({ page }) => {
  await entrar(page, "supervisor");
  await page.goto("/configuracoes");
  await expect(secoes(page)).toHaveText(["Loja e horários", "Cozinha e previsão"]);
  await expect(page.getByTestId("tela-turnos")).toHaveCount(0);
  await expect(visivel(page, "so-ler")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pausar agora" })).toHaveCount(0);
  await page.getByTestId("secao-cozinha").click();
  await expect(page.getByRole("button", { name: "Novo tipo" })).toHaveCount(0);
  await expect(page.getByTestId("bloco-cadastrar-aparelho")).toHaveCount(0);
  await expect(page.getByLabel("Conferência e elevador (min)")).toBeDisabled();
  // Endereço antigo de uma tela que ele não abre: diz isso e mostra o que ele pode ver.
  await page.goto("/turnos");
  await expect(page.getByTestId("tela-negada")).toContainText("Seu cargo não permite Turnos.");
  await page.goto("/ajustes-do-caixa");
  await expect(page.getByTestId("tela-negada")).toContainText("Seu cargo não permite Ajustes do caixa.");
  // O servidor recusa como antes.
  expect((await page.request.post("/api/caixa/ajustes", { data: { limiteGavetaCentavos: 50000, checklist: [] } })).status()).toBe(403);
  expect((await page.request.post("/api/turnos", { data: { minutos: 10 } })).status()).toBe(403);
  expect((await page.request.post("/api/site/precos", { data: { pagina: "inicio", ligado: true } })).status()).toBe(403);
  // Nem ler os ajustes do caixa.
  expect((await page.request.get("/api/caixa/ajustes")).status()).toBe(403);
  // Seção pedida pelo endereço sem a tela: diz que o cargo não permite (não abre outra seção calada).
  await page.goto("/configuracoes?secao=caixa");
  await expect(page.getByTestId("tela-negada")).toContainText("Seu cargo não permite a seção Caixa.");
  await expect(page.getByTestId("secao-loja")).toHaveAttribute("aria-current", "page");
});

test("cozinheira: Configurações no aplicativo Cadastros, só horários e tipos para ler", async ({ page }) => {
  await entrar(page, "cozinheira");
  await page.goto("/configuracoes");
  await expect(secoes(page)).toHaveText(["Loja e horários", "Cozinha e previsão"]);
  await expect(page.getByTestId("tela-turnos")).toHaveCount(0);
  await expect(page.getByTestId("tela-estacoes")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Configurações" }).first()).toBeVisible();
  expect((await page.request.get("/api/caixa/ajustes")).status()).toBe(403);
  expect((await page.request.get("/api/caixa/desconto-funcionario/config")).status()).toBe(403);
});

test("financeiro: Configurações pelo aplicativo Cadastros, só horários e tipos, para ler", async ({ page }) => {
  await entrar(page, "financeiro");
  await page.goto("/cadastros");
  // O item "Configurações" do aplicativo Cadastros leva à tela.
  await page.getByRole("link", { name: "Configurações" }).first().click();
  await expect(page).toHaveURL(/\/configuracoes/);
  await expect(secoes(page)).toHaveText(["Loja e horários", "Cozinha e previsão"]);
  await expect(page.getByTestId("tela-turnos")).toHaveCount(0);
  await expect(page.getByTestId("tela-estacoes")).toHaveCount(0);
  await expect(visivel(page, "so-ler")).toBeVisible();
  expect((await page.request.get("/api/caixa/ajustes")).status()).toBe(403);
});

// O sócio gerente vê também a seção Motoboys (o pagamento dos motoboys, só os sócios; decisão 0073); o administrador, não.
// Os dois veem os Totens (decisão 0066, H35).
for (const cargo of ["administrador", "gerente_geral"] as const) {
  test(`${cargo}: as seções (com a Loja online, decisão 0051, a Nota fiscal, decisão 0048, os Totens, decisão 0066, os Aparelhos, decisão 0075, e, só o sócio, Motoboys) e o desconto de funcionário para mudar`, async ({ page }) => {
    await entrar(page, cargo.replace("_", "."), true);
    await page.goto("/configuracoes");
    await expect(secoes(page)).toHaveText(
      cargo === "gerente_geral"
        ? ["Caixa", "Loja e horários", "Cozinha e previsão", "Cardápio e site", "Loja online", "Motoboys", "Totens e TVs", "Aparelhos", "Nota fiscal", "Empresa"]
        : ["Caixa", "Loja e horários", "Cozinha e previsão", "Cardápio e site", "Loja online", "Totens e TVs", "Aparelhos", "Nota fiscal", "Empresa"],
    );
    await expect(page.getByTestId("porcento-funcionario")).toBeVisible();
    await expect(page.getByTestId("desconto-so-leitura")).toHaveCount(0);
    await page.getByTestId("secao-loja").click();
    await expect(visivel(page, "margem-minutos")).toBeVisible();
    await expect(visivel(page, "so-ler")).toHaveCount(0);
    await page.getByTestId("secao-cozinha").click();
    await expect(page.getByRole("button", { name: "Novo tipo" })).toBeVisible();
    await page.getByTestId("secao-cardapio").click();
    await expect(page.getByRole("switch", { name: "Preço em Início" })).toBeEnabled();
  });
}

test("caixa: não abre Configurações e não vê o item", async ({ page }) => {
  await entrar(page, "caixa");
  await page.goto("/configuracoes");
  await expect(page.getByRole("heading", { name: "Seu cargo não permite esta tela" })).toBeVisible();
  await expect(page.getByTestId("configuracoes")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Configurações" })).toHaveCount(0);
});

test("celular (390 px): uma coluna, seções que rolam e a barra fixa embaixo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await entrar(page, "gerente");
  await page.goto("/configuracoes?secao=caixa");
  const limite = page.getByTestId("limite-gaveta");
  await expect(limite).toBeVisible();
  await semEstouroDeLargura(page);
  // Uma coluna: o campo fica embaixo do título do bloco.
  const titulo = await page.getByTestId("bloco-limite-gaveta").getByRole("heading").boundingBox();
  const campo = await limite.boundingBox();
  expect(campo!.y).toBeGreaterThan(titulo!.y + titulo!.height - 1);
  // A barra de baixo da casca dá lugar à barra de salvar, fixa embaixo, com botões de 48 px.
  await expect(page.locator(".barra").first()).toBeVisible();
  await limite.fill("653,00");
  await limite.blur();
  const b = barra(page);
  await expect(b).toBeVisible();
  const caixa = await b.boundingBox();
  expect(Math.round(caixa!.y + caixa!.height)).toBe(844);
  await expect(page.locator(".barra").first()).toBeHidden();
  for (const h of await b.getByRole("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(48);
  await b.getByRole("button", { name: "Descartar" }).click();
  await expect(b).toHaveCount(0);
  // As seções rolam para o lado e trocam a seção.
  await page.getByTestId("secao-cardapio").click();
  await expect(page.getByTestId("preco-inicio")).toBeVisible();
  await semEstouroDeLargura(page);
});

// Dados da empresa da capa do pacote contábil (E31 PR 2, decisão 0082, H11): o administrador preenche; o CNPJ errado volta
// com frase simples no próprio campo; a gravação fica no histórico e no banco. Só dados fictícios.
test("administrador: Configurações → Empresa preenche a razão social e o CNPJ; o errado volta no campo; a mudança fica no histórico", async ({ page }) => {
  await entrar(page, "administrador", true);
  await page.goto("/configuracoes?secao=empresa");
  const razao = `EMPRESA FICTICIA TELA ${Date.now()} LTDA`;
  const antes = Number(consultar("SELECT count(*) FROM empresa_cadastro"));
  await page.getByTestId("empresa-razao-social").fill(razao);
  await page.getByTestId("empresa-cnpj").fill("11.222.333/0001-80");
  await barra(page).getByRole("button", { name: "Salvar" }).click();
  await expect(page.locator("#bloco-empresa-cnpj")).toContainText("CNPJ inválido");
  expect(Number(consultar("SELECT count(*) FROM empresa_cadastro"))).toBe(antes);
  // Colado com espaços na frente e atrás: o campo não corta (folga no tamanho) e o servidor limpa.
  await page.getByTestId("empresa-cnpj").fill("   11.222.333/0001-81  ");
  await barra(page).getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByTestId("configuracoes-salvas")).toContainText("Dados da empresa");
  await expect(page.getByTestId("empresa-situacao")).toContainText("Preenchido");
  await expect(page.getByTestId("empresa-historico")).toContainText(razao);
  await expect(page.getByTestId("empresa-historico")).toContainText("11.222.333/0001-81");
  expect(consultar("SELECT razao_social || ' ' || cnpj FROM empresa_cadastro ORDER BY id DESC LIMIT 1")).toBe(`${razao} 11222333000181`);
  await semEstouroDeLargura(page);
});
