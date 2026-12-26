import { describe, expect, it } from "vitest";
import { portaDoPagar, type CobrancaGuardada, type Decisao } from "../fonte/porta-do-pagar";

/** A regra única que impede duas cobranças (defeito 11 da faxina), em todas as combinações. */
const SITUACOES: CobrancaGuardada[] = ["nenhuma", "aguardando", "pago", "devolvido", "vencido", "cancelado", "sem_resposta"];
const COMBINACOES = SITUACOES.flatMap((situacao) =>
  [false, true].flatMap((doMesmoPedido) => [false, true].flatMap((jaTentouCancelar) => [false, true].map((antiga) => ({ situacao, doMesmoPedido, jaTentouCancelar, antiga })))),
);

describe("a porta do Pagar", () => {
  it.each<[string, Partial<Parameters<typeof portaDoPagar>[0]> & { situacao: CobrancaGuardada }, Decisao]>([
    ["nenhuma guardada", { situacao: "nenhuma" }, "gerar"],
    ["venceu", { situacao: "vencido" }, "gerar"],
    ["cancelada", { situacao: "cancelado" }, "gerar"],
    ["aberta, deste mesmo pedido (a mesma chave)", { situacao: "aguardando", doMesmoPedido: true }, "gerar"],
    ["aberta, de antes", { situacao: "aguardando" }, "cancelar"],
    ["aberta e o cancelar não encerrou: paga sem confirmar", { situacao: "aguardando", jaTentouCancelar: true }, "esperar"],
    ["paga", { situacao: "pago" }, "mostrar_o_fim"],
    ["paga, deste mesmo pedido", { situacao: "pago", doMesmoPedido: true }, "mostrar_o_fim"],
    ["paga há muito tempo", { situacao: "pago", antiga: true }, "gerar"],
    ["devolvida", { situacao: "devolvido" }, "mostrar_o_fim"],
    ["devolvida há muito tempo", { situacao: "devolvido", antiga: true }, "gerar"],
    ["sem resposta", { situacao: "sem_resposta" }, "nao_gerar"],
  ])("%s", (_nome, c, decisao) => {
    expect(portaDoPagar({ doMesmoPedido: false, jaTentouCancelar: false, antiga: false, ...c })).toBe(decisao);
  });

  it("em nenhuma combinação gera com o fim desconhecido, nem com o fim que ninguém viu", () => {
    expect(COMBINACOES).toHaveLength(56);
    for (const c of COMBINACOES) {
      const gera = portaDoPagar(c) === "gerar";
      if (c.situacao === "sem_resposta") expect(gera, JSON.stringify(c)).toBe(false);
      if (c.situacao === "aguardando" && !c.doMesmoPedido) expect(gera, JSON.stringify(c)).toBe(false);
      if ((c.situacao === "pago" || c.situacao === "devolvido") && !c.antiga) expect(gera, JSON.stringify(c)).toBe(false);
    }
  });
});
