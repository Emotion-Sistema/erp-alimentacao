/**
 * Sondagem de segurança do papel da loja pública, parte (b): a fila interna (outbox) e os avisos (migração 0183; adendo da
 * decisão 0059). Condição de todos os ataques: alguém executar SQL como `erp_loja` (o processo da loja invadido). Aqui, com o
 * papel REAL da loja (as permissões da implantação, bancoDaLoja), contra PostgreSQL real e só com dados fictícios:
 *   B1 o evento plantado antes do fato (4 casos: a rodada, o ticket seguinte, o Pago do caixa com a nota ligada e o Pix
 *      pago) é recusado, e o caminho verdadeiro continua igual;
 *   B2 o fechamento "conferido" plantado com o caixa aberto: a loja não grava; e o evento que já está lá (de antes) espera a
 *      conferência e é lançado, mesmo se o worker já tinha desistido dele antes da conferência;
 *   B3 o pedido de nota forjado: a loja não grava; o fiscal só aceita o evento que é o Pago daquele pedido;
 *   B5 o ticket repetido com outro agregado: a loja não grava; a produção não reoferece;
 *   B6 o aviso forjado ("entrega.saida_nova", que vai ao celular do motoboy): recusado; os da loja continuam.
 * O envio da rodada pela loja (pagar na entrega e fatura inteira) está nos testes da loja que rodam neste papel
 * (entregas-na-entrega, loja-convenio, com a nota da fatura inteira).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  conferirPagamentosOnline,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  entregarOutbox,
  enviarRodada,
  fecharCaixa,
  lancarFechamentosConferidos,
  lancarItem,
  pagarPedidoOnline,
  ProvedorPixSimulado,
  receberPagamento,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  tratarPedidosDeNota,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, comNotaFiscal, prepararDados, recontarEnvelopesDoCaixa, telefoneDeTeste, TODA_A_FILA } from "./apoio";

let db: Banco;
let loja: Banco;
let worker: Banco;
let socio: Ator;
let atendente: Ator;
let prato: number;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `seg-outbox-${s}-${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const recusado = /A loja pública|permission denied|permissão negada/;
const SO_O_ENVIO = /A loja pública só grava/;
const NAO_GRAVA = /A loja pública não grava este evento/;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, socio, { nome: `Seg outbox ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, socio, { nome: `Chapa seg outbox ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: `Carne seg outbox ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: `Prato seg outbox ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  loja = await bancoDaLoja(db);
  worker = await bancoDoPapel(db, "erp_worker");
});
afterAll(async () => {
  // Os outros arquivos contam com o pagamento online desligado (como o loja-convenio deixa).
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await loja.destroy();
  await worker.destroy();
  await db.destroy();
});

/** Grava um evento na outbox pelo banco dado (a loja, ou o dono para simular o que já estava lá). */
const evento = (banco: Banco, tipo: string, agregado: string, agregadoId: string | number, dados: Record<string, unknown> = {}) =>
  sql<{ id: string }>`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES (${tipo}, ${agregado}, ${String(agregadoId)}, ${JSON.stringify(dados)}::jsonb)
    RETURNING id::text AS id`.execute(banco);
const proximoId = async (tabela: string) => (await sql<{ v: number }>`SELECT coalesce(max(id), 0)::int + 1 AS v FROM ${sql.table(tabela)}`.execute(db)).rows[0]!.v;
const eventosDe = async (tipo: string, agregado: string, agregadoId: string | number) =>
  (await sql<{ id: string }>`SELECT id::text AS id FROM outbox_evento WHERE tipo = ${tipo} AND agregado = ${agregado} AND agregado_id = ${String(agregadoId)}`.execute(db)).rows;

/** Um pedido de balcão com a rodada aberta (o atendente ainda não enviou). */
async function balcaoAberto() {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
  return { pedidoId, rodadaId };
}
/** Um pedido online pelo Pix, esperando o pagamento (a rodada ainda não foi para a cozinha). */
async function onlineEsperandoPix() {
  const chave = `seg-outbox-${randomUUID()}`;
  await pagarPedidoOnline(loja, { chave, receber: "retirada", itens: [{ produtoId: prato, quantidade: 1 }], cliente: { nome: "Cliente Seg Outbox", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 }, { contaId: null }, pix);
  return (
    await sql<{ lojaPedidoId: number; pedidoId: number; rodadaId: number; pagamentoId: number; txid: string }>`
      SELECT o.id AS "lojaPedidoId", o.pedido_id AS "pedidoId", r.id AS "rodadaId", lp.id AS "pagamentoId", lp.txid
      FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
}
/** O worker consulta o provedor (o Pix já pago no simulador): o pedido vai para a cozinha. */
const workerConfere = () => conferirPagamentosOnline(worker, pix, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA } });
const rodada = async (rodadaId: number) =>
  (await sql<{ estado: string; movimento: string | null; tickets: number }>`
    SELECT r.estado, r.movimento_id::text AS movimento, (SELECT count(*)::int FROM producao_ticket t WHERE t.rodada_id = r.id) AS tickets
    FROM pedido_rodada r WHERE r.id = ${rodadaId}`.execute(db)).rows[0]!;

/** Roda a fila do worker até ela não ter mais o que fazer (outros arquivos deixam eventos no mesmo banco). */
async function ateOFim<T>(rodar: () => Promise<T>, feitos: (r: T) => number): Promise<void> {
  for (let i = 0; i < 40; i++) if (feitos(await rodar()) === 0) return;
  throw new Error("a fila não esvaziou");
}
/** Caixa novo, aberto num terminal novo (fundo de R$ 100,00). */
async function caixaAberto(): Promise<{ ator: Ator; sessaoId: number }> {
  const login = `seg.outbox.${s}.${++n}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa seg outbox ${s} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, socio, { nome: `Seg outbox ${s} ${n}` })).id;
  const r = await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: r.sessao!.id };
}
/** Fecha certo (o que abriu): o sistema confere sozinho. */
async function fecharCerto(ator: Ator) {
  const env = `S${Date.now().toString(36)}${++n}`.slice(-20);
  await recontarEnvelopesDoCaixa(db, socio, (await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: {}, envelope: env, chave: ch() })).sessaoId);
}
const lancado = async (sessaoId: number) =>
  (await sql<{ evento: string | null }>`SELECT evento_id::text AS evento FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND origem_id = ${String(sessaoId)} ORDER BY versao`.execute(db)).rows;
const falhasDo = async (consumidor: string, eventoId: string) =>
  (await sql<{ erro: string }>`SELECT erro FROM outbox_falha WHERE consumidor = ${consumidor} AND evento_id = ${eventoId}::bigint ORDER BY id`.execute(db)).rows.map((x) => x.erro);

describe("B1: o evento plantado antes do fato verdadeiro", () => {
  it("a rodada: o evento do envio sem o envio é recusado (balcão, pedido online esperando o Pix, rodada que não existe); o Pix pago pelo worker manda à cozinha", async () => {
    const b = await balcaoAberto();
    await expect(evento(loja, "pedido.rodada_enviada", "pedido_rodada", b.rodadaId, { rodadaId: b.rodadaId, pedidoId: b.pedidoId, movimentoId: null })).rejects.toThrow(SO_O_ENVIO);
    const o = await onlineEsperandoPix();
    // Com os dados certos: o pedido online que espera o Pix vai à cozinha pelo worker (a loja só manda o pagar na entrega e a
    // fatura inteira), e o evento plantado faria a confirmação do Pix cair na chave única.
    await expect(evento(loja, "pedido.rodada_enviada", "pedido_rodada", o.rodadaId, { rodadaId: o.rodadaId, pedidoId: o.pedidoId, movimentoId: null })).rejects.toThrow(SO_O_ENVIO);
    // E o próximo número de rodada (ainda não existe).
    const futura = await proximoId("pedido_rodada");
    await expect(evento(loja, "pedido.rodada_enviada", "pedido_rodada", futura, { rodadaId: futura, pedidoId: o.pedidoId, movimentoId: null })).rejects.toThrow(SO_O_ENVIO);
    expect(await eventosDe("pedido.rodada_enviada", "pedido_rodada", o.rodadaId)).toEqual([]);

    // O caminho verdadeiro: o balcão vai pelo atendente, e o Pix pago é confirmado pelo worker (uma baixa, um ticket, um evento).
    await enviarRodada(db, atendente, b);
    expect(await rodada(b.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1 });
    await pix.pagar(o.txid);
    await workerConfere();
    expect(await rodada(o.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1, movimento: expect.any(String) });
    expect(await eventosDe("pedido.rodada_enviada", "pedido_rodada", o.rodadaId)).toHaveLength(1);
    expect(await eventosDe("loja_online.pago", "loja_pagamento", o.pagamentoId)).toHaveLength(1);
  });

  it("o ticket: o próximo número, o ticket do balcão e o ticket já enviado são recusados; o envio seguinte sai com o ticket", async () => {
    const futuro = await proximoId("producao_ticket");
    await expect(evento(loja, "producao.ticket_criado", "producao_ticket", futuro, { ticketId: futuro, rodadaId: 1, pedidoId: 1, tipoProducaoId: 1 })).rejects.toThrow(SO_O_ENVIO);
    await expect(evento(loja, "producao.ticket_criado", "producao_ticket", futuro + 1, { ticketId: futuro + 1, rodadaId: 1, pedidoId: 1, tipoProducaoId: 1 })).rejects.toThrow(SO_O_ENVIO);
    const b = await balcaoAberto();
    await enviarRodada(db, atendente, b);
    const t = (await sql<{ id: number; tipo: number }>`SELECT id, tipo_producao_id AS tipo FROM producao_ticket WHERE rodada_id = ${b.rodadaId}`.execute(db)).rows[0]!;
    expect(t.id).toBeGreaterThanOrEqual(futuro);
    // O ticket de outro pedido (balcão), já com o evento: recusado pela loja antes da chave única.
    await expect(evento(loja, "producao.ticket_criado", "producao_ticket", t.id, { ticketId: t.id, rodadaId: b.rodadaId, pedidoId: b.pedidoId, tipoProducaoId: t.tipo })).rejects.toThrow(SO_O_ENVIO);
    expect(await eventosDe("producao.ticket_criado", "producao_ticket", t.id)).toHaveLength(1);
  });

  it("o Pago do caixa com a nota ligada: a loja não grava o pedido de nota do próximo Pago; o caixa marca Pago e a nota é pedida", async () => {
    const cx = await caixaAberto();
    const b = await balcaoAberto();
    await enviarRodada(db, atendente, b);
    const proximo = await proximoId("pedido_conta_evento");
    for (const id of [proximo, proximo + 1, proximo + 2])
      await expect(evento(loja, "fiscal.emissao_pedida", "pedido_conta_evento", id, { pedidoId: b.pedidoId, unidadeId: 1 })).rejects.toThrow(NAO_GRAVA);
    await comNotaFiscal(db, socio.usuarioId, () => receberPagamento(db, cx.ator, { pedidoId: b.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() }));
    const q = (await sql<{ id: number }>`SELECT id FROM pedido_conta_evento WHERE pedido_id = ${b.pedidoId} AND tipo = 'quitada'`.execute(db)).rows[0]!;
    expect(await eventosDe("fiscal.emissao_pedida", "pedido_conta_evento", q.id)).toHaveLength(1);
    await fecharCerto(cx.ator);
  });

  it("o Pix pago: a loja não grava o Pix recebido nem o pago online; o worker confirma como sempre", async () => {
    const o = await onlineEsperandoPix();
    const cobranca = await proximoId("pix_cobranca");
    await expect(evento(loja, "pagamento.pix_recebido", "pix_cobranca", cobranca)).rejects.toThrow(NAO_GRAVA);
    await expect(evento(loja, "loja_online.pago", "loja_pagamento", o.pagamentoId, { pedidoId: o.pedidoId })).rejects.toThrow(NAO_GRAVA);
    await pix.pagar(o.txid);
    await workerConfere();
    expect(await rodada(o.rodadaId)).toMatchObject({ estado: "enviada", tickets: 1 });
    expect(await eventosDe("loja_online.pago", "loja_pagamento", o.pagamentoId)).toHaveLength(1);
  });

  it("o pagar na entrega e a fatura: o evento de um pedido online que não é desse jeito, ou com os dados trocados, é recusado", async () => {
    const o = await onlineEsperandoPix();
    await expect(evento(loja, "loja_online.na_entrega", "loja_pedido", o.lojaPedidoId, { pedidoId: o.pedidoId, forma: "dinheiro", valorCentavos: 2500 })).rejects.toThrow(SO_O_ENVIO);
    await expect(evento(loja, "loja_online.na_fatura", "loja_pedido", o.lojaPedidoId, { pedidoId: o.pedidoId, faturaCentavos: 2500 })).rejects.toThrow(SO_O_ENVIO);
    // Formato fora do número (o fato não existe) e o agregado trocado.
    await expect(evento(loja, "loja_online.na_fatura", "loja_pedido", "abc", { pedidoId: o.pedidoId, faturaCentavos: 2500 })).rejects.toThrow(SO_O_ENVIO);
    await expect(evento(loja, "loja_online.na_fatura", "pedido", o.lojaPedidoId, { pedidoId: o.pedidoId, faturaCentavos: 2500 })).rejects.toThrow(SO_O_ENVIO);
  });
});

describe("B2: o fechamento conferido plantado com o caixa aberto", () => {
  it("a loja não grava; o evento que já estava lá espera a conferência, sem contar tentativa, e é lançado depois", async () => {
    const cx = await caixaAberto();
    await expect(evento(loja, "caixa.fechamento_conferido", "caixa_sessao", cx.sessaoId, { sessaoId: cx.sessaoId })).rejects.toThrow(NAO_GRAVA);
    // O que um ataque de antes desta regra deixou (gravado aqui pelo dono): o worker não tenta enquanto o caixa está aberto.
    const plantado = (await evento(db, "caixa.fechamento_conferido", "caixa_sessao", cx.sessaoId, { sessaoId: cx.sessaoId })).rows[0]!.id;
    await ateOFim(() => lancarFechamentosConferidos(worker), (r) => r.lancados + r.falhas);
    expect(await falhasDo("financeiro", plantado)).toEqual([]);
    expect((await sql`SELECT 1 FROM outbox_tratado WHERE evento_id = ${plantado}::bigint`.execute(db)).rows).toEqual([]);
    expect(await lancado(cx.sessaoId)).toEqual([]);
    // O fechamento verdadeiro (conferido pelo sistema): o evento é um por caixa, o plantado vale e o lançamento acontece.
    await fecharCerto(cx.ator);
    expect(await eventosDe("caixa.fechamento_conferido", "caixa_sessao", cx.sessaoId)).toEqual([{ id: plantado }]);
    await ateOFim(() => lancarFechamentosConferidos(worker), (r) => r.lancados + r.falhas);
    expect(await lancado(cx.sessaoId)).toEqual([{ evento: plantado }]);
  });

  it("o worker já tinha desistido antes da conferência (o evento de antes desta regra): volta uma vez quando a conferência chega", async () => {
    const cx = await caixaAberto();
    // Como era antes: com o caixa aberto, 5 tentativas com erro e a desistência (gravadas aqui pelo dono, uma hora atrás).
    const plantado = (await evento(db, "caixa.fechamento_conferido", "caixa_sessao", cx.sessaoId, { sessaoId: cx.sessaoId })).rows[0]!.id;
    await sql`INSERT INTO outbox_falha (consumidor, evento_id, em, erro)
      SELECT 'financeiro', ${plantado}::bigint, now() - interval '1 hour', 'O fechamento ainda não foi conferido: não entra no financeiro.' FROM generate_series(1, 5)`.execute(db);
    await sql`INSERT INTO outbox_tratado (consumidor, evento_id, em, resultado) VALUES ('financeiro', ${plantado}::bigint, now() - interval '1 hour', 'falhou')`.execute(db);
    await ateOFim(() => lancarFechamentosConferidos(worker), (r) => r.lancados + r.falhas);
    expect(await lancado(cx.sessaoId)).toEqual([]);
    expect(await falhasDo("financeiro", plantado)).toHaveLength(5);
    await fecharCerto(cx.ator);
    await ateOFim(() => lancarFechamentosConferidos(worker), (r) => r.lancados + r.falhas);
    expect(await lancado(cx.sessaoId)).toEqual([{ evento: plantado }]);
  });
});

describe("B3: o pedido de nota forjado", () => {
  it("a loja não grava fiscal.*; o fiscal só aceita o evento que é o Pago daquele pedido, na loja dele", async () => {
    const cx = await caixaAberto();
    const a = await balcaoAberto();
    await enviarRodada(db, atendente, a);
    const b = await balcaoAberto();
    await enviarRodada(db, atendente, b);
    // Pagos com a emissão desligada: nenhum pedido de nota.
    await receberPagamento(db, cx.ator, { pedidoId: a.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() });
    await receberPagamento(db, cx.ator, { pedidoId: b.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() });
    const qa = (await sql<{ id: number }>`SELECT id FROM pedido_conta_evento WHERE pedido_id = ${a.pedidoId} AND tipo = 'quitada'`.execute(db)).rows[0]!.id;
    const qb = (await sql<{ id: number }>`SELECT id FROM pedido_conta_evento WHERE pedido_id = ${b.pedidoId} AND tipo = 'quitada'`.execute(db)).rows[0]!.id;
    await expect(evento(loja, "fiscal.emissao_pedida", "pedido_conta_evento", qa, { pedidoId: a.pedidoId, unidadeId: 1 })).rejects.toThrow(NAO_GRAVA);
    await expect(evento(loja, "fiscal.conta_reaberta", "pedido_conta_evento", qa, { pedidoId: a.pedidoId, unidadeId: 1 })).rejects.toThrow(NAO_GRAVA);
    // O que já estivesse lá (gravado pelo dono): o Pago de B com o pedido A; o Pago de A como "reaberta"; o de A em outra loja.
    const forjados = [
      (await evento(db, "fiscal.emissao_pedida", "pedido_conta_evento", qb, { pedidoId: a.pedidoId, unidadeId: 1 })).rows[0]!.id,
      (await evento(db, "fiscal.conta_reaberta", "pedido_conta_evento", qa, { pedidoId: a.pedidoId, unidadeId: 1 })).rows[0]!.id,
    ];
    await ateOFim(() => tratarPedidosDeNota(worker), (r) => r.criados + r.semEfeito + r.falhas);
    for (const id of forjados) expect((await falhasDo("fiscal", id))[0], id).toMatch(/não é o (Pago|estorno) daquele pedido/);
    expect((await sql`SELECT 1 FROM fiscal_documento WHERE pedido_id IN (${a.pedidoId}, ${b.pedidoId})`.execute(db)).rows).toEqual([]);
    await fecharCerto(cx.ator);
  });
});

describe("B5: o ticket repetido com outro agregado", () => {
  it("a loja não grava; a produção não reoferece o ticket pelo evento de outro agregado", async () => {
    const b = await balcaoAberto();
    await enviarRodada(db, atendente, b);
    await ateOFim(() => entregarOutbox(worker), (r) => r.entregues + r.falhas);
    const t = (await sql<{ id: number; tipo: number }>`SELECT id, tipo_producao_id AS tipo FROM producao_ticket WHERE rodada_id = ${b.rodadaId}`.execute(db)).rows[0]!;
    const ofertas = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_ticket_envio WHERE ticket_id = ${t.id}`.execute(db)).rows[0]!.n;
    const antes = await ofertas();
    expect(antes).toBeGreaterThanOrEqual(1);
    await expect(evento(loja, "producao.ticket_criado", "outro", t.id, { ticketId: t.id, rodadaId: b.rodadaId, pedidoId: b.pedidoId, tipoProducaoId: t.tipo })).rejects.toThrow(SO_O_ENVIO);
    const repetido = (await evento(db, "producao.ticket_criado", "outro", t.id, { ticketId: t.id, rodadaId: b.rodadaId, pedidoId: b.pedidoId, tipoProducaoId: t.tipo })).rows[0]!.id;
    await ateOFim(() => entregarOutbox(worker), (r) => r.entregues + r.falhas);
    expect(await ofertas()).toBe(antes);
    expect((await sql`SELECT 1 FROM outbox_tratado WHERE evento_id = ${repetido}::bigint`.execute(db)).rows).toEqual([]);
  });
});

describe("B6: os avisos que a loja grava", () => {
  const aviso = (banco: Banco, tipo: string) =>
    banco.transaction().execute(async (trx) => {
      await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, dados, expira_em) VALUES (1, '{motoboy}', ${tipo}, 'Saída nova fictícia', '{}', now() + interval '1 hour')`.execute(trx);
      // Nada fica gravado: o aviso aceito volta aqui.
      throw new Error("desfeito pelo teste");
    });
  it("o aviso da saída do motoboy (e qualquer tipo fora da lista) é recusado; os da mesa, do Pagar, do código e da reposição passam", async () => {
    for (const tipo of ["entrega.saida_nova", "caixa.pix", "fiscal.falhou", "producao.entrega_falhou", "operacao.normal"])
      await expect(aviso(loja, tipo), tipo).rejects.toThrow(/A loja pública não grava este aviso/);
    for (const tipo of ["mesa.chamado", "mesa.cliente_encerrou", "clube_mesa_funcionario", "loja_online.preco_divergente", "loja_online.codigo_fusivel",
      "estoque.repor", "estoque.emergencia", "estoque.esgotado", "estoque.usando_guardado", "estoque.abastecer"])
      await expect(aviso(loja, tipo), tipo).rejects.toThrow("desfeito pelo teste");
    // A gestão e o worker gravam qualquer aviso, como antes.
    await expect(aviso(worker, "entrega.saida_nova")).rejects.toThrow("desfeito pelo teste");
  });
});

describe("as funções novas", () => {
  it("o pedido de nota nasce como o dono (SECURITY DEFINER); os gatilhos da loja rodam como quem grava; todas com o caminho fixo", async () => {
    const f = (await sql<{ f: string; definidor: boolean; config: string[] }>`
      SELECT proname AS f, prosecdef AS definidor, proconfig AS config FROM pg_proc
      WHERE proname IN ('fiscal_pedir_nota_no_pago', 'outbox_evento_confere_loja', 'aviso_confere_loja') ORDER BY 1`.execute(db)).rows;
    expect(f).toEqual([
      { f: "aviso_confere_loja", definidor: false, config: ["search_path=pg_catalog, public, pg_temp"] },
      { f: "fiscal_pedir_nota_no_pago", definidor: true, config: ["search_path=pg_catalog, public, pg_temp"] },
      { f: "outbox_evento_confere_loja", definidor: false, config: ["search_path=pg_catalog, public, pg_temp"] },
    ]);
    await expect(sql`SELECT outbox_evento_confere_loja()`.execute(loja)).rejects.toThrow(recusado);
  });
});
