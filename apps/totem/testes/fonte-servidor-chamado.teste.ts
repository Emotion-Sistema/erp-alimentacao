import { describe, expect, it } from "vitest";
import { criarFonteDoServidor } from "../fonte/servidor";
import { criarFonteFicticia } from "../fonte/ficticia";

/** "Chamar atendente" (H25, migração 0159): a fonte real manda a tela ao servidor e devolve "chamado" ou "já chamamos". */
describe("fonte real: chamar atendente", () => {
  it("POST /api/totem/chamar com a tela; a resposta vira chamado ou ja_chamado", async () => {
    const pedidos: { url: string; metodo: string; corpo: unknown }[] = [];
    let situacao = "chamado";
    const f = criarFonteDoServidor({
      buscar: async (url, init) => {
        pedidos.push({ url: String(url), metodo: init?.method ?? "GET", corpo: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(JSON.stringify({ situacao, chamadoEm: "2026-12-26T19:30:00Z", agora: "2026-12-26T19:30:00Z" }), { status: 200 });
      },
    });
    expect(await f.chamarAtendente("pix")).toBe("chamado");
    situacao = "ja_chamado";
    expect(await f.chamarAtendente("cardapio")).toBe("ja_chamado");
    expect(pedidos).toEqual([
      { url: "/api/totem/chamar", metodo: "POST", corpo: { tela: "pix" } },
      { url: "/api/totem/chamar", metodo: "POST", corpo: { tela: "cardapio" } },
    ]);
  });

  it("o servidor recusa (limite, fora do ar): o erro sobe e a tela mostra 'peça ajuda no caixa'", async () => {
    const f = criarFonteDoServidor({ buscar: async () => new Response(JSON.stringify({ erro: "bloqueado", mensagem: "Muitos toques seguidos." }), { status: 429 }) });
    await expect(f.chamarAtendente("pix")).rejects.toThrow("Muitos toques seguidos.");
  });
});

describe("fonte fictícia: chamar atendente como o servidor", () => {
  it("o primeiro toque chama; outro em menos de 5 minutos é 'já chamamos'; depois de 5 minutos chama de novo", async () => {
    let agora = Date.parse("2026-12-26T19:00:00-03:00");
    const f = criarFonteFicticia({ agora: () => agora });
    expect(await f.chamarAtendente("inicio")).toBe("chamado");
    agora += 4 * 60_000;
    expect(await f.chamarAtendente("cardapio")).toBe("ja_chamado");
    agora += 60_000;
    expect(await f.chamarAtendente("cardapio")).toBe("chamado");
  });
});
