/**
 * Financeiro básico (E21 parte 1; RC-15 critérios 2, 3 e 5; RC-13 §3a; decisão 0044), contra PostgreSQL real:
 * o fechamento conferido entra no financeiro sem digitação, uma vez só (evento repetido, reprocessado, dois workers em
 * conexões separadas); as linhas por dia, forma, bandeira e canal; a soma bate com os fechamentos; fechamento não
 * conferido não entra (o banco também recusa); compensação em vez de apagar; todo número abre a origem; permissões;
 * contas a receber dos funcionários com o mesmo saldo da E17, o fechamento do mês, o desligado e o aviso.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  ProvedorPixSimulado,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  avisarContasDosFuncionarios,
  caixaDeAvisos,
  centralDeAlertas,
  consultarAuditoria,
  criarAlerta,
  contasAReceberDosFuncionarios,
  conferirFechamento,
  criarTerminal,
  cpfFicticio, criarUsuario,
  desligarUsuario,
  enviarRodada,
  estornarPagamento,
  estornarQuitacao,
  extratoDoFuncionario,
  extratoParaOFinanceiro,
  faturamentoDoPeriodo,
  fecharCaixa,
  gerarCobrancaPix,
  lancarFechamento,
  lancarFechamentosConferidos,
  lancarItem,
  lancarOrigem,
  linhasDoFechamento,
  meuExtrato,
  mudarAvisoDaConta,
  origemDoFaturamento,
  quitacoesDoMeuCaixa,
  quitarContaDoFuncionario,
  receberPagamento,
  relatorioDeConsumo,
  relatorioDoFechamento,
  saldoDoFuncionario,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  simularPagamentoPix,
  situacaoDoCaixa,
  verAvisoDaConta,
  type Ator,
  type LinhaDoLancamento,
} from "../src/index";
import { atorDoCargo, recontarEnvelopesDoCaixa, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let db2: Banco;
let gerente: Ator;
/** Sócio gerente: só os sócios mudam o valor do aviso da conta do funcionário (decisão 0044). */
let socio: Ator;
let atendente: Ator;
let financeiro: Ator;
let cat: number;
let tipo: number;
let hoje: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-fin-${sufixo}-${++n}`;
const env = () => `F${Date.now().toString(36)}${++n}`.slice(-20);
const sup = { login: `fin.sup.${sufixo}`, senha: SENHA_DE_TESTE };
const ana = { login: `fin.ana.${sufixo}`, senha: SENHA_DE_TESTE };
let anaId: number;
/** Pedidos criados aqui: encerrados no fim, para não pesar nos outros arquivos (a produção lê os abertos em lotes de 200). */
const criados: number[] = [];

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Caixa novo com o caixa aberto num terminal novo (fundo de R$ 100,00). */
async function caixaAberto(): Promise<{ ator: Ator; sessaoId: number }> {
  const login = `fin.cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa fin ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Fin ${sufixo} ${n}` })).id;
  const s = await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: s.sessao!.id };
}

async function pedidoEnviado(preco: number, tipoPedido: "balcao" | "retirada" = "balcao"): Promise<number> {
  const pedidoId = (await abrirPedido(db, atendente, tipoPedido === "retirada" ? { tipo: "retirada", nome: "Cliente" } : { tipo: "balcao" })).pedidoId;
  const p = await salvarProduto(db, gerente, { nome: `Prod fin ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId: r.rodadaId });
  criados.push(pedidoId);
  return pedidoId;
}

/** Caixa que recebe um pedido em dinheiro e fecha certo: conferido pelo sistema. */
async function fechamentoSimples(valor: number): Promise<number> {
  const { ator, sessaoId } = await caixaAberto();
  const pedidoId = await pedidoEnviado(valor);
  await receberPagamento(db, ator, { pedidoId, forma: "pix", valorCentavos: valor, chave: ch() });
  await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
  return sessaoId;
}

const lancamentos = async (sessaoId: number) =>
  (
    await sql<{ versao: number; natureza: string }>`SELECT versao, natureza FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND origem_id = ${String(sessaoId)} ORDER BY versao`.execute(db)
  ).rows;

/** As linhas lançadas de um fechamento, somadas por chave (todas as versões). */
async function lancado(sessaoId: number): Promise<LinhaDoLancamento[]> {
  const r = await sql<{ competencia: string; tipo: string; forma: string; bandeira: string | null; canal: string | null; quantidade: string; valor: string }>`
    SELECT to_char(l.competencia, 'YYYY-MM-DD') AS competencia, l.tipo, l.forma, l.bandeira, l.canal, sum(l.quantidade)::text AS quantidade, sum(l.valor_centavos)::text AS valor
    FROM fin_lancamento f JOIN fin_lancamento_linha l ON l.lancamento_id = f.id
    WHERE f.origem_tipo = 'caixa_fechamento' AND f.origem_id = ${String(sessaoId)}
    GROUP BY 1, 2, 3, 4, 5 HAVING sum(l.quantidade) <> 0 OR sum(l.valor_centavos) <> 0 ORDER BY 1, 2, 3, 4, 5`.execute(db);
  return r.rows.map((x) => ({ competencia: x.competencia, tipo: x.tipo, forma: x.forma, bandeira: x.bandeira, canal: x.canal, quantidade: Number(x.quantidade), valorCentavos: Number(x.valor) }) as LinhaDoLancamento);
}

beforeAll(async () => {
  db = bancoDeTeste();
  db2 = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente");
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  financeiro = await atorDoCargo(db, "financeiro");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup fin ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  anaId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Ana fin ${sufixo}`, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  cat = (await salvarCategoria(db, gerente, { nome: `Fin ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fin ${sufixo}`, area: "cozinha" })).id;
  hoje = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
});
afterAll(async () => {
  // Não polui os outros arquivos (o banco de teste é o mesmo; como o Pix faz): os pedidos daqui são encerrados e os
  // caixas que ficaram abertos, fechados.
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-fin-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
    WHERE s.fechada_em IS NULL AND u.login LIKE ${`fin.cx.${sufixo}.%`}`.execute(db);
  await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login LIKE ${`fin.cx.${sufixo}.%`}`.execute(db);
  await db2.destroy();
  await db.destroy();
});

describe("o fechamento conferido entra no financeiro sozinho", () => {
  let sessaoId: number;

  it("linhas por dia, tipo, forma, bandeira e canal; a mesma conta do relatório do fechamento", async () => {
    const cx = await caixaAberto();
    sessaoId = cx.sessaoId;
    const p1 = await pedidoEnviado(3000);
    await receberPagamento(db, cx.ator, { pedidoId: p1, forma: "dinheiro", valorCentavos: 3000, recebidoCentavos: 5000, chave: ch() });
    const p2 = await pedidoEnviado(4000, "retirada");
    await receberPagamento(db, cx.ator, { pedidoId: p2, forma: "credito", valorCentavos: 4000, bandeira: "Visa", comprovante: "1111", chave: ch() });
    const p3 = await pedidoEnviado(2500);
    await receberPagamento(db, cx.ator, { pedidoId: p3, forma: "credito", valorCentavos: 2500, bandeira: "Mastercard", comprovante: "2222", chave: ch() });
    const p4 = await pedidoEnviado(1500);
    await receberPagamento(db, cx.ator, { pedidoId: p4, forma: "debito", valorCentavos: 1500, bandeira: "Elo", comprovante: "3333", chave: ch() });
    const p5 = await pedidoEnviado(1200);
    const pix = await receberPagamento(db, cx.ator, { pedidoId: p5, forma: "pix", valorCentavos: 1200, chave: ch() });
    const p6 = await pedidoEnviado(1000);
    await receberPagamento(db, cx.ator, { pedidoId: p6, forma: "conta_funcionario", valorCentavos: 1000, funcionario: ana, chave: ch() });
    await quitarContaDoFuncionario(db, cx.ator, { funcionarioId: anaId, forma: "dinheiro", valorCentavos: 400, recebidoCentavos: 400, chave: ch() });
    await estornarPagamento(db, cx.ator, { pagamentoId: pix.pagamentos[0]!.id, motivo: "Pix lançado errado", autorizacao: sup });
    // Esperado: 100 + 30 + 4 = 134,00. Contado 135,00: sobra de R$ 1,00, dentro da tolerância (confere sozinho).
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, cx.ator, { contado: { "10000": 1, "2000": 1, "1000": 1, "500": 1 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
    expect((await relatorioDoFechamento(db, gerente, { sessaoId })).situacao).toBe("conferido");

    // O worker lança (sem digitação).
    expect((await lancamentos(sessaoId)).length).toBe(0);
    await lancarFechamentosConferidos(db);
    expect(await lancamentos(sessaoId)).toEqual([{ versao: 1, natureza: "original" }]);
    const l = (competencia: string, tipoL: string, forma: string, bandeira: string | null, canal: string | null, quantidade: number, valorCentavos: number) => ({ competencia, tipo: tipoL, forma, bandeira, canal, quantidade, valorCentavos });
    expect(await lancado(sessaoId)).toEqual([
      l(hoje, "diferenca_caixa", "dinheiro", null, null, 1, 100),
      l(hoje, "estorno_venda", "pix", null, "balcao", 1, -1200),
      l(hoje, "quitacao_funcionario", "dinheiro", null, null, 1, 400),
      l(hoje, "venda", "conta_funcionario", null, "balcao", 1, 1000),
      l(hoje, "venda", "credito", "Mastercard", "balcao", 1, 2500),
      l(hoje, "venda", "credito", "Visa", "retirada", 1, 4000),
      l(hoje, "venda", "debito", "Elo", "balcao", 1, 1500),
      l(hoje, "venda", "dinheiro", null, "balcao", 1, 3000),
      l(hoje, "venda", "pix", null, "balcao", 1, 1200),
    ]);

    // A soma bate com o relatório do fechamento (RC-15 critério 3).
    const r = await relatorioDoFechamento(db, gerente, { sessaoId });
    // Depois da recontagem (decisão 0069), nenhum número do relatório vem escondido.
    expect(r.numerosEscondidos).toBe(false);
    const soma = (xs: { centavos: number | null }[]) => xs.reduce((t, x) => t + x.centavos!, 0);
    const f = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    const meu = f.fechamentos.find((x) => x.sessaoId === sessaoId)!;
    expect(meu).toMatchObject({ faturamentoCentavos: soma(r.recebido) - soma(r.estornos), diferencaCentavos: r.diferencaCentavos, conferidoPeloGerente: false, compensacoes: 0 });
    const conta = r.recebido.filter((x) => x.forma === "conta_funcionario");
    expect(meu.totalCentavos).toBe(soma(r.recebido) - soma(conta) - soma(r.estornos) + soma(r.quitacoes) - soma(r.estornosDeQuitacao) + r.diferencaCentavos!);
    expect(meu.totalCentavos).toBe(11500);
    // "Dinheiro contado": o dinheiro registrado mais a diferença é o que o caixa contou menos o fundo.
    const dinheiro = await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "recebido", forma: "dinheiro", sessaoId });
    expect(dinheiro.totalCentavos).toBe(r.contadoCentavos! - r.fundoCentavos!);
  });

  it("evento repetido 2 e 10 vezes, reprocessado e ao mesmo tempo: um lançamento só", async () => {
    for (let i = 0; i < 2; i++) expect((await lancarFechamento(db, sessaoId)).criado).toBe(false);
    await Promise.all(Array.from({ length: 10 }, () => lancarFechamento(db, sessaoId)));
    for (let i = 0; i < 10; i++) await lancarFechamentosConferidos(db);
    expect(await lancamentos(sessaoId)).toEqual([{ versao: 1, natureza: "original" }]);
    // O evento da outbox não se repete (chave única) e o consumidor marcou como tratado uma vez.
    const ev = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_evento WHERE tipo = 'caixa.fechamento_conferido' AND agregado_id = ${String(sessaoId)}`.execute(db)).rows[0]!.n;
    expect(ev).toBe(1);
  });

  it("dois workers ao mesmo tempo, em conexões separadas: um lançamento por fechamento", async () => {
    const ids = [await fechamentoSimples(1100), await fechamentoSimples(2200), await fechamentoSimples(3300)];
    const [a, b] = await Promise.all([lancarFechamentosConferidos(db), lancarFechamentosConferidos(db2)]);
    expect(a.falhas + b.falhas).toBe(0);
    for (const id of ids) {
      expect(await lancamentos(id)).toEqual([{ versao: 1, natureza: "original" }]);
      expect((await lancado(id)).filter((x) => x.tipo === "venda").map((x) => x.forma)).toEqual(["pix"]);
    }
    // E o mesmo fechamento lançado pelas duas conexões ao mesmo tempo, sem o worker.
    const outro = await fechamentoSimples(4400);
    const r = await Promise.all([lancarFechamento(db, outro), lancarFechamento(db2, outro), lancarFechamento(db, outro), lancarFechamento(db2, outro)]);
    expect(r.filter((x) => x.criado).length).toBe(1);
    expect(await lancamentos(outro)).toEqual([{ versao: 1, natureza: "original" }]);
  });

  it("compensação em vez de apagar: a origem muda, entra só a diferença; voltar entra de novo; nada muda nem se apaga", async () => {
    const original = await linhasDoFechamento(db, sessaoId);
    const unidadeId = (await sql<{ u: number }>`SELECT unidade_id AS u FROM caixa_sessao WHERE id = ${sessaoId}`.execute(db)).rows[0]!.u;
    const extra: LinhaDoLancamento = { competencia: hoje, tipo: "venda", forma: "pix", bandeira: null, canal: "balcao", quantidade: 1, valorCentavos: 999 };
    const v2 = await lancarOrigem(db, { unidadeId, origemTipo: "caixa_fechamento", origemId: String(sessaoId), linhas: [...original, extra], motivo: "Correção de teste" });
    expect(v2).toMatchObject({ versao: 2, criado: true });
    const linhasV2 = (await sql<{ tipo: string; valor: string }>`SELECT l.tipo, l.valor_centavos::text AS valor FROM fin_lancamento_linha l WHERE l.lancamento_id = ${v2.lancamentoId}`.execute(db)).rows;
    expect(linhasV2).toEqual([{ tipo: "venda", valor: "999" }]);
    // O fechamento continua o mesmo: reprocessar devolve a diferença (versão 3, negativa) e a soma volta à origem.
    expect(await lancarFechamento(db, sessaoId)).toMatchObject({ versao: 3, criado: true });
    expect(await lancamentos(sessaoId)).toEqual([
      { versao: 1, natureza: "original" },
      { versao: 2, natureza: "compensacao" },
      { versao: 3, natureza: "compensacao" },
    ]);
    expect(await lancado(sessaoId)).toEqual(original);
    expect((await lancarFechamento(db, sessaoId)).criado).toBe(false);
    const f = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    expect(f.fechamentos.find((x) => x.sessaoId === sessaoId)).toMatchObject({ totalCentavos: 11500, compensacoes: 2 });
    // Nada se apaga nem muda; versão fora de ordem é recusada pelo banco.
    await expect(sql`UPDATE fin_lancamento SET motivo = 'x' WHERE origem_id = ${String(sessaoId)}`.execute(db)).rejects.toThrow();
    await expect(sql`DELETE FROM fin_lancamento_linha WHERE lancamento_id = ${v2.lancamentoId}`.execute(db)).rejects.toThrow();
    await expect(sql`TRUNCATE fin_lancamento_linha`.execute(db)).rejects.toThrow();
    await expect(
      sql`INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza, motivo) VALUES (${unidadeId}, 'caixa_fechamento', ${String(sessaoId)}, 9, 'compensacao', 'Fora de ordem')`.execute(db),
    ).rejects.toThrow(/fora de ordem/);
  });
});

describe("casos do caixa que entram no lançamento", () => {
  const l = (competencia: string, tipoL: string, forma: string, bandeira: string | null, canal: string | null, quantidade: number, valorCentavos: number) => ({ competencia, tipo: tipoL, forma, bandeira, canal, quantidade, valorCentavos });

  it("Pix confirmado pelo banco (autor = o provedor, no caixa da cobrança) entra como forma Pix", async () => {
    const provedor = new ProvedorPixSimulado(db, { segredo: "segredo-ficticio-so-para-o-teste-do-financeiro", env: { NODE_ENV: "test" } });
    const { ator, sessaoId } = await caixaAberto();
    const pedidoId = await pedidoEnviado(2750);
    const c = await gerarCobrancaPix(db, ator, { pedidoId, chave: ch() }, provedor);
    await simularPagamentoPix(db, ator, { id: c.id }, provedor);
    const pg = (await sql<{ por: number | null; forma: string; sessao_id: number }>`SELECT por, forma, sessao_id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows;
    expect(pg).toEqual([{ por: null, forma: "pix", sessao_id: sessaoId }]);
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
    await lancarFechamentosConferidos(db);
    expect(await lancado(sessaoId)).toEqual([l(hoje, "venda", "pix", null, "balcao", 1, 2750)]);
    const o = await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "faturamento", forma: "pix", sessaoId });
    expect(o.itens.map((i) => [i.pedidoId, i.valorCentavos])).toEqual([[pedidoId, 2750]]);
  });

  it("estorno feito em outro caixa, estorno de quitação, estorno na conta do funcionário e pagamento misto", async () => {
    // Caixa A recebe um Pix e fecha; o lançamento dele não muda depois.
    const a = await caixaAberto();
    const pa = await pedidoEnviado(1100);
    const pix = await receberPagamento(db, a.ator, { pedidoId: pa, forma: "pix", valorCentavos: 1100, chave: ch() });
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, a.ator, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
    await lancarFechamento(db, a.sessaoId);
    const deA = await lancado(a.sessaoId);
    expect(deA).toEqual([l(hoje, "venda", "pix", null, "balcao", 1, 1100)]);

    // Caixa B: pagamento misto, compra na conta estornada, quitação estornada e o estorno do Pix do caixa A.
    const b = await caixaAberto();
    const misto = await pedidoEnviado(5000);
    await receberPagamento(db, b.ator, { pedidoId: misto, forma: "dinheiro", valorCentavos: 2000, recebidoCentavos: 2000, chave: ch() });
    await receberPagamento(db, b.ator, { pedidoId: misto, forma: "credito", valorCentavos: 3000, bandeira: "Visa", comprovante: "5151", chave: ch() });
    const pc = await pedidoEnviado(1500);
    const conta = await receberPagamento(db, b.ator, { pedidoId: pc, forma: "conta_funcionario", valorCentavos: 1500, funcionario: ana, chave: ch() });
    await estornarPagamento(db, b.ator, { pagamentoId: conta.pagamentos.find((x) => x.forma === "conta_funcionario")!.id, motivo: "Lançado na conta errada", autorizacao: sup });
    await quitarContaDoFuncionario(db, b.ator, { funcionarioId: anaId, forma: "dinheiro", valorCentavos: 300, recebidoCentavos: 300, chave: ch() });
    const q = (await quitacoesDoMeuCaixa(db, b.ator)).find((x) => !x.estornada)!;
    await estornarQuitacao(db, b.ator, { quitacaoId: q.id, motivo: "Valor digitado errado", autorizacao: sup });
    await estornarPagamento(db, b.ator, { pagamentoId: pix.pagamentos[0]!.id, motivo: "Pix devolvido ao cliente", autorizacao: sup });
    // Esperado: 100 + 20 + 3 - 3 = 120,00.
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, b.ator, { contado: { "10000": 1, "2000": 1 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
    await lancarFechamento(db, b.sessaoId);
    expect(await lancado(b.sessaoId)).toEqual([
      l(hoje, "estorno_quitacao", "dinheiro", null, null, 1, -300),
      l(hoje, "estorno_venda", "conta_funcionario", null, "balcao", 1, -1500),
      l(hoje, "estorno_venda", "pix", null, "balcao", 1, -1100),
      l(hoje, "quitacao_funcionario", "dinheiro", null, null, 1, 300),
      l(hoje, "venda", "conta_funcionario", null, "balcao", 1, 1500),
      l(hoje, "venda", "credito", "Visa", "balcao", 1, 3000),
      l(hoje, "venda", "dinheiro", null, "balcao", 1, 2000),
    ]);
    // O estorno ficou no caixa em que foi feito (B); o lançamento de A não mudou e não ganha compensação.
    expect(await lancado(a.sessaoId)).toEqual(deA);
    expect((await lancarFechamento(db, a.sessaoId)).criado).toBe(false);
    const f = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    expect(f.fechamentos.find((x) => x.sessaoId === b.sessaoId)).toMatchObject({ faturamentoCentavos: 3900, totalCentavos: 3900, diferencaCentavos: 0 });
    // O pagamento misto abre os dois pagamentos do mesmo pedido.
    const o = await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "faturamento", sessaoId: b.sessaoId });
    expect(o.itens.filter((i) => i.pedidoId === misto).map((i) => [i.forma, i.valorCentavos]).sort()).toEqual([["credito", 3000], ["dinheiro", 2000]]);
    expect(o.totalCentavos).toBe(3900);
    // Relatório do fechamento: o gerente (não sócio) confere o caixa, mas não vê de quem era a quitação estornada.
    expect((await relatorioDoFechamento(db, gerente, { sessaoId: b.sessaoId })).estornosDeQuitacao.map((x) => [x.funcionario, x.centavos])).toEqual([["Funcionário", 300]]);
    expect((await relatorioDoFechamento(db, socio, { sessaoId: b.sessaoId })).estornosDeQuitacao.map((x) => x.funcionario)).toEqual([`Ana fin ${sufixo}`]);
  });

  it("fechamento que passa da meia-noite: cada pagamento no dia em que entrou; a diferença no dia do fechamento", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const ontem = (await sql<{ d: string }>`SELECT to_char(${hoje}::date - 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    // Simulado pelo banco de teste: um pagamento às 23h50 de ontem (hora da loja) no caixa aberto; o resto, hoje.
    const antigo = await pedidoEnviado(800);
    await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, em)
      VALUES (${antigo}, ${sessaoId}, 'pix', 800, ${ch()}, ${ator.usuarioId}, (${ontem}::date + time '23:50') AT TIME ZONE 'America/Sao_Paulo')`.execute(db);
    const novo = await pedidoEnviado(900);
    await receberPagamento(db, ator, { pedidoId: novo, forma: "pix", valorCentavos: 900, chave: ch() });
    // Sobra de R$ 1,00 (dentro da tolerância). O pedido de ontem ficou pela metade para o caixa: vai com a pendência.
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, ator, { contado: { "5000": 2, "100": 1 }, deixado: {}, envelope: env(), pendencia: "Teste da virada do dia", chave: ch() })).sessaoId);
    await lancarFechamento(db, sessaoId);
    expect(await lancado(sessaoId)).toEqual([
      l(ontem, "venda", "pix", null, "balcao", 1, 800),
      l(hoje, "diferenca_caixa", "dinheiro", null, null, 1, 100),
      l(hoje, "venda", "pix", null, "balcao", 1, 900),
    ]);
    const deOntem = await faturamentoDoPeriodo(db, financeiro, { de: ontem, ate: ontem });
    expect(deOntem.fechamentos.find((x) => x.sessaoId === sessaoId)).toMatchObject({ faturamentoCentavos: 800, diferencaCentavos: 0 });
    const deHoje = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    expect(deHoje.fechamentos.find((x) => x.sessaoId === sessaoId)).toMatchObject({ faturamentoCentavos: 900, diferencaCentavos: 100 });
    expect((await origemDoFaturamento(db, financeiro, { de: ontem, ate: hoje, grupo: "recebido", sessaoId })).totalCentavos).toBe(1800);
    // Cada dia traz só o que é dele: o mesmo caixa entra nos dois dias, com itens diferentes. (Com o caixa escolhido: a
    // lista do dia inteiro corta em 500 itens, e a suíte divide o banco.)
    const doCaixa = async (de: string, ate: string, grupo = "recebido", dia?: string) => {
      const o = await origemDoFaturamento(db, financeiro, { de, ate, grupo, sessaoId, ...(dia ? { dia } : {}) });
      return o.itens.map((i) => [i.competencia, i.tipo, i.pedidoId, i.valorCentavos]);
    };
    const doOntem = [ontem, "venda", antigo, 800];
    const doHoje = [[hoje, "venda", novo, 900], [hoje, "diferenca_caixa", null, 100]];
    expect(await doCaixa(ontem, ontem)).toEqual([doOntem]);
    expect(await doCaixa(hoje, hoje)).toEqual(doHoje);
    expect(await doCaixa(ontem, hoje)).toEqual([doOntem, ...doHoje]);
    expect(await doCaixa(ontem, hoje, "recebido", ontem)).toEqual([doOntem]);
    expect(await doCaixa(ontem, hoje, "diferenca")).toEqual([doHoje[1]]);
    const anteontem = (await sql<{ d: string }>`SELECT to_char(${hoje}::date - 2, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    expect(await doCaixa(anteontem, anteontem)).toEqual([]);
    // Um caixa de um dia só, no meio de um período que começa antes e termina depois: entra inteiro.
    const { ator: ator2, sessaoId: umDia } = await caixaAberto();
    const p = await pedidoEnviado(700);
    await receberPagamento(db, ator2, { pedidoId: p, forma: "pix", valorCentavos: 700, chave: ch() });
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, ator2, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
    await lancarFechamento(db, umDia);
    const [diaDele, antes, depois] = (
      await sql<{ d: string }>`SELECT to_char(d + x, 'YYYY-MM-DD') AS d FROM (SELECT (em AT TIME ZONE 'America/Sao_Paulo')::date AS d FROM pedido_pagamento WHERE pedido_id = ${p}) q, unnest(ARRAY[0, -1, 1]) WITH ORDINALITY u(x, n) ORDER BY n`.execute(db)
    ).rows.map((x) => x.d) as [string, string, string];
    const doUmDia = async (de: string, ate: string) =>
      (await origemDoFaturamento(db, financeiro, { de, ate, grupo: "recebido", sessaoId: umDia })).itens.map((i) => [i.competencia, i.tipo, i.pedidoId, i.valorCentavos]);
    for (const [de, ate] of [[antes, depois], [antes, diaDele], [diaDele, depois], [diaDele, diaDele]] as const) expect(await doUmDia(de, ate), `${de} a ${ate}`).toEqual([[diaDele, "venda", p, 700]]);
    for (const dia of [antes, depois]) expect(await doUmDia(dia, dia), dia).toEqual([]);
  });
});

describe("fechamento não conferido", () => {
  it("não entra (o código e o banco recusam); a tela mostra 'esperando conferência'; depois de conferido, entra", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const p = await pedidoEnviado(5000);
    await receberPagamento(db, ator, { pedidoId: p, forma: "debito", valorCentavos: 5000, bandeira: "Visa", comprovante: "4444", chave: ch() });
    // Falta R$ 20,00 no dinheiro: espera o gerente.
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, ator, { contado: { "5000": 1, "1000": 3 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
    expect((await erroDe(lancarFechamento(db, sessaoId))).codigo).toBe("conflito");
    await lancarFechamentosConferidos(db);
    expect(await lancamentos(sessaoId)).toEqual([]);
    const unidadeId = (await sql<{ u: number }>`SELECT unidade_id AS u FROM caixa_sessao WHERE id = ${sessaoId}`.execute(db)).rows[0]!.u;
    await expect(
      sql`INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza) VALUES (${unidadeId}, 'caixa_fechamento', ${String(sessaoId)}, 1, 'original')`.execute(db),
    ).rejects.toThrow(/não foi conferido/);
    let f = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    expect(f.esperando.find((x) => x.sessaoId === sessaoId)).toMatchObject({ situacao: "para_conferir" });
    expect(f.fechamentos.some((x) => x.sessaoId === sessaoId)).toBe(false);
    expect((await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "recebido", sessaoId })).itens).toEqual([]);

    await conferirFechamento(db, gerente, { sessaoId, justificativa: "Troco dado a mais, visto na câmera" });
    f = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    expect(f.esperando.find((x) => x.sessaoId === sessaoId)).toMatchObject({ situacao: "lancando" });
    await lancarFechamentosConferidos(db);
    f = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    expect(f.esperando.some((x) => x.sessaoId === sessaoId)).toBe(false);
    expect(f.fechamentos.find((x) => x.sessaoId === sessaoId)).toMatchObject({ conferidoPeloGerente: true, faturamentoCentavos: 5000, diferencaCentavos: -2000, totalCentavos: 3000 });
  });
});

describe("o faturamento soma certo e cada número abre a origem", () => {
  it("totais = soma por dia = soma dos fechamentos; por forma e por canal = faturamento; a origem de cada número soma o número", async () => {
    await lancarFechamentosConferidos(db);
    const f = await faturamentoDoPeriodo(db, financeiro, { de: hoje, ate: hoje });
    const t = f.totais;
    expect(t.faturamentoCentavos).toBe(t.vendasCentavos + t.estornosCentavos);
    // A fatura das empresas (convênio, decisão 0047) também fica fora do recebido: o dinheiro vem quando a empresa paga.
    expect(t.recebidoCentavos).toBe(t.faturamentoCentavos - t.naContaCentavos - t.naFaturaCentavos + t.quitacoesCentavos + t.diferencaCentavos);
    const s = <T>(xs: T[], g: (x: T) => number) => xs.reduce((a, x) => a + g(x), 0);
    expect(s(f.porDia, (d) => d.recebidoCentavos)).toBe(t.recebidoCentavos);
    expect(s(f.porDia, (d) => d.faturamentoCentavos)).toBe(t.faturamentoCentavos);
    expect(s(f.fechamentos, (x) => x.totalCentavos)).toBe(t.recebidoCentavos);
    expect(s(f.porForma, (x) => x.centavos)).toBe(t.faturamentoCentavos);
    expect(s(f.porCanal, (x) => x.centavos)).toBe(t.faturamentoCentavos);
    expect(f.porForma.find((x) => x.forma === "conta_funcionario")?.centavos ?? 0).toBe(t.naContaCentavos);
    expect(f.porForma.find((x) => x.forma === "fatura_empresa")?.centavos ?? 0).toBe(t.naFaturaCentavos);
    // Cada número abre a origem, e a origem soma o número.
    for (const [grupo, valor] of [
      ["faturamento", t.faturamentoCentavos],
      ["conta", t.naContaCentavos],
      ["fatura", t.naFaturaCentavos],
      ["quitacoes", t.quitacoesCentavos],
      ["diferenca", t.diferencaCentavos],
      ["recebido", t.recebidoCentavos],
    ] as const)
      expect((await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo })).totalCentavos).toBe(valor);
    for (const x of f.porForma)
      expect((await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "faturamento", forma: x.forma, bandeira: x.bandeira ?? "" })).totalCentavos).toBe(x.centavos);
    for (const x of f.porCanal) expect((await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "faturamento", canal: x.canal })).totalCentavos).toBe(x.centavos);
    for (const x of f.fechamentos) expect((await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "recebido", sessaoId: x.sessaoId })).totalCentavos).toBe(x.totalCentavos);
    // A origem traz o pedido e o fechamento de cada item.
    const visa = await origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "faturamento", forma: "credito", bandeira: "Visa" });
    expect(visa.itens.every((i) => i.pedidoId !== null && i.sessaoId > 0 && i.terminal.length > 0)).toBe(true);
  });

  it("período inválido é recusado", async () => {
    for (const p of [{ de: "2026-02-30", ate: "2026-03-01" }, { de: "2019-12-31", ate: "2020-01-02" }, { de: "2026-12-02", ate: "2026-12-01" }, { de: "2024-01-01", ate: "2025-06-01" }, { de: hoje }, { de: hoje, ate: hoje, x: 1 }])
      expect((await erroDe(faturamentoDoPeriodo(db, financeiro, p))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoFaturamento(db, financeiro, { de: hoje, ate: hoje, grupo: "tudo" }))).codigo).toBe("dados_invalidos");
  });
});

describe("evento que dá erro", () => {
  it("volta depois de um tempo e, no 5º erro, o financeiro desiste daquele evento sem travar os outros", async () => {
    const falso = () => String(2_000_000_000 + Math.floor(Math.random() * 100_000_000));
    const novo = async () =>
      (await sql<{ id: string }>`INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados) VALUES ('caixa.fechamento_conferido', 'caixa_sessao', ${falso()}, '{}') RETURNING id::text AS id`.execute(db)).rows[0]!.id;
    const a = await novo();
    const b = await novo();
    // B já errou 4 vezes, há tempo (a espera passou): o próximo erro é o 5º.
    await sql`INSERT INTO outbox_falha (consumidor, evento_id, em, erro) SELECT 'financeiro', ${b}::bigint, now() - interval '1 hour', 'antigo' FROM generate_series(1, 4)`.execute(db);
    const valido = await fechamentoSimples(700);
    const r1 = await lancarFechamentosConferidos(db);
    expect(r1).toMatchObject({ falhas: 2, desistidos: 1 });
    // O fechamento de verdade entrou mesmo com os dois eventos com erro.
    expect(await lancamentos(valido)).toEqual([{ versao: 1, natureza: "original" }]);
    // Logo em seguida: A espera (2 s) e B foi deixado de lado.
    expect((await lancarFechamentosConferidos(db)).falhas).toBe(0);
    const t = async (id: string) => (await sql<{ resultado: string }>`SELECT resultado FROM outbox_tratado WHERE consumidor = 'financeiro' AND evento_id = ${id}::bigint`.execute(db)).rows;
    expect(await t(b)).toEqual([{ resultado: "falhou" }]);
    expect(await t(a)).toEqual([]);
  });
});

describe("permissões (RC-15 critério 5; decisão 0041)", () => {
  it("financeiro, sócios e administrador veem; gerente (não sócio), caixa e supervisor são recusados no servidor e ficam na auditoria", async () => {
    const periodo = { de: hoje, ate: hoje };
    for (const cargo of ["financeiro", "dono", "gerente_geral", "administrador"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await faturamentoDoPeriodo(db, a, periodo)).de).toBe(hoje);
      await origemDoFaturamento(db, a, { ...periodo, grupo: "faturamento" });
      expect(Array.isArray((await contasAReceberDosFuncionarios(db, a, {})).contas)).toBe(true);
      expect((await extratoParaOFinanceiro(db, a, { funcionarioId: anaId })).funcionarioId).toBe(anaId);
    }
    const caixa = await atorDoCargo(db, "caixa");
    for (const a of [gerente, caixa, await atorDoCargo(db, "supervisor"), atendente, await atorDoCargo(db, "contador")]) {
      expect((await erroDe(faturamentoDoPeriodo(db, a, periodo))).codigo).toBe("sem_permissao");
      expect((await erroDe(origemDoFaturamento(db, a, { ...periodo, grupo: "faturamento" }))).codigo).toBe("sem_permissao");
      expect((await erroDe(contasAReceberDosFuncionarios(db, a, {}))).codigo).toBe("sem_permissao");
      expect((await erroDe(extratoParaOFinanceiro(db, a, { funcionarioId: anaId }))).codigo).toBe("sem_permissao");
    }
    expect((await erroDe(faturamentoDoPeriodo(db, null, periodo))).codigo).toBe("nao_autenticado");
    const recusas = (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${gerente.usuarioId} AND acao = 'faturamento.ver' AND resultado = 'recusado'`.execute(db)
    ).rows[0]!.n;
    expect(recusas).toBeGreaterThan(0);
    // O limite do aviso: só os sócios mudam (decisão 0044); o gerente e o administrador veem só para ler; financeiro,
    // caixa e supervisor nem leem (não têm a seção Caixa das Configurações).
    expect((await verAvisoDaConta(db, socio)).podeMudar).toBe(true);
    expect((await verAvisoDaConta(db, await atorDoCargo(db, "dono"))).podeMudar).toBe(true);
    const adm = await atorDoCargo(db, "administrador");
    for (const a of [gerente, adm]) {
      expect((await verAvisoDaConta(db, a)).podeMudar).toBe(false);
      expect((await erroDe(mudarAvisoDaConta(db, a, { limiteCentavos: 5000 }))).codigo).toBe("sem_permissao");
    }
    for (const a of [financeiro, caixa, await atorDoCargo(db, "supervisor")]) {
      expect((await erroDe(verAvisoDaConta(db, a))).codigo).toBe("sem_permissao");
      expect((await erroDe(mudarAvisoDaConta(db, a, { limiteCentavos: 5000 }))).codigo).toBe("sem_permissao");
    }
    const recusaDoGerente = (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${gerente.usuarioId} AND acao = 'funcionarios.aviso_conta' AND resultado = 'recusado'`.execute(db)
    ).rows[0]!.n;
    expect(recusaDoGerente).toBeGreaterThan(0);
  });

  it("a conta do funcionário é dado do financeiro: o gerente (não sócio) não vê consumo, saldo nem extrato de ninguém; vê a própria conta", async () => {
    expect((await erroDe(relatorioDeConsumo(db, gerente, { mes: hoje.slice(0, 7) }))).codigo).toBe("sem_permissao");
    expect((await erroDe(extratoDoFuncionario(db, gerente, { login: ana.login }))).codigo).toBe("sem_permissao");
    expect((await erroDe(contasAReceberDosFuncionarios(db, gerente, {}))).codigo).toBe("sem_permissao");
    expect((await meuExtrato(db, gerente)).funcionarioId).toBe(gerente.usuarioId);
    // Quem tem: sócios, administrador e financeiro.
    for (const a of [socio, financeiro, await atorDoCargo(db, "dono"), await atorDoCargo(db, "administrador")])
      expect((await extratoDoFuncionario(db, a, { login: ana.login })).funcionarioId).toBe(anaId);
  });
});

describe("o gerente (não sócio) não vê nada da conta do funcionário (decisão 0044)", () => {
  it("auditoria: os registros da conta ficam, sem valores, saldo, forma nem a pessoa; os sócios veem tudo", async () => {
    const daConta = (l: { acao: string; alvoTipo: string | null; detalhes: unknown }) => {
      const d = (l.detalhes ?? {}) as Record<string, unknown>;
      return l.alvoTipo === "funcionario_conta" || ["quitar_conta_funcionario", "estornar_quitacao", "desconto_funcionario"].includes(String(d.operacao)) || d.forma === "conta_funcionario";
    };
    for (const acao of ["pagamento.marcar_pago", "funcionarios.consumo"]) {
      const doSocio = (await consultarAuditoria(db, socio, { acao, limite: 200 })).filter(daConta);
      expect(doSocio.length, acao).toBeGreaterThan(0);
      expect(doSocio.some((l) => JSON.stringify(l.detalhes).includes("valorCentavos") || l.acao === "funcionarios.consumo"), acao).toBe(true);
      const doGerente = await consultarAuditoria(db, gerente, { acao, limite: 200 });
      const ids = new Set(doSocio.map((l) => l.id));
      const ocultos = doGerente.filter((l) => ids.has(l.id));
      // O registro continua (quem, o quê, quando), mas sem nenhum detalhe da conta.
      expect(ocultos.length, acao).toBe(doSocio.length);
      for (const l of ocultos) {
        expect(Object.keys(l.detalhes as object).sort(), acao).toEqual(["oculto", "operacao"]);
        if (l.alvoTipo === "funcionario_conta") expect(l.alvoId).toBeNull();
      }
      expect(JSON.stringify(ocultos)).not.toMatch(/valorCentavos|saldoAntes|funcionarioId|"forma"|descontoCentavos/);
    }
    // Identificação errada numa compra na conta: o gerente vê a recusa, sem o login digitado nem o pedido.
    const { ator } = await caixaAberto();
    const pedidoId = await pedidoEnviado(700);
    await erroDe(receberPagamento(db, ator, { pedidoId, forma: "conta_funcionario", valorCentavos: 700, funcionario: { login: ana.login, senha: "senha-errada-9" }, chave: ch() }));
    const recusa = (l: { detalhes: unknown }) => JSON.stringify(l.detalhes).includes(`"pedidoId":${pedidoId}`);
    expect((await consultarAuditoria(db, socio, { resultado: "falhou", limite: 200 })).filter(recusa).length).toBeGreaterThan(0);
    const daRecusa = (await consultarAuditoria(db, gerente, { resultado: "falhou", limite: 200 })).filter((l) => (l.detalhes as Record<string, unknown>).operacao === "conta_funcionario");
    expect(daRecusa.length).toBeGreaterThan(0);
    expect(JSON.stringify(daRecusa)).not.toContain(ana.login);
    expect(daRecusa.filter(recusa)).toEqual([]);
    // O financeiro (tem funcionarios.consumo, não tem auditoria.ver) segue sem a auditoria; nada mudou para ele.
    expect((await erroDe(consultarAuditoria(db, financeiro, {}))).codigo).toBe("sem_permissao");
  });

  it("alertas: um alerta antigo da conta que tenha ido ao gerente não chega nem aparece para ele", async () => {
    const unidadeId = gerente.unidadeId!;
    const tipoDoTeste = `funcionario.conta_acima`;
    const id = await criarAlerta(db, { unidadeId, paraCargos: ["gerente", "gerente_geral"], tipo: tipoDoTeste, prioridade: "normal", texto: `Conta antiga de teste ${sufixo}: deve R$ 99,00.`, dados: { teste: sufixo } });
    const naCaixa = async (a: Ator) => (await caixaDeAvisos(db, a)).some((x) => String(x.id) === String(id));
    const naCentral = async (a: Ator) => JSON.stringify(await centralDeAlertas(db, a, {})).includes(`Conta antiga de teste ${sufixo}`);
    expect(await naCaixa(gerente)).toBe(false);
    expect(await naCentral(gerente)).toBe(false);
    expect(await naCaixa(socio)).toBe(true);
    expect(await naCentral(socio)).toBe(true);
  });
});

describe("contas a receber dos funcionários", () => {
  it("saldo = o da E17; fechamento do mês; aviso acima do limite uma vez por quitação; desligado em destaque", async () => {
    const login = `fin.bia.${sufixo}`;
    const bia = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Bia fin ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const { ator } = await caixaAberto();
    const p = await pedidoEnviado(5000);
    await receberPagamento(db, ator, { pedidoId: p, forma: "conta_funcionario", valorCentavos: 5000, funcionario: { login, senha: SENHA_DE_TESTE }, chave: ch() });
    await quitarContaDoFuncionario(db, ator, { funcionarioId: bia.id, forma: "pix", valorCentavos: 2000, chave: ch() });
    const mes = hoje.slice(0, 7);
    const c = await contasAReceberDosFuncionarios(db, financeiro, { mes });
    const minha = c.contas.find((x) => x.funcionarioId === bia.id)!;
    expect(minha).toMatchObject({ saldoCentavos: 3000, inicioDoMesCentavos: 0, comprasNoMesCentavos: 5000, pagouNoMesCentavos: 2000, fimDoMesCentavos: 3000, desligado: false });
    expect(c.mesAberto).toBe(true);
    // A mesma fonte da E17: saldo e extrato iguais, para todo mundo da lista.
    for (const x of c.contas) {
      expect(x.saldoCentavos).toBe(await saldoDoFuncionario(db, x.funcionarioId));
      expect(x.fimDoMesCentavos).toBe(x.inicioDoMesCentavos + x.comprasNoMesCentavos - x.pagouNoMesCentavos);
    }
    expect((await extratoParaOFinanceiro(db, financeiro, { funcionarioId: bia.id })).saldoCentavos).toBe(3000);
    expect((await extratoDoFuncionario(db, financeiro, { login })).lancamentos.length).toBe(2);
    // Mês passado: ainda não devia nada.
    const passado = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    const ant = await contasAReceberDosFuncionarios(db, financeiro, { mes: passado });
    expect(ant.mesAberto).toBe(false);
    expect(ant.contas.find((x) => x.funcionarioId === bia.id)).toMatchObject({ inicioDoMesCentavos: 0, fimDoMesCentavos: 0, saldoCentavos: 3000 });
    expect((await erroDe(contasAReceberDosFuncionarios(db, financeiro, { mes: "2099-01" }))).codigo).toBe("dados_invalidos");

    // Aviso acima de R$ 25,00 (o gerente define): um só, mesmo rodando de novo e ao mesmo tempo.
    const antes = (await verAvisoDaConta(db, socio)).limiteCentavos;
    await mudarAvisoDaConta(db, socio, { limiteCentavos: 2500 });
    // Mudar o valor avisa os sócios e o administrador (como a tolerância do caixa); o mesmo valor de novo, não.
    const mudancas = async () =>
      (await sql<{ texto: string; para_cargos: string[] }>`SELECT texto, para_cargos FROM aviso WHERE tipo = 'funcionario.conta_limite' AND (dados->>'por')::int = ${socio.usuarioId} AND (dados->>'para')::int = 2500`.execute(db)).rows;
    await mudarAvisoDaConta(db, socio, { limiteCentavos: 2500 });
    expect(await mudancas()).toEqual([{ texto: expect.stringMatching(/mudou o aviso da conta do funcionário de R\$ [\d.,]+ para R\$ 25,00/), para_cargos: ["dono", "gerente_geral", "administrador"] }]);
    expect((await contasAReceberDosFuncionarios(db, financeiro, { mes })).contas.find((x) => x.funcionarioId === bia.id)!.acimaDoAviso).toBe(true);
    await Promise.all([avisarContasDosFuncionarios(db), avisarContasDosFuncionarios(db2)]);
    await avisarContasDosFuncionarios(db);
    const avisos = async () =>
      (await sql<{ texto: string; para_cargos: string[] }>`SELECT texto, para_cargos FROM aviso WHERE tipo = 'funcionario.conta_acima' AND (dados->>'funcionarioId')::int = ${bia.id}`.execute(db)).rows;
    expect(await avisos()).toEqual([{ texto: expect.stringMatching(/passou de R\$ 25,00: deve R\$ 30,00/), para_cargos: ["dono", "gerente_geral", "administrador", "financeiro"] }]);
    // Pagou uma parte e continua acima: avisa de novo (uma vez).
    await quitarContaDoFuncionario(db, ator, { funcionarioId: bia.id, forma: "pix", valorCentavos: 100, chave: ch() });
    await avisarContasDosFuncionarios(db);
    await avisarContasDosFuncionarios(db);
    expect((await avisos()).length).toBe(2);
    await mudarAvisoDaConta(db, socio, { limiteCentavos: antes });

    // Desligado com saldo aberto: aparece para o financeiro.
    await desligarUsuario(db, gerente, bia.id);
    const depois = (await contasAReceberDosFuncionarios(db, financeiro, { mes })).contas.find((x) => x.funcionarioId === bia.id)!;
    expect(depois).toMatchObject({ desligado: true, saldoCentavos: 2900, desligadoEm: expect.any(String) });
    await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
  });
});
