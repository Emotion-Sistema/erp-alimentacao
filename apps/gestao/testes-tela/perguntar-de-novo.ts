import { expect, type Page } from "@playwright/test";

/**
 * Para provar que algo NÃO aparece: em vez de esperar os segundos da consulta seguinte, faz a tela perguntar ao servidor AGORA,
 * duas vezes, e espera cada resposta. É mais do que a espera fixa provava: a consulta aconteceu, depois do que o teste fez, e
 * deu certo; quando a segunda resposta chega, a primeira já está na tela.
 *
 * `volta`: o que acorda a tela, como no uso de verdade. "aba" (a aba volta a aparecer: usar-consulta-periodica.ts e a página
 * do pedido da loja) ou "sinal" (a conexão voltou: os toques guardados do motoboy, que são mandados antes da consulta).
 */
export async function perguntarDeNovo(page: Page, caminho: string, volta: "aba" | "sinal" = "aba"): Promise<void> {
  for (let vez = 0; vez < 2; vez++) {
    // Só vale a pergunta que SAI depois do aviso (uma que já estava no ar pode trazer o que era antes).
    const pergunta = page.waitForRequest((r) => r.method() === "GET" && new URL(r.url()).pathname === caminho);
    await page.evaluate((v) => void (v === "aba" ? document : window).dispatchEvent(new Event(v === "aba" ? "visibilitychange" : "online")), volta);
    const resposta = (await (await pergunta).response())!;
    expect(resposta.status(), `a consulta de ${caminho}`).toBe(200);
    await resposta.finished();
    // A tela termina de tratar a resposta.
    await page.evaluate(() => new Promise<void>((ok) => setTimeout(ok, 50)));
  }
}
