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
  cpfFicticio, criarUsuario,
  enviarRodada,
  estornarPagamento,
  estornarQuitacao,
  fecharCaixa,
  lancarItem,
  lancarMovimentoDoCaixa,
  listarAutorizacoes,
  pedirAutorizacao,
  quitarContaDoFuncionario,
  receberPagamento,
  responderAutorizacao,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  verMinhaAutorizacao,
  vigiarCaixa,
  type Ator,
  caixaDeAvisos,
  centralDeAlertas,
  consultarAuditoria,
  criarAlerta,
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
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa aut ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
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
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup aut ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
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
    // O alerta vai para supervisor, gerente e o programador (CARGOS_QUE_LIBERAM; revisão do PR 366), por pouco tempo.
    const aviso = (await sql<{ para_cargos: string[]; minutos: number }>`
      SELECT para_cargos, extract(epoch FROM expira_em - criado_em) / 60 AS minutos FROM aviso WHERE tipo = 'caixa.autorizacao' AND dados->>'pedidoId' = ${String(p.id)}`.execute(db)).rows[0]!;
    expect(aviso.para_cargos).toEqual(["supervisor", "gerente_geral", "gerente", "programador"]);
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
    // A conta foi pedida depois do envio (o limite de 30 minutos vira 0 no teste).
    await sql`INSERT INTO pedido_conta_pedida (pedido_id, por) VALUES (${pedidoId}, ${atendente.usuarioId})`.execute(db);
    const r = await vigiarCaixa(db, { minutosContaSemPagar: 0 });
    expect(r.caixas).toBeGreaterThanOrEqual(1);
    expect(r.contas).toBeGreaterThanOrEqual(1);
    expect(await alertas("caixa.caixa_aberto_demais", "sessaoId", String(sessao))).toHaveLength(1);
    expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(pedidoId))).toHaveLength(1);
    // Conta pedida, mas a mesa pediu mais depois: não alerta.
    const outro = await pedidoEnviado(1500);
    await sql`INSERT INTO pedido_conta_pedida (pedido_id, por) VALUES (${outro}, ${atendente.usuarioId})`.execute(db);
    const p = await salvarProduto(db, gerente, { nome: `Sobremesa ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: 900, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const r2 = await lancarItem(db, atendente, { pedidoId: outro, produtoId: p.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: outro, rodadaId: r2.rodadaId });
    await vigiarCaixa(db, { minutosContaSemPagar: 0 });
    expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(outro))).toHaveLength(0);
    expect(await alertas("caixa.caixa_aberto_demais", "sessaoId", String(sessao))).toHaveLength(1);
    expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(pedidoId))).toHaveLength(1);
    // Fecha o caixa do teste (não fica aberto para os outros testes).
    await fecharCaixa(db, ator, { contado: {}, deixado: {}, chave: ch() });
  });

  it("um item com erro não segura os outros da vigia: o erro sobe no fim, e o que falhou alerta na volta seguinte (uma vez)", async () => {
    const { ator, terminalId } = await novoCaixa();
    const sessao = (
      await sql<{ id: number }>`INSERT INTO caixa_sessao (unidade_id, terminal_id, operador_id, aberta_em, fundo_centavos, fundo_detalhe, checklist, chave)
        VALUES (${ator.unidadeId}, ${terminalId}, ${ator.usuarioId}, clock_timestamp() - interval '13 hours', 0, '{}', '[]', ${ch()}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    const contas = [await pedidoEnviado(2100), await pedidoEnviado(2200), await pedidoEnviado(2300)];
    for (const p of contas) await sql`INSERT INTO pedido_conta_pedida (pedido_id, por) VALUES (${p}, ${atendente.usuarioId})`.execute(db);
    const doTeste = async () => [
      (await alertas("caixa.caixa_aberto_demais", "sessaoId", String(sessao))).length,
      ...(await Promise.all(contas.map(async (p) => (await alertas("caixa.conta_sem_pagar", "pedidoId", String(p))).length))),
    ];
    // Um gatilho só deste teste recusa o alerta do caixa (a 1ª busca) e o da conta mais nova (a 1ª da última busca).
    await sql.raw(`CREATE FUNCTION teste_vigia_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF (NEW.tipo, NEW.chave) IN (('caixa_aberto_demais', '${sessao}'), ('conta_sem_pagar', '${contas[2]}')) THEN RAISE EXCEPTION 'erro do teste'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER teste_vigia_falha BEFORE INSERT ON caixa_vigia_alerta FOR EACH ROW EXECUTE FUNCTION teste_vigia_falha();`).execute(db);
    try {
      await expect(vigiarCaixa(db, { minutosContaSemPagar: 0 })).rejects.toThrow(`2 itens com erro (os outros seguiram). O primeiro, caixa ${sessao}: erro do teste`);
    } finally {
      await sql`DROP FUNCTION teste_vigia_falha CASCADE`.execute(db);
    }
    expect(await doTeste()).toEqual([0, 1, 1, 0]);
    await vigiarCaixa(db, { minutosContaSemPagar: 0 });
    await vigiarCaixa(db, { minutosContaSemPagar: 0 });
    expect(await doTeste()).toEqual([1, 1, 1, 1]);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${contas}::int[]), 'cancelado', ${gerente.usuarioId} ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
    await fecharCaixa(db, ator, { contado: {}, deixado: {}, chave: ch() });
  });

  it("revisão das filas (PR 461): contas pedidas já pagas (esperando o Entregue) não tiram a vez da conta sem pagar mais antiga", async () => {
    const { ator } = await caixaAberto();
    const semPagar = await pedidoEnviado(1800);
    await sql`INSERT INTO pedido_conta_pedida (pedido_id, por) VALUES (${semPagar}, ${atendente.usuarioId})`.execute(db);
    // Duas contas mais novas, pedidas e pagas, mas o pedido segue aberto (ninguém marcou Entregue): não precisam de alerta.
    const pagas: number[] = [];
    for (let i = 0; i < 2; i++) {
      const p = await pedidoEnviado(1000 + i);
      await sql`INSERT INTO pedido_conta_pedida (pedido_id, por) VALUES (${p}, ${atendente.usuarioId})`.execute(db);
      await receberPagamento(db, ator, { pedidoId: p, forma: "pix", valorCentavos: 1000 + i, chave: ch() });
      pagas.push(p);
    }
    // Páginas de 2: antes, as 2 pagas (as mais novas) ocupavam a volta inteira e a sem pagar nunca alertava.
    await vigiarCaixa(db, { minutosContaSemPagar: 0, contasPorPagina: 2 });
    expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(semPagar))).toHaveLength(1);
    for (const p of pagas) expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(p))).toHaveLength(0);
    // Uma vez só.
    await vigiarCaixa(db, { minutosContaSemPagar: 0, contasPorPagina: 2 });
    expect(await alertas("caixa.conta_sem_pagar", "pedidoId", String(semPagar))).toHaveLength(1);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${[semPagar, ...pagas]}::int[]), 'cancelado', ${gerente.usuarioId} ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
    await fecharCaixa(db, ator, { contado: {}, deixado: {}, chave: ch() });
  });
});

describe("achados da revisão da parte 3", () => {
  it("a operação que falha não gasta a aprovação; o uso fica ligado à operação", async () => {
    const { ator } = await caixaAberto();
    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "sangria", valorCentavos: 1000 }, chave: ch() });
    await responderAutorizacao(db, gerente, { id: p.id, aprovado: true });
    // Envelope já usado: a sangria falha e a aprovação continua valendo.
    const usado = env();
    await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 1, motivo: "Cofre", envelope: usado, autorizacao: sup, chave: ch() });
    await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 1000, motivo: "Cofre", envelope: usado, autorizacao: { autorizacaoId: p.id }, chave: ch() }));
    expect((await verMinhaAutorizacao(db, ator, { id: p.id })).situacao).toBe("aprovada");
    const s = await lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 1000, motivo: "Cofre", envelope: env(), autorizacao: { autorizacaoId: p.id }, chave: ch() });
    const mov = s.sessao!.movimentos.at(-1)!.id;
    const uso = (await sql<{ alvo_tipo: string; alvo_id: string }>`SELECT alvo_tipo, alvo_id FROM caixa_autorizacao_uso WHERE pedido_id = ${p.id}`.execute(db)).rows;
    expect(uso).toEqual([{ alvo_tipo: "caixa_movimento", alvo_id: String(mov) }]);
    const aud = (await sql<{ id: string }>`SELECT detalhes->>'autorizacaoId' AS id FROM auditoria WHERE alvo_tipo = 'caixa_movimento' AND alvo_id = ${String(mov)}`.execute(db)).rows;
    expect(aud).toEqual([{ id: String(p.id) }]);
  });

  it("dois usos ao mesmo tempo com chaves diferentes: um só lança", async () => {
    const { ator, sessaoId } = await caixaAberto();
    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "suprimento", valorCentavos: 800 }, chave: ch() });
    await responderAutorizacao(db, supervisor, { id: p.id, aprovado: true });
    const r = await Promise.allSettled([1, 2].map(() => lancarMovimentoDoCaixa(db, ator, { tipo: "suprimento", valorCentavos: 800, motivo: "Troco", autorizacao: { autorizacaoId: p.id }, chave: ch() })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const n = (await sql<{ n: string }>`SELECT count(*)::text AS n FROM caixa_movimento WHERE sessao_id = ${sessaoId}`.execute(db)).rows[0]!.n;
    expect(n).toBe("1");
  });

  it("vencida depois de aprovada não vale; presa ao caixa em que foi pedida; aprovador sem cargo não vale", async () => {
    const { ator } = await caixaAberto();
    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "suprimento", valorCentavos: 300 }, chave: ch() });
    await responderAutorizacao(db, gerente, { id: p.id, aprovado: true });
    // Fecha o caixa e abre outro: a aprovação era do caixa anterior.
    await fecharCaixa(db, ator, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() });
    const t = (await criarTerminal(db, gerente, { nome: `Aut ${sufixo} ${++n}` })).id;
    await abrirCaixa(db, ator, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "suprimento", valorCentavos: 300, motivo: "Troco", autorizacao: { autorizacaoId: p.id }, chave: ch() }))).message).toMatch(/outro caixa/);
    // Vencida depois de aprovada (gravada vencida, com resposta dentro do prazo).
    const sessao = (await situacaoDoCaixa(db, ator)).sessao!.id;
    const v = (
      await sql<{ id: number }>`INSERT INTO caixa_autorizacao_pedido (unidade_id, sessao_id, pedido_por, operacao, contexto, resumo, chave, criado_em, expira_em)
        VALUES (${ator.unidadeId}, ${sessao}, ${ator.usuarioId}, 'suprimento', '{"operacao":"suprimento","valorCentavos":200}', 'Suprimento de R$ 2,00', ${ch()},
          clock_timestamp() - interval '20 minutes', clock_timestamp() - interval '1 minute') RETURNING id`.execute(db)
    ).rows[0]!.id;
    await sql`INSERT INTO caixa_autorizacao_resposta (pedido_id, aprovado, por, em) VALUES (${v}, true, ${gerente.usuarioId}, clock_timestamp() - interval '15 minutes')`.execute(db);
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "suprimento", valorCentavos: 200, motivo: "Troco", autorizacao: { autorizacaoId: v }, chave: ch() }))).message).toMatch(/venceu/);
    // Aprovador que perde o cargo antes do uso.
    const login = `aut.sup2.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup2 aut ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    const sup2 = await atorDoCargo(db, "supervisor", login);
    const q = await pedirAutorizacao(db, ator, { contexto: { operacao: "suprimento", valorCentavos: 400 }, chave: ch() });
    await responderAutorizacao(db, sup2, { id: q.id, aprovado: true });
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${gerente.usuarioId} WHERE usuario_id = ${sup2.usuarioId}`.execute(db);
    expect((await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "suprimento", valorCentavos: 400, motivo: "Troco", autorizacao: { autorizacaoId: q.id }, chave: ch() }))).message).toMatch(/não é mais supervisor/);
  });

  it("quem responde: supervisor que pediu não aprova; atendente não; o resumo da cortesia e da porcentagem traz itens e valor", async () => {
    // Um supervisor que também é caixa pede (o caso da casa) e tenta aprovar o próprio pedido.
    const login = `aut.supcx.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `SupCx ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const comoCaixa = await atorDoCargo(db, "caixa", login);
    const t = (await criarTerminal(db, gerente, { nome: `Aut ${sufixo} ${++n}` })).id;
    await abrirCaixa(db, comoCaixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, comoCaixa)).checklist, chave: ch() });
    const pedidoId = await pedidoEnviado(2500);
    const p = await pedirAutorizacao(db, comoCaixa, { contexto: { operacao: "desconto_porcento", pedidoId, porcento: 10 }, chave: ch() });
    expect(p.resumo).toBe(`Desconto de 10% (cerca de R$ 2,50 sobre R$ 25,00) na comanda ${pedidoId}`);
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por)
      SELECT ${comoCaixa.usuarioId}, 'supervisor', ${comoCaixa.unidadeId}, ${gerente.usuarioId}`.execute(db);
    const comoSupervisor = await atorDoCargo(db, "supervisor", login);
    expect((await erroDe(responderAutorizacao(db, comoSupervisor, { id: p.id, aprovado: true }))).message).toMatch(/próprio pedido/);
    expect((await erroDe(responderAutorizacao(db, atendente, { id: p.id, aprovado: true }))).codigo).toBe("sem_permissao");
    // Mesma chave com outra operação: recusado.
    const k = ch();
    await pedirAutorizacao(db, comoCaixa, { contexto: { operacao: "suprimento", valorCentavos: 100 }, chave: k });
    expect((await erroDe(pedirAutorizacao(db, comoCaixa, { contexto: { operacao: "suprimento", valorCentavos: 999 }, chave: k }))).message).toMatch(/Chave já usada/);
    // Cortesia: itens e valor; item de outra comanda recusado.
    const conta = await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db);
    const c = await pedirAutorizacao(db, comoCaixa, { contexto: { operacao: "desconto_cortesia", pedidoId, itens: [{ itemId: conta.rows[0]!.id, quantidade: 1 }] }, chave: ch() });
    expect(c.resumo).toMatch(/^Cortesia de 1x Prod aut .* \(R\$ 25,00\) na comanda/);
    const outro = await pedidoEnviado(100);
    expect((await erroDe(pedirAutorizacao(db, comoCaixa, { contexto: { operacao: "desconto_cortesia", pedidoId: outro, itens: [{ itemId: conta.rows[0]!.id, quantidade: 1 }] }, chave: ch() }))).message).toMatch(/não é desta comanda/);
    await fecharCaixa(db, comoCaixa, { contado: {}, deixado: {}, chave: ch() });
  });
});

describe("sócio gerente pelo celular (decisão 0041)", () => {
  it("o sócio gerente vê o pedido, aprova pelo celular e a sangria entra uma vez", async () => {
    const socio = await atorDoCargo(db, "gerente_geral");
    expect(socio.segundoFator).toBe("ok");
    const { ator } = await caixaAberto();
    const contexto = { operacao: "sangria", valorCentavos: 2500 };
    const p = await pedirAutorizacao(db, ator, { contexto, chave: ch() });
    expect((await listarAutorizacoes(db, socio)).map((x) => x.id)).toContain(p.id);
    expect((await responderAutorizacao(db, socio, { id: p.id, aprovado: true })).situacao).toBe("aprovada");
    const sangria = () => lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 2500, motivo: "Cofre", envelope: env(), chave: ch(), autorizacao: { autorizacaoId: p.id } });
    const s = await sangria();
    expect(s.sessao!.movimentos.filter((m) => m.tipo === "sangria")).toHaveLength(1);
    expect((await erroDe(sangria())).message).toMatch(/já foi usada/);
    // Só com a senha, no aparelho do caixa, o sócio gerente não autoriza.
    const e = await erroDe(lancarMovimentoDoCaixa(db, ator, { tipo: "sangria", valorCentavos: 100, motivo: "Cofre", envelope: env(), chave: ch(), autorizacao: { login: "gerente.geral", senha: SENHA_DE_TESTE } }));
    expect(e.message).toMatch(/segundo fator/);
  });

  it("estorno de quitação pelo celular: operação exata, uso único, gasto na transação do estorno", async () => {
    const socio = await atorDoCargo(db, "gerente_geral");
    const { ator } = await caixaAberto();
    const login = `aut.func.${sufixo}.${++n}`;
    const func = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Func aut ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const pedidoId = await pedidoEnviado(1200);
    await receberPagamento(db, ator, { pedidoId, forma: "conta_funcionario", valorCentavos: 1200, funcionario: { login, senha: SENHA_DE_TESTE }, chave: ch() });
    await quitarContaDoFuncionario(db, ator, { funcionarioId: func.id, forma: "pix", valorCentavos: 1200, chave: ch() });
    const quitacaoId = (await sql<{ id: number }>`SELECT id FROM funcionario_conta_quitacao WHERE funcionario_id = ${func.id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;

    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "estorno_quitacao", quitacaoId }, chave: ch() });
    // A conta do funcionário é dado do financeiro (decisão 0044): o caixa, o supervisor e o gerente (não sócio) veem só o
    // valor (é dinheiro saindo da gaveta); o sócio vê de quem é e a forma.
    const generico = /^Estorno da quitação da conta de um funcionário, R\$\s?12,00$/;
    expect(p.resumo).toMatch(generico);
    const nome = func.nome;
    for (const quem of [gerente, supervisor]) {
      const doPedido = (await listarAutorizacoes(db, quem)).find((x) => x.id === p.id)!;
      expect(doPedido.resumo).toMatch(generico);
      // Sino e central: o alerta do pedido tem o valor, sem o nome nem a forma.
      const naCaixa = (await caixaDeAvisos(db, quem)).filter((a) => a.texto.includes("pede autorização") && a.texto.includes("Estorno da quitação"));
      expect(naCaixa.length).toBeGreaterThan(0);
      for (const a of naCaixa) expect(a.texto).not.toMatch(/Func aut|Pix R\$/);
      expect(JSON.stringify(await centralDeAlertas(db, quem, {}))).not.toContain(nome);
    }
    expect((await listarAutorizacoes(db, socio)).find((x) => x.id === p.id)!.resumo).toMatch(/^Estorno da quitação de Func aut .* \(Pix R\$\s?12,00\)$/);
    // Um alerta antigo (de antes da correção, com o nome) não aparece para o gerente nem para o supervisor; para o sócio, sim.
    const antigo = `Caixa pede autorização: Estorno da quitação de ${nome} (Pix R$ 12,00). Abra Atendimento, Autorizações.`;
    await criarAlerta(db, { unidadeId: gerente.unidadeId!, paraCargos: ["supervisor", "gerente_geral", "gerente"], tipo: "caixa.autorizacao", texto: antigo, dados: { pedidoId: p.id }, validadeMinutos: 10 });
    for (const quem of [gerente, supervisor]) {
      expect((await caixaDeAvisos(db, quem)).some((a) => a.texto === antigo)).toBe(false);
      expect(JSON.stringify(await centralDeAlertas(db, quem, {}))).not.toContain(nome);
    }
    expect((await caixaDeAvisos(db, socio)).some((a) => a.texto === antigo)).toBe(true);
    // Aprovação de outra operação (uma sangria) não serve para o estorno da quitação.
    const outra = await pedirAutorizacao(db, ator, { contexto: { operacao: "sangria", valorCentavos: 1200 }, chave: ch() });
    await responderAutorizacao(db, socio, { id: outra.id, aprovado: true });
    expect((await erroDe(estornarQuitacao(db, ator, { quitacaoId, motivo: "Lançada errada", autorizacao: { autorizacaoId: outra.id } }))).message).toMatch(/outra operação/);
    await responderAutorizacao(db, socio, { id: p.id, aprovado: true });
    const estornar = () => estornarQuitacao(db, ator, { quitacaoId, motivo: "Lançada errada", autorizacao: { autorizacaoId: p.id } });
    const lista = await estornar();
    expect(lista.find((q) => q.id === quitacaoId)?.estornada).toBe(true);
    const gravado = (await sql<{ autorizado_por: number }>`SELECT autorizado_por FROM funcionario_quitacao_estorno WHERE quitacao_id = ${quitacaoId}`.execute(db)).rows[0]!;
    expect(gravado.autorizado_por).toBe(socio.usuarioId);
    const uso = (await sql<{ alvo_tipo: string; alvo_id: string }>`SELECT alvo_tipo, alvo_id FROM caixa_autorizacao_uso WHERE pedido_id = ${p.id}`.execute(db)).rows;
    expect(uso).toEqual([{ alvo_tipo: "funcionario_quitacao_estorno", alvo_id: String(quitacaoId) }]);
    // De novo: a aprovação já foi gasta.
    expect((await erroDe(estornar())).message).toMatch(/já foi usada/);
    // Auditoria: o gerente vê os registros (pedido, aprovação e estorno) sem o resumo nem os detalhes; o sócio vê tudo.
    const doPedido = (l: { alvoTipo: string | null; alvoId: string | null }) => l.alvoTipo === "caixa_autorizacao" && l.alvoId === String(p.id);
    const doGerente = (await consultarAuditoria(db, gerente, { limite: 200 })).filter(doPedido);
    expect(doGerente.length).toBeGreaterThanOrEqual(2);
    for (const l of doGerente) expect(Object.keys(l.detalhes as object).sort()).toEqual(["oculto", "operacao"]);
    expect(JSON.stringify(doGerente)).not.toMatch(/Func aut|resumo|quitacaoId/);
    const doSocio = (await consultarAuditoria(db, socio, { limite: 200 })).filter(doPedido);
    expect(JSON.stringify(doSocio)).toMatch(/quitacaoId/);
  });

  it("aprovação de estorno de quitação não gasta se o estorno falha (já estornada)", async () => {
    const socio = await atorDoCargo(db, "gerente_geral");
    const { ator } = await caixaAberto();
    const login = `aut.func.${sufixo}.${++n}`;
    const func = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Func aut ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const pedidoId = await pedidoEnviado(800);
    await receberPagamento(db, ator, { pedidoId, forma: "conta_funcionario", valorCentavos: 800, funcionario: { login, senha: SENHA_DE_TESTE }, chave: ch() });
    await quitarContaDoFuncionario(db, ator, { funcionarioId: func.id, forma: "pix", valorCentavos: 800, chave: ch() });
    const quitacaoId = (await sql<{ id: number }>`SELECT id FROM funcionario_conta_quitacao WHERE funcionario_id = ${func.id} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    await estornarQuitacao(db, ator, { quitacaoId, motivo: "Errada", autorizacao: sup });
    const p = await pedirAutorizacao(db, ator, { contexto: { operacao: "estorno_quitacao", quitacaoId }, chave: ch() });
    await responderAutorizacao(db, socio, { id: p.id, aprovado: true });
    expect((await erroDe(estornarQuitacao(db, ator, { quitacaoId, motivo: "Errada", autorizacao: { autorizacaoId: p.id } }))).message).toMatch(/já foi estornada/);
    expect((await sql`SELECT 1 FROM caixa_autorizacao_uso WHERE pedido_id = ${p.id}`.execute(db)).rows).toHaveLength(0);
  });
});
