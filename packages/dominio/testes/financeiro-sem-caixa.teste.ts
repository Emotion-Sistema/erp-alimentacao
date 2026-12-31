/**
 * Os pagamentos sem caixa no financeiro (E30 PR 10, a T6a; decisão 0079, adendo do PR 10; H17; migração 0224), contra
 * PostgreSQL real, num banco só deste arquivo (o worker lança os dias de todos os pagamentos sem caixa do banco), com a gestão
 * e o worker nos papéis de verdade (`erp_app` e `erp_worker`) e só dados fictícios. Regra crítica de DINHEIRO.
 * Cobre: o critério da T6 (a soma do lançado = a soma dos pagamentos e devoluções do dia), pelo caminho de verdade da loja
 * online (Pix e cartão pagos, o cancelamento com a devolução confirmada pelo provedor); o dia entra só depois de terminar, no
 * fuso da loja, com a hora fixa perto da meia-noite; o que chega depois entra só pela diferença (compensação), nunca relançando
 * o dia; a devolução no dia em que o provedor confirma; o totem e o convênio online; dois workers ao mesmo tempo; o erro
 * passageiro, as 3 falhas (o dia continua na fila), as 24 horas e os textos dos avisos (nenhum leva a lançar à mão); o
 * Faturamento e a origem de cada número; quem vê.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import {
  alvoDoDiaSemCaixa,
  cancelarPedidoOnlinePago,
  CARGOS_DO_AVISO_SEM_CAIXA,
  faturamentoDoPeriodo,
  lancarPagamentosSemCaixa,
  MINUTOS_DEPOIS_DO_FIM_DO_DIA,
  origemDoFaturamento,
  origemDoDiaSemCaixa,
  pagarPedidoOnline,
  pode,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  registrarFalhaSemCaixa,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  TIPO_DO_AVISO_SEM_CAIXA,
  tratarAvisoPix,
  type Ator,
  type ProvedoresOnline,
} from "../src/index";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import { aparenciaDoAviso, comoSaiDoAviso, destinoDoAviso } from "../src/central-de-alertas-comum";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import { erroDe } from "./ajudas";
import { abrirBancoSoDoTeste, abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, conferenciaDoWorker, telefoneDeTeste } from "./apoio";

let compartilhado: Banco;
let iso: Awaited<ReturnType<typeof abrirBancoSoDoTeste>>;
let db: Banco;
let worker: Banco;
let outroWorker: Banco;
let app: Banco;
let socio: Ator;
let financeiro: Ator;
let gerente: Ator;
let unidade: number;
let fuso: string;
let prato: number;
let pix: ProvedorPixSimulado;
let cartao: ProvedorCartaoSimulado;
let provedores: ProvedoresOnline;
const sufixo = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };

beforeAll(async () => {
  compartilhado = bancoDeTeste();
  iso = await abrirBancoSoDoTeste(compartilhado, "semcaixa");
  db = iso.isolado;
  await abrirSempre(db);
  worker = await bancoDoPapel(db, "erp_worker", iso.url);
  outroWorker = await bancoDoPapel(db, "erp_worker", iso.url);
  app = await bancoDoPapel(db, "erp_app", iso.url);
  socio = await atorDoCargo(db, "gerente_geral");
  financeiro = await atorDoCargo(db, "financeiro");
  gerente = await atorDoCargo(db, "gerente");
  unidade = socio.unidadeId!;
  fuso = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!.f;
  const cat = (await salvarCategoria(db, socio, { nome: `Sem caixa ${sufixo}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa sem caixa ${sufixo}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: `Carne sem caixa ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: `Burger sem caixa ${sufixo}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  cartao = new ProvedorCartaoSimulado(db);
  provedores = { pix, cartao };
});
afterAll(async () => {
  await app?.destroy();
  await outroWorker?.destroy();
  await worker?.destroy();
  await iso?.fechar();
  await compartilhado?.destroy();
});

// ---------------------------------------------------------------- relógio e dias da loja

/** O instante `hora` (HH:MM:SS.mmm) do dia `dia` no fuso da loja. */
const naLoja = async (dia: string, hora: string) => (await sql<{ t: Date }>`SELECT (${dia}::date + ${hora}::time) AT TIME ZONE ${fuso} AS t`.execute(db)).rows[0]!.t;
const hoje = async () => (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE ${fuso})::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
const maisDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** O instante `minutos` depois do fim do `dia` (a meia-noite do seguinte), no fuso da loja: o worker com a hora fixa. A folga é de 10 minutos (D62). */
const depoisDoFim = async (dia: string, minutos = 10) => new Date((await naLoja(maisDias(dia, 1), "00:00")).getTime() + minutos * 60_000);

// ---------------------------------------------------------------- o caminho de verdade da loja online

const corpo = (quantidade: number, extra: Record<string, unknown> = {}) => ({
  chave: `semcaixa-${randomUUID()}`,
  receber: "retirada",
  itens: [{ produtoId: prato, quantidade }],
  cliente: { nome: "Cliente Sem Caixa Teste", telefone: telefoneDeTeste() },
  forma: "pix",
  totalVistoCentavos: 2500 * quantidade,
  ...extra,
});
const doCarrinho = async (chave: string) =>
  (
    await sql<{ pagamento: number; pedido: number; txid: string | null }>`
      SELECT lp.id AS pagamento, o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
/** Um pedido online pago por Pix (o banco confirmou pelo aviso assinado). */
async function pixPago(quantidade: number) {
  const c = corpo(quantidade);
  await pagarPedidoOnline(db, c, { contaId: null }, pix);
  const x = await doCarrinho(c.chave);
  const { aviso } = await pix.pagar(x.txid!);
  expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["pago"]);
  return x;
}
/** Um pedido online pago com cartão (o worker confere na operadora). */
async function cartaoPago(quantidade: number) {
  const c = { ...corpo(quantidade, { forma: "cartao" }), cartaoToken: `SIMTOKA${randomUUID().replace(/-/g, "").slice(0, 24)}` };
  const r = await pagarPedidoOnline(db, c, { contaId: null, conferencia: conferenciaDoWorker(worker, { pix, cartao }) }, pix, cartao);
  expect(r.pedido.situacao).toBe("pago");
  return doCarrinho(c.chave);
}

// ---------------------------------------------------------------- fatos fictícios (só neste banco, gatilhos desligados)

/** Um pagamento sem caixa no instante `em`: o cartão presencial do totem, o cartão online, ou a fatura do convênio online. */
async function fatoFicticio(o: { em: Date; valor: number; ponto: "online" | "totem"; fatura?: boolean }): Promise<number> {
  return db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const pedido = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidade}, 'retirada', ${o.ponto === "online" ? "delivery" : "loja"}, ${socio.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lojaPedido = (
      await sql<{ id: number }>`
        INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos, ponto_de_venda, totem_id,
          convenio_id, convenio_pessoa_id, fatura_centavos)
        VALUES (${pedido}, ${`semcaixa-${randomUUID()}`}, 'retirada', ${o.valor + (o.fatura ? 100 : 0)}, 0, ${o.fatura ? 100 : 0}, ${o.fatura ? "convenio" : null}, ${o.valor},
          ${o.ponto}, ${o.ponto === "totem" ? 1 : null}, ${o.fatura ? 1 : null}, ${o.fatura ? 1 : null}, ${o.fatura ? o.valor : 0})
        RETURNING id`.execute(trx)
    ).rows[0]!.id;
    if (o.fatura)
      return (
        await sql<{ id: number }>`
          INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id, em)
          VALUES (${pedido}, NULL, 'fatura_empresa', ${o.valor}, ${`fatura-semcaixa-${lojaPedido}`}, NULL, ${lojaPedido}, 1, 1, ${o.em}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
    const lp = (
      await sql<{ id: number }>`
        INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
        VALUES (${lojaPedido}, ${o.ponto === "totem" ? "cartao_presencial" : "cartao"}, 'simulador', ${o.valor}, 'pago', ${`SC${lojaPedido}X${randomUUID().slice(0, 8)}`.replace(/-/g, "")},
          ${`SC${lojaPedido}P${randomUUID().slice(0, 8)}`.replace(/-/g, "")}, ${o.valor}, ${o.em}, ${o.em}, 'pago') RETURNING id`.execute(trx)
    ).rows[0]!.id;
    return (
      await sql<{ id: number }>`
        INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em)
        VALUES (${pedido}, NULL, 'credito', ${o.valor}, ${`loja-pagamento-semcaixa-${lp}`}, NULL, ${lp}, ${o.em}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
  });
}

// ---------------------------------------------------------------- leituras

/** O critério da T6 para um dia e canal: a soma do lançado (todas as versões) e a soma dos pagamentos e devoluções do dia. */
async function somasDoDia(dia: string, canal: "online" | "totem") {
  const r = (
    await sql<{ lancado: string | null; fatos: string | null; pendentes: number; versoes: number | null }>`
      SELECT (SELECT sum(li.valor_centavos)::text FROM fin_lancamento f JOIN fin_lancamento_linha li ON li.lancamento_id = f.id
              WHERE f.origem_tipo = 'sem_caixa_dia' AND f.origem_id = ${origemDoDiaSemCaixa({ unidadeId: unidade, dia, canal })}) AS lancado,
        (SELECT sum(f.valor_centavos)::text FROM fin_sem_caixa_fato f WHERE f.unidade_id = ${unidade} AND f.dia = ${dia}::date AND f.canal_do_dia = ${canal}) AS fatos,
        (SELECT count(*)::int FROM fin_sem_caixa_fato f WHERE f.unidade_id = ${unidade} AND f.dia = ${dia}::date AND f.canal_do_dia = ${canal}
           AND NOT EXISTS (SELECT 1 FROM fin_lancamento_sem_caixa k WHERE k.tipo = f.tipo AND k.pagamento_id = f.pagamento_id)) AS pendentes,
        (SELECT max(versao) FROM fin_lancamento WHERE origem_tipo = 'sem_caixa_dia' AND origem_id = ${origemDoDiaSemCaixa({ unidadeId: unidade, dia, canal })}) AS versoes`.execute(db)
  ).rows[0]!;
  return { lancado: Number(r.lancado ?? 0), fatos: Number(r.fatos ?? 0), pendentes: r.pendentes, versoes: r.versoes ?? 0 };
}
const linhasDaVersao = async (dia: string, canal: "online" | "totem", versao: number) =>
  (
    await sql<{ tipo: string; forma: string; canal: string; quantidade: number; valor: number }>`
      SELECT li.tipo, li.forma, li.canal, li.quantidade, li.valor_centavos::int AS valor FROM fin_lancamento f JOIN fin_lancamento_linha li ON li.lancamento_id = f.id
      WHERE f.origem_tipo = 'sem_caixa_dia' AND f.origem_id = ${origemDoDiaSemCaixa({ unidadeId: unidade, dia, canal })} AND f.versao = ${versao}
      ORDER BY 1, 2, 3`.execute(db)
  ).rows;
const avisosDoDia = async (dia: string, canal: "online" | "totem") =>
  (
    await sql<{ tipo: string; texto: string; para_cargos: string[]; resolvido: Date | null }>`
      SELECT a.tipo, a.texto, a.para_cargos, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM aviso a
      WHERE a.tipo LIKE 'fin.sem_caixa.%' AND a.dados->>'origem' = ${origemDoDiaSemCaixa({ unidadeId: unidade, dia, canal })} ORDER BY a.id`.execute(db)
  ).rows;
const tentativas = async (dia: string, canal: "online" | "totem") =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_automatico_tentativa WHERE origem = 'sem_caixa_dia' AND alvo = ${alvoDoDiaSemCaixa({ unidadeId: unidade, dia, canal }).toString()}::bigint`.execute(db)).rows[0]!.n;
/** Recua as tentativas de um dia (só neste banco, gatilhos desligados): o tempo das esperas "passa". */
async function recuarTentativas(dia: string, canal: "online" | "totem", minutos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE fin_automatico_tentativa SET em = em - make_interval(mins => ${minutos}) WHERE origem = 'sem_caixa_dia' AND alvo = ${alvoDoDiaSemCaixa({ unidadeId: unidade, dia, canal }).toString()}::bigint`.execute(trx);
  });
}

describe("o critério da T6: a soma do lançado é a soma dos pagamentos e devoluções do dia", () => {
  it("pelo caminho de verdade: Pix e cartão pagos e um cancelado com a devolução confirmada; o dia só depois de terminar; o que chega depois só pela diferença", { timeout: 120_000 }, async () => {
    const dia = await hoje();
    const p1 = await pixPago(2);
    const p2 = await cartaoPago(1);
    const p3 = await pixPago(3);
    // O cancelamento pela gerência devolve pelo provedor; a devolução entra no dia em que o provedor confirma (hoje).
    const cancelado = await cancelarPedidoOnlinePago(db, socio, { pedidoId: p3.pedido, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancelar-${randomUUID()}` }, provedores);
    expect(cancelado.devolucao?.situacao).toBe("estornado");
    // Com o dia aberto, nada entra (nem com o relógio 1 minuto antes da folga depois da meia-noite).
    expect(await lancarPagamentosSemCaixa(worker)).toMatchObject({ lancados: 0, compensacoes: 0 });
    expect(MINUTOS_DEPOIS_DO_FIM_DO_DIA).toBe(10);
    expect(await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(dia, 9) })).toMatchObject({ lancados: 0 });
    expect((await somasDoDia(dia, "online")).versoes).toBe(0);
    // Depois da folga, o dia entra uma vez: as vendas por forma e a devolução (negativa), no canal da loja online.
    expect(await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(dia) })).toMatchObject({ lancados: 1, compensacoes: 0, falhas: 0 });
    expect(await linhasDaVersao(dia, "online", 1)).toEqual([
      { tipo: "estorno_venda", forma: "pix", canal: "delivery", quantidade: 1, valor: -7500 },
      { tipo: "venda", forma: "credito", canal: "delivery", quantidade: 1, valor: 2500 },
      { tipo: "venda", forma: "pix", canal: "delivery", quantidade: 2, valor: 12_500 },
    ]);
    expect(await somasDoDia(dia, "online")).toEqual({ lancado: 7500, fatos: 7500, pendentes: 0, versoes: 1 });
    // De novo: nada (idempotente).
    expect(await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(dia) })).toMatchObject({ lancados: 0, compensacoes: 0 });
    // Um pagamento que chega depois de o dia ter entrado (aqui, gravado depois do lançamento): só ele, numa versão nova.
    await pixPago(1);
    expect(await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(dia) })).toMatchObject({ lancados: 0, compensacoes: 1 });
    expect(await linhasDaVersao(dia, "online", 2)).toEqual([{ tipo: "venda", forma: "pix", canal: "delivery", quantidade: 1, valor: 2500 }]);
    expect(await somasDoDia(dia, "online")).toEqual({ lancado: 10_000, fatos: 10_000, pendentes: 0, versoes: 2 });
    const motivo = (await sql<{ natureza: string; motivo: string | null }>`SELECT natureza, motivo FROM fin_lancamento WHERE origem_tipo = 'sem_caixa_dia' AND origem_id = ${origemDoDiaSemCaixa({ unidadeId: unidade, dia, canal: "online" })} AND versao = 2`.execute(db)).rows[0];
    expect(motivo).toEqual({ natureza: "compensacao", motivo: expect.stringMatching(/entra só o que faltava/) });
    // Cada fato entrou uma vez (a chave é o próprio pagamento ou a devolução).
    const ligados = (await sql<{ tipo: string; pagamento_id: number }>`SELECT tipo, pagamento_id FROM fin_lancamento_sem_caixa ORDER BY 1, 2`.execute(db)).rows;
    expect(new Set(ligados.map((l) => `${l.tipo}${l.pagamento_id}`)).size).toBe(ligados.length);
    const pagos = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ANY(${[p1.pedido, p2.pedido, p3.pedido]}::int[]) ORDER BY id`.execute(db)).rows.map((x) => x.id);
    expect(ligados.filter((l) => pagos.includes(l.pagamento_id)).map((l) => l.tipo).sort()).toEqual(["devolucao", "pagamento", "pagamento", "pagamento"]);

    // O Faturamento: o recebido da loja online, a linha do dia e a origem de cada número (as somas batem).
    const f = await faturamentoDoPeriodo(app, financeiro, { de: dia, ate: dia });
    expect(f.totais).toMatchObject({ onlineCentavos: 10_000, totemCentavos: 0 });
    expect(f.totais.recebidoCentavos).toBe(f.totais.nosCaixasCentavos + 10_000);
    expect(f.diasSemCaixa).toEqual([
      { dia, canal: "online", faturamentoCentavos: 10_000, devolucoesCentavos: -7500, naFaturaCentavos: 0, recebidoCentavos: 10_000, pagamentos: 4, devolucoes: 1, compensacoes: 1 },
    ]);
    const online = await origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "online" });
    expect(online.totalCentavos).toBe(10_000);
    expect(online.itens.every((i) => i.sessaoId === null && i.semCaixa === "online" && i.terminal === "Loja online")).toBe(true);
    expect(online.itens.map((i) => i.valorCentavos).reduce((a, b) => a + b, 0)).toBe(10_000);
    expect((await origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "faturamento", dia, semCaixa: "online" })).totalCentavos).toBe(10_000);
    expect((await origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "caixas" })).itens.some((i) => i.semCaixa !== null)).toBe(false);
    const recebido = await origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "recebido" });
    expect(recebido.totalCentavos).toBe(f.totais.recebidoCentavos);
    const fat = await origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "faturamento" });
    expect(fat.totalCentavos).toBe(f.totais.faturamentoCentavos);
    expect(f.semCaixaEsperando).toEqual([]);
  });

  it("perto da meia-noite no fuso da loja: 23:59:59,999 é do dia; 00:00 já é do seguinte; a devolução no dia em que o provedor confirma", { timeout: 60_000 }, async () => {
    const dia = maisDias(await hoje(), -3);
    const seguinte = maisDias(dia, 1);
    const fim = await fatoFicticio({ em: await naLoja(dia, "23:59:59.999"), valor: 1990, ponto: "totem" });
    const virada = await fatoFicticio({ em: await naLoja(seguinte, "00:00:00"), valor: 1010, ponto: "totem" });
    expect(await somasDoDia(dia, "totem")).toMatchObject({ fatos: 1990, pendentes: 1 });
    expect(await somasDoDia(seguinte, "totem")).toMatchObject({ fatos: 1010, pendentes: 1 });
    // 00:09:59 do seguinte: o dia ainda não entra (a folga da virada); 00:10, entra só o dele.
    const quase = new Date((await depoisDoFim(dia)).getTime() - 1000);
    expect(await lancarPagamentosSemCaixa(worker, { agora: quase })).toMatchObject({ lancados: 0 });
    expect(await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(dia) })).toMatchObject({ lancados: 1 });
    expect(await linhasDaVersao(dia, "totem", 1)).toEqual([{ tipo: "venda", forma: "credito", canal: "totem", quantidade: 1, valor: 1990 }]);
    expect(await somasDoDia(seguinte, "totem")).toMatchObject({ versoes: 0, pendentes: 1 });
    // A devolução do pagamento das 23:59 confirmada pelo provedor no dia seguinte entra no dia seguinte (H17), não no dia da venda.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const p = (await sql<{ lp: number; idp: string }>`SELECT p.loja_pagamento_id AS lp, l.id_pagamento AS idp FROM pedido_pagamento p JOIN loja_pagamento l ON l.id = p.loja_pagamento_id WHERE p.id = ${fim}`.execute(trx)).rows[0]!;
      await sql`UPDATE loja_pagamento SET estado = 'estornado' WHERE id = ${p.lp}`.execute(trx);
      await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por, em) VALUES (${fim}, NULL, 'Cancelado no teste', ${socio.usuarioId}, ${socio.usuarioId}, ${await naLoja(dia, "23:59:59.999")})`.execute(trx);
      await sql`INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos, estado, id_devolucao, estornado_em)
        VALUES (${p.lp}, 'simulador', 'cartao_presencial', ${p.idp}, 1990, 'estornado', ${`DEV${fim}`}, ${await naLoja(seguinte, "00:00:00.001")})`.execute(trx);
    });
    expect(await somasDoDia(dia, "totem")).toEqual({ lancado: 1990, fatos: 1990, pendentes: 0, versoes: 1 });
    expect(await somasDoDia(seguinte, "totem")).toMatchObject({ fatos: 1010 - 1990, pendentes: 2 });
    expect(await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(seguinte) })).toMatchObject({ lancados: 1, compensacoes: 0 });
    expect(await linhasDaVersao(seguinte, "totem", 1)).toEqual([
      { tipo: "estorno_venda", forma: "credito", canal: "totem", quantidade: 1, valor: -1990 },
      { tipo: "venda", forma: "credito", canal: "totem", quantidade: 1, valor: 1010 },
    ]);
    expect(await somasDoDia(seguinte, "totem")).toEqual({ lancado: -980, fatos: -980, pendentes: 0, versoes: 1 });
    void virada;
    // O Faturamento: o dia do totem como origem própria, ao lado dos fechamentos; o totem como canal.
    const f = await faturamentoDoPeriodo(app, socio, { de: dia, ate: seguinte });
    expect(f.diasSemCaixa.map((x) => [x.dia, x.canal, x.recebidoCentavos, x.devolucoes])).toEqual([
      [dia, "totem", 1990, 0],
      [seguinte, "totem", -980, 1],
    ]);
    expect(f.totais.totemCentavos).toBe(1010);
    expect(f.porCanal.find((c) => c.canal === "totem")).toMatchObject({ centavos: 1010 });
    expect((await origemDoFaturamento(app, socio, { de: dia, ate: seguinte, grupo: "faturamento", canal: "totem" })).totalCentavos).toBe(1010);
  });

  it("o convênio online entra na fatura das empresas, não no recebido; a devolução da fatura no dia do estorno", { timeout: 60_000 }, async () => {
    const dia = maisDias(await hoje(), -5);
    const p = await fatoFicticio({ em: await naLoja(dia, "12:00"), valor: 3200, ponto: "online", fatura: true });
    const c = await fatoFicticio({ em: await naLoja(dia, "12:05"), valor: 1500, ponto: "online" });
    await fatoFicticio({ em: await naLoja(dia, "12:10"), valor: 2100, ponto: "online", fatura: true });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por, em) VALUES (${p}, NULL, 'Pedido cancelado no teste', ${socio.usuarioId}, ${socio.usuarioId}, ${await naLoja(dia, "18:00")})`.execute(trx);
    });
    void c;
    expect(await lancarPagamentosSemCaixa(worker)).toMatchObject({ falhas: 0 });
    expect(await linhasDaVersao(dia, "online", 1)).toEqual([
      { tipo: "estorno_venda", forma: "fatura_empresa", canal: "delivery", quantidade: 1, valor: -3200 },
      { tipo: "venda", forma: "credito", canal: "delivery", quantidade: 1, valor: 1500 },
      { tipo: "venda", forma: "fatura_empresa", canal: "delivery", quantidade: 2, valor: 5300 },
    ]);
    const f = await faturamentoDoPeriodo(app, financeiro, { de: dia, ate: dia });
    expect(f.diasSemCaixa).toEqual([{ dia, canal: "online", faturamentoCentavos: 3600, devolucoesCentavos: -3200, naFaturaCentavos: 2100, recebidoCentavos: 1500, pagamentos: 3, devolucoes: 1, compensacoes: 0 }]);
    expect(f.totais).toMatchObject({ onlineCentavos: 1500, naFaturaCentavos: 2100 });
    expect((await origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "fatura" })).totalCentavos).toBe(2100);
    expect((await origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "online" })).totalCentavos).toBe(1500);
  });
});

describe("dois workers e o que falha", () => {
  it("dois workers ao mesmo tempo (quatro voltas): o dia entra uma vez, cada fato uma vez", { timeout: 60_000 }, async () => {
    const dia = maisDias(await hoje(), -7);
    for (let i = 0; i < 12; i++) await fatoFicticio({ em: await naLoja(dia, `1${i % 10}:0${i % 6}`), valor: 100 + i, ponto: i % 2 ? "totem" : "online" });
    const voltas = await Promise.all([lancarPagamentosSemCaixa(worker), lancarPagamentosSemCaixa(outroWorker), lancarPagamentosSemCaixa(worker), lancarPagamentosSemCaixa(outroWorker)]);
    expect(voltas.reduce((a, v) => a + v.lancados, 0)).toBe(2);
    expect(voltas.reduce((a, v) => a + v.compensacoes + v.falhas, 0)).toBe(0);
    for (const canal of ["online", "totem"] as const) {
      const s = await somasDoDia(dia, canal);
      expect(s).toEqual({ lancado: s.fatos, fatos: s.fatos, pendentes: 0, versoes: 1 });
    }
  });

  it("o erro passageiro não conta; o de verdade conta, espera 30 minutos e 2 horas, avisa na 3ª e o dia continua na fila; o aviso sai sozinho quando o dia entra", { timeout: 90_000 }, async () => {
    const dia = maisDias(await hoje(), -9);
    await fatoFicticio({ em: await naLoja(dia, "13:00"), valor: 4250, ponto: "totem" });
    const d = { unidadeId: unidade, dia, canal: "totem" as const };
    // Passageiro: a trava do dia ocupada por outra conexão e o worker com lock_timeout curto (55P03): não conta.
    const u = new URL(iso.url);
    u.searchParams.set("options", "-c role=erp_worker -c lock_timeout=300");
    const apressado = criarBanco(u.href, 2);
    try {
      await db.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_lancamento:sem_caixa_dia:${origemDoDiaSemCaixa(d)}`}))`.execute(trx);
        expect(await lancarPagamentosSemCaixa(apressado)).toMatchObject({ passageiras: 1, falhas: 0, lancados: 0 });
      });
    } finally {
      await apressado.destroy();
    }
    expect(await tentativas(dia, "totem")).toBe(0);
    // De verdade: sem a permissão de gravar o fato (42501), a volta falha e conta; uma por volta (a espera).
    await sql`REVOKE INSERT ON fin_lancamento_sem_caixa FROM erp_worker`.execute(db);
    try {
      expect(await lancarPagamentosSemCaixa(worker)).toMatchObject({ falhas: 1, lancados: 0 });
      expect(await tentativas(dia, "totem")).toBe(1);
      await lancarPagamentosSemCaixa(worker);
      expect(await tentativas(dia, "totem")).toBe(1);
      await recuarTentativas(dia, "totem", 29);
      await lancarPagamentosSemCaixa(worker);
      expect(await tentativas(dia, "totem")).toBe(1);
      await recuarTentativas(dia, "totem", 2);
      await lancarPagamentosSemCaixa(worker);
      expect(await tentativas(dia, "totem")).toBe(2);
      await recuarTentativas(dia, "totem", 119);
      await lancarPagamentosSemCaixa(worker);
      expect(await tentativas(dia, "totem")).toBe(2);
      expect(await avisosDoDia(dia, "totem")).toEqual([]);
      await recuarTentativas(dia, "totem", 2);
      await lancarPagamentosSemCaixa(worker);
      expect(await tentativas(dia, "totem")).toBe(3);
      const [aviso] = await avisosDoDia(dia, "totem");
      expect(aviso).toMatchObject({ tipo: TIPO_DO_AVISO_SEM_CAIXA.falhou, resolvido: null });
      expect([...aviso!.para_cargos].sort()).toEqual([...CARGOS_DO_AVISO_SEM_CAIXA].sort());
      expect(aviso!.texto).toMatch(/não entraram no Faturamento .*R\$ 42,50/);
      expect(aviso!.texto).toMatch(/não lance nada à mão/);
      expect(aviso!.texto).not.toMatch(/Lance à mão|lance à mão em/);
      // O dia continua na fila: 2 horas depois, tenta de novo (a 4ª conta, sem outro aviso).
      await recuarTentativas(dia, "totem", 121);
      await lancarPagamentosSemCaixa(worker);
      expect(await tentativas(dia, "totem")).toBe(4);
      expect(await avisosDoDia(dia, "totem")).toHaveLength(1);
    } finally {
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    }
    // Com o erro corrigido: entra (depois da espera), uma vez, e o aviso sai sozinho.
    await recuarTentativas(dia, "totem", 121);
    expect(await lancarPagamentosSemCaixa(worker)).toMatchObject({ lancados: 1, falhas: 0 });
    expect(await somasDoDia(dia, "totem")).toEqual({ lancado: 4250, fatos: 4250, pendentes: 0, versoes: 1 });
    expect((await avisosDoDia(dia, "totem"))[0]!.resolvido).not.toBeNull();
    // A falha registrada depois de o dia ter entrado (outro worker) não conta.
    await registrarFalhaSemCaixa(worker, d, new Error("atrasada"));
    expect(await tentativas(dia, "totem")).toBe(4);
  });

  it("24 horas sem entrar: avisa uma vez que o sistema continua tentando; sai quando vem o das 3 falhas, e este quando o dia entra", { timeout: 60_000 }, async () => {
    const dia = maisDias(await hoje(), -11);
    await fatoFicticio({ em: await naLoja(dia, "20:00"), valor: 800, ponto: "online" });
    const desde = (await sql<{ t: Date }>`SELECT desde AS t FROM fin_sem_caixa_inicio`.execute(db)).rows[0]!.t;
    const horas = (h: number) => new Date(desde.getTime() + h * 3_600_000);
    await sql`REVOKE INSERT ON fin_lancamento_sem_caixa FROM erp_worker`.execute(db);
    try {
      // As 24 horas contam do começo do financeiro (a 0224) para os dias de antes: 23 horas depois, nada; 25, o aviso.
      expect(await lancarPagamentosSemCaixa(worker, { agora: horas(23) })).toMatchObject({ atrasados: 0, falhas: 1 });
      expect(await lancarPagamentosSemCaixa(worker, { agora: horas(25) })).toMatchObject({ atrasados: 1, falhas: 1 });
      const [demora] = await avisosDoDia(dia, "online");
      expect(demora).toMatchObject({ tipo: TIPO_DO_AVISO_SEM_CAIXA.demorando, resolvido: null });
      expect(demora!.texto).toMatch(/ainda não entraram no Faturamento \(1 pagamento ou devolução, R\$ 8,00\)\. O sistema continua tentando e lança o dia uma vez só: não lance nada à mão/);
      // A 3ª falha (2 horas depois da 2ª): o aviso das falhas, e o de demora sai sozinho (um só aviso aberto).
      expect(await lancarPagamentosSemCaixa(worker, { agora: horas(28) })).toMatchObject({ atrasados: 0, falhas: 1 });
      const [d2, falha] = await avisosDoDia(dia, "online");
      expect(d2!.resolvido).not.toBeNull();
      expect(falha).toMatchObject({ tipo: TIPO_DO_AVISO_SEM_CAIXA.falhou, resolvido: null });
    } finally {
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    }
    expect(await lancarPagamentosSemCaixa(worker, { agora: horas(31) })).toMatchObject({ lancados: 1 });
    expect((await avisosDoDia(dia, "online")).map((a) => a.resolvido !== null)).toEqual([true, true]);
    expect(await somasDoDia(dia, "online")).toEqual({ lancado: 800, fatos: 800, pendentes: 0, versoes: 1 });
  });
});

describe("quem vê e o catálogo", () => {
  it("o Faturamento com o online e o totem: quem vê o Faturamento vê; o gerente (não sócio) e o caixa, não", async () => {
    const dia = await hoje();
    for (const cargo of ["dono", "gerente_geral", "administrador", "financeiro"]) {
      const quem = await atorDoCargo(db, cargo);
      expect((await faturamentoDoPeriodo(app, quem, { de: dia, ate: dia })).diasSemCaixa.length, cargo).toBeGreaterThanOrEqual(0);
      expect((await origemDoFaturamento(app, quem, { de: dia, ate: dia, grupo: "totem" })).totalCentavos, cargo).toBeTypeOf("number");
    }
    for (const quem of [gerente, await atorDoCargo(db, "caixa"), await atorDoCargo(db, "supervisor")]) {
      expect((await erroDe(faturamentoDoPeriodo(app, quem, { de: dia, ate: dia }))).codigo).toBe("sem_permissao");
      expect((await erroDe(origemDoFaturamento(app, quem, { de: dia, ate: dia, grupo: "online", semCaixa: "online" }))).codigo).toBe("sem_permissao");
    }
    expect((await erroDe(origemDoFaturamento(app, financeiro, { de: dia, ate: dia, grupo: "faturamento", sessaoId: 1, semCaixa: "totem" }))).codigo).toBe("dados_invalidos");
  });

  it("os avisos no catálogo, com o destino no Faturamento; quem recebe vê o Faturamento; o número do dia é o mesmo do banco", async () => {
    for (const tipo of Object.values(TIPO_DO_AVISO_SEM_CAIXA)) {
      expect(comoSaiDoAviso(tipo, "alerta")).toBe("mao");
      expect(aparenciaDoAviso(tipo, "alerta").titulo).toMatch(/Faturamento/);
      for (const cargo of CARGOS_DO_AVISO_SEM_CAIXA) {
        expect(pode(cargo, "faturamento.ver"), cargo).toBe(true);
        expect(destinoDoAviso(cargo, tipo, "alerta", {}), `${tipo} ${cargo}`).toMatchObject({ visivel: true, destino: { caminho: "/financeiro/faturamento" } });
      }
      expect(destinoDoAviso("gerente", tipo, "alerta", {}).visivel).toBe(false);
    }
    const d = { unidadeId: 2_147_483_647, dia: "2099-02-28", canal: "online" as const };
    expect((await sql<{ a: string; o: string }>`SELECT fin_sem_caixa_alvo(${d.unidadeId}, ${d.dia}::date, ${d.canal})::text AS a, fin_sem_caixa_origem_do_alvo(${alvoDoDiaSemCaixa(d).toString()}::bigint) AS o`.execute(db)).rows[0]).toEqual({
      a: alvoDoDiaSemCaixa(d).toString(),
      o: origemDoDiaSemCaixa(d),
    });
  });
});
