/**
 * O "já pago" na entrada de mercadoria, o pagamento pelo sócio na própria conta e a fatura do cartão de crédito da empresa (E30 PR
 * 6b; H11 e H12; D42 e D58 da decisão 0079; migração 0243), contra PostgreSQL real, num banco só deste arquivo (o fuso da loja muda
 * aqui), com a gestão no papel `erp_app` e o worker com o LOGIN dele (`loginDoWorker`), e só dados fictícios:
 * - a compra paga no débito ou Pix, no cartão ou pelo sócio nasce PAGA, uma vez só (também com quatro voltas do worker ao mesmo
 *   tempo); o gerente informa e não vê a conta (H12); as recusas na entrada; o pagamento que não pôde ser registrado avisa (e o
 *   texto pede o registro NESTA conta, nunca outro pagamento);
 * - o cartão: a compra entra na fatura do dia; o estorno, como crédito; a fatura fecha no dia do fechamento NO FUSO DA LOJA (não
 *   antes) e vira UMA conta a pagar (também com três workers ao mesmo tempo), a aprovar; pagar a fatura não paga de novo as compras
 *   dela e o resultado do mês não a soma; a virada do dia (23:59:59,999 e 00:00 no fuso da loja) e a do mês;
 * - o sócio: o aporte informado na entrada, o aviso aos sócios, o pagamento pelo sócio que só sai com o estorno do aporte, e a conta
 *   que volta a ficar em aberto e é paga uma vez só;
 * - a corrida: a mesma compra paga ao mesmo tempo por duas pessoas (cartão, banco e aporte): só uma entra, sem impasse.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  corrigirCustoDaEntrada,
  aprovarContaAPagar,
  cancelarContaAPagar,
  desfazerMovimento,
  lancarContaAPagar,
  lancarDespesaFixa,
  mudarContaAPagar,
  estornarMovimentoDoSocio,
  estornarPagamentoDaConta,
  fecharFaturasDoCartao,
  lancarComprasRecebidas,
  lancarMovimentoDoSocio,
  listarContasAPagar,
  listarFaturasDoCartao,
  opcoesDoJaPago,
  pagarContaAPagar,
  registrarEntrada,
  registrarFalhaDaCompra,
  resultadoDoMes,
  salvarContaFinanceira,
  salvarFornecedor,
  salvarIngrediente,
  verContaAPagar,
  verMovimentoDosSocios,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, bancoDoPapel, loginDoWorker, prepararDados } from "./apoio";

let principal: Banco;
let db: Banco;
let fechar: () => Promise<void>;
let app: Banco;
let worker: Banco;
let gerente: Ator;
let socio: Ator;
let dono: Ator;
let financeiro: Ator;
let adm: Ator;
let carne: number;
let fornecedor: number;
let banco: number;
let semDias: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `teste-pago-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const FUSO = "America/Sao_Paulo";

const hojeNaLoja = async () => (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.d;
const mudarFuso = (fuso: string) => sql`UPDATE unidade SET fuso_horario = ${fuso}`.execute(db);
const diaDoMes = (d: string) => Number(d.slice(8, 10));
const somar = (d: string, dias: number) => new Date(Date.parse(`${d}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);

/** Uma compra de carne de R$ `valor`, com o fornecedor, dada pelo gerente (o "já pago" se vier). */
const compra = (valorCentavos: number, extra: Record<string, unknown> = {}) =>
  registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", valorCentavos }], ...extra });
const contaDa = async (movimentoId: string) => (await sql<{ conta_id: number }>`SELECT conta_id FROM fin_conta_pagar_compra WHERE movimento_id = ${movimentoId}::bigint`.execute(db)).rows.map((r) => r.conta_id);
const baixasEmVigor = async (contaId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_baixa b WHERE b.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)`.execute(db)).rows[0]!.n;
const avisos = async (tipo: string, contaId: number) =>
  (await sql<{ texto: string; para: string[] }>`SELECT texto, para_cargos AS para FROM aviso WHERE tipo = ${tipo} AND (dados->>'contaId')::int = ${contaId} ORDER BY id`.execute(db)).rows;
const novoCartao = async (diaFechamento: number, diaVencimento: number) => {
  const x = nome("Cartão da empresa fictício");
  return (await salvarContaFinanceira(db, adm, { tipo: "cartao_credito", nome: x, diaFechamento, diaVencimento })).contas.find((c) => c.nome === x)!.id;
};

beforeAll(async () => {
  principal = bancoDeTeste();
  await prepararDados(principal);
  const iso = await abrirBancoSoDoTeste(principal, "pagoentrada");
  db = iso.isolado;
  fechar = iso.fechar;
  app = await bancoDoPapel(db, "erp_app", iso.url);
  worker = await loginDoWorker(db, iso.url);
  gerente = await atorDoCargo(db, "gerente");
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  financeiro = await atorDoCargo(db, "financeiro");
  adm = await atorDoCargo(db, "administrador");
  await mudarFuso(FUSO);
  carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  fornecedor = (await salvarFornecedor(db, socio, { nome: nome("Frigorífico fictício") })).id;
  const b = nome("Banco fictício");
  banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: b })).contas.find((c) => c.nome === b)!.id;
  const s = nome("Cartão sem dias fictício");
  semDias = (await salvarContaFinanceira(db, adm, { tipo: "cartao_credito", nome: s })).contas.find((c) => c.nome === s)!.id;
}, 180_000);
afterAll(async () => {
  await Promise.all([app?.destroy(), worker?.destroy()]);
  await fechar?.();
  await principal?.destroy();
});

describe("a compra já paga na entrada nasce paga (H11; D42)", () => {
  it("débito ou Pix da conta do banco: paga, uma vez só (quatro workers ao mesmo tempo), vence no dia, sem aprovação; o gerente informa e não vê a conta (H12)", { timeout: 90_000 }, async () => {
    const hoje = await hojeNaLoja();
    const e = await compra(12_345, { pago: { forma: "conta", contaId: banco } });
    await Promise.all([1, 2, 3, 4].map(() => lancarComprasRecebidas(worker)));
    await lancarComprasRecebidas(worker);
    const contas = await contaDa(e.movimentoId);
    expect(contas).toHaveLength(1);
    const c = await verContaAPagar(db, financeiro, { id: contas[0]! });
    expect(c.situacao).toBe("paga");
    expect(c.aprovacao).toBeNull();
    expect(c.atual.parcelas).toEqual([{ numero: 1, vencimento: hoje, valorCentavos: 12_345, linhaDigitavel: null }]);
    expect(c.baixas).toHaveLength(1);
    expect(c.baixas[0]).toMatchObject({ contaFinanceiraId: banco, naEntrada: true, socio: null, fatura: null, dia: hoje, principalCentavos: 12_345, totalCentavos: 12_345, por: gerente.nome });
    expect(c.podePagar).toBe(false);
    expect(c.podeMudar).toBe(false);
    // Já paga: sem o aviso "confira o vencimento" (o vencimento é o dia em que foi paga).
    expect(await avisos("fin.conta_pagar.compra_sem_prazo", c.id)).toEqual([]);
    // A auditoria do pagamento (alvo fin_: só quem vê o financeiro vê os detalhes).
    const aud = (await sql<{ d: Record<string, unknown> }>`SELECT detalhes AS d FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar_baixa' AND alvo_id = ${String(c.baixas[0]!.id)}`.execute(db)).rows;
    expect(aud.map((a) => [a.d.operacao, a.d.origem, a.d.forma])).toEqual([["pagar_conta_a_pagar", "pago_na_entrada", "conta"]]);
    // H12: o gerente dá a entrada e informa o "já pago", mas não vê a conta nem a lista.
    expect((await erroDe(verContaAPagar(app, gerente, { id: c.id }))).codigo).toBe("sem_permissao");
    expect((await erroDe(listarContasAPagar(app, gerente))).codigo).toBe("sem_permissao");
    // As escolhas dele: só o número e o nome (sem saldo), e só o cartão com os dias da fatura.
    const op = await opcoesDoJaPago(app, gerente);
    expect(op.contas.some((x) => x.id === banco)).toBe(true);
    expect(op.cartoes.some((x) => x.id === semDias)).toBe(false);
    expect(op.socios.map((s) => s.id).sort()).toEqual(expect.arrayContaining([dono.usuarioId, socio.usuarioId]));
    for (const x of [...op.contas, ...op.cartoes, ...op.socios]) expect(Object.keys(x).sort()).toEqual(["id", "nome"]);
    // O caixa (sem custos.ver) não vê as escolhas.
    expect((await erroDe(opcoesDoJaPago(app, await atorDoCargo(db, "caixa")))).codigo).toBe("sem_permissao");
  });

  it("as recusas na entrada: sem fornecedor, linha sem valor, com 'Vence em', cartão sem os dias, conta de outro tipo, quem não é sócio; nada é gravado", { timeout: 60_000 }, async () => {
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE tipo = 'entrada'`.execute(db)).rows[0]!.n;
    const pago = { forma: "conta", contaId: banco };
    expect((await erroDe(registrarEntrada(app, gerente, { pago, itens: [{ ingredienteId: carne, quantidade: "10", local: "guardado", valorCentavos: 100 }] }))).message).toContain("escolha o fornecedor");
    expect((await erroDe(registrarEntrada(app, gerente, { fornecedorId: fornecedor, pago, itens: [{ ingredienteId: carne, quantidade: "10", local: "guardado" }] }))).message).toContain("o valor de todas as linhas");
    expect((await erroDe(compra(100, { pago, venceEm: somar(await hojeNaLoja(), 5) }))).message).toContain("não tem \"Vence em\"");
    expect((await erroDe(compra(100, { pago: { forma: "cartao", contaId: semDias } }))).message).toContain("ainda não tem o dia de fechamento e o de vencimento");
    expect((await erroDe(compra(100, { pago: { forma: "conta", contaId: semDias } }))).message).toContain("Escolha uma conta do banco ativa");
    expect((await erroDe(compra(100, { pago: { forma: "socio", socioId: financeiro.usuarioId } }))).message).toContain("sócio da loja");
    expect((await erroDe(compra(100, { pago: { forma: "pix", contaId: banco } }))).codigo).toBe("dados_invalidos");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE tipo = 'entrada'`.execute(db)).rows[0]!.n).toBe(antes);
  });

  it("o pagamento que não pôde ser registrado (o cartão desativado depois da entrada): a conta nasce a aprovar e o aviso pede o registro NESTA conta", { timeout: 60_000 }, async () => {
    const cartao = await novoCartao(5, 12);
    const e = await compra(4_000, { pago: { forma: "cartao", contaId: cartao } });
    await salvarContaFinanceira(db, adm, { id: cartao, ativa: false });
    await lancarComprasRecebidas(worker);
    const [id] = await contaDa(e.movimentoId);
    const c = await verContaAPagar(db, financeiro, { id: id! });
    expect(c.situacao).toBe("a_aprovar");
    expect(c.baixas).toEqual([]);
    const [a] = await avisos("fin.conta_pagar.compra_pago_nao_registrado", id!);
    expect(a!.texto).toContain(`A conta nº ${id} está a aprovar: registre nela o pagamento como foi feito.`);
    expect(a!.texto).toContain("Não pague o fornecedor de novo e não lance outra conta.");
    expect(a!.texto).toContain("foi desativada");
  });

  it("os avisos da compra já paga que demora ou falha não pedem outro pagamento", { timeout: 60_000 }, async () => {
    const e = await compra(2_000, { pago: { forma: "conta", contaId: banco } });
    const agora = Date.now();
    for (const m of [0, 31, 31 + 121]) await registrarFalhaDaCompra(worker, { tipo: "conta", entrada: e.movimentoId }, new Error("falha simulada"), sql`${new Date(agora + m * 60_000).toISOString()}::timestamptz`);
    const texto = (await sql<{ texto: string }>`SELECT a.texto FROM fin_compra_falha_aviso f JOIN aviso a ON a.id = f.aviso_id WHERE f.movimento_id = ${e.movimentoId}::bigint`.execute(db)).rows[0]!.texto;
    expect(texto).toContain("foi informada na entrada como já paga no débito ou Pix da conta");
    expect(texto).toContain("registre nela esse pagamento");
    expect(texto).toContain("Não pague o fornecedor de novo.");
    expect(await contaDa(e.movimentoId)).toEqual([]);
  });
});

describe("o valor do pagamento é o da compra na entrada (revisão do PR 813, B1)", () => {
  it("o worker grava uma conta de R$ 999.999,00 para uma entrada de R$ 10,00: o pagamento é recusado nas três formas (banco, cartão e sócio)", { timeout: 90_000 }, async () => {
    const cartao = await novoCartao(diaDoMes(somar(await hojeNaLoja(), 2)), 28);
    const comida = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'custo.comida'`.execute(db)).rows[0]!.id;
    for (const pago of [{ forma: "conta", contaId: banco }, { forma: "cartao", contaId: cartao }, { forma: "socio", socioId: dono.usuarioId }]) {
      const e = await compra(1_000, { pago });
      // Como o worker (o login dele): a conta da compra com outro valor e o pedido do pagamento informado na entrada.
      const forjar = worker.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_compra:${e.movimentoId}`}))`.execute(trx);
        const conta = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ((SELECT id FROM unidade ORDER BY id LIMIT 1), 'compra', ${gerente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const v = (
          await sql<{ id: string }>`INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
            VALUES (${conta}, 1, ${fornecedor}, ${comida}, 'Compra forjada', date_trunc('month', current_date)::date, 99999900, 1, NULL, ${`compra-entrada-${e.movimentoId.padStart(14, "0")}`}, ${gerente.usuarioId}) RETURNING id::text`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${v}::bigint, 1, current_date, 99999900, NULL)`.execute(trx);
        await sql`INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id) VALUES (${conta}, ${e.movimentoId}::bigint)`.execute(trx);
        await sql`SELECT fin_compra_pagar_na_entrada(${conta})`.execute(trx);
      });
      await expect(forjar, pago.forma).rejects.toThrow(/não é o da compra na entrada/);
      expect(await contaDa(e.movimentoId), pago.forma).toEqual([]);
      // Pelo caminho de verdade, a conta nasce com o valor da entrada, paga.
      await lancarComprasRecebidas(worker);
      const [id] = await contaDa(e.movimentoId);
      const c = await verContaAPagar(db, financeiro, { id: id! });
      expect([c.situacao, c.atual.valorCentavos], pago.forma).toEqual(["paga", 1_000]);
    }
  });
});

describe("o valor do pagamento é o da compra na entrada: a correção de custo falsa do worker (revisão do PR 813, 2ª rodada; S11c, 0242)", () => {
  it("o worker grava uma correção de custo de R$ 999.999,00: recusada; a conta nasce com o valor da entrada, paga", { timeout: 60_000 }, async () => {
    const e = await compra(1_000, { pago: { forma: "conta", contaId: banco } });
    const forjar = worker.transaction().execute(async (trx) => {
      const m = (await sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, autor_id, corrige_custo_de) VALUES ('custo', ${gerente.usuarioId}, ${e.movimentoId}::bigint) RETURNING id::text`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, valor_informado)
        SELECT ${m}::bigint, i.id, 0, 99999900, 99999900 FROM estoque_item i WHERE i.ingrediente_id = ${carne}`.execute(trx);
    });
    await expect(forjar).rejects.toThrow(/O worker só grava a baixa do pedido/);
    await lancarComprasRecebidas(worker);
    const [id] = await contaDa(e.movimentoId);
    const c = await verContaAPagar(db, financeiro, { id: id! });
    expect([c.situacao, c.atual.valorCentavos, c.baixas.map((b) => b.principalCentavos)]).toEqual(["paga", 1_000, [1_000]]);
  });
});

describe("a entrada com \"já pago\" desfeita antes de a conta nascer (revisão do PR 813)", () => {
  it("o financeiro é avisado uma vez para conferir se o dinheiro saiu; nenhuma conta nasce", { timeout: 60_000 }, async () => {
    const e = await compra(2_500, { pago: { forma: "conta", contaId: banco } });
    await desfazerMovimento(db, socio, { movimentoId: e.movimentoId, observacao: "Nota errada" });
    await lancarComprasRecebidas(worker);
    await lancarComprasRecebidas(worker);
    expect(await contaDa(e.movimentoId)).toEqual([]);
    const avisos = (await sql<{ texto: string; para: string[] }>`SELECT texto, para_cargos AS para FROM aviso WHERE tipo = 'fin.conta_pagar.compra_pago_desfeita' AND dados->>'entradaId' = ${e.movimentoId}`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.texto).toBe(`A entrada nº ${e.movimentoId} foi desfeita; ela tinha pagamento informado (no débito ou Pix da conta ${(await sql<{ nome: string }>`SELECT nome FROM fin_conta WHERE id = ${banco}`.execute(db)).rows[0]!.nome}). Confira se o dinheiro saiu.`);
    expect(avisos[0]!.para).toContain("financeiro");
  });
});

describe("a compra já paga com o custo corrigido para zero antes de a conta nascer (revisão do PR 813, 2ª rodada, L1)", () => {
  it("o mesmo aviso da entrada desfeita, uma vez só; nenhuma conta nasce", { timeout: 60_000 }, async () => {
    const e = await compra(3_000, { pago: { forma: "conta", contaId: banco } });
    await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 0 }] });
    await lancarComprasRecebidas(worker);
    await lancarComprasRecebidas(worker);
    expect(await contaDa(e.movimentoId)).toEqual([]);
    const avisos = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'fin.conta_pagar.compra_pago_desfeita' AND dados->>'entradaId' = ${e.movimentoId}`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.texto).toMatch(new RegExp(`^A entrada nº ${e.movimentoId} teve o custo corrigido para zero; ela tinha pagamento informado \\(no débito ou Pix da conta .+\\)\\. Confira se o dinheiro saiu\\.$`));
  });
});

describe("a fatura que fecha negativa, pelo worker com o login dele (revisão do PR 813, 2ª rodada, B3)", () => {
  it("o crédito passa para a fatura seguinte, o aviso diz qual, e a seguinte vira a conta com o desconto; o crédito sem autor", { timeout: 90_000 }, async () => {
    const hoje = await hojeNaLoja();
    const antes = somar(hoje, -40);
    const cartao = await novoCartao(diaDoMes(antes), diaDoMes(antes));
    // Duas faturas que já fecharam no calendário (a de 40 dias atrás e a seguinte); os valores entram pela função do banco,
    // como os gatilhos fariam: -R$ 50 na primeira (um estorno) e R$ 100 na segunda.
    const fa = (await sql<{ id: string }>`INSERT INTO fin_cartao_fatura (cartao_id, fechamento, vencimento) VALUES (${cartao}, ${antes}::date, fin_cartao_proximo_dia(${antes}::date, ${diaDoMes(antes)})) RETURNING id::text`.execute(db)).rows[0]!.id;
    const fb = (
      await sql<{ id: string; fech: string }>`INSERT INTO fin_cartao_fatura (cartao_id, fechamento, vencimento) VALUES (${cartao}, fin_cartao_proximo_dia(${antes}::date, ${diaDoMes(antes)}), fin_cartao_proximo_dia(fin_cartao_proximo_dia(${antes}::date, ${diaDoMes(antes)}), ${diaDoMes(antes)}))
        RETURNING id::text, to_char(fechamento, 'YYYY-MM-DD') AS fech`.execute(db)
    ).rows[0]!;
    expect(fb.fech <= hoje).toBe(true);
    const comida = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'custo.comida'`.execute(db)).rows[0]!.id;
    const baixas: number[] = [];
    for (const v of [5_000, 10_000]) {
      const c = await lancarContaAPagar(app, financeiro, { chave: chave(), categoriaId: comida, descricao: nome("Conta paga no banco"), competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: v }] });
      await aprovarContaAPagar(db, dono, { id: c.id, versao: 1 });
      baixas.push((await pagarContaAPagar(app, financeiro, { chave: chave(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: v })).baixas[0]!.id);
    }
    await sql`SELECT fin_cartao_fatura_incluir(${cartao}, ${antes}::date - 1, -5000, 'pagamento_estorno', ${baixas[0]}, NULL, ${financeiro.usuarioId}, ${fa}::bigint)`.execute(db);
    await sql`SELECT fin_cartao_fatura_incluir(${cartao}, ${fb.fech}::date - 1, 10000, 'pagamento', ${baixas[1]}, NULL, ${dono.usuarioId}, ${fb.id}::bigint)`.execute(db);
    const r = await fecharFaturasDoCartao(worker);
    expect(r.falhas).toBe(0);
    expect(r.creditos).toBeGreaterThanOrEqual(1);
    const fs = (await listarFaturasDoCartao(app, financeiro)).faturas.filter((x) => x.cartaoId === cartao);
    const a = fs.find((x) => x.id === Number(fa))!;
    const b = fs.find((x) => x.id === Number(fb.id))!;
    expect(a).toMatchObject({ fechada: true, contaPagarId: null, totalCentavos: -5_000 });
    expect(b).toMatchObject({ fechada: true, totalCentavos: 5_000 });
    expect(b.itens.find((i) => i.tipo === "credito")).toMatchObject({ valorCentavos: -5_000, por: null, contaPagarId: null });
    expect((await verContaAPagar(db, financeiro, { id: b.contaPagarId! })).atual.valorCentavos).toBe(5_000);
    const aviso = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'fin.cartao.fatura_credito' AND (dados->>'faturaId')::bigint = ${fa}::bigint`.execute(db)).rows;
    expect(aviso).toHaveLength(1);
    expect(aviso[0]!.texto).toContain(`o crédito passa para a fatura que fecha em ${fb.fech.split("-").reverse().join("/")}`);
  });
});

describe("a categoria da fatura só na conta da fatura (revisão do PR 813, B2)", () => {
  it("lançar e mudar uma conta e lançar a despesa fixa na categoria da fatura: recusado", { timeout: 60_000 }, async () => {
    const hoje = await hojeNaLoja();
    const daFatura = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'financeiras.fatura_cartao'`.execute(db)).rows[0]!.id;
    const comida = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'custo.comida'`.execute(db)).rows[0]!.id;
    const conta = (categoriaId: number) => ({ chave: chave(), categoriaId, descricao: nome("Conta à mão"), competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 1_000 }] });
    const msg = /só da conta que nasce da fatura do cartão/;
    expect((await erroDe(lancarContaAPagar(app, financeiro, conta(daFatura)))).message).toMatch(msg);
    const c = await lancarContaAPagar(app, financeiro, conta(comida));
    const a = c.atual;
    expect((await erroDe(mudarContaAPagar(app, financeiro, { chave: chave(), id: c.id, versao: 1, motivo: "Era fatura", categoriaId: daFatura, descricao: a.descricao, competencia: a.competencia, fornecedorId: null, parcelas: [{ vencimento: hoje, valorCentavos: 1_000 }] }))).message).toMatch(msg);
    expect((await erroDe(lancarDespesaFixa(app, adm, { chave: chave(), categoriaId: daFatura, fornecedorId: null, descricao: nome("Fatura todo mês"), valorCentavos: 1_000, diaVencimento: 10, repetir: false, rateio: [] }))).message).toMatch(msg);
  });
});

describe("o cartão de crédito da empresa: paga no dia, a fatura vira conta a pagar (D25; R9)", () => {
  it("a fatura do dia; o estorno como crédito; fecha no dia do fechamento no fuso da loja (não antes), uma conta só; pagar a fatura não paga as compras de novo; o resultado não a soma", { timeout: 180_000 }, async () => {
    // A loja 12 horas atrás de Greenwich: a fatura fecha "amanhã" no dia da loja.
    await mudarFuso("Etc/GMT+12");
    const hoje = await hojeNaLoja();
    const cartao = await novoCartao(diaDoMes(somar(hoje, 1)), 28);
    // O primeiro valor da fatura é uma retirada do sócio no cartão (revisão do PR 813, L2).
    await lancarMovimentoDoSocio(app, dono, { chave: chave(), socioId: dono.usuarioId, tipo: "retirada", valorCentavos: 2_000, dia: hoje, contaFinanceiraId: cartao, descricao: "Compra pessoal no cartão" });
    const a = await compra(10_000, { pago: { forma: "cartao", contaId: cartao } });
    const b = await compra(5_000, { pago: { forma: "cartao", contaId: cartao } });
    await lancarComprasRecebidas(worker);
    const [ca] = await contaDa(a.movimentoId);
    const [cb] = await contaDa(b.movimentoId);
    const da = await verContaAPagar(db, financeiro, { id: ca! });
    expect(da.situacao).toBe("paga");
    expect(da.baixas[0]).toMatchObject({ contaFinanceiraId: cartao, naEntrada: true, dia: hoje, fatura: { fechamento: somar(hoje, 1), fechada: false } });
    const faturaId = da.baixas[0]!.fatura!.id;
    // O estorno do pagamento de B (por um sócio), com a fatura aberta: crédito na mesma fatura; a conta B volta a ficar em aberto.
    const db0 = await verContaAPagar(db, financeiro, { id: cb! });
    await estornarPagamentoDaConta(app, socio, { baixaId: db0.baixas[0]!.id, motivo: "Não foi no cartão" });
    expect((await verContaAPagar(db, financeiro, { id: cb! })).situacao).toBe("a_aprovar");
    let f = (await listarFaturasDoCartao(app, financeiro)).faturas.find((x) => x.id === faturaId)!;
    expect(f).toMatchObject({ cartaoId: cartao, fechamento: somar(hoje, 1), fechada: false, contaPagarId: null, totalCentavos: 12_000 });
    expect(f.itens.map((i) => [i.tipo, i.valorCentavos, i.contaPagarId])).toEqual([["socio", 2_000, null], ["pagamento", 10_000, ca], ["pagamento", 5_000, cb], ["pagamento_estorno", -5_000, cb]]);
    // A retirada, para quem não é sócio: "Item restrito aos sócios", sem autor e sem descrição; o valor fica (o total o revela).
    expect(f.itens[0]).toMatchObject({ descricao: "Item restrito aos sócios", por: null, valorCentavos: 2_000 });
    // O gerente não vê as faturas (H12).
    expect((await erroDe(listarFaturasDoCartao(app, gerente))).codigo).toBe("sem_permissao");
    // No dia da loja de hoje, a fatura não fecha.
    expect(await fecharFaturasDoCartao(worker)).toMatchObject({ fechadas: 0 });
    // A loja 14 horas à frente de Greenwich: já é o dia do fechamento (ou o seguinte). O resultado antes do fechamento.
    await mudarFuso("Etc/GMT-14");
    const hojeAgora = await hojeNaLoja();
    expect(hojeAgora >= somar(hoje, 1)).toBe(true);
    const mes = hojeAgora.slice(0, 7);
    const antes = { competencia: await resultadoDoMes(app, socio, { mes, regime: "competencia" }), caixa: await resultadoDoMes(app, socio, { mes, regime: "caixa" }) };
    // Três workers ao mesmo tempo: uma conta, um aviso.
    const voltas = await Promise.all([1, 2, 3].map(() => fecharFaturasDoCartao(worker)));
    expect(voltas.reduce((t, v) => t + v.contas, 0)).toBe(1);
    f = (await listarFaturasDoCartao(app, financeiro)).faturas.find((x) => x.id === faturaId)!;
    expect(f.fechada).toBe(true);
    const contaDaFatura = f.contaPagarId!;
    const cf = await verContaAPagar(db, financeiro, { id: contaDaFatura });
    // Quem lançou é o sócio da retirada: escondido para quem não vê o movimento dos sócios (L2); o sócio vê.
    expect(cf).toMatchObject({ origem: "fatura", situacao: "a_aprovar", criadoPor: "Restrito aos sócios" });
    expect(cf.atual.por).toBe("Restrito aos sócios");
    expect((await verContaAPagar(db, socio, { id: contaDaFatura })).criadoPor).toBe(dono.nome);
    expect(cf.atual.valorCentavos).toBe(12_000);
    // A fatura não se cancela (B2).
    expect((await erroDe(cancelarContaAPagar(app, financeiro, { id: contaDaFatura, motivo: "Não quero" }))).message).toBe("A fatura não se cancela; corrija o valor (desconto ou acréscimo) ao pagar");
    expect(cf.atual.parcelas[0]!.vencimento).toBe(f.vencimento);
    expect(cf.fatura!.itens).toHaveLength(4);
    const [aviso] = await avisos("fin.cartao.fatura_fechou", contaDaFatura);
    expect((await avisos("fin.cartao.fatura_fechou", contaDaFatura)).length).toBe(1);
    expect(aviso!.texto).toContain("As compras dela já estão pagas no cartão: confira com a fatura do banco e pague só esta conta.");
    // A conta da fatura: a aprovação de sempre (quem lançou, o sócio da retirada, não aprova), e não se paga com cartão.
    expect((await erroDe(aprovarContaAPagar(db, dono, { id: contaDaFatura, versao: 1 }))).message).toContain("não a aprova");
    await aprovarContaAPagar(db, socio, { id: contaDaFatura, versao: 1 });
    const pagarFatura = (de: number) => pagarContaAPagar(app, financeiro, { chave: chave(), id: contaDaFatura, versao: 1, parcela: 1, contaFinanceiraId: de, dia: hojeAgora, valorCentavos: 12_000 });
    expect((await erroDe(pagarFatura(cartao))).message).toContain("não com um cartão");
    expect((await pagarFatura(banco)).situacao).toBe("paga");
    // Pagar a fatura não paga de novo as compras dela.
    expect(await baixasEmVigor(ca!)).toBe(1);
    expect((await verContaAPagar(db, financeiro, { id: ca! })).situacao).toBe("paga");
    expect((await verContaAPagar(db, financeiro, { id: cb! })).situacao).toBe("a_aprovar");
    // O resultado do mês não soma a fatura, nem na competência (a conta dela) nem no caixa (o pagamento dela).
    const depois = { competencia: await resultadoDoMes(app, socio, { mes, regime: "competencia" }), caixa: await resultadoDoMes(app, socio, { mes, regime: "caixa" }) };
    expect(depois.competencia.operacao).toEqual(antes.competencia.operacao);
    expect(depois.caixa.operacao).toEqual(antes.caixa.operacao);
    const categoriaDaFatura = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'financeiras.fatura_cartao'`.execute(db)).rows[0]!.id;
    for (const r of [depois.competencia, depois.caixa]) expect(r.linhas.some((l) => l.chave === `cat.${categoriaDaFatura}`)).toBe(false);
    // A compra A sai UMA vez no caixa, no dia em que foi paga no cartão (o mês da entrada).
    const caixaDaCompra = await resultadoDoMes(app, socio, { mes: hoje.slice(0, 7), regime: "caixa" });
    const comida = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'custo.comida'`.execute(db)).rows[0]!.id;
    const deComida = (await sql<{ s: string }>`
      SELECT coalesce(sum(b.principal_centavos), 0)::text AS s FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar_versao v ON v.conta_id = b.conta_id AND v.versao = b.versao
      WHERE v.categoria_id = ${comida} AND to_char(b.dia, 'YYYY-MM') = ${hoje.slice(0, 7)} AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)`.execute(db)).rows[0]!.s;
    expect(caixaDaCompra.linhas.find((l) => l.chave === `cat.${comida}`)!.totalCentavos).toBe(-Number(deComida));
    // Um pagamento novo no cartão com o dia de ontem já vai para a fatura seguinte (a de antes fechou).
    await aprovarContaAPagar(db, dono, { id: cb!, versao: 1 });
    const pagoDepois = await pagarContaAPagar(app, financeiro, { chave: chave(), id: cb!, versao: 1, parcela: 1, contaFinanceiraId: cartao, dia: hoje, valorCentavos: 5_000 });
    expect(pagoDepois.baixas.find((x) => x.estorno === null)!.fatura).toMatchObject({ fechada: false });
    expect(pagoDepois.baixas.find((x) => x.estorno === null)!.fatura!.id).not.toBe(faturaId);
    await mudarFuso(FUSO);
  });

  it("a virada do dia no fuso da loja: a entrada às 23:59:59,999 entra na fatura que fecha hoje; a de 00:00, na do mês seguinte", { timeout: 90_000 }, async () => {
    const hoje = await hojeNaLoja();
    const cartao = await novoCartao(diaDoMes(hoje), 28);
    // A meia-noite de hoje no fuso da loja e o milésimo antes dela. A entrada é gravada direto (o instante não se escolhe pela
    // tela); o começo do financeiro vai para antes (só neste banco de teste).
    const meiaNoite = (await sql<{ t: string }>`SELECT (date_trunc('day', clock_timestamp() AT TIME ZONE ${FUSO}) AT TIME ZONE ${FUSO})::text AS t`.execute(db)).rows[0]!.t;
    const entradas: string[] = [];
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE fin_compra_inicio SET desde = ${meiaNoite}::timestamptz - interval '1 day'`.execute(trx);
      for (const instante of [sql`${meiaNoite}::timestamptz - interval '1 millisecond'`, sql`${meiaNoite}::timestamptz`]) {
        const m = (await sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, autor_id, fornecedor_id, criado_em) VALUES ('entrada', ${gerente.usuarioId}, ${fornecedor}, ${instante}) RETURNING id::text`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO estoque_entrada_item_informado (movimento_id, item_id, valor_centavos, linhas, linhas_sem_custo) SELECT ${m}::bigint, i.id, 3000, 1, 0 FROM estoque_item i WHERE i.ingrediente_id = ${carne}`.execute(trx);
        await sql`INSERT INTO estoque_entrada_pago (movimento_id, forma, conta_financeira_id, por) VALUES (${m}::bigint, 'cartao', ${cartao}, ${gerente.usuarioId})`.execute(trx);
        entradas.push(m);
      }
    });
    await lancarComprasRecebidas(worker);
    const [antes, depois] = await Promise.all(entradas.map(async (m) => (await verContaAPagar(db, financeiro, { id: (await contaDa(m))[0]! })).baixas[0]!));
    expect(antes!.dia).toBe(somar(hoje, -1));
    expect(antes!.fatura!.fechamento).toBe(hoje);
    expect(depois!.dia).toBe(hoje);
    const proximo = (await sql<{ d: string }>`SELECT to_char(fin_cartao_proximo_dia(${hoje}::date, ${diaDoMes(hoje)}), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    expect(depois!.fatura!.fechamento).toBe(proximo);
    expect(proximo.slice(0, 7) > hoje.slice(0, 7)).toBe(true);
    // A de hoje fecha hoje (o dia do fechamento chegou); a do mês seguinte, não.
    await fecharFaturasDoCartao(worker);
    const fs = (await listarFaturasDoCartao(app, financeiro)).faturas;
    expect(fs.find((x) => x.id === antes!.fatura!.id)!.fechada).toBe(true);
    expect(fs.find((x) => x.id === depois!.fatura!.id)!.fechada).toBe(false);
  });

  it("a retirada do sócio no cartão entra na fatura (sem o nome para quem não vê o movimento dos sócios); o aporte não entra no cartão", { timeout: 60_000 }, async () => {
    const hoje = await hojeNaLoja();
    const cartao = await novoCartao(diaDoMes(somar(hoje, 2)), 28);
    const r = await lancarMovimentoDoSocio(app, dono, { chave: chave(), socioId: dono.usuarioId, tipo: "retirada", valorCentavos: 3_300, dia: hoje, contaFinanceiraId: cartao, descricao: "Compra pessoal no cartão" });
    expect((await erroDe(lancarMovimentoDoSocio(app, dono, { chave: chave(), socioId: dono.usuarioId, tipo: "aporte", valorCentavos: 100, dia: hoje, contaFinanceiraId: cartao, descricao: "Aporte no cartão" }))).message).toContain("não no cartão de crédito");
    const doFinanceiro = (await listarFaturasDoCartao(app, financeiro)).faturas.find((x) => x.cartaoId === cartao)!;
    expect(doFinanceiro.itens).toEqual([expect.objectContaining({ tipo: "socio", valorCentavos: 3_300, descricao: "Item restrito aos sócios", por: null })]);
    expect(doFinanceiro.totalCentavos).toBe(3_300);
    const doSocio = (await listarFaturasDoCartao(app, dono)).faturas.find((x) => x.cartaoId === cartao)!;
    expect(doSocio.itens[0]!.descricao).toContain(dono.nome);
    // O estorno da retirada: crédito na mesma fatura.
    await estornarMovimentoDoSocio(app, dono, { id: r.id, motivo: "Não era no cartão" });
    expect((await listarFaturasDoCartao(app, financeiro)).faturas.find((x) => x.cartaoId === cartao)!.totalCentavos).toBe(0);
  });
});

describe("pago pelo sócio (D58 fechada)", () => {
  it("a entrada informa o sócio; o worker lança o aporte e a conta nasce paga; os sócios são avisados; o pagamento só sai com o estorno do aporte; depois a empresa paga uma vez", { timeout: 90_000 }, async () => {
    const hoje = await hojeNaLoja();
    const e = await compra(8_000, { pago: { forma: "socio", socioId: dono.usuarioId } });
    await Promise.all([1, 2].map(() => lancarComprasRecebidas(worker)));
    const [id] = await contaDa(e.movimentoId);
    const c = await verContaAPagar(db, financeiro, { id: id! });
    expect(c.situacao).toBe("paga");
    expect(c.pagaPeloSocio).toEqual({ socio: dono.nome, dia: hoje });
    expect(c.baixas).toHaveLength(1);
    expect(c.baixas[0]).toMatchObject({ contaFinanceiraId: null, socio: dono.nome, podeEstornar: false, principalCentavos: 8_000 });
    // O aporte, em nome de quem deu a entrada, no movimento dos sócios (só os sócios veem).
    const mov = (await verMovimentoDosSocios(app, dono)).movimentos.filter((m) => m.contaPagarId === id);
    expect(mov).toHaveLength(1);
    expect(mov[0]).toMatchObject({ tipo: "aporte", socioId: dono.usuarioId, valorCentavos: 8_000, dia: hoje, por: gerente.nome });
    const [aviso] = (await sql<{ texto: string; para: string[] }>`SELECT texto, para_cargos AS para FROM aviso WHERE tipo = 'fin.socio.aporte_na_entrada' AND (dados->>'contaId')::int = ${id!}`.execute(db)).rows;
    expect([...aviso!.para].sort()).toEqual(["dono", "gerente_geral", "programador"]);
    expect(aviso!.texto).toContain("Se não foi assim, estorne o aporte em Movimento dos sócios.");
    // A empresa não paga de novo, e o pagamento pelo sócio não se estorna sozinho.
    expect((await erroDe(pagarContaAPagar(app, financeiro, { chave: chave(), id: id!, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 8_000 }))).message).toContain("já foi paga com o dinheiro do sócio");
    expect((await erroDe(estornarPagamentoDaConta(app, socio, { baixaId: c.baixas[0]!.id, motivo: "Errado" }))).message).toContain("estorna o aporte");
    // O estorno do aporte: o pagamento pelo sócio sai junto; a conta volta a ficar a aprovar; a empresa paga uma vez só.
    await estornarMovimentoDoSocio(app, dono, { id: mov[0]!.id, motivo: "Foi pago no débito" });
    const aberta = await verContaAPagar(db, financeiro, { id: id! });
    expect(aberta.situacao).toBe("a_aprovar");
    expect(aberta.pagaPeloSocio).toBeNull();
    expect(aberta.baixas[0]!.estorno).toMatchObject({ motivo: "Aporte do sócio estornado: Foi pago no débito", por: dono.nome });
    await aprovarContaAPagar(db, dono, { id: id!, versao: 1 });
    const pagar = () => pagarContaAPagar(app, financeiro, { chave: chave(), id: id!, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 8_000 });
    const r = await Promise.allSettled([pagar(), pagar()]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await baixasEmVigor(id!)).toBe(1);
  });
});

describe("a corrida: a mesma compra paga ao mesmo tempo (a ordem das travas de sempre: a conta primeiro)", () => {
  it("cartão, banco e aporte ao mesmo tempo, 15 rodadas: um só entra em cada rodada, sem impasse", { timeout: 180_000 }, async () => {
    const hoje = await hojeNaLoja();
    const cartao = await novoCartao(diaDoMes(somar(hoje, 3)), 28);
    for (let i = 0; i < 15; i++) {
      const e = await compra(1_000 + i);
      await lancarComprasRecebidas(worker);
      const [id] = await contaDa(e.movimentoId);
      await aprovarContaAPagar(db, dono, { id: id!, versao: 1 });
      const pagar = (de: number, quem: Ator) => pagarContaAPagar(app, quem, { chave: chave(), id: id!, versao: 1, parcela: 1, contaFinanceiraId: de, dia: hoje, valorCentavos: 1_000 + i });
      const r = await Promise.allSettled([
        pagar(cartao, financeiro),
        pagar(banco, adm),
        lancarMovimentoDoSocio(app, socio, { chave: chave(), socioId: socio.usuarioId, tipo: "aporte", valorCentavos: 1_000 + i, dia: hoje, contaPagarId: id!, descricao: "Paguei a compra" }),
      ]);
      expect(r.filter((x) => x.status === "fulfilled"), `rodada ${i}`).toHaveLength(1);
      for (const x of r) if (x.status === "rejected") expect(String((x.reason as Error).message)).not.toMatch(/deadlock|impasse/i);
      expect(await baixasEmVigor(id!)).toBe(1);
    }
  });
});
