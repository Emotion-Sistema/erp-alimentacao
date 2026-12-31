/**
 * Núcleo fiscal com emissor simulado (E20 parte 1; RC-06; decisão 0048), contra PostgreSQL real:
 * - o Pago pede a nota pela outbox, na mesma transação, uma vez só (desligada: não pede);
 * - uma nota só por pedido com evento repetido, dois workers, Pago de novo, timeout seguido de reenvio e resposta
 *   duplicada (a consulta antes de reenviar);
 * - rejeição (do emissor e local, por falta do NCM), correção e reenvio com a mesma referência;
 * - contingência; cancelamento dentro e fora do prazo, sem prazo e recusado;
 * - numeração do sistema sem buraco nem repetição sob concorrência;
 * - permissões, nada se apaga, a baixa de estoque (RC-01) não muda e o simulador recusado em produção.
 * Os códigos fiscais dos produtos daqui são FICTÍCIOS (só o formato vale); nenhum dado real.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  CARGOS_DO_FISCAL,
  EmissorFiscalSimulado,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  ambientePermiteEmissorSimulado,
  calcularConta,
  cancelarItemEnviado,
  cancelarNotasPedidas,
  consultarNotasEmAberto,
  aplicarConvenio,
  alertarNotasSemResposta,
  descartarConferidoNoPortal,
  descartarNota,
  dividirConta,
  salvarConvenio,
  salvarPessoaDoConvenio,
  type NotaParaEmitir,
  emitirNotaDeNovo,
  semSegredos,
  vendaParaQuemVe,
  type EmissorFiscal,
  criarTerminal,
  cpfFicticio, criarUsuario,
  emissorFiscalDoAmbiente,
  emissorPedido,
  enviarNotasPendentes,
  enviarRodada,
  estornarPagamento,
  lancarItem,
  limitePorSinalPermitido,
  listarNotas,
  motivoSemValores,
  pedirCancelamentoDaNota,
  receberPagamento,
  reenviarNota,
  referenciaDaNota,
  rodarFiscal,
  salvarCategoria,
  salvarConfigFiscal,
  salvarFiscalDoProduto,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  tratarPedidosDeNota,
  verConfigFiscal,
  verConta,
  verFiscalDoProduto,
  verNota,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, loginDoWorker, prepararDados } from "./apoio";
import { desligarGatilhoDoAviso, religarGatilhoDoAviso } from "./aviso-trava";

let db: Banco;
let emissor: EmissorFiscalSimulado;
let socio: Ator;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let supervisor: Ator;
let financeiro: Ator;
let cat: number;
let tipo: number;
let unidadeId: number;
/** O código desta instalação, que entra na referência de cada nota. */
let instalacao: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-fiscal-${sufixo}-${++n}`;
/**
 * O limite de cada chamada ao emissor, nos testes: nunca estoura pelo relógio. Com um limite de relógio curto (era
 * 300 ms), uma máquina carregada deixava o processo sem CPU por mais que isso no meio de uma chamada normal (o emissor
 * simulado responde em poucos ms) e a nota virava "sem resposta" sem o teste pedir. Aqui quem decide "sem resposta" é o
 * simulador (programar) ou o teste, por sinal (o de demora, abaixo), nunca a velocidade da máquina.
 */
const nunca = () => new Promise<never>(() => undefined);
/** Opções do worker nos testes: o limite acima e sem esperar para consultar. */
const RAPIDO = { limiteEsgotado: nunca, esperaSegundos: 0, perdidoSegundos: 0 };
/** A contingência do simulador dura isto (não termina sozinha no meio do teste); o teste a encerra com contingenciaAcabou. */
const CONTINGENCIA_LONGA_SEGUNDOS = 3600;
const sup = { login: `fiscal.sup.${sufixo}`, senha: SENHA_DE_TESTE };
// Códigos FICTÍCIOS, só no formato (nada de valor fiscal real).
const FISCAL_FICTICIO = { ncm: "12345678", cfop: "1234", cst: "123", origem: "9" };

async function erroDoBanco(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("era esperado um erro do banco");
}

const configPadrao = { emissaoLigada: true, regime: "a_definir", numeracao: "provedor", serie: null, ultimoNumero: null, prazoCancelamentoMinutos: 30 };
const configurar = (mudar: Record<string, unknown> = {}) => salvarConfigFiscal(db, socio, { ...configPadrao, ...mudar }, emissor);

async function produto(preco: number, comFiscal: boolean | Partial<typeof FISCAL_FICTICIO> = true): Promise<{ id: number; nome: string }> {
  const nome = `Prod fiscal ${sufixo} ${++n}`;
  const p = await salvarProduto(db, socio, { nome, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  if (comFiscal) {
    const f = comFiscal === true ? FISCAL_FICTICIO : { ncm: null, cfop: null, cst: null, origem: null, ...comFiscal };
    await salvarFiscalDoProduto(db, socio, { produtoId: p.id, ...f });
  }
  return { id: p.id, nome };
}

/** Pedidos deste arquivo (encerrados no fim, para não poluir os outros arquivos). */
const criados: number[] = [];
async function pedidoPago(itens: { produtoId: number; quantidade: number }[], opcoes: { pagar?: boolean } = {}) {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  criados.push(pedidoId);
  let rodadaId = 0;
  for (const i of itens) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId: i.produtoId, quantidade: i.quantidade })).rodadaId;
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  const conta = await calcularConta(db, pedidoId);
  let pagamentoId = 0;
  if (opcoes.pagar !== false) {
    const c = await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: conta.totalCentavos, recebidoCentavos: conta.totalCentavos, chave: ch() });
    pagamentoId = c.pagamentos[0]!.id;
  }
  return { pedidoId, referencia: referenciaDaNota(instalacao, unidadeId, pedidoId, 1), totalCentavos: conta.totalCentavos, pagamentoId };
}
async function pagoCom(preco = 1500, comFiscal: boolean | Partial<typeof FISCAL_FICTICIO> = true) {
  const p = await produto(preco, comFiscal);
  return { ...(await pedidoPago([{ produtoId: p.id, quantidade: 1 }])), produto: p };
}

const documentos = async (pedidoId: number) =>
  (await sql<{ id: number; situacao: string; referencia: string; numero: number | null; serie: number | null }>`
    SELECT d.id, s.situacao, d.referencia, d.numero, d.serie FROM fiscal_documento d JOIN fiscal_documento_situacao s ON s.documento_id = d.id
    WHERE d.pedido_id = ${pedidoId} ORDER BY d.sequencia`.execute(db)).rows;
const situacao = async (pedidoId: number) => (await documentos(pedidoId)).at(-1)?.situacao ?? null;
const docId = async (pedidoId: number) => (await documentos(pedidoId))[0]!.id;
/** Volta a hora dos envios de emissão da nota (só aqui: o registro é imutável, o gatilho sai só nesta transação). */
async function envioHa(documentoId: number, minutos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TABLE fiscal_envio DISABLE TRIGGER fiscal_envio_imutavel`.execute(trx);
    await sql`UPDATE fiscal_envio SET em = em - make_interval(mins => ${minutos}) WHERE documento_id = ${documentoId} AND operacao = 'emitir'`.execute(trx);
    await sql`ALTER TABLE fiscal_envio ENABLE TRIGGER fiscal_envio_imutavel`.execute(trx);
  });
}
/** Volta a hora das respostas da nota (para a consulta da descartada, que espera 10 minutos entre uma e outra). */
async function respostasHa(documentoId: number, minutos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TABLE fiscal_resposta DISABLE TRIGGER fiscal_resposta_imutavel`.execute(trx);
    await sql`ALTER TABLE fiscal_envio DISABLE TRIGGER fiscal_envio_imutavel`.execute(trx);
    await sql`UPDATE fiscal_resposta r SET em = r.em - make_interval(mins => ${minutos}) FROM fiscal_envio e WHERE e.id = r.envio_id AND e.documento_id = ${documentoId}`.execute(trx);
    await sql`UPDATE fiscal_envio SET em = em - make_interval(mins => ${minutos}) WHERE documento_id = ${documentoId} AND operacao = 'consultar'`.execute(trx);
    await sql`ALTER TABLE fiscal_resposta ENABLE TRIGGER fiscal_resposta_imutavel`.execute(trx);
    await sql`ALTER TABLE fiscal_envio ENABLE TRIGGER fiscal_envio_imutavel`.execute(trx);
  });
}
const docIdDa = async (pedidoId: number, sequencia: number) => (await documentos(pedidoId))[sequencia - 1]!.id;
const eventosDoPedido = async (pedidoId: number) =>
  (await sql<{ id: string }>`SELECT id::text AS id FROM outbox_evento WHERE tipo = 'fiscal.emissao_pedida' AND dados ->> 'pedidoId' = ${String(pedidoId)}`.execute(db)).rows;
/** Muda a hora em que as notas foram pedidas (só no banco de teste, por cima do gatilho: o documento não muda). */
async function pedidasEm(quando: ReturnType<typeof sql>, ...ids: number[]) {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE fiscal_documento SET criado_em = ${quando} WHERE id = ANY(${ids}::int[])`.execute(trx);
  });
}
/**
 * Supervisor e caixa veem só as notas de hoje (decisão 0048, H2). Para o teste não depender da hora em que roda, a nota passa
 * a ser "pedida" 12 horas à frente do agora do banco: continua "de hoje" mesmo se a meia-noite passar no meio do teste (o
 * recorte só olha o começo do dia).
 */
const paraHoje = (...ids: number[]) => pedidasEm(sql`clock_timestamp() + interval '12 hours'`, ...ids);
/** Um minuto antes do começo de hoje, no fuso da unidade: "de ontem" mesmo se a meia-noite passar no meio do teste. */
const COMECO_DE_HOJE = sql`(SELECT ((clock_timestamp() AT TIME ZONE u.fuso_horario)::date)::timestamp AT TIME ZONE u.fuso_horario FROM unidade u WHERE u.id = fiscal_documento.unidade_id)`;
const paraOntem = (...ids: number[]) => pedidasEm(sql`${COMECO_DE_HOJE} - interval '1 minute'`, ...ids);

const alertas = async (tipoDoAviso: string, pedidoId: number) =>
  (await sql<{ texto: string; para_cargos: string[] }>`SELECT texto, para_cargos FROM aviso WHERE tipo = ${tipoDoAviso} AND dados ->> 'pedidoId' = ${String(pedidoId)}`.execute(db)).rows;
const respostas = async (pedidoId: number) =>
  (await sql<{ operacao: string; resultado: string | null }>`
    SELECT e.operacao, r.resultado FROM fiscal_envio e JOIN fiscal_documento d ON d.id = e.documento_id LEFT JOIN fiscal_resposta r ON r.envio_id = e.id
    WHERE d.pedido_id = ${pedidoId} ORDER BY e.id`.execute(db)).rows;
/** O provedor simulado transmitiu a nota da contingência agora (no lugar de esperar o relógio passar). Só a tabela do simulador. */
async function contingenciaAcabou(referencia: string) {
  await sql`UPDATE fiscal_simulador_nota SET contingencia_ate = clock_timestamp() WHERE referencia = ${referencia} AND contingencia_ate IS NOT NULL`.execute(db);
}

/** Cria a nota do Pago e a envia (o caminho comum do worker). */
async function emitir(pedidoId: number) {
  await tratarPedidosDeNota(db);
  await enviarNotasPendentes(db, emissor, RAPIDO);
  return situacao(pedidoId);
}

/** Volta a hora da autorização (só aqui: o histórico é imutável, o gatilho sai só nesta transação). */
async function autorizadaHa(documentoId: number, minutos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TABLE fiscal_documento_evento DISABLE TRIGGER fiscal_documento_evento_imutavel`.execute(trx);
    await sql`UPDATE fiscal_documento_evento SET em = em - make_interval(mins => ${minutos}), autorizada_em = autorizada_em - make_interval(mins => ${minutos})
      WHERE documento_id = ${documentoId} AND situacao = 'autorizada'`.execute(trx);
    await sql`ALTER TABLE fiscal_documento_evento ENABLE TRIGGER fiscal_documento_evento_imutavel`.execute(trx);
  });
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  emissor = new EmissorFiscalSimulado(db, { env: { NODE_ENV: "test" } });
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  financeiro = await atorDoCargo(db, "financeiro");
  cat = (await salvarCategoria(db, socio, { nome: `Fiscal ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, socio, { nome: `Chapa fiscal ${sufixo}`, area: "cozinha" })).id;
  const login = `fiscal.cx.${sufixo}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa fiscal ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Supervisor fiscal ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  caixa = await atorDoCargo(db, "caixa", login);
  supervisor = await atorDoCargo(db, "supervisor", sup.login);
  unidadeId = caixa.unidadeId!;
  instalacao = (await sql<{ codigo: string }>`SELECT codigo FROM fiscal_instalacao ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.codigo;
  const t = (await criarTerminal(db, socio, { nome: `Fiscal ${sufixo}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  // A emissão fica ligada só enquanto este arquivo roda (no fim, desliga: os outros arquivos não pedem nota).
  await configurar();
  // Pedidos de nota de outros arquivos que tenham ficado (não deveriam): tratados antes, para não misturar.
  await tratarPedidosDeNota(db);
});
afterAll(async () => {
  await salvarConfigFiscal(db, socio, { ...configPadrao, emissaoLigada: false, prazoCancelamentoMinutos: null }, emissor);
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${socio.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-fiscal-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login = ${`fiscal.cx.${sufixo}`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login = ${`fiscal.cx.${sufixo}`}`.execute(db);
  await db.destroy();
});

describe("o Pago pede a nota", () => {
  it("o Pago põe UM pedido de nota na outbox, na mesma transação; o worker cria a nota e o emissor autoriza", async () => {
    const movimentosAntes = Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento`.execute(db)).rows[0]!.n);
    const p = await pagoCom(2500);
    expect(await eventosDoPedido(p.pedidoId)).toHaveLength(1);
    expect(await situacao(p.pedidoId)).toBeNull();
    expect((await tratarPedidosDeNota(db)).criados).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    // O worker encerrando: a nota não é pega (nem marcada "enviando"); sai na próxima volta, uma vez.
    expect((await enviarNotasPendentes(db, emissor, { ...RAPIDO, parar: () => true })).autorizadas).toBe(0);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    expect((await enviarNotasPendentes(db, emissor, RAPIDO)).autorizadas).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1, autorizadas: 1 });
    // A nota guarda a venda como estava no Pago e o envio guarda o cadastro fiscal do momento.
    const doc = (await sql<{ venda: { totalCentavos: number; itens: unknown[] }; conteudo: { itens: { ncm: string }[] } }>`
      SELECT d.venda, e.conteudo FROM fiscal_documento d JOIN fiscal_envio e ON e.documento_id = d.id WHERE d.pedido_id = ${p.pedidoId} AND e.operacao = 'emitir'`.execute(db)).rows[0]!;
    expect(doc.venda.totalCentavos).toBe(2500);
    expect(doc.conteudo.itens[0]!.ncm).toBe(FISCAL_FICTICIO.ncm);
    // O caixa vê a situação na conta (sem lista e sem valores do financeiro).
    expect((await verConta(db, caixa, { pedidoId: p.pedidoId })).notaFiscal).toMatchObject({ situacao: "autorizada", texto: "Nota autorizada." });
    // RC-01: a nota não mexe no estoque (a baixa é na liberação para a produção, antes; nada a mais aqui).
    const depoisDoPedido = Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento`.execute(db)).rows[0]!.n);
    await rodarFiscal(db, emissor, RAPIDO);
    expect(Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento`.execute(db)).rows[0]!.n)).toBe(depoisDoPedido);
    expect(depoisDoPedido).toBeGreaterThanOrEqual(movimentosAntes);
  });

  it("item cancelado: a nota leva só o que ficou na conta (sem, com um e com dois cancelamentos; o cancelado inteiro não vai), na ordem da conta", async () => {
    const itens: { id: number; nome: string; preco: number; quantidade: number; cancelar: number[] }[] = [];
    for (const [preco, quantidade, cancelar] of [
      [1000, 3, []],
      [700, 4, [1]],
      [500, 6, [1, 2]],
      [900, 2, [1, 1]],
      [300, 1, []],
    ] as [number, number, number[]][]) itens.push({ ...(await produto(preco)), preco, quantidade, cancelar });
    const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
    criados.push(pedidoId);
    const lancados = [];
    for (const i of itens) lancados.push(await lancarItem(db, atendente, { pedidoId, produtoId: i.id, quantidade: i.quantidade }));
    await enviarRodada(db, atendente, { pedidoId, rodadaId: lancados[0]!.rodadaId });
    for (const [k, i] of itens.entries())
      for (const quantidade of i.cancelar)
        await cancelarItemEnviado(db, supervisor, { pedidoId, pedidoItemId: lancados[k]!.itemId, quantidade, materialServe: true, motivoTipo: "outro", motivo: "Lançado a mais", chave: ch() });
    const total = 3 * 1000 + 3 * 700 + 3 * 500 + 300;
    expect((await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: total, recebidoCentavos: total, chave: ch() })).quitada).toBe(true);
    await tratarPedidosDeNota(db);
    const venda = (await sql<{ venda: Record<string, unknown> }>`SELECT venda FROM fiscal_documento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.venda;
    const linha = (k: number, quantidade: number) => ({
      produtoId: itens[k]!.id, produto: itens[k]!.nome, quantidade, unitarioCentavos: itens[k]!.preco, totalCentavos: itens[k]!.preco * quantidade, descontoCentavos: 0,
    });
    expect(venda).toMatchObject({ itensCentavos: total, descontoCentavos: 0, servicoCentavos: 0, entregaCentavos: 0, totalCentavos: total, pagamentos: [{ forma: "dinheiro", valorCentavos: total }] });
    expect(venda.itens).toEqual([linha(0, 3), linha(1, 3), linha(2, 3), linha(4, 1)]);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(pedidoId)).toBe("autorizada");
  });

  it("emissão desligada: o Pago não pede nota (e nada fica para trás para ser emitido depois)", async () => {
    await configurar({ emissaoLigada: false });
    try {
      const p = await pagoCom();
      expect(await eventosDoPedido(p.pedidoId)).toHaveLength(0);
      await tratarPedidosDeNota(db);
      expect(await documentos(p.pedidoId)).toHaveLength(0);
    } finally {
      await configurar();
    }
  });

  it("evento repetido e dois workers ao mesmo tempo: um documento só", async () => {
    const pedidos = [];
    for (let i = 0; i < 4; i++) pedidos.push(await pagoCom());
    const db2 = bancoDeTeste();
    const db3 = bancoDeTeste();
    try {
      const r = await Promise.all([tratarPedidosDeNota(db), tratarPedidosDeNota(db2), tratarPedidosDeNota(db3)]);
      expect(r.reduce((t, x) => t + x.criados, 0)).toBe(4);
      // De novo (evento já tratado): nada.
      expect((await tratarPedidosDeNota(db)).criados).toBe(0);
      for (const p of pedidos) expect(await documentos(p.pedidoId)).toHaveLength(1);
      // Dois workers enviando, com o emissor demorando: cada nota vai UMA vez ao emissor.
      for (const p of pedidos) await emissor.programar("demora", { referencia: p.referencia, parametro: 150 });
      const e = await Promise.all([enviarNotasPendentes(db, emissor, { limiteEsgotado: nunca }), enviarNotasPendentes(db2, emissor, { limiteEsgotado: nunca })]);
      expect(e[0].autorizadas + e[1].autorizadas).toBe(4);
      for (const p of pedidos) {
        expect(await situacao(p.pedidoId)).toBe("autorizada");
        expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1, autorizadas: 1 });
      }
    } finally {
      await db2.destroy();
      await db3.destroy();
    }
  });

  it("estorno depois da nota e Pago de novo: nenhuma nota a mais; avisa quem cuida do fiscal (e o valor diferente)", async () => {
    const a = await produto(2000);
    const b = await produto(700);
    const p = await pedidoPago([{ produtoId: a.id, quantidade: 1 }]);
    expect(await emitir(p.pedidoId)).toBe("autorizada");
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Errou a forma", autorizacao: sup });
    await tratarPedidosDeNota(db);
    const reaberta = await alertas("fiscal.conta_reaberta", p.pedidoId);
    expect(reaberta).toHaveLength(1);
    expect([...reaberta[0]!.para_cargos].sort()).toEqual([...CARGOS_DO_FISCAL].sort());
    // Mais um item e o Pago de novo (outro valor): a nota não se repete; alerta de valor diferente.
    const rodada = (await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.id, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: rodada });
    await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 2700, chave: ch() });
    expect(await eventosDoPedido(p.pedidoId)).toHaveLength(2);
    await rodarFiscal(db, emissor, RAPIDO);
    expect(await documentos(p.pedidoId)).toHaveLength(1);
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1, autorizadas: 1 });
    expect((await alertas("fiscal.conta_mudou", p.pedidoId))[0]!.texto).toMatch(/R\$\s*27,00.*R\$\s*20,00/);
  });

  it("sem emissor ligado (produção hoje): o worker só cria as notas, que ficam pendentes", async () => {
    const p = await pagoCom();
    const r = await rodarFiscal(db, null);
    expect(r.pedidos.criados).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
  });
});

describe("timeout, demora, resposta duplicada e contingência", () => {
  it("o emissor autorizou e a resposta se perdeu: o worker CONSULTA antes de reenviar e acha a nota (uma só)", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("sem_resposta", { referencia: p.referencia });
    expect((await enviarNotasPendentes(db, emissor, RAPIDO)).semResposta).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("enviando");
    // Enviar de novo não reenvia (não está pendente); a consulta resolve.
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect((await consultarNotasEmAberto(db, emissor, { ...RAPIDO, parar: () => true })).autorizadas).toBe(0);
    expect((await consultarNotasEmAberto(db, emissor, RAPIDO)).autorizadas).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1, consultar: 1, autorizadas: 1 });
    expect((await respostas(p.pedidoId)).map((r) => r.resultado)).toEqual(["sem_resposta", "autorizada"]);
  });

  it("a nota nem chegou ao emissor: a consulta diz que ele não a conhece, ela volta a pendente e vai de novo com a MESMA referência", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("enviando");
    expect((await consultarNotasEmAberto(db, emissor, RAPIDO)).voltaram).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 2, autorizadas: 1 });
    expect(new Set((await sql<{ referencia: string }>`SELECT conteudo ->> 'referencia' AS referencia FROM fiscal_envio e JOIN fiscal_documento d ON d.id = e.documento_id
      WHERE d.pedido_id = ${p.pedidoId} AND e.operacao = 'emitir'`.execute(db)).rows.map((x) => x.referencia))).toEqual(new Set([p.referencia]));
  });

  it("demora acima do limite vira sem resposta e a consulta acha; demora dentro do limite autoriza direto", async () => {
    const lenta = await pagoCom();
    const rapida = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("demora", { referencia: rapida.referencia, parametro: 30 });
    // Sem relógio, por sinal: a lenta o emissor autoriza do lado dele e segura a resposta; o limite dela estoura nesse
    // meio. O da rápida nunca estoura: ela responde antes. Mesmo resultado em qualquer máquina, carregada ou não.
    let soltar = () => undefined as void;
    const segura = new Promise<void>((r) => (soltar = r));
    let lentaAutorizadaLa = () => undefined as void;
    const limiteDaLenta = new Promise<void>((r) => (lentaAutorizadaLa = r));
    const demorado: EmissorFiscal = {
      nome: emissor.nome,
      simulacao: emissor.simulacao,
      emitir: async (nota) => {
        const r = await emissor.emitir(nota);
        if (nota.referencia === lenta.referencia) {
          lentaAutorizadaLa();
          await segura;
        }
        return r;
      },
      consultar: (referencia) => emissor.consultar(referencia),
      cancelar: (e) => emissor.cancelar(e),
    };
    try {
      await enviarNotasPendentes(db, demorado, { ...RAPIDO, limiteEsgotado: (c) => (c.referencia === lenta.referencia ? limiteDaLenta : nunca()) });
    } finally {
      soltar();
    }
    expect(await situacao(rapida.pedidoId)).toBe("autorizada");
    expect(await situacao(lenta.pedidoId)).toBe("enviando");
    expect((await respostas(lenta.pedidoId)).at(-1)!.resultado).toBe("sem_resposta");
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(lenta.pedidoId)).toBe("autorizada");
    expect(await emissor.contar(lenta.referencia)).toMatchObject({ emitir: 1, autorizadas: 1 });
  });

  it("o limite de relógio (o do worker de sempre): um emissor que nunca responde vira 'sem resposta' e não prende o worker", async () => {
    // Um emissor mudo estoura o limite em qualquer máquina (só o tempo até lá muda): o teste não depende da velocidade.
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const mudo: EmissorFiscal = { nome: emissor.nome, simulacao: emissor.simulacao, emitir: () => nunca(), consultar: (r) => emissor.consultar(r), cancelar: (e) => emissor.cancelar(e) };
    expect((await enviarNotasPendentes(db, mudo, { esperaSegundos: 0, perdidoSegundos: 0, limiteMs: 50 })).semResposta).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("enviando");
    const detalhe = (await sql<{ detalhe: string }>`SELECT r.detalhe FROM fiscal_resposta r JOIN fiscal_envio e ON e.id = r.envio_id WHERE e.documento_id = ${await docId(p.pedidoId)}`.execute(db)).rows;
    expect(detalhe.map((x) => x.detalhe)).toEqual(["O emissor não respondeu em 0.05 s."]);
    // O emissor nunca a recebeu: a consulta a devolve a pendente e ela sai na volta seguinte.
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
  });

  /**
   * O relógio do worker de sempre (10 s, decisão 0048), sem `limiteEsgotado` e sem esperar 10 s de verdade: o relógio do
   * vitest (só setTimeout e clearTimeout) só anda quando o teste manda. A hora, o banco e as promessas seguem de verdade.
   * `shouldClearNativeTimers`: o pool do PostgreSQL desarma os relógios de verdade que armou antes (conexão parada).
   * O emissor segura a resposta da nota `referencia` até `soltar` (ou para sempre); `chamado` avisa que o worker já o
   * chamou, e então o relógio do limite já está armado (comLimite o arma antes de chamar o emissor).
   */
  function emissorQueSegura(referencia: string) {
    let chamou = () => undefined as void;
    const chamado = new Promise<void>((r) => (chamou = r));
    let soltar = () => undefined as void;
    const solto = new Promise<void>((r) => (soltar = r));
    const segura: EmissorFiscal = {
      nome: emissor.nome,
      simulacao: emissor.simulacao,
      emitir: async (nota) => {
        if (nota.referencia !== referencia) return emissor.emitir(nota);
        chamou();
        await solto;
        return emissor.emitir(nota);
      },
      consultar: (r) => emissor.consultar(r),
      cancelar: (e) => emissor.cancelar(e),
    };
    return { segura, chamado, soltar };
  }
  const relogioDoTeste = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldClearNativeTimers: true });
  const SEM_ESPERA = { esperaSegundos: 0, perdidoSegundos: 0 };

  it("o relógio de 10 s do worker espera o prazo: o emissor que responde aos 9.999 ms deixa a nota autorizada", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const { segura, chamado, soltar } = emissorQueSegura(p.referencia);
    relogioDoTeste();
    try {
      const volta = enviarNotasPendentes(db, segura, SEM_ESPERA); // sem limiteMs nem limiteEsgotado: o padrão do worker
      await chamado;
      vi.advanceTimersByTime(9_999); // 1 ms antes dos 10 s: o limite não pode ter estourado
      soltar(); // só agora o emissor responde
      await volta;
    } finally {
      vi.useRealTimers();
    }
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect(await respostas(p.pedidoId)).toEqual([{ operacao: "emitir", resultado: "autorizada" }]);
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1, autorizadas: 1 });
  });

  it("o relógio de 10 s do worker estoura no prazo: 9.999 ms sem resposta ainda espera; aos 10.000 ms vira 'sem resposta'", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const { segura: mudo, chamado } = emissorQueSegura(p.referencia); // nunca solta: o emissor não responde
    relogioDoTeste();
    let terminou = false;
    try {
      const volta = enviarNotasPendentes(db, mudo, SEM_ESPERA).finally(() => (terminou = true));
      await chamado;
      vi.advanceTimersByTime(9_999);
      vi.advanceTimersByTime(1); // agora são 10.000 ms
      await volta;
    } finally {
      vi.useRealTimers();
    }
    expect(terminou).toBe(true);
    expect(await situacao(p.pedidoId)).toBe("enviando");
    const detalhe = (await sql<{ detalhe: string }>`SELECT r.detalhe FROM fiscal_resposta r JOIN fiscal_envio e ON e.id = r.envio_id WHERE e.documento_id = ${await docId(p.pedidoId)}`.execute(db)).rows;
    expect(detalhe.map((x) => x.detalhe)).toEqual(["O emissor não respondeu em 10 s."]);
    // O emissor nunca a recebeu: a consulta a devolve a pendente e ela sai na volta seguinte.
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
  });

  it("o limite por sinal (só de testes) vale nos testes e é ignorado em servidor: lá vale o relógio do worker", async () => {
    expect(limitePorSinalPermitido({ NODE_ENV: "test" })).toBe(true); // vitest
    expect(limitePorSinalPermitido({})).toBe(true); // o script de dados da tela (tsx)
    expect(limitePorSinalPermitido({ NODE_ENV: "production" })).toBe(false); // toda imagem de servidor
    expect(limitePorSinalPermitido({ NODE_ENV: "production", ERP_AMBIENTE: "homologacao" })).toBe(false);
    expect(limitePorSinalPermitido({ NODE_ENV: "test", ERP_AMBIENTE: "producao" })).toBe(false);
    // No worker, com o relógio parado (só o sinal ou a resposta do emissor decidem), um sinal que já chega esgotado:
    const esgotado = { ...SEM_ESPERA, limiteEsgotado: () => Promise.resolve() };
    // fora de servidor ele vale: "sem resposta" na hora (o emissor, mudo, nem chegou a receber a nota);
    const fora = await pagoCom();
    await tratarPedidosDeNota(db);
    relogioDoTeste();
    try {
      await enviarNotasPendentes(db, emissorQueSegura(fora.referencia).segura, esgotado);
    } finally {
      vi.useRealTimers();
    }
    expect(await respostas(fora.pedidoId)).toEqual([{ operacao: "emitir", resultado: "sem_resposta" }]);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(fora.pedidoId)).toBe("autorizada");
    // com ERP_AMBIENTE=producao ele é ignorado: vale o relógio, o emissor responde e a nota é autorizada.
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const antes = process.env.ERP_AMBIENTE;
    process.env.ERP_AMBIENTE = "producao";
    relogioDoTeste();
    try {
      await enviarNotasPendentes(db, emissor, esgotado);
    } finally {
      vi.useRealTimers();
      if (antes === undefined) delete process.env.ERP_AMBIENTE;
      else process.env.ERP_AMBIENTE = antes;
    }
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect(await respostas(p.pedidoId)).toEqual([{ operacao: "emitir", resultado: "autorizada" }]);
  });

  it("resposta duplicada: o emissor responde 'já autorizada' e duas consultas ao mesmo tempo trazem a mesma nota: uma autorização só", async () => {
    const dup = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("duplicada", { referencia: dup.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(dup.pedidoId)).toBe("autorizada");
    expect((await respostas(dup.pedidoId)).map((r) => r.resultado)).toEqual(["repetida"]);
    expect(await emissor.contar(dup.referencia)).toMatchObject({ autorizadas: 1 });

    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("sem_resposta", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const db2 = bancoDeTeste();
    try {
      // perdido = 0: o segundo worker também consulta (como se o primeiro tivesse caído): as duas respostas chegam.
      await Promise.all([consultarNotasEmAberto(db, emissor, RAPIDO), consultarNotasEmAberto(db2, emissor, RAPIDO)]);
    } finally {
      await db2.destroy();
    }
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    const eventos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_documento_evento WHERE documento_id = ${await docId(p.pedidoId)} AND situacao = 'autorizada'`.execute(db)).rows[0]!.n;
    expect(eventos).toBe(1);
    // E o banco recusa uma segunda autorização do mesmo documento.
    const msg = await erroDoBanco(
      sql`INSERT INTO fiscal_documento_evento (documento_id, situacao, origem, serie, numero, chave, protocolo) VALUES (${await docId(p.pedidoId)}, 'autorizada', 'provedor', 1, 1, 'X', 'Y')`.execute(db),
    );
    expect(msg).toMatch(/não existe|duplicate|unique/i);
  });

  it("contingência: a nota sai em contingência e a consulta a acompanha até ser autorizada", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("contingencia", { referencia: p.referencia, parametro: CONTINGENCIA_LONGA_SEGUNDOS });
    expect((await enviarNotasPendentes(db, emissor, RAPIDO)).contingencia).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("contingencia");
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("contingencia");
    await contingenciaAcabou(p.referencia);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1, autorizadas: 1 });
  });

  it("sem resposta definitiva: o alerta conta do PRIMEIRO envio (o ciclo de reenvio não zera) e se repete a cada hora", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const id = await docId(p.pedidoId);
    // Duas voltas de "não chegou / não conheço / vai de novo": a nota nunca fica 10 minutos seguidos em "enviando".
    for (let i = 0; i < 2; i++) {
      await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
      await enviarNotasPendentes(db, emissor, RAPIDO);
      await consultarNotasEmAberto(db, emissor, RAPIDO);
    }
    expect(await situacao(p.pedidoId)).toBe("pendente");
    expect(await alertarNotasSemResposta(db)).toBe(0); // 2 tentativas e menos de 10 minutos
    await envioHa(id, 11);
    expect(await alertarNotasSemResposta(db)).toBeGreaterThanOrEqual(1);
    expect(await alertarNotasSemResposta(db)).toBe(0); // na mesma hora, não repete
    const a = await alertas("fiscal.sem_resposta", p.pedidoId);
    expect(a).toHaveLength(1);
    expect(a[0]!.texto).toMatch(/há 1[01] minutos \(2 tentativas sem resposta\)/);
    // Uma hora depois, ainda sem resposta: repete.
    await db.transaction().execute(async (trx) => {
      await desligarGatilhoDoAviso(trx);
      await sql`UPDATE aviso SET criado_em = criado_em - interval '61 minutes' WHERE tipo = 'fiscal.sem_resposta' AND dados ->> 'documentoId' = ${String(id)}`.execute(trx);
      await religarGatilhoDoAviso(trx);
    });
    await alertarNotasSemResposta(db);
    expect(await alertas("fiscal.sem_resposta", p.pedidoId)).toHaveLength(2);
    // Três tentativas também alertam (sem esperar os 10 minutos).
    const q = await pagoCom();
    await tratarPedidosDeNota(db);
    for (let i = 0; i < 3; i++) {
      await emissor.programar("sem_resposta_nao_recebida", { referencia: q.referencia });
      await enviarNotasPendentes(db, emissor, RAPIDO);
      await consultarNotasEmAberto(db, emissor, RAPIDO);
    }
    await alertarNotasSemResposta(db);
    expect(await alertas("fiscal.sem_resposta", q.pedidoId)).toHaveLength(1);
    // Limpa: as duas saem pelo caminho normal (o emissor responde agora).
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect(await situacao(q.pedidoId)).toBe("autorizada");
  });
});

describe("rejeição, correção e reenvio", () => {
  it("o emissor rejeita: motivo guardado, alerta, e o reenvio (mesma referência) autoriza; nunca duas notas", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    expect((await enviarNotasPendentes(db, emissor, RAPIDO)).rejeitadas).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("rejeitada");
    const a = await alertas("fiscal.rejeitada", p.pedidoId);
    expect(a).toHaveLength(1);
    expect(a[0]!.texto).toMatch(/SIMULADO-REJEICAO/);
    // O alerta vai só para a gerência (quem cancela; decisão 0048, H2 e H3 de 18/12/2026), escrito à mão: o supervisor e o
    // caixa reenviam, mas não recebem os alertas do fiscal. O programador cancela como o administrador (18/12/2026).
    expect([...a[0]!.para_cargos].sort()).toEqual(["administrador", "dono", "gerente", "gerente_geral", "programador"]);
    expect([...CARGOS_DO_FISCAL].sort()).toEqual(["administrador", "dono", "gerente", "gerente_geral", "programador"]);
    const id = await docId(p.pedidoId);
    const antes = await verNota(db, gerente, { id }, emissor);
    expect(antes).toMatchObject({ situacao: "rejeitada", podeReenviar: true, podeCancelar: false, simulacao: true });
    expect(antes.motivo).toMatch(/Rejeição simulada/);
    // O caixa vê o motivo na conta.
    expect((await verConta(db, caixa, { pedidoId: p.pedidoId })).notaFiscal).toMatchObject({ situacao: "rejeitada", motivo: expect.stringMatching(/Rejeição simulada/) });
    // H2 respondida em 18/12/2026: o caixa e o supervisor reenviam. Veem a nota de hoje SEM valores (nem total, nem a venda,
    // nem as conversas com o emissor) e não descartam nem cancelam (fiscal.cancelar é da gerência).
    await paraHoje(id);
    for (const quem of [caixa, supervisor]) {
      const v = await verNota(db, quem, { id }, emissor);
      expect(v, quem.cargoAtivo!).toMatchObject({ situacao: "rejeitada", podeReenviar: true, podeCancelar: false, podeDescartar: false, totalCentavos: null, venda: null, envios: [] });
      expect(v.motivo).toMatch(/Rejeição simulada/);
      expect(JSON.stringify(v)).not.toMatch(/Centavos":\d/);
      expect((await erroDe(descartarNota(db, quem, { id, motivo: "Não vai mais" }, emissor))).codigo, quem.cargoAtivo!).toBe("sem_permissao");
    }
    // O financeiro vê, mas não reenvia.
    expect((await verNota(db, financeiro, { id }, emissor)).podeReenviar).toBe(false);
    expect((await erroDe(reenviarNota(db, financeiro, { id }, emissor))).codigo).toBe("sem_permissao");
    expect((await erroDe(reenviarNota(db, atendente, { id }, emissor))).codigo).toBe("sem_permissao");
    // O caixa e o supervisor reenviam ao mesmo tempo (toque duplo: uma vez só); a resposta deles vem sem valores.
    const [r1, r2] = await Promise.all([reenviarNota(db, caixa, { id }, emissor), reenviarNota(db, supervisor, { id }, emissor)]);
    expect([r1.situacao, r2.situacao]).toEqual(["pendente", "pendente"]);
    expect([r1.venda, r2.venda, r1.totalCentavos]).toEqual([null, null, null]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_documento_evento WHERE documento_id = ${id} AND situacao = 'pendente' AND origem = 'pessoa'`.execute(db)).rows[0]!.n).toBe(1);
    expect(
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'fiscal.emitir' AND resultado = 'permitido' AND alvo_id = ${String(id)} AND detalhes->>'operacao' = 'reenviar'`.execute(db)).rows[0]!.n,
    ).toBe(1);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const depois = await verNota(db, gerente, { id }, emissor);
    expect(depois.situacao).toBe("autorizada");
    expect(depois.historico.map((h) => h.situacao)).toEqual(["pendente", "enviando", "rejeitada", "pendente", "enviando", "autorizada"]);
    // Quem reenviou: o caixa ou o supervisor (o primeiro dos dois toques; o outro não fez nada a mais).
    expect([caixa.nome, supervisor.nome]).toContain(depois.historico[3]!.por);
    expect(await documentos(p.pedidoId)).toHaveLength(1);
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 2, autorizadas: 1 });
    expect((await erroDe(reenviarNota(db, gerente, { id }, emissor))).message).toMatch(/rejeitada/);
  });

  it("produto sem NCM: rejeição LOCAL clara, sem chamar o emissor; depois de preencher, o reenvio autoriza", async () => {
    const semNada = await produto(1000, false);
    const semNcm = await produto(500, { cfop: "1234", cst: "12", origem: "0" });
    const p = await pedidoPago([
      { produtoId: semNada.id, quantidade: 1 },
      { produtoId: semNcm.id, quantidade: 2 },
    ]);
    await tratarPedidosDeNota(db);
    expect((await enviarNotasPendentes(db, emissor, RAPIDO)).rejeitadas).toBe(1);
    const id = await docId(p.pedidoId);
    const nota = await verNota(db, socio, { id }, emissor);
    expect(nota.situacao).toBe("rejeitada");
    expect(nota.motivo).toBe(`Falta o NCM, o CFOP, o CST/CSOSN e a origem de ${semNada.nome}. Falta o NCM de ${semNcm.nome}.`);
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 0 });
    expect((await alertas("fiscal.rejeitada", p.pedidoId))[0]!.texto).toMatch(/Falta o NCM/);
    // O gerente (não sócio) vê o cadastro fiscal, mas não muda (é dos sócios e do administrador).
    expect((await verFiscalDoProduto(db, gerente, { produtoId: semNcm.id })).podeMudar).toBe(false);
    expect((await erroDe(salvarFiscalDoProduto(db, gerente, { produtoId: semNcm.id, ...FISCAL_FICTICIO }))).codigo).toBe("sem_permissao");
    await salvarFiscalDoProduto(db, socio, { produtoId: semNada.id, ...FISCAL_FICTICIO });
    // Pontos e espaços saem; só o formato é conferido.
    await salvarFiscalDoProduto(db, socio, { produtoId: semNcm.id, ncm: "1234.56.78", cfop: "1234", cst: "12", origem: "0" });
    expect((await verFiscalDoProduto(db, socio, { produtoId: semNcm.id })).fiscal.ncm).toBe("12345678");
    await reenviarNota(db, gerente, { id }, emissor);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
  });

  it("cadastro fiscal: só o formato; vazio vira nulo; nada se apaga (histórico com autor)", async () => {
    const p = await produto(1000, false);
    for (const [campo, valor] of [["ncm", "1234567"], ["cfop", "12345"], ["cst", "1"], ["origem", "10"], ["ncm", "ABCDEFGH"]] as const)
      expect((await erroDe(salvarFiscalDoProduto(db, socio, { produtoId: p.id, ...FISCAL_FICTICIO, [campo]: valor }))).codigo).toBe("dados_invalidos");
    await salvarFiscalDoProduto(db, socio, { produtoId: p.id, ...FISCAL_FICTICIO, cst: "" });
    expect((await verFiscalDoProduto(db, socio, { produtoId: p.id })).fiscal).toEqual({ ...FISCAL_FICTICIO, cst: null });
    await salvarFiscalDoProduto(db, socio, { produtoId: p.id, ...FISCAL_FICTICIO, cst: "" }); // igual: nada novo
    await salvarFiscalDoProduto(db, socio, { produtoId: p.id, ...FISCAL_FICTICIO });
    const linhas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM produto_fiscal WHERE produto_id = ${p.id}`.execute(db)).rows[0]!.n;
    expect(linhas).toBe(2);
    expect(await erroDoBanco(sql`DELETE FROM produto_fiscal WHERE produto_id = ${p.id}`.execute(db))).toBeTruthy();
    expect((await erroDe(salvarFiscalDoProduto(db, socio, { produtoId: 999999999, ...FISCAL_FICTICIO }))).codigo).toBe("nao_encontrado");
  });
});

describe("cancelamento", () => {
  it("dentro do prazo: cancelamento pedido e, pelo worker, cancelada (toque duplo pede uma vez)", async () => {
    const p = await pagoCom();
    expect(await emitir(p.pedidoId)).toBe("autorizada");
    const id = await docId(p.pedidoId);
    expect((await verNota(db, gerente, { id }, emissor)).podeCancelar).toBe(true);
    expect((await erroDe(pedirCancelamentoDaNota(db, financeiro, { id, motivo: "Cliente desistiu" }, emissor))).codigo).toBe("sem_permissao");
    // H2 (18/12/2026): o caixa e o supervisor emitem, mas cancelar continua só com a gerência (com a recusa na auditoria).
    await paraHoje(id);
    for (const quem of [caixa, supervisor]) {
      expect((await verNota(db, quem, { id }, emissor)).podeCancelar, quem.cargoAtivo!).toBe(false);
      expect((await erroDe(pedirCancelamentoDaNota(db, quem, { id, motivo: "Cliente desistiu" }, emissor))).codigo, quem.cargoAtivo!).toBe("sem_permissao");
      expect(
        (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND acao = 'fiscal.cancelar' AND resultado = 'recusado'`.execute(db)).rows[0]!.n,
        quem.cargoAtivo!,
      ).toBeGreaterThan(0);
    }
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect((await erroDe(pedirCancelamentoDaNota(db, gerente, { id, motivo: "" }, emissor))).codigo).toBe("dados_invalidos");
    await Promise.all([pedirCancelamentoDaNota(db, gerente, { id, motivo: "Cliente desistiu" }, emissor), pedirCancelamentoDaNota(db, gerente, { id, motivo: "Cliente desistiu" }, emissor)]);
    expect(await situacao(p.pedidoId)).toBe("cancelamento_pedido");
    expect((await cancelarNotasPedidas(db, emissor, { ...RAPIDO, parar: () => true })).canceladas).toBe(0);
    expect((await cancelarNotasPedidas(db, emissor, RAPIDO)).canceladas).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("cancelada");
    expect(await emissor.contar(p.referencia)).toMatchObject({ cancelar: 1 });
    expect((await verConta(db, caixa, { pedidoId: p.pedidoId })).notaFiscal?.situacao).toBe("cancelada");
    // De novo: nada.
    expect((await cancelarNotasPedidas(db, emissor, RAPIDO)).canceladas).toBe(0);
  });

  it("com o LOGIN do worker (Segurança S11b; revisão do PR 807, B1): a nota sai e o cancelamento pedido vira cancelada", async () => {
    // O emissor simulado ligado na conexão do worker, como no apps/worker: o cancelamento dele usa ON CONFLICT DO UPDATE, que
    // pede UPDATE (sem ele, a nota ficava presa em "cancelamento pedido").
    const worker = await loginDoWorker(db);
    try {
      const doWorker = new EmissorFiscalSimulado(worker, { env: { NODE_ENV: "test" } });
      const p = await pagoCom();
      await tratarPedidosDeNota(worker);
      await enviarNotasPendentes(worker, doWorker, RAPIDO);
      expect(await situacao(p.pedidoId)).toBe("autorizada");
      const id = await docId(p.pedidoId);
      await pedirCancelamentoDaNota(db, gerente, { id, motivo: "Cliente desistiu" }, emissor);
      expect(await situacao(p.pedidoId)).toBe("cancelamento_pedido");
      expect((await cancelarNotasPedidas(worker, doWorker, RAPIDO)).canceladas).toBe(1);
      expect(await situacao(p.pedidoId)).toBe("cancelada");
      // Cancelar de novo no emissor devolve o mesmo protocolo (o ON CONFLICT DO UPDATE, pelo worker).
      const de = await sql<{ protocolo: string }>`SELECT protocolo FROM fiscal_simulador_cancelamento WHERE referencia = ${p.referencia}`.execute(db);
      expect(await doWorker.cancelar({ referencia: p.referencia, motivo: "De novo" })).toEqual({ situacao: "cancelada", protocolo: de.rows[0]!.protocolo });
    } finally {
      await worker.destroy();
    }
  });

  it("fora do prazo: recusado, com o prazo na mensagem; sem prazo definido: o sistema não cancela", async () => {
    const p = await pagoCom();
    await emitir(p.pedidoId);
    const id = await docId(p.pedidoId);
    await autorizadaHa(id, 31);
    expect((await verNota(db, gerente, { id }, emissor)).podeCancelar).toBe(false);
    expect((await erroDe(pedirCancelamentoDaNota(db, gerente, { id, motivo: "Tarde demais" }, emissor))).message).toMatch(/Passou do prazo de cancelamento \(30 minutos/);
    await configurar({ prazoCancelamentoMinutos: null });
    try {
      const q = await pagoCom();
      await emitir(q.pedidoId);
      const idQ = await docId(q.pedidoId);
      const d = await verNota(db, gerente, { id: idQ }, emissor);
      expect(d).toMatchObject({ prazoDefinido: false, podeCancelar: false, cancelarAte: null });
      expect((await erroDe(pedirCancelamentoDaNota(db, gerente, { id: idQ, motivo: "Cliente desistiu" }, emissor))).message).toMatch(/a definir com o contador/);
    } finally {
      await configurar();
    }
    expect(await situacao(p.pedidoId)).toBe("autorizada");
  });

  it("o emissor recusa o cancelamento: a nota continua valendo, alerta, e dá para pedir de novo dentro do prazo", async () => {
    const p = await pagoCom();
    await emitir(p.pedidoId);
    const id = await docId(p.pedidoId);
    await emissor.programar("recusar_cancelamento", { referencia: p.referencia });
    await pedirCancelamentoDaNota(db, gerente, { id, motivo: "Item errado" }, emissor);
    expect((await cancelarNotasPedidas(db, emissor, RAPIDO)).recusados).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("cancelamento_recusado");
    expect((await alertas("fiscal.cancelamento_recusado", p.pedidoId))[0]!.texto).toMatch(/continua valendo/);
    expect((await verNota(db, gerente, { id }, emissor)).podeCancelar).toBe(true);
    await pedirCancelamentoDaNota(db, gerente, { id, motivo: "Item errado" }, emissor);
    await cancelarNotasPedidas(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("cancelada");
  });

  it("cancelamento sem resposta: o worker tenta de novo depois da espera, e o emissor devolve o mesmo cancelamento", async () => {
    const p = await pagoCom();
    await emitir(p.pedidoId);
    const id = await docId(p.pedidoId);
    await emissor.programar("sem_resposta", { referencia: p.referencia });
    await pedirCancelamentoDaNota(db, gerente, { id, motivo: "Cliente desistiu" }, emissor);
    expect((await cancelarNotasPedidas(db, emissor, RAPIDO)).semResposta).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("cancelamento_pedido");
    expect((await cancelarNotasPedidas(db, emissor, RAPIDO)).canceladas).toBe(1);
    expect(await situacao(p.pedidoId)).toBe("cancelada");
  });
});

describe("numeração do sistema", () => {
  it("sem buraco nem repetição com quatro workers ao mesmo tempo; o emissor guarda o número do sistema", async () => {
    const serie = 700 + Math.floor(Math.random() * 200);
    await configurar({ numeracao: "sistema", serie, ultimoNumero: 100 });
    const bancos = [db, bancoDeTeste(), bancoDeTeste(), bancoDeTeste()];
    try {
      const pedidos = [];
      for (let i = 0; i < 12; i++) pedidos.push(await pagoCom());
      await Promise.all(bancos.map((b) => tratarPedidosDeNota(b)));
      const numeros = (await sql<{ numero: number }>`SELECT numero FROM fiscal_documento WHERE unidade_id = ${unidadeId} AND serie = ${serie} ORDER BY numero`.execute(db)).rows.map((x) => x.numero);
      expect(numeros).toEqual(Array.from({ length: 12 }, (_, i) => 101 + i));
      await Promise.all(bancos.map((b) => enviarNotasPendentes(b, emissor, RAPIDO)));
      const p = pedidos[0]!;
      const nota = await verNota(db, socio, { id: await docId(p.pedidoId) }, emissor);
      expect(nota).toMatchObject({ situacao: "autorizada", serie, numeracao: "sistema" });
      expect(nota.numero).toBeGreaterThanOrEqual(101);
      // O último número não muda mais depois de o sistema numerar a série.
      expect((await erroDe(configurar({ numeracao: "sistema", serie, ultimoNumero: 50 }))).message).toMatch(/já numerou a série/);
      expect((await verConfigFiscal(db, socio, emissor)).proximoNumero).toBe(113);
      // Sem série ou sem último número: recusado.
      expect((await erroDe(configurar({ numeracao: "sistema", serie: null, ultimoNumero: 1 }))).codigo).toBe("dados_invalidos");
      // O banco recusa número repetido na mesma série.
      const ped = (await pagoCom()).pedidoId;
      const quitada = (await sql<{ id: number }>`SELECT id FROM pedido_conta_evento WHERE pedido_id = ${ped} AND tipo = 'quitada'`.execute(db)).rows[0]!.id;
      expect(
        await erroDoBanco(
          sql`INSERT INTO fiscal_documento (unidade_id, pedido_id, sequencia, quitada_id, referencia, numeracao, serie, numero, total_centavos, venda)
            VALUES (${unidadeId}, ${ped}, 1, ${quitada}, ${`TESTE${sufixo}X`.replace(/[^A-Za-z0-9]/g, "")}, 'sistema', ${serie}, 101, 100, '{}')`.execute(db),
        ),
      ).toMatch(/duplicate|unique/i);
    } finally {
      for (const b of bancos.slice(1)) await b.destroy();
      await configurar();
      await rodarFiscal(db, emissor, RAPIDO);
    }
  });
});

describe("regras gerais", () => {
  it("nada se apaga, a situação só muda por evento, mudança que não existe é recusada e nunca duas notas vivas", async () => {
    const p = await pagoCom();
    await emitir(p.pedidoId);
    const id = await docId(p.pedidoId);
    expect(await erroDoBanco(sql`DELETE FROM fiscal_documento WHERE id = ${id}`.execute(db))).toBeTruthy();
    expect(await erroDoBanco(sql`UPDATE fiscal_documento_evento SET motivo = 'x' WHERE documento_id = ${id}`.execute(db))).toBeTruthy();
    expect(await erroDoBanco(sql`UPDATE fiscal_documento_situacao SET situacao = 'pendente' WHERE documento_id = ${id}`.execute(db))).toMatch(/só muda por um evento/);
    expect(await erroDoBanco(sql`INSERT INTO fiscal_documento_evento (documento_id, situacao, origem) VALUES (${id}, 'pendente', 'sistema')`.execute(db))).toMatch(/não existe/);
    const quitada = (await sql<{ id: number }>`SELECT id FROM pedido_conta_evento WHERE pedido_id = ${p.pedidoId} AND tipo = 'quitada'`.execute(db)).rows[0]!.id;
    expect(
      await erroDoBanco(
        sql`INSERT INTO fiscal_documento (unidade_id, pedido_id, sequencia, quitada_id, referencia, numeracao, total_centavos, venda)
          VALUES (${unidadeId}, ${p.pedidoId}, 2, ${quitada}, ${referenciaDaNota(instalacao, unidadeId, p.pedidoId, 2)}, 'provedor', 1500, '{}')`.execute(db),
      ),
    ).toMatch(/não foi cancelada/);
    expect(await erroDoBanco(sql`DELETE FROM fiscal_config`.execute(db))).toBeTruthy();
  });

  it("a configuração: ambiente travado em homologação no banco; mudar pede fiscal.configurar; igual não grava de novo", async () => {
    const t = await verConfigFiscal(db, gerente, emissor);
    expect(t).toMatchObject({ podeMudar: false, emissor: { nome: "simulador", simulacao: true }, config: { ambiente: "homologacao", emissaoLigada: true } });
    expect((await erroDe(salvarConfigFiscal(db, gerente, configPadrao, emissor))).codigo).toBe("sem_permissao");
    expect((await erroDe(salvarConfigFiscal(db, socio, { ...configPadrao, ambiente: "producao" }, emissor))).codigo).toBe("dados_invalidos");
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_config`.execute(db)).rows[0]!.n;
    await configurar();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_config`.execute(db)).rows[0]!.n).toBe(antes);
    expect(
      await erroDoBanco(
        sql`INSERT INTO fiscal_config (unidade_id, emissao_ligada, ambiente, regime, numeracao, por) VALUES (${unidadeId}, true, 'producao', 'a_definir', 'provedor', ${socio.usuarioId})`.execute(db),
      ),
    ).toMatch(/check/i);
    expect((await erroDe(verConfigFiscal(db, caixa, emissor))).codigo).toBe("sem_permissao");
  });

  it("a lista: a situação de agora, o motivo da rejeição e o filtro por situação; só para quem vê o fiscal", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const lista = await listarNotas(db, gerente, { situacao: "rejeitada" });
    const minha = lista.find((x) => x.pedidoId === p.pedidoId)!;
    expect(minha).toMatchObject({ situacao: "rejeitada", totalCentavos: p.totalCentavos, motivo: expect.stringMatching(/Rejeição simulada/) });
    expect(lista.every((x) => x.situacao === "rejeitada")).toBe(true);
    expect((await listarNotas(db, financeiro)).some((x) => x.pedidoId === p.pedidoId)).toBe(true);
    expect((await erroDe(listarNotas(db, atendente))).codigo).toBe("sem_permissao");
    // A recusa de quem nem vê nem emite fica na auditoria como "ver" (fiscal.ver; revisão do PR 350).
    expect(
      (await sql<{ acao: string }>`SELECT acao FROM auditoria WHERE usuario_id = ${atendente.usuarioId} AND resultado = 'recusado' AND alvo_tipo = 'fiscal_documento' ORDER BY id DESC LIMIT 1`.execute(db)).rows,
    ).toEqual([{ acao: "fiscal.ver" }]);
    // O caixa e o supervisor (só fiscal.emitir; H2, 18/12/2026): a lista de hoje, sem o valor.
    await paraHoje(minha.id);
    for (const quem of [caixa, supervisor]) {
      const deles = await listarNotas(db, quem, { situacao: "rejeitada" });
      expect(deles.find((x) => x.pedidoId === p.pedidoId), quem.cargoAtivo!).toMatchObject({ situacao: "rejeitada", totalCentavos: null, motivo: expect.stringMatching(/Rejeição simulada/) });
      expect(deles.every((x) => x.totalCentavos === null)).toBe(true);
    }
    expect((await erroDe(listarNotas(db, gerente, { situacao: "qualquer" }))).codigo).toBe("dados_invalidos");
    // Deixa a nota em ordem para os outros testes.
    await reenviarNota(db, gerente, { id: minha.id }, emissor);
    await enviarNotasPendentes(db, emissor, RAPIDO);
  });

  it("caixa e supervisor (só fiscal.emitir) alcançam só as notas de hoje: a de ontem some da lista e é 'não encontrada' (H2, 18/12/2026)", async () => {
    if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const id = await docId(p.pedidoId);
    // Hoje: o caixa e o supervisor a veem.
    await paraHoje(id);
    for (const quem of [caixa, supervisor]) expect((await listarNotas(db, quem)).some((x) => x.id === id), quem.cargoAtivo!).toBe(true);
    // Um minuto antes do começo de hoje (no fuso da unidade): sai da lista deles e é "não encontrada" (ver e reenviar).
    await paraOntem(id);
    for (const quem of [caixa, supervisor]) {
      expect((await listarNotas(db, quem)).some((x) => x.id === id), quem.cargoAtivo!).toBe(false);
      expect((await erroDe(verNota(db, quem, { id }, emissor))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
      expect((await erroDe(reenviarNota(db, quem, { id }, emissor))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
    }
    expect(await situacao(p.pedidoId)).toBe("rejeitada");
    // A gerência vê (com o valor) e reenvia.
    expect((await listarNotas(db, gerente)).find((x) => x.id === id)?.totalCentavos).toBe(p.totalCentavos);
    await reenviarNota(db, gerente, { id }, emissor);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
  });

  it("H12: a nota descartada pelo SISTEMA (não pela gerência) o caixa e o supervisor emitem de novo, só se for de hoje", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const id = await docId(p.pedidoId);
    // Como o sistema descarta (a nota nunca autorizada que não vale mais): origem "sistema", sem autor.
    await sql`INSERT INTO fiscal_documento_evento (documento_id, situacao, origem, motivo) VALUES (${id}, 'descartada', 'sistema', 'Descartada pelo sistema (teste).')`.execute(db);
    expect(await situacao(p.pedidoId)).toBe("descartada");
    // De ontem: "não encontrada" para eles (ver e emitir de novo); nada é criado. Este é o recorte do emitir de novo.
    await paraOntem(id);
    for (const quem of [caixa, supervisor]) {
      expect((await erroDe(verNota(db, quem, { id }, emissor))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
      expect((await erroDe(emitirNotaDeNovo(db, quem, { id }, emissor))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
    }
    expect(await documentos(p.pedidoId)).toHaveLength(1);
    // De hoje: o caixa vê o botão e emite de novo (o supervisor, ao mesmo tempo: uma nota só); a resposta vem sem valores.
    await paraHoje(id);
    expect((await verNota(db, caixa, { id }, emissor)).podeEmitirDeNovo).toBe(true);
    const [n1, n2] = await Promise.all([emitirNotaDeNovo(db, caixa, { id }, emissor), emitirNotaDeNovo(db, supervisor, { id }, emissor)]);
    expect(n1.id).toBe(n2.id);
    expect([n1.venda, n1.totalCentavos]).toEqual([null, null]);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["descartada", "pendente"]);
  });

  it("meia-noite entre a ação e a leitura: quem reenvia recebe a nota que tocou, mesmo que ela tenha virado 'de ontem' (revisão do PR 350)", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const id = await docId(p.pedidoId);
    await paraHoje(id);
    // A virada do dia no meio da ação, sem esperar o relógio: depois de a ação conferir o recorte, quando ela grava o
    // reenvio, um gatilho só deste teste passa a nota para antes do começo de hoje (como se fosse meia-noite agora).
    const fn = `teste_meia_noite_${sufixo.replace(/[^a-z0-9]/g, "")}`;
    await sql
      .raw(
        `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.documento_id = ${Number(id)} AND NEW.situacao = 'pendente' AND NEW.origem = 'pessoa' THEN
            PERFORM set_config('session_replication_role', 'replica', true);
            UPDATE fiscal_documento d SET criado_em = (SELECT ((clock_timestamp() AT TIME ZONE u.fuso_horario)::date)::timestamp AT TIME ZONE u.fuso_horario
              FROM unidade u WHERE u.id = d.unidade_id) - interval '1 minute' WHERE d.id = NEW.documento_id;
            PERFORM set_config('session_replication_role', 'origin', true);
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER a_${fn} BEFORE INSERT ON fiscal_documento_evento FOR EACH ROW EXECUTE FUNCTION ${fn}();`,
      )
      .execute(db);
    try {
      const r = await reenviarNota(db, caixa, { id }, emissor);
      expect(r).toMatchObject({ id, situacao: "pendente", totalCentavos: null, venda: null });
    } finally {
      await sql.raw(`DROP TRIGGER a_${fn} ON fiscal_documento_evento; DROP FUNCTION ${fn}();`).execute(db);
    }
    // A ação valeu (gravada uma vez) e, agora "de ontem", a nota sai da tela dele.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_documento_evento WHERE documento_id = ${id} AND situacao = 'pendente' AND origem = 'pessoa'`.execute(db)).rows[0]!.n).toBe(1);
    expect((await erroDe(verNota(db, caixa, { id }, emissor))).codigo).toBe("nao_encontrado");
    await enviarNotasPendentes(db, emissor, RAPIDO);
  });

  it("nota de outra unidade: nem a gerência nem o caixa de lá a alcançam (ver, lista, reenviar, emitir de novo); 2ª revisão do PR 350", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const id = await docId(p.pedidoId);
    await paraHoje(id);
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Outra fiscal ${sufixo}`} FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    for (const quem of [{ ...gerente, unidadeId: outra }, { ...caixa, unidadeId: outra }, { ...supervisor, unidadeId: outra }]) {
      expect((await erroDe(verNota(db, quem, { id }, emissor))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
      expect((await listarNotas(db, quem)).some((x) => x.id === id), quem.cargoAtivo!).toBe(false);
      expect((await erroDe(reenviarNota(db, quem, { id }, emissor))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
      expect((await erroDe(emitirNotaDeNovo(db, quem, { id }, emissor))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
    }
    expect((await erroDe(descartarNota(db, { ...gerente, unidadeId: outra }, { id, motivo: "De outra loja" }, emissor))).codigo).toBe("nao_encontrado");
    expect(await situacao(p.pedidoId)).toBe("rejeitada");
    // Na unidade da nota, a gerência e o caixa a veem.
    expect((await verNota(db, gerente, { id }, emissor)).id).toBe(id);
    expect((await verNota(db, caixa, { id }, emissor)).id).toBe(id);
    await reenviarNota(db, gerente, { id }, emissor);
    await enviarNotasPendentes(db, emissor, RAPIDO);
  });

  it("meia-noite no 'Emitir de novo': quem emite recebe a nota nova, e o toque duplo devolve a mesma, mesmo 'de ontem' (2ª revisão do PR 350)", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const id = await docId(p.pedidoId);
    // Descartada pelo sistema (a única que o caixa emite de novo, hipótese 12).
    await sql`INSERT INTO fiscal_documento_evento (documento_id, situacao, origem, motivo) VALUES (${id}, 'descartada', 'sistema', 'Descartada pelo sistema (teste).')`.execute(db);
    await paraHoje(id);
    // A virada do dia no meio da ação: quando a nota nova ganha o primeiro evento, um gatilho só deste teste a passa para
    // antes do começo de hoje (como se fosse meia-noite agora). A ação já conferiu o recorte na nota de antes.
    const fn = `teste_meia_noite_nova_${sufixo.replace(/[^a-z0-9]/g, "")}`;
    await sql
      .raw(
        `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.documento_id <> ${Number(id)} AND EXISTS (SELECT 1 FROM fiscal_documento d WHERE d.id = NEW.documento_id AND d.pedido_id = ${Number(p.pedidoId)}) THEN
            PERFORM set_config('session_replication_role', 'replica', true);
            UPDATE fiscal_documento d SET criado_em = (SELECT ((clock_timestamp() AT TIME ZONE u.fuso_horario)::date)::timestamp AT TIME ZONE u.fuso_horario
              FROM unidade u WHERE u.id = d.unidade_id) - interval '1 minute' WHERE d.id = NEW.documento_id;
            PERFORM set_config('session_replication_role', 'origin', true);
          END IF;
          RETURN NEW;
        END $$;
        CREATE TRIGGER a_${fn} BEFORE INSERT ON fiscal_documento_evento FOR EACH ROW EXECUTE FUNCTION ${fn}();`,
      )
      .execute(db);
    const novoId = await (async () => {
      try {
        const n = await emitirNotaDeNovo(db, caixa, { id }, emissor);
        expect(n).toMatchObject({ situacao: "pendente", venda: null, totalCentavos: null });
        expect(n.id).not.toBe(id);
        return n.id;
      } finally {
        await sql.raw(`DROP TRIGGER a_${fn} ON fiscal_documento_evento; DROP FUNCTION ${fn}();`).execute(db);
      }
    })();
    // A nota nova é "de ontem" para ele; a de antes continua de hoje.
    expect((await erroDe(verNota(db, caixa, { id: novoId }, emissor))).codigo).toBe("nao_encontrado");
    // O toque duplo (o segundo toque depois da meia-noite): devolve a nota nova, sem o recorte, e não cria outra.
    for (const quem of [caixa, supervisor]) {
      const de = await emitirNotaDeNovo(db, quem, { id }, emissor);
      expect([de.id, de.venda], quem.cargoAtivo!).toEqual([novoId, null]);
    }
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["descartada", "pendente"]);
  });

  it("o motivo do emissor chega ao caixa e ao supervisor sem valores em R$; a gerência vê inteiro (revisão do PR 350)", async () => {
    // 2ª revisão do PR 350: todo número com ponto ou vírgula entre dígitos vira "[valor]", em qualquer formato; o "R$" com
    // o número também. Nenhum valor sobra.
    const formatos = ["1234,56", "12345,67", "12,3", "25,5", "1.234,5", "vNF=25.5", "vUnCom=12.3456", "1,234.56", "R$1.234,56", "1.000.000,00", "0,99", "R$ 25,00", "vNF=25.00"];
    for (const f of formatos) {
      const filtrado = motivoSemValores(`Valor total ${f} difere`)!;
      expect(filtrado, f).toMatch(/^Valor total (vNF=|vUnCom=)?\[valor\] difere$/);
      expect(filtrado, f).not.toMatch(/\d[.,]\d/);
      expect(filtrado.replace(/\D/g, ""), f).toBe("");
    }
    // O NCM e o CFOP com ponto também somem (a gerência vê inteiro); número sem separador fica (código, CNPJ, chave).
    expect(motivoSemValores("NCM 2106.90.90, CFOP 5.102; Rejeição 539; CNPJ 12345678000199; chave 35181212345678000199650010000000011000000019.")).toBe(
      "NCM [valor], CFOP [valor]; Rejeição 539; CNPJ 12345678000199; chave 35181212345678000199650010000000011000000019.",
    );
    expect(motivoSemValores("R$1.250,00.")).toBe("[valor].");
    expect(motivoSemValores("Total R$ 25 difere")).toBe("Total [valor] difere");
    expect(motivoSemValores(null)).toBeNull();
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const id = await docId(p.pedidoId);
    // Uma rejeição do emissor com valores no texto (como o emissor real pode mandar), gravada como o worker grava.
    const motivo = "Total da nota R$ 15,00 difere da soma dos itens (vNF=15.00).";
    await sql`INSERT INTO fiscal_documento_evento (documento_id, situacao, origem) VALUES (${id}, 'enviando', 'sistema')`.execute(db);
    await sql`INSERT INTO fiscal_documento_evento (documento_id, situacao, origem, codigo, motivo) VALUES (${id}, 'rejeitada', 'provedor', '610', ${motivo})`.execute(db);
    await paraHoje(id);
    expect((await verNota(db, gerente, { id }, emissor)).motivo).toBe(motivo);
    for (const quem of [caixa, supervisor]) {
      const v = await verNota(db, quem, { id }, emissor);
      expect(v.motivo, quem.cargoAtivo!).toBe("Total da nota [valor] difere da soma dos itens (vNF=[valor]).");
      // O valor como número solto: não o pedaço de uma hora (os segundos 15 e os milésimos 00x, "13:20:15.004Z", batiam 1 vez
      // em 6 mil por data da resposta; o mesmo caso do "05:50:27.700Z" de entregas-prestacao).
      expect(JSON.stringify(v), quem.cargoAtivo!).not.toMatch(/(?<![\d:])15[.,]00(?!\d)/);
      expect((await listarNotas(db, quem)).find((x) => x.id === id)!.motivo, quem.cargoAtivo!).toBe("Total da nota [valor] difere da soma dos itens (vNF=[valor]).");
    }
  });

  it("o emissor de simulação é recusado em produção (e só liga onde foi declarado)", () => {
    expect(() => new EmissorFiscalSimulado(db, { env: { ERP_AMBIENTE: "producao", NODE_ENV: "test" } })).toThrow(/nunca liga em produção/);
    expect(() => new EmissorFiscalSimulado(db, { env: { NODE_ENV: "production" } })).toThrow(/nunca liga em produção/);
    expect(() => new EmissorFiscalSimulado(db, { env: { NODE_ENV: "development" } })).toThrow(/nunca liga em produção/);
    expect(emissorFiscalDoAmbiente(db, { ERP_AMBIENTE: "producao", ERP_FISCAL_PROVEDOR: "simulador" })).toEqual({ emissor: null, motivo: "simulador_em_producao" });
    expect(emissorFiscalDoAmbiente(db, { NODE_ENV: "production", ERP_FISCAL_PROVEDOR: "simulador" })).toEqual({ emissor: null, motivo: "simulador_em_producao" });
    expect(emissorFiscalDoAmbiente(db, { NODE_ENV: "production" })).toEqual({ emissor: null, motivo: "nao_configurado" });
    expect(emissorFiscalDoAmbiente(db, { ERP_AMBIENTE: "producao", ERP_FISCAL_PROVEDOR: "um_provedor" })).toEqual({ emissor: null, motivo: "emissor_desconhecido" });
    expect(emissorFiscalDoAmbiente(db, { ERP_AMBIENTE: "homologacao", ERP_FISCAL_PROVEDOR: "simulador" }).motivo).toBe("ok");
    expect(ambientePermiteEmissorSimulado({ ERP_AMBIENTE: "desenvolvimento" })).toBe(true);
    expect(ambientePermiteEmissorSimulado({ NODE_ENV: "test", ERP_AMBIENTE: "producao" })).toBe(false);
    expect(emissorPedido({ NODE_ENV: "test" })).toBe("simulador");
    expect(emissorPedido({ NODE_ENV: "production" })).toBeNull();
  });
});

describe("revisão: a nota acompanha a conta (B1 e B2)", () => {
  it("B1-A: rejeitada por NCM, estorno, mais um item e Pago em Pix: a velha é descartada e a nova vai com R$ 17,00 em Pix", async () => {
    const a = await produto(1000, false);
    const b = await produto(700);
    const p = await pedidoPago([{ produtoId: a.id, quantidade: 1 }]);
    expect(await emitir(p.pedidoId)).toBe("rejeitada");
    const velha = await docId(p.pedidoId);
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Vai pagar no Pix", autorizacao: sup });
    // Antes de o worker ver o estorno, o reenvio é segurado, com o aviso.
    expect((await erroDe(reenviarNota(db, gerente, { id: velha }, emissor))).message).toMatch(/conta deste pedido mudou/);
    expect((await verNota(db, gerente, { id: velha }, emissor))).toMatchObject({ podeReenviar: false, avisoDaConta: expect.stringMatching(/mudou/) });
    const rodada = (await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.id, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: rodada });
    await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 1700, chave: ch() });
    await tratarPedidosDeNota(db);
    const docs = await documentos(p.pedidoId);
    expect(docs.map((d) => d.situacao)).toEqual(["descartada", "pendente"]);
    // O descarte vê a conta de agora (já paga de novo quando o worker passou).
    expect((await verNota(db, socio, { id: velha }, emissor)).motivo).toMatch(/reaberta|paga de novo/);
    expect((await verNota(db, socio, { id: docs[1]!.id }, emissor)).venda).toMatchObject({ totalCentavos: 1700, pagamentos: [{ forma: "pix", valorCentavos: 1700 }] });
    await salvarFiscalDoProduto(db, socio, { produtoId: a.id, ...FISCAL_FICTICIO });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    const enviadas = (
      await sql<{ total: number; forma: string }>`
        SELECT (e.conteudo ->> 'totalCentavos')::int AS total, e.conteudo -> 'pagamentos' -> 0 ->> 'forma' AS forma
        FROM fiscal_envio e JOIN fiscal_documento d ON d.id = e.documento_id WHERE d.pedido_id = ${p.pedidoId} AND e.operacao = 'emitir'`.execute(db)
    ).rows;
    expect(enviadas).toEqual([{ total: 1700, forma: "pix" }]);
    expect((await erroDe(reenviarNota(db, gerente, { id: velha }, emissor))).message).toMatch(/Só uma nota rejeitada/);
  });

  it("B1-B: nota pendente e a conta estornada: o worker não envia (confere a conta) e descarta", async () => {
    const p = await pagoCom(1200);
    await tratarPedidosDeNota(db);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Cliente desistiu", autorizacao: sup });
    // O envio vem antes do aviso do estorno na outbox: confere o último evento da conta.
    expect((await enviarNotasPendentes(db, emissor, RAPIDO)).descartadas).toBeGreaterThanOrEqual(1);
    expect(await situacao(p.pedidoId)).toBe("descartada");
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 0, autorizadas: 0 });
    await tratarPedidosDeNota(db);
    expect(await documentos(p.pedidoId)).toHaveLength(1);
  });

  it("B2: nota de R$ 20,00 autorizada, estorno, mais um item e Pago de R$ 25,00: cancelada a velha, a certa nasce sozinha", async () => {
    const a = await produto(2000);
    const b = await produto(500);
    const p = await pedidoPago([{ produtoId: a.id, quantidade: 1 }]);
    expect(await emitir(p.pedidoId)).toBe("autorizada");
    const velha = await docId(p.pedidoId);
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Faltou um item", autorizacao: sup });
    const rodada = (await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.id, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: rodada });
    await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 2500, chave: ch() });
    await tratarPedidosDeNota(db);
    expect(await alertas("fiscal.conta_mudou", p.pedidoId)).toHaveLength(1);
    expect(await documentos(p.pedidoId)).toHaveLength(1);
    await pedirCancelamentoDaNota(db, gerente, { id: velha, motivo: "Valor errado" }, emissor);
    await cancelarNotasPedidas(db, emissor, RAPIDO);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["cancelada", "pendente"]);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const nova = (await documentos(p.pedidoId))[1]!;
    expect(nova.situacao).toBe("autorizada");
    expect(nova.referencia).toBe(referenciaDaNota(instalacao, unidadeId, p.pedidoId, 2));
    expect((await verNota(db, socio, { id: nova.id }, emissor)).venda!.totalCentavos).toBe(2500);
  });

  it("novo Pago depois de nota cancelada, com o mesmo Pago: não volta sozinha; Emitir de novo (uma vez) faz a sequência 2", async () => {
    const p = await pagoCom(1800);
    await emitir(p.pedidoId);
    const id = await docId(p.pedidoId);
    expect((await erroDe(emitirNotaDeNovo(db, gerente, { id }, emissor))).message).toMatch(/ainda vale/);
    await pedirCancelamentoDaNota(db, gerente, { id, motivo: "Cancelada por engano" }, emissor);
    await cancelarNotasPedidas(db, emissor, RAPIDO);
    expect(await documentos(p.pedidoId)).toHaveLength(1);
    expect((await verNota(db, gerente, { id }, emissor)).podeEmitirDeNovo).toBe(true);
    expect((await verNota(db, financeiro, { id }, emissor)).podeEmitirDeNovo).toBe(false);
    expect((await erroDe(emitirNotaDeNovo(db, financeiro, { id }, emissor))).codigo).toBe("sem_permissao");
    // H12 (revisão do PR 350): a nota que a gerência cancelou, só a gerência emite de novo. O caixa e o supervisor não veem o
    // botão e são recusados, com a explicação e a recusa na auditoria; nada é criado.
    await paraHoje(id);
    for (const quem of [caixa, supervisor]) {
      expect((await verNota(db, quem, { id }, emissor)).podeEmitirDeNovo, quem.cargoAtivo!).toBe(false);
      const e = await erroDe(emitirNotaDeNovo(db, quem, { id }, emissor));
      expect([e.codigo, e.message], quem.cargoAtivo!).toEqual(["sem_permissao", "Esta nota foi cancelada pela gerência; só a gerência emite de novo."]);
      expect(
        (
          await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND acao = 'fiscal.cancelar' AND resultado = 'recusado'
            AND alvo_id = ${String(id)} AND detalhes->>'operacao' = 'emitir_de_novo' AND detalhes->>'motivo' = 'decisao_da_gerencia'`.execute(db)
        ).rows[0]!.n,
        quem.cargoAtivo!,
      ).toBe(1);
    }
    expect(await documentos(p.pedidoId)).toHaveLength(1);
    // A gerência emite de novo (toque duplo: uma nota só).
    const [n1, n2] = await Promise.all([emitirNotaDeNovo(db, gerente, { id }, emissor), emitirNotaDeNovo(db, gerente, { id }, emissor)]);
    expect(n1.id).toBe(n2.id);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["cancelada", "pendente"]);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
  });

  it("descartar à mão: só nota nunca autorizada, com motivo e o nome de quem descartou; depois, Emitir de novo", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const id = await docId(p.pedidoId);
    expect((await erroDe(descartarNota(db, financeiro, { id, motivo: "Não vai" }, emissor))).codigo).toBe("sem_permissao");
    // Descartar é da gerência (fiscal.cancelar): o caixa e o supervisor, não (H2, 18/12/2026).
    for (const quem of [caixa, supervisor]) expect((await erroDe(descartarNota(db, quem, { id, motivo: "Não vai" }, emissor))).codigo, quem.cargoAtivo!).toBe("sem_permissao");
    expect((await erroDe(descartarNota(db, gerente, { id, motivo: "" }, emissor))).codigo).toBe("dados_invalidos");
    const d = await descartarNota(db, gerente, { id, motivo: "Venda de teste" }, emissor);
    expect(d).toMatchObject({ situacao: "descartada", motivo: "Venda de teste", podeEmitirDeNovo: true, podeDescartar: false });
    expect(d.historico.at(-1)).toMatchObject({ situacao: "descartada", por: gerente.nome });
    // H12: a nota descartada pela gerência, só a gerência emite de novo.
    await paraHoje(id);
    for (const quem of [caixa, supervisor]) {
      expect((await verNota(db, quem, { id }, emissor)).podeEmitirDeNovo, quem.cargoAtivo!).toBe(false);
      expect((await erroDe(emitirNotaDeNovo(db, quem, { id }, emissor))).message, quem.cargoAtivo!).toBe("Esta nota foi descartada pela gerência; só a gerência emite de novo.");
    }
    await emitirNotaDeNovo(db, gerente, { id }, emissor);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect((await erroDe(descartarNota(db, gerente, { id: await docIdDa(p.pedidoId, 2), motivo: "Já foi" }, emissor))).message).toMatch(/nunca foi autorizada/);
  });
});

describe("revisão: pagamentos, cancelamento cedo, prazo, número e segredos", () => {
  it("pagamento misto e conta dividida: uma nota só, com as formas somadas", async () => {
    const a = await produto(1000);
    const b = await produto(600);
    const misto = await pedidoPago([{ produtoId: a.id, quantidade: 1 }, { produtoId: b.id, quantidade: 1 }], { pagar: false });
    await receberPagamento(db, caixa, { pedidoId: misto.pedidoId, forma: "dinheiro", valorCentavos: 1000, recebidoCentavos: 1000, chave: ch() });
    await receberPagamento(db, caixa, { pedidoId: misto.pedidoId, forma: "pix", valorCentavos: 600, chave: ch() });
    expect(await emitir(misto.pedidoId)).toBe("autorizada");
    const v = (await verNota(db, socio, { id: await docId(misto.pedidoId) }, emissor)).venda!;
    expect(v.totalCentavos).toBe(1600);
    expect(v.pagamentos).toEqual(expect.arrayContaining([{ forma: "dinheiro", valorCentavos: 1000 }, { forma: "pix", valorCentavos: 600 }]));

    const dividida = await pedidoPago([{ produtoId: a.id, quantidade: 2 }], { pagar: false });
    await dividirConta(db, caixa, { pedidoId: dividida.pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null }], chave: ch() });
    await receberPagamento(db, caixa, { pedidoId: dividida.pedidoId, forma: "pix", valorCentavos: 1000, pagador: "Ana", chave: ch() });
    await rodarFiscal(db, emissor, RAPIDO);
    expect(await documentos(dividida.pedidoId)).toHaveLength(0); // meia conta paga: sem Pago, sem nota
    await receberPagamento(db, caixa, { pedidoId: dividida.pedidoId, forma: "debito", valorCentavos: 1000, bandeira: "Teste", comprovante: "123456", pagador: "Bia", chave: ch() });
    expect(await emitir(dividida.pedidoId)).toBe("autorizada");
    expect(await documentos(dividida.pedidoId)).toHaveLength(1);
    expect((await verNota(db, socio, { id: await docId(dividida.pedidoId) }, emissor)).venda!.pagamentos).toEqual(
      expect.arrayContaining([{ forma: "pix", valorCentavos: 1000 }, { forma: "debito", valorCentavos: 1000 }]),
    );
  });

  it("cancelar enquanto envia ou em contingência: recusado (a nota ainda não foi autorizada)", async () => {
    const enviando = await pagoCom();
    const conting = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: enviando.referencia });
    await emissor.programar("contingencia", { referencia: conting.referencia, parametro: CONTINGENCIA_LONGA_SEGUNDOS });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(enviando.pedidoId)).toBe("enviando");
    expect(await situacao(conting.pedidoId)).toBe("contingencia");
    for (const p of [enviando, conting]) {
      const id = await docId(p.pedidoId);
      expect((await erroDe(pedirCancelamentoDaNota(db, gerente, { id, motivo: "Cedo demais" }, emissor))).message).toMatch(/ainda não foi autorizada/);
      expect((await verNota(db, gerente, { id }, emissor)).podeCancelar).toBe(false);
    }
    await contingenciaAcabou(conting.referencia);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(enviando.pedidoId)).toBe("autorizada");
    expect(await situacao(conting.pedidoId)).toBe("autorizada");
  });

  it("o prazo de cancelamento conta da hora informada pelo emissor; sem ela, da hora gravada", async () => {
    const p = await pagoCom();
    await emitir(p.pedidoId);
    const id = await docId(p.pedidoId);
    expect((await sql<{ tem: boolean }>`SELECT autorizada_em IS NOT NULL AS tem FROM fiscal_documento_evento WHERE documento_id = ${id} AND situacao = 'autorizada'`.execute(db)).rows[0]!.tem).toBe(true);
    const mexer = (comando: ReturnType<typeof sql>) =>
      db.transaction().execute(async (trx) => {
        await sql`ALTER TABLE fiscal_documento_evento DISABLE TRIGGER fiscal_documento_evento_imutavel`.execute(trx);
        await comando.execute(trx);
        await sql`ALTER TABLE fiscal_documento_evento ENABLE TRIGGER fiscal_documento_evento_imutavel`.execute(trx);
      });
    // O emissor diz que autorizou há 31 minutos (o sistema gravou agora): fora do prazo de 30.
    await mexer(sql`UPDATE fiscal_documento_evento SET autorizada_em = autorizada_em - interval '31 minutes' WHERE documento_id = ${id} AND situacao = 'autorizada'`);
    expect((await verNota(db, gerente, { id }, emissor)).podeCancelar).toBe(false);
    expect((await erroDe(pedirCancelamentoDaNota(db, gerente, { id, motivo: "Tarde" }, emissor))).message).toMatch(/Passou do prazo/);
    // Sem a hora do emissor, vale a hora gravada (agora): dentro do prazo.
    await mexer(sql`UPDATE fiscal_documento_evento SET autorizada_em = NULL WHERE documento_id = ${id} AND situacao = 'autorizada'`);
    expect((await verNota(db, gerente, { id }, emissor)).podeCancelar).toBe(true);
  });

  it("numeração do sistema: número diferente do emissor gera alerta (nada em silêncio); nota descartada deixa o número a inutilizar", async () => {
    const serie = 500 + Math.floor(Math.random() * 100);
    await configurar({ numeracao: "sistema", serie, ultimoNumero: 40 });
    try {
      const p1 = await pagoCom();
      await tratarPedidosDeNota(db);
      await emissor.programar("numero_diferente", { referencia: p1.referencia });
      await enviarNotasPendentes(db, emissor, RAPIDO);
      expect(await situacao(p1.pedidoId)).toBe("autorizada");
      expect((await alertas("fiscal.numero_diferente", p1.pedidoId))[0]!.texto).toMatch(/número 1041.*número 41/);
      expect((await sql<{ detalhe: string }>`SELECT r.detalhe FROM fiscal_resposta r JOIN fiscal_envio e ON e.id = r.envio_id JOIN fiscal_documento d ON d.id = e.documento_id
        WHERE d.pedido_id = ${p1.pedidoId}`.execute(db)).rows[0]!.detalhe).toMatch(/o sistema deu a série/);

      const p2 = await pagoCom();
      await tratarPedidosDeNota(db);
      await emissor.programar("rejeitar", { referencia: p2.referencia });
      await enviarNotasPendentes(db, emissor, RAPIDO);
      const id = await docId(p2.pedidoId);
      const d = await descartarNota(db, gerente, { id, motivo: "Não vai mais" }, emissor);
      // O sistema não repete o número que o emissor usou (1041): a próxima é 1042.
      expect(d).toMatchObject({ aInutilizar: true, numero: 1042 });
      expect((await listarNotas(db, gerente, { situacao: "descartada" })).find((x) => x.id === id)).toMatchObject({ aInutilizar: true });
    } finally {
      await configurar();
    }
  });

  it("o detalhe da resposta e o motivo gravado passam pelo filtro de segredos", async () => {
    await rodarFiscal(db, emissor, RAPIDO); // nada mais pendente de outro teste
    const vazador: EmissorFiscal = {
      nome: "vazador",
      simulacao: true,
      emitir: async () => {
        throw new Error("falhou em https://api.exemplo.com/v1/nota?token=abc123&cnpj=1 Authorization: Bearer abcdefghijklmnop senha=segredo123 csc=XYZ999");
      },
      consultar: async () => ({ situacao: "rejeitada", codigo: "E1", motivo: "Recusado: token=tok987 em https://x.exemplo.com/a?chave=k1" }),
      cancelar: async () => ({ situacao: "recusado", codigo: "X", motivo: "Y" }),
    };
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await enviarNotasPendentes(db, vazador, RAPIDO);
    await consultarNotasEmAberto(db, vazador, RAPIDO);
    const gravado = (
      await sql<{ texto: string }>`
        SELECT string_agg(coalesce(r.detalhe, ''), ' | ') || ' | ' || (SELECT string_agg(coalesce(motivo, ''), ' | ') FROM fiscal_documento_evento ev JOIN fiscal_documento x ON x.id = ev.documento_id WHERE x.pedido_id = ${p.pedidoId}) AS texto
        FROM fiscal_resposta r JOIN fiscal_envio e ON e.id = r.envio_id JOIN fiscal_documento d ON d.id = e.documento_id WHERE d.pedido_id = ${p.pedidoId}`.execute(db)
    ).rows[0]!.texto;
    for (const segredo of ["abc123", "abcdefghijklmnop", "segredo123", "XYZ999", "tok987", "chave=k1"]) expect(gravado).not.toContain(segredo);
    expect(gravado).toContain("https://api.exemplo.com/v1/nota?[removido]");
    // O cabeçalho sai até o fim da linha (melhor tirar a mais do que deixar um segredo).
    expect(semSegredos("Authorization: Basic dXNlcjpzZW5oYQ==\nx-api-key: 123abc")).toBe("Authorization: [removido]\nx-api-key: [removido]");
    expect(semSegredos("Nota rejeitada: falta o NCM")).toBe("Nota rejeitada: falta o NCM");
    // Limpa: a primeira tentativa do "vazador" ficou sem resposta, então só o descarte conferido no portal (sócio), depois
    // da janela de 30 minutos.
    await envioHa(await docId(p.pedidoId), 31);
    await descartarConferidoNoPortal(db, socio, { id: await docId(p.pedidoId), motivo: "Teste do filtro", portalConsultado: true }, emissor);
  });
});

describe("revisão: o que o gerente (não sócio) vê (B3)", () => {
  it("compra na conta do funcionário: o gerente vê outra forma e só o número do pedido; quem vê a conta do funcionário vê tudo", async () => {
    const nome = `Func fiscal ${sufixo}`;
    const login = `fiscal.func.${sufixo}`;
    await criarUsuario(db, socio, { cpf: cpfFicticio(), nome, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const prod = await produto(1300);
    const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome })).pedidoId;
    criados.push(pedidoId);
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prod.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    await receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 1300, funcionario: { login, senha: SENHA_DE_TESTE }, chave: ch() });
    expect(await emitir(pedidoId)).toBe("autorizada");
    const id = await docId(pedidoId);
    const g = await verNota(db, gerente, { id }, emissor);
    expect(g.venda!.pagamentos).toEqual([{ forma: "outra", valorCentavos: 1300 }]);
    expect(g.rotulo).toBe(`Pedido ${pedidoId}`);
    expect(JSON.stringify(g)).not.toContain("conta_funcionario");
    expect(JSON.stringify(g)).not.toContain(nome);
    expect((await listarNotas(db, gerente)).find((x) => x.id === id)!.rotulo).toBe(`Pedido ${pedidoId}`);
    for (const quem of [socio, financeiro]) {
      const v = await verNota(db, quem, { id }, emissor);
      expect(v.venda!.pagamentos).toEqual([{ forma: "conta_funcionario", valorCentavos: 1300 }]);
      expect(v.rotulo).toContain(nome);
    }
  });

  it("o filtro da venda: funcionário e convênio viram genéricos para quem não pode ver", () => {
    const venda = {
      itens: [],
      itensCentavos: 3000,
      descontoCentavos: 300,
      descontoTipo: "convenio",
      servicoCentavos: 0,
      totalCentavos: 2700,
      pagamentos: [
        { forma: "fatura_empresa", valorCentavos: 2000 },
        { forma: "conta_funcionario", valorCentavos: 500 },
        { forma: "dinheiro", valorCentavos: 200 },
      ],
    };
    expect(vendaParaQuemVe(venda, { funcionario: false, convenio: false })).toMatchObject({
      descontoTipo: "outro",
      pagamentos: [
        { forma: "outra", valorCentavos: 2500 },
        { forma: "dinheiro", valorCentavos: 200 },
      ],
    });
    expect(vendaParaQuemVe(venda, { funcionario: true, convenio: true })).toEqual(venda);
    expect(vendaParaQuemVe({ ...venda, descontoTipo: "funcionario" }, { funcionario: false, convenio: true }).descontoTipo).toBe("outro");
  });
});

describe("revisão 2: nota já enviada não se descarta (S5) e os ajustes", () => {
  it("S5: enviada sem resposta, 'desconhecida', estorno e novo Pago: a nota 1 não é descartada; a tentativa antiga chega atrasada e o emissor nunca fica com duas autorizadas", async () => {
    const a = await produto(1500);
    const b = await produto(400);
    const p = await pedidoPago([{ produtoId: a.id, quantidade: 1 }]);
    await tratarPedidosDeNota(db);
    const id1 = await docId(p.pedidoId);
    // 1. Enviada e sem resposta (não chegou ao emissor... ainda).
    await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const conteudoAntigo = (await sql<{ conteudo: NotaParaEmitir }>`SELECT conteudo FROM fiscal_envio WHERE documento_id = ${id1} AND operacao = 'emitir'`.execute(db)).rows[0]!.conteudo;
    // 2. A consulta diz que o emissor não a conhece: volta a pendente, já com envio feito.
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    // Quem cuida do fiscal não consegue descartar: ela pode estar autorizada lá.
    expect((await verNota(db, gerente, { id: id1 }, emissor)).podeDescartar).toBe(false);
    expect((await erroDe(descartarNota(db, gerente, { id: id1, motivo: "Tentar descartar" }, emissor))).message).toMatch(/sem resposta definitiva/);
    // 3. Estorno, mais um item e novo Pago: a nota 1 NÃO é descartada, o novo Pago espera, com alerta.
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Faltou um item", autorizacao: sup });
    const rodada = (await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.id, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: rodada });
    await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 1900, chave: ch() });
    await tratarPedidosDeNota(db);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["pendente"]);
    expect((await alertas("fiscal.conta_mudou", p.pedidoId)).some((x) => /espera a resposta do emissor/.test(x.texto))).toBe(true);
    // 4. A tentativa antiga chega atrasada ao emissor (simulado): ele autoriza a referência 1.
    await emissor.emitir(conteudoAntigo);
    expect(await emissor.contar(p.referencia)).toMatchObject({ autorizadas: 1 });
    // Com a conta mudada, o worker NÃO emite de novo: só consulta, e a consulta acha a nota autorizada (com alerta).
    expect((await enviarNotasPendentes(db, emissor, RAPIDO)).autorizadas).toBe(0);
    // 2 chamadas de emissão: a do sistema (perdida) e a chegada atrasada simulada; nenhuma a mais do worker.
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 2 });
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["autorizada"]);
    expect((await alertas("fiscal.conta_mudou", p.pedidoId)).some((x) => /foi autorizada, mas a conta mudou/.test(x.texto))).toBe(true);
    const ref2 = referenciaDaNota(instalacao, unidadeId, p.pedidoId, 2);
    expect(await emissor.contar(ref2)).toMatchObject({ emitir: 0, autorizadas: 0 });
    // 5. Cancelada a nota 1, a nota 2 nasce do Pago de agora (R$ 19,00 em Pix). Nunca duas valendo ao mesmo tempo.
    await pedirCancelamentoDaNota(db, gerente, { id: id1, motivo: "Valor antigo" }, emissor);
    await cancelarNotasPedidas(db, emissor, RAPIDO);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const docs = await documentos(p.pedidoId);
    expect(docs.map((d) => d.situacao)).toEqual(["cancelada", "autorizada"]);
    expect((await verNota(db, socio, { id: docs[1]!.id }, emissor)).venda).toMatchObject({ totalCentavos: 1900, pagamentos: [{ forma: "pix", valorCentavos: 1900 }] });
    expect(await emissor.contar(p.referencia)).toMatchObject({ autorizadas: 1, cancelar: 1 });
    expect(await emissor.contar(ref2)).toMatchObject({ autorizadas: 1 });
  });

  it("S5b: envio perdido, 'desconhecida', reenvio rejeitado: a nota NÃO é descartada; a tentativa perdida chega e o emissor nunca fica com duas autorizadas", async () => {
    const a = await produto(1600);
    const b = await produto(300);
    const p = await pedidoPago([{ produtoId: a.id, quantidade: 1 }]);
    await tratarPedidosDeNota(db);
    const id1 = await docId(p.pedidoId);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const conteudoAntigo = (await sql<{ conteudo: NotaParaEmitir }>`SELECT conteudo FROM fiscal_envio WHERE documento_id = ${id1} AND operacao = 'emitir'`.execute(db)).rows[0]!.conteudo;
    await consultarNotasEmAberto(db, emissor, RAPIDO); // "não conheço": volta a pendente
    await emissor.programar("rejeitar", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO); // o reenvio é rejeitado
    expect(await situacao(p.pedidoId)).toBe("rejeitada");
    // A primeira tentativa não foi resolvida: não se descarta (nem à mão, nem com a conta mudada).
    expect((await verNota(db, gerente, { id: id1 }, emissor))).toMatchObject({ podeDescartar: false, podeDescartarConferido: false });
    expect((await verNota(db, socio, { id: id1 }, emissor)).podeDescartarConferido).toBe(true);
    expect((await erroDe(descartarNota(db, gerente, { id: id1, motivo: "Tentar" }, emissor))).message).toMatch(/sem resposta definitiva/);
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Faltou um item", autorizacao: sup });
    const rodada = (await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.id, quantidade: 1 })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: rodada });
    await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: 1900, chave: ch() });
    await tratarPedidosDeNota(db);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["rejeitada"]);
    expect((await erroDe(reenviarNota(db, gerente, { id: id1 }, emissor))).message).toMatch(/só consulta o emissor/);
    // A tentativa perdida chega ao emissor (simulado): ele autoriza a referência 1.
    await emissor.emitir(conteudoAntigo);
    // A consulta (a conta mudou: só consulta) acha a nota autorizada: vale o que o emissor diz; alerta para cancelar.
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["autorizada"]);
    const ref2 = referenciaDaNota(instalacao, unidadeId, p.pedidoId, 2);
    expect(await emissor.contar(ref2)).toMatchObject({ autorizadas: 0 });
    await pedirCancelamentoDaNota(db, gerente, { id: id1, motivo: "Valor antigo" }, emissor);
    await cancelarNotasPedidas(db, emissor, RAPIDO);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["cancelada", "autorizada"]);
    expect(await emissor.contar(p.referencia)).toMatchObject({ autorizadas: 1, cancelar: 1 });
    expect(await emissor.contar(ref2)).toMatchObject({ autorizadas: 1 });
  });

  it("S5c: conta estornada com a nota pendente já enviada: não emite de novo, só consulta; 'não conheço' 30 minutos depois descarta", async () => {
    const p = await pagoCom(1300);
    await tratarPedidosDeNota(db);
    const id = await docId(p.pedidoId);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Cliente desistiu", autorizacao: sup });
    await tratarPedidosDeNota(db);
    // O envio não emite (a conta não está paga); a consulta logo depois ainda não resolve.
    await enviarNotasPendentes(db, emissor, RAPIDO);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("pendente");
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1 });
    // 30 minutos depois da tentativa, "não conheço" é definitivo: a nota é descartada, sem nota nova (conta não paga).
    await envioHa(id, 31);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["descartada"]);
    expect(await emissor.contar(p.referencia)).toMatchObject({ emitir: 1, autorizadas: 0 });
  });

  it("S5c autorizada: a tentativa antiga chega depois do estorno; a consulta acha a nota e alerta 'nota autorizada de conta estornada'", async () => {
    const p = await pagoCom(1400);
    await tratarPedidosDeNota(db);
    const id = await docId(p.pedidoId);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const conteudoAntigo = (await sql<{ conteudo: NotaParaEmitir }>`SELECT conteudo FROM fiscal_envio WHERE documento_id = ${id} AND operacao = 'emitir'`.execute(db)).rows[0]!.conteudo;
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    await estornarPagamento(db, caixa, { pagamentoId: p.pagamentoId, motivo: "Cliente desistiu", autorizacao: sup });
    await tratarPedidosDeNota(db);
    await emissor.emitir(conteudoAntigo);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("autorizada");
    expect((await alertas("fiscal.conta_mudou", p.pedidoId)).some((x) => /nota autorizada de conta estornada\. Cancele no portal do emissor ou aqui/.test(x.texto))).toBe(true);
    await pedirCancelamentoDaNota(db, gerente, { id, motivo: "Conta estornada" }, emissor);
    await cancelarNotasPedidas(db, emissor, RAPIDO);
    expect((await documentos(p.pedidoId)).map((d) => d.situacao)).toEqual(["cancelada"]);
  });

  it("descartar depois de conferir no portal: só sócios e administrador, com motivo e a marcação; fica no histórico com autor", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const id = await docId(p.pedidoId);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(p.pedidoId)).toBe("enviando");
    const conteudo = (await sql<{ conteudo: NotaParaEmitir }>`SELECT conteudo FROM fiscal_envio WHERE documento_id = ${id} AND operacao = 'emitir'`.execute(db)).rows[0]!.conteudo;
    // Q3a: o envio ainda pode chegar ao emissor (menos de 30 minutos e sem resposta): recusado, dizendo quanto falta.
    expect((await verNota(db, socio, { id }, emissor)).podeDescartarConferido).toBe(false);
    expect((await erroDe(descartarConferidoNoPortal(db, socio, { id, motivo: "Não está no portal", portalConsultado: true }, emissor))).message).toMatch(/espere mais 30 minutos/);
    await envioHa(id, 20);
    expect((await erroDe(descartarConferidoNoPortal(db, socio, { id, motivo: "Não está no portal", portalConsultado: true }, emissor))).message).toMatch(/espere mais 10 minutos/);
    await envioHa(id, 11);
    expect((await verNota(db, socio, { id }, emissor)).podeDescartarConferido).toBe(true);
    expect((await erroDe(descartarConferidoNoPortal(db, gerente, { id, motivo: "Não está no portal", portalConsultado: true }, emissor))).codigo).toBe("sem_permissao");
    expect((await erroDe(descartarConferidoNoPortal(db, socio, { id, motivo: "Não está no portal" }, emissor))).codigo).toBe("dados_invalidos");
    expect((await erroDe(descartarConferidoNoPortal(db, socio, { id, motivo: "Não está no portal", portalConsultado: false }, emissor))).codigo).toBe("dados_invalidos");
    const d = await descartarConferidoNoPortal(db, socio, { id, motivo: "Não está no portal", portalConsultado: true }, emissor);
    expect(d).toMatchObject({ situacao: "descartada", motivo: "Conferido no portal do emissor: Não está no portal", podeEmitirDeNovo: true });
    expect(d.historico.at(-1)).toMatchObject({ situacao: "descartada", por: socio.nome });
    const marcado = (await sql<{ conferido: boolean; por: number }>`SELECT conferido_no_portal AS conferido, por FROM fiscal_documento_evento WHERE documento_id = ${id} AND situacao = 'descartada'`.execute(db)).rows[0]!;
    expect(marcado).toEqual({ conferido: true, por: socio.usuarioId });
    // A conta continua paga: "Emitir de novo" faz a próxima nota.
    await emitirNotaDeNovo(db, gerente, { id }, emissor);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect((await documentos(p.pedidoId)).map((x) => x.situacao)).toEqual(["descartada", "autorizada"]);
    // Q3b: a tentativa antiga chega atrasada e o emissor autoriza a nota descartada. A consulta da descartada (24 horas, a
    // cada 10 minutos) acha e alerta, uma vez, para cancelar uma das duas.
    await emissor.emitir(conteudo);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await alertas("fiscal.descartada_autorizada", p.pedidoId)).toHaveLength(0); // consultada há menos de 10 minutos
    await respostasHa(id, 11);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    const a = await alertas("fiscal.descartada_autorizada", p.pedidoId);
    expect(a).toHaveLength(1);
    expect(a[0]!.texto).toMatch(new RegExp(`a nota descartada ${p.referencia} .*foi autorizada pelo emissor\\. Cancele uma das duas`));
    expect([...a[0]!.para_cargos].sort()).toEqual([...CARGOS_DO_FISCAL].sort());
    expect(await situacao(p.pedidoId)).toBe("autorizada"); // a de agora (sequência 2) não muda sozinha
    // Achou: não consulta mais (nem alerta de novo).
    const consultas = (await emissor.contar(p.referencia)).consultar;
    await respostasHa(id, 11);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect((await emissor.contar(p.referencia)).consultar).toBe(consultas);
    expect(await alertas("fiscal.descartada_autorizada", p.pedidoId)).toHaveLength(1);
  });

  it("a descartada conferida no portal é consultada por 24 horas, e depois não", async () => {
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    const id = await docId(p.pedidoId);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: p.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    await envioHa(id, 31);
    await descartarConferidoNoPortal(db, socio, { id, motivo: "Não está no portal", portalConsultado: true }, emissor);
    await respostasHa(id, 11);
    const antes = (await emissor.contar(p.referencia)).consultar;
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect((await emissor.contar(p.referencia)).consultar).toBe(antes + 1);
    // 25 horas depois do descarte: não consulta mais.
    await db.transaction().execute(async (trx) => {
      await sql`ALTER TABLE fiscal_documento_evento DISABLE TRIGGER fiscal_documento_evento_imutavel`.execute(trx);
      await sql`UPDATE fiscal_documento_evento SET em = em - interval '25 hours' WHERE documento_id = ${id} AND situacao = 'descartada'`.execute(trx);
      await sql`ALTER TABLE fiscal_documento_evento ENABLE TRIGGER fiscal_documento_evento_imutavel`.execute(trx);
    });
    await respostasHa(id, 11);
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect((await emissor.contar(p.referencia)).consultar).toBe(antes + 1);
  });

  it("alerta 'sem resposta': as tentativas rejeitadas não contam; com o lote cheio, as já avisadas saem da busca e todas acabam avisadas", async () => {
    // Duas tentativas rejeitadas pelo emissor e uma perdida agora: uma só sem resposta, recente: sem alerta.
    const r = await pagoCom();
    await tratarPedidosDeNota(db);
    const idR = await docId(r.pedidoId);
    for (let i = 0; i < 2; i++) {
      await emissor.programar("rejeitar", { referencia: r.referencia });
      await enviarNotasPendentes(db, emissor, RAPIDO);
      await reenviarNota(db, gerente, { id: idR }, emissor);
    }
    await emissor.programar("sem_resposta_nao_recebida", { referencia: r.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_envio WHERE documento_id = ${idR} AND operacao = 'emitir'`.execute(db)).rows[0]!.n).toBe(3);
    await alertarNotasSemResposta(db);
    expect(await alertas("fiscal.sem_resposta", r.pedidoId)).toHaveLength(0);
    // Duas notas presas (3 tentativas sem resposta cada) e um lote de 1: as voltas seguintes avisam as duas.
    const presas = [await pagoCom(), await pagoCom()];
    await tratarPedidosDeNota(db);
    for (let i = 0; i < 3; i++) {
      for (const q of presas) await emissor.programar("sem_resposta_nao_recebida", { referencia: q.referencia });
      await enviarNotasPendentes(db, emissor, RAPIDO);
      await consultarNotasEmAberto(db, emissor, RAPIDO);
    }
    for (let volta = 0; volta < 10 && (await alertarNotasSemResposta(db, { limite: 1 })) > 0; volta++);
    for (const q of presas) expect(await alertas("fiscal.sem_resposta", q.pedidoId)).toHaveLength(1);
    // Limpa: todas saem pelo caminho normal (a consulta devolve "rejeitada" para a primeira: reenvia).
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    await reenviarNota(db, gerente, { id: idR }, emissor);
    await enviarNotasPendentes(db, emissor, RAPIDO);
    for (const q of [r, ...presas]) expect(await situacao(q.pedidoId)).toBe("autorizada");
  });

  it("o sistema não repete um número que o emissor já usou (o maior entre o dado e o devolvido)", async () => {
    const serie = 600 + Math.floor(Math.random() * 100);
    await configurar({ numeracao: "sistema", serie, ultimoNumero: 10 });
    try {
      const p1 = await pagoCom();
      await tratarPedidosDeNota(db);
      await emissor.programar("numero_diferente", { referencia: p1.referencia });
      await enviarNotasPendentes(db, emissor, RAPIDO); // o sistema deu 11; o emissor usou 1011
      const p2 = await pagoCom();
      await tratarPedidosDeNota(db);
      expect((await documentos(p2.pedidoId))[0]!.numero).toBe(1012);
      expect((await verConfigFiscal(db, socio, emissor)).proximoNumero).toBe(1013);
      await enviarNotasPendentes(db, emissor, RAPIDO);
    } finally {
      await configurar();
    }
  });

  it("hora da autorização muito à frente do relógio do servidor: não vale (o prazo conta da hora gravada) e alerta", async () => {
    await rodarFiscal(db, emissor, RAPIDO);
    const adiantado: EmissorFiscal = {
      nome: "adiantado",
      simulacao: true,
      emitir: async (n) => ({ situacao: "autorizada", repetida: false, serie: 1, numero: 1, chave: `FUT-${n.referencia}`, protocolo: "P1", xml: null, autorizadaEm: new Date(Date.now() + 60 * 60_000) }),
      consultar: async () => ({ situacao: "desconhecida" }),
      cancelar: async () => ({ situacao: "recusado", codigo: "X", motivo: "Y" }),
    };
    const p = await pagoCom();
    await tratarPedidosDeNota(db);
    await enviarNotasPendentes(db, adiantado, RAPIDO);
    const id = await docId(p.pedidoId);
    expect((await sql<{ hora: Date | null }>`SELECT autorizada_em AS hora FROM fiscal_documento_evento WHERE documento_id = ${id} AND situacao = 'autorizada'`.execute(db)).rows[0]!.hora).toBeNull();
    expect((await alertas("fiscal.hora_do_emissor", p.pedidoId))[0]!.texto).toMatch(/à frente do relógio/);
    const d = await verNota(db, gerente, { id }, emissor);
    expect(new Date(d.cancelarAte!).getTime()).toBeLessThan(Date.now() + 31 * 60_000);
  });

  it("o filtro de segredos: usuário e senha no endereço, camelCase, cabeçalho entre aspas, private_key e csc sem dois-pontos", () => {
    const casos: [string, string][] = [
      ["erro em https://usuario:minhasenha@api.exemplo.com/v1/nota", "minhasenha"],
      ['{"accessToken":"tok123abc"}', "tok123abc"],
      ['{"apiKey": "k-999"}', "k-999"],
      ['{"clientSecret":"cs777"}', "cs777"],
      ['{"x-api-key": "abc123xyz", "outro": 1}', "abc123xyz"],
      ["private_key=-----BEGINxyz", "BEGINxyz"],
      ["privateKey: pk42", "pk42"],
      ["csc 123456 recusado", "123456"],
    ];
    for (const [texto, segredo] of casos) expect(semSegredos(texto), texto).not.toContain(segredo);
    expect(semSegredos("erro em https://usuario:minhasenha@api.exemplo.com/v1/nota")).toBe("erro em https://[removido]@api.exemplo.com/v1/nota");
    // Frases comuns ficam.
    expect(semSegredos("Senha incorreta para o certificado")).toBe("Senha incorreta para o certificado");
    expect(semSegredos("Rejeição: falta o NCM do produto")).toBe("Rejeição: falta o NCM do produto");
  });

  it("venda de convênio: quem não vê o convênio (gerente) vê só o número do pedido e outra forma; o financeiro e o sócio veem", async () => {
    const CPF = "529.982.247-25"; // fictício e válido (não é de ninguém)
    const pessoa = `Pessoa conv ${sufixo}`;
    const convenio = await salvarConvenio(db, socio, {
      regras: {
        empresa: `Empresa fiscal ${sufixo}`,
        cnpj: null,
        contato: null,
        ativo: true,
        vigenciaInicio: "2026-01-01",
        vigenciaFim: null,
        desconto: { tipo: "porcento", porcento: 10 },
        categorias: null,
        dias: [0, 1, 2, 3, 4, 5, 6],
        horario: null,
        identificacao: "cpf",
        quemPaga: "empresa",
        limite: { periodo: "dia", tipo: "valor", valor: 100000 },
        canais: ["salao", "balcao", "retirada"],
      },
    });
    await salvarPessoaDoConvenio(db, socio, { convenioId: convenio.id, nome: pessoa, cpf: CPF });
    const prod = await produto(2000);
    const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: pessoa })).pedidoId;
    criados.push(pedidoId);
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prod.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const c = await aplicarConvenio(db, caixa, { pedidoId, convenioId: convenio.id, identificacao: { cpf: CPF }, chave: ch() });
    await receberPagamento(db, caixa, { pedidoId, forma: "fatura_empresa", valorCentavos: c.totalCentavos, chave: ch() });
    expect(await emitir(pedidoId)).toBe("autorizada");
    const id = await docId(pedidoId);
    const g = await verNota(db, gerente, { id }, emissor);
    expect(g.rotulo).toBe(`Pedido ${pedidoId}`);
    expect(g.venda).toMatchObject({ descontoTipo: "outro", pagamentos: [{ forma: "outra", valorCentavos: c.totalCentavos }] });
    expect(JSON.stringify(g)).not.toContain(pessoa);
    expect((await listarNotas(db, gerente)).find((x) => x.id === id)!.rotulo).toBe(`Pedido ${pedidoId}`);
    for (const quem of [financeiro, socio]) {
      const v = await verNota(db, quem, { id }, emissor);
      expect(v.rotulo).toContain(pessoa);
      expect(v.venda!.pagamentos).toEqual([{ forma: "fatura_empresa", valorCentavos: c.totalCentavos }]);
    }
  });
});

describe("revisão das filas (PR 461): nenhuma nota fica para trás", () => {
  /** O emissor simulado, com a consulta ou o cancelamento de UMA referência fora do ar. */
  const comUmaFora = (ref: () => string, o: { consultar?: boolean; cancelar?: boolean }): EmissorFiscal => ({
    nome: emissor.nome,
    simulacao: emissor.simulacao,
    emitir: (nota) => emissor.emitir(nota),
    consultar: (r) => (o.consultar && r === ref() ? Promise.reject(new Error("fora do ar (teste)")) : emissor.consultar(r)),
    cancelar: (e) => (o.cancelar && e.referencia === ref() ? Promise.reject(new Error("fora do ar (teste)")) : emissor.cancelar(e)),
  });

  it("envio: a nota pulada (a conta mudou e ela foi enviada sem resposta definitiva) não gasta a vez da nota nova", async () => {
    const presa = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("sem_resposta_nao_recebida", { referencia: presa.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect(await situacao(presa.pedidoId)).toBe("enviando");
    await estornarPagamento(db, caixa, { pagamentoId: presa.pagamentoId, motivo: "Cliente desistiu", autorizacao: sup });
    // "Não conheço" logo depois: volta a pendente, mas a tentativa ainda pode chegar ao emissor (30 min). Só a consulta resolve.
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    await tratarPedidosDeNota(db);
    expect(await situacao(presa.pedidoId)).toBe("pendente");
    // As outras pendentes que podem sair (de antes, neste arquivo) saem agora: na fila ficam só as presas.
    await enviarNotasPendentes(db, emissor, RAPIDO);
    const nova = await pagoCom();
    await tratarPedidosDeNota(db);
    // Uma por volta: antes, a presa (mais antiga) gastava a vez e a nova nunca saía.
    await enviarNotasPendentes(db, emissor, { ...RAPIDO, limite: 1 });
    expect(await situacao(nova.pedidoId)).toBe("autorizada");
    // A presa não foi de novo ao emissor (nunca emite de novo a nota de uma conta que mudou).
    expect(await situacao(presa.pedidoId)).toBe("pendente");
    expect(await emissor.contar(presa.referencia)).toMatchObject({ emitir: 1, autorizadas: 0 });
  });

  it("consulta: a nota consultada vai para o fim da fila; com o emissor sem responder sobre uma, as outras são consultadas", async () => {
    const lenta = await pagoCom();
    const outra = await pagoCom();
    await tratarPedidosDeNota(db);
    await emissor.programar("sem_resposta", { referencia: lenta.referencia });
    await emissor.programar("sem_resposta", { referencia: outra.referencia });
    await enviarNotasPendentes(db, emissor, RAPIDO);
    expect([await situacao(lenta.pedidoId), await situacao(outra.pedidoId)]).toEqual(["enviando", "enviando"]);
    const fora = comUmaFora(() => lenta.referencia, { consultar: true });
    // Uma por volta. Antes a de menor número (a lenta, ou uma antiga em contingência) voltava primeiro em toda volta.
    for (let i = 0; i < 10 && (await situacao(outra.pedidoId)) !== "autorizada"; i++) await consultarNotasEmAberto(db, fora, { ...RAPIDO, limite: 1 });
    expect(await situacao(outra.pedidoId)).toBe("autorizada");
    expect(await situacao(lenta.pedidoId)).toBe("enviando");
    // Nenhuma nota foi emitida de novo: só consultas.
    expect(await emissor.contar(outra.referencia)).toMatchObject({ emitir: 1, autorizadas: 1 });
    expect(await emissor.contar(lenta.referencia)).toMatchObject({ emitir: 1 });
    await consultarNotasEmAberto(db, emissor, RAPIDO);
    expect(await situacao(lenta.pedidoId)).toBe("autorizada");
  });

  it("cancelamento: o pedido sem resposta vai para o fim da fila e não segura o cancelamento das outras", async () => {
    const a = await pagoCom();
    const b = await pagoCom();
    expect(await emitir(a.pedidoId)).toBe("autorizada");
    expect(await emitir(b.pedidoId)).toBe("autorizada");
    await pedirCancelamentoDaNota(db, gerente, { id: await docId(a.pedidoId), motivo: "Cliente desistiu" }, emissor);
    await cancelarNotasPedidas(db, comUmaFora(() => a.referencia, { cancelar: true }), { ...RAPIDO, limite: 1 });
    expect(await situacao(a.pedidoId)).toBe("cancelamento_pedido");
    await pedirCancelamentoDaNota(db, gerente, { id: await docId(b.pedidoId), motivo: "Cliente desistiu" }, emissor);
    const fora = comUmaFora(() => a.referencia, { cancelar: true });
    for (let i = 0; i < 10 && (await situacao(b.pedidoId)) !== "cancelada"; i++) await cancelarNotasPedidas(db, fora, { ...RAPIDO, limite: 1 });
    expect(await situacao(b.pedidoId)).toBe("cancelada");
    expect(await situacao(a.pedidoId)).toBe("cancelamento_pedido");
    await cancelarNotasPedidas(db, emissor, RAPIDO);
    expect(await situacao(a.pedidoId)).toBe("cancelada");
  });
});
