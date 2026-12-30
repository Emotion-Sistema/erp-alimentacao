import { describe, expect, it } from "vitest";
import type { Gaveta } from "../fonte/retomada";
import { criarFonteDoServidor } from "../fonte/servidor";
import type { PedidoDoTotem } from "../fonte/tipos";

/**
 * O Recomeçar com o "Pagar com cartão" perdido e aprovado depois (PR 696, decisão 0066): a fonte REAL com um `fetch` de mentira, que
 * responde como as rotas do servidor (rotas.ts, rotas-cartao.ts). Confere duas regras de `resolverSemResposta`:
 * - L1: o fim só é "do Pagar desta tela" se a conta do app for a mesma de quando o Pagar foi feito (a "entrada" da conta). A sai e
 *   B liga a conta dela com o mesmo carrinho e o mesmo total: o fim é de antes (B nunca vê a senha de A como dela).
 * - L2: o pago há mais de 30 minutos (pela hora do servidor) só avisa, sem a senha, também no caminho do "Pagar" perdido.
 * Sem banco: só dados fictícios.
 */
const AGORA = Date.parse("2026-12-30T20:00:00.000Z");
const pedido: PedidoDoTotem = { modo: "levar", nome: "", talheres: false, mesa: null, itens: [{ produtoId: 1, quantidade: 1, opcoes: [], sem: [], observacao: "" }] };

function fonteDeTeste({ pagoHaMinutos = 1 } = {}) {
  const aparelho = new Map<string, string>();
  const gaveta: Gaveta = { getItem: (k) => aparelho.get(k) ?? null, setItem: (k, v) => void aparelho.set(k, v), removeItem: (k) => void aparelho.delete(k) };
  const hora = new Date(AGORA).toISOString();
  const respostas: Record<string, { status: number; corpo: unknown }> = {
    ultima: { status: 200, corpo: { cobrancaId: null, modo: null, venceEm: null, forma: null, bloqueio: null, agora: hora } },
    "pagamento/procurar": { status: 200, corpo: { cobrancaId: 7, forma: "cartao", modo: "levar", venceEm: new Date(AGORA + 3 * 60_000).toISOString(), agora: hora } },
    // A maquininha já aprovou: o cancelar não vale (409), e a pergunta diz o fim.
    "cartao/7/cancelar": { status: 409, corpo: { erro: "conflito", mensagem: "O cartão já foi aprovado. O pedido vai para a cozinha." } },
    "cartao/7": { status: 200, corpo: { estado: "pago", pedidoId: 707, senha: "048", pagoEm: new Date(AGORA - pagoHaMinutos * 60_000).toISOString(), previsao: null, agora: hora } },
    "conta/qr": { status: 200, corpo: { codigoId: "12", endereco: "https://loja.exemplo/totem#x", qrImagem: "data:image/png;base64,AA", expiraEm: hora, agora: hora } },
    "conta/confirmar": { status: 200, corpo: { estado: "conectado", conta: { primeiroNome: "Ana", pontos: 10 } } },
    "conta/sair": { status: 200, corpo: { desconectou: true } },
  };
  const fonte = criarFonteDoServidor({
    gaveta,
    agora: () => AGORA,
    chave: () => "totem-chave-de-teste-123456",
    buscar: async (url) => {
      const caminho = String(url).replace("/api/totem/", "").split("?")[0]!;
      // O "Pagar com cartão" chega ao servidor e a resposta se perde.
      if (caminho === "cartao/pagar") throw new TypeError("Failed to fetch");
      const r = respostas[caminho] ?? { status: 404, corpo: { erro: "nao_encontrado", mensagem: "?" } };
      return new Response(JSON.stringify(r.corpo), { status: r.status, headers: { "content-type": "application/json" } });
    },
  });
  return fonte;
}
const perderOPagar = async (f: ReturnType<typeof fonteDeTeste>, comConta: boolean) =>
  expect(await f.pagarComCartao(pedido, 3000, comConta).then(() => null, (e: Error) => e)).toMatchObject({ codigo: "sem_resposta" });
const conectar = async (f: ReturnType<typeof fonteDeTeste>) => {
  await f.qrDaConta();
  await f.confirmarConta();
};

describe("L1: o fim do 'Pagar' perdido só é desta tela com a MESMA conta (a entrada) de quando ele foi feito", () => {
  it("A paga com a conta ligada e a resposta se perde; A sai e B liga a conta com o mesmo carrinho e o mesmo total: o fim é de antes", async () => {
    const f = fonteDeTeste();
    await conectar(f);
    await perderOPagar(f, true);
    await f.desconectarConta("sair");
    await conectar(f);
    expect(await f.resolverSemResposta({ pedido, totalCentavos: 3000, comConta: true })).toMatchObject({ deAntes: true, modo: "levar", fim: { estado: "pago", senha: "048" } });
  });

  it("a mesma conta continua ligada: o fim é do Pagar desta tela", async () => {
    const f = fonteDeTeste();
    await conectar(f);
    await perderOPagar(f, true);
    expect(await f.resolverSemResposta({ pedido, totalCentavos: 3000, comConta: true })).toMatchObject({ deAntes: false, fim: { estado: "pago", senha: "048" } });
  });
});

describe("L2: o 'Pagar' perdido pago há mais de 30 minutos só avisa (sem a senha), pelo Recomeçar", () => {
  it("pago há 31 minutos (hora do servidor): de antes e antigo, mesmo com o pedido igual", async () => {
    const f = fonteDeTeste({ pagoHaMinutos: 31 });
    await perderOPagar(f, false);
    expect(await f.resolverSemResposta({ pedido, totalCentavos: 3000, comConta: false })).toMatchObject({ deAntes: true, antiga: true, fim: { estado: "pago" } });
  });

  it("pago há 29 minutos: a senha deste pedido (nem antigo nem de antes)", async () => {
    const f = fonteDeTeste({ pagoHaMinutos: 29 });
    await perderOPagar(f, false);
    const r = await f.resolverSemResposta({ pedido, totalCentavos: 3000, comConta: false });
    expect(r).toMatchObject({ deAntes: false, fim: { estado: "pago", senha: "048" } });
    expect(r).not.toHaveProperty("antiga");
  });
});
