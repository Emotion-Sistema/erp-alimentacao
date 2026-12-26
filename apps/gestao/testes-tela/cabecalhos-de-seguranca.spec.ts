/**
 * Política de conteúdo (CSP) e Permissions-Policy na gestão e na loja (revisão de segurança do Portão 3, M2) e o noindex
 * próprio da gestão (B9). Confere os cabeçalhos e, nas telas que mais usam o navegador (QR do segundo fator e das mesas,
 * fotos dos produtos, service worker da loja, fotos do cardápio), que a política não bloqueia nada: nenhum evento
 * `securitypolicyviolation` e nenhum erro de CSP no console. E confere que ela vale: uma foto de outro domínio é bloqueada.
 * O totem tem o mesmo teste em apps/totem/testes-tela. Só dados fictícios.
 */
import { expect, test, type Page } from "@playwright/test";
import { entrar, loginDoCargo } from "./ajudas";
import { URL_LOJA } from "./playwright.config";

/** Junta as recusas da CSP da página (evento do navegador e console). */
async function vigiarCsp(page: Page): Promise<() => Promise<string[]>> {
  const doConsole: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) doConsole.push(m.text());
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __recusasDaCsp: string[] };
    w.__recusasDaCsp = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__recusasDaCsp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return async () => [...doConsole, ...(await page.evaluate(() => (window as unknown as { __recusasDaCsp?: string[] }).__recusasDaCsp ?? []))];
}

/** Põe na página uma foto de outro domínio e espera a recusa da CSP (prova de que a política vale). */
async function fotoDeForaBloqueada(page: Page) {
  const recusa = await page.evaluate(
    () =>
      new Promise<string>((ok) => {
        document.addEventListener("securitypolicyviolation", (e) => ok(e.violatedDirective), { once: true });
        const img = document.createElement("img");
        img.src = "https://exemplo.invalid/foto.png";
        document.body.appendChild(img);
        setTimeout(() => ok("nenhuma"), 3000);
      }),
  );
  expect(recusa).toMatch(/^img-src/);
}

const conferirCabecalhos = (h: Record<string, string>) => {
  expect(h["x-powered-by"]).toBeUndefined();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["referrer-policy"]).toBe("same-origin");
  for (const p of ["camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()"]) expect(h["permissions-policy"]).toContain(p);
  const csp = h["content-security-policy"] ?? "";
  for (const d of ["default-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "img-src 'self' data: blob:"])
    expect(csp).toContain(d);
  // Produção (next start): sem 'unsafe-eval'.
  expect(csp).not.toContain("unsafe-eval");
};

test("gestão: cabeçalhos de segurança e noindex, na página e na API", async ({ request }) => {
  for (const caminho of ["/entrar", "/api/saude"]) {
    const r = await request.get(caminho);
    const h = r.headers();
    conferirCabecalhos(h);
    expect(h["x-robots-tag"], caminho).toBe("noindex, nofollow");
  }
  const html = await (await request.get("/entrar")).text();
  expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);
});

test("gestão: telas com QR, fotos e tela cheia funcionam com a política (nada bloqueado)", async ({ page }) => {
  const recusas = await vigiarCsp(page);
  // O segundo fator mostra o QR (SVG feito no servidor).
  await entrar(page, loginDoCargo("dono"), true);
  for (const caminho of ["/", "/cadastros/produtos", "/mesas", "/caixa", "/empresas", "/site"]) {
    await page.goto(caminho);
    await page.waitForLoadState("networkidle");
  }
  // Foto escolhida no aparelho: a prévia usa blob: (o mesmo caminho da tela de produto).
  const blob = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = c.height = 4;
    const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
    const img = document.createElement("img");
    img.src = URL.createObjectURL(b!);
    document.body.appendChild(img);
    await img.decode();
    return img.naturalWidth;
  });
  expect(blob).toBe(4);
  expect(await recusas()).toEqual([]);
  await fotoDeForaBloqueada(page);
});

test("loja: cabeçalhos, cardápio com fotos e service worker funcionam com a política", async ({ page, request }) => {
  conferirCabecalhos((await request.get(URL_LOJA + "/")).headers());
  conferirCabecalhos((await request.get(URL_LOJA + "/cardapio")).headers());
  const recusas = await vigiarCsp(page);
  await page.goto(URL_LOJA + "/cardapio");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("main")).toBeVisible();
  // O service worker do aplicativo instalável (E28) registra e fica ativo.
  await page.goto(URL_LOJA + "/");
  const sw = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    return !!(r.active ?? r.installing ?? r.waiting);
  });
  expect(sw).toBe(true);
  for (const caminho of ["/entrar", "/totem"]) {
    await page.goto(URL_LOJA + caminho);
    await page.waitForLoadState("networkidle");
  }
  expect(await recusas()).toEqual([]);
  await fotoDeForaBloqueada(page);
});
