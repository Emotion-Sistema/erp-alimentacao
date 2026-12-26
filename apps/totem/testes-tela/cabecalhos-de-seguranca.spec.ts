import { expect, test } from "@playwright/test";
import { abrir, irAoCardapio, irAoPix, pedirUmCheddar } from "./ajudas";

/**
 * Política de conteúdo (CSP) e Permissions-Policy do totem (revisão de segurança do Portão 3, M2). Confere os cabeçalhos e
 * que, do descanso ao Pix e no painel, nada é bloqueado: nenhum evento `securitypolicyviolation`, nenhum erro de CSP no
 * console, as letras do cliente (Fraunces e Figtree, arquivos do próprio app) carregadas e as fotos mostradas. E que a
 * política vale: uma foto de outro domínio é bloqueada. Fonte fictícia, nenhum dado real.
 */
test("cabeçalhos de segurança e telas do totem sem nada bloqueado pela política", async ({ page, request }) => {
  const h = (await request.get("/")).headers();
  expect(h["x-powered-by"]).toBeUndefined();
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  for (const p of ["camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()"]) expect(h["permissions-policy"]).toContain(p);
  const csp = h["content-security-policy"] ?? "";
  for (const d of ["default-src 'self'", "font-src 'self'", "frame-ancestors 'none'", "object-src 'none'", "form-action 'self'"]) expect(csp).toContain(d);
  expect(csp).not.toContain("unsafe-eval");

  const doConsole: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) doConsole.push(m.text());
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __recusasDaCsp: string[] };
    w.__recusasDaCsp = [];
    document.addEventListener("securitypolicyviolation", (e) => w.__recusasDaCsp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const recusas = async () => [...doConsole, ...(await page.evaluate(() => (window as unknown as { __recusasDaCsp?: string[] }).__recusasDaCsp ?? []))];

  await abrir(page);
  // As letras do cliente: pedidas ao navegador, carregam dos arquivos do próprio app (com a CSP bloqueando, viriam vazias).
  const letras = await page.evaluate(async () =>
    Promise.all(["600 20px Fraunces", "700 20px Fraunces", "400 20px Figtree", "700 20px Figtree"].map(async (f) => (await document.fonts.load(f)).map((x) => x.status).join(",") || "nenhuma")),
  );
  expect(letras).toEqual(["loaded", "loaded", "loaded", "loaded"]);
  await irAoCardapio(page);
  // Fotos do cardápio: carregadas (largura natural maior que zero).
  await expect
    .poll(() => page.locator("img").evaluateAll((imgs) => (imgs as HTMLImageElement[]).filter((i) => i.complete && i.naturalWidth > 0).length))
    .toBeGreaterThan(0);
  await pedirUmCheddar(page);
  await irAoPix(page);
  await page.goto("/painel");
  await page.waitForLoadState("networkidle");
  expect(await recusas()).toEqual([]);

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
});
