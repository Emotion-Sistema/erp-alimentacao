/**
 * A compra recebida vira conta a pagar (E30 PR 6; critério 1 do RC-15; H11 e H12; decisão 0079), contra PostgreSQL real e só
 * com dados fictícios: a entrada com fornecedor e custo vira UMA conta (de novo, e com quatro voltas ao mesmo tempo, uma só);
 * o vencimento informado na entrada (ou o dia da entrada); sem fornecedor ou só com custo estimado, nada; o gerente (não sócio)
 * dá a entrada e não vê a conta (H12); a entrada desfeita cancela a conta sem pagamento e avisa a que já tem; o custo corrigido
 * dá a versão nova à conta como nasceu e avisa a mudada à mão; cada acerto uma vez só.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  aprovarContaAPagar,
  corrigirCustoDaEntrada,
  desfazerMovimento,
  lancarComprasRecebidas,
  listarContasAPagar,
  mudarContaAPagar,
  pagarContaAPagar,
  registrarEntrada,
  registrarSaldoInicial,
  salvarContaFinanceira,
  salvarFornecedor,
  salvarIngrediente,
  verContaAPagar,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";

let db: Banco;
/** A gestão (`erp_app`) dá a entrada; o worker (`erp_worker`) lança a conta: com as permissões da implantação. */
let app: Banco;
let worker: Banco;
let gerente: Ator;
let socio: Ator;
let financeiro: Ator;
let adm: Ator;
let hoje: string;
let carne: number;
let fornecedor: number;
let banco: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `teste-compra-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const dia = (d: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

/** Uma compra de carne (R$ `reais`), com fornecedor e o vencimento informado (se vier). */
async function compra(valorCentavos: number | undefined, extra: Record<string, unknown> = {}) {
  return registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", ...(valorCentavos === undefined ? {} : { valorCentavos }) }], ...extra });
}
const contaDa = async (movimentoId: string) =>
  (await sql<{ conta_id: number }>`SELECT conta_id FROM fin_conta_pagar_compra WHERE movimento_id = ${movimentoId}::bigint`.execute(db)).rows.map((r) => r.conta_id);
const acertos = async (contaId: number) => (await sql<{ acao: string }>`SELECT acao FROM fin_conta_pagar_compra_acerto WHERE conta_id = ${contaId} ORDER BY id`.execute(db)).rows.map((r) => r.acao);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  gerente = await atorDoCargo(db, "gerente");
  socio = await atorDoCargo(db, "gerente_geral");
  financeiro = await atorDoCargo(db, "financeiro");
  adm = await atorDoCargo(db, "administrador");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.d;
  carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  fornecedor = (await salvarFornecedor(db, socio, { nome: nome("Frigorífico fictício") })).id;
  const b = nome("Banco compras");
  banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: b })).contas.find((c) => c.nome === b)!.id;
});
afterAll(async () => {
  await Promise.all([app.destroy(), worker.destroy()]);
  await db.destroy();
});

describe("a compra recebida vira conta a pagar (H11)", () => {
  it("uma conta por entrada, com o vencimento informado; de novo e com quatro voltas ao mesmo tempo, uma só", { timeout: 90_000 }, async () => {
    const e = await compra(25_000, { venceEm: dia(28) });
    await Promise.all([1, 2, 3, 4].map(() => lancarComprasRecebidas(worker)));
    await lancarComprasRecebidas(worker);
    const contas = await contaDa(e.movimentoId);
    expect(contas).toHaveLength(1);
    const c = await verContaAPagar(db, financeiro, { id: contas[0]! });
    expect(c).toMatchObject({ origem: "compra", entradaId: Number(e.movimentoId), situacao: "a_aprovar" });
    expect(c.atual).toMatchObject({ valorCentavos: 25_000, fornecedorId: fornecedor, competencia: hoje.slice(0, 7) });
    expect(c.atual.descricao).toContain("Compra de Frigorífico fictício");
    expect(c.atual.parcelas).toEqual([{ numero: 1, vencimento: dia(28), valorCentavos: 25_000, linhaDigitavel: null }]);
    expect(c.criadoPor).toBe(gerente.nome);
  });

  it("sem vencimento informado: vence no dia da entrada (para o financeiro completar); a competência é o mês da nota", { timeout: 60_000 }, async () => {
    const e = await compra(5_000, { notaData: "2026-11-20" });
    await lancarComprasRecebidas(worker);
    const c = await verContaAPagar(db, financeiro, { id: (await contaDa(e.movimentoId))[0]! });
    expect(c.atual.parcelas[0]!.vencimento).toBe(hoje);
    expect(c.atual.competencia).toBe("2026-11");
  });

  it("sem fornecedor, ou só com custo estimado: não vira conta; o vencimento só na compra e dentro do permitido", { timeout: 60_000 }, async () => {
    const semFornecedor = await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", valorCentavos: 1_000 }] });
    const estimado = await compra(undefined);
    await lancarComprasRecebidas(worker);
    expect(await contaDa(semFornecedor.movimentoId)).toEqual([]);
    expect(await contaDa(estimado.movimentoId)).toEqual([]);
    expect((await erroDe(registrarSaldoInicial(db, socio, { venceEm: dia(5), itens: [{ ingredienteId: carne, quantidade: "10", local: "guardado" }] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(compra(1_000, { venceEm: "2019-12-31" }))).codigo).toBe("dados_invalidos");
  });

  it("o gerente (não sócio) dá a entrada e informa o vencimento, mas não vê a conta (H12)", { timeout: 60_000 }, async () => {
    const e = await compra(3_000, { venceEm: dia(10) });
    await lancarComprasRecebidas(worker);
    expect(await contaDa(e.movimentoId)).toHaveLength(1);
    expect((await erroDe(listarContasAPagar(db, gerente))).codigo).toBe("sem_permissao");
    expect((await erroDe(verContaAPagar(db, gerente, { id: (await contaDa(e.movimentoId))[0]! }))).codigo).toBe("sem_permissao");
  });
});

describe("os acertos da conta da compra", () => {
  it("entrada desfeita: a conta sem pagamento é cancelada (uma vez só); a já paga gera aviso e não é cancelada", { timeout: 90_000 }, async () => {
    const semPagamento = await compra(4_000);
    const paga = await compra(6_000);
    await lancarComprasRecebidas(worker);
    const [c1] = await contaDa(semPagamento.movimentoId);
    const [c2] = await contaDa(paga.movimentoId);
    await aprovarContaAPagar(db, socio, { id: c2!, versao: 1 });
    await pagarContaAPagar(db, financeiro, { chave: chave(), id: c2!, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 6_000 });
    await desfazerMovimento(db, socio, { movimentoId: semPagamento.movimentoId, observacao: "Nota lançada errada" });
    await desfazerMovimento(db, socio, { movimentoId: paga.movimentoId, observacao: "Mercadoria devolvida" });
    await Promise.all([1, 2, 3].map(() => lancarComprasRecebidas(worker)));
    const v1 = await verContaAPagar(db, financeiro, { id: c1! });
    expect(v1.situacao).toBe("cancelada");
    expect(v1.cancelamento!.motivo).toContain("Entrada de mercadoria desfeita");
    expect(await acertos(c1!)).toEqual(["cancelada"]);
    expect((await verContaAPagar(db, financeiro, { id: c2! })).situacao).toBe("paga");
    expect(await acertos(c2!)).toEqual(["avisada"]);
    const aviso = (await sql<{ tipo: string; para: string[] }>`SELECT a.tipo, a.para_cargos AS para FROM fin_conta_pagar_compra_acerto k JOIN aviso a ON a.id = k.aviso_id WHERE k.conta_id = ${c2!}`.execute(db)).rows;
    expect(aviso).toEqual([{ tipo: "fin.conta_pagar.compra_desfeita", para: ["dono", "gerente_geral", "administrador", "financeiro", "programador"] }]);
  });

  it("custo corrigido: a conta como nasceu ganha a versão nova (a aprovar); o mesmo valor não muda nada; a mudada à mão gera aviso", { timeout: 90_000 }, async () => {
    const e = await compra(10_000);
    const mudada = await compra(8_000);
    await lancarComprasRecebidas(worker);
    const [c] = await contaDa(e.movimentoId);
    const [m] = await contaDa(mudada.movimentoId);
    await aprovarContaAPagar(db, socio, { id: c!, versao: 1 });
    // O financeiro divide a outra em duas parcelas (mudou à mão).
    const atual = (await verContaAPagar(db, financeiro, { id: m! })).atual;
    await mudarContaAPagar(db, financeiro, { chave: chave(), id: m!, versao: 1, motivo: "Duas parcelas", categoriaId: atual.categoriaId, descricao: atual.descricao, competencia: atual.competencia, fornecedorId: atual.fornecedorId,
      parcelas: [{ vencimento: dia(10), valorCentavos: 4_000 }, { vencimento: dia(40), valorCentavos: 4_000 }] });
    await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 12_500 }] });
    await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 12_500 }] });
    await corrigirCustoDaEntrada(db, socio, { movimentoId: mudada.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 9_000 }] });
    await lancarComprasRecebidas(worker);
    await lancarComprasRecebidas(worker);
    const v = await verContaAPagar(db, financeiro, { id: c! });
    expect(v.atual).toMatchObject({ versao: 2, valorCentavos: 12_500 });
    expect(v.atual.motivo).toContain("Custo da entrada de mercadoria corrigido");
    expect(v.situacao).toBe("a_aprovar");
    expect(await acertos(c!)).toEqual(["versao", "nada"]);
    expect((await verContaAPagar(db, financeiro, { id: m! })).atual).toMatchObject({ versao: 2, valorCentavos: 8_000 });
    expect(await acertos(m!)).toEqual(["avisada"]);
  });
});
