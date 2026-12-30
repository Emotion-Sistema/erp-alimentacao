/**
 * O que a tela Contas a pagar (E30 PR 5, decisão 0079) usa do domínio, contra PostgreSQL real e só com dados fictícios:
 * - as visões da agenda (D27), pela regra pura `naVisaoDaContaAPagar`;
 * - na lista, o que falta pagar e o próximo vencimento (a primeira parcela que falta pagar);
 * - no detalhe, `podeEstornar` em cada pagamento: quem registrou, os sócios e o programador (D23); o administrador, não.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  faltaNaVisao,
  naVisaoDaContaAPagar,
  parcelasDaVisao,
  vencimentoDoMesSeguinte,
  type VisaoDasContasAPagar,
} from "../src/financeiro-contas-a-pagar-comum";
import {
  aprovarContaAPagar,
  estornarPagamentoDaConta,
  lancarContaAPagar,
  listarContasAPagar,
  mudarContaAPagar,
  pagarContaAPagar,
  salvarContaFinanceira,
  verContaAPagar,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

describe("as visões da agenda (D27, por parcela em aberto: revisão do PR 748, B2)", () => {
  const hoje = "2027-03-10";
  const p = (numero: number, vencimento: string, faltaCentavos: number) => ({
    numero,
    vencimento,
    faltaCentavos,
  });
  const todas: VisaoDasContasAPagar[] = [
    "a_pagar",
    "atrasadas",
    "hoje",
    "semana",
    "a_aprovar",
    "pagas",
    "canceladas",
  ];
  const visoes = (c: Parameters<typeof naVisaoDaContaAPagar>[0]) =>
    todas.filter((v) => naVisaoDaContaAPagar(c, v, hoje));
  it("uma conta em cada visão em que tiver parcela; o número de cada visão soma só as parcelas dela (o cenário do revisor)", () => {
    // Três parcelas: ontem, hoje e daqui a 20 dias.
    const c = {
      situacao: "aprovada" as const,
      emAberto: [
        p(1, "2027-03-09", 100),
        p(2, "2027-03-10", 200),
        p(3, "2027-03-30", 400),
      ],
    };
    expect(visoes(c)).toEqual(["a_pagar", "atrasadas", "hoje", "semana"]);
    expect(
      Object.fromEntries(todas.map((v) => [v, faltaNaVisao(c, v, hoje)])),
    ).toEqual({
      a_pagar: 700,
      atrasadas: 100,
      hoje: 200,
      semana: 200,
      a_aprovar: 0,
      pagas: 0,
      canceladas: 0,
    });
    expect(parcelasDaVisao(c, "atrasadas", hoje).map((x) => x.numero)).toEqual([
      1,
    ]);
  });
  it("as bordas: daqui a 6 dias está na semana, daqui a 7 não; a aprovar soma as abertas dela; paga e cancelada sem parcela", () => {
    expect(
      visoes({ situacao: "paga_em_parte", emAberto: [p(1, "2027-03-16", 10)] }),
    ).toEqual(["a_pagar", "semana"]);
    expect(
      visoes({ situacao: "aprovada", emAberto: [p(1, "2027-03-17", 10)] }),
    ).toEqual(["a_pagar"]);
    const aAprovar = {
      situacao: "a_aprovar" as const,
      emAberto: [p(1, "2027-03-10", 10), p(2, "2027-04-10", 20)],
    };
    expect(visoes(aAprovar)).toEqual([
      "a_pagar",
      "hoje",
      "semana",
      "a_aprovar",
    ]);
    expect(faltaNaVisao(aAprovar, "a_aprovar", hoje)).toBe(30);
    expect(visoes({ situacao: "paga", emAberto: [] })).toEqual(["pagas"]);
    expect(
      visoes({ situacao: "cancelada", emAberto: [p(1, "2027-03-01", 10)] }),
    ).toEqual(["canceladas"]);
  });
});

describe("mais uma parcela (D30; revisão do PR 748, L1)", () => {
  it("o mesmo dia no mês seguinte; o último dia quando o dia não existe; a virada do ano", () => {
    expect(vencimentoDoMesSeguinte("2027-01-15")).toBe("2027-02-15");
    expect(vencimentoDoMesSeguinte("2027-01-31")).toBe("2027-02-28");
    expect(vencimentoDoMesSeguinte("2028-01-31")).toBe("2028-02-29");
    expect(vencimentoDoMesSeguinte("2027-03-31")).toBe("2027-04-30");
    expect(vencimentoDoMesSeguinte("2027-12-31")).toBe("2028-01-31");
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
const chave = () =>
  `teste-tela-cp-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  investidor = await atorDoCargo(db, "dono");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  programador = await atorDoCargo(db, "programador");
  hoje = (
    await sql<{
      d: string;
    }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${socio.unidadeId}`.execute(
      db,
    )
  ).rows[0]!.d;
  energia = (await verPlanoDeContas(db, socio)).grupos
    .flatMap((g) => g.categorias)
    .find((c) => c.chave === "ocupacao.energia")!.id;
  const nome = `Banco tela ${sufixo}`;
  banco = (
    await salvarContaFinanceira(db, adm, { tipo: "banco", nome })
  ).contas.find((c) => c.nome === nome)!.id;
});
afterAll(async () => {
  await db.destroy();
});

describe("o que a tela lê", () => {
  it(
    "a lista traz o que falta pagar e o vencimento da primeira parcela que falta",
    { timeout: 60_000 },
    async () => {
      const depois = new Date(Date.parse(`${hoje}T00:00:00Z`) + 30 * 86_400_000)
        .toISOString()
        .slice(0, 10);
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
      const naLista = async () =>
        (
          await listarContasAPagar(db, financeiro, { limite: "500" })
        ).contas.find((x) => x.id === c.id)!;
      expect(await naLista()).toMatchObject({
        faltaCentavos: 15_000,
        proximoVencimento: hoje,
      });
      await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
      await pagarContaAPagar(db, financeiro, {
        chave: chave(),
        id: c.id,
        versao: 1,
        parcela: 1,
        contaFinanceiraId: banco,
        dia: hoje,
        valorCentavos: 4_000,
      });
      expect(await naLista()).toMatchObject({
        faltaCentavos: 11_000,
        proximoVencimento: hoje,
        situacao: "paga_em_parte",
      });
      await pagarContaAPagar(db, financeiro, {
        chave: chave(),
        id: c.id,
        versao: 1,
        parcela: 1,
        contaFinanceiraId: banco,
        dia: hoje,
        valorCentavos: 6_000,
      });
      expect(await naLista()).toMatchObject({
        faltaCentavos: 5_000,
        proximoVencimento: depois,
      });
      await pagarContaAPagar(db, financeiro, {
        chave: chave(),
        id: c.id,
        versao: 1,
        parcela: 2,
        contaFinanceiraId: banco,
        dia: hoje,
        valorCentavos: 5_000,
      });
      expect(await naLista()).toMatchObject({
        faltaCentavos: 0,
        proximoVencimento: null,
        situacao: "paga",
      });
    },
  );

  it(
    "a lista traz as parcelas em aberto, sem o pago (B2)",
    { timeout: 60_000 },
    async () => {
      const c = await lancarContaAPagar(db, financeiro, {
        chave: chave(),
        categoriaId: energia,
        descricao: `Três parcelas ${sufixo}`,
        competencia: hoje.slice(0, 7),
        parcelas: [
          { vencimento: hoje, valorCentavos: 1_000 },
          { vencimento: hoje, valorCentavos: 2_000 },
          { vencimento: hoje, valorCentavos: 3_000 },
        ],
      });
      await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
      await pagarContaAPagar(db, financeiro, {
        chave: chave(),
        id: c.id,
        versao: 1,
        parcela: 1,
        contaFinanceiraId: banco,
        dia: hoje,
        valorCentavos: 1_000,
      });
      await pagarContaAPagar(db, financeiro, {
        chave: chave(),
        id: c.id,
        versao: 1,
        parcela: 2,
        contaFinanceiraId: banco,
        dia: hoje,
        valorCentavos: 500,
      });
      const naLista = (
        await listarContasAPagar(db, financeiro, { limite: "500" })
      ).contas.find((x) => x.id === c.id)!;
      expect(naLista.emAberto).toEqual([
        { numero: 2, vencimento: hoje, faltaCentavos: 1_500 },
        { numero: 3, vencimento: hoje, faltaCentavos: 3_000 },
      ]);
    },
  );

  it(
    "em aberto, com mais contas que o limite: ficam as MAIS ANTIGAS (as mais atrasadas) e a lista diz que há mais (L2)",
    { timeout: 60_000 },
    async () => {
      // A mais antiga em aberto do banco todo (de qualquer arquivo) vem primeiro; a desta conta, de 400 dias atrás, é a mais antiga.
      const antiga = new Date(
        Date.parse(`${hoje}T00:00:00Z`) - 400 * 86_400_000,
      )
        .toISOString()
        .slice(0, 10);
      const velha = await lancarContaAPagar(db, financeiro, {
        chave: chave(),
        categoriaId: energia,
        descricao: `Bem atrasada ${sufixo}`,
        competencia: hoje.slice(0, 7),
        parcelas: [{ vencimento: antiga, valorCentavos: 100 }],
      });
      await lancarContaAPagar(db, financeiro, {
        chave: chave(),
        categoriaId: energia,
        descricao: `Nova ${sufixo}`,
        competencia: hoje.slice(0, 7),
        parcelas: [{ vencimento: hoje, valorCentavos: 100 }],
      });
      const r = await listarContasAPagar(db, financeiro, {
        situacao: "em_aberto",
        limite: "1",
      });
      expect(r.contas.map((x) => x.id)).toEqual([velha.id]);
      expect(r.maisContas).toBe(true);
      expect(
        (
          await listarContasAPagar(db, financeiro, {
            situacao: "em_aberto",
            limite: "500",
          })
        ).maisContas,
      ).toBe(false);
    },
  );

  it(
    "podeEstornar: quem registrou, os sócios e o programador; o administrador, não; o estornado, ninguém",
    { timeout: 60_000 },
    async () => {
      const c = await lancarContaAPagar(db, financeiro, {
        chave: chave(),
        categoriaId: energia,
        descricao: `Estornar ${sufixo}`,
        competencia: hoje.slice(0, 7),
        parcelas: [{ vencimento: hoje, valorCentavos: 10_000 }],
      });
      await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
      const baixaId = (
        await pagarContaAPagar(db, financeiro, {
          chave: chave(),
          id: c.id,
          versao: 1,
          parcela: 1,
          contaFinanceiraId: banco,
          dia: hoje,
          valorCentavos: 10_000,
        })
      ).baixas[0]!.id;
      const pode = async (a: Ator) =>
        (await verContaAPagar(db, a, { id: c.id })).baixas.find(
          (b) => b.id === baixaId,
        )!.podeEstornar;
      expect({
        financeiro: await pode(financeiro),
        socio: await pode(socio),
        investidor: await pode(investidor),
        programador: await pode(programador),
        adm: await pode(adm),
      }).toEqual({
        financeiro: true,
        socio: true,
        investidor: true,
        programador: true,
        adm: false,
      });
      await estornarPagamentoDaConta(db, financeiro, {
        baixaId,
        motivo: "Errado",
      });
      expect(await pode(financeiro)).toBe(false);
      expect(await pode(socio)).toBe(false);
    },
  );

  it("o 409 traz o código (revisão do PR 748, L1): ja_gravado na mesma chave com outros dados; versao_mudou na conta que mudou", { timeout: 60_000 }, async () => {
    const c = await lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: energia, descricao: `Códigos ${sufixo}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 10_000 }] });
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
    // A conta mudou enquanto a pessoa olhava (zero pagamentos): versao_mudou, nada gravado.
    await mudarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, motivo: "Valor certo", categoriaId: energia, descricao: `Códigos ${sufixo}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 9_000 }] });
    const velha = await erroDe(pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 1_000 }));
    expect([velha.codigo, velha.dados]).toEqual(["conflito", { codigo: "versao_mudou" }]);
    expect((await verContaAPagar(db, financeiro, { id: c.id })).baixas).toHaveLength(0);
    // A mesma chave com outros dados: ja_gravado.
    await aprovarContaAPagar(db, socio, { id: c.id, versao: 2 });
    const k = chave();
    await pagarContaAPagar(db, financeiro, { chave: k, id: c.id, versao: 2, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 1_000 });
    const outra = await erroDe(pagarContaAPagar(db, financeiro, { chave: k, id: c.id, versao: 2, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 2_000 }));
    expect([outra.codigo, outra.dados]).toEqual(["conflito", { codigo: "ja_gravado" }]);
    const lancada = chave();
    await lancarContaAPagar(db, financeiro, { chave: lancada, categoriaId: energia, descricao: `Lançada ${sufixo}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 100 }] });
    const outraConta = await erroDe(lancarContaAPagar(db, financeiro, { chave: lancada, categoriaId: energia, descricao: `Outra ${sufixo}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 100 }] }));
    expect([outraConta.codigo, outraConta.dados]).toEqual(["conflito", { codigo: "ja_gravado" }]);
  });
});
