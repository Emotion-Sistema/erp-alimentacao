import { describe, expect, it } from "vitest";
import { fimAntigo } from "../fonte/retomada";
import { portaDoPagar, type CobrancaGuardada, type Decisao } from "../fonte/porta-do-pagar";

/** A regra única que impede duas cobranças (defeito 11 da faxina), em todas as combinações. */
const SITUACOES: CobrancaGuardada[] = ["nenhuma", "aguardando", "na_maquininha", "pago", "devolvido", "vencido", "cancelado", "sem_resposta"];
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
    ["paga há muito tempo", { situacao: "pago", antiga: true }, "avisar"],
    ["devolvida", { situacao: "devolvido" }, "mostrar_o_fim"],
    ["devolvida há muito tempo", { situacao: "devolvido", antiga: true }, "avisar"],
    ["sem resposta", { situacao: "sem_resposta" }, "nao_gerar"],
    // T5-2c (H297): o cartão na maquininha nunca é cancelado pela porta; o Pix e a outra cobrança ficam bloqueados.
    ["no cartão, deste mesmo pedido (a mesma chave)", { situacao: "na_maquininha", doMesmoPedido: true }, "gerar"],
    ["no cartão, de antes", { situacao: "na_maquininha" }, "bloquear"],
    ["no cartão, de antes, depois de tentar cancelar", { situacao: "na_maquininha", jaTentouCancelar: true }, "bloquear"],
  ])("%s", (_nome, c, decisao) => {
    expect(portaDoPagar({ doMesmoPedido: false, jaTentouCancelar: false, antiga: false, ...c })).toBe(decisao);
  });

  it("em nenhuma combinação gera com o fim desconhecido, nem com o fim que ninguém viu", () => {
    expect(COMBINACOES).toHaveLength(64);
    for (const c of COMBINACOES) {
      const gera = portaDoPagar(c) === "gerar";
      if (c.situacao === "sem_resposta") expect(gera, JSON.stringify(c)).toBe(false);
      if (c.situacao === "aguardando" && !c.doMesmoPedido) expect(gera, JSON.stringify(c)).toBe(false);
      // O cartão na maquininha de outro pedido: nem gera nem cancela (quem está ali pode estar pagando nela).
      if (c.situacao === "na_maquininha" && !c.doMesmoPedido) expect(portaDoPagar(c), JSON.stringify(c)).toBe("bloquear");
      if (c.situacao === "pago" || c.situacao === "devolvido") expect(gera, JSON.stringify(c)).toBe(false);
    }
  });
});

/** A idade do fim só usa horas do servidor: o relógio do aparelho nem entra na conta. */
describe("o fim é antigo?", () => {
  const as = (hhmm: string) => `2026-12-28T${hhmm}:00.000Z`;
  it.each([
    ["pago agora", { venceEm: as("12:15") }, { agora: as("12:01"), pagoEm: as("12:00") }, false],
    ["pago há 30 min", { venceEm: as("12:15") }, { agora: as("12:30"), pagoEm: as("12:00") }, false],
    ["pago há 31 min", { venceEm: as("12:15") }, { agora: as("12:31"), pagoEm: as("12:00") }, true],
    ["devolvido, 30 min depois de o Pix vencer", { venceEm: as("12:15") }, { agora: as("12:45") }, false],
    ["devolvido, 31 min depois de o Pix vencer", { venceEm: as("12:15") }, { agora: as("12:46") }, true],
    ["sem a hora do servidor, na dúvida não é", { venceEm: as("12:15") }, { pagoEm: as("01:00") }, false],
    ["devolvido sem saber quando o Pix vencia, na dúvida não é", { venceEm: null }, { agora: as("23:00") }, false],
  ])("%s", (_nome, g, s, antigo) => {
    expect(fimAntigo(g, s)).toBe(antigo);
  });
});
