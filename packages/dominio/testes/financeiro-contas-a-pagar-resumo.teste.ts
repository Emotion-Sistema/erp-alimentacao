/**
 * O resumo do dia das contas a pagar (E30; decisão 0079, D86 a D89; resposta do responsável de 31/12/2026: "Um aviso para cada
 * e um aviso com resumo."; migração 0230), contra PostgreSQL real, com o worker e a gestão nos papéis de verdade (`erp_worker` e
 * `erp_app`) e só dados fictícios. Cada caso num banco só dele: o resumo conta TODAS as contas da loja, e as dos outros
 * arquivos (e dos outros casos) mudariam as contas.
 * Cobre: quantas atrasadas, quantas vencem hoje e o total que falta (a versão que vale, sem o pago, sem a cancelada, sem a paga
 * pelo sócio; a conta com atrasada e de hoje conta uma vez); sem nenhuma, não sai; um por loja por dia (de novo: nada; mais
 * tarde no dia, quando aparece a primeira: sai); o texto sem fornecedor, sem categoria e sem nada que leve a lançar em dobro; quem
 * recebe (D33) e o destino; dois workers ao mesmo tempo; a virada do dia no fuso da loja; o sistema resolve sozinho quando não
 * resta nenhuma (e o estorno faz voltar) e no fim do dia.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { aparenciaDoAviso, destinoDoAviso } from "../src/central-de-alertas-comum";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import {
  aprovarContaAPagar,
  avisarVencimentosDasContasAPagar,
  cancelarContaAPagar,
  CARGOS_DO_AVISO_DE_VENCIMENTO,
  centralDeAlertas,
  estornarPagamentoDaConta,
  lancarContaAPagar,
  lancarMovimentoDoSocio,
  mudarContaAPagar,
  pagarContaAPagar,
  salvarContaFinanceira,
  TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, bancoDoPapel } from "./apoio";

let compartilhado: Banco;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const chave = () => `teste-resumo-cp-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;

beforeAll(() => {
  compartilhado = bancoDeTeste();
});
afterAll(async () => {
  await compartilhado.destroy();
});

/** Um banco só do caso, com o worker (dois) e a gestão nos papéis de verdade, os cargos, a categoria e o banco. */
async function cena(rotulo: string) {
  const iso = await abrirBancoSoDoTeste(compartilhado, rotulo);
  const db = iso.isolado;
  const worker = await bancoDoPapel(db, "erp_worker", iso.url);
  const outroWorker = await bancoDoPapel(db, "erp_worker", iso.url);
  const app = await bancoDoPapel(db, "erp_app", iso.url);
  const socio = await atorDoCargo(db, "gerente_geral");
  const adm = await atorDoCargo(db, "administrador");
  const financeiro = await atorDoCargo(db, "financeiro");
  const dono = await atorDoCargo(db, "dono");
  const gerente = await atorDoCargo(db, "gerente");
  const unidade = socio.unidadeId!;
  const { fuso, hoje } = (await sql<{ fuso: string; hoje: string }>`SELECT fuso_horario AS fuso, to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS hoje FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!;
  const energia = (await verPlanoDeContas(app, socio)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const nome = `Banco resumo ${sufixo}`;
  const banco = (await salvarContaFinanceira(app, adm, { tipo: "banco", nome })).contas.find((c) => c.nome === nome)!.id;
  const dia = (d: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
  /** Uma conta lançada pela gestão (aprovada por um sócio, salvo `aprovar` falso). */
  const conta = async (parcelas: { vencimento: string; valorCentavos: number }[], aprovar = true, descricao = `Resumo ${sufixo} ${++n}`) => {
    const c = await lancarContaAPagar(app, financeiro, { chave: chave(), categoriaId: energia, descricao, competencia: hoje.slice(0, 7), parcelas });
    if (aprovar) await aprovarContaAPagar(app, socio, { id: c.id, versao: 1 });
    return c;
  };
  const pagar = (contaId: number, valorCentavos: number, parcela = 1) =>
    pagarContaAPagar(app, financeiro, { chave: chave(), id: contaId, versao: 1, parcela, contaFinanceiraId: banco, dia: hoje, valorCentavos });
  const resumos = async () =>
    (
      await sql<{ dia: string; atrasadas: number; hoje: number; falta: string; texto: string; para: string[]; prioridade: string; expira: string; dados: Record<string, unknown>; resolvido: Date | null }>`
        SELECT to_char(r.dia, 'YYYY-MM-DD') AS dia, r.atrasadas, r.vencem_hoje AS hoje, r.falta_centavos::text AS falta, a.texto, a.para_cargos AS para, a.prioridade,
          to_char(a.expira_em AT TIME ZONE ${fuso}, 'YYYY-MM-DD HH24:MI') AS expira, a.dados, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido
        FROM fin_conta_pagar_resumo r JOIN aviso a ON a.id = r.aviso_id WHERE r.unidade_id = ${unidade} ORDER BY r.dia`.execute(db)
    ).rows;
  /** O instante de uma hora local da loja. */
  const instante = async (local: string) => new Date((await sql<{ t: string }>`SELECT to_char((${local}::timestamp AT TIME ZONE ${fuso}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS t`.execute(db)).rows[0]!.t);
  const fechar = async () => {
    await Promise.all([worker.destroy(), outroWorker.destroy(), app.destroy()]);
    await iso.fechar();
  };
  return { db, worker, outroWorker, app, socio, financeiro, dono, gerente, unidade, hoje, energia, banco, dia, conta, pagar, resumos, instante, fechar };
}
type Cena = Awaited<ReturnType<typeof cena>>;
async function comCena(rotulo: string, fn: (c: Cena) => Promise<void>) {
  const c = await cena(rotulo);
  try {
    await fn(c);
  } finally {
    await c.fechar();
  }
}
/** O texto sem a hora do começo ("Às 00:20: "), que confere à parte (revisão do PR 786, L1). */
const semAHora = (texto: string) => {
  expect(texto).toMatch(/^Às \d{2}:\d{2}: /);
  return texto.replace(/^Às \d{2}:\d{2}: /, "");
};
const FIM = "Cada conta tem o seu aviso. Veja os valores atualizados em Contas a pagar.";

describe("resumo do dia das contas a pagar (0230)", () => {
  it("conta as atrasadas, as de hoje e o que falta; sem nenhuma, não sai; um por loja por dia", { timeout: 180_000 }, async () => {
    await comCena("resumoconta", async (c) => {
      // Só a que vence amanhã: o aviso dela sai, o resumo não.
      await c.conta([{ vencimento: c.dia(1), valorCentavos: 12_345 }]);
      expect((await avisarVencimentosDasContasAPagar(c.worker)).resumos).toBe(0);
      expect(await c.resumos()).toEqual([]);

      // Atrasada, paga em parte: falta 3.500.
      const a = await c.conta([{ vencimento: c.dia(-3), valorCentavos: 5_000 }], true, "Energia da loja de cima");
      await c.pagar(a.id, 1_500);
      // Atrasada e ainda a aprovar: conta igual.
      await c.conta([{ vencimento: c.dia(-1), valorCentavos: 2_000 }], false);
      // Vence hoje.
      await c.conta([{ vencimento: c.hoje, valorCentavos: 1_000 }]);
      // Uma atrasada e outra de hoje na mesma conta: conta UMA vez, como atrasada; o total leva as duas; a futura não entra.
      await c.conta([
        { vencimento: c.dia(-2), valorCentavos: 1_000 },
        { vencimento: c.hoje, valorCentavos: 2_500 },
        { vencimento: c.dia(10), valorCentavos: 9_999 },
      ]);
      // Não contam: a paga, a cancelada, a paga pelo sócio (aporte em vigor, D58).
      const paga = await c.conta([{ vencimento: c.dia(-1), valorCentavos: 700 }]);
      await c.pagar(paga.id, 700);
      const cancelada = await c.conta([{ vencimento: c.dia(-1), valorCentavos: 800 }], false);
      await cancelarContaAPagar(c.app, c.financeiro, { id: cancelada.id, motivo: "Lançada em dobro" });
      const doSocio = await c.conta([{ vencimento: c.hoje, valorCentavos: 9_000 }]);
      await lancarMovimentoDoSocio(c.app, c.dono, {
        chave: chave(),
        socioId: c.dono.usuarioId,
        tipo: "aporte",
        valorCentavos: 9_000,
        dia: c.hoje,
        contaFinanceiraId: null,
        contaPagarId: doSocio.id,
        descricao: "Conta paga pelo sócio investidor",
      });

      // Mais tarde no mesmo dia, com a primeira atrasada: o resumo sai (ainda não tinha saído hoje).
      const r = await avisarVencimentosDasContasAPagar(c.worker);
      expect(r.resumos).toBe(1);
      const [s] = await c.resumos();
      expect(s).toMatchObject({ dia: c.hoje, atrasadas: 3, hoje: 1, falta: "10000", prioridade: "urgente", resolvido: null });
      expect(semAHora(s!.texto)).toBe(`3 contas atrasadas e 1 vence hoje, falta pagar R$ 100,00. ${FIM}`);
      // Sem fornecedor, categoria ou descrição; nada que mande lançar (o resumo não é uma conta).
      expect(s!.texto).not.toMatch(/Energia|loja de cima|lance|lançar/i);
      expect(s!.dados).toEqual({ dia: c.hoje, atrasadas: 3, vencemHoje: 1, faltaCentavos: 10_000 });
      expect([...s!.para].sort()).toEqual([...CARGOS_DO_AVISO_DE_VENCIMENTO].sort());
      // Vale até o fim do dia da loja (a meia-noite seguinte, no fuso dela).
      expect(s!.expira).toBe(`${c.dia(1)} 00:00`);

      // De novo no mesmo dia: nada novo (nem com uma conta atrasada a mais).
      await c.conta([{ vencimento: c.dia(-5), valorCentavos: 4_000 }]);
      expect((await avisarVencimentosDasContasAPagar(c.worker)).resumos).toBe(0);
      expect(await c.resumos()).toHaveLength(1);

      // Quem vê: o financeiro, com o título e o botão para Contas a pagar; o gerente que não é sócio, não.
      const doResumo = async (quem: Ator) => (await centralDeAlertas(c.app, quem)).cartoes.filter((x) => x.tipo === TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR);
      expect(await doResumo(c.gerente)).toEqual([]);
      const noFinanceiro = await doResumo(c.financeiro);
      expect(noFinanceiro).toHaveLength(1);
      expect(noFinanceiro[0]).toMatchObject({ titulo: "Resumo das contas a pagar", estado: "aberto", acao: { caminho: "/financeiro/contas-a-pagar" } });
    });
  });

  it("os textos: só atrasadas, só de hoje, no singular", { timeout: 180_000 }, async () => {
    await comCena("resumotexto", async (c) => {
      await c.conta([{ vencimento: c.hoje, valorCentavos: 1_050 }]);
      await avisarVencimentosDasContasAPagar(c.worker);
      expect(semAHora((await c.resumos())[0]!.texto)).toBe(`1 conta vence hoje, falta pagar R$ 10,50. ${FIM}`);
      // No dia seguinte (a mesma conta, já atrasada, e mais uma de hoje que ficou para amanhã):
      await c.conta([{ vencimento: c.dia(-1), valorCentavos: 2_000 }]);
      const amanha = new Date(Date.now() + 86_400_000);
      await avisarVencimentosDasContasAPagar(c.worker, { agora: amanha });
      expect(semAHora((await c.resumos())[1]!.texto)).toBe(`2 contas atrasadas, falta pagar R$ 30,50. ${FIM}`);
      await c.conta([{ vencimento: c.dia(2), valorCentavos: 100 }]);
      await c.conta([{ vencimento: c.dia(2), valorCentavos: 200 }]);
      await avisarVencimentosDasContasAPagar(c.worker, { agora: new Date(Date.now() + 2 * 86_400_000) });
      expect(semAHora((await c.resumos())[2]!.texto)).toBe(`2 contas atrasadas e 2 vencem hoje, falta pagar R$ 33,50. ${FIM}`);
    });
  });

  it("o sistema resolve sozinho quando não resta nenhuma atrasada nem de hoje; o estorno faz voltar", { timeout: 180_000 }, async () => {
    await comCena("resumoresolve", async (c) => {
      const atrasada = await c.conta([{ vencimento: c.dia(-1), valorCentavos: 1_000 }]);
      const deHoje = await c.conta([{ vencimento: c.hoje, valorCentavos: 2_000 }]);
      const mudar = await c.conta([{ vencimento: c.hoje, valorCentavos: 3_000 }]);
      // A que vence amanhã não segura o resumo aberto.
      await c.conta([{ vencimento: c.dia(1), valorCentavos: 4_000 }]);
      await avisarVencimentosDasContasAPagar(c.worker);
      const resolvido = async () => (await c.resumos())[0]!.resolvido;
      expect(await resolvido()).toBeNull();
      await c.pagar(atrasada.id, 1_000);
      expect(await resolvido()).toBeNull();
      // Pagar em parte não resolve.
      await c.pagar(deHoje.id, 500);
      expect(await resolvido()).toBeNull();
      const resto = (await c.pagar(deHoje.id, 1_500)).baixas.find((b) => b.principalCentavos === 1_500)!;
      expect(await resolvido()).toBeNull();
      // Mudada para depois: a última sai; o resumo se resolve.
      await mudarContaAPagar(c.app, c.financeiro, { chave: chave(), id: mudar.id, versao: 1, motivo: "Vence dia 5", categoriaId: c.energia, descricao: "Conta mudada", competencia: c.hoje.slice(0, 7), parcelas: [{ vencimento: c.dia(5), valorCentavos: 3_000 }] });
      expect(await resolvido()).toBeInstanceOf(Date);
      const aberto = async () => (await centralDeAlertas(c.app, c.financeiro)).cartoes.find((x) => x.tipo === TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR)!.estado;
      expect(await aberto()).toBe("resolvido");
      // O estorno faz a conta voltar a ser devida: o resumo volta a ficar em aberto.
      await estornarPagamentoDaConta(c.app, c.financeiro, { baixaId: resto.id, motivo: "Pagou a conta errada" });
      expect(await resolvido()).toBeNull();
      expect(await aberto()).toBe("aberto");
      // E não sai outro resumo hoje.
      expect((await avisarVencimentosDasContasAPagar(c.worker)).resumos).toBe(0);
    });
  });

  it("a virada do dia no fuso da loja, com hora fixa perto da meia-noite; o resumo de um dia que passou está resolvido", { timeout: 180_000 }, async () => {
    await comCena("resumovirada", async (c) => {
      await c.conta([{ vencimento: "2027-03-10", valorCentavos: 1_234 }]);
      // Às 23h59 do dia 9 ela vence amanhã: sem resumo. À 0h01 do dia 10 vence hoje: sai o do dia 10.
      expect((await avisarVencimentosDasContasAPagar(c.worker, { agora: await c.instante("2027-03-09 23:59:00") })).resumos).toBe(0);
      expect((await avisarVencimentosDasContasAPagar(c.worker, { agora: await c.instante("2027-03-10 00:01:00") })).resumos).toBe(1);
      expect((await avisarVencimentosDasContasAPagar(c.worker, { agora: await c.instante("2027-03-10 23:59:00") })).resumos).toBe(0);
      expect((await avisarVencimentosDasContasAPagar(c.worker, { agora: await c.instante("2027-03-11 00:01:00") })).resumos).toBe(1);
      // A hora em que saiu, no fuso da loja (L1).
      expect((await c.resumos()).map((r) => r.texto)).toEqual([
        `Às 00:01: 1 conta vence hoje, falta pagar R$ 12,34. ${FIM}`,
        `Às 00:01: 1 conta atrasada, falta pagar R$ 12,34. ${FIM}`,
      ]);
      expect((await c.resumos()).map((r) => [r.dia, r.atrasadas, r.hoje, r.expira])).toEqual([
        ["2027-03-10", 0, 1, "2027-03-11 00:00"],
        ["2027-03-11", 1, 0, "2027-03-12 00:00"],
      ]);
      // Um dia que já passou: o resumo de ontem (com a conta ainda atrasada) está resolvido pelo sistema, no fim daquele dia.
      await c.conta([{ vencimento: c.dia(-3), valorCentavos: 500 }]);
      expect((await avisarVencimentosDasContasAPagar(c.worker, { agora: new Date(Date.now() - 86_400_000) })).resumos).toBe(1);
      const ontem = (await c.resumos()).find((r) => r.dia === c.dia(-1))!;
      expect(ontem).toMatchObject({ atrasadas: 1, hoje: 0 });
      const fim = (await sql<{ fim: Date }>`SELECT (${c.hoje}::date::timestamp AT TIME ZONE fuso_horario) AS fim FROM unidade WHERE id = ${c.unidade}`.execute(c.db)).rows[0]!.fim;
      expect(ontem.resolvido?.toISOString()).toBe(fim.toISOString());
    });
  });

  it("dois workers ao mesmo tempo: um resumo só", { timeout: 180_000 }, async () => {
    await comCena("resumocorrida", async (c) => {
      await c.conta([{ vencimento: c.dia(-1), valorCentavos: 1_000 }]);
      await c.conta([{ vencimento: c.hoje, valorCentavos: 1_000 }]);
      const voltas = await Promise.all([c.worker, c.outroWorker, c.worker, c.outroWorker].map((w) => avisarVencimentosDasContasAPagar(w)));
      expect(voltas.reduce((s, v) => s + v.resumos, 0)).toBe(1);
      expect(await c.resumos()).toHaveLength(1);
      const avisos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = ${TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR}`.execute(c.db)).rows[0]!.n;
      expect(avisos).toBe(1);
      // A marca não muda nem se apaga (quem grava o quê está no teste da migração 0230).
      await expect(sql`UPDATE fin_conta_pagar_resumo SET atrasadas = atrasadas`.execute(c.db)).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(sql`DELETE FROM fin_conta_pagar_resumo`.execute(c.db)).rejects.toThrow(/não pode ser alterado nem apagado/);
    });
  });

  it("no catálogo da central: título, ícone e o destino que exige financeiro.ver", () => {
    expect(aparenciaDoAviso(TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR, "alerta")).toEqual({ icone: "dinheiro", titulo: "Resumo das contas a pagar" });
    expect(destinoDoAviso("financeiro", TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR, "alerta", {}).destino?.caminho).toBe("/financeiro/contas-a-pagar");
    expect(destinoDoAviso("gerente", TIPO_DO_RESUMO_DAS_CONTAS_A_PAGAR, "alerta", {}).visivel).toBe(false);
  });
});
