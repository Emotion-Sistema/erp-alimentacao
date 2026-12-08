import { test } from "@playwright/test";
import { entrar } from "../ajudas";

// RASCUNHO (não vai para o Git): mede a cadeia de larguras de um elemento.
test("depurar", async ({ page }) => {
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: Number(process.env.LARGURA ?? 390), height: 844 });
  await entrar(page, process.env.OLHAR_LOGIN ?? "gerente");
  await page.goto(process.env.CAMINHO ?? "/cadastros/categorias");
  await page.waitForLoadState("networkidle");
  const r = await page.evaluate((sel) => {
    const out: string[] = [];
    let e: Element | null = document.querySelector(sel);
    while (e && e !== document.body) {
      const s = getComputedStyle(e);
      out.push(`${e.tagName.toLowerCase()}.${(e.getAttribute("class") ?? "").replace(/\s+/g, ".")} w=${Math.round(e.getBoundingClientRect().width)} display=${s.display} flex=${s.flex} width=${s.width} gridCols=${s.gridTemplateColumns}`);
      e = e.parentElement;
    }
    return out;
  }, process.env.SELETOR ?? ".lp-busca");
  console.log(r.join("\n"));
});
