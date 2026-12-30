/**
 * O que a tela Contas a pagar (E30 PR 5, decisão 0079) usa do domínio, contra PostgreSQL real e só com dados fictícios:
 * - as visões da agenda (D27), pela regra pura `naVisaoDaContaAPagar`;
 * - na lista, o que falta pagar e o próximo vencimento (a primeira parcela que falta pagar);
 * - no detalhe, `podeEstornar` em cada pagamento: quem registrou, os sócios e o programador (D23); o administrador, não.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { naVisaoDaContaAPagar, type VisaoDasContasAPagar } from "../src/financeiro-contas-a-pagar-comum";
import {
  aprovarContaAPagar,
  estornarPagamentoDaConta,
  lancarContaAPagar,
  listarContasAPagar,
  pagarContaAPagar,
  salvarContaFinanceira,
  verContaAPagar,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

describe("as visões da agenda (D27)", () => {
  const hoje = "2027-03-10";
  const casos: [string, Parameters<typeof naVisaoDaContaAPagar>[0], VisaoDasContasAPagar[]][] = [
    ["atrasada aprovada", { situacao: "aprovada", proximoVencimento: "2027-03-09" }, ["a_pagar", "atrasadas"]],
    ["vence hoje, a aprovar", { situacao: "a_aprovar", proximoVencimento: "2027-03-10" }, ["a_pagar", "hoje", "semana", "a_aprovar"]],
    ["daqui a 6 dias, paga em parte", { situacao: "paga_em_parte", proximoVencimento: "2027-03-16" }, ["a_pagar", "semana"]],
    ["daqui a 7 dias", { situacao: "aprovada", proximoVencimento: "2027-03-17" }, ["a_pagar"]],
    ["paga", { situacao: "paga", proximoVencimento: null }, ["pagas"]],
    ["cancelada", { situacao: "cancelada", proximoVencimento: null }, ["canceladas"]],
  ];
  const todas: VisaoDasContasAPagar[] = ["a_pagar", "atrasadas", "hoje", "semana", "a_aprovar", "pagas", "canceladas"];
  for (const [nome, conta, esperadas] of casos)
    it(nome, () => {
      expect(todas.filter((v) => naVisaoDaContaAPagar(conta, v, hoje))).toEqual(esperadas);
    });
});

let db: Banco;
let socio: Ator;
let investidor: Ator;
let adm: Ator;
let financeiro: Ator;
let programador: Ator;
let hoje: string;
let energia: number;
let banco: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const chave = () => `teste-tela-cp-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  investidor = await atorDoCargo(db, "dono");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  programador = await atorDoCargo(db, "programador");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.d;
  energia = (await verPlanoDeContas(db, socio)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const nome = `Banco tela ${sufixo}`;
  banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome })).contas.find((c) => c.nome === nome)!.id;
});
afterAll(async () => {
  await db.destroy();
});

describe("o que a tela lê", () => {
  it("a lista traz o que falta pagar e o vencimento da primeira parcela que falta", { timeout: 60_000 }, async () => {
    const depois = new Date(Date.parse(`${hoje}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
    const c = await lancarContaAPagar(db, financeiro, {
      chave: chave(),
      categoriaId: energia,
      descricao: `Duas parcelas ${sufixo}`,
      competencia: hoje.slice(0, 7),
      parcelas: [
        { vencimento: hoje, valorCentavos: 10_000 },
        { vencimento: depois, valorCentavos: 5_000 },
      ],
    });
    const naLista = async () => (await listarContasAPagar(db, financeiro, { limite: "500" })).contas.find((x) => x.id === c.id)!;
    expect(await naLista()).toMatchObject({ faltaCentavos: 15_000, proximoVencimento: hoje });
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    await pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 4_000 });
    expect(await naLista()).toMatchObject({ faltaCentavos: 11_000, proximoVencimento: hoje, situacao: "paga_em_parte" });
    await pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 6_000 });
    expect(await naLista()).toMatchObject({ faltaCentavos: 5_000, proximoVencimento: depois });
    await pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 2, contaFinanceiraId: banco, dia: hoje, valorCentavos: 5_000 });
    expect(await naLista()).toMatchObject({ faltaCentavos: 0, proximoVencimento: null, situacao: "paga" });
  });

  it("podeEstornar: quem registrou, os sócios e o programador; o administrador, não; o estornado, ninguém", { timeout: 60_000 }, async () => {
    const c = await lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: energia, descricao: `Estornar ${sufixo}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 10_000 }] });
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    const baixaId = (await pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 10_000 })).baixas[0]!.id;
    const pode = async (a: Ator) => (await verContaAPagar(db, a, { id: c.id })).baixas.find((b) => b.id === baixaId)!.podeEstornar;
    expect({ financeiro: await pode(financeiro), socio: await pode(socio), investidor: await pode(investidor), programador: await pode(programador), adm: await pode(adm) }).toEqual({
      financeiro: true,
      socio: true,
      investidor: true,
      programador: true,
      adm: false,
    });
    await estornarPagamentoDaConta(db, financeiro, { baixaId, motivo: "Errado" });
    expect(await pode(financeiro)).toBe(false);
    expect(await pode(socio)).toBe(false);
  });
});
