import { expect, test } from "@playwright/test";
import { URL_LOJA, URL_SITE } from "./playwright.config";
import { semEstouroDeLargura } from "./ajudas";

const TAMANHOS = [
  { nome: "celular", width: 390, height: 844 },
  { nome: "tablet", width: 1280, height: 800 },
  { nome: "computador", width: 1440, height: 900 },
] as const;

const SITES = [
  // O cardápio da loja virou a loja online (E26 parte 1, decisão 0051) e Entrar virou Sua conta (E26 parte 2, decisão 0053);
  // Meu pedido virou a lista dos pedidos deste aparelho e da conta (E28 parte 1, decisão 0068).
  { nome: "loja", base: URL_LOJA, caminhos: ["/", "/cardapio", "/meu-pedido", "/entrar"], menu: ["Cardápio", "Meu pedido", "Entrar"], etapa: /E2[6-8]/, prontas: ["/", "/cardapio", "/meu-pedido", "/entrar"] },
  // O site tem mais páginas e conferências próprias em site.spec.ts (o cardápio desde a E25.2, Para empresas
  // desde a E25.3); aqui, só o Início (nenhuma página do site está mais em construção).
  { nome: "site", base: URL_SITE, caminhos: ["/"], menu: ["Cardápio", "Para empresas", "Quem somos", "Visite", "Perguntas"], etapa: /E25/, prontas: ["/"] },
];

for (const s of SITES) {
  for (const t of TAMANHOS) {
    test(`${s.nome} em ${t.nome}: todas as páginas sem estouro de largura`, async ({ page }) => {
      await page.setViewportSize({ width: t.width, height: t.height });
      for (const c of s.caminhos) {
        await page.goto(s.base + c);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        // Por seletor (e não por papel): no celular o menu do site fica atrás do botão "Menu", escondido.
        expect(await page.locator('nav[aria-label="Menu"] a').allTextContents()).toEqual(s.menu);
        await expect(page.getByRole("contentinfo")).toBeVisible();
        if (!s.prontas.includes(c)) await expect(page.getByText(s.etapa).first()).toBeVisible();
        await semEstouroDeLargura(page);
      }
    });
  }
}

test("a loja tem atalho de instalação próprio", async ({ request }) => {
  const r = await request.get(`${URL_LOJA}/manifest.webmanifest`);
  expect(r.ok()).toBe(true);
  const m = await r.json();
  expect(m.display).toBe("standalone");
  expect(m.lang).toBe("pt-BR");
});
