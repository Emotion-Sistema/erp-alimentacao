/**
 * Aviso de vencimento das contas a pagar (E30 PR 5b, H23, decisão 0079), contra PostgreSQL real e só com dados fictícios:
 * atrasada, vence hoje e vence amanhã avisam (a aprovar também, dizendo que falta a aprovação); depois de amanhã, paga e
 * cancelada, não; um por conta por dia (de novo no mesmo dia: nada; no dia seguinte: de novo); a ordem atrasada, vence hoje,
 * vence amanhã (D35 e D36); o pagamento estornado volta a avisar; dois workers ao mesmo tempo dão um aviso só; os cargos do aviso (D33).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { aparenciaDoAviso, destinoDoAviso } from "../src/central-de-alertas-comum";
import {
  aprovarContaAPagar,
  centralDeAlertas,
  mudarContaAPagar,
  avisarVencimentosDasContasAPagar,
  cancelarContaAPagar,
  CARGOS_DO_AVISO_DE_VENCIMENTO,
  estornarPagamentoDaConta,
  lancarContaAPagar,
  pagarContaAPagar,
  salvarContaFinanceira,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import pg from "pg";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let socio: Ator;
let adm: Ator;
let financeiro: Ator;
let hoje: string;
let energia: number;
let banco: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const chave = () => `teste-aviso-cp-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const dia = (d: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
/** O momento de agora `d` dias depois (o dia da loja muda junto). */
const daqui = (d: number) => new Date(Date.now() + d * 86_400_000);

async function conta(parcelas: { vencimento: string; valorCentavos: number }[], aprovar = true) {
  const c = await lancarContaAPagar(db, financeiro, { chave: chave(), categoriaId: energia, descricao: `Aviso ${sufixo} ${++n}`, competencia: hoje.slice(0, 7), parcelas });
  if (aprovar) await aprovarContaAPagar(db, socio, { id: c.id, versao: 1 });
  return c;
}
const marcas = async (contaId: number) =>
  (await sql<{ dia: string; tipo: string; parcela: number; falta: string; para: string[]; prioridade: string; texto: string }>`
    SELECT to_char(m.dia, 'YYYY-MM-DD') AS dia, m.tipo, m.parcela, m.falta_centavos::text AS falta, a.para_cargos AS para, a.prioridade, a.texto
    FROM fin_conta_pagar_aviso m JOIN aviso a ON a.id = m.aviso_id WHERE m.conta_id = ${contaId} ORDER BY m.dia`.execute(db)).rows;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  socio = await atorDoCargo(db, "gerente_geral");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.d;
  energia = (await verPlanoDeContas(db, socio)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
  const nome = `Banco aviso ${sufixo}`;
  banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome })).contas.find((c) => c.nome === nome)!.id;
});
afterAll(async () => {
  await db.destroy();
});

describe("aviso de vencimento (H23)", () => {
  it("atrasada, vence hoje e vence amanhã avisam; depois de amanhã, paga e cancelada, não; um por conta por dia", { timeout: 90_000 }, async () => {
    const amanha = await conta([{ vencimento: dia(1), valorCentavos: 12_345 }], false);
    const atrasada = await conta([{ vencimento: dia(-2), valorCentavos: 5_000 }]);
    const deHoje = await conta([{ vencimento: hoje, valorCentavos: 1_000 }]);
    const depois = await conta([{ vencimento: dia(2), valorCentavos: 1_000 }]);
    const paga = await conta([{ vencimento: dia(-1), valorCentavos: 2_000 }]);
    await pagarContaAPagar(db, financeiro, { chave: chave(), id: paga.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 2_000 });
    const cancelada = await conta([{ vencimento: dia(-1), valorCentavos: 3_000 }], false);
    await cancelarContaAPagar(db, financeiro, { id: cancelada.id, motivo: "Lançada em dobro" });

    await avisarVencimentosDasContasAPagar(db);
    const [a] = await marcas(amanha.id);
    expect(a).toMatchObject({ dia: hoje, tipo: "vence_amanha", parcela: 1, falta: "12345", prioridade: "normal" });
    expect(a!.texto).toContain("vence amanhã");
    expect(a!.texto).toContain("R$ 123,45");
    expect(a!.texto).toContain("Ainda falta a aprovação de um sócio.");
    expect([...a!.para].sort()).toEqual([...CARGOS_DO_AVISO_DE_VENCIMENTO].sort());
    const [b] = await marcas(atrasada.id);
    expect(b).toMatchObject({ tipo: "atrasada", prioridade: "urgente" });
    expect(b!.texto).not.toContain("aprovação");
    // Vence hoje (D36, decisão do coordenador): avisa, urgente.
    const [h] = await marcas(deHoje.id);
    expect(h).toMatchObject({ tipo: "vence_hoje", prioridade: "urgente" });
    expect(h!.texto).toContain("vence hoje");
    for (const c of [depois, paga, cancelada]) expect(await marcas(c.id), String(c.id)).toEqual([]);

    // De novo no mesmo dia: nada novo.
    await avisarVencimentosDasContasAPagar(db);
    expect(await marcas(amanha.id)).toHaveLength(1);
    expect(await marcas(atrasada.id)).toHaveLength(1);
    // No dia seguinte: a de amanhã vence hoje, a atrasada avisa de novo, a de depois de amanhã vence amanhã.
    await avisarVencimentosDasContasAPagar(db, { agora: daqui(1) });
    expect((await marcas(amanha.id)).map((m) => m.tipo)).toEqual(["vence_amanha", "vence_hoje"]);
    expect((await marcas(atrasada.id)).map((m) => m.dia)).toEqual([hoje, dia(1)]);
    expect((await marcas(depois.id)).map((m) => m.tipo)).toEqual(["vence_amanha"]);
    // E a de hoje, amanhã, já está atrasada.
    expect((await marcas(deHoje.id)).map((m) => m.tipo)).toEqual(["vence_hoje", "atrasada"]);
  });

  it("a ordem: atrasada, vence hoje, vence amanhã; o que falta é sem o pago; o pagamento estornado volta a avisar", { timeout: 90_000 }, async () => {
    const duas = await conta([
      { vencimento: dia(-3), valorCentavos: 4_000 },
      { vencimento: dia(1), valorCentavos: 6_000 },
    ]);
    await pagarContaAPagar(db, financeiro, { chave: chave(), id: duas.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 1_500 });
    await avisarVencimentosDasContasAPagar(db);
    expect(await marcas(duas.id)).toMatchObject([{ tipo: "atrasada", parcela: 1, falta: "2500" }]);
    // Vence hoje antes de vence amanhã.
    const hojeEAmanha = await conta([
      { vencimento: hoje, valorCentavos: 1_000 },
      { vencimento: dia(1), valorCentavos: 2_000 },
    ]);
    await avisarVencimentosDasContasAPagar(db);
    expect(await marcas(hojeEAmanha.id)).toMatchObject([{ tipo: "vence_hoje", parcela: 1, falta: "1000" }]);

    const quitada = await conta([{ vencimento: dia(-1), valorCentavos: 7_000 }]);
    const b = (await pagarContaAPagar(db, financeiro, { chave: chave(), id: quitada.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 7_000 })).baixas[0]!;
    await avisarVencimentosDasContasAPagar(db);
    expect(await marcas(quitada.id)).toEqual([]);
    await estornarPagamentoDaConta(db, financeiro, { baixaId: b.id, motivo: "Conta errada" });
    await avisarVencimentosDasContasAPagar(db);
    expect(await marcas(quitada.id)).toMatchObject([{ tipo: "atrasada", falta: "7000" }]);
  });

  it("dois workers ao mesmo tempo: um aviso só por conta", { timeout: 90_000 }, async () => {
    const contas = await Promise.all([1, 2, 3].map(() => conta([{ vencimento: dia(1), valorCentavos: 1_000 }])));
    await Promise.all([1, 2, 3, 4].map(() => avisarVencimentosDasContasAPagar(db)));
    for (const c of contas) expect(await marcas(c.id), String(c.id)).toHaveLength(1);
    const avisos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo LIKE 'fin.conta_pagar.%' AND (dados->>'contaId')::int = ANY(${contas.map((c) => c.id)}::int[])`.execute(db)).rows[0]!.n;
    expect(avisos).toBe(3);
  });

  it("a marca não muda nem se apaga", { timeout: 60_000 }, async () => {
    const c = await conta([{ vencimento: dia(1), valorCentavos: 1_000 }]);
    await avisarVencimentosDasContasAPagar(db);
    expect(await marcas(c.id)).toHaveLength(1);
    await expect(sql`UPDATE fin_conta_pagar_aviso SET tipo = tipo WHERE conta_id = ${c.id}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM fin_conta_pagar_aviso WHERE conta_id = ${c.id}`.execute(db)).rejects.toThrow();
  });

  it("os cargos que recebem, por extenso (D33): o gerente que não é sócio não vê nada na caixa de avisos (L2)", { timeout: 90_000 }, async () => {
    expect([...CARGOS_DO_AVISO_DE_VENCIMENTO].sort()).toEqual(["administrador", "dono", "financeiro", "gerente_geral", "programador"]);
    const c = await conta([{ vencimento: dia(1), valorCentavos: 4_321 }]);
    await avisarVencimentosDasContasAPagar(db);
    expect([...(await marcas(c.id))[0]!.para].sort()).toEqual(["administrador", "dono", "financeiro", "gerente_geral", "programador"]);
    const doCartao = (ca: Awaited<ReturnType<typeof centralDeAlertas>>) => ca.cartoes.filter((x) => x.tipo.startsWith("fin.conta_pagar.") && x.texto.includes(`R$ 43,21`));
    const gerente = await atorDoCargo(db, "gerente");
    expect(doCartao(await centralDeAlertas(db, gerente))).toEqual([]);
    // O financeiro vê, com o título, o ícone e o botão para as contas a pagar (L3).
    const noFinanceiro = doCartao(await centralDeAlertas(db, financeiro));
    expect(noFinanceiro).toHaveLength(1);
    expect(noFinanceiro[0]).toMatchObject({ titulo: "Conta a pagar vence amanhã", acao: { caminho: "/financeiro/contas-a-pagar" } });
  });

  it("os três tipos no catálogo: título, ícone e o destino que exige financeiro.ver (L3)", () => {
    for (const tipo of ["fin.conta_pagar.atrasada", "fin.conta_pagar.vence_hoje", "fin.conta_pagar.vence_amanha"]) {
      expect(aparenciaDoAviso(tipo, "alerta").titulo, tipo).not.toBe("Aviso");
      expect(destinoDoAviso("financeiro", tipo, "alerta", {}).destino?.caminho, tipo).toBe("/financeiro/contas-a-pagar");
      expect(destinoDoAviso("gerente", tipo, "alerta", {}).visivel, tipo).toBe(false);
    }
  });

  it("o fuso da loja, com hora fixa perto da meia-noite: às 23h59 vence amanhã; à 0h01 vence hoje; vale até o fim do dia (L2, L5)", { timeout: 90_000 }, async () => {
    const fuso = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${socio.unidadeId}`.execute(db)).rows[0]!.f;
    const instante = async (local: string) => new Date((await sql<{ t: string }>`SELECT to_char((${local}::timestamp AT TIME ZONE ${fuso}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS t`.execute(db)).rows[0]!.t);
    const c = await conta([{ vencimento: "2027-03-10", valorCentavos: 1_234 }]);
    await avisarVencimentosDasContasAPagar(db, { agora: await instante("2027-03-09 23:59:00") });
    await avisarVencimentosDasContasAPagar(db, { agora: await instante("2027-03-10 00:01:00") });
    expect((await marcas(c.id)).map((m) => [m.dia, m.tipo])).toEqual([
      ["2027-03-09", "vence_amanha"],
      ["2027-03-10", "vence_hoje"],
    ]);
    // Cada aviso vale até o fim do dia da loja em que saiu (a meia-noite seguinte, no fuso da unidade).
    const expira = (await sql<{ dia: string; expira: string }>`SELECT to_char(m.dia, 'YYYY-MM-DD') AS dia, to_char(a.expira_em AT TIME ZONE ${fuso}, 'YYYY-MM-DD HH24:MI') AS expira
      FROM fin_conta_pagar_aviso m JOIN aviso a ON a.id = m.aviso_id WHERE m.conta_id = ${c.id} ORDER BY m.dia`.execute(db)).rows;
    expect(expira).toEqual([
      { dia: "2027-03-09", expira: "2027-03-10 00:00" },
      { dia: "2027-03-10", expira: "2027-03-11 00:00" },
    ]);
  });

  it("o sistema resolve o aviso sozinho: pagamento da parcela (inteiro ou em parte), conta cancelada ou mudada (L1)", { timeout: 120_000 }, async () => {
    const resolvido = async (contaId: number) =>
      (await sql<{ r: string | null }>`SELECT fin_conta_pagar_aviso_resolvido_em(m.aviso_id)::text AS r FROM fin_conta_pagar_aviso m WHERE m.conta_id = ${contaId} ORDER BY m.dia DESC LIMIT 1`.execute(db)).rows[0]!.r;
    const pagar = (c: { id: number }, valorCentavos: number, parcela = 1) =>
      pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela, contaFinanceiraId: banco, dia: hoje, valorCentavos });
    // Inteira.
    const inteira = await conta([{ vencimento: hoje, valorCentavos: 2_000 }]);
    // Em parte (o aviso sai; o do dia seguinte vem com o que falta).
    const emParte = await conta([{ vencimento: hoje, valorCentavos: 3_000 }]);
    // Outra parcela paga não resolve o aviso desta.
    const outraParcela = await conta([
      { vencimento: hoje, valorCentavos: 1_000 },
      { vencimento: dia(20), valorCentavos: 1_000 },
    ]);
    const cancelada = await conta([{ vencimento: hoje, valorCentavos: 1_500 }]);
    const mudada = await conta([{ vencimento: hoje, valorCentavos: 1_700 }]);
    await avisarVencimentosDasContasAPagar(db);
    for (const c of [inteira, emParte, outraParcela, cancelada, mudada]) expect(await resolvido(c.id), String(c.id)).toBeNull();
    await pagar(inteira, 2_000);
    await pagar(emParte, 1_000);
    await pagar(outraParcela, 1_000, 2);
    await cancelarContaAPagar(db, financeiro, { id: cancelada.id, motivo: "Lançada em dobro" });
    await mudarContaAPagar(db, financeiro, { chave: chave(), id: mudada.id, versao: 1, motivo: "Data nova", categoriaId: energia, descricao: `Aviso ${sufixo} mudada`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: dia(5), valorCentavos: 1_700 }] });
    for (const c of [inteira, emParte, cancelada, mudada]) expect(await resolvido(c.id), String(c.id)).not.toBeNull();
    expect(await resolvido(outraParcela.id)).toBeNull();
    // Na caixa de avisos do financeiro, os resolvidos pelo sistema saem dos abertos.
    const abertos = (await centralDeAlertas(db, financeiro)).cartoes.filter((x) => x.estado === "aberto" && x.tipo.startsWith("fin.conta_pagar.")).map((x) => x.texto);
    for (const c of [inteira, emParte, cancelada, mudada]) expect(abertos.some((t) => t.includes(c.atual.descricao)), c.atual.descricao).toBe(false);
    expect(abertos.some((t) => t.includes(outraParcela.atual.descricao))).toBe(true);
    // No dia seguinte, a paga em parte avisa de novo com o que falta.
    await avisarVencimentosDasContasAPagar(db, { agora: daqui(1) });
    expect((await marcas(emParte.id)).map((m) => m.falta)).toEqual(["3000", "2000"]);
  });

  const resolvidoDa = async (contaId: number) =>
    (await sql<{ r: string | null }>`SELECT fin_conta_pagar_aviso_resolvido_em(m.aviso_id)::text AS r FROM fin_conta_pagar_aviso m WHERE m.conta_id = ${contaId} ORDER BY m.dia DESC LIMIT 1`.execute(db)).rows[0]!.r;

  it("mudar só o texto não resolve o aviso; mudar o vencimento ou o valor da parcela avisada resolve (N1)", { timeout: 90_000 }, async () => {
    const c = await conta([{ vencimento: hoje, valorCentavos: 2_200 }]);
    await avisarVencimentosDasContasAPagar(db);
    await mudarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, motivo: "Só o texto", categoriaId: energia, descricao: `Aviso ${sufixo} texto novo`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 2_200 }] });
    expect(await resolvidoDa(c.id)).toBeNull();
    await mudarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 2, motivo: "Valor certo", categoriaId: energia, descricao: `Aviso ${sufixo} texto novo`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 2_100 }] });
    expect(await resolvidoDa(c.id)).not.toBeNull();
  });

  it("o aviso da atrasada cita também a parcela que vence hoje (N2)", { timeout: 60_000 }, async () => {
    const c = await conta([
      { vencimento: dia(-1), valorCentavos: 1_000 },
      { vencimento: hoje, valorCentavos: 2_500 },
    ]);
    await avisarVencimentosDasContasAPagar(db);
    const [m] = await marcas(c.id);
    expect(m).toMatchObject({ tipo: "atrasada", parcela: 1 });
    expect(m!.texto).toContain("A parcela 2 também vence hoje (falta R$ 25,00).");
  });

  it("o pagamento gravado no mesmo instante do aviso resolve (comparação de valores, não de horários; N3)", { timeout: 90_000 }, async () => {
    const c = await conta([{ vencimento: hoje, valorCentavos: 3_300 }]);
    // Uma pausa forçada: o pagamento entra numa transação que fica aberta enquanto o aviso sai (a hora do pagamento é ANTES da
    // hora do aviso, e o aviso ainda vê a parcela inteira a pagar).
    const outra = new pg.Client({ connectionString: urlDoBancoDeTeste() });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query(
        "INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, chave, por) VALUES ($1, 1, 1, $2, $3, 3300, $4, $5)",
        [c.id, banco, hoje, chave(), financeiro.usuarioId],
      );
      // O aviso sai lendo a parcela inteira a pagar e espera a trava da conta (a chave estrangeira da marca) até o pagamento
      // terminar: os dois ficam gravados "no mesmo instante".
      const avisando = avisarVencimentosDasContasAPagar(db);
      for (let i = 0; i < 200; i++) {
        const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`.execute(db)).rows[0]!.n;
        if (esperando > 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await outra.query("COMMIT");
      await avisando;
      expect(await marcas(c.id)).toMatchObject([{ falta: "3300" }]);
    } finally {
      await outra.query("ROLLBACK").catch(() => undefined);
      await outra.end();
    }
    expect(await resolvidoDa(c.id)).not.toBeNull();
  });

  it("pagar resolve; estornar faz o aviso voltar (N5)", { timeout: 90_000 }, async () => {
    const c = await conta([{ vencimento: hoje, valorCentavos: 4_400 }]);
    await avisarVencimentosDasContasAPagar(db);
    const b = (await pagarContaAPagar(db, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 4_400 })).baixas[0]!;
    expect(await resolvidoDa(c.id)).not.toBeNull();
    await estornarPagamentoDaConta(db, financeiro, { baixaId: b.id, motivo: "Pagou a conta errada" });
    expect(await resolvidoDa(c.id)).toBeNull();
    const aberto = (await centralDeAlertas(db, financeiro)).cartoes.filter((x) => x.estado === "aberto" && x.texto.includes(c.atual.descricao));
    expect(aberto).toHaveLength(1);
  });

  it("uma marca por aviso (N4)", async () => {
    const r = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'fin_conta_pagar_aviso'::regclass AND contype = 'u'`.execute(db)).rows[0]!.n;
    expect(r).toBeGreaterThanOrEqual(1);
    await expect(sql`INSERT INTO fin_conta_pagar_aviso (conta_id, dia, tipo, versao, parcela, vencimento, falta_centavos, aviso_id)
      SELECT conta_id, dia + 1000, tipo, versao, parcela, vencimento, falta_centavos, aviso_id FROM fin_conta_pagar_aviso LIMIT 1`.execute(db)).rejects.toThrow(/aviso_id/);
  });
});
