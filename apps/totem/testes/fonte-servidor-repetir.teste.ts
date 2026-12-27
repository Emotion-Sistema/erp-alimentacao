import { describe, expect, it } from "vitest";
import { criarFonteDoServidor } from "../fonte/servidor";

/**
 * A fonte REAL e "repetir o último pedido" (PR T3b parte 2c): a pergunta vai a POST /api/totem/conta/repetir (corpo `{}`), e a
 * escolha do servidor volta para os ids das telas (`t<tamanho>`, `a<grupo>-<adicional>` uma vez por unidade, `c<parte>-<opção>`),
 * sem observação; o que não entra chega sem item, com o motivo; o adicional que o cardápio não tem mais também não entra. O `fetch` é de mentira.
 */
function fonteCom(respostas: Record<string, unknown>) {
  const chamadas: { caminho: string; metodo: string; corpo: unknown }[] = [];
  const f = criarFonteDoServidor({
    gaveta: null,
    buscar: async (url, init) => {
      const caminho = String(url).replace("/api/totem/", "");
      chamadas.push({ caminho, metodo: init?.method ?? "GET", corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
      const r = respostas[caminho.split("?")[0]!];
      return new Response(JSON.stringify(r ?? { erro: "nao_encontrado", mensagem: "?" }), { status: r ? 200 : 404 });
    },
  });
  return { f, chamadas };
}

const CARDAPIO = {
  loja: { aberta: true, texto: "Aberta", pagamento: true },
  nomesDosAlergenicos: {},
  itens: [
    {
      id: 7,
      nome: "Burger",
      categoria: { id: 1, nome: "Hambúrgueres", ordem: 1 },
      precoCentavos: 2500,
      situacao: "disponivel",
      voltaAs: null,
      alergenicos: { conferido: true, contem: [], tracos: [], opcionais: [] },
      escolhas: { tamanhos: [{ id: 3, nome: "Duplo", acrescimoCentavos: 500, esgotado: false }], grupos: [{ id: 9, nome: "Adicionais", minimo: 0, maximo: 3, itens: [{ id: 41, nome: "Bacon", precoCentavos: 400, maximoPorItem: 3, esgotado: false }] }], combo: null },
    },
  ],
};

describe("fonte real: repetir o último pedido (PR T3b parte 2c)", () => {
  it("a escolha do servidor vira os ids das telas; o que não entra vem sem item, com o motivo", async () => {
    const { f, chamadas } = fonteCom({
      cardapio: CARDAPIO,
      "conta/repetir": {
        itens: [
          { situacao: "entra", produtoId: 7, nome: "Burger", quantidade: 2, escolha: { tamanhoId: 3, adicionais: [{ id: 41, quantidade: 2 }], combo: [{ parteId: 5, opcaoId: 6 }] }, detalhe: ["Duplo"] },
          { situacao: "entra", produtoId: 8, nome: "Suco", quantidade: 1, detalhe: [] },
          { situacao: "nao_entra", nome: "Pudim", quantidade: 1, aviso: "Acabou por hoje." },
          // Um adicional que o cardápio de agora não tem (sem o grupo): não entra, nunca vai como "a0-99".
          { situacao: "entra", produtoId: 7, nome: "Burger", quantidade: 1, escolha: { adicionais: [{ id: 99, quantidade: 1 }] }, detalhe: [] },
        ],
      },
    });
    expect(await f.ultimoPedido()).toEqual([
      { nome: "Burger", quantidade: 2, item: { produtoId: 7, quantidade: 2, opcoes: ["t3", "a9-41", "a9-41", "c5-6"], sem: [], observacao: "" }, aviso: null },
      { nome: "Suco", quantidade: 1, item: { produtoId: 8, quantidade: 1, opcoes: [], sem: [], observacao: "" }, aviso: null },
      { nome: "Pudim", quantidade: 1, item: null, aviso: "Acabou por hoje." },
      { nome: "Burger", quantidade: 1, item: null, aviso: "Esta escolha não existe mais. Escolha de novo no cardápio." },
    ]);
    expect(chamadas.find((c) => c.caminho === "conta/repetir")).toEqual({ caminho: "conta/repetir", metodo: "POST", corpo: {} });
  });

  it("sem a conta confirmada, o erro do servidor chega com a frase dele", async () => {
    const { f } = fonteCom({});
    await expect(f.ultimoPedido()).rejects.toThrow("?");
  });
});
