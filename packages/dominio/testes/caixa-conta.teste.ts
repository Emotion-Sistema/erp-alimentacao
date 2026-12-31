/**
 * Conta e recebimento (E17 parte 2; RC-13 §2 e §3; decisão 0038), contra PostgreSQL real: pagamento
 * misto que fecha no centavo, troco, só o caixa com o caixa aberto, nunca mais do que falta, toque duplo
 * e dois caixas ao mesmo tempo, Pago + Entregue fecha o pedido, conta paga não muda, estorno e desconto
 * autorizados, serviço sobre o que sobra e o painel de contas.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  aplicarDesconto,
  calcularConta,
  calcularContas,
  cancelarItemEnviado,
  entrarNaMesa,
  gerarQrDaMesa,
  verMesaPublica,
  criarTerminal,
  cpfFicticio, criarUsuario,
  dinheiroEsperado,
  enviarRodada,
  estornarPagamento,
  lancarItem,
  marcarRodadaEntregue,
  painelDeContas,
  pedirConta,
  quitarSemValor,
  receberPagamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let sessaoId: number;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-conta-${sufixo}-${++n}`;
const sup = { login: `conta.sup.${sufixo}`, senha: SENHA_DE_TESTE };

async function novoCaixaAberto(): Promise<{ ator: Ator; sessaoId: number }> {
  const login = `conta.cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa conta ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Conta ${sufixo} ${n}` })).id;
  const s = await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: s.sessao!.id };
}

/** Pedido de balcão com os itens enviados à cozinha: preços em centavos e quantidades. */
async function pedidoEnviado(itens: [number, number][], opcoes: { servico?: number } = {}) {
  let pedidoId: number;
  if (opcoes.servico) {
    // Serviço só nasce na mesa; para o teste, o pedido é gravado com a taxa direto.
    pedidoId = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por, servico_porcento) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}, ${opcoes.servico}) RETURNING id`.execute(db)
    ).rows[0]!.id;
  } else pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  let rodadaId = 0;
  const itemIds: number[] = [];
  for (const [preco, quantidade] of itens) {
    const p = await salvarProduto(db, gerente, { nome: `Prod ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade });
    rodadaId = r.rodadaId;
    itemIds.push(r.itemId);
  }
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, rodadaId, itemIds };
}
const fechado = async (pedidoId: number) => (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.situacao ?? null;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup conta ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  cat = (await salvarCategoria(db, gerente, { nome: `Conta ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa conta ${sufixo}`, area: "cozinha" })).id;
  ({ ator: caixa, sessaoId } = await novoCaixaAberto());
});
afterAll(async () => {
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-conta-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login LIKE ${`conta.cx.${sufixo}.%`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login LIKE ${`conta.cx.${sufixo}.%`}`.execute(db);
  await db.destroy();
});

describe("receber com o turno da tela (revisão do PR 784, L2 e L3)", () => {
  it("o recebimento que sai com o login de B e o turno da tela de A é recusado com turno_outro; nada é pago", async () => {
    const a = await novoCaixaAberto();
    const b = await novoCaixaAberto();
    const { pedidoId } = await pedidoEnviado([[1990, 1]]);
    const d = { pedidoId, forma: "pix", valorCentavos: 1990, chave: ch(), turno: a.sessaoId };
    const e = await erroDe(receberPagamento(db, b.ator, d));
    expect(e.dados).toEqual({ codigo: "turno_outro" });
    expect((await calcularConta(db, pedidoId)).saldoCentavos).toBe(1990);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n).toBe("0");
    // Com o turno certo, recebe no caixa de A; o toque duplo cobra uma vez.
    expect((await receberPagamento(db, a.ator, d)).saldoCentavos).toBe(0);
    expect((await receberPagamento(db, a.ator, d)).saldoCentavos).toBe(0);
    const pagos = (await sql<{ id: number; sessao_id: number }>`SELECT id, sessao_id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows;
    expect(pagos.map((p) => p.sessao_id)).toEqual([a.sessaoId]);
    // O estorno com o turno de A, saindo com o login de B: recusado, nada estornado.
    const estorno = { pagamentoId: pagos[0]!.id, motivo: "Cobrado errado", autorizacao: sup, turno: a.sessaoId };
    expect((await erroDe(estornarPagamento(db, b.ator, estorno))).dados).toEqual({ codigo: "turno_outro" });
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_pagamento_estorno WHERE pagamento_id = ${pagos[0]!.id}`.execute(db)).rows[0]!.n).toBe("0");
    expect((await estornarPagamento(db, a.ator, estorno)).saldoCentavos).toBe(1990);
  });

  it("pela API o turno é obrigatório no receber, no estorno e no Pago da conta zerada: sem ele, turno_outro", async () => {
    const API = { exigirTurno: true };
    const a = await novoCaixaAberto();
    const { pedidoId, itemIds } = await pedidoEnviado([[1500, 1], [500, 1]]);
    const recebe = { pedidoId, forma: "pix", valorCentavos: 1500, chave: ch() };
    expect((await erroDe(receberPagamento(db, a.ator, recebe, API))).dados).toEqual({ codigo: "turno_outro" });
    expect((await calcularConta(db, pedidoId)).saldoCentavos).toBe(2000);
    await receberPagamento(db, a.ator, { ...recebe, turno: a.sessaoId }, API);
    const pagamentoId = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    const estorno = { pagamentoId, motivo: "Cobrado errado", autorizacao: sup };
    expect((await erroDe(estornarPagamento(db, a.ator, estorno, API))).dados).toEqual({ codigo: "turno_outro" });
    expect((await estornarPagamento(db, a.ator, { ...estorno, turno: a.sessaoId }, API)).saldoCentavos).toBe(2000);
    // Tudo em cortesia: o Pago da conta zerada também pede o turno.
    await aplicarDesconto(db, caixa, { pedidoId, tipo: "cortesia", itens: itemIds.map((itemId) => ({ itemId, quantidade: 1 })), motivo: "Cortesia da casa", autorizacao: sup, chave: ch() });
    expect((await erroDe(quitarSemValor(db, a.ator, { pedidoId }, API))).dados).toEqual({ codigo: "turno_outro" });
    expect((await quitarSemValor(db, a.ator, { pedidoId, turno: a.sessaoId }, API)).quitada).toBe(true);
  });

  it("marcar Pago da conta zerada com o turno de outro caixa: recusado com turno_outro", async () => {
    const a = await novoCaixaAberto();
    const b = await novoCaixaAberto();
    const { pedidoId, itemIds } = await pedidoEnviado([[990, 1]]);
    await aplicarDesconto(db, caixa, { pedidoId, tipo: "cortesia", itens: [{ itemId: itemIds[0]!, quantidade: 1 }], motivo: "Cortesia da casa", autorizacao: sup, chave: ch() });
    expect((await erroDe(quitarSemValor(db, b.ator, { pedidoId, turno: a.sessaoId }))).dados).toEqual({ codigo: "turno_outro" });
    expect((await calcularConta(db, pedidoId)).quitada).toBe(false);
    expect((await quitarSemValor(db, a.ator, { pedidoId, turno: a.sessaoId })).quitada).toBe(true);
  });
});

describe("receber e marcar Pago", () => {
  it("pagamento misto fecha no centavo, com troco; Pago + Entregue fecha o pedido", async () => {
    const { pedidoId, rodadaId } = await pedidoEnviado([[2990, 1], [1500, 2]]);
    let c = await calcularConta(db, pedidoId);
    expect(c).toMatchObject({ itensCentavos: 5990, totalCentavos: 5990, saldoCentavos: 5990, quitada: false, entregue: false });
    const antes = await dinheiroEsperado(db, sessaoId);
    c = await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 2000, chave: ch() });
    expect(c.saldoCentavos).toBe(3990);
    c = await receberPagamento(db, caixa, { pedidoId, forma: "credito", valorCentavos: 1990, bandeira: "Visa", comprovante: "123456", chave: ch() });
    expect(c.saldoCentavos).toBe(2000);
    c = await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 2000, recebidoCentavos: 5000, chave: ch() });
    expect(c).toMatchObject({ pagoCentavos: 5990, saldoCentavos: 0, quitada: true, fechado: false });
    expect(c.pagamentos.map((p) => p.trocoCentavos)).toEqual([0, 0, 3000]);
    // Na gaveta entra só o valor da conta em dinheiro (o troco saiu).
    expect((await dinheiroEsperado(db, sessaoId)) - antes).toBe(2000);
    // Pago mas não entregue: o pedido continua aberto (a mesa não libera).
    expect(await fechado(pedidoId)).toBeNull();
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    expect(await fechado(pedidoId)).toBe("fechado");
  });

  it("Entregue antes e Pago depois também fecha", async () => {
    const { pedidoId, rodadaId } = await pedidoEnviado([[1000, 1]]);
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    expect(await fechado(pedidoId)).toBeNull();
    await receberPagamento(db, caixa, { pedidoId, forma: "debito", valorCentavos: 1000, bandeira: "Elo", comprovante: "9876", chave: ch() });
    expect(await fechado(pedidoId)).toBe("fechado");
  });

  it("recusa: mais do que falta, dinheiro a menos, cartão sem comprovante, atendente, caixa fechado", async () => {
    const { pedidoId } = await pedidoEnviado([[1000, 1]]);
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1001, chave: ch() }))).message).toMatch(/maior do que falta pagar \(R\$ 10,00\)/);
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 1000, recebidoCentavos: 900, chave: ch() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "debito", valorCentavos: 1000, bandeira: "Visa", chave: ch() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1000, recebidoCentavos: 1000, chave: ch() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(receberPagamento(db, atendente, { pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() }))).codigo).toBe("sem_permissao");
    const login = `conta.semcx.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sem caixa ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const semCaixa = await atorDoCargo(db, "caixa", login);
    expect((await erroDe(receberPagamento(db, semCaixa, { pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() }))).message).toMatch(/Abra o caixa/);
    // O banco também recusa pagamento na sessão de outra pessoa.
    await expect(
      sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por) VALUES (${pedidoId}, ${sessaoId}, 'pix', 1, ${ch()}, ${semCaixa.usuarioId})`.execute(db),
    ).rejects.toThrow(/Só o operador/);
  });

  it("toque duplo cobra uma vez; dois caixas quitando ao mesmo tempo: só um passa", async () => {
    const { pedidoId } = await pedidoEnviado([[2500, 1]]);
    const dados = { pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() };
    await Promise.all([receberPagamento(db, caixa, dados), receberPagamento(db, caixa, dados)]);
    expect((await calcularConta(db, pedidoId)).pagamentos).toHaveLength(1);
    const outro = (await novoCaixaAberto()).ator;
    const r = await Promise.allSettled([
      receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1500, chave: ch() }),
      receberPagamento(db, outro, { pedidoId, forma: "pix", valorCentavos: 1500, chave: ch() }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const c = await calcularConta(db, pedidoId);
    expect(c).toMatchObject({ pagoCentavos: 2500, saldoCentavos: 0, quitada: true });
    expect((await erroDe(receberPagamento(db, outro, { ...dados, chave: dados.chave }))).message).toMatch(/Chave já usada/);
  });

  it("conta paga não muda: lançar, enviar e pagar de novo são recusados", async () => {
    const { pedidoId } = await pedidoEnviado([[800, 1]]);
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 800, chave: ch() });
    const p = await salvarProduto(db, gerente, { nome: `Depois ${sufixo}`, categoriaId: cat, precoCentavos: 100, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    expect((await erroDe(lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 }))).message).toMatch(/já foi paga/);
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1, chave: ch() }))).message).toMatch(/já foi paga/);
  });

  it("para quitar, nada pode ficar marcado sem ir para a cozinha", async () => {
    const { pedidoId } = await pedidoEnviado([[1200, 1]]);
    const p = await salvarProduto(db, gerente, { nome: `Marcado ${sufixo}`, categoriaId: cat, precoCentavos: 300, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    // Parte pode; quitar, não.
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 200, chave: ch() });
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() }))).message).toMatch(/não foi para a cozinha/);
  });
});

describe("estorno e desconto", () => {
  it("estorno pede autorização, reabre a conta paga, tira o dinheiro da gaveta e não repete", async () => {
    const { pedidoId } = await pedidoEnviado([[3000, 1]]);
    const c = await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 3000, recebidoCentavos: 3000, chave: ch() });
    const pagamentoId = c.pagamentos[0]!.id;
    const antes = await dinheiroEsperado(db, sessaoId);
    expect((await erroDe(estornarPagamento(db, caixa, { pagamentoId, motivo: "Errado", autorizacao: { login: "atendente", senha: SENHA_DE_TESTE } }))).codigo).toBe("sem_permissao");
    expect((await erroDe(estornarPagamento(db, caixa, { pagamentoId, motivo: "Errado", autorizacao: { login: caixa.login, senha: SENHA_DE_TESTE } }))).message).toMatch(/outra pessoa/);
    const [a, b] = await Promise.all([
      estornarPagamento(db, caixa, { pagamentoId, motivo: "Cliente pagou no cartão", autorizacao: sup }),
      estornarPagamento(db, caixa, { pagamentoId, motivo: "Cliente pagou no cartão", autorizacao: sup }),
    ]);
    expect(a.saldoCentavos).toBe(3000);
    expect(b.quitada).toBe(false);
    expect((await dinheiroEsperado(db, sessaoId)) - antes).toBe(-3000);
    const ev = await sql<{ tipo: string }>`SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db);
    expect(ev.rows.map((x) => x.tipo)).toEqual(["quitada", "reaberta"]);
    // Pagar de novo, no cartão: quita outra vez.
    const d = await receberPagamento(db, caixa, { pedidoId, forma: "credito", valorCentavos: 3000, bandeira: "Mastercard", comprovante: "A1B2", chave: ch() });
    expect(d.quitada).toBe(true);
  });

  it("pedido fechado não estorna por aqui", async () => {
    const { pedidoId, rodadaId } = await pedidoEnviado([[500, 1]]);
    const c = await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 500, chave: ch() });
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    expect((await erroDe(estornarPagamento(db, caixa, { pagamentoId: c.pagamentos[0]!.id, motivo: "Teste", autorizacao: sup }))).message).toMatch(/já foi fechado/);
  });

  it("desconto em porcentagem, valor e cortesia, com serviço sobre o que sobra; um por conta", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([[2990, 1], [1500, 2]], { servico: 10 });
    let c = await calcularConta(db, pedidoId);
    // 5.990 + 10% de serviço (599) = 6.589.
    expect(c).toMatchObject({ itensCentavos: 5990, servicoCentavos: 599, totalCentavos: 6589 });
    c = await aplicarDesconto(db, caixa, { pedidoId, tipo: "porcento", porcento: 10, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
    // 10% de 5.990 = 599; sobra 5.391; serviço 539 (5.391 × 10% = 539,1); total 5.930.
    expect(c).toMatchObject({ desconto: { tipo: "porcento", centavos: 599, autorizadoPor: `Sup conta ${sufixo}` }, servicoCentavos: 539, totalCentavos: 5930 });
    c = await aplicarDesconto(db, caixa, { pedidoId, tipo: "cortesia", itens: [{ itemId: itemIds[1]!, quantidade: 1 }], motivo: "Demorou", autorizacao: sup, chave: ch() });
    expect(c).toMatchObject({ desconto: { tipo: "cortesia", centavos: 1500 }, totalCentavos: 4490 + 449 });
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId, tipo: "cortesia", itens: [{ itemId: itemIds[1]!, quantidade: 3 }], motivo: "X", autorizacao: sup, chave: ch() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId, tipo: "valor", valorCentavos: 5991, motivo: "Demais", autorizacao: sup, chave: ch() }))).message).toMatch(/maior do que a conta/);
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId, tipo: "valor", valorCentavos: 100, motivo: "Sem senha", autorizacao: { login: sup.login, senha: "errada-123" }, chave: ch() }))).codigo).toBe("sem_permissao");
    // Já pago mais do que o novo total: recusa.
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 4000, chave: ch() });
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId, tipo: "valor", valorCentavos: 3000, motivo: "Tarde", autorizacao: sup, chave: ch() }))).message).toMatch(/não pode ficar abaixo/);
    c = await aplicarDesconto(db, caixa, { pedidoId, tipo: "nenhum", motivo: "Tirou a cortesia", autorizacao: sup, chave: ch() });
    expect(c).toMatchObject({ desconto: null, totalCentavos: 6589, saldoCentavos: 2589 });
  });

  it("desconto com a chave gravada em outro pedido no mesmo instante: recusa (não responde como se tivesse aplicado)", async () => {
    const [a, b] = [await pedidoEnviado([[2000, 1]]), await pedidoEnviado([[2000, 1]])];
    const chave = ch();
    const desconto = (pedidoId: number) => aplicarDesconto(db, caixa, { pedidoId, tipo: "valor", valorCentavos: 500, motivo: "Casa", autorizacao: sup, chave });
    // O pedido B fica travado: o desconto dele passa pela primeira conferência da chave e espera; o do A grava com a mesma chave.
    let doB!: Promise<unknown>;
    await db.transaction().execute(async (trava) => {
      const pid = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid FROM pedido WHERE id = ${b.pedidoId} FOR UPDATE`.execute(trava)).rows[0]!.pid;
      doB = desconto(b.pedidoId).catch((e: unknown) => e);
      for (let i = 0; ; i++) {
        // Fora da transação da trava: dentro dela, o PostgreSQL repete a primeira leitura de pg_stat_activity.
        const espera = await sql`SELECT 1 FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`.execute(db);
        if (espera.rows.length) break;
        if (i > 400) throw new Error("o desconto do pedido B não chegou à trava");
        await new Promise((ok) => setTimeout(ok, 25));
      }
      expect((await desconto(a.pedidoId)).desconto).toMatchObject({ centavos: 500 });
    });
    const r = await doB;
    expect(r).toBeInstanceOf(ErroDeRegra);
    expect(r).toMatchObject({ codigo: "conflito", message: "Chave já usada." });
    expect((await calcularConta(db, b.pedidoId)).desconto).toBeNull();
    // O toque duplo do próprio pedido continua valendo uma vez só, sem erro.
    const outra = ch();
    const mesmo = { pedidoId: b.pedidoId, tipo: "valor", valorCentavos: 300, motivo: "Casa", autorizacao: sup, chave: outra };
    const dois = await Promise.all([aplicarDesconto(db, caixa, mesmo), aplicarDesconto(db, caixa, mesmo)]);
    expect(dois.map((x) => x.desconto?.centavos)).toEqual([300, 300]);
    expect((await sql`SELECT 1 FROM pedido_desconto WHERE pedido_id = ${b.pedidoId}`.execute(db)).rows).toHaveLength(1);
  });

  it("conta toda em cortesia: o caixa marca Pago sem receber", async () => {
    const { pedidoId, itemIds, rodadaId } = await pedidoEnviado([[700, 1]]);
    expect((await erroDe(quitarSemValor(db, caixa, { pedidoId }))).message).toMatch(/Ainda falta pagar R\$ 7,00/);
    await aplicarDesconto(db, caixa, { pedidoId, tipo: "cortesia", itens: [{ itemId: itemIds[0]!, quantidade: 1 }], motivo: "Aniversário", autorizacao: sup, chave: ch() });
    const c = await quitarSemValor(db, caixa, { pedidoId });
    expect(c).toMatchObject({ totalCentavos: 0, quitada: true });
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    expect(await fechado(pedidoId)).toBe("fechado");
  });
});

describe("travas da conta paga e casos de borda (revisão)", () => {
  const cancelar = (pedidoId: number, itemId: number, quantidade = 1) =>
    cancelarItemEnviado(db, gerente, { pedidoId, pedidoItemId: itemId, quantidade, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu", chave: ch() });

  it("cancelar item depois de pagamento parcial não deixa o total abaixo do pago", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([[1000, 1], [500, 1]]);
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1200, chave: ch() });
    expect((await erroDe(cancelar(pedidoId, itemIds[1]!))).message).toMatch(/estornar um pagamento antes/);
    const c = await calcularConta(db, pedidoId);
    expect(c).toMatchObject({ totalCentavos: 1500, saldoCentavos: 300 });
    // Cabe no pago: pode.
    const outro = await pedidoEnviado([[1000, 1], [500, 1]]);
    await receberPagamento(db, caixa, { pedidoId: outro.pedidoId, forma: "pix", valorCentavos: 900, chave: ch() });
    await cancelar(outro.pedidoId, outro.itemIds[1]!);
    expect((await calcularConta(db, outro.pedidoId)).saldoCentavos).toBe(100);
  });

  it("item sem, com um e com dois cancelamentos: a conta e o painel somam só os do item; o cancelado inteiro sai da conta", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([[1000, 3], [700, 4], [500, 6], [900, 2], [300, 1]]);
    const outro = await pedidoEnviado([[1100, 5]]);
    for (const [k, quantidade] of [[1, 1], [2, 1], [2, 2], [3, 1], [3, 1]] as const) await cancelar(pedidoId, itemIds[k]!, quantidade);
    await cancelar(outro.pedidoId, outro.itemIds[0]!, 2);
    const linhas = (c: Awaited<ReturnType<typeof calcularConta>>) => c.linhas.map((l) => [l.itemId, l.quantidade, l.unitarioCentavos, l.totalCentavos]);
    const certo = [
      [itemIds[0], 3, 1000, 3000],
      [itemIds[1], 3, 700, 2100],
      [itemIds[2], 3, 500, 1500],
      [itemIds[4], 1, 300, 300],
    ];
    const c = await calcularConta(db, pedidoId);
    expect(linhas(c)).toEqual(certo);
    expect(c).toMatchObject({ itensCentavos: 6900, totalCentavos: 6900 });
    const lote = await calcularContas(db, [outro.pedidoId, pedidoId]);
    expect(linhas(lote.get(pedidoId)!)).toEqual(certo);
    expect(linhas(lote.get(outro.pedidoId)!)).toEqual([[outro.itemIds[0], 3, 1100, 3300]]);
    expect((await painelDeContas(db, caixa)).filter((x) => [pedidoId, outro.pedidoId].includes(x.pedidoId)).map((x) => [x.pedidoId, x.totalCentavos])).toEqual([[pedidoId, 6900], [outro.pedidoId, 3300]]);
  });

  it("cancelar ao mesmo tempo que recebe: o saldo nunca fica negativo", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([[1000, 1], [500, 1]]);
    await Promise.allSettled([cancelar(pedidoId, itemIds[1]!), receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1500, chave: ch() })]);
    const c = await calcularConta(db, pedidoId);
    expect(c.saldoCentavos).toBeGreaterThanOrEqual(0);
    expect(c.pagoCentavos).toBeLessThanOrEqual(c.totalCentavos);
  });

  it("desconto ou estorno ao mesmo tempo que recebe: a conta fecha certo", async () => {
    const a = await pedidoEnviado([[2000, 1]]);
    await Promise.allSettled([
      aplicarDesconto(db, caixa, { pedidoId: a.pedidoId, tipo: "valor", valorCentavos: 500, motivo: "Casa", autorizacao: sup, chave: ch() }),
      receberPagamento(db, caixa, { pedidoId: a.pedidoId, forma: "pix", valorCentavos: 2000, chave: ch() }),
    ]);
    let c = await calcularConta(db, a.pedidoId);
    expect(c.saldoCentavos).toBeGreaterThanOrEqual(0);
    expect(c.quitada).toBe(c.saldoCentavos === 0);
    const b = await pedidoEnviado([[3000, 1]]);
    const pg = await receberPagamento(db, caixa, { pedidoId: b.pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() });
    await Promise.allSettled([
      estornarPagamento(db, caixa, { pagamentoId: pg.pagamentos[0]!.id, motivo: "Errado", autorizacao: sup }),
      receberPagamento(db, caixa, { pedidoId: b.pedidoId, forma: "pix", valorCentavos: 2000, chave: ch() }),
    ]);
    c = await calcularConta(db, b.pedidoId);
    expect(c.pagoCentavos + c.saldoCentavos).toBe(3000);
    expect(c.saldoCentavos).toBeGreaterThanOrEqual(0);
  });

  it("tudo cancelado depois de enviado: Marcar Pago (conta zerada) fecha o pedido", async () => {
    const { pedidoId, itemIds } = await pedidoEnviado([[800, 1]]);
    await cancelar(pedidoId, itemIds[0]!);
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1, chave: ch() }))).message).toMatch(/conta zerada|maior do que falta/);
    await quitarSemValor(db, caixa, { pedidoId });
    expect(await fechado(pedidoId)).toBe("fechado");
  });

  it("conta zerada por desconto depois de pagar parte grava o total certo", async () => {
    const { pedidoId } = await pedidoEnviado([[1000, 1]]);
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 600, chave: ch() });
    await aplicarDesconto(db, caixa, { pedidoId, tipo: "valor", valorCentavos: 400, motivo: "Casa", autorizacao: sup, chave: ch() });
    await quitarSemValor(db, caixa, { pedidoId });
    const ev = await sql<{ total: number }>`SELECT total_centavos AS total FROM pedido_conta_evento WHERE pedido_id = ${pedidoId}`.execute(db);
    expect(ev.rows.map((x) => x.total)).toEqual([600]);
  });

  it("meio centavo arredonda para cima: 10% de R$ 59,95 é R$ 6,00", async () => {
    const { pedidoId } = await pedidoEnviado([[5995, 1]]);
    const c = await aplicarDesconto(db, caixa, { pedidoId, tipo: "porcento", porcento: 10, motivo: "Casa", autorizacao: sup, chave: ch() });
    expect(c).toMatchObject({ desconto: { centavos: 600 }, totalCentavos: 5395 });
  });

  it("estorno em dinheiro maior do que a gaveta de quem estorna é recusado", async () => {
    const { pedidoId } = await pedidoEnviado([[50000, 1]]);
    const c = await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 50000, recebidoCentavos: 50000, chave: ch() });
    const outro = await novoCaixaAberto();
    expect((await erroDe(estornarPagamento(db, outro.ator, { pagamentoId: c.pagamentos[0]!.id, motivo: "Teste", autorizacao: sup }))).message).toMatch(/Não há dinheiro suficiente/);
  });

  it("depois de pago: alterar item é recusado e os celulares do QR saem da mesa", async () => {
    const supervisor = await atorDoCargo(db, "supervisor", sup.login);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
      SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = 'm4' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
    const codigo = (await gerarQrDaMesa(db, supervisor, { mesa: "m4" })).codigo;
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m4" });
    const { segredo } = await entrarNaMesa(db, codigo, { nome: "Ana" });
    const p = await salvarProduto(db, gerente, { nome: `Mesa ${sufixo}`, categoriaId: cat, precoCentavos: 900, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    await verMesaPublica(db, codigo, segredo);
    const c = await calcularConta(db, pedidoId);
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: c.saldoCentavos, chave: ch() });
    expect((await erroDe(cancelar(pedidoId, itemId))).message).toMatch(/já foi paga/);
    expect(await verMesaPublica(db, codigo, segredo)).toMatchObject({ aberta: false, eu: null, naCozinha: [] });
    expect((await erroDe(entrarNaMesa(db, codigo, { nome: "Beto" }))).message).toMatch(/já foi paga/);
  });
});

describe("painel de contas", () => {
  it("conta pedida e entregue aguardando pagamento vêm primeiro; pago aguardando entrega por último", async () => {
    const emAtendimento = await pedidoEnviado([[100, 1]]);
    const pedida = await pedidoEnviado([[200, 1]]);
    await pedirConta(db, atendente, { pedidoId: pedida.pedidoId });
    await pedirConta(db, atendente, { pedidoId: pedida.pedidoId });
    const entregue = await pedidoEnviado([[300, 1]]);
    await marcarRodadaEntregue(db, atendente, { pedidoId: entregue.pedidoId, rodadaId: entregue.rodadaId });
    const pago = await pedidoEnviado([[400, 1]]);
    await receberPagamento(db, caixa, { pedidoId: pago.pedidoId, forma: "pix", valorCentavos: 400, chave: ch() });
    const painel = (await painelDeContas(db, caixa)).filter((x) => [emAtendimento, pedida, entregue, pago].some((p) => p.pedidoId === x.pedidoId));
    const sit = Object.fromEntries(painel.map((x) => [x.pedidoId, x.situacao]));
    expect(sit).toEqual({
      [emAtendimento.pedidoId]: "em_atendimento",
      [pedida.pedidoId]: "conta_pedida",
      [entregue.pedidoId]: "aguardando_pagamento",
      [pago.pedidoId]: "pago_aguardando_entrega",
    });
    const ordem = painel.map((x) => x.situacao);
    expect(ordem.indexOf("em_atendimento")).toBeGreaterThan(Math.max(ordem.indexOf("conta_pedida"), ordem.indexOf("aguardando_pagamento")));
    expect(ordem.at(-1)).toBe("pago_aguardando_entrega");
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM pedido_conta_pedida WHERE pedido_id = ${pedida.pedidoId}`.execute(db)).rows[0]!.n).toBe("1");
    expect((await erroDe(painelDeContas(db, atendente))).codigo).toBe("sem_permissao");
  });

  it("nada se apaga", async () => {
    for (const t of ["pedido_pagamento", "pedido_pagamento_estorno", "pedido_desconto", "pedido_conta_evento", "pedido_conta_pedida"]) {
      await expect(sql`DELETE FROM ${sql.table(t)}`.execute(db)).rejects.toThrow();
      await expect(sql`UPDATE ${sql.table(t)} SET em = now()`.execute(db)).rejects.toThrow();
      await expect(sql`TRUNCATE ${sql.table(t)} CASCADE`.execute(db)).rejects.toThrow();
    }
  });
});
