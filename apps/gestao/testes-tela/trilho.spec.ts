import { expect, test, type Page } from "@playwright/test";
import { aplicativosDoCargo, itensVisiveis } from "../../../packages/dominio/src/aplicativos";
import { menuAgrupadoDoCargo, usaMenuAgrupado } from "../../../packages/dominio/src/menu-da-gestao";
import { CARGOS, exigeSegundoFator } from "../../../packages/dominio/src/permissoes";
import { entrar, gruposDoMenuAgrupado, itensDoMenuAgrupado, loginDoCargo } from "./ajudas";

// Menu do computador: mostra exatamente o que a matriz deixa o cargo ver, nem mais nem menos.
// Quem usa a gestão inteira (decisão 0042) vê o menu agrupado em qualquer tela; os aplicativos de função
// continuam com o trilho de ícones (decisão 0028), no lançador e dentro de cada aplicativo.
test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

async function nomesDoTrilho(page: Page) {
  const nav = page.getByRole("navigation", { name: "Menu" });
  await expect(nav).toBeVisible();
  return nav
    .getByRole("link")
    .evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim()));
}

for (const cargo of CARGOS) {
  test(`menu do cargo ${cargo} segue a matriz`, async ({ page }) => {
    await entrar(page, loginDoCargo(cargo), exigeSegundoFator([cargo]));
    const apps = aplicativosDoCargo(cargo);
    if (usaMenuAgrupado(cargo)) {
      const grupos = menuAgrupadoDoCargo(cargo);
      const itens = grupos.flatMap((g) => g.itens.map((i) => i.texto));
      // O mesmo menu na tela Hoje e dentro de cada aplicativo; nenhum trilho de ícones.
      for (const caminho of ["/", ...apps.map((a) => itensVisiveis(a, cargo)[0]!.caminho)]) {
        await page.goto(caminho);
        await expect(page.locator(".menu-g__lado")).toBeVisible();
        await expect(page.locator(".trilho")).toHaveCount(0);
        expect(await gruposDoMenuAgrupado(page), `${cargo} em ${caminho}`).toEqual(grupos.map((g) => g.nome));
        expect(await itensDoMenuAgrupado(page), `${cargo} em ${caminho}`).toEqual(itens);
      }
      return;
    }
    await expect(page.locator(".menu-g")).toHaveCount(0);
    if (apps.length > 1) {
      await page.goto("/");
      expect(await nomesDoTrilho(page)).toEqual(apps.map((a) => a.nome));
    }
    for (const app of apps) {
      const itens = itensVisiveis(app, cargo);
      await page.goto(itens[0]!.caminho);
      const esperado = [...(apps.length > 1 ? ["Aplicativos"] : []), ...itens.map((i) => i.texto)];
      expect(await nomesDoTrilho(page), `${cargo} em ${app.nome}`).toEqual(esperado);
    }
  });
}
