/**
 * O prazo de pagamento do fornecedor e a compra sem valor (E30; decisão 0079, D37 e D41 atualizadas; respostas do responsável de
 * 31/12/2026: "É possível isso ser manual? Daí combina direto com cada fornecedor." e "Pode gerar aviso."; migração 0231), contra
 * PostgreSQL real, num banco só deste arquivo (o worker avisa as compras sem valor de todas as entradas do banco), com a gestão e o
 * worker nos papéis de verdade (`erp_app` e `erp_worker`) e só dados fictícios.
 * Cobre: o "Vence em" vale acima de tudo; sem ele, o prazo do fornecedor (28 e 0 dias); sem prazo, 30 dias e o aviso "confira o
 * vencimento" (um por conta; sai sozinho quando a conta muda à mão ou é cancelada; a correção de custo não o resolve); a compra
 * sem nenhum custo não vira conta e avisa uma vez por entrada (sai sozinho quando o custo é informado e a conta nasce, ou quando a
 * entrada é desfeita); os textos não levam a lançar em dobro; dois workers ao mesmo tempo; a virada do dia no fuso da loja; o
 * cadastro do prazo (os limites, sem o campo fica como está) e quem vê.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { aparenciaDoAviso, destinoDoAviso } from "../src/central-de-alertas-comum";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import {
  aprovarContaAPagar,
  cancelarContaAPagar,
  CARGOS_DO_AVISO_DA_COMPRA,
  CARGOS_DO_AVISO_SEM_VALOR,
  estornarMovimentoDoSocio,
  estornarPagamentoDaConta,
  lancarMovimentoDoSocio,
  pagarContaAPagar,
  salvarContaFinanceira,
  centralDeAlertas,
  corrigirCustoDaEntrada,
  desfazerMovimento,
  lancarComprasRecebidas,
  listarFornecedores,
  mudarContaAPagar,
  registrarEntrada,
  salvarFornecedor,
  salvarIngrediente,
  TIPO_DO_AVISO_DA_COMPRA,
  verContaAPagar,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, bancoDoPapel } from "./apoio";

let compartilhado: Banco;
let iso: Awaited<ReturnType<typeof abrirBancoSoDoTeste>>;
let db: Banco;
let app: Banco;
let worker: Banco;
let outroWorker: Banco;
let gerente: Ator;
let socio: Ator;
let financeiro: Ator;
let cozinheira: Ator;
let adm: Ator;
let dono: Ator;
let hoje: string;
let fuso: string;
let carne: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `teste-prazo-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const dia = (d: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
const dataLonga = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

const fornecedorCom = async (prazoPagamentoDias: number | null | undefined) =>
  (await salvarFornecedor(app, socio, { nome: nome("Fornecedor fictício"), ...(prazoPagamentoDias === undefined ? {} : { prazoPagamentoDias }) })).id;
/** Uma compra de carne dada pelo gerente: com o custo (se vier), o fornecedor (se vier) e o "Vence em" (se vier). */
const compra = (fornecedorId: number | null, valorCentavos: number | undefined, extra: Record<string, unknown> = {}) =>
  registrarEntrada(app, gerente, {
    ...(fornecedorId === null ? {} : { fornecedorId }),
    notaNumero: `NF-${++n}`,
    itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", ...(valorCentavos === undefined ? {} : { valorCentavos }) }],
    ...extra,
  });
const contaDa = async (movimentoId: string) =>
  (await sql<{ conta_id: number }>`SELECT conta_id FROM fin_conta_pagar_compra WHERE movimento_id = ${movimentoId}::bigint`.execute(db)).rows.map((r) => r.conta_id);
type AvisoLido = { id: string; texto: string; prioridade: string; para: string[]; dados: Record<string, unknown>; resolvido: Date | null };
const avisosSemPrazo = async (contaId: number) =>
  (
    await sql<AvisoLido>`SELECT a.id::text AS id, a.texto, a.prioridade, a.para_cargos AS para, a.dados, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido
      FROM fin_compra_sem_prazo_aviso s JOIN aviso a ON a.id = s.aviso_id WHERE s.conta_id = ${contaId}`.execute(db)
  ).rows;
const avisosSemValor = async (movimentoId: string) =>
  (
    await sql<AvisoLido>`SELECT a.id::text AS id, a.texto, a.prioridade, a.para_cargos AS para, a.dados, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido
      FROM fin_compra_sem_valor_aviso s JOIN aviso a ON a.id = s.aviso_id WHERE s.movimento_id = ${movimentoId}::bigint`.execute(db)
  ).rows;
const vencimentoDa = async (movimentoId: string) => (await verContaAPagar(app, financeiro, { id: (await contaDa(movimentoId))[0]! })).atual.parcelas[0]!.vencimento;

beforeAll(async () => {
  compartilhado = bancoDeTeste();
  iso = await abrirBancoSoDoTeste(compartilhado, "prazofornecedor");
  db = iso.isolado;
  app = await bancoDoPapel(db, "erp_app", iso.url);
  worker = await bancoDoPapel(db, "erp_worker", iso.url);
  outroWorker = await bancoDoPapel(db, "erp_worker", iso.url);
  gerente = await atorDoCargo(db, "gerente");
  socio = await atorDoCargo(db, "gerente_geral");
  financeiro = await atorDoCargo(db, "financeiro");
  cozinheira = await atorDoCargo(db, "cozinheira");
  adm = await atorDoCargo(db, "administrador");
  dono = await atorDoCargo(db, "dono");
  const u = (await sql<{ d: string; f: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d, fuso_horario AS f FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!;
  hoje = u.d;
  fuso = u.f;
  carne = (await salvarIngrediente(app, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
});
afterAll(async () => {
  await Promise.all([app.destroy(), worker.destroy(), outroWorker.destroy()]);
  await iso.fechar();
  await compartilhado.destroy();
});

describe("o prazo de pagamento do fornecedor (D37 atualizada)", () => {
  it('o "Vence em" vale acima de tudo; sem ele, o prazo do fornecedor; sem prazo, 30 dias e o aviso para conferir', { timeout: 120_000 }, async () => {
    const com28 = await fornecedorCom(28);
    const com0 = await fornecedorCom(0);
    const semPrazo = await fornecedorCom(null);
    const pelo28 = await compra(com28, 10_000);
    const pelo0 = await compra(com0, 10_000);
    const digitado = await compra(com28, 10_000, { venceEm: dia(5) });
    const digitadoSemPrazo = await compra(semPrazo, 10_000, { venceEm: dia(7) });
    const padrao = await compra(semPrazo, 10_000);
    await lancarComprasRecebidas(worker);
    expect(await vencimentoDa(pelo28.movimentoId)).toBe(dia(28));
    expect(await vencimentoDa(pelo0.movimentoId)).toBe(hoje);
    expect(await vencimentoDa(digitado.movimentoId)).toBe(dia(5));
    expect(await vencimentoDa(digitadoSemPrazo.movimentoId)).toBe(dia(7));
    expect(await vencimentoDa(padrao.movimentoId)).toBe(dia(30));
    // Só a do fornecedor sem prazo, sem "Vence em", avisa.
    for (const e of [pelo28, pelo0, digitado, digitadoSemPrazo]) expect(await avisosSemPrazo((await contaDa(e.movimentoId))[0]!), e.movimentoId).toEqual([]);
    const contaPadrao = (await contaDa(padrao.movimentoId))[0]!;
    const [a] = await avisosSemPrazo(contaPadrao);
    const nomeDoFornecedor = (await listarFornecedores(app, socio)).find((f) => f.id === semPrazo)!.nome;
    // Cita a conta (o número da lista) e a compra (revisão do PR 789, L3); não manda lançar nada.
    expect(a!.texto).toBe(
      `Confira o vencimento da conta nº ${contaPadrao} (compra de ${nomeDoFornecedor} em ${dataLonga(hoje)}): o fornecedor não tem prazo cadastrado. Mude o vencimento desta conta, se precisar, e cadastre o prazo no fornecedor para as próximas.`,
    );
    expect(a!.texto).not.toMatch(/lance|lançar|à mão/i);
    expect(a).toMatchObject({ prioridade: "normal", resolvido: null, dados: { contaId: contaPadrao, entradaId: padrao.movimentoId, vencimento: dia(30) } });
    expect([...a!.para].sort()).toEqual([...CARGOS_DO_AVISO_DA_COMPRA].sort());
    // De novo: nada novo (um por conta).
    await lancarComprasRecebidas(worker);
    expect(await avisosSemPrazo(contaPadrao)).toHaveLength(1);
    // A auditoria da conta guarda de onde veio o vencimento.
    const auditado = (await sql<{ de: string; prazo: number | null }>`SELECT detalhes->>'vencimentoDe' AS de, (detalhes->>'prazoDoFornecedorDias')::int AS prazo FROM auditoria
      WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String((await contaDa(pelo28.movimentoId))[0]!)} AND detalhes->>'operacao' = 'lancar_conta_a_pagar'`.execute(db)).rows;
    expect(auditado).toEqual([{ de: "fornecedor", prazo: 28 }]);
  });

  it('o aviso "confira o vencimento" sai sozinho quando a conta é paga inteira ou pelo sócio; pagar em parte não; o estorno faz voltar (L2)', { timeout: 120_000 }, async () => {
    const semPrazo = await fornecedorCom(null);
    const paga = await compra(semPrazo, 2_000);
    const doSocio = await compra(semPrazo, 3_000);
    await lancarComprasRecebidas(worker);
    const contaPaga = (await contaDa(paga.movimentoId))[0]!;
    const contaDoSocio = (await contaDa(doSocio.movimentoId))[0]!;
    const resolvido = async (contaId: number) => (await avisosSemPrazo(contaId))[0]!.resolvido;
    // A conta da compra nasce a aprovar; o gerente lançou (D43): outro sócio aprova.
    await aprovarContaAPagar(app, socio, { id: contaPaga, versao: 1 });
    const nomeDoBanco = nome("Banco do prazo");
    const banco = (await salvarContaFinanceira(app, adm, { tipo: "banco", nome: nomeDoBanco })).contas.find((x) => x.nome === nomeDoBanco)!.id;
    const pagar = (valorCentavos: number) => pagarContaAPagar(app, financeiro, { chave: chave(), id: contaPaga, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos });
    await pagar(1_500);
    expect(await resolvido(contaPaga)).toBeNull();
    const resto = (await pagar(500)).baixas.find((b) => b.principalCentavos === 500)!;
    expect(await resolvido(contaPaga)).toBeInstanceOf(Date);
    await estornarPagamentoDaConta(app, financeiro, { baixaId: resto.id, motivo: "Pagou a conta errada" });
    expect(await resolvido(contaPaga)).toBeNull();
    // Paga pelo sócio (aporte em vigor, D58): resolve; o aporte estornado faz voltar.
    const m = await lancarMovimentoDoSocio(app, dono, {
      chave: chave(),
      socioId: dono.usuarioId,
      tipo: "aporte",
      valorCentavos: 3_000,
      dia: hoje,
      contaFinanceiraId: null,
      contaPagarId: contaDoSocio,
      descricao: "Compra paga pelo sócio investidor",
    });
    expect(await resolvido(contaDoSocio)).toBeInstanceOf(Date);
    await estornarMovimentoDoSocio(app, dono, { id: m.id, motivo: "Foi lançado na conta errada" });
    expect(await resolvido(contaDoSocio)).toBeNull();
  });

  it('o aviso "confira o vencimento" sai sozinho quando o financeiro muda a conta à mão ou a cancela; a correção de custo não o resolve', { timeout: 120_000 }, async () => {
    const semPrazo = await fornecedorCom(null);
    const mudar = await compra(semPrazo, 2_000);
    const cancelar = await compra(semPrazo, 3_000);
    await lancarComprasRecebidas(worker);
    const contaMudar = (await contaDa(mudar.movimentoId))[0]!;
    const contaCancelar = (await contaDa(cancelar.movimentoId))[0]!;
    // A correção de custo dá uma versão nova pela compra: não é a conferência do vencimento.
    await corrigirCustoDaEntrada(app, socio, { movimentoId: mudar.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 2_500 }] });
    await lancarComprasRecebidas(worker);
    const atual = await verContaAPagar(app, financeiro, { id: contaMudar });
    expect(atual.atual.valorCentavos).toBe(2_500);
    expect((await avisosSemPrazo(contaMudar))[0]!.resolvido).toBeNull();
    await mudarContaAPagar(app, financeiro, {
      chave: chave(),
      id: contaMudar,
      versao: atual.atual.versao,
      motivo: "Vencimento combinado com o fornecedor",
      categoriaId: atual.atual.categoriaId,
      fornecedorId: atual.atual.fornecedorId,
      descricao: atual.atual.descricao,
      competencia: atual.atual.competencia,
      parcelas: [{ vencimento: dia(14), valorCentavos: 2_500 }],
    });
    expect((await avisosSemPrazo(contaMudar))[0]!.resolvido).toBeInstanceOf(Date);
    await cancelarContaAPagar(app, financeiro, { id: contaCancelar, motivo: "Compra lançada em dobro na nota" });
    expect((await avisosSemPrazo(contaCancelar))[0]!.resolvido).toBeInstanceOf(Date);
    const resolvidos = (await centralDeAlertas(app, financeiro)).cartoes.filter((c) => c.tipo === TIPO_DO_AVISO_DA_COMPRA.sem_prazo && c.estado === "resolvido");
    expect(resolvidos.length).toBeGreaterThanOrEqual(2);
  });

  it("o cadastro do prazo: de 0 a 180, inteiro; sem o campo fica como está; vazio tira; quem só vê cadastros também vê o prazo", { timeout: 60_000 }, async () => {
    const id = await fornecedorCom(45);
    for (const ruim of [181, -1, 1.5, "30"])
      expect((await erroDe(salvarFornecedor(app, socio, { id, nome: nome("Fornecedor fictício"), prazoPagamentoDias: ruim }))).codigo, String(ruim)).toBe("dados_invalidos");
    const nomeAtual = (await listarFornecedores(app, socio)).find((f) => f.id === id)!.nome;
    // Sem o campo (quem não o manda): fica como está.
    expect((await salvarFornecedor(app, socio, { id, nome: nomeAtual, prazoEntregaDias: 2 })).prazoPagamentoDias).toBe(45);
    expect((await salvarFornecedor(app, socio, { id, nome: nomeAtual, prazoPagamentoDias: 180 })).prazoPagamentoDias).toBe(180);
    expect((await salvarFornecedor(app, socio, { id, nome: nomeAtual, prazoPagamentoDias: null })).prazoPagamentoDias).toBeNull();
    await salvarFornecedor(app, socio, { id, nome: nomeAtual, prazoPagamentoDias: 21 });
    expect((await listarFornecedores(app, cozinheira)).find((f) => f.id === id)!.prazoPagamentoDias).toBe(21);
    expect((await erroDe(salvarFornecedor(app, cozinheira, { id, nome: nomeAtual, prazoPagamentoDias: 7 }))).codigo).toBe("sem_permissao");
  });
});

describe("a compra sem valor (D41 atualizada)", () => {
  it("não vira conta e avisa uma vez por entrada; sem fornecedor ou com custo, não; sai sozinho quando o custo é informado e a conta nasce", { timeout: 120_000 }, async () => {
    const f = await fornecedorCom(10);
    const semValor = await compra(f, undefined);
    const semFornecedor = await compra(null, undefined);
    const comValor = await compra(f, 1_000);
    const r = await lancarComprasRecebidas(worker);
    expect(r.semValor).toBeGreaterThanOrEqual(1);
    expect(await contaDa(semValor.movimentoId)).toEqual([]);
    const [a] = await avisosSemValor(semValor.movimentoId);
    const nomeDoFornecedor = (await listarFornecedores(app, socio)).find((x) => x.id === f)!.nome;
    // Revisão do PR 789, L1: pede o custo ao gerente ou ao administrador e diz para NÃO lançar à mão (a conta entraria em dobro);
    // sem valor nenhum no texto. Prioridade normal; o gerente também recebe (L5).
    expect(a!.texto).toBe(
      `A compra de ${nomeDoFornecedor} em ${dataLonga(hoje)} entrou sem valor e não virou conta a pagar. Peça ao gerente ou ao administrador para informar o custo na entrada. Não lance a conta à mão: ela nasce sozinha quando o custo for informado.`,
    );
    expect(a!.texto.replace("Não lance a conta à mão", "")).not.toMatch(/lance|lançar|à mão|R\$/i);
    expect(a).toMatchObject({ prioridade: "normal", resolvido: null, dados: { entradaId: semValor.movimentoId } });
    expect([...a!.para].sort()).toEqual([...CARGOS_DO_AVISO_DA_COMPRA, "gerente"].sort());
    expect([...CARGOS_DO_AVISO_SEM_VALOR].sort()).toEqual(["administrador", "dono", "financeiro", "gerente", "gerente_geral", "programador"]);
    expect(await avisosSemValor(semFornecedor.movimentoId)).toEqual([]);
    expect(await avisosSemValor(comValor.movimentoId)).toEqual([]);
    // De novo: nada novo (um por entrada).
    expect((await lancarComprasRecebidas(worker)).semValor).toBe(0);
    expect(await avisosSemValor(semValor.movimentoId)).toHaveLength(1);
    // O financeiro vê, com o botão para Contas a pagar; o gerente (não sócio) também vê, com o botão para as compras do estoque,
    // onde informa o custo (L5).
    const doAviso = async (quem: Ator) => (await centralDeAlertas(app, quem)).cartoes.filter((c) => c.chave === `aviso-${a!.id}`);
    expect(await doAviso(gerente)).toMatchObject([{ titulo: "Compra sem valor", estado: "aberto", acao: { caminho: "/estoque/compras" } }]);
    expect(await doAviso(financeiro)).toMatchObject([{ titulo: "Compra sem valor", estado: "aberto", acao: { caminho: "/financeiro/contas-a-pagar" } }]);
    // O custo informado na entrada: a conta nasce e o aviso sai sozinho.
    await corrigirCustoDaEntrada(app, socio, { movimentoId: semValor.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 4_200 }] });
    await lancarComprasRecebidas(worker);
    expect(await contaDa(semValor.movimentoId)).toHaveLength(1);
    expect((await avisosSemValor(semValor.movimentoId))[0]!.resolvido).toBeInstanceOf(Date);
    expect(await doAviso(financeiro)).toMatchObject([{ estado: "resolvido" }]);
    expect(await doAviso(gerente)).toMatchObject([{ estado: "resolvido" }]);
  });

  it("o custo informado como R$ 0,00 (bonificação, brinde) não avisa nem vira conta; com uma linha a zero e outra sem custo, também não (L4)", { timeout: 90_000 }, async () => {
    const f = await fornecedorCom(10);
    const zero = await compra(f, 0);
    const misto = await registrarEntrada(app, gerente, {
      fornecedorId: f,
      notaNumero: `NF-${++n}`,
      itens: [
        { ingredienteId: carne, quantidade: "500", local: "guardado", valorCentavos: 0 },
        { ingredienteId: carne, quantidade: "500", local: "guardado" },
      ],
    });
    const semNada = await compra(f, undefined);
    await lancarComprasRecebidas(worker);
    for (const e of [zero, misto]) {
      expect(await contaDa(e.movimentoId), e.movimentoId).toEqual([]);
      expect(await avisosSemValor(e.movimentoId), e.movimentoId).toEqual([]);
    }
    // A sem nenhum custo, ao lado, avisa.
    expect(await avisosSemValor(semNada.movimentoId)).toHaveLength(1);
  });

  it("a entrada sem valor desfeita: o aviso sai sozinho; a desfeita antes da volta nem avisa", { timeout: 90_000 }, async () => {
    const f = await fornecedorCom(10);
    const depois = await compra(f, undefined);
    const antes = await compra(f, undefined);
    await desfazerMovimento(app, socio, { movimentoId: antes.movimentoId, observacao: "Entrada errada" });
    await lancarComprasRecebidas(worker);
    expect(await avisosSemValor(antes.movimentoId)).toEqual([]);
    expect((await avisosSemValor(depois.movimentoId))[0]!.resolvido).toBeNull();
    await desfazerMovimento(app, socio, { movimentoId: depois.movimentoId, observacao: "Não chegou" });
    expect((await avisosSemValor(depois.movimentoId))[0]!.resolvido).toBeInstanceOf(Date);
  });
});

describe("a fila dos avisos da compra sem valor", () => {
  it("não entope: com 200 já avisadas, a nova é avisada na volta seguinte", { timeout: 240_000 }, async () => {
    const f = await fornecedorCom(null);
    for (let lote = 0; lote < 20; lote++) await Promise.all(Array.from({ length: 10 }, () => compra(f, undefined)));
    await lancarComprasRecebidas(worker);
    const nova = await compra(f, undefined);
    await lancarComprasRecebidas(worker);
    expect(await avisosSemValor(nova.movimentoId)).toHaveLength(1);
  });
});

describe("concorrência e o dia da loja", () => {
  it("dois workers ao mesmo tempo: um aviso por entrada sem valor e uma conta (e um aviso) por compra sem prazo", { timeout: 120_000 }, async () => {
    const semPrazo = await fornecedorCom(null);
    const semValor = await Promise.all([1, 2, 3].map(() => compra(semPrazo, undefined)));
    const contas = await Promise.all([1, 2].map(() => compra(semPrazo, 1_500)));
    await Promise.all([worker, outroWorker, worker, outroWorker].map((w) => lancarComprasRecebidas(w)));
    for (const e of semValor) expect(await avisosSemValor(e.movimentoId), e.movimentoId).toHaveLength(1);
    for (const e of contas) {
      const ids = await contaDa(e.movimentoId);
      expect(ids, e.movimentoId).toHaveLength(1);
      expect(await avisosSemPrazo(ids[0]!), e.movimentoId).toHaveLength(1);
    }
    const total = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = ${TIPO_DO_AVISO_DA_COMPRA.sem_valor} AND dados->>'entradaId' = ANY(${semValor.map((e) => e.movimentoId)}::text[])`.execute(db)).rows[0]!.n;
    expect(total).toBe(3);
  });

  it("a virada do dia no fuso da loja: a entrada das 23h59 e a da 0h01 contam o prazo de dias diferentes (e o aviso diz o dia da loja)", { timeout: 90_000 }, async () => {
    const f = await fornecedorCom(10);
    const g = await fornecedorCom(10);
    const noite = await compra(f, 1_000);
    const madrugada = await compra(f, 1_000);
    const semValor = await compra(g, undefined);
    // As entradas (e o começo do financeiro) em horas fixas perto da meia-noite, só neste banco.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE fin_compra_inicio SET desde = least(desde, '2026-12-01'::timestamptz)`.execute(trx);
      await sql`UPDATE estoque_movimento SET criado_em = ('2026-12-10 23:59:00'::timestamp AT TIME ZONE ${fuso}) WHERE id IN (${noite.movimentoId}::bigint, ${semValor.movimentoId}::bigint)`.execute(trx);
      await sql`UPDATE estoque_movimento SET criado_em = ('2026-12-11 00:01:00'::timestamp AT TIME ZONE ${fuso}) WHERE id = ${madrugada.movimentoId}::bigint`.execute(trx);
    });
    await lancarComprasRecebidas(worker);
    expect(await vencimentoDa(noite.movimentoId)).toBe("2026-12-20");
    expect(await vencimentoDa(madrugada.movimentoId)).toBe("2026-12-21");
    expect((await avisosSemValor(semValor.movimentoId))[0]!.texto).toContain(" em 10/12/2026 entrou sem valor");
  });

  it("os dois tipos no catálogo: título, ícone e os destinos (Contas a pagar; o gerente, nas compras do estoque)", () => {
    for (const tipo of [TIPO_DO_AVISO_DA_COMPRA.sem_prazo, TIPO_DO_AVISO_DA_COMPRA.sem_valor]) {
      expect(aparenciaDoAviso(tipo, "alerta").titulo, tipo).not.toBe("Aviso");
      expect(destinoDoAviso("financeiro", tipo, "alerta", {}).destino?.caminho, tipo).toBe("/financeiro/contas-a-pagar");
    }
    // O "confira o vencimento" é só de quem vê o financeiro; o da compra sem valor leva o gerente às compras do estoque (L5).
    expect(destinoDoAviso("gerente", TIPO_DO_AVISO_DA_COMPRA.sem_prazo, "alerta", {}).visivel).toBe(false);
    expect(destinoDoAviso("gerente", TIPO_DO_AVISO_DA_COMPRA.sem_valor, "alerta", {}).destino?.caminho).toBe("/estoque/compras");
  });
});
