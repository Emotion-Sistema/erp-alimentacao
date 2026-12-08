import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, type Page } from "@playwright/test";
import { entrar, sql } from "../ajudas";

// RASCUNHO desta obra (não vai para o Git): fotos e medidas rápidas enquanto mexo.
const PASTA = "/tmp/claude-0/-home-user-erp-alimentacao/674b0094-7e48-5511-8279-97f74c536446/scratchpad/layout-conferencia/olhar";
mkdirSync(PASTA, { recursive: true });

export async function medir(page: Page, seletor: string) {
  return page.evaluate((sel) => {
    const raiz = document.querySelector(sel);
    if (!raiz) return { erro: "sem raiz" };
    const vis = (e: Element) => {
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const s = getComputedStyle(e);
      return s.visibility !== "hidden" && !(s.clipPath && s.clipPath.includes("inset(50%"));
    };
    const todos = Array.from(raiz.querySelectorAll("*")).filter(vis);
    const d = (e: Element) => `${e.tagName.toLowerCase()}.${(e.getAttribute("class") ?? "").split(/\s+/).slice(0, 2).join(".")} "${(e.textContent ?? "").trim().slice(0, 30)}"`;
    const bordas = todos
      .filter((e) => !e.closest(".erp-aviso"))
      .map((e) => {
        const s = getComputedStyle(e);
        const l = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(parseFloat);
        const c = [s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor];
        const st = [s.borderTopStyle, s.borderRightStyle, s.borderBottomStyle, s.borderLeftStyle];
        const grossas = l.map((w, i) => w >= 2 && st[i] !== "none" && !/, 0\)$/.test(c[i]!) && c[i] !== "transparent");
        return grossas.some(Boolean) ? `${d(e)} ${l.join("/")}` : "";
      })
      .filter(Boolean);
    const cara = (e: Element) => {
      const s = getComputedStyle(e);
      const fundo = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent";
      const r = e.getBoundingClientRect();
      return fundo && parseFloat(s.borderTopLeftRadius) >= 12 && (parseFloat(s.borderTopWidth) >= 1 || (s.boxShadow && s.boxShadow !== "none")) && r.width >= 120 && r.height >= 40;
    };
    const cartoes = todos.filter((e) => e.tagName !== "DIALOG" && cara(e)).map(d);
    return { bordas: bordas.slice(0, 10), nBordas: bordas.length, cartoes: cartoes.slice(0, 10), nCartoes: cartoes.length };
  }, seletor);
}

const TAM = [
  { n: "1440", w: 1440, h: 900 },
  { n: "390", w: 390, h: 844 },
];

test("olhar", async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(10_000);
  await entrar(page, process.env.OLHAR_LOGIN ?? "gerente");
  const caminhos = (process.env.OLHAR ?? "/configuracoes?secao=loja").split(",");
  for (const tema of ["claro", "escuro"]) {
    sql(`UPDATE usuario SET tema = '${tema}' WHERE login = '${process.env.OLHAR_LOGIN ?? "gerente"}'`);
    for (const t of TAM) {
      await page.setViewportSize({ width: t.w, height: t.h });
      for (const c of caminhos) {
        await page.goto(c);
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(400);
        const nome = c.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "inicio";
        await page.screenshot({ path: join(PASTA, `${nome}-${t.n}-${tema}.png`), fullPage: true });
        console.log(nome, t.n, tema, JSON.stringify(await medir(page, ".casca__conteudo")));
      }
    }
  }
  sql(`UPDATE usuario SET tema = 'claro' WHERE login = '${process.env.OLHAR_LOGIN ?? "gerente"}'`);
});
