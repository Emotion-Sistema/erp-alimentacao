/**
 * Aviso de vencimento das contas a pagar (E30 PR 5b, H23, decisão 0079), contra PostgreSQL real e só com dados fictícios:
 * atrasada, vence hoje e vence amanhã avisam (a aprovar também, dizendo que falta a aprovação); depois de amanhã, paga e
 * cancelada, não; um por conta por dia (de novo no mesmo dia: nada; no dia seguinte: de novo); a ordem atrasada, vence hoje,
 * vence amanhã (D35 e D36); o pagamento estornado volta a avisar; dois workers ao mesmo tempo dão um aviso só; os cargos do aviso (D33).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  aprovarContaAPagar,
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
});
