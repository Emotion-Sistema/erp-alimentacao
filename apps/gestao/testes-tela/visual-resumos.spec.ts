import { expect, test } from "@playwright/test";
import { entrar, mostrarColuna, semEstouroDeLargura } from "./ajudas";

// Padrão visual dos resumos (decisão 0012): ficha de dados, selos, chips, itens de lista.
// Fundo sempre claro, mesmo com o aparelho no modo escuro (pedido do responsável, 15/11/2026).

test.describe.configure({ mode: "serial" });

test.describe("fundo sempre claro", () => {
  test.use({ colorScheme: "dark", viewport: { width: 390, height: 844 } });

  test("com o aparelho no modo escuro, a entrada e a lista continuam com fundo claro", async ({
    page,
  }) => {
    await page.goto("/entrar");
    await expect(page.locator("body")).toBeVisible();
    const fundo = () =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    // Espuma de Leite (#FDF8F0), o fundo claro da marca (decisão 0019).
    expect(await fundo()).toBe("rgb(253, 248, 240)");
    expect(
      await page.evaluate(
        () => getComputedStyle(document.documentElement).colorScheme,
      ),
    ).toBe("light only");
    // O aviso ao navegador do celular para não escurecer a página sozinho.
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute(
      "content",
      "only light",
    );
    expect(
      await page.evaluate(
        () => matchMedia("(prefers-color-scheme: dark)").matches,
      ),
    ).toBe(true);

    await entrar(page, "gerente");
    await page.goto("/cadastros");
    await expect(page.getByTestId("ingrediente-Ovo")).toBeVisible();
    expect(await fundo()).toBe("rgb(253, 248, 240)");
    // No celular cada ingrediente é um cartão da lista padrão (decisão 0042, parte 11a).
    const cartao = await page.getByTestId("ingrediente-Ovo").evaluate((el) => getComputedStyle(el).backgroundColor);
    // Leite Fresco (#FFFDF9), o cartão claro da marca.
    expect(cartao).toBe("rgb(255, 253, 249)");
  });
});

test.describe("resumos organizados", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("ingrediente vira cartão (lista padrão): unidade, área, embalagens e situação com a palavra; sem ponto do meio", async ({
    page,
  }) => {
    await entrar(page, "gerente");
    await page.goto("/cadastros");
    const ovo = page.getByTestId("ingrediente-Ovo");
    await expect(ovo).toContainText("Ovo");
    await expect(ovo.getByText("Ativo", { exact: true })).toBeVisible();
    await expect(ovo).toContainText("Unidades (un), Alimentos da cozinha");
    await expect(ovo.getByRole("list", { name: "Embalagens de Ovo" })).toContainText("caixa = 30 un");
    expect(await ovo.innerText()).not.toContain("·");
    // O cartão inteiro abre a gaveta; Duplicar fica embaixo; alvos de toque grandes.
    const editar = await ovo.getByRole("button", { name: "Editar Ovo" }).boundingBox();
    expect(editar!.height).toBeGreaterThanOrEqual(44);
    const duplicar = await ovo.getByRole("button", { name: "Duplicar Ovo" }).boundingBox();
    expect(duplicar!.y).toBeGreaterThan(editar!.y);
    expect(duplicar!.height).toBeGreaterThanOrEqual(36);
  });

  test("fornecedor completo para o gerente; a cozinheira vê só nome, prazo e situação", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await entrar(page, "gerente");
    const r = await page.request.post("/api/cadastros/fornecedores", {
      data: {
        nome: "Distribuidora Aurora (tela)",
        documento: "11444777000161",
        contato: "Carlos",
        telefone: "(19) 3333-4444",
        email: "vendas@aurora.exemplo.com",
        endereco: "Rua das Flores, 120 - Centro - Campinas/SP",
        prazoEntregaDias: 2,
        observacao: "",
        ativo: true,
      },
    });
    expect(r.ok(), await r.text()).toBe(true);
    await page.goto("/cadastros/fornecedores");
    const linha = page.getByTestId("fornecedor-Distribuidora Aurora (tela)");
    await expect(linha).toBeVisible();
    // Lista padrão (decisão 0042, parte 11a): colunas com os dados de contato só para quem gerencia.
    await expect(page.getByRole("columnheader")).toHaveText(["Fornecedor", "Contato", "Telefone", "Prazo de entrega", "Endereço", "Situação"].map((t) => new RegExp(`^${t}`)));
    await mostrarColuna(page, "E-mail");
    await expect(linha.getByTestId("documento-do-fornecedor")).toHaveText("11.444.777/0001-61");
    await expect(linha.getByRole("link", { name: "(19) 3333-4444" })).toHaveAttribute("href", "tel:1933334444");
    await expect(linha.getByRole("link", { name: "vendas@aurora.exemplo.com" })).toHaveAttribute("href", "mailto:vendas@aurora.exemplo.com");
    await expect(linha).toContainText("2 dias");
    // Fornecedor da semente, sem telefone: o gerente vê "Não informado" (nunca célula em branco).
    await expect(page.getByTestId("fornecedor-Atacado Exemplo (fictício)").getByText("Não informado").first()).toBeVisible();

    await page.context().clearCookies();
    await entrar(page, "cozinheira");
    await page.goto("/cadastros/fornecedores");
    const vista = page.getByTestId("fornecedor-Distribuidora Aurora (tela)");
    await expect(vista).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveText([/^Fornecedor/, /^Prazo de entrega/, /^Situação/]);
    await expect(vista).not.toContainText("Não informado");
    await expect(vista).not.toContainText("11.444.777");
    await expect(vista).not.toContainText("Carlos");
    // Nem pelo "Colunas" aparecem os dados de contato.
    await page.getByRole("button", { name: "Colunas" }).click();
    // O prazo de pagamento (migração 0231, D103) não é dado pessoal: aparece no "Colunas" também para quem só vê (começa escondido).
    await expect(page.getByRole("menuitemcheckbox")).toHaveText([/Fornecedor/, /Prazo de entrega/, /Prazo de pagamento/, /Situação/]);
    await page.keyboard.press("Escape");
    // O servidor nem manda o contato para a cozinheira.
    const lista = (await (await page.request.get("/api/cadastros/fornecedores")).json()) as { nome: string; documento: unknown; telefone: unknown; contato: unknown }[];
    const aurora = lista.find((f) => f.nome === "Distribuidora Aurora (tela)")!;
    expect([aurora.documento, aurora.telefone, aurora.contato]).toEqual([null, null, null]);
  });

  for (const [largura, altura] of [
    [390, 844],
    [768, 1024],
    [1280, 800],
  ] as const) {
    test(`sem estouro de largura em ${largura}px`, async ({ page }) => {
      await page.setViewportSize({ width: largura, height: altura });
      await entrar(page, "gerente");
      for (const caminho of [
        "/cadastros",
        "/cadastros/fornecedores",
        "/comunicados",
        "/minha-conta",
        "/turnos",
        "/auditoria",
      ]) {
        await page.goto(caminho);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await semEstouroDeLargura(page);
      }
    });
  }
});
