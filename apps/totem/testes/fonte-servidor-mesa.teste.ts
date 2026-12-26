import { describe, expect, it } from "vitest";
import { criarFonteDoServidor, pedidoParaOServidor } from "../fonte/servidor";
import type { PedidoDoTotem } from "../fonte/tipos";

/**
 * A fonte REAL e a mesa do Comer aqui (H90 a H97): a rota das mesas e a validação no servidor entram com o PR do banco (H94).
 * Até lá a fonte real diz que não há onde escolher (o totem não pergunta) e não manda lugar nenhum ao servidor.
 */
const pedido: PedidoDoTotem = { modo: "aqui", nome: "", talheres: false, mesa: 7, itens: [{ produtoId: 1, quantidade: 1, opcoes: [], sem: [], observacao: "" }] };

describe("fonte real: mesa e bancada ainda não vão ao servidor (H94)", () => {
  it("sem lugares na unidade: o Comer aqui não pergunta", async () => {
    const f = criarFonteDoServidor({ buscar: async () => new Response("{}", { status: 500 }) });
    expect(await f.mesasDaUnidade()).toEqual({ mesas: [], bancada: false });
  });

  it("o pedido mandado ao servidor não leva mesa nem bancada", () => {
    expect(pedidoParaOServidor(pedido)).not.toHaveProperty("mesa");
    expect(pedidoParaOServidor({ ...pedido, mesa: "bancada" })).not.toHaveProperty("mesa");
  });

  it("o pago da fonte real vem sem mesa", async () => {
    const pago = { estado: "pago", senha: "047", previsao: null, pagoEm: "2026-12-26T19:30:00-03:00" };
    const f = criarFonteDoServidor({ buscar: async () => new Response(JSON.stringify(pago), { status: 200 }) });
    expect(await f.situacaoDoPagamento("1")).toMatchObject({ estado: "pago", senha: "047", mesa: null });
  });
});
