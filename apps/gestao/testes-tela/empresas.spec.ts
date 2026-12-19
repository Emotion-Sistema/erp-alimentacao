import { expect, test } from "@playwright/test";
import { consultar, entrar, janelaEmGaveta, semEstouroDeLargura, sql } from "./ajudas";

// Gestão → Empresas (E25.3): pedidos de orçamento do site, situação com histórico (nada se apaga), filtro,
// detalhe com links de WhatsApp e e-mail, e só para quem tem empresas.ver. Dados fictícios.

/** Registra um pedido como o site registraria (pela função do banco). Empresa só com letras e números. */
function pedidoDoSite(empresa: string) {
  sql(`SELECT registrar_orcamento(gen_random_uuid(), 'coffee_break', 'Completo', current_date + 12, '09:00', 25, 'na_empresa',
    'Sem lactose para 2 pessoas.', '${empresa}', '11222333000181', 'Pessoa de Teste', 'teste@exemplo.com.br', '32988880000',
    (SELECT texto FROM empresa_consentimento ORDER BY id DESC LIMIT 1), 2)`);
  return Number(consultar(`SELECT id FROM empresa_orcamento WHERE empresa = '${empresa}'`));
}

for (const t of [
  { nome: "celular", width: 360, height: 780 },
  { nome: "computador", width: 1440, height: 900 },
]) {
  test(`gerente no ${t.nome}: vê o pedido, abre o detalhe, muda a situação e o histórico fica`, async ({ page }) => {
    const empresa = `Empresa Tela ${Math.random().toString(36).slice(2, 8)}`;
    const id = pedidoDoSite(empresa);
    await page.setViewportSize({ width: t.width, height: t.height });
    await entrar(page, "gerente");
    await page.goto("/empresas");
    await expect(page.getByRole("heading", { level: 1, name: "Empresas" })).toBeVisible();
    const linha = page.getByTestId(`orcamento-${id}`);
    await expect(linha).toContainText(empresa);
    await expect(linha).toContainText("Novo");
    await semEstouroDeLargura(page);

    // Visões pela situação (lista padrão, decisão 0042, parte 11b; eram os chips).
    await page.getByRole("tab", { name: /^Em conversa/ }).click();
    await expect(page.getByRole("tab", { name: /^Em conversa/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId(`orcamento-${id}`)).toHaveCount(0);
    await page.getByRole("tab", { name: /^Novo/ }).click();
    await expect(page.getByTestId(`orcamento-${id}`)).toBeVisible();
    // A busca acha pela empresa, sem acento e sem maiúscula.
    await page.getByLabel("Buscar pedido").fill(empresa.toUpperCase());
    await expect(page.getByTestId(`orcamento-${id}`)).toBeVisible();
    await page.getByLabel("Buscar pedido").fill("");

    // Detalhe: contatos, links (só links: quem envia é a pessoa), consentimento e histórico.
    await page.getByRole("button", { name: `Ver o pedido de ${empresa}` }).click();
    const janela = page.getByTestId("janela-orcamento");
    await janelaEmGaveta(page, janela);
    await expect(janela).toContainText("11.222.333/0001-81");
    await expect(janela).toContainText("Sem lactose para 2 pessoas.");
    await expect(janela.getByRole("link", { name: "Chamar no WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\/5532988880000\?text=/);
    await expect(janela.getByRole("link", { name: "Responder por e-mail" })).toHaveAttribute("href", /^mailto:teste@exemplo\.com\.br\?subject=/);
    await expect(janela).toContainText("Aceito ser contatado sobre este orçamento pelo WhatsApp ou e-mail informados");
    const historico = janela.getByTestId("historico-orcamento").locator("li");
    await expect(historico).toHaveCount(1);
    await expect(historico.first()).toContainText("pelo site");
    await semEstouroDeLargura(page);

    await janela.getByTestId("situacao").selectOption("em_conversa");
    await janela.getByTestId("mudar-situacao").click();
    await expect(historico).toHaveCount(2);
    await expect(historico.nth(1)).toContainText("Em conversa");

    // Perdido pede o motivo.
    await janela.getByTestId("situacao").selectOption("perdido");
    await janela.getByTestId("mudar-situacao").click();
    await expect(historico).toHaveCount(2); // sem motivo, o navegador não deixa enviar
    await janela.getByTestId("motivo").fill("Fechou com outro fornecedor");
    await janela.getByTestId("mudar-situacao").click();
    await expect(historico).toHaveCount(3);
    await expect(historico.nth(2)).toContainText("Perdido: Fechou com outro fornecedor");
    await expect(page.getByRole("status")).toContainText(`Situação de ${empresa}: Perdido`);

    // Nada se apaga: as 3 linhas estão no banco, com autor.
    expect(consultar(`SELECT count(*) FROM empresa_orcamento_situacao WHERE orcamento_id = ${id}`)).toBe("3");
    expect(consultar(`SELECT count(*) FROM empresa_orcamento_situacao WHERE orcamento_id = ${id} AND por IS NOT NULL`)).toBe("2");
  });
}

test("o aviso do pedido chega ao sino do gerente", async ({ page }) => {
  const empresa = `Empresa Sino ${Math.random().toString(36).slice(2, 8)}`;
  const id = pedidoDoSite(empresa);
  expect(consultar(`SELECT array_to_string(para_cargos, ',') FROM aviso WHERE tipo = 'empresas.orcamento' AND dados->>'orcamentoId' = '${id}'`)).toBe(
    // O programador também (18/12/2026, migração 0086): tem `empresas.ver`.
    "dono,administrador,gerente_geral,gerente,programador",
  );
  await entrar(page, "gerente");
  await page.goto("/avisos");
  await expect(page.getByText(/Pedido de orçamento pelo site: Coffee break, 25 pessoas/).first()).toBeVisible();
});

test("quem não tem empresas.ver não abre Empresas nem vê no menu", async ({ page }) => {
  await entrar(page, "supervisor");
  const r = await page.goto("/empresas");
  expect(r?.status()).toBeLessThan(500);
  await expect(page.getByTestId("empresas")).toHaveCount(0);
  const api = await page.request.get("/api/empresas/orcamentos");
  expect(api.status()).toBe(403);
  await page.goto("/");
  await expect(page.locator('a[href="/empresas"]')).toHaveCount(0);
});
