/**
 * Pagar na entrega (E29 parte 5, decisão 0073, H60 a H72; RC-14, RC-13 e RC-08), contra PostgreSQL real e só com dados
 * fictícios. Regra crítica de DINHEIRO e de PAGAMENTO.
 * Cobre: a chave geral desligada por padrão, só os sócios ligam (no servidor e no banco); as regras contra pedido falso
 * (conta, histórico, máximo, um em aberto) no servidor e no banco; o pedido vai para a cozinha sem Pago e com UMA baixa
 * (RC-01); o motoboy registra o que recebeu (centavos, troco) e isso NÃO marca Pago; nunca Pago pelo motoboy nem pela loja;
 * Pago só pelo caixa com o caixa aberto, e nunca por quem entregou (dois cargos); idempotência (Pago duas vezes, reenvio
 * sem sinal do motoboy); concorrência sem impasse (40P01); a prestação não fecha sem receber (ou registrar a falta); a falta
 * avisa e não apaga; cancelado depois de entregue (não cancela, nada some); o motoboy na rua (não cancela); nada é apagado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ESTOQUE_OCUPADO_NO_PAGAR,
  abrirCaixa,
  abrirRetiradas,
  aceitarSaida,
  cadastrarEstacao,
  calcularConta,
  cancelarPedidoOnlinePago,
  decidirPedidoDeVinculo,
  ligarContaAoConvenio,
  contaDaSessao,
  copiaDosDadosDaConta,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  pedirCodigoDeEntrada,
  salvarPresente,
  salvarRegrasDoClube,
  tratarAvisoPix,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  chaveDaEntrega,
  codigoDaEntrega,
  CODIGO_DE_TESTE,
  configDaLojaOnline,
  conferirEstoque,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  darCargo,
  dinheiroDosClientes,
  dinheiroEsperado,
  entrar,
  entregarRetirada,
  fichaDoMembro,
  fecharPrestacao,
  liberarCodigo,
  decidirPagarNaEntrega,
  liberarPagarNaEntrega,
  NA_ENTREGA_INDISPONIVEL,
  paraDecidirDoPagarNaEntrega,
  minhasEntregas,
  montarSaida,
  pagarPedidoOnline,
  passoNaEntrega,
  pegarRetirada,
  previaDaPrestacao,
  ProvedorPixSimulado,
  receberDoMotoboy,
  registrarFaltaDoMotoboy,
  registrarEntrada,
  definirLinhas,
  revisarPedidoOnline,
  revogarEstacao,
  sairComASaida,
  salvarBairroDaLojaOnline,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPagarNaEntrega,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  suspensoesDoPagarNaEntrega,
  tocarItens,
  trocarCargoAtivo,
  verExpedicao,
  verPedidoOnline,
  type Ator,
  type PreviaDaPrestacao,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { resumoDoTelefoneNaEntrega } from "../src/loja-na-entrega-telefone";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, complementoDeTeste, prepararDados, sessaoDeTeste, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let socio: Ator;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let caixa2: Ator;
let unidadeId: number;
let burger: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const LIGADO = { pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 };
const DESLIGADO = { pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 };
const ENDERECO = { rua: "Rua do Pagar na Entrega Fictícia", numero: "77", complemento: "Casa 2", referencia: "Perto do mercado", cep: "36099124" };
/** O burger (R$ 25,00) mais a taxa do bairro (R$ 5,00). */
const TOTAL = 3000;

async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `e29p5.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}
/** Um caixa novo com o caixa aberto (a sessão de caixa dele). */
async function caixaAberto(quem?: Ator): Promise<Ator> {
  const a = quem ?? (await pessoa("caixa"));
  const t = (await criarTerminal(db, socio, { nome: nome("Terminal na entrega") })).id;
  await abrirCaixa(db, a, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: `na-entrega-${randomUUID()}` });
  return a;
}
async function sessaoDe(a: Ator): Promise<number> {
  return (await sql<{ id: number }>`SELECT id FROM caixa_sessao WHERE operador_id = ${a.usuarioId} AND fechada_em IS NULL ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
}
/** Uma conta de cliente fictícia (o e-mail confirmado pelo código de entrada é o da conta). */
/** O segredo da sessão de cada conta criada aqui (o "Pagar" da conta precisa dele desde a 0133, Portão 3, M1). */
const segredos = new Map<number, string>();
async function contaNova(telefone = telefoneDeTeste()): Promise<number> {
  const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${conta}, 'Lia Na Entrega Fictícia', ${`na.entrega.${randomUUID()}@exemplo.com`}, ${telefone})`.execute(db);
  segredos.set(conta, await sessaoDeTeste(db, conta));
  return conta;
}
const segredoDe = (conta: number | null) => (conta === null ? null : (segredos.get(conta) ?? null));

async function elevadores(): Promise<number[]> {
  return (
    await sql<{ id: number }>`
      SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows.map((r) => r.id);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  unidadeId = socio.unidadeId!;
  atendente = await pessoa("atendente");
  caixa = await caixaAberto();
  caixa2 = await caixaAberto();
  const cat = (await salvarCategoria(db, socio, { nome: `Na entrega ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa na entrega ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "500000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const NOME = `Bairro Na Entrega ${s}`;
  const v = await salvarBairroDaLojaOnline(db, socio, { nome: NOME, taxaCentavos: 500, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === NOME)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  for (const id of await elevadores()) await revogarEstacao(db, socio, id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, socio, { nome: nome("Tablet na entrega") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
}, 120_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // A chave volta a nascer desligada (os outros arquivos não ligam o pagar na entrega).
  await salvarPagarNaEntrega(db, socio, DESLIGADO);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, socio, cozinha.id);
  await loja.destroy();
  await db.destroy();
});

async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("o banco aceitou e era para recusar");
}

const corpoDe = (extra: Record<string, unknown> = {}) => ({
  chave: `na-entrega-${randomUUID()}`,
  receber: "entrega" as const,
  bairroId,
  endereco: ENDERECO,
  itens: [{ produtoId: burger, quantidade: 1 }],
  ...extra,
});
/** "Pagar na entrega" pela loja (o papel erp_loja), com a conta. */
async function pedirNaEntrega(contaId: number | null, naEntrega: Record<string, unknown> = { forma: "dinheiro" }, extra: Record<string, unknown> = {}) {
  const corpo = corpoDe(contaId === null ? { cliente: { nome: "Convidado Fictício", telefone: telefoneDeTeste() }, ...extra } : extra);
  const rev = await revisarPedidoOnline(loja, corpo, { contaId, pagamentoNoAmbiente: true, simulacao: true });
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "na_entrega", naEntrega, totalVistoCentavos: rev.totalCentavos }, { contaId, segredoDaConta: segredoDe(contaId) }, pix);
  const pedidoId = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.pedido_id;
  return { ...r, pedidoId, rev };
}
/** A cozinha termina e o atendente leva ao caixa ("Para sair"). */
async function prontoNoCaixa(pedidoId: number) {
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
  await tocarItens(db, cozinha.token, { ticketItemIds: itens, para: "pronto" });
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  const aviso = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0];
  if (!aviso) throw new Error(`o aviso de pronto do pedido ${pedidoId} não abriu`);
  await pegarRetirada(db, atendente, { retiradaId: aviso.id });
  await entregarRetirada(db, atendente, { retiradaId: aviso.id });
}
const entregaDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
/** Os pedidos na rua com o motoboy (uma saída). */
async function naRua(m: Ator, pedidos: number[]) {
  for (const p of pedidos) await prontoNoCaixa(p);
  const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: pedidos });
  await aceitarSaida(db, m, { saidaId });
  await sairComASaida(db, m, { saidaId });
  const entregas: number[] = [];
  for (const p of pedidos) entregas.push(await entregaDe(p));
  return { saidaId, entregas };
}
const codigoDe = async (entregaId: number) => {
  const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${entregaId}`.execute(db)).rows[0]!.sal;
  return codigoDaEntrega(chaveDaEntrega()!, entregaId, sal);
};
const entregue = async (m: Ator, entregaId: number, recebimento?: Record<string, unknown>, chave: string = randomUUID()) =>
  passoNaEntrega(db, m, { entregaId, passo: "entregue", codigo: await codigoDe(entregaId), chave, ...(recebimento ? { recebimento } : {}) });
const receber = (quem: Ator, entregaId: number, extra: Record<string, unknown> = {}, chave: string = randomUUID(), opcoes: { exigirTurno?: boolean } = {}) =>
  receberDoMotoboy(db, quem, { chave, entregaId, forma: "dinheiro", valorVistoCentavos: TOTAL, ...extra }, opcoes);
const fechar = (quem: Ator, p: PreviaDaPrestacao, chave: string = randomUUID()) =>
  fecharPrestacao(db, quem, { chave, motoboyId: p.motoboyId, modo: p.modo, saidaId: p.saidaId, entregaIds: p.entregas.map((e) => e.entregaId) });
const estado = async (pedidoId: number) =>
  (
    await sql<{ fim: string | null; pagamentos: number; quitadas: number; movimentos: number; tickets: number; recebimentos: number }>`
      SELECT (SELECT f.situacao FROM pedido_fim f WHERE f.pedido_id = ${pedidoId}) AS fim,
        (SELECT count(*)::int FROM pedido_pagamento g WHERE g.pedido_id = ${pedidoId}) AS pagamentos,
        (SELECT count(*)::int FROM pedido_conta_evento c WHERE c.pedido_id = ${pedidoId} AND c.tipo = 'quitada') AS quitadas,
        (SELECT count(DISTINCT r.movimento_id)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS movimentos,
        (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM entrega_recebimento x WHERE x.pedido_id = ${pedidoId}) AS recebimentos`.execute(db)
  ).rows[0]!;
/** O Pix da maquininha: com o número do comprovante (revisão do PR 414, M1). */
const PIX = { forma: "pix", comprovante: "PIX12345" };
const ligar = (extra: Partial<typeof LIGADO> = {}) => salvarPagarNaEntrega(db, socio, { ...LIGADO, ...extra });

describe("a chave geral: desligada por padrão, só os sócios ligam (no servidor e no banco)", () => {
  it("desligada: a loja não oferece, o servidor recusa e o banco recusa; o gerente (não sócio) não liga", async () => {
    await salvarPagarNaEntrega(db, socio, DESLIGADO);
    const conta = await contaNova();
    const corpo = corpoDe();
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, pagamentoNoAmbiente: true, simulacao: true });
    expect(rev.naEntrega).toBeNull();
    const e = await erroDe(pagarPedidoOnline(loja, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredoDe(conta) }, pix));
    expect(e.message).toMatch(/não está aceitando pagar na entrega/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.n).toBe(0);
    // O gerente (não sócio) e o administrador não ligam; a recusa fica na auditoria.
    for (const cargo of ["gerente", "administrador", "caixa", "motoboy"]) expect((await erroDe(salvarPagarNaEntrega(db, await atorDoCargo(db, cargo), LIGADO))).codigo, cargo).toBe("sem_permissao");
    // A regra geral da loja online (gerente) não mexe na chave.
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, prazoExtraMin: 1 });
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
    expect((await configDaLojaOnline(db, unidadeId)).config.pagarNaEntrega).toBe(false);
    // Pelo banco: a linha nova com a chave ligada por quem não é sócio é recusada.
    expect(
      (
        await erroDoBanco(
          sql`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, faixa_minutos, prazo_extra_min, por, pagar_na_entrega)
              VALUES (${unidadeId}, true, true, 0, 30, 0, ${gerente.usuarioId}, true)`.execute(db),
        )
      ).message,
    ).toMatch(/loja_online_config_na_entrega_socio/);
    // O sócio liga; a gestão mostra quem pode mudar.
    const v = await ligar();
    expect(v.config).toMatchObject({ pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 });
    expect(v.podeMudarPagarNaEntrega).toBe(true);
    const aud = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'delivery.pagar_na_entrega' AND resultado = 'recusado'`.execute(db)).rows[0]!.n;
    expect(aud).toBeGreaterThanOrEqual(4);
    // Limites fora da faixa.
    expect((await erroDe(ligar({ naEntregaMaximoCentavos: 500 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(ligar({ naEntregaPedidosAntes: 21 }))).codigo).toBe("dados_invalidos");
  });
});

describe("as regras contra pedido falso (H62), no servidor e no banco", () => {
  it("só com conta; até o máximo; com o histórico pedido; um em aberto por conta e por telefone; sem troco absurdo", async () => {
    await ligar();
    // Convidado: não.
    const corpo = corpoDe({ cliente: { nome: "Convidado Fictício", telefone: telefoneDeTeste() } });
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
    expect(rev.naEntrega).toEqual({ pode: false, motivo: "Para pagar na entrega, entre na sua conta." });
    expect((await erroDe(pedirNaEntrega(null))).message).toMatch(/entre na sua conta/);
    // Troco: para menos que o total, acima de R$ 200,00 de troco, ou fora do dinheiro.
    const conta = await contaNova();
    expect((await erroDe(pedirNaEntrega(conta, { forma: "dinheiro", trocoParaCentavos: TOTAL }))).message).toMatch(/troco é para um valor maior/);
    expect((await erroDe(pedirNaEntrega(conta, { forma: "dinheiro", trocoParaCentavos: TOTAL + 20_001 }))).message).toMatch(/no máximo R\$ 200,00 de troco/);
    expect((await erroDe(pedirNaEntrega(conta, { forma: "cartao", trocoParaCentavos: 5000 }))).codigo).toBe("dados_invalidos");
    // O máximo.
    await ligar({ naEntregaMaximoCentavos: 2000 });
    expect((await erroDe(pedirNaEntrega(conta))).message).toMatch(/até R\$ 20,00/);
    // O histórico: sem pedido concluído, não.
    await ligar({ naEntregaPedidosAntes: 1 });
    expect((await revisarPedidoOnline(loja, corpoDe(), { contaId: conta, pagamentoNoAmbiente: true, simulacao: true })).naEntrega).toMatchObject({ pode: false, motivo: expect.stringMatching(/primeiro pedido/) });
    expect((await erroDe(pedirNaEntrega(conta))).message).toMatch(/depois do seu primeiro pedido/);
    // Um em aberto: o segundo da mesma conta (e de outra conta com o mesmo telefone) é recusado.
    await ligar();
    const tel = telefoneDeTeste();
    const c1 = await contaNova(tel);
    const p1 = await pedirNaEntrega(c1, { forma: "dinheiro", trocoParaCentavos: 5000 });
    expect(p1.pedido.naEntrega).toEqual({ forma: "dinheiro", valorCentavos: TOTAL, trocoParaCentavos: 5000, trocoCentavos: 2000, pago: false });
    expect(p1.pedido.texto).toMatch(/Você paga R\$ 30,00 na entrega, em dinheiro \(troco para R\$ 50,00: o entregador leva R\$ 20,00 de troco\)/);
    // A revisão (só leitura, sem o banco recusar nada) já diz por quê; o "Pagar" recusa; o banco recusa de novo.
    expect((await revisarPedidoOnline(loja, corpoDe(), { contaId: c1, pagamentoNoAmbiente: true, simulacao: true })).naEntrega).toEqual({
      pode: false,
      motivo: "Você já tem um pedido para pagar na entrega a caminho. Assim que ele for entregue e pago, pode fazer outro.",
    });
    expect((await erroDe(pedirNaEntrega(c1))).message).toMatch(/já tem um pedido para pagar na entrega/);
    // Outra conta com o mesmo telefone: a resposta genérica (o pedido em aberto é de outra pessoa; revisão do PR 569, L1).
    expect((await erroDe(pedirNaEntrega(await contaNova(tel)))).message).toBe(NA_ENTREGA_INDISPONIVEL);
    // Pelo banco, direto: o mesmo recusado (uma linha de configuração que não é a que vale, o valor errado, sem conta).
    const o = (await sql<{ id: number; total: number }>`SELECT id, total_centavos AS total FROM loja_pedido WHERE pedido_id = ${p1.pedidoId}`.execute(db)).rows[0]!;
    expect((await erroDoBanco(sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) VALUES (${o.id}, 'pix', ${o.total}, 1)`.execute(db))).message).toMatch(/loja_pedido_na_entrega_desligado/);
    await cancelarTudo(p1.pedidoId);
  });

  it("o banco recusa sozinho o pedido para pagar na entrega fora das regras (chave, conta, valor, Pago, cobrança online)", async () => {
    await ligar();
    const configId = (await configDaLojaOnline(db, unidadeId)).id!;
    // Um pedido online de convidado, pago pelo Pix (o caminho de sempre), não vira pagar na entrega.
    const corpo = corpoDe({ cliente: { nome: "Convidado Fictício", telefone: telefoneDeTeste() } });
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
    await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
    const o = (await sql<{ id: number; total: number }>`SELECT id, total_centavos AS total FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!;
    const direto = (valor: number, config: string = configId) =>
      sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) VALUES (${o.id}, 'pix', ${valor}, ${config}::bigint)`.execute(loja);
    expect((await erroDoBanco(direto(o.total))).message).toMatch(/loja_pedido_na_entrega_pedido/);
    expect((await erroDoBanco(direto(o.total, "1"))).message).toMatch(/loja_pedido_na_entrega_desligado/);
    await salvarPagarNaEntrega(db, socio, DESLIGADO);
    expect((await erroDoBanco(direto(o.total, (await configDaLojaOnline(db, unidadeId)).id!))).message).toMatch(/loja_pedido_na_entrega_desligado/);
    await ligar();
  });
});

/** Cancela pela gerência um pedido para pagar na entrega ainda na loja (sem nada cobrado); por padrão, por motivo da loja (H78). */
async function cancelarTudo(pedidoId: number, aPedidoDoCliente = false) {
  await cancelarPedidoOnlinePago(db, gerente, { pedidoId, motivo: "Teste encerrado", materialServe: true, chave: `cancela-${randomUUID()}`, aPedidoDoCliente }, null);
}

describe("o pedido vai para a cozinha sem Pago, com uma baixa só (RC-01)", () => {
  it("no Pagar: a rodada enviada, a reserva virou consumo uma vez, nenhum Pago, nada cobrado; o caixa e a loja não marcam Pago", async () => {
    await ligar();
    const conta = await contaNova();
    const r = await pedirNaEntrega(conta, { forma: "cartao" });
    expect(r.pedido.situacao).toBe("na_fatura");
    expect(r.pedido.texto).toMatch(/Você paga R\$ 30,00 na entrega, no cartão, na maquininha do entregador. Nada foi cobrado agora./);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: null, pagamentos: 0, quitadas: 0, movimentos: 1, tickets: 1 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${r.pedidoId}`.execute(db)).rows[0]!.n).toBe(0);
    const conta0 = await calcularConta(db, r.pedidoId);
    expect(conta0).toMatchObject({ totalCentavos: TOTAL, pagoCentavos: 0, saldoCentavos: TOTAL, quitada: false });
    // A loja (o papel erp_loja) não grava Pago no caminho do caixa, nem a conta quitada.
    const sessao = await sessaoDe(caixa);
    // Com o recebido (coluna do caixa): a permissão recusa antes (a loja insere só as colunas dela, Segurança S3, migração 0203).
    expect(
      (await erroDoBanco(sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, recebido_centavos, chave, por) VALUES (${r.pedidoId}, ${sessao}, 'dinheiro', ${TOTAL}, ${TOTAL}, ${randomUUID()}, ${caixa.usuarioId})`.execute(loja))).message,
    ).toMatch(/permission denied|permissão negada/);
    // Só com as colunas da loja: o gatilho recusa.
    expect(
      (await erroDoBanco(sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por) VALUES (${r.pedidoId}, ${sessao}, 'dinheiro', ${TOTAL}, ${randomUUID()}, ${caixa.usuarioId})`.execute(loja))).message,
    ).toMatch(/pedido_pagamento_na_entrega|loja pública/);
    // O caixa, pelo banco, sem o recebimento do motoboy: recusado.
    expect(
      (await erroDoBanco(sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, recebido_centavos, chave, por) VALUES (${r.pedidoId}, ${sessao}, 'dinheiro', ${TOTAL}, ${TOTAL}, ${randomUUID()}, ${caixa.usuarioId})`.execute(db))).message,
    ).toMatch(/pedido_pagamento_na_entrega/);
    expect(
      (await erroDoBanco(sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${r.pedidoId}, 'quitada', ${TOTAL}, ${caixa.usuarioId})`.execute(db))).message,
    ).toMatch(/pedido_conta_quitada_na_entrega/);
    // O caminho do caixa de sempre recusa o pedido da loja online.
    expect(await estado(r.pedidoId)).toMatchObject({ pagamentos: 0, quitadas: 0, movimentos: 1 });
    await cancelarTudo(r.pedidoId);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "cancelado", pagamentos: 0 });
  });
});

describe("o motoboy registra o que recebeu (não é Pago) e o caixa marca Pago", () => {
  it("dinheiro com troco: o motoboy vê o valor e o troco; registra quanto recebeu; nada fica Pago; o caixa recebe, marca Pago e o pedido fecha", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await contaNova();
    const r = await pedirNaEntrega(conta, { forma: "dinheiro", trocoParaCentavos: 5000 });
    const x = await naRua(m, [r.pedidoId]);
    const [e] = (await minhasEntregas(db, m)).saidas[0]!.entregas;
    expect(e).toMatchObject({ aReceberCentavos: TOTAL, naEntrega: { forma: "dinheiro", valorCentavos: TOTAL, trocoParaCentavos: 5000, trocoCentavos: 2000 }, recebido: null });
    expect((await verExpedicao(db, caixa)).pedidos.find((p) => p.pedidoId === r.pedidoId)?.naEntrega).toMatchObject({ valorCentavos: TOTAL });
    // Sem dizer o que recebeu: recusado ANTES do código (nenhuma tentativa gasta).
    expect((await erroDe(entregue(m, x.entregas[0]!))).message).toMatch(/Diga como o cliente pagou os R\$ 30,00/);
    expect((await erroDe(entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: 2999 }))).message).toMatch(/deu menos/);
    expect((await erroDe(entregue(m, x.entregas[0]!, { forma: "dinheiro" }))).message).toMatch(/quanto o cliente deu/);
    expect((await erroDe(entregue(m, x.entregas[0]!, { forma: "pix", recebidoCentavos: TOTAL }))).message).toMatch(/só no dinheiro/);
    expect((await erroDe(entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: TOTAL + 20_001 }))).message).toMatch(/Troco acima/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_codigo_tentativa WHERE entrega_id = ${x.entregas[0]!}`.execute(db)).rows[0]!.n).toBe(0);
    // O Entregue com o que recebeu: registrado, e o pedido fica "Entregue, falta o Pago" (nenhum Pago).
    const chave = randomUUID();
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: 5000 }, chave);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: null, pagamentos: 0, quitadas: 0, recebimentos: 1, movimentos: 1, tickets: 1 });
    const rec = (await sql<{ forma: string; valor: number; recebido: number; por: number }>`SELECT forma, valor_centavos AS valor, recebido_centavos AS recebido, por FROM entrega_recebimento WHERE entrega_id = ${x.entregas[0]!}`.execute(db)).rows[0]!;
    expect(rec).toEqual({ forma: "dinheiro", valor: 3000, recebido: 5000, por: m.usuarioId });
    expect((await verExpedicao(db, caixa)).pedidos.find((p) => p.pedidoId === r.pedidoId)?.situacao).toBe("entregue_falta_fechar");
    // O reenvio do mesmo toque (sem sinal) não grava outro recebimento; nem um toque novo.
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: 5000 }, chave);
    await entregue(m, x.entregas[0]!, { forma: "pix" });
    expect(await estado(r.pedidoId)).toMatchObject({ recebimentos: 1, pagamentos: 0 });
    // O cliente vê "Entregue" e ainda o que vai pagar (o caixa ainda não marcou Pago).
    expect((await verPedidoOnline(loja, r.acompanhar))!.naEntrega).toMatchObject({ pago: false });
    // O caixa vê o dinheiro dos clientes a receber (com o troco que o motoboy deu).
    const lista = await dinheiroDosClientes(db, caixa);
    expect(lista.find((y) => y.entregaId === x.entregas[0]!)).toMatchObject({ situacao: "a_receber", valorCentavos: 3000, recebidoCentavos: 5000, trocoCentavos: 2000, forma: "dinheiro" });
    // A prestação não fecha sem receber.
    const prev = await previaDaPrestacao(db, caixa, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId });
    expect(prev.dinheiro).toMatchObject({ pagarNaEntrega: true, aReceberCentavos: TOTAL });
    expect(prev.impedimento).toMatch(/Receba do motoboy o dinheiro dos clientes/);
    expect((await erroDe(fechar(caixa, prev))).message).toMatch(/Receba do motoboy/);
    // O valor visto diferente: recusado sem gravar.
    expect((await erroDe(receber(caixa, x.entregas[0]!, { valorVistoCentavos: 2500 }))).message).toMatch(/O valor deste pedido é R\$ 30,00/);
    // O caixa recebe e marca Pago: o pedido fecha; o dinheiro entra na gaveta pelo valor (o troco o motoboy já devolveu).
    const antesNaGaveta = await dinheiroEsperado(db, await sessaoDe(caixa));
    const chaveDoCaixa = randomUUID();
    const pago = await receber(caixa, x.entregas[0]!, {}, chaveDoCaixa);
    expect(pago).toMatchObject({ fechado: true, repetido: false });
    expect(await dinheiroEsperado(db, await sessaoDe(caixa))).toBe(antesNaGaveta + TOTAL);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1, quitadas: 1, recebimentos: 1, movimentos: 1, tickets: 1 });
    const g = (await sql<{ forma: string; valor: number; recebido: number; por: number; entrega_id: number }>`SELECT forma, valor_centavos AS valor, recebido_centavos AS recebido, por, entrega_id FROM pedido_pagamento WHERE pedido_id = ${r.pedidoId}`.execute(db)).rows[0]!;
    expect(g).toEqual({ forma: "dinheiro", valor: 3000, recebido: 3000, por: caixa.usuarioId, entrega_id: x.entregas[0]! });
    // A nota fiscal é pedida no Pago, como no caixa (E20; uma vez só).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fiscal_documento WHERE pedido_id = ${r.pedidoId}`.execute(db)).rows[0]!.n).toBeLessThanOrEqual(1);
    // Idempotência: o mesmo toque devolve o mesmo; outro toque, "já foi marcado Pago".
    expect(await receber(caixa, x.entregas[0]!, {}, chaveDoCaixa)).toMatchObject({ repetido: true, fechado: true });
    expect((await erroDe(receber(caixa2, x.entregas[0]!))).message).toMatch(/já foi (marcado Pago|fechado)/);
    expect(await estado(r.pedidoId)).toMatchObject({ pagamentos: 1, quitadas: 1 });
    // O cliente vê pago; a prestação fecha.
    expect((await verPedidoOnline(loja, r.acompanhar))!.texto).toMatch(/entregue e pago/);
    const prev2 = await previaDaPrestacao(db, caixa, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId });
    expect(prev2.impedimento).toBeNull();
    expect(prev2.dinheiro.recebimentos[0]).toMatchObject({ situacao: "pago", pago: { forma: "dinheiro" } });
    await fechar(caixa, prev2);
    // Nada muda nem se apaga (RC-17).
    expect((await erroDoBanco(sql`UPDATE entrega_recebimento SET recebido_centavos = 3000 WHERE entrega_id = ${x.entregas[0]!}`.execute(db))).message).toMatch(/RC-17/);
    expect((await erroDoBanco(sql`DELETE FROM entrega_recebimento WHERE entrega_id = ${x.entregas[0]!}`.execute(db))).message).toMatch(/RC-17/);
    expect((await erroDoBanco(sql`DELETE FROM loja_pedido_na_entrega`.execute(db))).message).toMatch(/RC-17/);
  });

  it("cartão na maquininha: o caixa confere o comprovante (bandeira e número); o motoboy e o caixa sem o caixa aberto não marcam Pago", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const r = await pedirNaEntrega(await contaNova(), { forma: "cartao" });
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "cartao" });
    // O motoboy não tem a ação de marcar Pago.
    expect((await erroDe(receber(m, x.entregas[0]!, { forma: "credito", bandeira: "Visa", comprovante: "123456" }))).codigo).toBe("sem_permissao");
    // O caixa sem o caixa aberto: "Abra o caixa".
    const semCaixa = await pessoa("caixa");
    expect((await erroDe(receber(semCaixa, x.entregas[0]!, { forma: "credito", bandeira: "Visa", comprovante: "123456" }))).message).toMatch(/Abra o caixa/);
    // Cartão sem bandeira ou comprovante: recusado.
    expect((await erroDe(receber(caixa, x.entregas[0]!, { forma: "credito" }))).codigo).toBe("dados_invalidos");
    await receber(caixa, x.entregas[0]!, { forma: "debito", bandeira: "Mastercard", comprovante: "987654" });
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1, quitadas: 1 });
    expect((await sql<{ forma: string; bandeira: string; comprovante: string; recebido: number | null }>`SELECT forma, bandeira, comprovante, recebido_centavos AS recebido FROM pedido_pagamento WHERE pedido_id = ${r.pedidoId}`.execute(db)).rows[0]).toEqual({
      forma: "debito",
      bandeira: "Mastercard",
      comprovante: "987654",
      recebido: null,
    });
  });
});

describe("o turno da tela no Pago do motoboy (revisão do PR 795, L-a e L2)", () => {
  it("pela API: sem o turno ou com outro, turno_outro e nada é Pago; resposta perdida, o turno troca e o mesmo toque devolve o que já entrou", async () => {
    await ligar();
    const API = { exigirTurno: true };
    const m = await pessoa("motoboy");
    const cx = await caixaAberto();
    const conta = await contaNova();
    const r = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: TOTAL });
    const turno1 = await sessaoDe(cx);
    // Sem o turno (a aba com o JavaScript antigo) e com o turno de outro caixa: recusado, nada é Pago.
    expect((await erroDe(receber(cx, x.entregas[0]!, {}, randomUUID(), API))).dados).toEqual({ codigo: "turno_outro" });
    expect((await erroDe(receber(cx, x.entregas[0]!, { turno: turno1 + 1000 }, randomUUID(), API))).dados).toEqual({ codigo: "turno_outro" });
    expect(await estado(r.pedidoId)).toMatchObject({ pagamentos: 0 });
    // O Pago entra no turno 1 (e a resposta se perde).
    const chave = randomUUID();
    expect(await receber(cx, x.entregas[0]!, { turno: turno1 }, chave, API)).toMatchObject({ repetido: false, fechado: true });
    // O turno troca: o caixa fecha e abre outro.
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      VALUES (${turno1}, 0, '{}', 0, '{}', ${`teste-l2-fechar-${turno1}`}, ${cx.usuarioId})`.execute(db);
    await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${turno1}`.execute(db);
    await caixaAberto(cx);
    expect(await sessaoDe(cx)).not.toBe(turno1);
    // O novo toque da tela antiga (o mesmo, com o turno 1): "já entrou", e não turno_outro; nada entra de novo.
    expect(await receber(cx, x.entregas[0]!, { turno: turno1 }, chave, API)).toMatchObject({ repetido: true, fechado: true });
    expect(await estado(r.pedidoId)).toMatchObject({ pagamentos: 1 });
  });
});

describe("quem entregou não marca Pago do que entregou (dois cargos), no servidor e no banco", () => {
  it("a pessoa com os cargos Motoboy e Caixa: não recebe nem registra falta do próprio; pelo banco também não; outra pessoa do caixa recebe", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const r = await pedirNaEntrega(await contaNova(), { forma: "pix" });
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "pix" });
    await darCargo(db, await atorDoCargo(db, "administrador"), m.usuarioId, { cargo: "caixa" });
    const login = (await sql<{ login: string }>`SELECT login FROM usuario WHERE id = ${m.usuarioId}`.execute(db)).rows[0]!.login;
    const comoCaixa = await caixaAberto(await trocarCargoAtivo(db, (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, { cargo: "caixa" }));
    expect((await dinheiroDosClientes(db, comoCaixa)).some((y) => y.entregaId === x.entregas[0]!)).toBe(false);
    expect((await erroDe(receber(comoCaixa, x.entregas[0]!, PIX))).message).toMatch(/Quem entregou não confere o próprio dinheiro/);
    expect((await erroDe(registrarFaltaDoMotoboy(db, comoCaixa, { entregaId: x.entregas[0]!, justificativa: "Faltou o comprovante do Pix" }))).message).toMatch(/Quem entregou/);
    const recusa = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'pagamento.marcar_pago' AND resultado = 'recusado' AND usuario_id = ${m.usuarioId}`.execute(db)).rows[0]!.n;
    expect(recusa).toBeGreaterThanOrEqual(1);
    // Pelo banco, na sessão de caixa dele: recusado pelo gatilho.
    expect(
      (
        await erroDoBanco(
          sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, entrega_id)
              VALUES (${r.pedidoId}, ${await sessaoDe(comoCaixa)}, 'pix', ${TOTAL}, ${randomUUID()}, ${m.usuarioId}, ${x.entregas[0]!})`.execute(db),
        )
      ).message,
    ).toMatch(/pedido_pagamento_na_entrega_nao_o_proprio/);
    expect((await erroDoBanco(sql`INSERT INTO entrega_recebimento_falta (entrega_id, justificativa, por) VALUES (${x.entregas[0]!}, 'Faltou o comprovante do Pix', ${m.usuarioId})`.execute(db))).message).toMatch(
      /nao_a_propria/,
    );
    await receber(caixa2, x.entregas[0]!, PIX);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1 });
  });

  it("o banco: o recebimento só pelo motoboy da saída, com o valor do pedido; o Pago só com o valor do recebimento", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const r = await pedirNaEntrega(await contaNova(), { forma: "dinheiro" });
    const x = await naRua(m, [r.pedidoId]);
    const direto = (valor: number, por: number) =>
      sql`INSERT INTO entrega_recebimento (entrega_id, pedido_id, forma, valor_centavos, recebido_centavos, por) VALUES (${x.entregas[0]!}, ${r.pedidoId}, 'dinheiro', ${valor}, ${valor}, ${por})`.execute(db);
    expect((await erroDoBanco(direto(TOTAL, caixa.usuarioId))).message).toMatch(/entrega_recebimento_motoboy/);
    expect((await erroDoBanco(direto(TOTAL - 1, m.usuarioId))).message).toMatch(/entrega_recebimento_valor/);
    // Sem o Entregue, o recebimento é recusado no fim da transação; o Entregue liberado sem código, sem o recebimento, também.
    expect((await erroDoBanco(direto(TOTAL, m.usuarioId))).message).toMatch(/entrega_recebimento_sem_entregue/);
    await liberarCodigo(db, caixa, { entregaId: x.entregas[0]!, tipo: "sem_codigo", motivo: "Cliente confirmou por telefone" });
    expect((await erroDoBanco(sql`INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES (${x.entregas[0]!}, 'entregue', ${m.usuarioId})`.execute(db))).message).toMatch(/entrega_recebimento_falta/);
    await passoNaEntrega(db, m, { entregaId: x.entregas[0]!, passo: "entregue", chave: randomUUID(), recebimento: { forma: "dinheiro", recebidoCentavos: TOTAL } });
    expect(
      (
        await erroDoBanco(
          sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, recebido_centavos, chave, por, entrega_id)
              VALUES (${r.pedidoId}, ${await sessaoDe(caixa)}, 'dinheiro', ${TOTAL - 100}, ${TOTAL - 100}, ${randomUUID()}, ${caixa.usuarioId}, ${x.entregas[0]!})`.execute(db),
        )
      ).message,
    ).toMatch(/não confere com o que o motoboy recebeu/);
    await receber(caixa, x.entregas[0]!);
  });
});

describe("a falta: o dinheiro que não veio fica registrado, avisa e nada se apaga", () => {
  it("o caixa registra a falta (justificativa de 10 letras); a gerência é avisada; a prestação fecha; o pedido espera o Pago e o caixa ainda recebe depois", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const r = await pedirNaEntrega(await contaNova(), { forma: "dinheiro" });
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: TOTAL });
    expect((await erroDe(registrarFaltaDoMotoboy(db, caixa, { entregaId: x.entregas[0]!, justificativa: "faltou 123" }))).codigo).toBe("dados_invalidos");
    const f = await registrarFaltaDoMotoboy(db, caixa, { entregaId: x.entregas[0]!, justificativa: "O motoboy trouxe R$ 20,00 a menos" });
    expect(f).toMatchObject({ situacao: "falta", falta: { justificativa: "O motoboy trouxe R$ 20,00 a menos" } });
    expect(await registrarFaltaDoMotoboy(db, caixa, { entregaId: x.entregas[0]!, justificativa: "De novo, o mesmo toque" })).toMatchObject({ falta: { justificativa: "O motoboy trouxe R$ 20,00 a menos" } });
    const alerta = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'entrega.falta_no_recebimento' AND dados ->> 'entregaId' = ${String(x.entregas[0]!)}`.execute(db)).rows[0]!.n;
    expect(alerta).toBeGreaterThanOrEqual(1);
    const prev = await previaDaPrestacao(db, caixa, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId });
    expect(prev.impedimento).toBeNull();
    await fechar(caixa, prev);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: null, pagamentos: 0 });
    expect((await dinheiroDosClientes(db, caixa)).find((y) => y.entregaId === x.entregas[0]!)).toMatchObject({ situacao: "falta" });
    // O motoboy trouxe o resto: o caixa recebe e o pedido fecha.
    await receber(caixa, x.entregas[0]!);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1 });
    expect((await erroDoBanco(sql`DELETE FROM entrega_recebimento_falta WHERE entrega_id = ${x.entregas[0]!}`.execute(db))).message).toMatch(/RC-17/);
  });
});

describe("cancelado: na loja cancela sem nada cobrado; com o motoboy na rua não; entregue com o dinheiro recebido não (nada some)", () => {
  it("antes do Saí: cancela (movimento compensatório no estoque); na rua: recusa; entregue: recusa e o dinheiro continua a receber", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    // Na rua: não cancela (o motoboy pode já ter recebido sem sinal).
    const r1 = await pedirNaEntrega(await contaNova(), { forma: "dinheiro" });
    const x1 = await naRua(m, [r1.pedidoId]);
    expect((await erroDe(cancelarTudo(r1.pedidoId))).message).toMatch(/O motoboy está na rua com este pedido para pagar na entrega/);
    // Entregue com o dinheiro recebido: não cancela; o recebimento continua e o caixa ainda recebe.
    await entregue(m, x1.entregas[0]!, { forma: "dinheiro", recebidoCentavos: 5000 });
    expect((await erroDe(cancelarTudo(r1.pedidoId))).message).toMatch(/já entregou/);
    expect(await estado(r1.pedidoId)).toMatchObject({ fim: null, recebimentos: 1, movimentos: 1 });
    await receber(caixa, x1.entregas[0]!);
    expect(await estado(r1.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1 });
    // Antes do Saí: cancela; nenhum Pago; o estoque volta por movimento compensatório (o afterEach confere o saldo).
    const r2 = await pedirNaEntrega(await contaNova(), { forma: "dinheiro" });
    await prontoNoCaixa(r2.pedidoId);
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [r2.pedidoId] });
    await aceitarSaida(db, m, { saidaId });
    await cancelarTudo(r2.pedidoId);
    expect(await estado(r2.pedidoId)).toMatchObject({ fim: "cancelado", pagamentos: 0, recebimentos: 0 });
    const compensa = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item_cancelamento c JOIN pedido_item i ON i.id = c.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${r2.pedidoId}`.execute(db)).rows[0]!.n;
    expect(compensa).toBe(1);
    // O motoboy vê "Cancelado pela loja: traga de volta" e não consegue registrar recebimento.
    expect((await minhasEntregas(db, m)).saidas.find((y) => y.saidaId === saidaId)!.entregas[0]!.situacao).toBe("cancelada");
    expect((await verPedidoOnline(loja, r2.acompanhar))!.texto).toMatch(/cancelou este pedido. Nada foi cobrado de você.$/);
  });
});

describe("concorrência: zero impasse (40P01), um Pago só", () => {
  it("dois caixas recebendo o mesmo pedido ao mesmo tempo (10 rodadas): um Pago só, o outro ouve quem marcou", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    for (let i = 0; i < 10; i++) {
      const r = await pedirNaEntrega(await contaNova(), { forma: "pix" });
      const x = await naRua(m, [r.pedidoId]);
      await entregue(m, x.entregas[0]!, { forma: "pix" });
      const res = await Promise.allSettled([receber(caixa, x.entregas[0]!, PIX), receber(caixa2, x.entregas[0]!, PIX)]);
      const erros = res.filter((y) => y.status === "rejected").map((y) => (y as PromiseRejectedResult).reason as { code?: string; message: string });
      expect(erros.filter((e) => e.code === "40P01" || /Atualize a tela/.test(e.message))).toEqual([]);
      expect(res.filter((y) => y.status === "fulfilled")).toHaveLength(1);
      expect(erros[0]!.message).toMatch(/já foi (marcado Pago|fechado)/);
      expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1, quitadas: 1 });
    }
  });

  it("o Pago e o fechamento da prestação ao mesmo tempo; o Entregue repetido e o Pago ao mesmo tempo (10 rodadas cada)", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    for (let i = 0; i < 10; i++) {
      const r = await pedirNaEntrega(await contaNova(), { forma: "dinheiro" });
      const x = await naRua(m, [r.pedidoId]);
      const chave = randomUUID();
      await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: TOTAL }, chave);
      const prev = await previaDaPrestacao(db, caixa2, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId });
      // O Entregue repetido (o reenvio sem sinal), o Pago e a prestação, juntos.
      const res = await Promise.allSettled([entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: TOTAL }, chave), receber(caixa, x.entregas[0]!), fechar(caixa2, prev)]);
      const erros = res.filter((y) => y.status === "rejected").map((y) => (y as PromiseRejectedResult).reason as { code?: string; message: string });
      expect(erros.filter((e) => e.code === "40P01" || /Atualize a tela|mudou agora/.test(e.message))).toEqual([]);
      expect(res[0]!.status).toBe("fulfilled");
      expect(res[1]!.status).toBe("fulfilled");
      // A prestação fecha (o Pago passou antes) ou pede para receber antes (passou antes do Pago): nunca as duas coisas erradas.
      if (res[2]!.status === "rejected") {
        expect(erros.at(-1)!.message).toMatch(/Receba do motoboy/);
        await fechar(caixa2, await previaDaPrestacao(db, caixa2, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId }));
      }
      expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1, quitadas: 1, recebimentos: 1, movimentos: 1 });
    }
  });

  it("dois 'Pagar na entrega' da mesma conta ao mesmo tempo (5 rodadas): um passa, o outro ouve que já há um em aberto", async () => {
    await ligar();
    for (let i = 0; i < 5; i++) {
      const conta = await contaNova();
      const res = await Promise.allSettled([pedirNaEntrega(conta), pedirNaEntrega(conta)]);
      const ok = res.filter((y) => y.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof pedirNaEntrega>>>[];
      const erros = res.filter((y) => y.status === "rejected").map((y) => (y as PromiseRejectedResult).reason as { code?: string; message: string });
      expect(ok).toHaveLength(1);
      expect(erros.filter((e) => e.code === "40P01")).toEqual([]);
      expect(erros[0]!.message).toMatch(/já tem um pedido para pagar na entrega/);
      await cancelarTudo(ok[0]!.value.pedidoId);
    }
  });

  it("o sócio desliga a chave enquanto pedem (5 rodadas): ou o pedido entrou antes, com a versão ligada, ou foi recusado", async () => {
    for (let i = 0; i < 5; i++) {
      await ligar();
      const conta = await contaNova();
      const res = await Promise.allSettled([pedirNaEntrega(conta), salvarPagarNaEntrega(db, socio, DESLIGADO)]);
      expect(res[1]!.status).toBe("fulfilled");
      if (res[0]!.status === "fulfilled") {
        const cfg = (await sql<{ ligada: boolean }>`SELECT c.pagar_na_entrega AS ligada FROM loja_pedido_na_entrega n JOIN loja_online_config c ON c.id = n.config_id JOIN loja_pedido o ON o.id = n.loja_pedido_id WHERE o.pedido_id = ${res[0]!.value.pedidoId}`.execute(db)).rows[0]!;
        expect(cfg.ligada).toBe(true);
        await cancelarTudo(res[0]!.value.pedidoId);
      } else expect(String((res[0] as PromiseRejectedResult).reason.message)).toMatch(/não está aceitando pagar na entrega/);
    }
    await ligar();
  });
});

describe("o histórico: a conta com um pedido concluído pode pagar na entrega", () => {
  it("com 1 pedido concluído exigido: a conta sem histórico não pode; depois de um pedido fechado (pago e entregue), pode", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await contaNova();
    const r = await pedirNaEntrega(conta, { forma: "pix" });
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "pix" });
    await ligar({ naEntregaPedidosAntes: 1 });
    // Entregue, mas ainda sem o Pago: não conta como concluído (e ainda está em aberto).
    expect((await erroDe(pedirNaEntrega(conta))).message).toMatch(/a caminho|primeiro pedido/);
    await receber(caixa, x.entregas[0]!, PIX);
    const r2 = await pedirNaEntrega(conta);
    expect(r2.pedido.naEntrega).toMatchObject({ forma: "dinheiro", valorCentavos: TOTAL });
    expect((await erroDe(pedirNaEntrega(await contaNova()))).message).toMatch(/primeiro pedido/);
    await cancelarTudo(r2.pedidoId);
    await ligar();
  });
});

describe("revisão do PR 414: a forma diferente, o comprovante, a conta suspensa, a prestação no banco, os pontos", () => {
  it("M1: o caixa marca outra forma só com o porquê (avisa a gerência e o financeiro); o Pix da maquininha pede o comprovante; nunca o número do cartão", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const r = await pedirNaEntrega(await contaNova(), { forma: "dinheiro" });
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: TOTAL });
    const gaveta = await dinheiroEsperado(db, await sessaoDe(caixa));
    // Pix sem comprovante; comprovante com cara de número de cartão; outra forma sem o porquê (ou com porquê curto).
    expect((await erroDe(receber(caixa, x.entregas[0]!, { forma: "pix" }))).message).toMatch(/número do comprovante/);
    expect((await erroDe(receber(caixa, x.entregas[0]!, { forma: "pix", comprovante: "4111111111111111" }))).message).toMatch(/parece o número do cartão/);
    expect((await erroDe(receber(caixa, x.entregas[0]!, PIX))).message).toMatch(/O motoboy registrou dinheiro. Para marcar outra forma, escreva o porquê/);
    expect((await erroDe(receber(caixa, x.entregas[0]!, { ...PIX, justificativa: "pix 123" }))).message).toMatch(/escreva o porquê/);
    // A justificativa sem a forma diferente: recusada.
    expect((await erroDe(receber(caixa, x.entregas[0]!, { justificativa: "O cliente pagou certinho" }))).message).toMatch(/só quando a forma é diferente/);
    // Pelo banco: o Pago em Pix sem a justificativa gravada, e sem o comprovante, recusados.
    const caixa2Sessao = await sessaoDe(caixa2);
    const direto = (comprovante: string | null) =>
      sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, comprovante, valor_centavos, chave, por, entrega_id)
          VALUES (${r.pedidoId}, ${caixa2Sessao}, 'pix', ${comprovante}, ${TOTAL}, ${randomUUID()}, ${caixa2.usuarioId}, ${x.entregas[0]!})`.execute(db);
    expect((await erroDoBanco(direto(null))).message).toMatch(/pedido_pagamento_na_entrega_comprovante/);
    expect((await erroDoBanco(direto("PIX55555"))).message).toMatch(/pedido_pagamento_na_entrega_forma/);
    // Com o porquê: Pago em Pix; a gaveta não muda (o dinheiro não entrou) e a gerência e o financeiro são avisados.
    await receber(caixa, x.entregas[0]!, { ...PIX, justificativa: "O cliente pagou no Pix na hora, o motoboy marcou dinheiro" });
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1 });
    expect(await dinheiroEsperado(db, await sessaoDe(caixa))).toBe(gaveta);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'entrega.forma_diferente' AND dados ->> 'entregaId' = ${String(x.entregas[0]!)}`.execute(db)).rows[0]!.n).toBeGreaterThanOrEqual(1);
    expect((await sql<{ f: string; j: string }>`SELECT forma_caixa AS f, justificativa AS j FROM entrega_recebimento_forma_diferente WHERE entrega_id = ${x.entregas[0]!}`.execute(db)).rows[0]).toEqual({
      f: "pix",
      j: "O cliente pagou no Pix na hora, o motoboy marcou dinheiro",
    });
    expect((await erroDoBanco(sql`DELETE FROM entrega_recebimento_forma_diferente WHERE entrega_id = ${x.entregas[0]!}`.execute(db))).message).toMatch(/RC-17/);
  });

  it("M2: três pedidos: o não entregue cancelado suspende a conta e o telefone (servidor e banco); só o sócio libera, com o motivo; aí a conta volta", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const tel = telefoneDeTeste();
    const conta = await contaNova(tel);
    // 1º pedido: o motoboy não entrega (cliente ausente) e a gerência cancela.
    const p1 = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const x = await naRua(m, [p1.pedidoId]);
    await passoNaEntrega(db, m, { entregaId: x.entregas[0]!, passo: "nao_entregue", motivo: "ausente" });
    await cancelarTudo(p1.pedidoId);
    // 2º pedido: recusado (a conta, e outra conta com o mesmo telefone); a revisão já diz por quê; o banco também diz.
    expect((await erroDe(pedirNaEntrega(conta))).message).toMatch(/suspenso para esta conta/);
    // Outra conta com o mesmo telefone: a resposta genérica (o problema é de outra pessoa; revisão do PR 569, L1).
    expect((await erroDe(pedirNaEntrega(await contaNova(tel)))).message).toBe(NA_ENTREGA_INDISPONIVEL);
    expect((await revisarPedidoOnline(loja, corpoDe(), { contaId: conta, pagamentoNoAmbiente: true, simulacao: true })).naEntrega).toMatchObject({ pode: false, motivo: expect.stringMatching(/suspenso/) });
    // Desde a 0143, a suspensão pelo telefone é pelo resumo (a loja só pergunta pela função da revisão do carrinho).
    expect((await sql<{ s: boolean }>`SELECT loja_na_entrega_suspensa(${conta}, NULL, NULL) AS s`.execute(db)).rows[0]!.s).toBe(true);
    expect((await sql<{ s: boolean }>`SELECT loja_na_entrega_suspensa(NULL, ${resumoDoTelefoneNaEntrega(tel)}, NULL) AS s`.execute(db)).rows[0]!.s).toBe(true);
    expect((await sql<{ s: boolean }>`SELECT suspensa AS s FROM loja_na_entrega_da_conta(${conta}, NULL)`.execute(loja)).rows[0]!.s).toBe(true);
    // O banco recusa sozinho: um pedido online da conta gravado direto (sem o domínio) não vira pagar na entrega.
    const configId = (await configDaLojaOnline(db, unidadeId)).id!;
    expect(
      (
        await erroDoBanco(
          db.transaction().execute(async (trx) => {
            const ped = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidadeId}, 'retirada', 'delivery', 'Lia', ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
            const o = (
              await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
                VALUES (${ped}, ${`direto-${randomUUID()}`}, ${conta}, 'entrega', ${bairroId}, 2500, 500, 0, ${TOTAL}) RETURNING id`.execute(trx)
            ).rows[0]!.id;
            await sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone) VALUES (${o}, 'Lia Na Entrega Fictícia', ${tel})`.execute(trx);
            await sql`INSERT INTO loja_na_entrega_telefone (loja_pedido_id, resumo) VALUES (${o}, ${resumoDoTelefoneNaEntrega(tel)})`.execute(trx);
            await sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id) VALUES (${o}, 'dinheiro', ${TOTAL}, ${configId}::bigint)`.execute(trx);
          }),
        )
      ).message,
    ).toMatch(/loja_pedido_na_entrega_suspensa/);
    // Quem não é sócio não vê nem libera (servidor e banco); a liberação precisa do motivo.
    const lp = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id = ${p1.pedidoId}`.execute(db)).rows[0]!.id;
    for (const cargo of ["gerente", "administrador", "caixa"]) {
      expect((await erroDe(suspensoesDoPagarNaEntrega(db, await atorDoCargo(db, cargo)))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(liberarPagarNaEntrega(db, await atorDoCargo(db, cargo), { lojaPedidoId: lp, motivo: "Cliente confirmou por telefone" }))).codigo, cargo).toBe("sem_permissao");
    }
    expect((await erroDoBanco(sql`INSERT INTO loja_na_entrega_liberacao (loja_pedido_id, motivo, por) VALUES (${lp}, 'Cliente confirmou por telefone', ${gerente.usuarioId})`.execute(db))).message).toMatch(/loja_na_entrega_liberacao_socio/);
    expect((await erroDe(liberarPagarNaEntrega(db, socio, { lojaPedidoId: lp, motivo: "ok 123" }))).codigo).toBe("dados_invalidos");
    const lista = await suspensoesDoPagarNaEntrega(db, socio);
    expect(lista.find((y) => y.lojaPedidoId === lp)).toMatchObject({ porque: "Não entregue: Cliente ausente" });
    expect(JSON.stringify(lista)).not.toContain(tel);
    expect(await liberarPagarNaEntrega(db, socio, { lojaPedidoId: lp, motivo: "Cliente confirmou por telefone que estava fora" })).toEqual({ lojaPedidoId: lp, repetido: false });
    expect(await liberarPagarNaEntrega(db, socio, { lojaPedidoId: lp, motivo: "De novo, o mesmo toque do sócio" })).toEqual({ lojaPedidoId: lp, repetido: true });
    expect((await suspensoesDoPagarNaEntrega(db, socio)).some((y) => y.lojaPedidoId === lp)).toBe(false);
    // 3º pedido: liberado, passa. O pedido entregue (sem incidente) não se libera.
    const p3 = await pedirNaEntrega(conta);
    const lp3 = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id = ${p3.pedidoId}`.execute(db)).rows[0]!.id;
    expect((await erroDe(liberarPagarNaEntrega(db, socio, { lojaPedidoId: lp3, motivo: "Não há o que liberar aqui" }))).message).toMatch(/não suspendeu/);
    expect((await erroDoBanco(sql`DELETE FROM loja_na_entrega_liberacao WHERE loja_pedido_id = ${lp}`.execute(db))).message).toMatch(/RC-17/);
    await cancelarTudo(p3.pedidoId);
  });

  it("BAIXO 2 e 6: a prestação não aceita, no banco, entrega com dinheiro sem receber; o pedido em aberto é pago depois de a chave desligar; sem Clube, 0 pontos", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const r = await pedirNaEntrega(await contaNova(), { forma: "dinheiro" });
    expect((await sql<{ p: number; v: number | null }>`SELECT clube_pontos AS p, clube_pontos_versao_id AS v FROM loja_pedido WHERE pedido_id = ${r.pedidoId}`.execute(db)).rows[0]).toEqual({ p: 0, v: null });
    const x = await naRua(m, [r.pedidoId]);
    // A chave desliga com o pedido na rua: a entrega, o Pago e a prestação seguem.
    await salvarPagarNaEntrega(db, socio, DESLIGADO);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: TOTAL });
    const e = (await sql<{ saiu: string; fim: string }>`SELECT (SELECT em::text FROM entrega_evento WHERE entrega_id = ${x.entregas[0]!} AND tipo = 'saiu') AS saiu,
      (SELECT em::text FROM entrega_evento WHERE entrega_id = ${x.entregas[0]!} AND tipo = 'entregue') AS fim`.execute(db)).rows[0]!;
    expect(
      (
        await erroDoBanco(
          db.transaction().execute(async (trx) => {
            const id = (await sql<{ id: number }>`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, chave, fechada_por) VALUES (${unidadeId}, ${m.usuarioId}, 'saida', ${x.saidaId}, ${randomUUID()}::uuid, ${caixa.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
            await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, saiu_em, fim_em, regra_versao_id, valor_centavos) VALUES (${x.entregas[0]!}, ${id}, 'entregue', ${bairroId}, ${e.saiu}::timestamptz, ${e.fim}::timestamptz, NULL, NULL)`.execute(trx);
          }),
        )
      ).message,
    ).toMatch(/entrega_prestacao_item_sem_receber/);
    await receber(caixa, x.entregas[0]!);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1 });
    await fechar(caixa, await previaDaPrestacao(db, caixa, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId }));
    await ligar();
  });
});

describe("2ª rodada da revisão do PR 414: sem culpa do cliente, não suspende (H78); os pontos do membro (H75, mudada pela 0190)", () => {
  const suspensa = async (contaId: number) => (await sql<{ s: boolean }>`SELECT suspensa AS s FROM loja_na_entrega_da_conta(${contaId}, NULL)`.execute(loja)).rows[0]!.s;

  it("cancelado por motivo da loja não suspende; a pedido do cliente suspende; o cancelamento sem dizer quem pediu é recusado (servidor e banco)", async () => {
    await ligar();
    const conta = await contaNova();
    const p1 = await pedirNaEntrega(conta);
    // Sem dizer quem pediu: recusado no servidor; no banco, o fim "cancelado" direto também.
    expect((await erroDe(cancelarPedidoOnlinePago(db, gerente, { pedidoId: p1.pedidoId, motivo: "Teste encerrado", materialServe: true, chave: `cancela-${randomUUID()}` }, null))).message).toMatch(
      /a pedido do cliente ou por motivo da loja/,
    );
    expect((await erroDoBanco(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p1.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db))).message).toMatch(/pedido_fim_na_entrega_quem_pediu/);
    // A loja cancela (faltou item): a conta continua podendo pagar na entrega.
    await cancelarTudo(p1.pedidoId, false);
    expect(await suspensa(conta)).toBe(false);
    const p2 = await pedirNaEntrega(conta);
    // O cliente pediu o cancelamento: suspende.
    await cancelarTudo(p2.pedidoId, true);
    expect(await suspensa(conta)).toBe(true);
    expect((await erroDe(pedirNaEntrega(conta))).message).toMatch(/suspenso para esta conta/);
    const lp2 = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id = ${p2.pedidoId}`.execute(db)).rows[0]!.id;
    expect((await suspensoesDoPagarNaEntrega(db, socio)).find((y) => y.lojaPedidoId === lp2)).toMatchObject({ porque: "Cancelado a pedido do cliente" });
    await liberarPagarNaEntrega(db, socio, { lojaPedidoId: lp2, motivo: "Cliente explicou que foi um engano" });
  });

  it("Não entregue com outro motivo não suspende; Não entregue do cliente seguido de entrega e Pago na tentativa seguinte não fica suspenso", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    // "Outro motivo" (o portão do prédio quebrado): não é culpa do cliente.
    const c1 = await contaNova();
    const p1 = await pedirNaEntrega(c1);
    const x1 = await naRua(m, [p1.pedidoId]);
    await passoNaEntrega(db, m, { entregaId: x1.entregas[0]!, passo: "nao_entregue", motivo: "outro", observacao: "A moto quebrou no caminho" });
    await cancelarTudo(p1.pedidoId, false);
    expect(await suspensa(c1)).toBe(false);
    // Cliente ausente na 1ª tentativa: suspenso enquanto o pedido não fecha; na 2ª, entregue e pago: não fica suspenso.
    const c2 = await contaNova();
    const p2 = await pedirNaEntrega(c2, { forma: "pix" });
    const x2 = await naRua(m, [p2.pedidoId]);
    await passoNaEntrega(db, m, { entregaId: x2.entregas[0]!, passo: "nao_entregue", motivo: "ausente" });
    expect(await suspensa(c2)).toBe(true);
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [p2.pedidoId] });
    await aceitarSaida(db, m, { saidaId });
    await sairComASaida(db, m, { saidaId });
    const e2 = await entregaDe(p2.pedidoId);
    await entregue(m, e2, { forma: "pix" });
    expect(await suspensa(c2)).toBe(true);
    await receber(caixa, e2, PIX);
    expect(await estado(p2.pedidoId)).toMatchObject({ fim: "fechado" });
    expect(await suspensa(c2)).toBe(false);
    const p3 = await pedirNaEntrega(c2);
    await cancelarTudo(p3.pedidoId, false);
  });

  it("0190 (antes H75): o membro do Clube com pontos ligados paga na entrega e o pedido grava os pontos do Pagar; o 0 é recusado, com ou sem o pagar na entrega", async () => {
    await ligar();
    const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
    const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 2, pontosValidadeMeses: 12, horarios: TODO_DIA };
    await salvarRegrasDoClube(db, socio, REGRAS);
    try {
      const email = `na.entrega.clube.${randomUUID()}@exemplo.com`;
      const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
      const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: "Membro Na Entrega", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
      if (!r.entrou) throw new Error("não entrou");
      const conta = (await contaDaSessao(loja, r.segredo))!.contaId;
      segredos.set(conta, r.segredo);
      await entrarNoClube(
        loja,
        r.segredo,
        {
          cpf: cpfFicticio(),
          nascimento: "1991-03-15",
          cep: "36010-010",
          endereco: { rua: "Rua do Clube", numero: "9", complemento: complementoDeTeste(), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" },
          aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE },
        },
        { ip: "198.51.100.77" },
      );
      const rev = await revisarPedidoOnline(loja, corpoDe(), { contaId: conta, pagamentoNoAmbiente: true, simulacao: true });
      expect(rev.pontosDoClube).toBeGreaterThan(0);
      const p = await pedirNaEntrega(conta);
      const o = (await sql<{ id: number; total: number; p: number; v: number | null }>`SELECT id, total_centavos AS total, clube_pontos AS p, clube_pontos_versao_id AS v FROM loja_pedido WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!;
      expect({ p: o.p, v: o.v }).toEqual({ p: rev.pontosDoClube, v: (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id });
      // O mesmo membro, um pedido online gravado direto com 0 pontos: o banco recusa já no INSERT (o "0 aceito" da 0110 saiu).
      expect(
        (
          await erroDoBanco(
            db.transaction().execute(async (trx) => {
              const ped = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidadeId}, 'retirada', 'delivery', 'Membro', ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
              await sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
                VALUES (${ped}, ${`direto-${randomUUID()}`}, ${conta}, 'entrega', ${bairroId}, 2500, 500, 0, ${TOTAL})`.execute(trx);
            }),
          )
        ).message,
      ).toMatch(/Pontos do Clube que não conferem/);
      await cancelarTudo(p.pedidoId, false);
    } finally {
      await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
    }
  });
});

describe("3ª rodada da revisão do PR 414: o Outro motivo para os sócios decidirem (H79), a auditoria e o banco no cancelamento (H80)", () => {
  const suspensa = async (contaId: number) => (await sql<{ s: boolean }>`SELECT suspensa AS s FROM loja_na_entrega_da_conta(${contaId}, NULL)`.execute(loja)).rows[0]!.s;
  const lojaPedidoDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;

  it("o Não entregue com Outro motivo avisa a gerência e espera os sócios: suspender suspende (até liberar); não suspender, não; só os sócios decidem", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const c1 = await contaNova();
    const p1 = await pedirNaEntrega(c1);
    const x1 = await naRua(m, [p1.pedidoId]);
    await passoNaEntrega(db, m, { entregaId: x1.entregas[0]!, passo: "nao_entregue", motivo: "outro", observacao: "O cliente pediu para voltar amanhã" });
    const alertas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'entrega.na_entrega_outro_motivo' AND dados ->> 'pedidoId' = ${String(p1.pedidoId)}`.execute(db)).rows[0]!.n;
    expect(alertas).toBe(1);
    expect(await suspensa(c1)).toBe(false);
    const lp1 = await lojaPedidoDe(p1.pedidoId);
    const lista = await paraDecidirDoPagarNaEntrega(db, socio);
    expect(lista.find((y) => y.lojaPedidoId === lp1)).toMatchObject({ observacao: "O cliente pediu para voltar amanhã", motoboy: m.nome });
    // Só os sócios veem e decidem (servidor e banco); o motivo com 10 letras.
    for (const cargo of ["gerente", "administrador", "caixa"]) {
      expect((await erroDe(paraDecidirDoPagarNaEntrega(db, await atorDoCargo(db, cargo)))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(decidirPagarNaEntrega(db, await atorDoCargo(db, cargo), { lojaPedidoId: lp1, suspender: true, motivo: "O cliente sumiu de novo" }))).codigo, cargo).toBe("sem_permissao");
    }
    expect((await erroDoBanco(sql`INSERT INTO loja_na_entrega_decisao (loja_pedido_id, suspende, motivo, por) VALUES (${lp1}, true, 'O cliente sumiu de novo', ${gerente.usuarioId})`.execute(db))).message).toMatch(
      /loja_na_entrega_decisao_socio/,
    );
    expect((await erroDe(decidirPagarNaEntrega(db, socio, { lojaPedidoId: lp1, suspender: true, motivo: "curto 1" }))).codigo).toBe("dados_invalidos");
    // Suspender: a conta fica suspensa; o mesmo toque devolve a mesma decisão; sai da lista; o sócio libera como os outros.
    expect(await decidirPagarNaEntrega(db, socio, { lojaPedidoId: lp1, suspender: true, motivo: "Terceira vez que o cliente pede para voltar" })).toEqual({ lojaPedidoId: lp1, suspende: true, repetido: false });
    expect(await decidirPagarNaEntrega(db, socio, { lojaPedidoId: lp1, suspender: false, motivo: "Mudei de ideia agora mesmo" })).toEqual({ lojaPedidoId: lp1, suspende: true, repetido: true });
    expect(await suspensa(c1)).toBe(true);
    expect((await paraDecidirDoPagarNaEntrega(db, socio)).some((y) => y.lojaPedidoId === lp1)).toBe(false);
    expect((await suspensoesDoPagarNaEntrega(db, socio)).find((y) => y.lojaPedidoId === lp1)?.porque).toBe("Não entregue por outro motivo: os sócios decidiram suspender");
    await cancelarTudo(p1.pedidoId, false);
    await liberarPagarNaEntrega(db, socio, { lojaPedidoId: lp1, motivo: "Conversamos com o cliente pelo telefone" });
    expect(await suspensa(c1)).toBe(false);
    expect((await erroDoBanco(sql`DELETE FROM loja_na_entrega_decisao WHERE loja_pedido_id = ${lp1}`.execute(db))).message).toMatch(/RC-17/);
    // Não suspender: a conta segue podendo pagar na entrega.
    const c2 = await contaNova();
    const p2 = await pedirNaEntrega(c2);
    const x2 = await naRua(m, [p2.pedidoId]);
    await passoNaEntrega(db, m, { entregaId: x2.entregas[0]!, passo: "nao_entregue", motivo: "outro", observacao: "A moto quebrou no caminho" });
    const lp2 = await lojaPedidoDe(p2.pedidoId);
    await decidirPagarNaEntrega(db, socio, { lojaPedidoId: lp2, suspender: false, motivo: "A moto quebrou: não foi culpa do cliente" });
    expect(await suspensa(c2)).toBe(false);
    await cancelarTudo(p2.pedidoId, false);
    // Sem Outro motivo não há o que decidir (servidor e banco).
    const p3 = await pedirNaEntrega(await contaNova());
    const lp3 = await lojaPedidoDe(p3.pedidoId);
    expect((await erroDe(decidirPagarNaEntrega(db, socio, { lojaPedidoId: lp3, suspender: true, motivo: "Não tem o que decidir aqui" }))).message).toMatch(/não tem um Não entregue/);
    expect((await erroDoBanco(sql`INSERT INTO loja_na_entrega_decisao (loja_pedido_id, suspende, motivo, por) VALUES (${lp3}, true, 'Não tem o que decidir aqui', ${socio.usuarioId})`.execute(db))).message).toMatch(
      /loja_na_entrega_decisao_outro/,
    );
    await cancelarTudo(p3.pedidoId, false);
  });

  it("a auditoria do cancelamento guarda quem pediu; o banco confere a linha de quem pediu (pedido para pagar na entrega, o cargo, junto do cancelamento)", async () => {
    await ligar();
    const p1 = await pedirNaEntrega(await contaNova());
    await cancelarTudo(p1.pedidoId, true);
    const aud = (await sql<{ d: { aPedidoDoCliente?: boolean } }>`SELECT detalhes AS d FROM auditoria WHERE acao = 'pagamento_online.devolver' AND alvo_id = ${String(p1.pedidoId)} AND resultado = 'permitido' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.d;
    expect(aud.aPedidoDoCliente).toBe(true);
    // Fora do pedido para pagar na entrega: recusado.
    const corpo = corpoDe({ cliente: { nome: "Convidado Fictício", telefone: telefoneDeTeste() } });
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
    await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
    const pix1 = (await sql<{ id: number; pedido_id: number }>`SELECT id, pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!;
    const naTrx = (lojaPedidoId: number, pedidoId: number, por: number, comFim: boolean) =>
      db.transaction().execute(async (trx) => {
        await sql`INSERT INTO loja_na_entrega_cancelamento (loja_pedido_id, a_pedido_do_cliente, por) VALUES (${lojaPedidoId}, false, ${por})`.execute(trx);
        if (comFim) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${por})`.execute(trx);
      });
    expect((await erroDoBanco(naTrx(pix1.id, pix1.pedido_id, gerente.usuarioId, false))).message).toMatch(/loja_na_entrega_cancelamento_pedido/);
    // Um pedido para pagar na entrega aberto: sem o cancelamento junto, ou por um cargo que não cancela, recusado.
    const p2 = await pedirNaEntrega(await contaNova());
    const lp2 = await lojaPedidoDe(p2.pedidoId);
    expect((await erroDoBanco(naTrx(lp2, p2.pedidoId, gerente.usuarioId, false))).message).toMatch(/loja_na_entrega_cancelamento_junto/);
    expect((await erroDoBanco(naTrx(lp2, p2.pedidoId, caixa.usuarioId, true))).message).toMatch(/loja_na_entrega_cancelamento_cargo/);
    await cancelarTudo(p2.pedidoId, false);
    // Pela transação, não pela hora (revisão do PR 421): um fim "cancelado" de OUTRA transação, mesmo com a hora adiantada (o
    // relógio ajustado), não serve. Gravado sem os gatilhos só para montar o caso.
    const p3 = await pedirNaEntrega(await contaNova());
    const lp3 = await lojaPedidoDe(p3.pedidoId);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${p3.pedidoId}, 'cancelado', ${gerente.usuarioId}, now() + interval '1 hour')`.execute(trx);
    });
    expect((await erroDoBanco(naTrx(lp3, p3.pedidoId, gerente.usuarioId, false))).message).toMatch(/loja_na_entrega_cancelamento_junto/);
  });

  it("o Outro motivo seguido de entrega e Pago numa tentativa seguinte (o pedido fechou) não fica para decidir (H78)", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const p = await pedirNaEntrega(await contaNova(), { forma: "pix" });
    const x = await naRua(m, [p.pedidoId]);
    await passoNaEntrega(db, m, { entregaId: x.entregas[0]!, passo: "nao_entregue", motivo: "outro", observacao: "A moto quebrou no caminho" });
    const lp = await lojaPedidoDe(p.pedidoId);
    expect((await paraDecidirDoPagarNaEntrega(db, socio)).some((y) => y.lojaPedidoId === lp)).toBe(true);
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, m, { saidaId });
    await sairComASaida(db, m, { saidaId });
    const e = await entregaDe(p.pedidoId);
    await entregue(m, e, { forma: "pix" });
    await receber(caixa, e, PIX);
    expect(await estado(p.pedidoId)).toMatchObject({ fim: "fechado" });
    expect((await paraDecidirDoPagarNaEntrega(db, socio)).some((y) => y.lojaPedidoId === lp)).toBe(false);
    expect((await erroDe(decidirPagarNaEntrega(db, socio, { lojaPedidoId: lp, suspender: true, motivo: "Tentando suspender depois de pago" }))).message).toMatch(/não tem um Não entregue/);
    expect((await erroDoBanco(sql`INSERT INTO loja_na_entrega_decisao (loja_pedido_id, suspende, motivo, por) VALUES (${lp}, true, 'Tentando suspender depois de pago', ${socio.usuarioId})`.execute(db))).message).toMatch(
      /loja_na_entrega_decisao_outro/,
    );
  });
});

describe("espera máxima pela trava do estoque no Pagar (plano G3, PR 5): pagar na entrega (o pedido vai para a cozinha no próprio Pagar)", () => {
  /** Outra conexão prende a linha do item do estoque (a carne do burger) até `soltar()`. */
  async function prenderACarne(): Promise<{ soltar: () => Promise<void> }> {
    const item = (await sql<{ id: number }>`SELECT e.id FROM estoque_item e JOIN ingrediente i ON i.id = e.ingrediente_id WHERE i.nome LIKE ${`Carne ${s} %`}`.execute(db)).rows[0]!.id;
    let liberar!: () => void;
    const solto = new Promise<void>((ok) => (liberar = ok));
    let pronto!: () => void;
    const presa = new Promise<void>((ok) => (pronto = ok));
    const fim = db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM estoque_item WHERE id = ${item} FOR UPDATE`.execute(trx);
      pronto();
      await solto;
    });
    await presa;
    return {
      soltar: async () => {
        liberar();
        await fim;
      },
    };
  }
  async function preparar(conta: number) {
    const corpo = corpoDe();
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, pagamentoNoAmbiente: true, simulacao: true });
    const pagar = () => pagarPedidoOnline(loja, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredoDe(conta) }, pix);
    const pedidoDoCarrinho = async () => (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows.map((x) => x.pedido_id);
    return { pagar, pedidoDoCarrinho };
  }
  const ticketsNaOutbox = async (pedidoId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_evento WHERE tipo = 'producao.ticket_criado' AND dados ->> 'pedidoId' = ${String(pedidoId)}`.execute(db)).rows[0]!.n;
  const tudo = async () =>
    (
      await sql<Record<string, number>>`SELECT (SELECT count(*)::int FROM pedido) AS pedidos, (SELECT count(*)::int FROM loja_pedido) AS "lojaPedidos",
        (SELECT count(*)::int FROM loja_pedido_na_entrega) AS "naEntrega", (SELECT count(*)::int FROM loja_na_entrega_telefone) AS telefones,
        (SELECT count(*)::int FROM estoque_reserva) AS reservas, (SELECT count(*)::int FROM estoque_movimento) AS movimentos,
        (SELECT count(*)::int FROM producao_ticket) AS tickets, (SELECT count(*)::int FROM outbox_evento) AS outbox`.execute(db)
    ).rows[0]!;

  it("trava presa MENOS que a espera: o Pagar espera e o pedido vai para a cozinha; uma baixa, um ticket, um evento do ticket", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "2000");
    try {
      await ligar();
      const x = await preparar(await contaNova());
      const trava = await prenderACarne();
      const pagando = x.pagar();
      try {
        for (let k = 0; k < 500; k++) {
          const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE '%FROM estoque_item e %FOR UPDATE OF e%'`.execute(db);
          if (r.rows[0]!.n > 0) break;
          await new Promise((ok) => setTimeout(ok, 20));
        }
      } finally {
        await trava.soltar();
      }
      expect((await pagando).pedido.situacao).toBe("na_fatura");
      const [pedidoId] = await x.pedidoDoCarrinho();
      expect(await estado(pedidoId!)).toMatchObject({ fim: null, pagamentos: 0, movimentos: 1, tickets: 1 });
      expect(await ticketsNaOutbox(pedidoId!)).toBe(1);
      await cancelarTudo(pedidoId!);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("trava presa MAIS que a espera: \"Toque em Pagar de novo\" sem pedido, reserva, baixa, ticket nem outbox; a mesma chave depois vai uma vez só", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "300");
    try {
      await ligar();
      const x = await preparar(await contaNova());
      const antes = await tudo();
      const trava = await prenderACarne();
      try {
        const e = await erroDe(x.pagar());
        expect([e.codigo, e.message, e.dados]).toEqual(["conflito", ESTOQUE_OCUPADO_NO_PAGAR, { motivo: "estoque_ocupado" }]);
        expect(await tudo()).toEqual(antes);
        expect(await x.pedidoDoCarrinho()).toEqual([]);
      } finally {
        await trava.soltar();
      }
      expect((await x.pagar()).pedido.situacao).toBe("na_fatura");
      expect((await x.pagar()).pedido.situacao).toBe("na_fatura");
      const pedidos = await x.pedidoDoCarrinho();
      expect(pedidos).toHaveLength(1);
      expect(await estado(pedidos[0]!)).toMatchObject({ fim: null, pagamentos: 0, movimentos: 1, tickets: 1 });
      expect(await ticketsNaOutbox(pedidos[0]!)).toBe(1);
      await cancelarTudo(pedidos[0]!);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// ---------------------------------------------------------------- pontos do Clube no Pago do caixa (migração 0190, H71)

const TODO_O_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS_DO_CLUBE = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 2, pontosValidadeMeses: 12, horarios: TODO_O_DIA };
/** Uma conta nova que entra no Clube pela loja (dados fictícios). */
async function membroDoClube(): Promise<number> {
  const email = `na.entrega.pontos.${randomUUID()}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: "Membro Pontos Na Entrega", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const conta = (await contaDaSessao(loja, r.segredo))!.contaId;
  segredos.set(conta, r.segredo);
  await entrarNoClube(
    loja,
    r.segredo,
    {
      cpf: cpfFicticio(),
      nascimento: "1990-07-21",
      cep: "36010-010",
      endereco: { rua: "Rua dos Pontos", numero: "12", complemento: complementoDeTeste(), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" },
      aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE },
    },
    // Um IP de documentação só deste arquivo, um por membro: o limite de entradas por IP (20 por dia) é do banco inteiro da suíte.
    { ip: `2001:db8:29e5::${++n}` },
  );
  return conta;
}
type Movimento = { tipo: string; pontos: number; loja_pedido_id: number | null; versao_id: number | null; por: number; meses: number | null; lote_id: number | null };
const movimentosDoPedido = async (lojaPedidoId: number) =>
  (
    await sql<Movimento>`
      SELECT tipo, pontos, loja_pedido_id, versao_id, por, lote_id,
        CASE WHEN expira_em IS NULL OR expira_em = 'infinity' THEN NULL ELSE (extract(year FROM age(expira_em, em)) * 12 + extract(month FROM age(expira_em, em)))::int END AS meses
      FROM clube_ponto_movimento WHERE loja_pedido_id = ${lojaPedidoId} OR lote_id IN (SELECT id FROM clube_ponto_movimento WHERE loja_pedido_id = ${lojaPedidoId}) ORDER BY id`.execute(db)
  ).rows;
const doPedido = async (pedidoId: number) =>
  (await sql<{ id: number; total: number; p: number; v: number | null }>`SELECT id, total_centavos AS total, clube_pontos AS p, clube_pontos_versao_id AS v FROM loja_pedido WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!;
const saldoDe = async (conta: number) => (await sql<{ s: number }>`SELECT clube_pontos_saldo(${conta}) AS s`.execute(db)).rows[0]!.s;
const vigenteAgora = async () => (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id;
/** Os "pontos ganhos" do pedido na cópia dos dados que a própria conta baixa (LGPD; revisão do PR 714, L5). */
const ganhosNaCopia = async (conta: number, pedidoId: number) =>
  (await copiaDosDadosDaConta(loja, segredos.get(conta)!, {})).pedidos.find((x) => x.pedido === pedidoId)!.pontosGanhos;
/** Grava direto no banco sem os gatilhos (só para montar um estado que o caminho de verdade não deixa: o forjado). */
const semGatilhos = (fn: (trx: Banco) => Promise<unknown>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await fn(trx);
  });
/** O Pago do caixa SEM o gatilho do ganho (só neste trecho): o pedido fica pago e sem os pontos, para forjar o ganho. */
async function pagoSemGanho(entregaId: number, total: number) {
  await sql`ALTER TABLE pedido_conta_evento DISABLE TRIGGER pedido_conta_evento_pontos_na_entrega`.execute(db);
  try {
    await receber(caixa, entregaId, { valorVistoCentavos: total });
  } finally {
    await sql`ALTER TABLE pedido_conta_evento ENABLE TRIGGER pedido_conta_evento_pontos_na_entrega`.execute(db);
  }
}

describe("pontos do Clube no pagar na entrega: o ganho no Pago do caixa, uma vez só (migração 0190, H71 e H37)", () => {
  beforeAll(async () => {
    await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
  });
  afterAll(async () => {
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false, pontosPorReal: 0 });
  });

  it("o membro paga na entrega: os pontos do Pagar ficam no pedido; nada entra até o Pago; o Pago do caixa dá o ganho (autor, validade); o toque repetido e outro caixa não dão outro", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    const r = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const o = await doPedido(r.pedidoId);
    // R$ 25,00 com 5% do Clube = R$ 23,75 + R$ 5,00 de taxa; os pontos: 23 reais inteiros x 2 (sem a taxa).
    expect(o).toMatchObject({ total: 2875, p: 46, v: await vigenteAgora() });
    expect(r.rev.pontosDoClube).toBe(46);
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: o.total });
    // Entregue e com o dinheiro na mão do motoboy: ainda não é Pago, nenhum ponto.
    expect(await movimentosDoPedido(o.id)).toEqual([]);
    expect(await saldoDe(conta)).toBe(0);
    // A cópia dos dados da pessoa diz o que o pedido de fato deu (o extrato): nada ainda, mesmo com os 46 previstos no pedido.
    expect(await ganhosNaCopia(conta, r.pedidoId)).toBe(0);
    // H37: a regra muda entre o Pagar e o Pago (3 pontos por real): vale a do Pagar.
    const versaoDoPagar = o.v;
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, pontosPorReal: 3 });
    const chaveDoCaixa = randomUUID();
    expect(await receber(caixa, x.entregas[0]!, { valorVistoCentavos: o.total }, chaveDoCaixa)).toMatchObject({ fechado: true, repetido: false });
    expect(await movimentosDoPedido(o.id)).toEqual([{ tipo: "ganho", pontos: 46, loja_pedido_id: o.id, versao_id: versaoDoPagar, por: caixa.usuarioId, meses: 12, lote_id: null }]);
    expect(await saldoDe(conta)).toBe(46);
    expect(await ganhosNaCopia(conta, r.pedidoId)).toBe(46);
    // O mesmo toque de novo, outro caixa, e um "quitada" a mais gravado direto no banco: um ganho só.
    expect(await receber(caixa, x.entregas[0]!, { valorVistoCentavos: o.total }, chaveDoCaixa)).toMatchObject({ repetido: true });
    expect((await erroDe(receber(caixa2, x.entregas[0]!, { valorVistoCentavos: o.total }))).message).toMatch(/já foi (marcado Pago|fechado)/);
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${r.pedidoId}, 'quitada', ${o.total}, ${caixa.usuarioId})`.execute(db);
    expect((await movimentosDoPedido(o.id)).filter((y) => y.tipo === "ganho")).toHaveLength(1);
    expect(await saldoDe(conta)).toBe(46);
    expect(await estado(r.pedidoId)).toMatchObject({ fim: "fechado", pagamentos: 1, recebimentos: 1, movimentos: 1, tickets: 1 });
    // As regras voltam às do começo (2 pontos por real).
    await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
  });

  it("na ficha do membro (gestão), o pedido para pagar na entrega aparece como \"A pagar na entrega\" e, depois do Pago do caixa, \"Pago na entrega\"", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    const r = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const o = await doPedido(r.pedidoId);
    const naFicha = async () => (await fichaDoMembro(db, socio, { contaId: conta })).compras.find((c) => c.pedidoId === r.pedidoId)!;
    expect(await naFicha()).toMatchObject({ situacao: "A pagar na entrega", pontosGanhos: 0 });
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: o.total });
    expect(await naFicha()).toMatchObject({ situacao: "A pagar na entrega" });
    await receber(caixa, x.entregas[0]!, { valorVistoCentavos: o.total });
    expect(await naFicha()).toMatchObject({ situacao: "Pago na entrega", pontosGanhos: o.p });
    // Nunca o rótulo do convênio (o pedido para pagar na entrega não tem cobrança online).
    expect(JSON.stringify(await fichaDoMembro(db, socio, { contaId: conta }))).not.toContain("Na fatura do convênio");
  });

  it("dois caixas marcando Pago ao mesmo tempo (5 rodadas): um Pago só e um ganho só, sem impasse", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    for (let i = 0; i < 5; i++) {
      const conta = await membroDoClube();
      const r = await pedirNaEntrega(conta, { forma: "pix" });
      const o = await doPedido(r.pedidoId);
      const x = await naRua(m, [r.pedidoId]);
      await entregue(m, x.entregas[0]!, { forma: "pix" });
      const res = await Promise.allSettled([
        receber(caixa, x.entregas[0]!, { ...PIX, valorVistoCentavos: o.total }),
        receber(caixa2, x.entregas[0]!, { ...PIX, valorVistoCentavos: o.total }),
      ]);
      const erros = res.filter((y) => y.status === "rejected").map((y) => (y as PromiseRejectedResult).reason as { code?: string; message: string });
      expect(erros.filter((e) => e.code === "40P01" || /Atualize a tela/.test(e.message))).toEqual([]);
      expect(res.filter((y) => y.status === "fulfilled")).toHaveLength(1);
      const ganhos = (await movimentosDoPedido(o.id)).filter((y) => y.tipo === "ganho");
      const quem = res[0]!.status === "fulfilled" ? caixa : caixa2;
      expect(ganhos).toEqual([expect.objectContaining({ pontos: o.p, por: quem.usuarioId })]);
      expect(await saldoDe(conta)).toBe(o.p);
    }
  });

  it("sem Clube não ganha; com os pontos desligados no Pagar não ganha, mesmo ligando antes do Pago (H42); conta apagada antes do Pago não ganha (H37)", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    // Conta sem Clube: 0 pontos e nada no Pago.
    const semClube = await contaNova();
    const r1 = await pedirNaEntrega(semClube, { forma: "dinheiro" });
    const o1 = await doPedido(r1.pedidoId);
    expect(o1).toMatchObject({ p: 0, v: null });
    // Membro com os pontos desligados no Pagar: 0 pontos; os sócios ligam antes do Pago, e nada entra (sem retroativo).
    const membro = await membroDoClube();
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, pontosPorReal: 0 });
    const r2 = await pedirNaEntrega(membro, { forma: "dinheiro" });
    const o2 = await doPedido(r2.pedidoId);
    expect(o2).toMatchObject({ p: 0, v: null });
    await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    // Membro com pontos, mas a conta é apagada (LGPD, gravado como na exclusão) antes do Pago: o Pago passa e nada entra.
    const apagada = await membroDoClube();
    const r3 = await pedirNaEntrega(apagada, { forma: "dinheiro" });
    const o3 = await doPedido(r3.pedidoId);
    expect(o3.p).toBeGreaterThan(0);
    const x = await naRua(m, [r1.pedidoId, r2.pedidoId, r3.pedidoId]);
    for (const [i, o] of [o1, o2, o3].entries()) await entregue(m, x.entregas[i]!, { forma: "dinheiro", recebidoCentavos: o.total });
    await sql`INSERT INTO cliente_conta_fim (conta_id) VALUES (${apagada})`.execute(db);
    for (const [i, o] of [o1, o2, o3].entries()) {
      await receber(caixa, x.entregas[i]!, { valorVistoCentavos: o.total });
      expect(await movimentosDoPedido(o.id)).toEqual([]);
    }
    expect(await saldoDe(semClube)).toBe(0);
    expect(await saldoDe(membro)).toBe(0);
  });

  it("o banco: o ganho do pagar na entrega só com o Pago do caixa de pé e pelo caixa que marcou (o forjado é recusado; a gestão não grava o extrato)", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    const r = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const o = await doPedido(r.pedidoId);
    const forjar = (por: number) =>
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
        VALUES (${conta}, 'ganho', ${o.p}, ${o.id}, ${o.v}, 'infinity', ${por})`.execute(db);
    // Antes do Pago (o pedido foi para a cozinha, mas ninguém recebeu): recusado.
    expect((await erroDoBanco(forjar(caixa.usuarioId))).message).toMatch(/Ganho de pontos do Clube que não confere com o pedido pago/);
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: o.total });
    expect((await erroDoBanco(forjar(caixa.usuarioId))).message).toMatch(/não confere com o pedido pago/);
    // Um ganho que não é o do pedido (o Pago ainda não existe; e com outro número de pontos).
    expect(
      (
        await erroDoBanco(
          sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
            VALUES (${conta}, 'ganho', ${o.p + 10}, ${o.id}, ${o.v}, 'infinity', ${caixa.usuarioId})`.execute(db),
        )
      ).message,
    ).toMatch(/não confere com o pedido pago/);
    // A gestão (erp_app) não grava no extrato.
    const app = await bancoDoPapel(db, "erp_app");
    try {
      expect((await erroDoBanco(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por) VALUES (${conta}, 'ganho', ${o.p}, ${o.id}, ${o.v}, 'infinity', ${caixa.usuarioId})`.execute(app))).message).toMatch(/permission denied|permissão negada/);
    } finally {
      await app.destroy();
    }
    // O Pago do caixa: o ganho entra (pelo gatilho); outro ganho, mesmo por quem marcou, não entra (um por pedido).
    await receber(caixa, x.entregas[0]!, { valorVistoCentavos: o.total });
    expect((await movimentosDoPedido(o.id)).filter((y) => y.tipo === "ganho")).toHaveLength(1);
    expect((await erroDoBanco(forjar(caixa.usuarioId))).message).toMatch(/clube_ponto_um_ganho|duplicate key|duplicada/);
    // Com o Pago do caixa de pé e ainda sem o ganho (o gatilho do ganho desligado só neste trecho): o ganho com outro autor
    // que não o caixa que marcou Pago é recusado; o do caixa que marcou entra.
    const r2 = await pedirNaEntrega(await membroDoClube(), { forma: "dinheiro" });
    const o2 = await doPedido(r2.pedidoId);
    const conta2 = (await sql<{ c: number }>`SELECT conta_id AS c FROM loja_pedido WHERE id = ${o2.id}`.execute(db)).rows[0]!.c;
    const x2 = await naRua(m, [r2.pedidoId]);
    await entregue(m, x2.entregas[0]!, { forma: "dinheiro", recebidoCentavos: o2.total });
    await pagoSemGanho(x2.entregas[0]!, o2.total);
    expect(await movimentosDoPedido(o2.id)).toEqual([]);
    const forjar2 = (por: number) =>
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
        VALUES (${conta2}, 'ganho', ${o2.p}, ${o2.id}, ${o2.v}, 'infinity', ${por})`.execute(db);
    expect((await erroDoBanco(forjar2(gerente.usuarioId))).message).toMatch(/não confere com o pedido pago/);
    await forjar2(caixa.usuarioId);
    expect((await movimentosDoPedido(o2.id)).map((y) => [y.tipo, y.pontos, y.por])).toEqual([["ganho", o2.p, caixa.usuarioId]]);
  });

  it("o banco: o ganho forjado é recusado com o Pago do caixa estornado e com a conta reaberta (cada condição do Pago de pé)", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const pago = async () => {
      const conta = await membroDoClube();
      const r = await pedirNaEntrega(conta, { forma: "dinheiro" });
      const o = await doPedido(r.pedidoId);
      const x = await naRua(m, [r.pedidoId]);
      await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: o.total });
      await pagoSemGanho(x.entregas[0]!, o.total);
      const pagamento = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${r.pedidoId}`.execute(db)).rows[0]!.id;
      const forjar = () =>
        sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
          VALUES (${conta}, 'ganho', ${o.p}, ${o.id}, ${o.v}, 'infinity', ${caixa.usuarioId})`.execute(db);
      return { r, o, pagamento, forjar };
    };
    // O Pago estornado (a conta continua "quitada" por último): recusado.
    const a = await pago();
    await semGatilhos((trx) => sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
      VALUES (${a.pagamento}, NULL, 'Estorno forjado no teste', ${gerente.usuarioId}, ${gerente.usuarioId})`.execute(trx));
    expect((await erroDoBanco(a.forjar())).message).toMatch(/não confere com o pedido pago/);
    // A conta reaberta depois do Pago (o pagamento sem estorno): recusado; quitada de novo, o ganho do caixa entra.
    const b = await pago();
    await semGatilhos((trx) => sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${b.r.pedidoId}, 'reaberta', ${b.o.total}, ${gerente.usuarioId})`.execute(trx));
    expect((await erroDoBanco(b.forjar())).message).toMatch(/não confere com o pedido pago/);
    await semGatilhos((trx) => sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${b.r.pedidoId}, 'quitada', ${b.o.total}, ${caixa.usuarioId})`.execute(trx));
    await b.forjar();
    expect((await movimentosDoPedido(b.o.id)).map((y) => [y.tipo, y.pontos, y.por])).toEqual([["ganho", b.o.p, caixa.usuarioId]]);
  });

  it("o cancelamento: antes do Pago, cancelado sem pontos; depois do Pago (entregue), não cancela e os pontos ficam (como no pedido online entregue); o estorno do cancelamento gravado tira os pontos, pelo caminho de sempre", async () => {
    await ligar();
    const m = await pessoa("motoboy");
    // Antes do Saí: a gerência cancela; nenhum ponto entrou nem entra.
    const c1 = await membroDoClube();
    const r1 = await pedirNaEntrega(c1, { forma: "dinheiro" });
    const o1 = await doPedido(r1.pedidoId);
    expect(o1.p).toBeGreaterThan(0);
    await cancelarTudo(r1.pedidoId, false);
    expect(await estado(r1.pedidoId)).toMatchObject({ fim: "cancelado", pagamentos: 0 });
    expect(await movimentosDoPedido(o1.id)).toEqual([]);
    expect(await saldoDe(c1)).toBe(0);
    expect(await ganhosNaCopia(c1, r1.pedidoId)).toBe(0);
    // Depois do Pago: o pedido entregue e fechado não cancela por aqui (o estorno é à mão, com o financeiro) e os pontos ficam.
    const c2 = await membroDoClube();
    const r2 = await pedirNaEntrega(c2, { forma: "dinheiro" });
    const o2 = await doPedido(r2.pedidoId);
    const x2 = await naRua(m, [r2.pedidoId]);
    await entregue(m, x2.entregas[0]!, { forma: "dinheiro", recebidoCentavos: o2.total });
    await receber(caixa, x2.entregas[0]!, { valorVistoCentavos: o2.total });
    expect(await saldoDe(c2)).toBe(o2.p);
    expect(await ganhosNaCopia(c2, r2.pedidoId)).toBe(o2.p);
    expect((await erroDe(cancelarTudo(r2.pedidoId))).message).toMatch(/já entregou|encerrado/);
    expect(await saldoDe(c2)).toBe(o2.p);
    // O caminho do estorno dos pontos é o de todo pedido online (o cancelamento gravado): gravado direto no banco, tira o que o
    // pedido deu, com quem cancelou como autor; o extrato só ganha linhas (RC-17).
    await sql`INSERT INTO loja_pedido_cancelamento (loja_pedido_id, chave, motivo, material_serve, producao, por)
      VALUES (${o2.id}, ${`cancela-${randomUUID()}`}, 'Estorno feito à mão com o financeiro', false, 'depois', ${gerente.usuarioId})`.execute(db);
    const mv = await movimentosDoPedido(o2.id);
    expect(mv.map((y) => [y.tipo, y.pontos, y.por])).toEqual([
      ["ganho", o2.p, caixa.usuarioId],
      ["estorno", -o2.p, gerente.usuarioId],
    ]);
    expect(await saldoDe(c2)).toBe(0);
    // Na cópia dos dados: o pedido não deu mais nada (o ganho menos o estorno).
    expect(await ganhosNaCopia(c2, r2.pedidoId)).toBe(0);
    expect((await erroDoBanco(sql`DELETE FROM clube_ponto_movimento WHERE loja_pedido_id = ${o2.id}`.execute(db))).message).toMatch(/RC-17/);
  });
});

// ---------------------------------------------------------------- boas-vindas no Pago do caixa (migração 0201)

describe("boas-vindas do Clube no pagar na entrega: no Pago do caixa, no primeiro pedido enviado, uma vez por conta (migração 0201)", () => {
  const BOAS_VINDAS = 50;
  beforeAll(async () => {
    await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "pontos", valor: BOAS_VINDAS, validadeDias: 30 });
  });
  afterAll(async () => {
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false, pontosPorReal: 0 });
  });

  /** As boas-vindas da conta no extrato: [pedido online, pontos, autor, estornado?]. */
  const boasVindas = async (conta: number) =>
    (
      await sql<{ loja_pedido_id: number; pontos: number; por: number; estornado: boolean }>`
        SELECT m.loja_pedido_id, m.pontos, m.por, EXISTS (SELECT 1 FROM clube_ponto_movimento e WHERE e.lote_id = m.id AND e.tipo = 'estorno') AS estornado
        FROM clube_ponto_movimento m WHERE m.conta_id = ${conta} AND m.tipo = 'presente' AND m.presente = 'boas_vindas' ORDER BY m.id`.execute(db)
    ).rows;
  /** Um pedido online da conta, com o Pix gerado e ainda sem a confirmação do provedor. */
  async function onlineSemConfirmar(conta: number) {
    const corpo = corpoDe();
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, pagamentoNoAmbiente: true, simulacao: true });
    await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredoDe(conta) }, pix);
    return (await sql<{ id: number; pedido_id: number; txid: string }>`SELECT o.id, o.pedido_id, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!;
  }
  /** A confirmação do provedor (o aviso do Pix pago). */
  const confirmarOnline = async (txid: string) => expect((await tratarAvisoPix(db, pix, (await pix.pagar(txid)).aviso)).resultados).toEqual(["pago"]);
  /** Um pedido online da conta, pago pelo Pix e confirmado (o aviso do provedor). */
  async function onlinePago(conta: number) {
    const o = await onlineSemConfirmar(conta);
    await confirmarOnline(o.txid);
    return o;
  }
  /** O Pago do caixa SEM o gatilho das boas-vindas (só neste trecho): o pedido fica pago e sem o presente, para forjar. */
  async function pagoSemBoasVindas(entregaId: number, total: number) {
    await sql`ALTER TABLE pedido_conta_evento DISABLE TRIGGER pedido_conta_evento_boas_vindas_na_entrega`.execute(db);
    try {
      await receber(caixa, entregaId, { valorVistoCentavos: total });
    } finally {
      await sql`ALTER TABLE pedido_conta_evento ENABLE TRIGGER pedido_conta_evento_boas_vindas_na_entrega`.execute(db);
    }
  }
  const forjarBoasVindas = (conta: number, lojaPedidoId: number, por: number) =>
    sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, expira_em, presente, presente_ref, por)
      VALUES (${conta}, 'presente', ${BOAS_VINDAS}, ${lojaPedidoId}, 'infinity', 'boas_vindas', ${`pedido:${lojaPedidoId}`}, ${por})`.execute(db);
  /** O pedido para pagar na entrega na rua e entregue (o dinheiro com o motoboy, falta o Pago). */
  async function naEntregaEntregue(m: Ator, conta: number) {
    const r = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const o = await doPedido(r.pedidoId);
    const x = await naRua(m, [r.pedidoId]);
    await entregue(m, x.entregas[0]!, { forma: "dinheiro", recebidoCentavos: o.total });
    return { r, o, entrega: x.entregas[0]! };
  }

  it("o primeiro pedido é o pagar na entrega: as boas-vindas entram no Pago do caixa (autor, validade), uma vez; toque repetido e outro caixa não dão outra", { timeout: 90_000 }, async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    const a = await naEntregaEntregue(m, conta);
    // Entregue e sem Pago: nada ainda.
    expect(await boasVindas(conta)).toEqual([]);
    const chave = randomUUID();
    await receber(caixa, a.entrega, { valorVistoCentavos: a.o.total }, chave);
    expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: a.o.id, pontos: BOAS_VINDAS, por: caixa.usuarioId, estornado: false }]);
    const dias = (
      await sql<{ d: number }>`SELECT extract(day FROM expira_em - em)::int AS d FROM clube_ponto_movimento WHERE loja_pedido_id = ${a.o.id} AND tipo = 'presente'`.execute(db)
    ).rows[0]!.d;
    expect(dias).toBe(30);
    // Os pontos do pedido (0190) e as boas-vindas, juntos no saldo.
    expect(await saldoDe(conta)).toBe(a.o.p + BOAS_VINDAS);
    // O mesmo toque, outro caixa e um "quitada" a mais direto no banco: uma vez só.
    expect(await receber(caixa, a.entrega, { valorVistoCentavos: a.o.total }, chave)).toMatchObject({ repetido: true });
    expect((await erroDe(receber(caixa2, a.entrega, { valorVistoCentavos: a.o.total }))).message).toMatch(/já foi (marcado Pago|fechado)/);
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${a.r.pedidoId}, 'quitada', ${a.o.total}, ${caixa.usuarioId})`.execute(db);
    expect(await boasVindas(conta)).toHaveLength(1);
    // O próximo pedido pago (online) não ganha de novo.
    await onlinePago(conta);
    expect(await boasVindas(conta)).toHaveLength(1);
  });

  it("o pagar na entrega em aberto e depois um online pago: o online não ganha (não é o primeiro enviado); o pagar na entrega ganha no Pago", { timeout: 90_000 }, async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    const a = await naEntregaEntregue(m, conta);
    const online = await onlinePago(conta);
    expect(await boasVindas(conta)).toEqual([]);
    expect((await movimentosDoPedido(online.id)).map((y) => y.tipo)).toEqual(["ganho"]);
    await receber(caixa, a.entrega, { valorVistoCentavos: a.o.total });
    expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: a.o.id, pontos: BOAS_VINDAS, por: caixa.usuarioId, estornado: false }]);
  });

  it("o pagar na entrega cancelado não conta como o primeiro: o próximo pedido pago ganha (H59); o cancelamento depois das boas-vindas as tira (estorno)", { timeout: 90_000 }, async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    // Cancelado antes do Saí: não ganha, e não conta.
    const r1 = await pedirNaEntrega(conta, { forma: "dinheiro" });
    await cancelarTudo(r1.pedidoId, false);
    const b = await naEntregaEntregue(m, conta);
    await receber(caixa, b.entrega, { valorVistoCentavos: b.o.total });
    expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: b.o.id, pontos: BOAS_VINDAS, por: caixa.usuarioId, estornado: false }]);
    // O cancelamento gravado depois (o estorno à mão, com o financeiro): as boas-vindas saem junto com os pontos do pedido.
    await sql`INSERT INTO loja_pedido_cancelamento (loja_pedido_id, chave, motivo, material_serve, producao, por)
      VALUES (${b.o.id}, ${`cancela-${randomUUID()}`}, 'Estorno feito à mão com o financeiro', false, 'depois', ${gerente.usuarioId})`.execute(db);
    expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: b.o.id, pontos: BOAS_VINDAS, por: caixa.usuarioId, estornado: true }]);
    expect(await saldoDe(conta)).toBe(0);
    // O presente volta a valer no próximo pedido pago (H59), aqui um online.
    const c = await onlinePago(conta);
    expect((await boasVindas(conta)).map((y) => [y.loja_pedido_id, y.estornado])).toEqual([
      [b.o.id, true],
      [c.id, false],
    ]);
  });

  it("dois caixas marcando Pago ao mesmo tempo (3 rodadas): um Pago e uma vez as boas-vindas, sem impasse", { timeout: 90_000 }, async () => {
    await ligar();
    const m = await pessoa("motoboy");
    for (let i = 0; i < 3; i++) {
      const conta = await membroDoClube();
      const a = await naEntregaEntregue(m, conta);
      const res = await Promise.allSettled([receber(caixa, a.entrega, { valorVistoCentavos: a.o.total }), receber(caixa2, a.entrega, { valorVistoCentavos: a.o.total })]);
      const erros = res.filter((y) => y.status === "rejected").map((y) => (y as PromiseRejectedResult).reason as { code?: string; message: string });
      expect(erros.filter((e) => e.code === "40P01" || /Atualize a tela/.test(e.message))).toEqual([]);
      expect(res.filter((y) => y.status === "fulfilled")).toHaveLength(1);
      expect(await boasVindas(conta)).toHaveLength(1);
    }
  });

  it("sem retroativo: o pagar na entrega pago sem as boas-vindas (antes da 0201) segue como o primeiro; o próximo pedido pago não ganha. O banco recusa as boas-vindas forjadas", { timeout: 90_000 }, async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    const a = await naEntregaEntregue(m, conta);
    // Forjada antes do Pago: recusada pela conferência do extrato.
    const forjar = (lojaPedidoId: number) =>
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, expira_em, presente, presente_ref, por)
        VALUES (${conta}, 'presente', ${BOAS_VINDAS}, ${lojaPedidoId}, 'infinity', 'boas_vindas', ${`pedido:${lojaPedidoId}`}, ${caixa.usuarioId})`.execute(db);
    expect((await erroDoBanco(forjar(a.o.id))).message).toMatch(/fora do primeiro pedido pago/);
    // O Pago como antes desta migração (o gatilho das boas-vindas desligado só neste trecho).
    await pagoSemBoasVindas(a.entrega, a.o.total);
    expect(await boasVindas(conta)).toEqual([]);
    // O próximo pedido pago: não é o primeiro enviado, não ganha; forjada nele, recusada.
    const online = await onlinePago(conta);
    expect(await boasVindas(conta)).toEqual([]);
    expect((await erroDoBanco(forjar(online.id))).message).toMatch(/fora do primeiro pedido pago/);
  });

  it("o banco confere o autor: com o Pago do caixa de pé, as boas-vindas gravadas com outro autor (o gerente) são recusadas; as do caixa que marcou entram", { timeout: 90_000 }, async () => {
    await ligar();
    const m = await pessoa("motoboy");
    const conta = await membroDoClube();
    const a = await naEntregaEntregue(m, conta);
    await pagoSemBoasVindas(a.entrega, a.o.total);
    expect(await boasVindas(conta)).toEqual([]);
    expect((await erroDoBanco(forjarBoasVindas(conta, a.o.id, gerente.usuarioId))).message).toMatch(/fora do primeiro pedido pago/);
    await forjarBoasVindas(conta, a.o.id, caixa.usuarioId);
    expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: a.o.id, pontos: BOAS_VINDAS, por: caixa.usuarioId, estornado: false }]);
  });

  it("caso de canto, decidido pelo responsável (29/12, \"Ganha no próximo\"): pagar na entrega em aberto, online pago (adiado), o primeiro cancelado: o próximo pedido pago ganha", { timeout: 90_000 }, async () => {
    await ligar();
    const conta = await membroDoClube();
    const a = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const b = await onlinePago(conta);
    // O online não ganha (há um pedido anterior em aberto) e fica marcado como adiado.
    expect(await boasVindas(conta)).toEqual([]);
    expect((await sql<{ id: number }>`SELECT loja_pedido_id AS id FROM clube_boas_vindas_adiada WHERE conta_id = ${conta}`.execute(db)).rows).toEqual([{ id: b.id }]);
    await cancelarTudo(a.pedidoId, false);
    // O próximo pedido pago ganha (nenhum anterior em aberto; o anterior pago foi adiado); o seguinte, não (uma vez por conta).
    const c = await onlinePago(conta);
    expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: c.id, pontos: BOAS_VINDAS, por: (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id, estornado: false }]);
    await onlinePago(conta);
    expect(await boasVindas(conta)).toHaveLength(1);
  });

  it("a marca de adiado só com o presente ligado (sem retroativo, H54 e H209); o banco recusa a marca forjada e a gestão não grava", { timeout: 90_000 }, async () => {
    await ligar();
    const conta = await membroDoClube();
    const a = await pedirNaEntrega(conta, { forma: "dinheiro" });
    // Com o presente desligado, o online pago com um anterior em aberto NÃO fica adiado.
    await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: false, beneficio: "pontos", valor: BOAS_VINDAS, validadeDias: 30 });
    let b: Awaited<ReturnType<typeof onlinePago>>;
    try {
      b = await onlinePago(conta);
    } finally {
      await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "pontos", valor: BOAS_VINDAS, validadeDias: 30 });
    }
    expect((await sql`SELECT 1 FROM clube_boas_vindas_adiada WHERE conta_id = ${conta}`.execute(db)).rows).toEqual([]);
    await cancelarTudo(a.pedidoId, false);
    // O pedido pago com o presente desligado segura: o próximo pago não ganha.
    await onlinePago(conta);
    expect(await boasVindas(conta)).toEqual([]);
    // A marca forjada: sem um anterior em aberto, recusada; a gestão (erp_app) nem grava.
    for (const motivo of ["anterior_em_aberto", "presente_de_pe", "convenio"])
      expect((await erroDoBanco(sql`INSERT INTO clube_boas_vindas_adiada (loja_pedido_id, conta_id, motivo) VALUES (${b.id}, ${conta}, ${motivo})`.execute(db))).message, motivo).toMatch(/sem o motivo de verdade/);
    const app = await bancoDoPapel(db, "erp_app");
    try {
      expect((await erroDoBanco(sql`INSERT INTO clube_boas_vindas_adiada (loja_pedido_id, conta_id, motivo) VALUES (${b.id}, ${conta}, 'anterior_em_aberto')`.execute(app))).message).toMatch(/permission denied|permissão negada/);
    } finally {
      await app.destroy();
    }
    expect((await erroDoBanco(sql`DELETE FROM clube_boas_vindas_adiada`.execute(db))).message).toMatch(/RC-17/);
  });

  it("corrida: o Pago do caixa e a confirmação de um online da mesma conta ao mesmo tempo (3 rodadas): um presente só, o do primeiro enviado, sem impasse", { timeout: 180_000 }, async () => {
    await ligar();
    const m = await pessoa("motoboy");
    for (let i = 0; i < 3; i++) {
      const conta = await membroDoClube();
      const a = await naEntregaEntregue(m, conta);
      const b = await onlineSemConfirmar(conta);
      const res = await Promise.allSettled([receber(caixa, a.entrega, { valorVistoCentavos: a.o.total }), confirmarOnline(b.txid)]);
      const erros = res.filter((y) => y.status === "rejected").map((y) => (y as PromiseRejectedResult).reason as { code?: string; message: string });
      expect(erros).toEqual([]);
      expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: a.o.id, pontos: BOAS_VINDAS, por: caixa.usuarioId, estornado: false }]);
    }
  });

  it("revisão 2 do PR 737, L1: o anterior em aberto é cancelado entre a decisão e a marca (pausa forçada no banco): o online decide de novo e ganha", { timeout: 120_000 }, async () => {
    await ligar();
    const conta = await membroDoClube();
    const a = await pedirNaEntrega(conta, { forma: "dinheiro" });
    const b = await onlineSemConfirmar(conta);
    // Uma pausa só neste banco, só na marca deste pedido, ANTES da conferência da marca (os gatilhos vão em ordem de nome).
    await sql.raw(`CREATE FUNCTION teste_pausa_da_marca() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.loja_pedido_id = ${b.id} THEN PERFORM pg_sleep(3); END IF; RETURN NEW; END $$`).execute(db);
    await sql`CREATE TRIGGER a_teste_pausa_da_marca BEFORE INSERT ON clube_boas_vindas_adiada FOR EACH ROW EXECUTE FUNCTION teste_pausa_da_marca()`.execute(db);
    try {
      const confirmacao = confirmarOnline(b.txid);
      // Espera a confirmação chegar na pausa (a vez já foi calculada como "adiada") e cancela o anterior nesse meio tempo.
      let pausado = false;
      for (let i = 0; i < 200 && !pausado; i++) {
        pausado = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database() AND pid <> pg_backend_pid()`.execute(db)).rows[0]!.n > 0;
        if (!pausado) await new Promise((r) => setTimeout(r, 25));
      }
      expect(pausado).toBe(true);
      // Sem devolver material ao estoque (a confirmação do online segura as linhas do estoque até o fim; o cancelamento
      // esperaria por ela e a janela não aconteceria).
      await cancelarPedidoOnlinePago(db, gerente, { pedidoId: a.pedidoId, motivo: "Teste encerrado", materialServe: false, chave: `cancela-${randomUUID()}`, aPedidoDoCliente: false }, null);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database() AND pid <> pg_backend_pid()`.execute(db)).rows[0]!.n).toBe(1);
      await confirmacao;
    } finally {
      await sql`DROP TRIGGER a_teste_pausa_da_marca ON clube_boas_vindas_adiada`.execute(db);
      await sql`DROP FUNCTION teste_pausa_da_marca()`.execute(db);
    }
    // Sem a nova decisão, o pedido ficaria sem o presente e sem a marca (e seguraria os próximos).
    expect(await boasVindas(conta)).toEqual([{ loja_pedido_id: b.id, pontos: BOAS_VINDAS, por: (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id, estornado: false }]);
    expect((await sql`SELECT 1 FROM clube_boas_vindas_adiada WHERE loja_pedido_id = ${b.id}`.execute(db)).rows).toEqual([]);
  });

  it("revisão 2 do PR 737, L2: o pedido pago com o presente de pé noutro fica adiado; o presente sai com o cancelamento e o próximo pago ganha (nunca dois de pé)", { timeout: 120_000 }, async () => {
    await ligar();
    const conta = await membroDoClube();
    const p1 = await onlinePago(conta);
    const p2 = await onlinePago(conta);
    expect((await boasVindas(conta)).map((y) => [y.loja_pedido_id, y.estornado])).toEqual([[p1.id, false]]);
    expect((await sql<{ m: string }>`SELECT motivo AS m FROM clube_boas_vindas_adiada WHERE loja_pedido_id = ${p2.id}`.execute(db)).rows).toEqual([{ m: "presente_de_pe" }]);
    // O pedido 1 é cancelado pela gerência (a devolução pelo provedor): o presente sai por estorno (H59).
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: p1.pedido_id, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancela-${randomUUID()}` }, { pix, cartao: null });
    expect((await boasVindas(conta)).map((y) => [y.loja_pedido_id, y.estornado])).toEqual([[p1.id, true]]);
    // O pedido 3 ganha (o 2, pago com o presente de pé, não segura); o 4 não (o do 3 está de pé).
    const p3 = await onlinePago(conta);
    const p4 = await onlinePago(conta);
    expect((await boasVindas(conta)).map((y) => [y.loja_pedido_id, y.estornado])).toEqual([
      [p1.id, true],
      [p3.id, false],
    ]);
    expect((await sql<{ m: string }>`SELECT motivo AS m FROM clube_boas_vindas_adiada WHERE loja_pedido_id = ${p4.id}`.execute(db)).rows).toEqual([{ m: "presente_de_pe" }]);
    // Nunca dois de pé ao mesmo tempo.
    expect((await boasVindas(conta)).filter((y) => !y.estornado)).toHaveLength(1);
  });

  it("revisão 2 do PR 737, L3: o pedido pago inteiro pelo convênio não dá o presente (H54) e não segura: o próximo pago ganha", { timeout: 120_000 }, async () => {
    await ligar();
    const conta = await membroDoClube();
    // O convênio da empresa (paga tudo, 20% de desconto) e a conta ligada a ele (a pessoa com o CPF de teste).
    const dono = await atorDoCargo(db, "dono");
    const categoria = (await sql<{ c: number }>`SELECT categoria_id AS c FROM produto WHERE id = ${burger}`.execute(db)).rows[0]!.c;
    const cpf = cpfFicticio();
    const regras = {
      empresa: nome("Empresa Boas-vindas"),
      cnpj: null,
      contato: null,
      ativo: true,
      vigenciaInicio: "2026-01-01",
      vigenciaFim: null,
      desconto: { tipo: "porcento", porcento: 20 },
      categorias: [categoria],
      dias: [0, 1, 2, 3, 4, 5, 6],
      horario: null,
      identificacao: "cpf",
      quemPaga: "empresa",
      limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 },
      canais: ["salao", "balcao", "delivery"],
      unidadesOnline: 5,
    };
    const convenioId = (
      await salvarConvenio(db, dono, {
        regras,
      })
    ).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Boas-vindas"), cpf });
    await ligarContaAoConvenio(loja, segredoDe(conta), { cpf });
    const vinculo = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${conta} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
    await decidirPedidoDeVinculo(db, dono, { pedidoId: vinculo.id, aprovar: true, codigo: vinculo.codigo });
    // O pedido do convênio, para retirar: a empresa paga tudo (resto zero), no próprio "Pagar".
    const corpo = { chave: `bv-conv-${randomUUID()}`, receber: "retirada" as const, itens: [{ produtoId: burger, quantidade: 1 }] };
    const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, pagamentoNoAmbiente: true, simulacao: true });
    expect(rev).toMatchObject({ aPagarCentavos: 0 });
    await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos, aPagarVistoCentavos: 0 }, { contaId: conta, segredoDaConta: segredoDe(conta) }, pix);
    const x = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.id;
    expect(await boasVindas(conta)).toEqual([]);
    // O próximo pedido pago pela pessoa (sem convênio: a entrega, que o convênio de teste não cobre inteiro) ganha.
    // O convênio sai de vigor (uma versão nova, inativo): o próximo pedido é pago pela pessoa, online.
    await salvarConvenio(db, dono, { id: convenioId, regras: { ...regras, ativo: false }, motivo: "Fim do teste das boas-vindas" });
    const y = await onlinePago(conta);
    expect((await boasVindas(conta)).map((z) => z.loja_pedido_id)).toEqual([y.id]);
    expect((await sql<{ m: string }>`SELECT motivo AS m FROM clube_boas_vindas_adiada WHERE loja_pedido_id = ${x}`.execute(db)).rows).toEqual([{ m: "convenio" }]);
  });

  it("revisão 3 do PR 737, L1 (migração 0206): com o Clube desligado, o pedido pago inteiro pelo convênio não ganha a marca (a regra do online)", { timeout: 120_000 }, async () => {
    await ligar();
    const conta = await membroDoClube();
    const dono = await atorDoCargo(db, "dono");
    const categoria = (await sql<{ c: number }>`SELECT categoria_id AS c FROM produto WHERE id = ${burger}`.execute(db)).rows[0]!.c;
    const cpf = cpfFicticio();
    const regras = {
      empresa: nome("Empresa Clube desligado"),
      cnpj: null,
      contato: null,
      ativo: true,
      vigenciaInicio: "2026-01-01",
      vigenciaFim: null,
      desconto: { tipo: "porcento", porcento: 20 },
      categorias: [categoria],
      dias: [0, 1, 2, 3, 4, 5, 6],
      horario: null,
      identificacao: "cpf",
      quemPaga: "empresa",
      limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 },
      canais: ["salao", "balcao", "delivery"],
      unidadesOnline: 5,
    };
    const convenioId = (await salvarConvenio(db, dono, { regras })).id;
    await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Clube desligado"), cpf });
    await ligarContaAoConvenio(loja, segredoDe(conta), { cpf });
    const vinculo = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${conta} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
    await decidirPedidoDeVinculo(db, dono, { pedidoId: vinculo.id, aprovar: true, codigo: vinculo.codigo });
    // O Clube desligado pelos sócios (o presente de boas-vindas continua ligado): o pedido do convênio é pago inteiro pela empresa.
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false });
    let x: number;
    try {
      const corpo = { chave: `bv-conv-off-${randomUUID()}`, receber: "retirada" as const, itens: [{ produtoId: burger, quantidade: 1 }] };
      const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, pagamentoNoAmbiente: true, simulacao: true });
      expect(rev).toMatchObject({ aPagarCentavos: 0 });
      await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos, aPagarVistoCentavos: 0 }, { contaId: conta, segredoDaConta: segredoDe(conta) }, pix);
      x = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.id;
      expect((await sql<{ q: string }>`SELECT (SELECT e.tipo FROM pedido_conta_evento e WHERE e.pedido_id = o.pedido_id ORDER BY e.id DESC LIMIT 1) AS q FROM loja_pedido o WHERE o.id = ${x}`.execute(db)).rows).toEqual([{ q: "quitada" }]);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
    }
    // Sem a marca (como o online, que com o Clube desligado não grava nada do Clube): o pedido do convênio segura o presente.
    expect((await sql`SELECT 1 FROM clube_boas_vindas_adiada WHERE loja_pedido_id = ${x}`.execute(db)).rows).toEqual([]);
    await salvarConvenio(db, dono, { id: convenioId, regras: { ...regras, ativo: false }, motivo: "Fim do teste do Clube desligado" });
    await onlinePago(conta);
    expect(await boasVindas(conta)).toEqual([]);
  });
});

describe("os avisos da reposição que a baixa do pagar na entrega cruza, gravados pela loja (revisão do PR 715, 2ª rodada, L1, L3 e L4)", () => {
  /** Um produto (R$ 1,00) com um ingrediente só dele: em uso, guardado e as linhas. */
  async function comLinhas(emUso: string, guardado: string, linhas: { saudavel?: string; emergencia?: string; abastecimento?: string }) {
    const cat = (await salvarCategoria(db, socio, { nome: nome("Reposição na entrega") })).id;
    const tipo = (await salvarTipoDeProducao(db, socio, { nome: nome("Chapa reposição"), area: "cozinha" })).id;
    const ingredienteId = (await salvarIngrediente(db, socio, { nome: nome("Queijo"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId, quantidade: emUso, local: "em_uso", valorCentavos: 100 }] });
    if (guardado !== "0") await registrarEntrada(db, socio, { itens: [{ ingredienteId, quantidade: guardado, local: "guardado", valorCentavos: 100 }] });
    await definirLinhas(db, socio, { ingredienteId, saudavel: linhas.saudavel ?? null, emergencia: linhas.emergencia ?? null, abastecimento: linhas.abastecimento ?? null });
    const produtoId = (await salvarProduto(db, socio, { nome: nome("Lanche reposição"), categoriaId: cat, precoCentavos: 100, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId, quantidade: "1" }] } });
    const itemId = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${ingredienteId}`.execute(db)).rows[0]!.id;
    return { produtoId, itemId };
  }
  const avisosDo = async (itemId: number) =>
    (
      await sql<{ tipo: string; texto: string; dados: Record<string, unknown>; criado_em: Date }>`
        SELECT tipo, texto, dados, criado_em FROM aviso WHERE tipo LIKE 'estoque.%' AND dados->>'itemId' = ${String(itemId)} ORDER BY id`.execute(db)
    ).rows;

  it("os 5 avisos nascem pelo código, gravados pelo erp_loja, com a baixa do pedido; o aviso repetido de uma baixa antiga é recusado", { timeout: 120_000 }, async () => {
    await ligar();
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    try {
      // repor: 10 em uso, linha saudável 9 (emergência 2), sai 2 -> 8. Emergência: 10, saudável 9, emergência 5, sai 6 -> 4.
      // Esgotado: 5, saudável 3, emergência 1, sai 5 -> 0. Usando o guardado e abastecer: 3 em uso, 10 guardados, abastecimento 2,
      // sai 4 (3 do em uso e 1 do guardado): o em uso fica vazio.
      const repor = await comLinhas("10", "0", { saudavel: "9", emergencia: "2" });
      const emergencia = await comLinhas("10", "0", { saudavel: "9", emergencia: "5" });
      const esgotado = await comLinhas("5", "0", { saudavel: "3", emergencia: "1" });
      const guardado = await comLinhas("3", "10", { abastecimento: "2" });
      const antes = new Map(await Promise.all([repor, emergencia, esgotado, guardado].map(async (x) => [x.itemId, (await avisosDo(x.itemId)).length] as const)));
      const conta = await contaNova();
      const itens = [
        { produtoId: repor.produtoId, quantidade: 2 },
        { produtoId: emergencia.produtoId, quantidade: 6 },
        { produtoId: esgotado.produtoId, quantidade: 5 },
        { produtoId: guardado.produtoId, quantidade: 4 },
      ];
      const r = await pedirNaEntrega(conta, { forma: "dinheiro" }, { itens });
      const movimento = (await sql<{ m: string }>`SELECT movimento_id::text AS m FROM pedido_rodada WHERE pedido_id = ${r.pedidoId} AND movimento_id IS NOT NULL`.execute(db)).rows[0]!.m;
      const novos = async (x: { itemId: number }) => (await avisosDo(x.itemId)).slice(antes.get(x.itemId)!);
      const tiposDe = async (x: { itemId: number }) => (await novos(x)).map((a) => a.tipo).sort();
      expect(await tiposDe(repor)).toEqual(["estoque.repor"]);
      expect(await tiposDe(emergencia)).toEqual(["estoque.emergencia"]);
      expect(await tiposDe(esgotado)).toEqual(["estoque.esgotado"]);
      expect(await tiposDe(guardado)).toEqual(["estoque.abastecer", "estoque.usando_guardado"]);
      // Todos com a baixa deste pedido (a loja gravou: o gatilho da 0198 aceitou os textos do código).
      for (const x of [repor, emergencia, esgotado, guardado]) for (const a of await novos(x)) expect(a.dados.movimentoId, a.tipo).toBe(movimento);

      // L1: o aviso de emergência repetido pela loja depois (outra transação), com a quantidade inventada ou igual: recusado.
      const e = (await novos(emergencia))[0]!;
      const repetir = (dados: Record<string, unknown>, texto: string) =>
        loja.transaction().execute(async (trx) => {
          await sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, dados, expira_em)
            SELECT unidade_id, para_cargos, tipo, ${texto}, prioridade, natureza, ${JSON.stringify(dados)}::jsonb, fim_do_aviso(unidade_id, now())
            FROM (SELECT ${unidadeId}::int AS unidade_id, '{gerente_geral,gerente}'::text[] AS para_cargos, 'estoque.emergencia' AS tipo, 'urgente' AS prioridade,
                         'operacional' AS natureza) x`.execute(trx);
          throw new Error("desfeito pelo teste");
        });
      await expect(repetir(e.dados, e.texto)).rejects.toThrow(/A loja pública não grava este aviso/);
      await expect(repetir({ ...e.dados, quantidade: "0" }, e.texto.replace(/há [0-9.,]+ g/, "há 0 g"))).rejects.toThrow(/A loja pública não grava este aviso/);
    } finally {
      await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true });
      await salvarPagarNaEntrega(db, socio, DESLIGADO);
    }
  });
});
