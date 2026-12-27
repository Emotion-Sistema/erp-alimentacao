/**
 * A fonte REAL da TV de retirada (PR 5a do plano da senha; decisão 0077), com um `fetch` de mentira: a tradução da fila para o
 * formato das telas (sem nome nem mesa, a hora do servidor), a TV não pareada ou revogada (401 e 403) separada da falta de
 * rede, o ritmo igual ao do domínio e o pareamento.
 */
import { describe, expect, it } from "vitest";
import { PAINEL_PERGUNTA_A_CADA_SEGUNDOS } from "@erp/dominio/paineis-tv";
import { TvDesligadaDoSistema } from "../fonte/painel";
import { criarFontePainelDoServidor, PAINEL_PERGUNTA_A_CADA_MS, parearATv } from "../fonte/painel-servidor";

const LIDO = "2026-12-26T22:10:00.000Z";
const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
function buscarQue(r: Response | (() => Promise<Response>)) {
  const pedidos: { url: string; init: RequestInit | undefined }[] = [];
  const buscar = (async (url: RequestInfo | URL, init?: RequestInit) => {
    pedidos.push({ url: String(url), init });
    return typeof r === "function" ? r() : r.clone();
  }) as typeof fetch;
  return { buscar, pedidos };
}

describe("a fonte real da TV", () => {
  it("o ritmo é o do domínio (o limite da rota foi dimensionado por ele)", () => {
    expect(PAINEL_PERGUNTA_A_CADA_MS).toBe(PAINEL_PERGUNTA_A_CADA_SEGUNDOS * 1000);
    expect(criarFontePainelDoServidor().lerACadaMs).toBe(PAINEL_PERGUNTA_A_CADA_MS);
    expect(criarFontePainelDoServidor().ficticia).toBe(false);
  });

  it("traduz a fila: sem nome nem mesa, a hora do servidor; cartão fora do formato fica de fora", async () => {
    const { buscar, pedidos } = buscarQue(
      resposta(200, {
        preparando: [
          { senha: "047", prontoEm: null, modo: "aqui", origem: "totem" },
          { senha: "048", prontoEm: null, modo: "levar", origem: "balcao" },
          { senha: "049", prontoEm: null, modo: "voar", origem: "totem" },
        ],
        prontos: [{ senha: "040", prontoEm: "2026-12-26T22:08:00.000Z", modo: "levar", origem: "app", nome: "Fulano", mesa: 12 }],
        lidoEm: LIDO,
      }),
    );
    const f = await criarFontePainelDoServidor(buscar).filaDoPainel(99);
    expect(f).toEqual({
      preparando: [
        { senha: "047", primeiroNome: null, prontoEm: null, modo: "aqui", mesa: null, origem: "totem" },
        { senha: "048", primeiroNome: null, prontoEm: null, modo: "levar", mesa: null, origem: "balcao" },
      ],
      prontos: [{ senha: "040", primeiroNome: null, prontoEm: "2026-12-26T22:08:00.000Z", modo: "levar", mesa: null, origem: "app" }],
      lidoEm: LIDO,
    });
    // A unidade que a tela passa não vai ao servidor; o cookie da TV vai (mesma origem), sem cache.
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.url).toBe("/api/painel/fila");
    expect(pedidos[0]!.init).toMatchObject({ credentials: "same-origin", cache: "no-store" });
  });

  it("401 e 403: TV desligada do sistema; erro do servidor, resposta torta e sem rede: falha comum (sem conexão)", async () => {
    for (const status of [401, 403]) {
      const { buscar } = buscarQue(resposta(status, { erro: "nao_autenticado", mensagem: "Esta TV não está pareada." }));
      await expect(criarFontePainelDoServidor(buscar).filaDoPainel(1)).rejects.toBeInstanceOf(TvDesligadaDoSistema);
    }
    for (const r of [resposta(500, { erro: "interno", mensagem: "x" }), resposta(429, { erro: "bloqueado", mensagem: "x" }), resposta(200, { preparando: [] }), resposta(200, { preparando: [], prontos: [], lidoEm: "ontem" })]) {
      const { buscar } = buscarQue(r);
      const e = await criarFontePainelDoServidor(buscar).filaDoPainel(1).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(TvDesligadaDoSistema);
    }
    const semRede = buscarQue(() => Promise.reject(new TypeError("Failed to fetch")));
    const e = await criarFontePainelDoServidor(semRede.buscar).filaDoPainel(1).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TypeError);
  });

  it("o acompanhamento pelo celular não é desta fonte (é o link da loja)", async () => {
    await expect(criarFontePainelDoServidor(buscarQue(resposta(200, {})).buscar).acompanharPedido("x")).rejects.toThrow(/link da loja/);
  });
});

describe("parear a TV", () => {
  it("manda o código como digitado e devolve o nome; a recusa traz a mensagem do servidor; sem rede, a frase da internet", async () => {
    const ok = buscarQue(resposta(200, { nome: "TV do balcão" }));
    expect(await parearATv("abcde fghjk", ok.buscar)).toEqual({ nome: "TV do balcão" });
    expect(ok.pedidos[0]!.url).toBe("/api/painel/parear");
    expect(JSON.parse(String(ok.pedidos[0]!.init!.body))).toEqual({ codigo: "abcde fghjk" });
    const recusa = buscarQue(resposta(409, { erro: "conflito", mensagem: "Código inválido ou vencido." }));
    await expect(parearATv("ABCDE-FGHJK", recusa.buscar)).rejects.toThrow("Código inválido ou vencido.");
    const torta = buscarQue(resposta(500, "não é json"));
    await expect(parearATv("ABCDE-FGHJK", torta.buscar)).rejects.toThrow("Não deu para parear agora");
    const semRede = buscarQue(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(parearATv("ABCDE-FGHJK", semRede.buscar)).rejects.toThrow("Sem conexão agora");
  });
});
