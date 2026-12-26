import { expect, test } from "@playwright/test";

/** A tela é desenhada num tamanho fixo e encolhe para caber INTEIRA no aparelho, na largura e na altura. */
const escala = (seletor: string) => (page: import("@playwright/test").Page) => page.locator(seletor).evaluate((e) => Number((e as HTMLElement).style.getPropertyValue("--escala")));

for (const [nome, endereco, seletor, medidas] of [
  ["totem (1080 x 1920)", "/", ".totem", { cheio: [1080, 1920], estreito: [540, 1920], baixo: [1080, 960] }],
  ["TV (1920 x 1080)", "/painel", ".painel-tv", { cheio: [1920, 1080], estreito: [960, 1080], baixo: [1920, 540] }],
] as const)
  test(`${nome}: cabe na largura e na altura, e acompanha a mudança de tamanho`, async ({ page }) => {
    for (const [caso, esperada] of [
      ["cheio", 1],
      ["estreito", 0.5],
      ["baixo", 0.5],
    ] as const) {
      const [width, height] = medidas[caso];
      await page.setViewportSize({ width, height });
      if (caso === "cheio") await page.goto(endereco);
      await expect.poll(() => escala(seletor)(page), { message: caso }).toBe(esperada);
      const c = (await page.locator(seletor).boundingBox())!;
      expect(c.x, caso).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width, caso).toBeLessThanOrEqual(width + 0.5);
      expect(c.y + c.height, caso).toBeLessThanOrEqual(height + 0.5);
    }
  });
