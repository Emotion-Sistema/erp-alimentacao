/**
 * Autorização pelo celular do gerente e alertas de padrão do caixa (E18 parte 3; RC-13 §3, §4 e §6; decisão
 * 0039), contra PostgreSQL real: o pedido leva a operação exata, vale uma vez, só aprovado, de outra pessoa,
 * por 10 minutos; e cada padrão (estorno rápido, muitos descontos, diferença repetida, caixa aberto demais,
 * conta sem pagar) alerta uma vez só.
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
  criarTerminal,
  criarUsuario,
  enviarRodada,
  estornarPagamento,
  fecharCaixa,
  lancarItem,
  lancarMovimentoDoCaixa,
  listarAutorizacoes,
  pedirAutorizacao,
  receberPagamento,
  responderAutorizacao,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  verMinhaAutorizacao,
  vigiarCaixa,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let supervisor: Ator;
let atendente: Ator;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-aut-${sufixo}-${++n}`;
const env = () => `A${Date.now().toString(36)}${++n}`.slice(-20);
const sup = { login: `aut.sup.${sufixo}`, senha: SENHA_DE_TESTE };

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function novoCaixa(): Promise<{ ator: Ator; terminalId: number }> {
  const login = `aut.cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { nome: `Caixa aut ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  return { ator: await atorDoCargo(db, "caixa", login), terminalId: (await criarTerminal(db, gerente, { nome: `Aut ${sufixo} ${n}` })).id };
}
async function caixaAberto(): Promise<{ ator: Ator; sessaoId: number }> {
  const { ator, terminalId } = await novoCaixa();
  const s = await abrirCaixa(db, ator, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: s.sessao!.id };
}
async function pedidoEnviado(preco: number): Promise<number> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  const p = await salvarProduto(db, gerente, { nome: `Prod aut ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId: r.rodadaId });
  return pedidoId;
}
const alertas = async (tipoDoAviso: string, chaveDado: string, valor: string) =>
  (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = ${tipoDoAviso} AND dados->>${chaveDado} = ${valor}`.execute(db)).rows;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { nome: `Sup aut ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  supervisor = await atorDoCargo(db, "supervisor", sup.login);
  cat = (await salvarCategoria(db, gerente, { nome: `Aut ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa aut ${sufixo}`, area: "cozinha" })).id;
});
afterAll(async () => {
  await db.destroy();
});

describe("autorização pelo celular", () => {
  it("o caixa pede, o gerente aprova e a sangria entra uma vez, só com aquele valor", async () => {
    const { ator } = await caixaAberto();
    const contexto = { operacao: "sangria", valorCentavos: 3000 };
    const p = await pedirAutorizacao(db, ator, { contexto, chave: ch() });
    expect(p).toMatchObject({ situacao: "esperando", resumo: "Sangria de R$ 30,00" });
    // O alerta vai para supervisor e gerente, por pouco tempo.
    const aviso = (await sql<{ para_cargos: string[]; minutos: number }>`
      SELECT para_cargos, extract(epoch FROM expira_em - criado_em) / 60 AS minutos FROM aviso WHERE tipo = 'caixa.autorizacao' AND dados->>'pedidoId' = ${String(p.id)}`.execute(db)).rows[0]!;
    expect(aviso.para_cargos).toEqual(["supervisor", "gerente_geral"]);
    expect(Number(aviso.minutos)).toBeLessThanOrEqual(10.1);
    // Antes de aprovar não vale.
    const sangria = (extra: Record<string, unknown>) => lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 3000, motivo: "Cofre", envelope: env(), chave: ch(), ...extra });
    expect((await erroDe(sangria({ autorizacao: { autorizacaoId: p.id } }))).message).toMatch(/ainda não foi aprovada/);
    // O caixa não aprova (não tem a ação); o gerente vê e aprova.
    expect((await erroDe(responderAutorizacao(db, ator, { id: p.id, aprovado: true }))).codigo).toBe("sem_permissao");
    expect((await listarAutorizacoes(db, gerente)).find((x) => x.id === p.id)?.situacao).toBe("esperando");
    // Duas respostas ao mesmo tempo: uma só grava.
    const r = await Promise.allSettled([responderAutorizacao(db, gerente, { id: p.id, aprovado: true }), responderAutorizacao(db, gerente, { id: p.id, aprovado: true })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await verMinhaAutorizacao(db, ator, { id: p.id })).situacao).toBe("aprovada");
    // Outro valor não usa esta aprovação.
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 3001, motivo: "Cofre", envelope: env(), chave: ch(), autorizacao: { autorizacaoId: p.id } }))).message).toMatch(/outra operação/);
    const s = await sangria({ autorizacao: { autorizacaoId: p.id } });
    expect(s.sessao!.movimentos.at(-1)).toMatchObject({ autorizadoPor: gerente.nome });
    expect((await verMinhaAutorizacao(db, ator, { id: p.id })).situacao).toBe("usada");
    expect((await erroDe(sangria({ autorizacao: { autorizacaoId: p.id } }))).message).toMatch(/já foi usada/);
  });

  it("recusada não vale; de outro caixa não vale; vencida não se responde", async () => {
    const { ator } = await caixaAberto();
    const outro = await caixaAberto();
    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "suprimento", valorCentavos: 500 }, chave: ch() });
    await responderAutorizacao(db, supervisor, { id: p.id, aprovado: false });
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "suprimento", valorCentavos: 500, motivo: "Troco", chave: ch(), autorizacao: { autorizacaoId: p.id } }))).message).toMatch(/ainda não foi aprovada/);
    expect((await erroDe(responderAutorizacao(db, gerente, { id: p.id, aprovado: true }))).message).toMatch(/já foi respondido/);
    const q = await pedirAutorizacao(db, ator, { contexto: { operacao: "suprimento", valorCentavos: 700 }, chave: ch() });
    await responderAutorizacao(db, gerente, { id: q.id, aprovado: true });
    expect((await erroDe(lancarMovimentoDoCaixa(db, outro.ator, { tipo: "suprimento", valorCentavos: 700, motivo: "Troco", chave: ch(), autorizacao: { autorizacaoId: q.id } }))).message).toMatch(/não encontrada/);
    expect((await erroDe(verMinhaAutorizacao(db, outro.ator, { id: q.id }))).codigo).toBe("nao_encontrado");
    // Vencido (gravado já vencido, como se o tempo tivesse passado).
    const v = (
      await sql<{ id: number }>`INSERT INTO caixa_autorizacao_pedido (unidade_id, sessao_id, pedido_por, operacao, contexto, resumo, chave, criado_em, expira_em)
        SELECT ${ator.unidadeId}, s.id, ${ator.usuarioId}, 'sangria', '{"operacao":"sangria","valorCentavos":100}', 'Sangria de R$ 1,00', ${ch()},
          clock_timestamp() - interval '20 minutes', clock_timestamp() - interval '10 minutes'
        FROM caixa_sessao s WHERE s.operador_id = ${ator.usuarioId} AND s.fechada_em IS NULL RETURNING id`.execute(db)
    ).rows[0]!.id;
    expect((await erroDe(responderAutorizacao(db, gerente, { id: v, aprovado: true }))).message).toMatch(/venceu/);
    await expect(sql`INSERT INTO caixa_autorizacao_resposta (pedido_id, aprovado, por) VALUES (${v}, true, ${gerente.usuarioId})`.execute(db)).rejects.toThrow(/venceu/);
    await expect(sql`INSERT INTO caixa_autorizacao_resposta (pedido_id, aprovado, por) VALUES (${q.id}, true, ${ator.usuarioId})`.execute(db)).rejects.toThrow();
    expect((await erroDe(pedirAutorizacao(db, ator, { contexto: { operacao: "sangria", valorCentavos: -1 }, chave: ch() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(pedirAutorizacao(db, atendente, { contexto: { operacao: "sangria", valorCentavos: 100 }, chave: ch() }))).codigo).toBe("sem_permissao");
  });

  it("desconto e estorno pelo celular, com a operação exata", async () => {
    const { ator } = await caixaAberto();
    const pedidoId = await pedidoEnviado(4000);
    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "desconto_valor", pedidoId, valorCentavos: 500 }, chave: ch() });
    expect(p.resumo).toBe(`Desconto de R$ 5,00 na comanda ${pedidoId}`);
    await responderAutorizacao(db, supervisor, { id: p.id, aprovado: true });
    expect((await erroDe(aplicarDesconto(db, ator, { pedidoId, tipo: "valor", valorCentavos: 600, motivo: "Demorou", autorizacao: { autorizacaoId: p.id }, chave: ch() }))).message).toMatch(/outra operação/);
    const c = await aplicarDesconto(db, ator, { pedidoId, tipo: "valor", valorCentavos: 500, motivo: "Demorou", autorizacao: { autorizacaoId: p.id }, chave: ch() });
    expect(c.desconto).toMatchObject({ centavos: 500, autorizadoPor: supervisor.nome });
    const pago = await receberPagamento(db, ator, { pedidoId, forma: "pix", valorCentavos: 3500, chave: ch() });
    const pagamentoId = pago.pagamentos[0]!.id;
    const e = await pedirAutorizacao(db, ator, { contexto: { operacao: "estorno", pagamentoId }, chave: ch() });
    expect(e.resumo).toBe(`Estorno de Pix R$ 35,00 da comanda ${pedidoId}`);
    await responderAutorizacao(db, gerente, { id: e.id, aprovado: true });
    const depois = await estornarPagamento(db, ator, { pagamentoId, motivo: "Pix em duplicidade", autorizacao: { autorizacaoId: e.id } });
    expect(depois.pagamentos[0]!.estorno).toMatchObject({ autorizadoPor: gerente.nome });
    // Estorno logo depois do pagamento: alerta (uma vez).
    expect(await alertas("caixa.estorno_rapido", "pagamentoId", String(pagamentoId))).toHaveLength(1);
  });
});

describe("alertas de padrão", () => {
  it("5 descontos ou estornos no dia do mesmo operador alertam uma vez", async () => {
    const { ator } = await caixaAberto();
    for (let i = 0; i < 6; i++) {
      const pedidoId = await pedidoEnviado(1000);
      await aplicarDesconto(db, ator, { pedidoId, tipo: "porcento", porcento: 10, motivo: "Teste", autorizacao: sup, chave: ch() });
    }
    expect(await alertas("caixa.muitos_descontos", "operadorId", String(ator.usuarioId))).toHaveLength(1);
  });

  it("3 fechamentos acima da tolerância em 30 dias alertam diferença repetida", async () => {
    const { ator, terminalId } = await novoCaixa();
    for (let i = 0; i < 3; i++) {
      await abrirCaixa(db, ator, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, justificativa: "Teste de diferença", chave: ch() });
      await fecharCaixa(db, ator, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() });
    }
    const a = await alertas("caixa.diferenca_repetida", "operadorId", String(ator.usuarioId));
    expect(a).toHaveLength(1);
    expect(a[0]!.texto).toMatch(/3 fechamentos/);
  });

  it("caixa aberto há mais de 12 horas e conta pedida sem pagar há 30 minutos: o worker alerta uma vez", async () => {
    const { ator, terminalId } = await novoCaixa();
    const sessao = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (${ator.unidadeId}, ${terminalId}, ${ator.usuarioId}, clock_timestamp() - interval '13 hours', 0, '{}', '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    const pedidoId = await pedidoEnviado(2000);
    await sql`INSERT INTO pedido_conta_pedida (pedido_id, por, em) VALUES (${pedidoId}, ${atendente.usuarioId}, clock_timestamp() - interval '40 minutes')`.execute(db);
    const r = await vigiarCaixa(db);
    expect(r.caixas).toBeGreaterThanOrEqual(1);
    expect(r.contas).toBeGreaterThanOrEqual(1);
    expect(await alertas("caixa.caixa_aberto_demais", "sessaoId", String(sessao))).toHaveLength(1);
    expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(pedidoId))).toHaveLength(1);
    await vigiarCaixa(db);
    expect(await alertas("caixa.caixa_aberto_demais", "sessaoId", String(sessao))).toHaveLength(1);
    expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(pedidoId))).toHaveLength(1);
    // Fecha o caixa do teste (não fica aberto para os outros testes).
    await fecharCaixa(db, ator, { contado: {}, deixado: {}, chave: ch() });
  });
});
