import { expect, test } from "@playwright/test";
import { entrar } from "./ajudas";
import { URL_LOJA, URL_SITE } from "./playwright.config";
import { lerDados } from "./rodar-dados";

/**
 * Os arquivos que alguém enviou (o anexo e o comprovante da conta a pagar, a foto do produto) chegam com a política do download,
 * `default-src 'none'; sandbox; frame-ancestors 'none'`, numa resposta 200 de verdade (next build e next start, com login). As
 * outras rotas continuam com a política geral das páginas. Antes, a regra geral do next.config.ts trocava a política da rota pela
 * das páginas (revisão do PR 787). A configuração dos quatro aplicativos está travada em apps/gestao/testes/politica-dos-downloads.teste.ts.
 * Só dados fictícios.
 */
const POLITICA_DO_DOWNLOAD = "default-src 'none'; sandbox; frame-ancestors 'none'";

test("anexo, comprovante e foto com a política do download; a página e a API comum com a geral", async ({ page }) => {
  const d = lerDados<{ anexoId: number; baixaId: string; produtoId: number }>("downloads-dados.ts");
  await entrar(page, "financeiro");
  const arquivos: [string, string][] = [
    [`/api/financeiro/contas-a-pagar/anexo?id=${d.anexoId}`, "application/pdf"],
    [`/api/financeiro/contas-a-pagar/comprovante?id=${d.baixaId}`, "application/pdf"],
    [`/api/cadastros/produtos/foto/${d.produtoId}`, "image/webp"],
  ];
  for (const [caminho, tipo] of arquivos) {
    const r = await page.request.get(caminho);
    expect(r.status(), caminho).toBe(200);
    expect(r.headers()["content-type"], caminho).toBe(tipo);
    expect(r.headers()["content-security-policy"], caminho).toBe(POLITICA_DO_DOWNLOAD);
    expect(r.headers()["x-content-type-options"], caminho).toBe("nosniff");
  }
  // O que não é arquivo enviado continua com a política geral (a das páginas).
  for (const caminho of ["/api/saude", "/api/eu", "/entrar", "/financeiro/contas-a-pagar"]) {
    const r = await page.request.get(caminho);
    expect(r.headers()["content-security-policy"], caminho).toMatch(/^default-src 'self'; script-src 'self'/);
  }
  // A loja e o site: as rotas das fotos com a política do download (mesmo na resposta sem foto); as páginas com a geral.
  for (const caminho of [`${URL_LOJA}/api/loja/foto/${d.produtoId}`, `${URL_SITE}/cardapio-foto/${d.produtoId}`, `${URL_SITE}/site-foto/x`, `${URL_SITE}/equipe-foto/x`])
    expect((await page.request.get(caminho, { maxRedirects: 0 })).headers()["content-security-policy"], caminho).toBe(POLITICA_DO_DOWNLOAD);
  for (const caminho of [`${URL_LOJA}/`, `${URL_SITE}/`])
    expect((await page.request.get(caminho)).headers()["content-security-policy"], caminho).toMatch(/^default-src 'self'; /);
});
