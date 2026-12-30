/**
 * Sondagem de segurança do papel da loja pública, parte (b): a fila interna (outbox) e os avisos (migração 0198; adendo da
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
import { randomBytes, randomUUID } from "node:crypto";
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
  AREAS_ESTOQUE,
  CARGOS,
  NOME_DA_AREA,
  PARA_A_GERENCIA,
  pode,
  quemCuidaDaArea,
  subirAvisosNaoVistos,
  chamarPelaMesa,
  encerrarPelaMesa,
  entrarNaMesa,
  gerarQrDaMesa,
  MESAS_DA_LOJA,
  lancarPelaMesa,
  TEXTO_DO_FUSIVEL_DO_CODIGO,
  textoDoClubeDaMesaFuncionario,
  textoDoPrecoDivergente,
  type Ator,
} from "../src/index";
import { TABELAS_DA_LOJA } from "../../banco/src/papeis-regras";
import { MOTIVOS_DO_CHAMADO, NOME_DO_CHAMADO } from "../src/pedidos-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, comBancoSoDoTeste, comNotaFiscal, mesaLivreDeTeste, prepararDados, recontarEnvelopesDoCaixa, telefoneDeTeste, TODA_A_FILA } from "./apoio";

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
const negado = /permission denied|permissão negada/;
// O texto do fusível vem do código (revisão do PR 715, 2ª rodada, L4: mudar a frase sem migração nova deixa este arquivo vermelho).
const TEXTO_DO_FUSIVEL = TEXTO_DO_FUSIVEL_DO_CODIGO;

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

/**
 * Uma mesa do mapa sem pedido aberto, sem chamado nos últimos 10 minutos e sem chamado sem celular ainda em aberto. O chamado sem
 * ter entrado vale um por mesa e motivo a cada 5 minutos, e (0199) não se repete enquanto o da mesa estiver sem resposta, de
 * qualquer idade: com o chamado que outro arquivo deixou na mesma mesa (o mesa-qr.teste chama na m3), o deste teste não nasceria
 * e o texto lido seria o do outro, ou nenhum (o CI dos PRs 732, 737 e 753, 30/12/2026).
 */
async function mesaSemChamado(): Promise<string> {
  const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
  const ocupadas = new Set(
    (
      await sql<{ mesa: string }>`
        SELECT p.mesa FROM pedido p WHERE p.unidade_id = ${unidade} AND p.mesa IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
        UNION SELECT a.dados->>'mesa' FROM aviso a WHERE a.unidade_id = ${unidade} AND a.tipo = 'mesa.chamado' AND a.criado_em > now() - interval '10 minutes'
        -- E sem chamado sem celular ainda em aberto, de qualquer idade (a regra da 0199: enquanto houver um, o toque novo é o mesmo).
        UNION SELECT m.mesa FROM (SELECT DISTINCT a.dados->>'mesa' AS mesa FROM aviso a WHERE a.unidade_id = ${unidade} AND a.tipo = 'mesa.chamado') m
          WHERE mesa_sem_entrar_em_aberto(${unidade}, m.mesa)`.execute(db)
    ).rows.map((x) => x.mesa),
  );
  const livre = [...MESAS_DA_LOJA].reverse().find((m) => !ocupadas.has(m.codigo));
  if (!livre) throw new Error("Nenhuma mesa do mapa sem pedido aberto e sem chamado recente ou em aberto.");
  return livre.codigo;
}

describe("B6, B2 e L1 (revisão do PR 715): os avisos que a loja grava, cada tipo como o código grava", () => {
  type Aviso = { unidade?: number; cargos: string[]; tipo: string; texto: string; prioridade: string; natureza: "operacional" | "alerta"; dados: unknown; expira?: string };
  /** Grava como o banco dado e desfaz (nada fica): "desfeito pelo teste" = aceito. */
  const gravar = (banco: Banco, a: Aviso) =>
    banco.transaction().execute(async (trx) => {
      const expira = a.expira ?? (a.natureza === "alerta" ? sql`now() + make_interval(days => 7)` : sql`fim_do_aviso(${a.unidade ?? 1}, now())`);
      await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, dados, expira_em)
        VALUES (${a.unidade ?? 1}, ${sql.val(a.cargos)}::text[], ${a.tipo}, ${a.texto}, ${a.prioridade}, ${a.natureza}, ${JSON.stringify(a.dados)}::jsonb,
          ${typeof expira === "string" ? sql`${expira}::timestamptz` : expira})`.execute(trx);
      throw new Error("desfeito pelo teste");
    });
  const NAO = /A loja pública não grava este aviso/;
  const ACEITO = "desfeito pelo teste";
  const unidadeDaLoja = async () => (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
  const fusivel = async (): Promise<Aviso> => ({
    unidade: await unidadeDaLoja(),
    cargos: ["dono", "administrador", "gerente_geral", "gerente"],
    tipo: "loja_online.codigo_fusivel",
    texto: TEXTO_DO_FUSIVEL,
    prioridade: "urgente",
    natureza: "alerta",
    dados: {},
  });
  const preco = async (): Promise<Aviso> => ({
    unidade: await unidadeDaLoja(),
    cargos: [...PARA_A_GERENCIA],
    tipo: "loja_online.preco_divergente",
    texto: textoDoPrecoDivergente([prato, prato]),
    prioridade: "urgente",
    natureza: "alerta",
    dados: { itens: [{ produtoId: prato, unitarioCentavos: 2500 }, { produtoId: prato, unitarioCentavos: 2400 }] },
  });

  it("o aviso da saída do motoboy e os tipos fora da lista são recusados; a gestão e o worker gravam qualquer um", async () => {
    for (const tipo of ["entrega.saida_nova", "caixa.pix", "fiscal.falhou", "producao.entrega_falhou", "operacao.normal", "estoque.subiu"])
      await expect(gravar(loja, { cargos: ["motoboy"], tipo, texto: "Saída nova fictícia", prioridade: "urgente", natureza: "operacional", dados: {} }), tipo).rejects.toThrow(NAO);
    await expect(gravar(worker, { cargos: ["motoboy"], tipo: "entrega.saida_nova", texto: "Saída nova fictícia", prioridade: "urgente", natureza: "operacional", dados: {} })).rejects.toThrow(ACEITO);
  });

  it("o fusível do código e o preço divergente: o aviso do código passa; cargo, prioridade, natureza, validade, texto, dados ou loja diferentes não", async () => {
    // O fusível é um a cada 10 minutos: com um de verdade nesta janela (de outro arquivo), o certo também é recusado.
    const fusivelNaJanela = (await sql`SELECT 1 FROM aviso WHERE tipo = 'loja_online.codigo_fusivel'
      AND criado_em >= date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00')`.execute(db)).rows.length > 0;
    for (const certo of [await fusivel(), await preco()]) {
      await expect(gravar(loja, certo), certo.tipo).rejects.toThrow(certo.tipo === "loja_online.codigo_fusivel" && fusivelNaJanela ? NAO : ACEITO);
      const errados: Aviso[] = [
        { ...certo, cargos: [...certo.cargos, "motoboy"] },
        { ...certo, cargos: certo.cargos.slice(1) },
        { ...certo, prioridade: "normal" },
        { ...certo, natureza: "operacional", expira: undefined },
        { ...certo, expira: "2036-12-31T00:00:00Z" },
        { ...certo, texto: `${certo.texto} Ligue para o número fictício.` },
        { ...certo, dados: { ...(certo.dados as object), extra: 1 } },
        { ...certo, unidade: 999999 },
      ];
      for (const [k, e] of errados.entries()) await expect(gravar(loja, e), `${certo.tipo} ${k}`).rejects.toThrow(/A loja pública não grava este aviso|violates foreign key|viola a chave/);
    }
    const p = await preco();
    await expect(gravar(loja, { ...p, dados: { itens: [{ produtoId: "abc", unitarioCentavos: 1 }] } })).rejects.toThrow(NAO);
    await expect(gravar(loja, { ...p, dados: { itens: [] } })).rejects.toThrow(NAO);
    await expect(gravar(loja, { ...p, dados: { itens: [{ produtoId: 2147483000, unitarioCentavos: 1 }] } })).rejects.toThrow(NAO);
  });

  it("L1 e L2: a mesa pelo QR Code, com os textos do código (sem celular, com celular, os motivos juntos, o Confirmar); o chamado inventado é recusado", { timeout: 60_000 }, async () => {
    // Um QR de verdade numa mesa livre (o gatilho confere a mesa no QR da unidade).
    const supervisor = await atorDoCargo(db, "supervisor");
    const mesa = await mesaSemChamado();
    const { codigo } = await gerarQrDaMesa(db, supervisor, { mesa });
    const unidade = (await sql<{ u: number }>`SELECT unidade_id AS u FROM mesa_qr WHERE mesa = ${mesa} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.u;
    // Só os avisos que este teste grava (o banco de teste é um só; outros arquivos também chamam nas mesas).
    const marcador = (await sql<{ id: string }>`SELECT coalesce(max(id), 0)::text AS id FROM aviso`.execute(db)).rows[0]!.id;
    const daMesa = async (tipo: string) =>
      (await sql<{ texto: string; dados: Record<string, unknown>; cargos: string[]; prioridade: string }>`
        SELECT texto, dados, para_cargos AS cargos, prioridade FROM aviso
        WHERE tipo = ${tipo} AND unidade_id = ${unidade} AND dados->>'mesa' = ${mesa} AND id > ${marcador}::bigint ORDER BY id`.execute(db)).rows;
    // 1. Sem ter entrado (o código monta o texto; a loja grava como erp_loja).
    await chamarPelaMesa(loja, codigo, null, { motivo: "outro" });
    const sem = (await daMesa("mesa.chamado")).at(-1)!;
    expect(sem.texto).toMatch(/: um cliente chamou o atendente \(outra coisa\)\.$/);
    // Respondido (como antes da central gravava: só a data em aviso_destino), para o "certo" sem celular do item 4 não ser o
    // mesmo chamado em aberto da mesa (revisão do PR 735, 2ª rodada, L3).
    await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, visto_em, resolvido_em)
      SELECT id, ${atendente.usuarioId}, 'atendente', now(), now() FROM aviso WHERE tipo = 'mesa.chamado' AND unidade_id = ${unidade} AND dados->>'mesa' = ${mesa}
        AND NOT (dados ? 'sessaoId') ON CONFLICT DO NOTHING`.execute(db);
    // 2. Com o celular: o ajustar e, logo depois, a conta (sai sempre na hora, com os motivos juntos).
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa });
    const cel = await entrarNaMesa(loja, codigo, { nome: "Lia" });
    await chamarPelaMesa(loja, codigo, cel.segredo, { motivo: "ajustar" });
    await chamarPelaMesa(loja, codigo, cel.segredo, { motivo: "conta" });
    const com = (await daMesa("mesa.chamado")).filter((a) => a.dados.sessaoId !== undefined).map((a) => a.texto);
    expect(com).toEqual([expect.stringMatching(/: Lia chamou o atendente \(ajustar o pedido\)\.$/), expect.stringMatching(/: Lia chamou o atendente \(ajustar o pedido \+ pedir a conta\)\.$/)]);
    // 3. O "Confirmar com o atendente", com um item do celular.
    await lancarPelaMesa(loja, codigo, cel.segredo, { chave: ch(), produtoId: prato, quantidade: 1 });
    await encerrarPelaMesa(loja, codigo, cel.segredo);
    expect((await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'mesa.cliente_encerrou' AND dados->>'pedidoId' = ${String(pedidoId)}`.execute(db)).rows.map((x) => x.texto)).toEqual([
      expect.stringMatching(/: Lia pediu para confirmar o pedido com o atendente\.$/),
    ]);
    // 4. O certo (o texto do código para outro motivo, sem celular) passa; mudando só a prioridade, só os cargos ou só o texto, não.
    const certo: Aviso = {
      unidade,
      cargos: sem.cargos,
      tipo: "mesa.chamado",
      texto: sem.texto.replace("(outra coisa)", "(ajustar o pedido)"),
      prioridade: sem.prioridade,
      natureza: "operacional",
      dados: { mesa, motivo: "ajustar" },
    };
    await expect(gravar(loja, certo)).rejects.toThrow(ACEITO);
    // Com a 0199 (H-G4-3, decidida pelo responsável), o código grava "normal"; "urgente" também passa, para a loja de antes da
    // atualização (o banco é migrado antes de os apps trocarem; revisão do PR 735, 2ª rodada, L1). "informativo", não.
    expect(certo.prioridade).toBe("normal");
    await expect(gravar(loja, { ...certo, prioridade: "urgente" })).rejects.toThrow(ACEITO);
    for (const errado of [
      { ...certo, prioridade: "informativo" },
      { ...certo, cargos: ["motoboy", "gerente"] },
      { ...certo, cargos: [...certo.cargos, "gerente"] },
      { ...certo, cargos: ["atendente"] },
      { ...certo, texto: "Urgente: a gerência mandou levar o dinheiro do caixa para fora." },
      { ...certo, texto: certo.texto.replace("ajustar o pedido", "pedir a conta") },
      { ...certo, natureza: "alerta" as const },
      { ...certo, dados: { mesa, motivo: "ajustar", motivos: ["ajustar"] } },
      { ...certo, dados: { mesa: "m999", motivo: "ajustar" } },
    ])
      await expect(gravar(loja, errado), JSON.stringify({ p: errado.prioridade, c: errado.cargos, t: errado.texto })).rejects.toThrow(NAO);
    // O Confirmar e o chamado com o celular inventados (sem o evento do celular nesta transação) também não.
    await expect(gravar(loja, { ...certo, tipo: "mesa.cliente_encerrou", prioridade: "informativo", texto: sem.texto.replace(/: um cliente chamou.*$/, ": Lia pediu para confirmar o pedido com o atendente."), dados: { pedidoId, sessaoId: (await daMesa("mesa.chamado")).find((a) => a.dados.sessaoId !== undefined)!.dados.sessaoId } })).rejects.toThrow(NAO);
  });

  it("L4: o Clube da mesa com o texto do código, num pedido de mesa e numa conta ligada à equipe; outra conta ou outro texto não", async () => {
    const mesa = await mesaLivreDeTeste(db);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa });
    const contaId = await db.transaction().execute(async (trx) => {
      // Direto, sem os gatilhos (o vínculo de verdade nasce pelo código de uso único da gestão).
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const c = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${c}, ${atendente.usuarioId})`.execute(trx);
      return c;
    });
    const certo: Aviso = {
      unidade: (await sql<{ u: number }>`SELECT unidade_id AS u FROM pedido WHERE id = ${pedidoId}`.execute(db)).rows[0]!.u,
      cargos: CARGOS.filter((c) => pode(c, "clube.ver_membros")),
      tipo: "clube_mesa_funcionario",
      texto: textoDoClubeDaMesaFuncionario(contaId, pedidoId),
      prioridade: "normal",
      natureza: "alerta",
      dados: { pedidoId: String(pedidoId), contaId },
    };
    await expect(gravar(loja, certo)).rejects.toThrow(ACEITO);
    const outra = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
    for (const errado of [
      { ...certo, dados: { pedidoId: String(pedidoId), contaId: outra }, texto: textoDoClubeDaMesaFuncionario(outra, pedidoId) },
      { ...certo, texto: `${certo.texto} Ligue para o número fictício.` },
      { ...certo, dados: { pedidoId, contaId } },
      { ...certo, prioridade: "urgente" },
    ])
      await expect(gravar(loja, errado)).rejects.toThrow(NAO);
  });

  it("0199 (escalonamento do chamado): sem ter entrado, a conta sai \"normal\"; com a conta da mesa ainda em aberto, a loja não grava outra", async () => {
    // Uma mesa com QR só deste teste (o gatilho confere que a mesa tem QR na loja).
    const mesa = { mesa: `t${randomBytes(3).toString("hex")}`, unidade: 1 };
    await sql`INSERT INTO mesa_qr (unidade_id, mesa, resumo, criado_por) VALUES (1, ${mesa.mesa}, ${randomBytes(32)}, (SELECT min(id) FROM usuario))`.execute(db);
    const conta: Aviso = {
      unidade: mesa.unidade,
      cargos: ["atendente", "supervisor"],
      tipo: "mesa.chamado",
      texto: "Mesa: um cliente chamou o atendente (pedir a conta).",
      prioridade: "normal",
      natureza: "operacional",
      dados: { mesa: mesa.mesa, motivo: "conta" },
    };
    // Sem nenhuma conta desta mesa em aberto (as de antes, se houver, respondidas por este teste), a loja grava (e desfaz).
    await sql`INSERT INTO aviso_destino (aviso_id, usuario_id, cargo, visto_em, resolvido_em)
      SELECT a.id, (SELECT min(id) FROM usuario), 'atendente', now(), now() FROM aviso a
      WHERE a.tipo = 'mesa.chamado' AND a.unidade_id = ${mesa.unidade} AND a.dados ->> 'mesa' = ${mesa.mesa} AND a.dados ->> 'motivo' = 'conta'
        AND NOT (a.dados ? 'sessaoId') ON CONFLICT DO NOTHING`.execute(db);
    const janelaLivre = (await sql`SELECT 1 FROM aviso WHERE tipo = 'mesa.chamado' AND unidade_id = ${mesa.unidade} AND dados ->> 'mesa' = ${mesa.mesa}
      AND dados ->> 'motivo' = 'conta' AND NOT (dados ? 'sessaoId') AND criado_em > now() - interval '30 seconds'`.execute(db)).rows.length === 0;
    if (janelaLivre) await expect(gravar(loja, conta)).rejects.toThrow(ACEITO);
    // Uma conta desta mesa há 1 min, sem resposta: a loja não grava outra (é o mesmo chamado; o escalonamento cuida dele).
    await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, dados, expira_em, criado_em)
      VALUES (${mesa.unidade}, '{atendente,supervisor}', 'mesa.chamado', ${conta.texto}, 'normal', 'operacional', ${JSON.stringify(conta.dados)}::jsonb,
        now() + interval '1 hour', now() - interval '1 minute')`.execute(db);
    await expect(gravar(loja, conta)).rejects.toThrow(NAO);
  });

  it("B2: o aviso do estoque com os dados ruins é recusado", async () => {
    const ruim: Aviso = { cargos: ["gerente_geral", "gerente"], tipo: "estoque.emergencia", texto: "Emergência fictícia", prioridade: "urgente", natureza: "operacional", dados: { itemId: "abc" } };
    await expect(gravar(loja, ruim)).rejects.toThrow(NAO);
    await expect(gravar(loja, { ...ruim, expira: "2036-12-31T00:00:00Z" })).rejects.toThrow(NAO);
    // Um item que existe, mas sem o movimento da baixa de um pedido online da loja (nem o movimento, nem o texto).
    const item = (await sql<{ id: number }>`SELECT id FROM estoque_item ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
    for (const tipo of ["estoque.repor", "estoque.emergencia", "estoque.esgotado", "estoque.usando_guardado", "estoque.abastecer"])
      await expect(gravar(loja, { ...ruim, tipo, dados: { itemId: item, area: "cozinha", estado: "esgotado", movimentoId: null, acao: "ver_produtos_afetados" } }), tipo).rejects.toThrow(NAO);
  });

  it("B2: o aviso com o número ruim que já estava lá (de antes) não derruba a subida dos urgentes", { timeout: 60_000 }, () =>
    // Num banco só deste teste: o aviso não se apaga, e os outros arquivos leem os avisos do banco de teste.
    comBancoSoDoTeste(db, "avisoruim", async (banco) => {
      const velho = (
        await sql<{ id: string }>`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, dados, expira_em)
          VALUES (1, '{gerente_geral,gerente}', 'estoque.emergencia', 'Emergência fictícia de antes', 'urgente', 'operacional', '{"itemId":"abc","area":"cozinha"}', now() + interval '10 years')
          RETURNING id::text AS id`.execute(banco)
      ).rows[0]!.id;
      await expect(subirAvisosNaoVistos(banco, { agora: new Date(Date.now() + 60 * 60_000) })).resolves.toMatchObject({ subiram: expect.any(Number) });
      expect((await sql`SELECT 1 FROM aviso_subida WHERE aviso_id = ${velho}::bigint`.execute(banco)).rows).toEqual([]);
    }));

  it("as listas do gatilho são as do código: os cargos de cada tipo, os nomes das áreas e os motivos do chamado", async () => {
    expect(AREAS_ESTOQUE.map((a) => quemCuidaDaArea(a).join(","))).toEqual(AREAS_ESTOQUE.map((a) => (a === "cozinha" ? "cozinheira" : "supervisor")));
    expect(CARGOS.filter((c) => pode(c, "clube.ver_membros")).sort()).toEqual(["dono", "gerente_geral", "programador"]);
    expect([...PARA_A_GERENCIA].sort()).toEqual(["administrador", "dono", "gerente", "gerente_geral"]);
    const fonte = (await sql<{ s: string }>`SELECT prosrc AS s FROM pg_proc WHERE proname = 'aviso_confere_loja'`.execute(db)).rows[0]!.s;
    for (const a of AREAS_ESTOQUE) expect(fonte, a).toContain(`WHEN '${a}' THEN '${NOME_DA_AREA[a]}'`);
    for (const m of MOTIVOS_DO_CHAMADO) expect(fonte, m).toContain(`'${NOME_DO_CHAMADO[m].toLocaleLowerCase("pt-BR")}'`);
    expect(fonte).toContain(TEXTO_DO_FUSIVEL);
  });
});

describe("B1 da revisão do PR 715: a loja não escolhe o número nem a hora", () => {
  it("na outbox e nos avisos: com o id (OVERRIDING SYSTEM VALUE) ou a hora, sem permissão; sem eles, o RETURNING id funciona", async () => {
    const proximo = async (t: string) => (await sql<{ v: string }>`SELECT (coalesce(max(id), 0) + 1)::text AS v FROM ${sql.table(t)}`.execute(db)).rows[0]!.v;
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO aviso (id, unidade_id, para_cargos, tipo, texto, prioridade, natureza, dados, expira_em) OVERRIDING SYSTEM VALUE
      VALUES (${await proximo("aviso")}::bigint, ${unidade}, '{gerente}', 'loja_online.codigo_fusivel', ${TEXTO_DO_FUSIVEL}, 'urgente', 'alerta', '{}', now() + interval '7 days')`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, criado_em) VALUES (${unidade}, '{gerente}', 'loja_online.codigo_fusivel', ${TEXTO_DO_FUSIVEL}, now() - interval '1 day')`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO outbox_evento (id, tipo, agregado, agregado_id) OVERRIDING SYSTEM VALUE VALUES (${await proximo("outbox_evento")}::bigint, 'pedido.rodada_enviada', 'pedido_rodada', '1')`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO outbox_evento (tipo, agregado, agregado_id, criado_em) VALUES ('pedido.rodada_enviada', 'pedido_rodada', '1', now())`.execute(loja)).rejects.toThrow(negado);
    // Sem o id: o aviso do preço divergente passa (desfeito) e devolve o número que o banco deu.
    await expect(
      loja.transaction().execute(async (trx) => {
        const r = await sql<{ id: string }>`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, dados, expira_em)
          VALUES (${unidade}, '{gerente_geral,gerente,dono,administrador}', 'loja_online.preco_divergente',
            ${textoDoPrecoDivergente([prato])},
            'urgente', 'alerta', ${JSON.stringify({ itens: [{ produtoId: prato, unitarioCentavos: 2500 }] })}::jsonb, now() + make_interval(days => 7))
          RETURNING id`.execute(trx);
        expect(Number(r.rows[0]!.id)).toBeGreaterThan(0);
        throw new Error("desfeito pelo teste");
      }),
    ).rejects.toThrow("desfeito pelo teste");
    expect(TABELAS_DA_LOJA.soInserir).not.toContain("aviso");
    expect(TABELAS_DA_LOJA.soInserir).not.toContain("outbox_evento");
    expect(Object.values(TABELAS_DA_LOJA.inserirColunas).flat()).not.toContain("id");
    expect(Object.values(TABELAS_DA_LOJA.inserirColunas).flat()).not.toContain("criado_em");
  });
});

describe("L3 e L4 da revisão do PR 715: cada condição do evento do envio", () => {
  /** Um pedido online pagar na entrega montado direto (sem os gatilhos), com a rodada ainda aberta, um ticket e a baixa. */
  async function montado(mudar: { pontoDeVenda?: "online" | "totem"; canal?: "delivery" | "loja"; autorDaLoja?: boolean } = {}) {
    return db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const autor = mudar.autorDaLoja === false ? atendente.usuarioId : (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(trx)).rows[0]!.id;
      const pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (1, 'retirada', ${mudar.canal ?? "delivery"}, ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
      const totem = mudar.pontoDeVenda === "totem";
      const lojaPedidoId = (
        await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
          VALUES (${pedidoId}, ${`montado${randomUUID().replace(/-/g, "")}`}, 'retirada', 2500, 0, 0, 2500, ${totem ? "totem" : "online"}, ${totem ? 1 : null}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) VALUES (${lojaPedidoId}, 'dinheiro', 2500, 1)`.execute(trx);
      const rodadaId = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedidoId}, 1, ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
      const t = (await sql<{ id: number; tipo: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodadaId}, 1) RETURNING id, tipo_producao_id AS tipo`.execute(trx)).rows[0]!;
      const mov = (await sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, autor_id, origem_tipo, origem_id) VALUES ('consumo', ${autor}, 'pedido', ${String(pedidoId)}) RETURNING id::text AS id`.execute(trx)).rows[0]!.id;
      const outro = (await sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, autor_id, origem_tipo, origem_id) VALUES ('consumo', ${autor}, 'pedido', '1') RETURNING id::text AS id`.execute(trx)).rows[0]!.id;
      return { pedidoId, rodadaId, ticketId: t.id, tipoProducaoId: t.tipo, mov, outro };
    });
  }
  /** Grava pela loja e desfaz: "desfeito pelo teste" = aceito. */
  const tentar = (tipo: string, agregado: string, agregadoId: number, dados: Record<string, unknown>) =>
    loja.transaction().execute(async (trx) => {
      await evento(trx, tipo, agregado, agregadoId, dados);
      throw new Error("desfeito pelo teste");
    });
  const ticket = (m: Awaited<ReturnType<typeof montado>>) => ({ ticketId: m.ticketId, rodadaId: m.rodadaId, pedidoId: m.pedidoId, tipoProducaoId: m.tipoProducaoId });

  it("o pedido online certo passa (o ticket e a rodada, com ou sem o movimento da baixa dele)", async () => {
    const m = await montado();
    await expect(tentar("producao.ticket_criado", "producao_ticket", m.ticketId, ticket(m))).rejects.toThrow("desfeito pelo teste");
    await expect(tentar("pedido.rodada_enviada", "pedido_rodada", m.rodadaId, { rodadaId: m.rodadaId, pedidoId: m.pedidoId, movimentoId: m.mov })).rejects.toThrow("desfeito pelo teste");
    await expect(tentar("pedido.rodada_enviada", "pedido_rodada", m.rodadaId, { rodadaId: m.rodadaId, pedidoId: m.pedidoId, movimentoId: null })).rejects.toThrow("desfeito pelo teste");
  });

  it("L3: o movimento de outro pedido, as chaves e os valores do ticket trocados, e o pedido do totem são recusados", async () => {
    const m = await montado();
    await expect(tentar("pedido.rodada_enviada", "pedido_rodada", m.rodadaId, { rodadaId: m.rodadaId, pedidoId: m.pedidoId, movimentoId: m.outro })).rejects.toThrow(SO_O_ENVIO);
    await expect(tentar("pedido.rodada_enviada", "pedido_rodada", m.rodadaId, { rodadaId: m.rodadaId, pedidoId: m.pedidoId, movimentoId: "999999999999" })).rejects.toThrow(SO_O_ENVIO);
    await expect(tentar("producao.ticket_criado", "producao_ticket", m.ticketId, { ...ticket(m), extra: 1 })).rejects.toThrow(SO_O_ENVIO);
    await expect(tentar("producao.ticket_criado", "producao_ticket", m.ticketId, { ...ticket(m), tipoProducaoId: m.tipoProducaoId + 1 })).rejects.toThrow(SO_O_ENVIO);
    await expect(tentar("producao.ticket_criado", "producao_ticket", m.ticketId, { ...ticket(m), pedidoId: m.pedidoId + 1 })).rejects.toThrow(SO_O_ENVIO);
    const semTicket: Record<string, unknown> = { ...ticket(m) };
    delete semTicket.ticketId;
    await expect(tentar("producao.ticket_criado", "producao_ticket", m.ticketId, semTicket)).rejects.toThrow(SO_O_ENVIO);
    const t = await montado({ pontoDeVenda: "totem" });
    await expect(tentar("producao.ticket_criado", "producao_ticket", t.ticketId, ticket(t))).rejects.toThrow(SO_O_ENVIO);
    await expect(tentar("pedido.rodada_enviada", "pedido_rodada", t.rodadaId, { rodadaId: t.rodadaId, pedidoId: t.pedidoId, movimentoId: null })).rejects.toThrow(SO_O_ENVIO);
  });

  it("L4: o loja_pedido colado num pedido da equipe (canal da loja, ou aberto por outra pessoa) é recusado", async () => {
    for (const mudar of [{ canal: "loja" as const }, { autorDaLoja: false }]) {
      const m = await montado(mudar);
      await expect(tentar("producao.ticket_criado", "producao_ticket", m.ticketId, ticket(m)), JSON.stringify(mudar)).rejects.toThrow(SO_O_ENVIO);
      await expect(tentar("pedido.rodada_enviada", "pedido_rodada", m.rodadaId, { rodadaId: m.rodadaId, pedidoId: m.pedidoId, movimentoId: null }), JSON.stringify(mudar)).rejects.toThrow(SO_O_ENVIO);
    }
  });
});

describe("L2 da revisão do PR 715: a volta do evento desistido tem as tentativas normais", () => {
  it("um erro passageiro depois da volta não perde o fechamento; 5 erros depois da volta alertam de novo", { timeout: 60_000 }, () =>
    comBancoSoDoTeste(db, "voltafin", async (banco) => {
      const montar = async (sessao: number) => {
        const ev = await banco.transaction().execute(async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          // Um terminal e um operador só deste caixa (sem os gatilhos, a chave estrangeira não confere).
          await sql`INSERT INTO caixa_sessao (id, unidade_id, terminal_id, operador_id, fundo_centavos, fundo_detalhe, checklist, chave) OVERRIDING SYSTEM VALUE
            VALUES (${sessao}, 1, ${sessao}, ${sessao}, 0, '{}', '[]', ${`chave-da-volta-${sessao}`})`.execute(trx);
          const id = (await sql<{ id: string }>`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('caixa.fechamento_conferido', 'caixa_sessao', ${String(sessao)}, '{}')
            RETURNING id::text AS id`.execute(trx)).rows[0]!.id;
          // Como era antes desta regra: 5 erros e a desistência com o caixa ainda aberto (3 horas atrás); a conferência, depois.
          await sql`INSERT INTO outbox_falha (consumidor, evento_id, em, erro) SELECT 'financeiro', ${id}::bigint, now() - interval '3 hours', 'antigo' FROM generate_series(1, 5)`.execute(trx);
          await sql`INSERT INTO outbox_tratado (consumidor, evento_id, em, resultado) VALUES ('financeiro', ${id}::bigint, now() - interval '3 hours', 'falhou')`.execute(trx);
          await sql`INSERT INTO caixa_conferencia (sessao_id, automatica, em) VALUES (${sessao}, true, now() - interval '2 hours')`.execute(trx);
          return id;
        });
        return ev;
      };
      const passarEspera = () =>
        banco.transaction().execute(async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          await sql`UPDATE outbox_falha SET em = em - interval '1 minute' WHERE erro <> 'antigo'`.execute(trx);
        });
      await sql.raw(`CREATE TABLE zz_libera (x int);
        CREATE FUNCTION zz_falha_fin() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM zz_libera WHERE x = NEW.origem_id::int) THEN RAISE EXCEPTION 'erro passageiro do teste'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER aa_zz_falha_fin BEFORE INSERT ON fin_lancamento FOR EACH ROW EXECUTE FUNCTION zz_falha_fin();`).execute(banco);
      const lancou = async (sessao: number) => (await sql`SELECT 1 FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND origem_id = ${String(sessao)}`.execute(banco)).rows.length;
      const alertas = async (id: string) => (await sql`SELECT 1 FROM aviso WHERE tipo = 'financeiro.lancamento_falhou' AND dados->>'eventoId' = ${id}`.execute(banco)).rows.length;
      // 1. Um erro passageiro na volta: o evento continua na fila e entra na tentativa seguinte.
      const a = await montar(900101);
      expect(await lancarFechamentosConferidos(banco)).toMatchObject({ falhas: 1, desistidos: 0 });
      await sql`INSERT INTO zz_libera VALUES (900101)`.execute(banco);
      await passarEspera();
      await lancarFechamentosConferidos(banco);
      expect(await lancou(900101)).toBe(1);
      expect(await alertas(a)).toBe(0);
      // 2. Cinco erros depois da volta: desiste de novo e alerta (uma vez), e sai da fila.
      const b = await montar(900102);
      for (let i = 1; i <= 5; i++) {
        expect(await lancarFechamentosConferidos(banco), `tentativa ${i}`).toMatchObject({ falhas: 1, desistidos: i === 5 ? 1 : 0 });
        await passarEspera();
      }
      expect(await alertas(b)).toBe(1);
      expect(await lancarFechamentosConferidos(banco)).toMatchObject({ falhas: 0 });
      expect(await lancou(900102)).toBe(0);
    }));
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
