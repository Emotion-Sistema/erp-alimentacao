/**
 * Desconto e conta do funcionário (E17 parte 4; RC-13 §3a; decisão 0038), contra PostgreSQL real: 15%
 * calculado pelo servidor com a identificação do próprio funcionário ativo, vale o maior, ninguém na
 * própria compra, percentual só do dono, conta do funcionário com extrato e quitação em partes, e o
 * relatório do mês.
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
  aplicarDescontoFuncionario,
  calcularConta,
  criarTerminal,
  cpfFicticio, criarUsuario,
  desligarUsuario,
  dinheiroEsperado,
  estornarPagamento,
  enviarRodada,
  extratoDoFuncionario,
  lancarItem,
  meuExtrato,
  mudarDescontoDoFuncionario,
  quitarContaDoFuncionario,
  receberPagamento,
  relatorioDeConsumo,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  verDescontoDoFuncionario,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let dono: Ator;
let atendente: Ator;
let caixa: Ator;
let sessaoId: number;
let cat: number;
let tipo: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-func-${sufixo}-${++n}`;
const sup = { login: `func.sup.${sufixo}`, senha: SENHA_DE_TESTE };
const ana = { login: `func.ana.${sufixo}`, senha: SENHA_DE_TESTE };
let anaId: number;

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function pedidoEnviado(preco: number) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const p = await salvarProduto(db, gerente, { nome: `Func ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente");
  dono = await atorDoCargo(db, "dono");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup func ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  anaId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Ana func ${sufixo}`, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  cat = (await salvarCategoria(db, gerente, { nome: `Func ${sufixo}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa func ${sufixo}`, area: "cozinha" })).id;
  const login = `func.cx.${sufixo}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa func ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Func ${sufixo}` })).id;
  sessaoId = (await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() })).sessao!.id;
});
afterAll(async () => {
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-func-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await db.destroy();
});

describe("desconto de funcionário", () => {
  it("15% pelo servidor com a identificação do próprio funcionário; o pedido guarda quem e quanto", async () => {
    const pedidoId = await pedidoEnviado(4000);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: ana.login, senha: "errada-123" }, chave: ch() }))).message).toMatch(/incorretos/);
    const c = await aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: ana, chave: ch() });
    expect(c).toMatchObject({ desconto: { tipo: "funcionario", porcento: 15, centavos: 600 }, totalCentavos: 3400 });
    const d = (await sql<{ funcionario_id: number; por: number; porcento: number }>`SELECT funcionario_id, por, porcento FROM pedido_desconto WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!;
    expect(d).toEqual({ funcionario_id: anaId, por: caixa.usuarioId, porcento: 15 });
  });

  it("vale o maior: promoção de 10% perde para os 15%; desconto de 20% fica", async () => {
    // RC-13: lanche de R$ 40,00; promoção 10% = R$ 36,00; funcionário 15% = R$ 34,00; vale R$ 34,00.
    const a = await pedidoEnviado(4000);
    await aplicarDesconto(db, caixa, { pedidoId: a, tipo: "porcento", porcento: 10, motivo: "Promoção", autorizacao: sup, chave: ch() });
    const c = await aplicarDescontoFuncionario(db, caixa, { pedidoId: a, identificacao: ana, chave: ch() });
    expect(c.totalCentavos).toBe(3400);
    expect(c.desconto!.motivo).toMatch(/maior que o desconto anterior de R\$ 4,00/);
    const b = await pedidoEnviado(4000);
    await aplicarDesconto(db, caixa, { pedidoId: b, tipo: "porcento", porcento: 20, motivo: "Promoção", autorizacao: sup, chave: ch() });
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId: b, identificacao: ana, chave: ch() }))).message).toMatch(/vale o maior/);
    expect((await calcularConta(db, b)).totalCentavos).toBe(3200);
  });

  it("ninguém na própria compra; funcionário inativo não tem desconto", async () => {
    const pedidoId = await pedidoEnviado(1000);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login: caixa.login, senha: SENHA_DE_TESTE }, chave: ch() }))).message).toMatch(/própria compra/);
    const login = `func.inativo.${sufixo}`;
    const u = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Inativo ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    await desligarUsuario(db, gerente, u.id);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: { login, senha: SENHA_DE_TESTE }, chave: ch() }))).codigo).toBe("sem_permissao");
    expect((await calcularConta(db, pedidoId)).desconto).toBeNull();
  });

  it("o percentual é do dono e do administrador; mudar não muda pedido antigo", async () => {
    const antigo = await pedidoEnviado(1000);
    await aplicarDescontoFuncionario(db, caixa, { pedidoId: antigo, identificacao: ana, chave: ch() });
    expect((await verDescontoDoFuncionario(db, gerente)).podeMudar).toBe(false);
    expect((await erroDe(mudarDescontoDoFuncionario(db, gerente, { porcento: 20 }))).codigo).toBe("sem_permissao");
    try {
      await mudarDescontoDoFuncionario(db, dono, { porcento: 20 });
      const novo = await pedidoEnviado(1000);
      expect((await aplicarDescontoFuncionario(db, caixa, { pedidoId: novo, identificacao: ana, chave: ch() })).totalCentavos).toBe(800);
      expect((await calcularConta(db, antigo)).totalCentavos).toBe(850);
    } finally {
      await mudarDescontoDoFuncionario(db, dono, { porcento: 15 });
    }
  });
});

describe("conta do funcionário", () => {
  it("vai para a conta com a identificação dele; extrato; quitação em partes no caixa; nunca mais do que deve", async () => {
    const pedidoId = await pedidoEnviado(2000);
    await aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: ana, chave: ch() });
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 1700, chave: ch() }))).codigo).toBe("dados_invalidos");
    const antes = (await extratoDoFuncionario(db, dono, { login: ana.login })).saldoCentavos;
    const c = await receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 1700, funcionario: ana, chave: ch() });
    expect(c.quitada).toBe(true);
    const ex = await extratoDoFuncionario(db, dono, { login: ana.login });
    expect(ex.saldoCentavos - antes).toBe(1700);
    // O caixa vê só nome e saldo (os itens não), e a consulta fica na auditoria.
    const peloCaixa = await extratoDoFuncionario(db, caixa, { login: ana.login });
    expect(peloCaixa).toMatchObject({ saldoCentavos: ex.saldoCentavos, lancamentos: [] });
    expect(ex.lancamentos[0]).toMatchObject({ tipo: "compra", pedidoId, descontoPorcento: 15, valorCentavos: 1700 });
    // A Ana vê o próprio extrato.
    const anaAtor = await atorDoCargo(db, "atendente", ana.login);
    expect((await meuExtrato(db, anaAtor)).saldoCentavos).toBe(ex.saldoCentavos);
    // Quitação em partes, com dinheiro entrando na gaveta.
    const gaveta = await dinheiroEsperado(db, sessaoId);
    await quitarContaDoFuncionario(db, caixa, { funcionarioId: anaId, forma: "dinheiro", valorCentavos: 1000, recebidoCentavos: 1000, chave: ch() });
    expect((await dinheiroEsperado(db, sessaoId)) - gaveta).toBe(1000);
    const depois = await extratoDoFuncionario(db, dono, { login: ana.login });
    expect(depois.saldoCentavos).toBe(ex.saldoCentavos - 1000);
    expect((await erroDe(quitarContaDoFuncionario(db, caixa, { funcionarioId: anaId, forma: "pix", valorCentavos: depois.saldoCentavos + 1, chave: ch() }))).message).toMatch(/maior do que ele deve/);
    // Duas quitações ao mesmo tempo que juntas passam do saldo: só uma entra.
    const r = await Promise.allSettled([
      quitarContaDoFuncionario(db, caixa, { funcionarioId: anaId, forma: "pix", valorCentavos: depois.saldoCentavos, chave: ch() }),
      quitarContaDoFuncionario(db, caixa, { funcionarioId: anaId, forma: "pix", valorCentavos: depois.saldoCentavos, chave: ch() }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await extratoDoFuncionario(db, caixa, { login: ana.login })).saldoCentavos).toBe(0);
  });

  it("ninguém lança na conta de si mesmo nem quita a própria conta", async () => {
    const pedidoId = await pedidoEnviado(500);
    expect((await erroDe(receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 500, funcionario: { login: caixa.login, senha: SENHA_DE_TESTE }, chave: ch() }))).message).toMatch(/própria compra/);
    expect((await erroDe(quitarContaDoFuncionario(db, caixa, { funcionarioId: caixa.usuarioId, forma: "pix", valorCentavos: 1, chave: ch() }))).message).toMatch(/própria conta/);
  });

  it("relatório do mês para os sócios e o financeiro; o atendente e o gerente (não sócio) não veem", async () => {
    const agora = new Date();
    const mes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(agora).slice(0, 7);
    const linhas = await relatorioDeConsumo(db, dono, { mes });
    const minha = linhas.find((x) => x.funcionarioId === anaId)!;
    expect(minha.compras).toBeGreaterThanOrEqual(4);
    expect(minha.descontoCentavos).toBeGreaterThan(0);
    expect(minha.naContaCentavos).toBe(1700);
    expect(minha.quitadoCentavos).toBe(1700);
    expect(minha.saldoCentavos).toBe(0);
    expect((await relatorioDeConsumo(db, await atorDoCargo(db, "financeiro"), { mes })).length).toBe(linhas.length);
    expect((await erroDe(relatorioDeConsumo(db, atendente, { mes }))).codigo).toBe("sem_permissao");
    // A conta do funcionário é dado do financeiro (decisão 0044): o gerente (não sócio) não vê o relatório nem o extrato.
    expect((await erroDe(relatorioDeConsumo(db, gerente, { mes }))).codigo).toBe("sem_permissao");
    expect((await erroDe(extratoDoFuncionario(db, gerente, { login: ana.login }))).codigo).toBe("sem_permissao");
    await expect(sql`DELETE FROM funcionario_conta_quitacao`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE funcionario_desconto_config SET porcento = 1`.execute(db)).rejects.toThrow();
  });

describe("revisão da parte 4", () => {
  it("estorno de compra na conta não deixa o saldo negativo; vale o maior nas duas direções; dono, administrador e quem não tem cargo ficam de fora", async () => {
    const login = `func.beto.${sufixo}`;
    const beto = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Beto func ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const pedidoId = await pedidoEnviado(1000);
    const c = await receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 1000, funcionario: { login, senha: SENHA_DE_TESTE }, chave: ch() });
    await quitarContaDoFuncionario(db, caixa, { funcionarioId: beto.id, forma: "pix", valorCentavos: 1000, chave: ch() });
    expect((await erroDe(estornarPagamento(db, caixa, { pagamentoId: c.pagamentos[0]!.id, motivo: "Errado", autorizacao: sup }))).message).toMatch(/estorne a quitação antes/);
    // Vale o maior ao contrário: com os 15% de funcionário, 5% comum não entra.
    const p2 = await pedidoEnviado(4000);
    await aplicarDescontoFuncionario(db, caixa, { pedidoId: p2, identificacao: ana, chave: ch() });
    expect((await erroDe(aplicarDesconto(db, caixa, { pedidoId: p2, tipo: "porcento", porcento: 5, motivo: "Promo", autorizacao: sup, chave: ch() }))).message).toMatch(/vale o maior/);
    expect((await calcularConta(db, p2)).totalCentavos).toBe(3400);
    // Sócios: só a senha não basta (o sócio gerente também, decisão 0041).
    const p3 = await pedidoEnviado(1000);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId: p3, identificacao: { login: "dono", senha: SENHA_DE_TESTE }, chave: ch() }))).message).toMatch(/digite também os 6 números do aplicativo autenticador/);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId: p3, identificacao: { login: "gerente.geral", senha: SENHA_DE_TESTE }, chave: ch() }))).message).toMatch(/digite também os 6 números do aplicativo autenticador/);
    // Ativo sem cargo: não vale.
    const semCargo = `func.semcargo.${sufixo}`;
    const u = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sem cargo ${sufixo}`, login: semCargo, senha: SENHA_DE_TESTE, cargo: "atendente" });
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${gerente.usuarioId} WHERE usuario_id = ${u.id}`.execute(db);
    expect((await erroDe(aplicarDescontoFuncionario(db, caixa, { pedidoId: p3, identificacao: { login: semCargo, senha: SENHA_DE_TESTE }, chave: ch() }))).message).toMatch(/sem cargo ativo/);
  });
});
});
