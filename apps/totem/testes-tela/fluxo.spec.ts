import { expect, test } from "@playwright/test";
import { abrir, abrirProduto, irAoCardapio, irAoPix, pedirUmCheddar } from "./ajudas";

/** Fluxo principal do totem com a fonte fictícia (nenhum dado real, nenhum pagamento de verdade). */

test("comer aqui → produto → pedido → Pix → confirmado → volta ao descanso em 20 s", async ({ page }) => {
  await abrir(page);
  // Descanso da noite: texto do turno do site, logo, só produtos do momento.
  await expect(page.getByText("Noite – Conheça nossos hambúrgueres e porções")).toBeVisible();
  await expect(page.getByText("Pagamento por Pix · Prefere o caixa? Ele está sempre aberto")).toBeVisible();
  await irAoCardapio(page);

  // Produto: alérgenos visíveis ANTES de adicionar (H34).
  await abrirProduto(page, "Cheddar E-MOTION Bacon");
  const alergenos = page.getByRole("list", { name: "Alérgenos" });
  await expect(alergenos).toContainText("Contém glúten");
  await expect(alergenos).toContainText("Contém lactose");
  await expect(page.getByText("Informação cadastrada pela cozinha.")).toBeVisible();
  const yAlergenos = (await alergenos.boundingBox())!.y;
  const yAdicionar = (await page.getByRole("button", { name: /^Adicionar · / }).boundingBox())!.y;
  expect(yAlergenos).toBeLessThan(yAdicionar);

  // Tirar um ingrediente e acrescentar pelo "Combina com", sem sair do produto.
  await page.getByRole("button", { name: "Sem picles" }).click();
  const combina = page.getByRole("region", { name: "Combina com" });
  await expect(combina.locator(".mini")).toHaveCount(3);
  await expect(combina).toContainText("Água mineral 500 ml"); // sempre uma opção leve (H31)
  await combina.getByRole("button", { name: /Limonada suíça/ }).click();
  const folha = page.getByRole("dialog", { name: "Acrescentar Limonada suíça" });
  await expect(folha).toBeVisible();
  // "Não, obrigado" do MESMO tamanho de "Adicionar" (H31).
  const nao = (await folha.getByRole("button", { name: "Não, obrigado" }).boundingBox())!;
  const sim = (await folha.getByRole("button", { name: /^Adicionar · / }).boundingBox())!;
  expect(Math.round(nao.width)).toBe(Math.round(sim.width));
  expect(Math.round(nao.height)).toBe(Math.round(sim.height));
  await folha.getByRole("button", { name: /^Adicionar · R\$ 13,90/ }).click();
  await expect(folha).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Cheddar E-MOTION Bacon" })).toBeVisible();
  await expect(combina.getByText("✓ 1 no pedido")).toBeVisible();

  await page.getByRole("button", { name: /^Adicionar · R\$ 34,90/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "1× Cheddar E-MOTION Bacon no pedido" })).toBeVisible();
  await expect(page.locator(".barra")).toContainText("R$ 48,80");
  await expect(page.locator(".barra")).toContainText("2 itens");

  // Seu pedido: conferir, SEM recomendações (ajuste da H31).
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Seu pedido" })).toBeVisible();
  await expect(page.getByText("sem picles")).toBeVisible();
  await expect(page.getByRole("region", { name: "Combina com" })).toHaveCount(0);
  await expect(page.getByText("Combina com")).toHaveCount(0);
  await expect(page.locator(".contas")).toContainText("R$ 48,80");
  await expect(page.getByText("Cozinha agora:")).toBeVisible();
  await expect(page.getByRole("list", { name: "Etapas do pedido" }).locator('[aria-current="step"]')).toHaveText(/Pedido/);

  // Nome para chamar (opcional).
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByRole("heading", { name: "Como podemos te chamar?" })).toBeVisible();
  for (const l of ["A", "N", "A"]) await page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: l, exact: true }).click();
  await expect(page.getByLabel("Seu nome")).toContainText("Ana");
  await page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: "Continuar" }).click();

  // H90: antes de pagar, confirma a mesa escolhida no início.
  await expect(page.getByRole("heading", { level: 1, name: "Sua mesa: 4. Está certo?" })).toBeVisible();
  await page.getByRole("button", { name: "Sim", exact: true }).click();

  // Como pagar: só Pix na 1ª versão (H10); cartão "Em breve".
  await expect(page.getByRole("heading", { name: "Como você quer pagar?" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Cartão/ })).toBeDisabled();
  await expect(page.getByText("Em breve. Por enquanto, pague com Pix ou no caixa")).toBeVisible();
  await page.getByRole("button", { name: /^Pix/ }).click();

  // Pix: tela de espera; só a fonte confirma (a de exemplo "paga" em 9 s).
  await expect(page.getByRole("heading", { name: "Pague com Pix" })).toBeVisible();
  await expect(page.locator(".pix-valor")).toHaveText("R$ 48,80");
  await expect(page.getByText("Vence em 15:00")).toBeVisible();
  await expect(page.getByText("Aguardando a confirmação do banco…")).toBeVisible();
  await page.clock.fastForward(5_000);
  await expect(page.getByRole("heading", { name: "Pague com Pix" })).toBeVisible();
  await page.clock.fastForward(6_000);

  // Confirmado: senha, previsão, comprovante (H26) e acompanhar pelo celular.
  await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
  await expect(page.getByText("Ana, guarde sua senha")).toBeVisible();
  await expect(page.getByLabel("Senha 047")).toBeVisible();
  await expect(page.getByText("Fica pronto por volta de")).toBeVisible();
  // Comer aqui: o atendente leva até a mesa escolhida (H9, H90); nada de "balcão".
  await expect(page.getByText("Quando ficar pronto, o atendente leva até a mesa 4")).toBeVisible();
  await expect(page.locator(".tela--pronto")).not.toContainText(/balc[aã]o/i);
  await expect(page.getByRole("img", { name: /QR Code do comprovante/ })).toBeVisible();
  await expect(page.getByRole("img", { name: /QR Code para acompanhar o pedido/ })).toBeVisible();
  for (const b of ["Receber por WhatsApp", "Receber por e-mail", "Imprimir comprovante"]) await expect(page.getByRole("button", { name: b })).toBeVisible();
  await expect(page.getByText("Pago com Pix")).toBeVisible();

  await page.clock.fastForward(19_000);
  await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
  await page.clock.fastForward(2_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
  // O pedido foi zerado: começar de novo mostra o cardápio vazio.
  await irAoCardapio(page);
  await expect(page.locator(".barra")).toContainText("Toque num produto para começar");
});

test("levar: a sacola sempre vai e talheres e guardanapo são perguntados (padrão: não preciso)", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page, "Levar");
  await pedirUmCheddar(page);
  await expect(page.getByText("Para levar")).toBeVisible();
  await expect(page.getByText("A sacola já vai junto")).toBeVisible();
  await expect(page.getByRole("button", { name: "Não preciso" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Quero talheres e guardanapo" })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Quero talheres e guardanapo" }).click();
  await expect(page.getByRole("button", { name: "Quero talheres e guardanapo" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByText("Com talheres e guardanapo")).toBeVisible();
  // Comer aqui não pergunta talheres.
  await page.getByRole("button", { name: "‹ Voltar ao pedido" }).click();
  await page.getByRole("button", { name: "trocar para comer aqui" }).click();
  await expect(page.getByText("Precisa de talheres e guardanapo?")).toHaveCount(0);
});

test("levar: o pedido confirmado diz para retirar no caixa (nunca no balcão)", async ({ page }) => {
  await abrir(page);
  await irAoCardapio(page, "Levar");
  await pedirUmCheddar(page);
  await irAoPix(page, "levar");
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { name: "Pedido confirmado!" })).toBeVisible();
  await expect(page.locator(".pronto-info")).toContainText("Para levar");
  await expect(page.getByText("Quando ficar pronto, retire no caixa")).toBeVisible();
  await expect(page.locator(".tela--pronto")).not.toContainText(/balc[aã]o|mesa/i);
});

test("executivo: escolha obrigatória antes de adicionar e o preço vem da proteína", async ({ page }) => {
  await abrir(page, { quando: "almoco" });
  await irAoCardapio(page);
  // Almoço: atalho para prato do dia e executivo (H30).
  await expect(page.getByText("Hora do almoço")).toBeVisible();
  await page.locator(".atalho-cartao", { hasText: "Monte seu executivo" }).click();
  await expect(page.getByRole("button", { name: "Escolha: proteína" })).toBeDisabled();
  await expect(page.getByRole("list", { name: "Alérgenos" })).toContainText("Varia com o que você escolher");
  await expect(page.getByRole("button", { name: /^Purê/ })).toBeDisabled();
  await page.getByRole("button", { name: /^Contrafilé \(Especial\)/ }).click();
  await expect(page.getByRole("button", { name: "Adicionar · R$ 49,90" })).toBeEnabled();
  await page.getByRole("button", { name: /^Feijão/ }).click();
  await page.getByRole("button", { name: "Mais" }).click();
  await expect(page.getByRole("button", { name: "Adicionar · R$ 107,80" })).toBeVisible();
  // Observação pelo teclado da tela.
  await page.getByRole("button", { name: /Alguma observação/ }).click();
  for (const l of ["S", "E", "M", " ", "S", "A", "L"]) await page.getByRole("group", { name: "Teclado" }).getByRole("button", { name: l === " " ? "espaço" : l, exact: true }).click();
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("button", { name: /Sem Sal/ })).toBeVisible();
  await page.getByRole("button", { name: "Adicionar · R$ 107,80" }).click();
  await page.getByRole("button", { name: /Ver pedido/ }).click();
  await expect(page.locator(".linha")).toContainText("Contrafilé (Especial)");
  await expect(page.locator(".linha")).toContainText("“Sem Sal”");
  await expect(page.locator(".contas")).toContainText("R$ 107,80");
});

test("cardápio por horário: ordem do turno, almoço fora do horário e esgotado apagado (RC-09)", async ({ page }) => {
  await abrir(page, { quando: "manha" });
  await expect(page.getByText("Manhã – Conheça nossos cafés e salgados")).toBeVisible();
  await irAoCardapio(page);
  const trilho = page.getByRole("navigation", { name: "Categorias" }).getByRole("button");
  await expect(trilho.first()).toHaveText(/Cafeteria/);
  await expect(page.getByRole("navigation", { name: "Categorias" }).getByRole("button", { name: /Almoço/ })).toContainText("Começa às 11h");
  // Esgotado não abre.
  const esgotado = page.locator(".produto", { hasText: "Bolinho de feijoada" });
  await expect(esgotado).toHaveAttribute("aria-disabled", "true");
  await expect(esgotado).toContainText("Esgotado");
  await esgotado.dispatchEvent("click");
  await expect(page.getByRole("navigation", { name: "Categorias" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Bolinho de feijoada" })).toHaveCount(0);
  // Alérgenos ainda em conferência: nunca "não contém".
  await abrirProduto(page, "Coxinha com catupiry");
  await expect(page.getByRole("list", { name: "Alérgenos" })).toContainText("Alérgenos em conferência");
});

test("cozinha cheia: faixa de aviso, previsão maior e selo Demora mais agora", async ({ page }) => {
  await abrir(page, { busca: "?simular=cheia" });
  await irAoCardapio(page);
  await expect(page.getByText("Cozinha cheia agora: pedidos levando")).toBeVisible();
  await expect(page.locator(".produto", { hasText: "Mr. Catra" })).toContainText("Demora mais agora");
  await expect(page.locator(".produto", { hasText: "Cheese Bacon" })).not.toContainText("Demora mais agora");
  await pedirUmCheddar(page);
  await expect(page.locator(".previsao")).toContainText("30 a 40 min");
});

test("sem internet: o totem não vende e manda ao caixa", async ({ page, context }) => {
  await page.clock.install({ time: new Date("2026-12-21T19:30:00-03:00") });
  await page.goto("/?simular=semrede");
  await expect(page.getByRole("heading", { name: "Este totem está fora do ar agora" })).toBeVisible();
  await expect(page.getByText("Faça seu pedido no caixa. Já avisamos a equipe.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Chamar atendente" })).toHaveCount(0);

  // A rede cai no meio do pedido e volta.
  await abrir(page);
  await irAoCardapio(page);
  await context.setOffline(true);
  await expect(page.getByRole("heading", { name: "Este totem está fora do ar agora" })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
});

test("Pix vencido: nada cobrado e dá para gerar outro; cancelar volta ao início", async ({ page }) => {
  await abrir(page, { busca: "?simular=pixvence" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  // Sem tocar na tela (H36): a inatividade não vale no Pix; a tela espera os 15 min do próprio Pix.
  for (let i = 0; i < 13; i++) await page.clock.fastForward(70_000);
  await expect(page.getByRole("heading", { name: "O tempo do Pix acabou" })).toBeVisible();
  await expect(page.getByText("Nada foi cobrado.")).toBeVisible();
  await page.getByRole("button", { name: "Gerar novo Pix" }).click();
  await expect(page.getByText("Vence em 15:00")).toBeVisible();
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(page.getByRole("heading", { name: "Pedido cancelado" })).toBeVisible();
  await page.clock.fastForward(21_000);
  await expect(page.getByRole("button", { name: "Toque para começar o seu pedido" })).toBeVisible();
});

test("pago, mas um item acabou: devolução automática avisada", async ({ page }) => {
  await abrir(page, { busca: "?simular=devolucao" });
  await irAoCardapio(page);
  await pedirUmCheddar(page);
  await irAoPix(page);
  await page.clock.fastForward(11_000);
  await expect(page.getByRole("heading", { name: "Não conseguimos fazer seu pedido" })).toBeVisible();
  await expect(page.getByText("D-1042")).toBeVisible();
});
