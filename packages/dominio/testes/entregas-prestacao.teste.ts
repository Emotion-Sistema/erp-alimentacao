/**
 * Prestação de contas do motoboy e a regra de quanto ele recebe (E29 parte 3, decisão 0073; RC-14), contra PostgreSQL real e
 * só com dados fictícios. Regra crítica de DINHEIRO.
 * Cobre: a regra "a definir" (a prestação fecha, o valor fica "a definir" e nada é lançado); a regra só pelos sócios, em
 * versões (cada salvar vale desde agora; a versão fica gravada na prestação); os formatos (por entrega, por bairro, diária);
 * a soma da prestação igual à das entregas (no domínio e no banco); a diferença só com justificativa (no servidor e no
 * banco); idempotência (a mesma chave; uma entrega numa prestação só); concorrência (dois caixas; prestação x Entregue;
 * prestação x regra nova), sem impasse (40P01); por saída e no fim do turno; o cancelado com o motoboy na rua; o que o
 * financeiro vê; nada de float; nada marca Pago nem baixa estoque.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  aceitarSaida,
  abrirRetiradas,
  aPagarAosMotoboys,
  cadastrarEstacao,
  cancelarPedidoOnlinePago,
  chaveDaEntrega,
  codigoDaEntrega,
  CODIGO_DE_TESTE,
  conferirEstoque,
  cpfFicticio,
  criarUsuario,
  darCargo,
  entrar,
  entregarRetirada,
  ErroDeRegra,
  fecharPrestacao,
  montarSaida,
  pagarPedidoOnline,
  passoNaEntrega,
  pegarRetirada,
  previaDaPrestacao,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  revogarEstacao,
  sairComASaida,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegraDoMotoboy,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  simularPagamentoOnline,
  tocarItens,
  trocarCargoAtivo,
  valorDaEntrega,
  verPrestacoes,
  verRegraDoMotoboy,
  type Ator,
  type PreviaDaPrestacao,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let socio: Ator;
let atendente: Ator;
let caixa: Ator;
let caixa2: Ator;
let unidadeId: number;
let burger: number;
let bairroId: number;
let bairro2Id: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const NOME_DO_BAIRRO = `Bairro Prestação ${s}`;
const NOME_DO_BAIRRO_2 = `Bairro Prestação Dois ${s}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
const ENDERECO = { rua: "Rua da Prestação Fictícia", numero: "55", complemento: "Casa 1", referencia: "Perto da praça", cep: "36099123" };

async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `e29p3.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  return (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
}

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
  unidadeId = socio.unidadeId!;
  atendente = await pessoa("atendente");
  caixa = await pessoa("caixa");
  caixa2 = await pessoa("caixa");
  const cat = (await salvarCategoria(db, socio, { nome: `Prestação ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa prestação ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "500000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, socio, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  let v = await salvarBairroDaLojaOnline(db, socio, { nome: NOME_DO_BAIRRO, taxaCentavos: 500, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === NOME_DO_BAIRRO)!.id;
  v = await salvarBairroDaLojaOnline(db, socio, { nome: NOME_DO_BAIRRO_2, taxaCentavos: 800, minutosEntrega: 30 });
  bairro2Id = v.bairros.find((b) => b.nome === NOME_DO_BAIRRO_2)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  // Outro arquivo pode deixar um tablet de Elevador na unidade: com ele, a cozinha só fica pronta quando o Elevador envia
  // (retiradas.ts). Como em entregas.teste.ts, os Elevadores saem antes.
  for (const id of await elevadores()) await revogarEstacao(db, socio, id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, socio, { nome: nome("Tablet prestação") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
}, 120_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // A regra volta a "a definir" (os outros arquivos não dependem dela, mas fica como nasceu).
  await salvarRegraDoMotoboy(db, socio, { formato: "a_definir" });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, socio, cozinha.id);
  await loja.destroy();
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
/** Erro do banco (gatilho ou CHECK), para os testes que passam por fora do domínio. */
async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("o banco aceitou e era para recusar");
}

/** Um pedido de entrega pago, pronto e levado ao caixa ("Para sair"). */
async function pedidoNoCaixa(bairro = bairroId): Promise<number> {
  const corpo = {
    chave: `prestacao-${randomUUID()}`,
    receber: "entrega" as const,
    bairroId: bairro,
    endereco: ENDERECO,
    itens: [{ produtoId: burger, quantidade: 1 }],
    cliente: { nome: "Dora Prestação Fictícia", telefone: telefoneDeTeste() },
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
  await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE);
  const pedidoId = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = ${corpo.chave}`.execute(db)).rows[0]!.pedido_id;
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
  await tocarItens(db, cozinha.token, { ticketItemIds: itens, para: "pronto" });
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  const aviso = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0];
  if (!aviso) throw new Error(`o aviso de pronto do pedido ${pedidoId} não abriu (a cozinha não terminou?)`);
  const id = aviso.id;
  await pegarRetirada(db, atendente, { retiradaId: id });
  await entregarRetirada(db, atendente, { retiradaId: id });
  return pedidoId;
}

const entregaDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;

/** Uma saída do motoboy já na rua, com um pedido por bairro pedido. */
async function saidaNaRua(motoboy: Ator, bairros: number[] = [bairroId]) {
  const pedidos: number[] = [];
  for (const b of bairros) pedidos.push(await pedidoNoCaixa(b));
  const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: pedidos });
  await aceitarSaida(db, motoboy, { saidaId });
  await sairComASaida(db, motoboy, { saidaId });
  const entregas: number[] = [];
  for (const p of pedidos) entregas.push(await entregaDe(p));
  return { saidaId, pedidos, entregas };
}
/** O código da entrega (parte 2), como a página do pedido o calcula: o sal e a chave das entregas de mentira dos testes. */
const codigoDe = async (entregaId: number) => {
  const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${entregaId}`.execute(db)).rows[0]!.sal;
  return codigoDaEntrega(chaveDaEntrega()!, entregaId, sal);
};
/** O Entregue do motoboy com o código certo e um toque novo. */
const entregue = async (m: Ator, entregaId: number) => passoNaEntrega(db, m, { entregaId, passo: "entregue", codigo: await codigoDe(entregaId), chave: randomUUID() });
const naoEntregue = (m: Ator, entregaId: number) => passoNaEntrega(db, m, { entregaId, passo: "nao_entregue", motivo: "ausente" });

/** Fechar o que a prévia mostrou (como a tela faz). */
const fechar = (quem: Ator, p: PreviaDaPrestacao, extra: { chave?: string; diferencaCentavos?: number; justificativa?: string } = {}) =>
  fecharPrestacao(db, quem, {
    chave: extra.chave ?? randomUUID(),
    motoboyId: p.motoboyId,
    modo: p.modo,
    saidaId: p.saidaId,
    entregaIds: p.entregas.map((e) => e.entregaId),
    regraVersaoId: p.regra.versaoId,
    pelaRegraVistaCentavos: p.pelaRegraCentavos,
    diferencaCentavos: extra.diferencaCentavos ?? 0,
    ...(extra.justificativa ? { justificativa: extra.justificativa } : {}),
  });
const porSaida = (m: Ator, saidaId: number, quem: Ator = caixa) => previaDaPrestacao(db, quem, { motoboyId: m.usuarioId, modo: "saida", saidaId });
const doTurno = (m: Ator, quem: Ator = caixa) => previaDaPrestacao(db, quem, { motoboyId: m.usuarioId, modo: "turno" });

const linhaDaPrestacao = async (id: number) =>
  (
    await sql<{ regra_versao_id: number | null; pela_regra_centavos: number | null; diferenca_centavos: number; devido_centavos: number | null; justificativa: string | null; fechada_por: number; fechada_em: Date; soma: string | null; itens: number; diarias: string }>`
      SELECT p.regra_versao_id, p.pela_regra_centavos, p.diferenca_centavos, p.devido_centavos, p.justificativa, p.fechada_por, p.fechada_em,
        (SELECT sum(i.valor_centavos)::text FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id) AS soma,
        (SELECT count(*)::int FROM entrega_prestacao_item i WHERE i.prestacao_id = p.id) AS itens,
        (SELECT coalesce(sum(x.valor_centavos), 0)::text FROM entrega_prestacao_diaria x WHERE x.prestacao_id = p.id) AS diarias
      FROM entrega_prestacao p WHERE p.id = ${id}`.execute(db)
  ).rows[0]!;
const estadoDosPedidos = async (pedidos: number[]) =>
  (
    await sql<{ id: number; fim: string | null; pagamentos: number; movimentos: number }>`
      SELECT p.id, (SELECT f.situacao FROM pedido_fim f WHERE f.pedido_id = p.id) AS fim,
        (SELECT count(*)::int FROM pedido_pagamento g WHERE g.pedido_id = p.id) AS pagamentos,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.movimento_id IS NOT NULL) AS movimentos
      FROM pedido p WHERE p.id = ANY(${pedidos}::int[]) ORDER BY p.id`.execute(db)
  ).rows;

describe("a regra de quanto o motoboy recebe (H19 respondida: os sócios definem na gestão; nasce a definir)", () => {
  it("nasce a definir; só os sócios (e o programador) veem e mudam; cada salvar é uma versão nova; igual à vigente não cria versão", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "a_definir" });
    const tela = await verRegraDoMotoboy(db, socio);
    expect(tela.vigente.formato).toBe("a_definir");
    expect(tela.vigente).toMatchObject({ porEntregaCentavos: null, diariaCentavos: null, contaNaoEntregue: null, bairros: [] });
    expect(tela.bairros.map((b) => b.nome)).toEqual(expect.arrayContaining([NOME_DO_BAIRRO, NOME_DO_BAIRRO_2]));
    // Ninguém mais: administrador, gerente (não sócio), caixa, financeiro, motoboy.
    for (const cargo of ["administrador", "gerente", "caixa", "financeiro", "motoboy", "supervisor"]) {
      const quem = await atorDoCargo(db, cargo);
      expect((await erroDe(verRegraDoMotoboy(db, quem))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(salvarRegraDoMotoboy(db, quem, { formato: "por_entrega", porEntregaCentavos: 100, contaNaoEntregue: false }))).codigo, cargo).toBe("sem_permissao");
    }
    const dono = await atorDoCargo(db, "dono");
    const antes = (await verRegraDoMotoboy(db, dono)).historico.length;
    const a = await salvarRegraDoMotoboy(db, dono, { formato: "por_entrega", porEntregaCentavos: 650, contaNaoEntregue: false });
    expect(a.vigente).toMatchObject({ formato: "por_entrega", porEntregaCentavos: 650, contaNaoEntregue: false, por: dono.nome });
    expect(a.historico.length).toBe(antes + 1);
    // O mesmo de novo: nenhuma versão nova.
    expect((await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 650, contaNaoEntregue: false })).historico.length).toBe(antes + 1);
    const b = await salvarRegraDoMotoboy(db, socio, { formato: "diaria", diariaCentavos: 8000 });
    expect(b.historico.map((h) => h.formato).slice(0, 2)).toEqual(["diaria", "por_entrega"]);
    expect(b.historico[0]!.descricao).toBe("Diária de R$ 80,00 por dia trabalhado");
    // Só de inserção: nem a gestão muda ou apaga uma versão.
    expect((await erroDoBanco(sql`UPDATE entrega_regra_versao SET diaria_centavos = 1 WHERE id = ${b.vigente.versaoId}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
    expect((await erroDoBanco(sql`DELETE FROM entrega_regra_versao WHERE id = ${b.vigente.versaoId}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
    await salvarRegraDoMotoboy(db, socio, { formato: "a_definir" });
  });

  it("cada formato pede só os seus campos; centavos inteiros (nada de float); por bairro pede todo bairro ativo e só da loja", async () => {
    const invalido = async (d: unknown) => (await erroDe(salvarRegraDoMotoboy(db, socio, d))).message;
    expect(await invalido({ formato: "por_entrega", porEntregaCentavos: 7.5, contaNaoEntregue: false })).toMatch(/centavos/);
    expect(await invalido({ formato: "diaria", diariaCentavos: 99.99 })).toMatch(/centavos/);
    expect(await invalido({ formato: "por_entrega", porEntregaCentavos: "700", contaNaoEntregue: false })).toMatch(/inválido/);
    expect(await invalido({ formato: "por_entrega", porEntregaCentavos: 700 })).toMatch(/não entregue/);
    expect(await invalido({ formato: "por_entrega", contaNaoEntregue: true })).toMatch(/valor por entrega/);
    expect(await invalido({ formato: "a_definir", porEntregaCentavos: 700 })).toMatch(/A definir/);
    expect(await invalido({ formato: "diaria", diariaCentavos: 100, contaNaoEntregue: true })).toMatch(/só o valor da diária/);
    expect(await invalido({ formato: "por_entrega", porEntregaCentavos: 0, contaNaoEntregue: false })).toMatch(/maior que zero/);
    expect(await invalido({ formato: "por_entrega", porEntregaCentavos: 100_001, contaNaoEntregue: false })).toMatch(/alto demais/);
    expect(await invalido({ formato: "por_bairro", contaNaoEntregue: false, bairros: [{ bairroId, valorCentavos: 500 }] })).toMatch(/Falta o valor/);
    expect(await invalido({ formato: "por_bairro", contaNaoEntregue: false, bairros: [{ bairroId: 999_999, valorCentavos: 500 }] })).toMatch(/não é da área/);
    // No banco também: o formato com os campos dele, e o bairro só na versão por bairro.
    const quem = socio.usuarioId;
    expect((await erroDoBanco(sql`INSERT INTO entrega_regra_versao (unidade_id, formato, por_entrega_centavos, criada_por) VALUES (${unidadeId}, 'por_entrega', 700, ${quem})`.execute(db))).code).toBe("23514");
    expect((await erroDoBanco(sql`INSERT INTO entrega_regra_versao (unidade_id, formato, conta_nao_entregue, criada_por) VALUES (${unidadeId}, 'por_bairro', false, ${quem})`.execute(db))).message).toMatch(/ao menos um bairro/);
    expect((await sql<{ t: string }>`SELECT data_type AS t FROM information_schema.columns WHERE table_name = 'entrega_regra_versao' AND column_name = 'por_entrega_centavos'`.execute(db)).rows[0]!.t).toBe("integer");
  });
});

describe("a prestação de contas no caixa (RC-14)", () => {
  it("regra a definir: a prestação mostra as entregas e fecha (conferência com autor e horário), mas o valor fica a definir e nada é lançado", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "a_definir" });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairroId]);
    await entregue(m, x.entregas[0]!);
    await naoEntregue(m, x.entregas[1]!);
    const p = await porSaida(m, x.saidaId);
    expect(p.entregas.map((e) => [e.resultado, e.valorCentavos])).toEqual([["entregue", null], ["nao_entregue", null]]);
    expect(p).toMatchObject({ pelaRegraCentavos: null, motivoADefinir: expect.stringMatching(/ainda não foi definida/), regra: { formato: "a_definir" }, dinheiro: { pagarNaEntrega: false, aReceberCentavos: 0 } });
    // Sem valor não há diferença a registrar.
    expect((await erroDe(fechar(caixa, p, { diferencaCentavos: 500, justificativa: "Combinado com o motoboy hoje" }))).message).toMatch(/a definir/);
    const antes = await estadoDosPedidos(x.pedidos);
    const r = await fechar(caixa, p);
    expect(r).toMatchObject({ repetida: false, devidoCentavos: null });
    const l = await linhaDaPrestacao(r.prestacaoId);
    expect(l).toMatchObject({ pela_regra_centavos: null, devido_centavos: null, diferenca_centavos: 0, soma: null, itens: 2, fechada_por: caixa.usuarioId });
    expect(l.fechada_em).toBeInstanceOf(Date);
    // Não marca Pago nem mexe no pedido (pagar na entrega está desligado).
    expect(await estadoDosPedidos(x.pedidos)).toEqual(antes);
    // O financeiro vê a prestação "a definir", fora do total.
    const fin = await aPagarAosMotoboys(db, await atorDoCargo(db, "financeiro"));
    expect(fin.motoboys.find((y) => y.motoboyId === m.usuarioId)).toMatchObject({ devidoCentavos: 0, prestacoes: 1, aDefinir: 1 });
    expect(fin.prestacoes.find((y) => y.prestacaoId === r.prestacaoId)).toMatchObject({ devidoCentavos: null, regra: "A definir pelos sócios" });
  });

  it("valor por entrega: a soma da prestação é a das entregas; a versão da regra fica gravada; a regra nova não muda o passado", async () => {
    const v1 = (await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 700, contaNaoEntregue: false })).vigente.versaoId!;
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairro2Id, bairroId]);
    await entregue(m, x.entregas[0]!);
    await entregue(m, x.entregas[1]!);
    await naoEntregue(m, x.entregas[2]!);
    const p = await porSaida(m, x.saidaId);
    expect(p.entregas.map((e) => e.valorCentavos)).toEqual([700, 700, 0]);
    expect(p.pelaRegraCentavos).toBe(1400);
    expect(p.regra.versaoId).toBe(v1);
    const r = await fechar(caixa, p);
    expect(r.devidoCentavos).toBe(1400);
    const l = await linhaDaPrestacao(r.prestacaoId);
    expect(l).toMatchObject({ regra_versao_id: v1, pela_regra_centavos: 1400, devido_centavos: 1400, soma: "1400", itens: 3 });
    // A regra muda (vale desde agora): a prestação fechada continua com a versão e o valor dela.
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 900, contaNaoEntregue: true });
    expect(await linhaDaPrestacao(r.prestacaoId)).toMatchObject({ regra_versao_id: v1, devido_centavos: 1400 });
    // A próxima prestação já usa a nova (a não entregue também conta).
    const y = await saidaNaRua(m);
    await naoEntregue(m, y.entregas[0]!);
    const q = await porSaida(m, y.saidaId);
    expect(q.entregas[0]!.valorCentavos).toBe(900);
    expect(q.regra.versaoId).not.toBe(v1);
    // O caixa abriu com a regra velha e o sócio mudou no meio: recusa, sem gravar nada.
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 950, contaNaoEntregue: true });
    expect((await erroDe(fechar(caixa, q))).message).toMatch(/regra do motoboy mudou/);
    const q2 = await porSaida(m, y.saidaId);
    expect((await fechar(caixa, q2)).devidoCentavos).toBe(950);
    // A conta do domínio e a do banco são a mesma.
    for (const res of ["entregue", "nao_entregue", "cancelada"] as const) {
      const banco = (await sql<{ v: number | null }>`SELECT entrega_valor_pela_regra(${v1}, ${res}, ${bairroId}) AS v`.execute(db)).rows[0]!.v;
      expect(banco).toBe(valorDaEntrega({ versaoId: v1, formato: "por_entrega", porEntregaCentavos: 700, contaNaoEntregue: false, bairros: [] }, res, bairroId));
    }
  });

  it("diferença só com justificativa (no servidor e no banco); o devido é a regra mais a diferença; nunca abaixo de zero; centavos inteiros", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 600, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    const p = await porSaida(m, x.saidaId);
    expect((await erroDe(fechar(caixa, p, { diferencaCentavos: 200 }))).message).toMatch(/justificativa/);
    expect((await erroDe(fechar(caixa, p, { diferencaCentavos: 200, justificativa: "curta" }))).message).toMatch(/ao menos 10/);
    expect((await erroDe(fechar(caixa, p, { diferencaCentavos: 2.5, justificativa: "Combinado com o motoboy" }))).message).toMatch(/centavos/);
    expect((await erroDe(fechar(caixa, p, { diferencaCentavos: -700, justificativa: "Desconto de um adiantamento" }))).message).toMatch(/abaixo de zero/);
    const r = await fechar(caixa, p, { diferencaCentavos: 250, justificativa: "Chuva forte: combinado com o gerente" });
    expect(await linhaDaPrestacao(r.prestacaoId)).toMatchObject({ pela_regra_centavos: 600, diferenca_centavos: 250, devido_centavos: 850, justificativa: "Chuva forte: combinado com o gerente" });
    // O banco recusa sozinho, mesmo por fora do domínio: diferença sem justificativa, devido que não é a soma.
    const y = await saidaNaRua(m);
    await entregue(m, y.entregas[0]!);
    const v = (await verRegraDoMotoboy(db, socio)).vigente.versaoId!;
    const direto = (dif: number, just: string | null, pela: number, devido: number) =>
      db.transaction().execute(async (trx) => {
        const id = (
          await sql<{ id: number }>`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, regra_versao_id, pela_regra_centavos, diferenca_centavos, devido_centavos, justificativa, chave, fechada_por)
            VALUES (${unidadeId}, ${m.usuarioId}, 'saida', ${y.saidaId}, ${v}, ${pela}, ${dif}, ${devido}, ${just}, ${randomUUID()}::uuid, ${caixa.usuarioId}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, valor_centavos) VALUES (${y.entregas[0]!}, ${id}, 'entregue', ${bairroId}, 600)`.execute(trx);
      });
    expect((await erroDoBanco(direto(100, null, 600, 700))).message).toMatch(/entrega_prestacao_justificativa/);
    expect((await erroDoBanco(direto(0, null, 600, 650))).message).toMatch(/entrega_prestacao_conta/);
    // Total pela regra que não é a soma das entregas: recusado no fim da transação.
    expect((await erroDoBanco(direto(0, null, 999, 999))).message).toMatch(/não é a soma/);
    // Valor da entrega que não é o da regra gravada.
    expect(
      (
        await erroDoBanco(
          db.transaction().execute(async (trx) => {
            const id = (
              await sql<{ id: number }>`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, regra_versao_id, pela_regra_centavos, devido_centavos, chave, fechada_por)
                VALUES (${unidadeId}, ${m.usuarioId}, 'saida', ${y.saidaId}, ${v}, 9000, 9000, ${randomUUID()}::uuid, ${caixa.usuarioId}) RETURNING id`.execute(trx)
            ).rows[0]!.id;
            await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, valor_centavos) VALUES (${y.entregas[0]!}, ${id}, 'entregue', ${bairroId}, 9000)`.execute(trx);
          }),
        )
      ).message,
    ).toMatch(/não confere com a regra/);
    // Nada disso ficou gravado; e o dinheiro é inteiro em todas as colunas.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_item WHERE entrega_id = ${y.entregas[0]!}`.execute(db)).rows[0]!.n).toBe(0);
    const tipos = (
      await sql<{ c: string; t: string }>`SELECT table_name || '.' || column_name AS c, data_type AS t FROM information_schema.columns
        WHERE table_name IN ('entrega_regra_versao', 'entrega_regra_bairro', 'entrega_prestacao', 'entrega_prestacao_item', 'entrega_prestacao_diaria') AND column_name LIKE '%centavos'`.execute(db)
    ).rows;
    expect(tipos.length).toBe(8);
    expect(tipos.filter((t) => t.t !== "integer")).toEqual([]);
    // Só de inserção: ajuste é prestação nova, nunca UPDATE.
    expect((await erroDoBanco(sql`UPDATE entrega_prestacao SET devido_centavos = 0 WHERE id = ${r.prestacaoId}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
    expect((await erroDoBanco(sql`DELETE FROM entrega_prestacao_item WHERE prestacao_id = ${r.prestacaoId}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
  });

  it("idempotência: o mesmo toque (a mesma chave) devolve a mesma prestação, também ao mesmo tempo; uma entrega não entra em duas prestações", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 500, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairroId]);
    await entregue(m, x.entregas[0]!);
    await entregue(m, x.entregas[1]!);
    const p = await porSaida(m, x.saidaId);
    const chave = randomUUID();
    const [a, b] = await Promise.all([fechar(caixa, p, { chave }), fechar(caixa, p, { chave })]);
    expect(a.prestacaoId).toBe(b.prestacaoId);
    expect([a.repetida, b.repetida].sort()).toEqual([false, true]);
    const c = await fechar(caixa, p, { chave });
    expect(c).toEqual({ prestacaoId: a.prestacaoId, repetida: true, devidoCentavos: 1000 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao WHERE chave = ${chave}::uuid`.execute(db)).rows[0]!.n).toBe(1);
    // Outro toque (outra chave) com as mesmas entregas: recusado, com quem fechou.
    expect((await erroDe(fechar(caixa2, p))).message).toMatch(new RegExp(`já foram prestadas por ${caixa.nome}`));
    // A prévia de novo: nada para prestar.
    expect((await erroDe(porSaida(m, x.saidaId))).message).toMatch(/Nada para prestar/);
    // A mesma entrega no banco duas vezes: a chave primária recusa.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_item WHERE entrega_id = ANY(${x.entregas}::int[])`.execute(db)).rows[0]!.n).toBe(2);
  });

  it("por saída e no fim do turno: a saída com entrega na rua espera; o turno leva só o que terminou e mostra o que está na rua", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 400, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    const a = await saidaNaRua(m, [bairroId, bairroId]);
    await entregue(m, a.entregas[0]!);
    // A saída ainda tem uma entrega na rua: a prévia mostra, mas não fecha por saída.
    const p = await porSaida(m, a.saidaId);
    expect(p.naRua).toBe(1);
    expect((await erroDe(fechar(caixa, p))).message).toMatch(/ainda tem entrega na rua/);
    // A tela do caixa: o motoboy aparece com 1 para prestar e 1 na rua.
    expect((await verPrestacoes(db, caixa)).motoboys.find((x) => x.motoboyId === m.usuarioId)).toMatchObject({ paraPrestar: 1, naRua: 1 });
    // O botão "por saída" só aparece para a saída que terminou inteira.
    expect((await verPrestacoes(db, caixa)).motoboys.find((x) => x.motoboyId === m.usuarioId)!.saidas).toEqual([]);
    // Fim do turno: leva a terminada; a da rua fica para depois.
    const t = await doTurno(m);
    expect(t.entregas.map((e) => e.entregaId)).toEqual([a.entregas[0]]);
    const r1 = await fechar(caixa, t);
    expect(r1.devidoCentavos).toBe(400);
    // Terminou a outra e saiu de novo: o turno leva as duas saídas juntas.
    await entregue(m, a.entregas[1]!);
    const b = await saidaNaRua(m);
    await naoEntregue(m, b.entregas[0]!);
    const t2 = await doTurno(m);
    expect(t2.entregas.map((e) => e.entregaId).sort()).toEqual([a.entregas[1], b.entregas[0]].sort());
    expect(t2.pelaRegraCentavos).toBe(400);
    // Uma entrega nova terminou depois da prévia: o fechamento pede para conferir de novo.
    const c = await saidaNaRua(m);
    await entregue(m, c.entregas[0]!);
    expect((await erroDe(fechar(caixa, t2))).message).toMatch(/mudaram desde que você abriu/);
    const t3 = await doTurno(m);
    expect((await fechar(caixa, t3)).devidoCentavos).toBe(800);
    expect((await verPrestacoes(db, caixa)).motoboys.find((x) => x.motoboyId === m.usuarioId)).toBeUndefined();
    const fechadas = (await verPrestacoes(db, caixa)).fechadas.filter((x) => x.motoboyId === m.usuarioId);
    expect(fechadas.map((x) => x.devidoCentavos)).toEqual([800, 400]);
    expect(fechadas[0]).toMatchObject({ modo: "turno", entregas: 3, entregues: 2, fechadaPor: caixa.nome });
  });

  it("pedido cancelado com o motoboy na rua conta como a não entregue; o cancelado antes do Saí e o tirado pelo caixa não entram", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 300, contaNaoEntregue: true });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairroId]);
    await cancelarPedidoOnlinePago(db, socio, { pedidoId: x.pedidos[0]!, motivo: "Cliente desistiu (teste da prestação)", materialServe: false, chave: `prestacao-${randomUUID()}` }, { pix, cartao: null });
    await entregue(m, x.entregas[1]!);
    const p = await porSaida(m, x.saidaId);
    expect(p.entregas.map((e) => [e.resultado, e.valorCentavos])).toEqual([["cancelada", 300], ["entregue", 300]]);
    expect((await fechar(caixa, p)).devidoCentavos).toBe(600);
    // Cancelado antes do Saí: ele não saiu, nada a prestar.
    const pedido = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [pedido] });
    await cancelarPedidoOnlinePago(db, socio, { pedidoId: pedido, motivo: "Cliente desistiu antes de sair", materialServe: false, chave: `prestacao-${randomUUID()}` }, { pix, cartao: null });
    expect((await erroDe(porSaida(m, saidaId))).message).toMatch(/Nada para prestar/);
  });

  it("diária: uma por motoboy por dia, na primeira prestação do dia; a segunda do mesmo dia não paga outra", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "diaria", diariaCentavos: 5000 });
    const m = await pessoa("motoboy");
    const a = await saidaNaRua(m);
    await entregue(m, a.entregas[0]!);
    const p = await porSaida(m, a.saidaId);
    expect(p.entregas[0]!.valorCentavos).toBe(0);
    expect(p.diarias).toHaveLength(1);
    expect(p.pelaRegraCentavos).toBe(5000);
    const r = await fechar(caixa, p);
    expect(await linhaDaPrestacao(r.prestacaoId)).toMatchObject({ pela_regra_centavos: 5000, soma: "0", diarias: "5000" });
    const b = await saidaNaRua(m);
    await entregue(m, b.entregas[0]!);
    const q = await porSaida(m, b.saidaId);
    expect(q.diarias).toEqual([]);
    expect((await fechar(caixa, q)).devidoCentavos).toBe(0);
    // A mesma diária duas vezes no banco: a chave (unidade, motoboy, dia) recusa.
    const dia = p.diarias[0]!.dia;
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_diaria WHERE motoboy_id = ${m.usuarioId} AND dia = ${dia}::date`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("valor por bairro: cada entrega com o valor do bairro; bairro novo sem valor deixa a prestação a definir (sem lançamento)", async () => {
    const tela = await verRegraDoMotoboy(db, socio);
    const ativos = tela.bairros.filter((b) => b.ativo);
    const valores = ativos.map((b) => ({ bairroId: b.bairroId, valorCentavos: b.bairroId === bairro2Id ? 1100 : 800 }));
    await salvarRegraDoMotoboy(db, socio, { formato: "por_bairro", contaNaoEntregue: false, bairros: valores });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairro2Id]);
    await entregue(m, x.entregas[0]!);
    await entregue(m, x.entregas[1]!);
    const p = await porSaida(m, x.saidaId);
    expect(p.entregas.map((e) => e.valorCentavos)).toEqual([800, 1100]);
    expect((await fechar(caixa, p)).devidoCentavos).toBe(1900);
    // Um bairro novo, cadastrado depois da regra: a entrega dele fica "a definir" e a prestação inteira também.
    const nomeNovo = `Bairro Novo ${s}`;
    const novo = (await salvarBairroDaLojaOnline(db, socio, { nome: nomeNovo, taxaCentavos: 600, minutosEntrega: 25 })).bairros.find((b) => b.nome === nomeNovo)!.id;
    const y = await saidaNaRua(m, [bairroId, novo]);
    await entregue(m, y.entregas[0]!);
    await entregue(m, y.entregas[1]!);
    const q = await porSaida(m, y.saidaId);
    expect(q.entregas.map((e) => e.valorCentavos)).toEqual([800, null]);
    expect(q.pelaRegraCentavos).toBeNull();
    expect(q.motivoADefinir).toMatch(new RegExp(nomeNovo));
    expect((await fechar(caixa, q)).devidoCentavos).toBeNull();
    // O bairro novo some da área (para os outros testes da loja não o oferecerem).
    await salvarBairroDaLojaOnline(db, socio, { id: novo, nome: nomeNovo, taxaCentavos: 600, minutosEntrega: 25, ativo: false });
  });

  it("permissões: prestação com 'Organizar motoboys' (o motoboy e o financeiro não); o devido só com o financeiro (caixa e gerente não)", async () => {
    const m = await pessoa("motoboy");
    for (const cargo of ["motoboy", "financeiro", "atendente", "cozinheira", "contador", "supervisor"]) {
      const quem = cargo === "motoboy" ? m : await atorDoCargo(db, cargo);
      expect((await erroDe(verPrestacoes(db, quem))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(previaDaPrestacao(db, quem, { motoboyId: m.usuarioId, modo: "turno" }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(fecharPrestacao(db, quem, {}))).codigo, cargo).toBe("sem_permissao");
    }
    for (const cargo of ["caixa", "gerente", "supervisor", "atendente", "motoboy"]) {
      const quem = cargo === "motoboy" ? m : await atorDoCargo(db, cargo);
      expect((await erroDe(aPagarAosMotoboys(db, quem))).codigo, cargo).toBe("sem_permissao");
    }
    // A gerência (não sócia) presta contas (organiza os motoboys), mas não vê o financeiro nem a regra.
    const gerente = await atorDoCargo(db, "gerente");
    expect((await verPrestacoes(db, gerente)).regra).toBeDefined();
    // A recusa fica na auditoria.
    const recusas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${m.usuarioId} AND resultado = 'recusado' AND acao = 'motoboys.organizar'`.execute(db)).rows[0]!.n;
    expect(recusas).toBeGreaterThanOrEqual(3);
  });
});

describe("ninguém confere a própria prestação; as horas são as do servidor", () => {
  it("a mesma pessoa com os cargos Motoboy e Caixa não vê, não confere nem fecha a própria prestação (no servidor e no banco)", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 500, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    // A pessoa ganha também o cargo Caixa e entra com ele.
    await darCargo(db, await atorDoCargo(db, "administrador"), m.usuarioId, { cargo: "caixa" });
    const login = (await sql<{ login: string }>`SELECT login FROM usuario WHERE id = ${m.usuarioId}`.execute(db)).rows[0]!.login;
    const entrou = (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
    const comoCaixa = await trocarCargoAtivo(db, entrou, { cargo: "caixa" });
    expect(comoCaixa.cargos).toEqual(expect.arrayContaining(["motoboy", "caixa"]));
    expect((await verPrestacoes(db, comoCaixa)).motoboys.some((y) => y.motoboyId === m.usuarioId)).toBe(false);
    expect((await erroDe(previaDaPrestacao(db, comoCaixa, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId }))).message).toMatch(/própria prestação/);
    const p = await porSaida(m, x.saidaId);
    expect((await erroDe(fechar(comoCaixa, p))).message).toMatch(/própria prestação/);
    // O banco recusa sozinho, mesmo por fora do domínio.
    const direto = await erroDoBanco(
      db.transaction().execute(async (trx) => {
        const id = (
          await sql<{ id: number }>`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, regra_versao_id, pela_regra_centavos, devido_centavos, chave, fechada_por)
            VALUES (${unidadeId}, ${m.usuarioId}, 'saida', ${x.saidaId}, ${p.regra.versaoId}, 500, 500, ${randomUUID()}::uuid, ${m.usuarioId}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, valor_centavos) VALUES (${x.entregas[0]!}, ${id}, 'entregue', ${bairroId}, 500)`.execute(trx);
      }),
    );
    expect(direto.message).toMatch(/entrega_prestacao_nao_a_propria/);
    // Outra pessoa do caixa fecha.
    expect((await fechar(caixa, p)).devidoCentavos).toBe(500);
  });

  it("as horas da prestação são as do servidor: a do Saí e a do fim são as gravadas nos passos (em), e a do fechamento, pelo banco", async () => {
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    const p = await porSaida(m, x.saidaId);
    const passos = (await sql<{ tipo: string; em: Date }>`SELECT tipo, em FROM entrega_evento WHERE entrega_id = ${x.entregas[0]!}`.execute(db)).rows;
    expect(p.entregas[0]!.saiuEm).toBe(passos.find((y) => y.tipo === "saiu")!.em.toISOString());
    expect(p.entregas[0]!.fimEm).toBe(passos.find((y) => y.tipo === "entregue")!.em.toISOString());
    const antes = Date.now();
    const r = await fechar(caixa, p);
    const l = await linhaDaPrestacao(r.prestacaoId);
    expect(Math.abs(l.fechada_em.getTime() - antes)).toBeLessThan(60_000);
  });
});

describe("concorrência: dois caixas, a prestação e o motoboy, a prestação e a regra (sem impasse)", () => {
  const semImpasse = (r: PromiseSettledResult<unknown>, onde: string) => {
    if (r.status !== "rejected") return;
    const e = r.reason as { code?: string; message?: string };
    expect(e.code, onde).not.toBe("40P01");
    expect(String(e.message), onde).not.toMatch(/mudou agora mesmo\. Atualize a tela/);
  };
  const RODADAS = 8;

  it("dois caixas fechando a mesma prestação ao mesmo tempo (várias rodadas): uma só é gravada; o outro ouve quem fechou", { timeout: 240_000 }, async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 450, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaNaRua(m);
      await entregue(m, x.entregas[0]!);
      const p = await porSaida(m, x.saidaId);
      const r = await Promise.allSettled([fechar(caixa, p), fechar(caixa2, p)]);
      r.forEach((y, k) => semImpasse(y, `rodada ${i}, caixa ${k + 1}`));
      expect(r.filter((y) => y.status === "fulfilled"), `rodada ${i}`).toHaveLength(1);
      const recusa = r.find((y) => y.status === "rejected") as PromiseRejectedResult;
      expect(recusa.reason).toBeInstanceOf(ErroDeRegra);
      expect(recusa.reason.message, `rodada ${i}`).toMatch(/já foram prestadas por/);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_item WHERE entrega_id = ${x.entregas[0]!}`.execute(db)).rows[0]!.n).toBe(1);
    }
  });

  it("fim do turno x Entregue de outra entrega do mesmo motoboy ao mesmo tempo (várias rodadas): sem impasse; o Entregue sempre vale", { timeout: 240_000 }, async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 450, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaNaRua(m, [bairroId, bairroId]);
      await entregue(m, x.entregas[0]!);
      const p = await doTurno(m);
      const [fecha, entrega] = await Promise.allSettled([fechar(caixa, p), entregue(m, x.entregas[1]!)]);
      semImpasse(fecha, `rodada ${i}, fechar`);
      semImpasse(entrega, `rodada ${i}, Entregue`);
      expect(entrega.status, `rodada ${i}`).toBe("fulfilled");
      if (fecha.status === "rejected") expect((fecha.reason as Error).message).toMatch(/mudaram desde que você abriu/);
      // O que sobrou fecha no turno seguinte, e nenhuma entrega fica em duas prestações.
      const resto = await doTurno(m);
      await fechar(caixa, resto);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_item WHERE entrega_id = ANY(${x.entregas}::int[])`.execute(db)).rows[0]!.n).toBe(2);
    }
  });

  it("prestação x Entregue repetido na mesma entrega (toque duplo do motoboy) ao mesmo tempo (várias rodadas): os dois valem, sem impasse", { timeout: 240_000 }, async () => {
    // A ordem única de travas: o Entregue trava o pedido e depois a entrega; a prestação também (pedido, saída, entrega).
    // Com a ordem trocada na prestação, os dois se esperam (40P01).
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 450, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaNaRua(m, [bairroId, bairroId, bairroId]);
      for (const e of x.entregas) await entregue(m, e);
      const p = await porSaida(m, x.saidaId);
      const [fecha, ...repetidos] = await Promise.allSettled([fechar(caixa, p), ...x.entregas.map((e) => entregue(m, e))]);
      semImpasse(fecha, `rodada ${i}, fechar`);
      repetidos.forEach((r, k) => semImpasse(r, `rodada ${i}, Entregue ${k + 1}`));
      expect(fecha.status, `rodada ${i}`).toBe("fulfilled");
      expect(repetidos.every((r) => r.status === "fulfilled"), `rodada ${i}`).toBe(true);
    }
  });

  it("prestação x regra nova salva ao mesmo tempo (várias rodadas): sem impasse; a prestação grava a versão que viu ou pede para conferir de novo", { timeout: 240_000 }, async () => {
    const m = await pessoa("motoboy");
    for (let i = 0; i < RODADAS; i++) {
      await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 500 + i, contaNaoEntregue: false });
      const x = await saidaNaRua(m);
      await entregue(m, x.entregas[0]!);
      const p = await porSaida(m, x.saidaId);
      const [fecha, salva] = await Promise.allSettled([fechar(caixa, p), salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 900 + i, contaNaoEntregue: false })]);
      semImpasse(fecha, `rodada ${i}, fechar`);
      semImpasse(salva, `rodada ${i}, regra`);
      expect(salva.status).toBe("fulfilled");
      if (fecha.status === "fulfilled") {
        const l = await linhaDaPrestacao(fecha.value.prestacaoId);
        expect(l).toMatchObject({ regra_versao_id: p.regra.versaoId, devido_centavos: 500 + i });
      } else {
        expect((fecha.reason as Error).message).toMatch(/regra do motoboy mudou/);
        const q = await porSaida(m, x.saidaId);
        expect((await fechar(caixa, q)).devidoCentavos).toBe(900 + i);
      }
    }
  });
});
