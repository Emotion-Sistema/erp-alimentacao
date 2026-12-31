/**
 * Prestação de contas do motoboy e a regra de quanto ele recebe (E29 parte 3, decisão 0073; RC-14), contra PostgreSQL real e
 * só com dados fictícios. Regra crítica de DINHEIRO.
 * Cobre: a regra só pelos sócios, em versões; o caixa confere e fecha as entregas sem ver valores (RC-12; revisão do PR 409,
 * M1); o valor de cada entrega pela versão que valia no FIM dela (M3), a diária pela versão do dia (troca no meio do dia) e o
 * dia da loja no fuso (B3); "a definir" nunca como R$ 0,00 (B4); bairro sem valor recusa e avisa os sócios (M5); a diferença
 * em dinheiro só no financeiro, com justificativa de 10 letras, nunca pelo motoboy (no servidor e no banco); os totais do
 * financeiro somados no banco, com a lista cortada (M2); entregas antigas não somem (M4); idempotência; concorrência sem
 * impasse (40P01); por saída e no fim do turno; o cancelado na rua; horas do servidor; ninguém fecha nem ajusta a própria;
 * nada de float; nada marca Pago nem baixa estoque.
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
  fecharPrestacao,
  montarSaida,
  pagarPedidoOnline,
  passoNaEntrega,
  pegarRetirada,
  previaDaPrestacao,
  ProvedorPixSimulado,
  registrarAjusteDaPrestacao,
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
import { aprovarContaAPagar, lancarPrestacoesDosMotoboys, pagarContaAPagar, registrarFalhaDoMotoboy, salvarContaFinanceira, verContaAPagar, verPlanoDeContas } from "../src/index";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import { entrarNaEstacao } from "../src/estacao";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDoPapel, conferenciaDoWorker, bancoDeTeste, passarSegundoFator, prepararDados, telefoneDeTeste } from "./apoio";
import { exigeSegundoFator } from "../src/permissoes";

let db: Banco;
let loja: Banco;
/** O worker (papel erp_worker) na conferência pedida pelo "Simular pagamento" (Portão 3, M2). */
let conferente: Banco;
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
  const a = (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
  // O financeiro (e os outros cargos com segundo fator, decisão 0041) passa pelo código, como a pessoa faria.
  return exigeSegundoFator(a.cargos) ? passarSegundoFator(db, a) : a;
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
  conferente = await bancoDoPapel(db, "erp_worker");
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
  await conferente.destroy();
  await db.destroy();
});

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
  await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(conferente, { pix: new ProvedorPixSimulado(conferente) }) });
  const pedidoId = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.pedido_id;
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
/** Fechar o que a prévia mostrou (como a tela do caixa faz: só as entregas, sem valores). */
const fechar = (quem: Ator, p: PreviaDaPrestacao, chave: string = randomUUID()) =>
  fecharPrestacao(db, quem, { chave, motoboyId: p.motoboyId, modo: p.modo, saidaId: p.saidaId, entregaIds: p.entregas.map((e) => e.entregaId) });
const porSaida = (m: Ator, saidaId: number, quem: Ator = caixa) => previaDaPrestacao(db, quem, { motoboyId: m.usuarioId, modo: "saida", saidaId });
const doTurno = (m: Ator, quem: Ator = caixa) => previaDaPrestacao(db, quem, { motoboyId: m.usuarioId, modo: "turno" });
const ajustar = (quem: Ator, prestacaoId: number, diferencaCentavos: number, justificativa: string, chave: string = randomUUID()) =>
  registrarAjusteDaPrestacao(db, quem, { chave, prestacaoId, diferencaCentavos, justificativa });
const noFinanceiro = async (prestacaoId: number, quem?: Ator) =>
  (await aPagarAosMotoboys(db, quem ?? (await atorDoCargo(db, "financeiro")))).lista.find((x) => x.prestacaoId === prestacaoId)!;
/** Os itens gravados (valor e versão de cada entrega), em ordem de entrega. */
const itens = async (prestacaoId: number) =>
  (
    await sql<{ entrega_id: number; valor: number | null; versao: number | null; resultado: string }>`
      SELECT entrega_id, valor_centavos AS valor, regra_versao_id AS versao, resultado FROM entrega_prestacao_item WHERE prestacao_id = ${prestacaoId} ORDER BY entrega_id`.execute(db)
  ).rows;
const diariasDe = async (prestacaoId: number) =>
  (await sql<{ dia: string; valor: number; versao: number }>`SELECT dia::text AS dia, valor_centavos AS valor, regra_versao_id AS versao FROM entrega_prestacao_diaria WHERE prestacao_id = ${prestacaoId}`.execute(db)).rows;
const estadoDosPedidos = async (pedidos: number[]) =>
  (
    await sql<{ id: number; fim: string | null; pagamentos: number; movimentos: number }>`
      SELECT p.id, (SELECT f.situacao FROM pedido_fim f WHERE f.pedido_id = p.id) AS fim,
        (SELECT count(*)::int FROM pedido_pagamento g WHERE g.pedido_id = p.id) AS pagamentos,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.movimento_id IS NOT NULL) AS movimentos
      FROM pedido p WHERE p.id = ANY(${pedidos}::int[]) ORDER BY p.id`.execute(db)
  ).rows;
/** Por fora do domínio, só no banco de teste: os gatilhos desligados (para envelhecer uma saída). */
const semGatilhos = (texto: ReturnType<typeof sql>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await texto.execute(trx);
  });
const versaoAtual = async () => (await verRegraDoMotoboy(db, socio)).vigente.versaoId;


/** Pausa forçada (só no teste): o cancelamento DESTA conta segura a trava 1,5 s antes de confirmar (2ª rodada do PR 775, B1). */
async function comPausaNoCancelamento<T>(dbDono: Banco, contaId: number, corpo: () => Promise<T>): Promise<T> {
  const nome = `teste_pausa_cancelamento_${contaId}`;
  await sql.raw(`CREATE FUNCTION ${nome}() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN IF NEW.conta_id = ${contaId} THEN PERFORM pg_sleep(1.5); END IF; RETURN NEW; END $f$;
    CREATE TRIGGER ${nome} AFTER INSERT ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION ${nome}();`).execute(dbDono);
  try {
    return await corpo();
  } finally {
    await sql.raw(`DROP TRIGGER ${nome} ON fin_conta_pagar_cancelamento; DROP FUNCTION ${nome}();`).execute(dbDono);
  }
}
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("a prestação de contas no caixa: as entregas, sem valores (RC-14; RC-12)", () => {
  it("o caixa confere e fecha as entregas sem ver valor nenhum; o sistema grava o valor de cada uma; nada marca Pago", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 700, contaNaoEntregue: false });
    const v = await versaoAtual();
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairro2Id, bairroId]);
    await entregue(m, x.entregas[0]!);
    await entregue(m, x.entregas[1]!);
    await naoEntregue(m, x.entregas[2]!);
    const p = await porSaida(m, x.saidaId);
    // A resposta do caixa inteira, campo por campo: só as entregas, nenhum valor a pagar ao motoboy (nem o da regra, nem o total).
    // Um campo a mais já falha. O 700 da regra não é procurado solto no texto: ele aparece por acaso no número de um pedido
    // (CI de 26/12/2026) ou no pedaço de uma hora.
    const hora = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const daEntrega = (i: number) => ({ entregaId: x.entregas[i], saidaId: x.saidaId, pedidoId: x.pedidos[i], rotulo: "Entrega: Dora", saiuEm: hora, fimEm: hora });
    expect(p).toStrictEqual({
      motoboyId: m.usuarioId,
      motoboy: m.nome,
      modo: "saida",
      saidaId: x.saidaId,
      entregas: [
        { ...daEntrega(0), bairro: NOME_DO_BAIRRO, resultado: "entregue", motivo: null },
        { ...daEntrega(1), bairro: NOME_DO_BAIRRO_2, resultado: "entregue", motivo: null },
        { ...daEntrega(2), bairro: NOME_DO_BAIRRO, resultado: "nao_entregue", motivo: "Cliente ausente" },
      ],
      entregues: 2,
      naoEntregues: 1,
      canceladas: 0,
      naRua: 0,
      impedimento: null,
      dinheiro: { pagarNaEntrega: false, aReceberCentavos: 0, recebimentos: [] },
    });
    // E nada de valor na tela inteira.
    expect(JSON.stringify(await verPrestacoes(db, caixa))).not.toMatch(/valor|pelaRegra|devido|Centavos/);
    const antes = await estadoDosPedidos(x.pedidos);
    const r = await fechar(caixa, p);
    expect(r).toEqual({ prestacaoId: expect.any(Number), repetida: false });
    expect(JSON.stringify(r)).not.toMatch(/valor|devido/);
    expect((await itens(r.prestacaoId)).map((i) => [i.valor, i.versao])).toEqual([[700, v], [700, v], [0, v]]);
    expect(await estadoDosPedidos(x.pedidos)).toEqual(antes);
    // Quem cuida do financeiro vê: pela regra 1.400, sem diferença, devido 1.400.
    expect(await noFinanceiro(r.prestacaoId)).toMatchObject({ pelaRegraCentavos: 1400, ajustesCentavos: 0, devidoCentavos: 1400, motivoADefinir: null, regras: ["R$ 7,00 por entrega (a não entregue não conta)"] });
  });

  it("regra a definir (sem cadastro, ou marcada a definir): fecha as entregas; o valor é 'A definir' com o motivo, nunca R$ 0,00; sem diferença", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "a_definir" });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairroId]);
    await entregue(m, x.entregas[0]!);
    await naoEntregue(m, x.entregas[1]!);
    const r = await fechar(caixa, await porSaida(m, x.saidaId));
    expect((await itens(r.prestacaoId)).map((i) => i.valor)).toEqual([null, null]);
    const f = await noFinanceiro(r.prestacaoId);
    expect(f).toMatchObject({ pelaRegraCentavos: null, devidoCentavos: null });
    expect(f.motivoADefinir).toMatch(/a definir|não foi cadastrada/);
    const fin = await aPagarAosMotoboys(db, await atorDoCargo(db, "financeiro"));
    expect(fin.motoboys.find((y) => y.motoboyId === m.usuarioId)).toMatchObject({ devidoCentavos: 0, prestacoes: 1, aDefinir: 1 });
    // Sem valor não há diferença: recusado no domínio e no banco.
    expect((await erroDe(ajustar(await atorDoCargo(db, "financeiro"), r.prestacaoId, 500, "Combinado com o gerente hoje"))).message).toMatch(/a definir/);
  });

  it("M3: cada entrega vale pela versão da regra do FIM dela; a regra nova não muda a entrega que já terminou", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 700, contaNaoEntregue: false });
    const v1 = await versaoAtual();
    const m = await pessoa("motoboy");
    const a = await saidaNaRua(m);
    await entregue(m, a.entregas[0]!);
    // O sócio muda a regra; só depois a segunda entrega termina.
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 900, contaNaoEntregue: true });
    const v2 = await versaoAtual();
    const b = await saidaNaRua(m);
    await naoEntregue(m, b.entregas[0]!);
    const r = await fechar(caixa, await doTurno(m));
    expect((await itens(r.prestacaoId)).map((i) => [i.valor, i.versao])).toEqual([[700, v1], [900, v2]]);
    expect((await noFinanceiro(r.prestacaoId)).devidoCentavos).toBe(1600);
    // A conta do domínio e a do banco são a mesma.
    for (const res of ["entregue", "nao_entregue", "cancelada"] as const) {
      const banco = (await sql<{ v: number | null }>`SELECT entrega_valor_pela_regra(${v1}, ${res}, ${bairroId}) AS v`.execute(db)).rows[0]!.v;
      expect(banco).toBe(valorDaEntrega({ versaoId: v1, formato: "por_entrega", porEntregaCentavos: 700, contaNaoEntregue: false, bairros: [] }, res, bairroId));
    }
  });

  it("M3: troca de regra no meio do dia (diária de manhã, por entrega à tarde): a diária do dia e o valor da tarde, cada um pela sua versão", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "diaria", diariaCentavos: 5000 });
    const diaria = await versaoAtual();
    const m = await pessoa("motoboy");
    const manha = await saidaNaRua(m);
    await entregue(m, manha.entregas[0]!);
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 400, contaNaoEntregue: false });
    const tarde = await versaoAtual();
    const t = await saidaNaRua(m);
    await entregue(m, t.entregas[0]!);
    const r = await fechar(caixa, await doTurno(m));
    expect((await itens(r.prestacaoId)).map((i) => [i.valor, i.versao])).toEqual([[0, diaria], [400, tarde]]);
    expect(await diariasDe(r.prestacaoId)).toEqual([{ dia: expect.any(String), valor: 5000, versao: diaria }]);
    expect((await noFinanceiro(r.prestacaoId)).devidoCentavos).toBe(5400);
  });

  it("diária: uma por motoboy por dia; a segunda prestação do mesmo dia não paga outra; o banco confere o dia (B1)", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "diaria", diariaCentavos: 5000 });
    const v = await versaoAtual();
    const m = await pessoa("motoboy");
    const a = await saidaNaRua(m);
    await entregue(m, a.entregas[0]!);
    const r1 = await fechar(caixa, await porSaida(m, a.saidaId));
    expect((await diariasDe(r1.prestacaoId)).map((d) => d.valor)).toEqual([5000]);
    const b = await saidaNaRua(m);
    await entregue(m, b.entregas[0]!);
    const r2 = await fechar(caixa, await porSaida(m, b.saidaId));
    expect(await diariasDe(r2.prestacaoId)).toEqual([]);
    expect((await noFinanceiro(r2.prestacaoId)).devidoCentavos).toBe(0);
    // B1: uma diária de um dia sem entrega da prestação é recusada no fim da transação.
    const c = await saidaNaRua(m);
    await entregue(m, c.entregas[0]!);
    const e = (await sql<{ saiu: string; fim: string }>`SELECT (SELECT em::text FROM entrega_evento WHERE entrega_id = ${c.entregas[0]!} AND tipo = 'saiu') AS saiu,
      (SELECT em::text FROM entrega_evento WHERE entrega_id = ${c.entregas[0]!} AND tipo = 'entregue') AS fim`.execute(db)).rows[0]!;
    const erro = await erroDoBanco(
      db.transaction().execute(async (trx) => {
        const id = (await sql<{ id: number }>`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, chave, fechada_por) VALUES (${unidadeId}, ${m.usuarioId}, 'saida', ${c.saidaId}, ${randomUUID()}::uuid, ${caixa.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, saiu_em, fim_em, regra_versao_id, valor_centavos) VALUES (${c.entregas[0]!}, ${id}, 'entregue', ${bairroId}, ${e.saiu}::timestamptz, ${e.fim}::timestamptz, ${v}, 0)`.execute(trx);
        await sql`INSERT INTO entrega_prestacao_diaria (unidade_id, motoboy_id, dia, prestacao_id, regra_versao_id, valor_centavos) VALUES (${unidadeId}, ${m.usuarioId}, '2020-01-01', ${id}, ${v}, 5000)`.execute(trx);
      }),
    );
    expect(erro.message).toMatch(/diária de um dia sem entrega/);
  });

  it("B3: o dia da diária é o da loja (fuso da unidade), também na virada da meia-noite", async () => {
    const dia = async (iso: string) => (await sql<{ d: string }>`SELECT entrega_dia_da_loja(${unidadeId}, ${iso}::timestamptz)::text AS d`.execute(db)).rows[0]!.d;
    const fuso = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.f;
    expect(fuso).toBe("America/Sao_Paulo");
    // 02:30 em UTC ainda é 23:30 do dia anterior em São Paulo; 03:30 UTC já é 00:30 do dia.
    expect(await dia("2026-12-25T02:30:00Z")).toBe("2026-12-24");
    expect(await dia("2026-12-25T03:30:00Z")).toBe("2026-12-25");
    expect(await dia("2026-12-24T23:59:59-03:00")).toBe("2026-12-24");
  });

  it("M5: regra por bairro com bairro sem valor: recusa com o nome do bairro e avisa os sócios; nada de prestação inteira 'a definir'", async () => {
    const tela = await verRegraDoMotoboy(db, socio);
    const valores = tela.bairros.filter((b) => b.ativo).map((b) => ({ bairroId: b.bairroId, valorCentavos: b.bairroId === bairro2Id ? 1100 : 800 }));
    await salvarRegraDoMotoboy(db, socio, { formato: "por_bairro", contaNaoEntregue: false, bairros: valores });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairro2Id]);
    await entregue(m, x.entregas[0]!);
    await entregue(m, x.entregas[1]!);
    const r = await fechar(caixa, await porSaida(m, x.saidaId));
    expect((await itens(r.prestacaoId)).map((i) => i.valor)).toEqual([800, 1100]);
    // Um bairro novo, cadastrado depois da regra: a prestação não fecha.
    const nomeNovo = `Bairro Novo ${s}`;
    const novo = (await salvarBairroDaLojaOnline(db, socio, { nome: nomeNovo, taxaCentavos: 600, minutosEntrega: 25 })).bairros.find((b) => b.nome === nomeNovo)!.id;
    const y = await saidaNaRua(m, [bairroId, novo]);
    await entregue(m, y.entregas[0]!);
    await entregue(m, y.entregas[1]!);
    const p = await porSaida(m, y.saidaId);
    const texto = `Falta o valor do bairro ${nomeNovo} na regra dos motoboys: peça a um sócio.`;
    expect(p.impedimento).toBe(texto);
    expect((await erroDe(fechar(caixa, p))).message).toBe(texto);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_item WHERE entrega_id = ANY(${y.entregas}::int[])`.execute(db)).rows[0]!.n).toBe(0);
    // O aviso aos sócios, uma vez só (a segunda tentativa não repete).
    await erroDe(fechar(caixa, p));
    const avisos = (await sql<{ para: string[]; texto: string }>`SELECT para_cargos AS para, texto FROM aviso WHERE tipo = 'motoboy.regra_sem_bairro' AND dados ->> 'bairroId' = ${String(novo)}`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.para).toEqual(["dono", "gerente_geral", "programador"]);
    expect(avisos[0]!.texto).toContain(nomeNovo);
    // O banco recusa sozinho: o item sem valor numa regra por bairro.
    expect(
      (
        await erroDoBanco(
          db.transaction().execute(async (trx) => {
            const e = (await sql<{ saiu: string; fim: string }>`SELECT (SELECT em::text FROM entrega_evento WHERE entrega_id = ${y.entregas[1]!} AND tipo = 'saiu') AS saiu,
              (SELECT em::text FROM entrega_evento WHERE entrega_id = ${y.entregas[1]!} AND tipo = 'entregue') AS fim`.execute(trx)).rows[0]!;
            const id = (await sql<{ id: number }>`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, chave, fechada_por) VALUES (${unidadeId}, ${m.usuarioId}, 'turno', ${randomUUID()}::uuid, ${caixa.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
            await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, saiu_em, fim_em, regra_versao_id, valor_centavos) VALUES (${y.entregas[1]!}, ${id}, 'entregue', ${novo}, ${e.saiu}::timestamptz, ${e.fim}::timestamptz, ${await versaoAtual()}, NULL)`.execute(trx);
          }),
        )
      ).message,
    ).toMatch(/entrega_prestacao_falta_bairro/);
    // O sócio cadastra o valor do bairro que faltava (uma versão nova): a entrega que esperava usa essa versão e a prestação fecha.
    const comNovo = (await verRegraDoMotoboy(db, socio)).bairros.filter((b) => b.ativo).map((b) => ({ bairroId: b.bairroId, valorCentavos: b.bairroId === novo ? 950 : b.bairroId === bairro2Id ? 1100 : 800 }));
    await salvarRegraDoMotoboy(db, socio, { formato: "por_bairro", contaNaoEntregue: false, bairros: comNovo });
    const v2 = await versaoAtual();
    const destravada = await porSaida(m, y.saidaId);
    expect(destravada.impedimento).toBeNull();
    const r2 = await fechar(caixa, destravada);
    const gravados = await itens(r2.prestacaoId);
    expect(gravados.map((i) => i.valor)).toEqual([800, 950]);
    // A entrega do bairro que já tinha valor continua pela versão do fim dela; a que esperava, pela versão que trouxe o bairro.
    expect(gravados[1]!.versao).toBe(v2);
    expect(gravados[0]!.versao).not.toBe(v2);
    // O financeiro vê de onde veio o valor (uma regra salva depois do fim da entrega).
    expect((await noFinanceiro(r2.prestacaoId)).entregasPorVersaoPosterior).toBe(1);
    expect((await noFinanceiro(r.prestacaoId)).entregasPorVersaoPosterior).toBe(0);
    await salvarBairroDaLojaOnline(db, socio, { id: novo, nome: nomeNovo, taxaCentavos: 600, minutosEntrega: 25, ativo: false });
  });

  it("M5 (2ª rodada): só uma versão POR BAIRRO que traga o bairro destrava; por entrega ou diária salvas no meio não (nem mais caro, nem diária de dia passado)", async () => {
    const valores = (extra: Record<number, number>) =>
      verRegraDoMotoboy(db, socio).then((t) => t.bairros.filter((b) => b.ativo).map((b) => ({ bairroId: b.bairroId, valorCentavos: extra[b.bairroId] ?? 800 })));
    await salvarRegraDoMotoboy(db, socio, { formato: "por_bairro", contaNaoEntregue: false, bairros: await valores({}) });
    const nomeNovo = `Bairro Sonda ${s}`;
    const novo = (await salvarBairroDaLojaOnline(db, socio, { nome: nomeNovo, taxaCentavos: 600, minutosEntrega: 25 })).bairros.find((b) => b.nome === nomeNovo)!.id;
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [novo]);
    await entregue(m, x.entregas[0]!);
    expect((await porSaida(m, x.saidaId)).impedimento).toMatch(nomeNovo);
    // Sonda 1: o sócio salva "por entrega R$ 1.000" e logo depois "por bairro" com o bairro a R$ 5: vale R$ 5.
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 100_000, contaNaoEntregue: false });
    expect((await porSaida(m, x.saidaId)).impedimento).toMatch(nomeNovo);
    // Sonda 2: uma diária no meio também não destrava (nem paga diária do dia que passou).
    await salvarRegraDoMotoboy(db, socio, { formato: "diaria", diariaCentavos: 8000 });
    expect((await porSaida(m, x.saidaId)).impedimento).toMatch(nomeNovo);
    await salvarRegraDoMotoboy(db, socio, { formato: "por_bairro", contaNaoEntregue: false, bairros: await valores({ [novo]: 500 }) });
    const vBairro = await versaoAtual();
    const r = await fechar(caixa, await porSaida(m, x.saidaId));
    expect((await itens(r.prestacaoId)).map((i) => [i.valor, i.versao])).toEqual([[500, vBairro]]);
    expect(await diariasDe(r.prestacaoId)).toEqual([]);
    expect(await noFinanceiro(r.prestacaoId)).toMatchObject({ devidoCentavos: 500, entregasPorVersaoPosterior: 1 });
    await salvarBairroDaLojaOnline(db, socio, { id: novo, nome: nomeNovo, taxaCentavos: 600, minutosEntrega: 25, ativo: false });
  });

  it("diária (2ª rodada, Q8): a versão é a da 1ª entrega do dia entre todas as do motoboy; a saída da tarde prestada antes não muda o valor do dia, sem dobrar", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "diaria", diariaCentavos: 5000 });
    const manha = await versaoAtual();
    const m = await pessoa("motoboy");
    const a = await saidaNaRua(m);
    await entregue(m, a.entregas[0]!);
    await salvarRegraDoMotoboy(db, socio, { formato: "diaria", diariaCentavos: 8000 });
    const b = await saidaNaRua(m);
    await entregue(m, b.entregas[0]!);
    // A saída da tarde é prestada primeiro: a diária do dia é a da manhã (R$ 50,00), uma vez só.
    const rTarde = await fechar(caixa, await porSaida(m, b.saidaId));
    expect(await diariasDe(rTarde.prestacaoId)).toEqual([{ dia: expect.any(String), valor: 5000, versao: manha }]);
    const rManha = await fechar(caixa, await porSaida(m, a.saidaId));
    expect(await diariasDe(rManha.prestacaoId)).toEqual([]);
    expect((await noFinanceiro(rTarde.prestacaoId)).devidoCentavos! + (await noFinanceiro(rManha.prestacaoId)).devidoCentavos!).toBe(5000);
  });

  it("idempotência: o mesmo toque (a mesma chave) devolve a mesma prestação, também ao mesmo tempo; uma entrega não entra em duas", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 500, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairroId]);
    await entregue(m, x.entregas[0]!);
    await entregue(m, x.entregas[1]!);
    const p = await porSaida(m, x.saidaId);
    const chave = randomUUID();
    const [a, b] = await Promise.all([fechar(caixa, p, chave), fechar(caixa, p, chave)]);
    expect(a.prestacaoId).toBe(b.prestacaoId);
    expect([a.repetida, b.repetida].sort()).toEqual([false, true]);
    expect(await fechar(caixa, p, chave)).toEqual({ prestacaoId: a.prestacaoId, repetida: true });
    expect((await erroDe(fechar(caixa2, p))).message).toMatch(new RegExp(`já foram prestadas por ${caixa.nome}`));
    expect((await erroDe(porSaida(m, x.saidaId))).message).toMatch(/Nada para prestar/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_item WHERE entrega_id = ANY(${x.entregas}::int[])`.execute(db)).rows[0]!.n).toBe(2);
  });

  it("por saída e no fim do turno: a saída com entrega na rua espera; o turno leva só o que terminou e mostra o que está na rua", async () => {
    const m = await pessoa("motoboy");
    const a = await saidaNaRua(m, [bairroId, bairroId]);
    await entregue(m, a.entregas[0]!);
    const p = await porSaida(m, a.saidaId);
    expect(p.naRua).toBe(1);
    expect((await erroDe(fechar(caixa, p))).message).toMatch(/ainda tem entrega na rua/);
    const naTela = (await verPrestacoes(db, caixa)).motoboys.find((y) => y.motoboyId === m.usuarioId)!;
    expect(naTela).toMatchObject({ paraPrestar: 1, naRua: 1, antigas: 0 });
    expect(naTela.saidas).toEqual([]);
    const t = await doTurno(m);
    expect(t.entregas.map((e) => e.entregaId)).toEqual([a.entregas[0]]);
    await fechar(caixa, t);
    await entregue(m, a.entregas[1]!);
    const b = await saidaNaRua(m);
    await naoEntregue(m, b.entregas[0]!);
    const t2 = await doTurno(m);
    expect(t2.entregas.map((e) => e.entregaId).sort()).toEqual([a.entregas[1], b.entregas[0]].sort());
    const c = await saidaNaRua(m);
    await entregue(m, c.entregas[0]!);
    expect((await erroDe(fechar(caixa, t2))).message).toMatch(/mudaram desde que você abriu/);
    await fechar(caixa, await doTurno(m));
    expect((await verPrestacoes(db, caixa)).motoboys.find((y) => y.motoboyId === m.usuarioId)).toBeUndefined();
    const fechadas = (await verPrestacoes(db, caixa)).fechadas.filter((y) => y.motoboyId === m.usuarioId);
    expect(fechadas[0]).toMatchObject({ modo: "turno", entregas: 3, entregues: 2, fechadaPor: caixa.nome });
  });

  it("M4: entrega sem prestação há mais de 30 dias não some: aparece como antiga e entra no Fim do turno", async () => {
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    await semGatilhos(sql`UPDATE entrega_saida SET criada_em = now() - interval '45 days' WHERE id = ${x.saidaId}`);
    const naTela = (await verPrestacoes(db, caixa)).motoboys.find((y) => y.motoboyId === m.usuarioId)!;
    expect(naTela).toMatchObject({ paraPrestar: 1, antigas: 1 });
    const t = await doTurno(m);
    expect(t.entregas.map((e) => e.entregaId)).toEqual([x.entregas[0]]);
    await fechar(caixa, t);
  });

  it("pedido cancelado com o motoboy na rua conta como a não entregue (pela hora do cancelamento); o cancelado antes do Saí não entra", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 300, contaNaoEntregue: true });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairroId]);
    await cancelarPedidoOnlinePago(db, socio, { pedidoId: x.pedidos[0]!, motivo: "Cliente desistiu (teste da prestação)", materialServe: false, chave: `prestacao-${randomUUID()}` }, { pix, cartao: null });
    await entregue(m, x.entregas[1]!);
    const p = await porSaida(m, x.saidaId);
    expect(p.entregas.map((e) => e.resultado)).toEqual(["cancelada", "entregue"]);
    expect(p.canceladas).toBe(1);
    const r = await fechar(caixa, p);
    expect((await itens(r.prestacaoId)).map((i) => [i.resultado, i.valor])).toEqual([["cancelada", 300], ["entregue", 300]]);
    const pedido = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: [pedido] });
    await cancelarPedidoOnlinePago(db, socio, { pedidoId: pedido, motivo: "Cliente desistiu antes de sair", materialServe: false, chave: `prestacao-${randomUUID()}` }, { pix, cartao: null });
    expect((await erroDe(porSaida(m, saidaId))).message).toMatch(/Nada para prestar/);
  });
});

describe("a diferença em dinheiro: só no financeiro, com justificativa, nunca pelo motoboy", () => {
  async function prestacaoDe(valor = 500) {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: valor, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    return { m, r: await fechar(caixa, await porSaida(m, x.saidaId)) };
  }

  it("o financeiro registra a diferença (a mais e a menos) com justificativa; o devido é a regra mais as diferenças; repetir não duplica", async () => {
    const { r } = await prestacaoDe(600);
    const fin = await atorDoCargo(db, "financeiro");
    const chave = randomUUID();
    const a = await ajustar(fin, r.prestacaoId, 250, "Chuva forte: combinado com o gerente", chave);
    expect(a).toMatchObject({ pelaRegraCentavos: 600, ajustesCentavos: 250, devidoCentavos: 850 });
    expect(a.ajustes).toEqual([{ diferencaCentavos: 250, justificativa: "Chuva forte: combinado com o gerente", por: fin.nome, em: expect.any(String) }]);
    expect((await ajustar(fin, r.prestacaoId, 250, "Chuva forte: combinado com o gerente", chave)).ajustes).toHaveLength(1);
    const b = await ajustar(socio, r.prestacaoId, -100, "Devolveu a bolsa térmica danificada");
    expect(b).toMatchObject({ ajustesCentavos: 150, devidoCentavos: 750 });
    expect((await aPagarAosMotoboys(db, fin)).lista.find((x) => x.prestacaoId === r.prestacaoId)!.ajustes.map((x) => x.diferencaCentavos)).toEqual([250, -100]);
  });

  it("justificativa de verdade (10 letras; espaços, invisíveis, números e sinais não contam), teto e nunca abaixo de zero: no servidor e no banco", async () => {
    const { r } = await prestacaoDe(600);
    const fin = await atorDoCargo(db, "financeiro");
    const msg = async (dif: unknown, just: unknown) => (await erroDe(registrarAjusteDaPrestacao(db, fin, { chave: randomUUID(), prestacaoId: r.prestacaoId, diferencaCentavos: dif, justificativa: just }))).message;
    expect(await msg(200, "curta")).toMatch(/ao menos 10 letras/);
    expect(await msg(200, "1234567890 !!! ...")).toMatch(/ao menos 10 letras/);
    expect(await msg(200, "\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u200b\u00a0\u00a0")).toMatch(/ao menos 10 letras/);
    // Os preenchimentos coreanos (letras no Unicode, mas invisíveis) não contam (2ª rodada da revisão).
    expect(await msg(200, "\u3164\u3164\u3164\uffa0\uffa0\uffa0\u115f\u115f\u1160\u1160 ok")).toMatch(/ao menos 10 letras/);
    expect(await msg(0, "Combinado com o gerente")).toMatch(/Digite a diferença/);
    expect(await msg(2.5, "Combinado com o gerente")).toMatch(/centavos/);
    expect(await msg(1_000_001, "Combinado com o gerente")).toMatch(/vai até R\$ 10\.000,00/);
    expect(await msg(-700, "Desconto de um adiantamento")).toMatch(/abaixo de zero/);
    // O banco recusa sozinho, mesmo por fora do domínio.
    const direto = (dif: number, just: string, por = fin.usuarioId) =>
      erroDoBanco(sql`INSERT INTO entrega_prestacao_ajuste (prestacao_id, diferenca_centavos, justificativa, chave, por) VALUES (${r.prestacaoId}, ${dif}, ${just}, ${randomUUID()}::uuid, ${por})`.execute(db));
    expect((await direto(100, "\u200bab\u200bcd\u00a0ef 12345 !!")).message).toMatch(/entrega_prestacao_ajuste_justificativa/);
    expect((await direto(100, "ok\u3164\u3164\u3164\uffa0\uffa0\uffa0\u115f\u115f\u1160\u1160")).message).toMatch(/entrega_prestacao_ajuste_justificativa/);
    expect((await direto(0, "Combinado com o gerente")).message).toMatch(/entrega_prestacao_ajuste_valor/);
    // O gatilho do teto (pela soma) vem antes da restrição do valor (por ajuste): os dois recusam.
    expect((await direto(2_000_000, "Combinado com o gerente")).message).toMatch(/entrega_prestacao_ajuste_(valor|teto)/);
    expect((await direto(-700, "Desconto de um adiantamento")).message).toMatch(/abaixo de zero/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_prestacao_ajuste WHERE prestacao_id = ${r.prestacaoId}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("o teto vale para a SOMA das diferenças da prestação (2ª rodada): R$ 10.000,00 no total, para mais ou para menos (servidor e banco)", async () => {
    const { r } = await prestacaoDe(500);
    const fin = await atorDoCargo(db, "financeiro");
    await ajustar(fin, r.prestacaoId, 600_000, "Primeira parte do combinado");
    await ajustar(fin, r.prestacaoId, 400_000, "Segunda parte do combinado");
    expect((await erroDe(ajustar(fin, r.prestacaoId, 1, "Terceira parte do combinado"))).message).toMatch(/soma das diferenças desta prestação vai até R\$ 10\.000,00/);
    expect(
      (await erroDoBanco(sql`INSERT INTO entrega_prestacao_ajuste (prestacao_id, diferenca_centavos, justificativa, chave, por) VALUES (${r.prestacaoId}, 1000000, 'Terceira parte do combinado', ${randomUUID()}::uuid, ${fin.usuarioId})`.execute(db))).message,
    ).toMatch(/entrega_prestacao_ajuste_teto/);
    // Voltar para menos continua permitido (a soma fica dentro do teto).
    expect((await ajustar(fin, r.prestacaoId, -100_000, "Devolução de parte do combinado")).ajustesCentavos).toBe(900_000);
  });

  it("quem pode: o financeiro, os sócios e o administrador; o caixa e o gerente (não sócio) não veem nem ajustam; o motoboy nunca ajusta a própria", async () => {
    const { m, r } = await prestacaoDe(500);
    for (const cargo of ["caixa", "gerente", "supervisor", "atendente"]) {
      const quem = await atorDoCargo(db, cargo);
      expect((await erroDe(aPagarAosMotoboys(db, quem))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(ajustar(quem, r.prestacaoId, 100, "Combinado com o gerente"))).codigo, cargo).toBe("sem_permissao");
    }
    // O motoboy que também cuida do financeiro não ajusta a própria (no domínio e no banco).
    await darCargo(db, await atorDoCargo(db, "administrador"), m.usuarioId, { cargo: "financeiro" });
    const login = (await sql<{ login: string }>`SELECT login FROM usuario WHERE id = ${m.usuarioId}`.execute(db)).rows[0]!.login;
    // Com o cargo de financeiro ele passa pelo segundo fator (decisão 0041, item 9) antes de trocar de cargo.
    const entrou = await passarSegundoFator(db, (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator);
    const comoFinanceiro = await trocarCargoAtivo(db, entrou, { cargo: "financeiro" });
    expect((await erroDe(ajustar(comoFinanceiro, r.prestacaoId, 100, "Combinado com o gerente"))).message).toMatch(/própria prestação/);
    expect(
      (await erroDoBanco(sql`INSERT INTO entrega_prestacao_ajuste (prestacao_id, diferenca_centavos, justificativa, chave, por) VALUES (${r.prestacaoId}, 100, 'Combinado com o gerente', ${randomUUID()}::uuid, ${m.usuarioId})`.execute(db))).message,
    ).toMatch(/nao_a_propria/);
    await ajustar(await atorDoCargo(db, "administrador"), r.prestacaoId, 100, "Combinado com o gerente");
  });

  it("M2: os totais somam TODAS as prestações do período no banco; a lista corta no limite e avisa", async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const { m, r } = await prestacaoDe(500);
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    const r2 = await fechar(caixa, await porSaida(m, x.saidaId));
    await ajustar(fin, r2.prestacaoId, 50, "Combinado com o gerente");
    const tudo = await aPagarAosMotoboys(db, fin);
    const cortado = await aPagarAosMotoboys(db, fin, { limite: 1 });
    expect(cortado).toMatchObject({ cortada: true, limite: 1 });
    expect(cortado.lista).toHaveLength(1);
    expect(cortado.totalCentavos).toBe(tudo.totalCentavos);
    expect(cortado.prestacoes).toBe(tudo.prestacoes);
    expect(cortado.motoboys.find((y) => y.motoboyId === m.usuarioId)).toMatchObject({ prestacoes: 2, devidoCentavos: 1050, comAjuste: 1 });
    // A soma conferida direto no banco.
    const soma = (await sql<{ s: string }>`SELECT (coalesce(sum(i.valor_centavos), 0) + coalesce((SELECT sum(a.diferenca_centavos) FROM entrega_prestacao_ajuste a WHERE a.prestacao_id IN (${r.prestacaoId}, ${r2.prestacaoId})), 0))::text AS s
      FROM entrega_prestacao_item i WHERE i.prestacao_id IN (${r.prestacaoId}, ${r2.prestacaoId})`.execute(db)).rows[0]!.s;
    expect(Number(soma)).toBe(1050);
    expect(tudo.cortada).toBe(false);
  });
});

describe("o banco confere sozinho e nada se apaga", () => {
  it("só de inserção; dinheiro em inteiros; o valor e a versão de cada entrega conferidos; nada entra numa prestação depois", async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 600, contaNaoEntregue: false });
    const v = await versaoAtual();
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    const e = (await sql<{ saiu: string; fim: string }>`SELECT (SELECT em::text FROM entrega_evento WHERE entrega_id = ${x.entregas[0]!} AND tipo = 'saiu') AS saiu,
      (SELECT em::text FROM entrega_evento WHERE entrega_id = ${x.entregas[0]!} AND tipo = 'entregue') AS fim`.execute(db)).rows[0]!;
    const direto = (valor: number, versao: number | null, fim = e.fim) =>
      db.transaction().execute(async (trx) => {
        const id = (await sql<{ id: number }>`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, saida_id, chave, fechada_por) VALUES (${unidadeId}, ${m.usuarioId}, 'saida', ${x.saidaId}, ${randomUUID()}::uuid, ${caixa.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, bairro_id, saiu_em, fim_em, regra_versao_id, valor_centavos) VALUES (${x.entregas[0]!}, ${id}, 'entregue', ${bairroId}, ${e.saiu}::timestamptz, ${fim}::timestamptz, ${versao}, ${valor})`.execute(trx);
      });
    expect((await erroDoBanco(direto(9000, v))).message).toMatch(/não confere com a regra/);
    expect((await erroDoBanco(direto(600, null))).message).toMatch(/versão da regra/);
    expect((await erroDoBanco(direto(600, v, "2020-01-01T00:00:00Z"))).message).toMatch(/horas da entrega/);
    // Sem nenhuma entrega: recusada no fim da transação; o caixa que é o motoboy: recusado pela restrição.
    expect((await erroDoBanco(sql`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, chave, fechada_por) VALUES (${unidadeId}, ${m.usuarioId}, 'turno', ${randomUUID()}::uuid, ${caixa.usuarioId})`.execute(db))).message).toMatch(/sem nenhuma entrega/);
    const r = await fechar(caixa, await porSaida(m, x.saidaId));
    expect((await erroDoBanco(sql`UPDATE entrega_prestacao SET modo = modo WHERE id = ${r.prestacaoId}`.execute(db))).message).toMatch(/RC-17/);
    expect((await erroDoBanco(sql`DELETE FROM entrega_prestacao WHERE id = ${r.prestacaoId}`.execute(db))).message).toMatch(/RC-17/);
    expect((await erroDoBanco(sql`UPDATE entrega_prestacao_item SET valor_centavos = 0 WHERE prestacao_id = ${r.prestacaoId}`.execute(db))).message).toMatch(/RC-17/);
    expect((await erroDoBanco(sql`DELETE FROM entrega_prestacao_item WHERE prestacao_id = ${r.prestacaoId}`.execute(db))).message).toMatch(/RC-17/);
    // Nada entra numa prestação já fechada.
    const outra = await saidaNaRua(m);
    await entregue(m, outra.entregas[0]!);
    expect(
      (await erroDoBanco(sql`INSERT INTO entrega_prestacao_item (entrega_id, prestacao_id, resultado, saiu_em, fim_em) VALUES (${outra.entregas[0]!}, ${r.prestacaoId}, 'entregue', now(), now())`.execute(db))).message,
    ).toMatch(/já foi fechada/);
    const tipos = (
      await sql<{ c: string; t: string }>`SELECT table_name || '.' || column_name AS c, data_type AS t FROM information_schema.columns
        WHERE table_name LIKE 'entrega\\_regra%' OR table_name LIKE 'entrega\\_prestacao%' AND column_name LIKE '%centavos'`.execute(db)
    ).rows.filter((x) => x.c.endsWith("centavos"));
    expect(tipos.length).toBe(6);
    expect(tipos.filter((x) => x.t !== "integer")).toEqual([]);
  });
});

describe("ninguém confere a própria prestação; as horas são as do servidor", () => {
  it("a mesma pessoa com os cargos Motoboy e Caixa não vê, não confere nem fecha a própria prestação (no servidor e no banco)", async () => {
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    await darCargo(db, await atorDoCargo(db, "administrador"), m.usuarioId, { cargo: "caixa" });
    const login = (await sql<{ login: string }>`SELECT login FROM usuario WHERE id = ${m.usuarioId}`.execute(db)).rows[0]!.login;
    const comoCaixa = await trocarCargoAtivo(db, (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator, { cargo: "caixa" });
    expect((await verPrestacoes(db, comoCaixa)).motoboys.some((y) => y.motoboyId === m.usuarioId)).toBe(false);
    expect((await erroDe(previaDaPrestacao(db, comoCaixa, { motoboyId: m.usuarioId, modo: "saida", saidaId: x.saidaId }))).message).toMatch(/própria prestação/);
    const p = await porSaida(m, x.saidaId);
    expect((await erroDe(fechar(comoCaixa, p))).message).toMatch(/própria prestação/);
    expect(
      (await erroDoBanco(sql`INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, chave, fechada_por) VALUES (${unidadeId}, ${m.usuarioId}, 'turno', ${randomUUID()}::uuid, ${m.usuarioId})`.execute(db))).message,
    ).toMatch(/entrega_prestacao_nao_a_propria/);
    await fechar(caixa, p);
  });

  it("as horas gravadas são as do servidor: o Saí e o fim de cada entrega iguais aos passos (em), e o fechamento pelo banco", async () => {
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m);
    await entregue(m, x.entregas[0]!);
    const antes = Date.now();
    const r = await fechar(caixa, await porSaida(m, x.saidaId));
    const igual = (await sql<{ ok: boolean; fechada: Date }>`
      SELECT i.saiu_em = (SELECT em FROM entrega_evento WHERE entrega_id = i.entrega_id AND tipo = 'saiu')
         AND i.fim_em = (SELECT em FROM entrega_evento WHERE entrega_id = i.entrega_id AND tipo = 'entregue') AS ok, p.fechada_em AS fechada
      FROM entrega_prestacao_item i JOIN entrega_prestacao p ON p.id = i.prestacao_id WHERE i.prestacao_id = ${r.prestacaoId}`.execute(db)).rows[0]!;
    expect(igual.ok).toBe(true);
    expect(Math.abs(igual.fechada.getTime() - antes)).toBeLessThan(60_000);
  });

  it("permissões: prestação com 'Organizar motoboys' (o motoboy e o financeiro não); a recusa fica na auditoria", async () => {
    const m = await pessoa("motoboy");
    for (const cargo of ["motoboy", "financeiro", "atendente", "cozinheira", "contador", "supervisor"]) {
      const quem = cargo === "motoboy" ? m : await atorDoCargo(db, cargo);
      expect((await erroDe(verPrestacoes(db, quem))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(previaDaPrestacao(db, quem, { motoboyId: m.usuarioId, modo: "turno" }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(fecharPrestacao(db, quem, {}))).codigo, cargo).toBe("sem_permissao");
    }
    expect((await verPrestacoes(db, await atorDoCargo(db, "gerente"))).motoboys).toBeDefined();
    const recusas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${m.usuarioId} AND resultado = 'recusado' AND acao = 'motoboys.organizar'`.execute(db)).rows[0]!.n;
    expect(recusas).toBeGreaterThanOrEqual(3);
  });
});

describe("concorrência: dois caixas, a prestação e o motoboy, a prestação e a regra, dois ajustes (sem impasse)", () => {
  const semImpasse = (r: PromiseSettledResult<unknown>, onde: string) => {
    if (r.status !== "rejected") return;
    const e = r.reason as { code?: string; message?: string };
    expect(e.code, onde).not.toBe("40P01");
    expect(String(e.message), onde).not.toMatch(/mudou agora mesmo\. Atualize a tela/);
  };
  const RODADAS = 8;

  it("dois caixas fechando a mesma prestação ao mesmo tempo (várias rodadas): uma só é gravada; o outro ouve quem fechou", { timeout: 240_000 }, async () => {
    const m = await pessoa("motoboy");
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaNaRua(m);
      await entregue(m, x.entregas[0]!);
      const p = await porSaida(m, x.saidaId);
      const r = await Promise.allSettled([fechar(caixa, p), fechar(caixa2, p)]);
      r.forEach((y, k) => semImpasse(y, `rodada ${i}, caixa ${k + 1}`));
      expect(r.filter((y) => y.status === "fulfilled"), `rodada ${i}`).toHaveLength(1);
      expect((r.find((y) => y.status === "rejected") as PromiseRejectedResult).reason.message, `rodada ${i}`).toMatch(/já foram prestadas por/);
    }
  });

  it("fim do turno x Entregue de outra entrega do mesmo motoboy (várias rodadas): sem impasse; o Entregue sempre vale", { timeout: 240_000 }, async () => {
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
      await fechar(caixa, await doTurno(m));
    }
  });

  it("prestação x Entregue repetido na mesma entrega (várias rodadas): os dois valem, sem impasse", { timeout: 240_000 }, async () => {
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

  it("prestação x regra nova salva ao mesmo tempo (várias rodadas): sem impasse; o valor é sempre o da versão do fim da entrega", { timeout: 240_000 }, async () => {
    const m = await pessoa("motoboy");
    for (let i = 0; i < RODADAS; i++) {
      await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 500 + i, contaNaoEntregue: false });
      const x = await saidaNaRua(m);
      await entregue(m, x.entregas[0]!);
      const p = await porSaida(m, x.saidaId);
      const [fecha, salva] = await Promise.allSettled([fechar(caixa, p), salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 900 + i, contaNaoEntregue: false })]);
      semImpasse(fecha, `rodada ${i}, fechar`);
      semImpasse(salva, `rodada ${i}, regra`);
      expect(fecha.status, `rodada ${i}`).toBe("fulfilled");
      expect(salva.status, `rodada ${i}`).toBe("fulfilled");
      expect((await itens((fecha as PromiseFulfilledResult<{ prestacaoId: number }>).value.prestacaoId)).map((y) => y.valor)).toEqual([500 + i]);
    }
  });

  it("dois ajustes ao mesmo tempo que, juntos, deixariam o devido negativo (várias rodadas): um só vale", { timeout: 240_000 }, async () => {
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 500, contaNaoEntregue: false });
    const fin = await atorDoCargo(db, "financeiro");
    const m = await pessoa("motoboy");
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaNaRua(m);
      await entregue(m, x.entregas[0]!);
      const r = await fechar(caixa, await porSaida(m, x.saidaId));
      const res = await Promise.allSettled([ajustar(fin, r.prestacaoId, -300, "Adiantamento descontado"), ajustar(socio, r.prestacaoId, -300, "Adiantamento descontado")]);
      res.forEach((y, k) => semImpasse(y, `rodada ${i}, ajuste ${k + 1}`));
      expect(res.filter((y) => y.status === "fulfilled"), `rodada ${i}`).toHaveLength(1);
      expect((res.find((y) => y.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/abaixo de zero/);
      expect((await noFinanceiro(r.prestacaoId, fin)).devidoCentavos).toBe(200);
    }
  });
});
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
    const versoes = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_regra_versao WHERE unidade_id = ${unidadeId}`.execute(db)).rows[0]!.n;
    const antes = await versoes();
    const a = await salvarRegraDoMotoboy(db, dono, { formato: "por_entrega", porEntregaCentavos: 650, contaNaoEntregue: false });
    expect(a.vigente).toMatchObject({ formato: "por_entrega", porEntregaCentavos: 650, contaNaoEntregue: false, por: dono.nome });
    expect(await versoes()).toBe(antes + 1);
    // O mesmo de novo: nenhuma versão nova.
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 650, contaNaoEntregue: false });
    expect(await versoes()).toBe(antes + 1);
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

describe("a prestação vira conta a pagar ao motoboy (E30 PR 8; H35 da 0073)", () => {
  const contaDa = async (prestacaoId: number) =>
    (await sql<{ conta_id: number }>`SELECT conta_id FROM fin_conta_pagar_motoboy WHERE prestacao_id = ${prestacaoId}`.execute(db)).rows.map((r) => r.conta_id);
  const acertosDa = async (contaId: number) =>
    (await sql<{ acao: string }>`SELECT acao FROM fin_conta_pagar_motoboy_acerto WHERE conta_id = ${contaId} ORDER BY ajuste_id`.execute(db)).rows.map((r) => r.acao);
  const tentativas = async (origem: string, alvo: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_automatico_tentativa WHERE origem = ${origem} AND alvo = ${alvo}`.execute(db)).rows[0]!.n;
  const minutos = (m: number) => new Date(Date.now() + m * 60_000);
  /** Uma prestação fechada pelo caixa: duas entregas entregues pela regra de R$ 7,00 por entrega (R$ 14,00). */
  async function prestacaoFechada(regra: "por_entrega" | "a_definir" = "por_entrega") {
    if (regra === "por_entrega") await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 700, contaNaoEntregue: false });
    else await salvarRegraDoMotoboy(db, socio, { formato: "a_definir" });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId, bairro2Id]);
    await entregue(m, x.entregas[0]!);
    await entregue(m, x.entregas[1]!);
    const r = await fechar(caixa, await porSaida(m, x.saidaId));
    return { prestacaoId: r.prestacaoId, motoboy: m };
  }
  /** Um erro simulado no banco (gatilho só de teste, só para um alvo), desfeito no fim. */
  async function comErroSimulado(tabela: string, coluna: string, alvo: number, codigo: string, fazer: () => Promise<void>) {
    const f = `teste_erro_moto_${s}_${++n}`;
    await sql.raw(`CREATE FUNCTION ${f}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.${coluna} = ${alvo} THEN RAISE EXCEPTION 'erro simulado ${codigo}' USING ERRCODE = '${codigo}'; END IF; RETURN NEW; END $$`).execute(db);
    await sql.raw(`CREATE TRIGGER ${f} BEFORE INSERT ON ${tabela} FOR EACH ROW EXECUTE FUNCTION ${f}()`).execute(db);
    try {
      await fazer();
    } finally {
      await sql.raw(`DROP TRIGGER ${f} ON ${tabela}`).execute(db);
      await sql.raw(`DROP FUNCTION ${f}()`).execute(db);
    }
  }

  it("a prestação com valor vira UMA conta (de novo e com quatro voltas ao mesmo tempo): a aprovar, vence em 7 dias, categoria Motoboys, sem fornecedor", { timeout: 120_000 }, async () => {
    const { prestacaoId, motoboy } = await prestacaoFechada();
    await Promise.all([1, 2, 3, 4].map(() => lancarPrestacoesDosMotoboys(conferente)));
    await lancarPrestacoesDosMotoboys(conferente);
    const contas = await contaDa(prestacaoId);
    expect(contas).toHaveLength(1);
    const fin = await atorDoCargo(db, "financeiro");
    const c = await verContaAPagar(db, fin, { id: contas[0]! });
    expect(c.origem).toBe("motoboy");
    expect(c.prestacao).toEqual({ id: prestacaoId, motoboy: motoboy.nome });
    expect(c.situacao).toBe("a_aprovar");
    expect(c.atual).toMatchObject({ valorCentavos: 1_400, fornecedorId: null, parcelas: [{ numero: 1, valorCentavos: 1_400, linhaDigitavel: null }] });
    expect(c.atual.descricao).toBe(`Motoboy ${motoboy.nome}: prestação nº ${prestacaoId} de ${c.atual.descricao.slice(-10)}`);
    const esperado = (await sql<{ v: string; m: string }>`
      SELECT to_char((p.fechada_em AT TIME ZONE u.fuso_horario)::date + 7, 'YYYY-MM-DD') AS v, to_char(p.fechada_em AT TIME ZONE u.fuso_horario, 'YYYY-MM') AS m
      FROM entrega_prestacao p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = ${prestacaoId}`.execute(db)).rows[0]!;
    expect(c.atual.parcelas[0]!.vencimento).toBe(esperado.v);
    expect(c.atual.competencia).toBe(esperado.m);
    const categoria = (await sql<{ chave: string }>`SELECT chave FROM fin_categoria WHERE id = ${c.atual.categoriaId}`.execute(db)).rows[0]!.chave;
    expect(categoria).toBe("taxas.motoboys");
    // Quem fechou a prestação (o caixa) é quem "lançou": não aprova; o sócio aprova.
    const aud = (await sql<{ op: string; usuario: number }>`SELECT detalhes->>'operacao' AS op, usuario_id AS usuario FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(contas[0]!)} ORDER BY id`.execute(db)).rows;
    expect(aud).toEqual([{ op: "lancar_conta_a_pagar", usuario: caixa.usuarioId }]);
    expect((await aprovarContaAPagar(db, socio, { id: contas[0]!, versao: 1 })).situacao).toBe("aprovada");
  });

  it("\"a definir\" não vira conta (nunca tem valor); a prestação de antes do financeiro também não", { timeout: 120_000 }, async () => {
    const { prestacaoId } = await prestacaoFechada("a_definir");
    await lancarPrestacoesDosMotoboys(conferente);
    expect(await contaDa(prestacaoId)).toEqual([]);
    const antiga = await prestacaoFechada();
    await semGatilhos(sql`UPDATE entrega_prestacao SET fechada_em = (SELECT desde FROM fin_motoboy_inicio) - interval '1 day' WHERE id = ${antiga.prestacaoId}`);
    await lancarPrestacoesDosMotoboys(conferente);
    expect(await contaDa(antiga.prestacaoId)).toEqual([]);
  });

  it("a diferença depois: a conta como nasceu ganha a versão nova (a aprovar); zerada, é cancelada; a já paga gera aviso; cada diferença uma vez", { timeout: 180_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const adm = await atorDoCargo(db, "administrador");
    const nomeBanco = `Banco motoboy ${s}`;
    const banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: nomeBanco })).contas.find((c) => c.nome === nomeBanco)!.id;
    const a = await prestacaoFechada();
    const b = await prestacaoFechada();
    const pg = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    const [ca] = await contaDa(a.prestacaoId);
    const [cb] = await contaDa(b.prestacaoId);
    const [cp] = await contaDa(pg.prestacaoId);
    await aprovarContaAPagar(db, socio, { id: cp!, versao: 1 });
    const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
    await pagarContaAPagar(db, fin, { chave: `pag-${randomUUID()}`, id: cp!, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 1_400 });
    await ajustar(fin, a.prestacaoId, 300, "Gorjeta combinada pelo gerente");
    await ajustar(fin, b.prestacaoId, -1_400, "Entregas pagas em outra prestação");
    await ajustar(fin, pg.prestacaoId, 200, "Gorjeta combinada pelo gerente");
    await Promise.all([1, 2, 3].map(() => lancarPrestacoesDosMotoboys(conferente)));
    const va = await verContaAPagar(db, fin, { id: ca! });
    expect(va.atual).toMatchObject({ versao: 2, valorCentavos: 1_700 });
    expect(va.atual.motivo).toContain("Diferença registrada na prestação");
    expect(va.situacao).toBe("a_aprovar");
    expect(await acertosDa(ca!)).toEqual(["versao"]);
    expect((await verContaAPagar(db, fin, { id: cb! })).situacao).toBe("cancelada");
    expect(await acertosDa(cb!)).toEqual(["cancelada"]);
    expect((await verContaAPagar(db, fin, { id: cp! })).situacao).toBe("paga");
    expect(await acertosDa(cp!)).toEqual(["avisada"]);
    const aviso = (await sql<{ texto: string; tipo: string }>`SELECT a.texto, a.tipo FROM fin_conta_pagar_motoboy_acerto k JOIN aviso a ON a.id = k.aviso_id WHERE k.conta_id = ${cp!}`.execute(db)).rows[0]!;
    expect(aviso.tipo).toBe("fin.conta_pagar.motoboy_diferenca");
    expect(aviso.texto).toContain("Estorne o pagamento em Contas a pagar, depois acerte o valor desta mesma conta. Não lance outra.");
  });

  it("a prestação com valor zero não vira conta; a diferença que dá valor depois faz a conta nascer com ele", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    // A tentativa que não foi entregue não conta nesta regra: a prestação fecha com R$ 0,00 pela regra.
    await salvarRegraDoMotoboy(db, socio, { formato: "por_entrega", porEntregaCentavos: 700, contaNaoEntregue: false });
    const m = await pessoa("motoboy");
    const x = await saidaNaRua(m, [bairroId]);
    await naoEntregue(m, x.entregas[0]!);
    const r = await fechar(caixa, await porSaida(m, x.saidaId));
    expect((await itens(r.prestacaoId)).map((i) => i.valor)).toEqual([0]);
    await lancarPrestacoesDosMotoboys(conferente);
    expect(await contaDa(r.prestacaoId)).toEqual([]);
    await ajustar(fin, r.prestacaoId, 900, "Valor combinado da corrida longa");
    await lancarPrestacoesDosMotoboys(conferente);
    const [c] = await contaDa(r.prestacaoId);
    expect((await verContaAPagar(db, fin, { id: c! })).atual.valorCentavos).toBe(900);
  });

  it("o erro passageiro não gasta tentativa; o que não passa: 3 tentativas espaçadas, um aviso de lançar à mão, e a conta nunca nasce depois (nem com dois workers)", { timeout: 120_000 }, async () => {
    const { prestacaoId } = await prestacaoFechada();
    await comErroSimulado("fin_conta_pagar_motoboy", "prestacao_id", prestacaoId, "40P01", async () => {
      const r = await lancarPrestacoesDosMotoboys(conferente);
      expect(r.passageiras).toBeGreaterThanOrEqual(1);
    });
    expect(await tentativas("motoboy_conta", prestacaoId)).toBe(0);
    const outra = await prestacaoFechada();
    await comErroSimulado("fin_conta_pagar_motoboy", "prestacao_id", outra.prestacaoId, "P0001", async () => {
      await lancarPrestacoesDosMotoboys(conferente);
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(29) });
      expect(await tentativas("motoboy_conta", outra.prestacaoId)).toBe(1);
      await Promise.all([lancarPrestacoesDosMotoboys(conferente, { agora: minutos(31) }), lancarPrestacoesDosMotoboys(conferente, { agora: minutos(31) })]);
      expect(await tentativas("motoboy_conta", outra.prestacaoId)).toBe(2);
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(125) });
    });
    expect(await tentativas("motoboy_conta", outra.prestacaoId)).toBe(3);
    const avisos = (await sql<{ texto: string; tipo: string }>`SELECT a.texto, a.tipo FROM fin_automatico_aviso f JOIN aviso a ON a.id = f.aviso_id WHERE f.origem = 'motoboy_conta' AND f.alvo = ${outra.prestacaoId} AND f.tipo = 'falha'`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.texto).toMatch(/^A prestação nº \d+ do motoboy .+ de \d{2}\/\d{2}\/\d{4} não virou conta a pagar \(devido R\$ 14,00\)\. Lance à mão em Contas a pagar\.$/);
    // Sem o erro, a prestação saiu da fila (e a trava confere o aviso): nunca nasce a conta depois, nem com dois workers.
    await Promise.all([lancarPrestacoesDosMotoboys(conferente, { agora: minutos(600) }), lancarPrestacoesDosMotoboys(conferente, { agora: minutos(600) })]);
    expect(await contaDa(outra.prestacaoId)).toEqual([]);
    await lancarPrestacoesDosMotoboys(conferente);
    expect(await contaDa(prestacaoId)).toHaveLength(1);
  });

  it("com o aviso das 3 falhas já dado, a conta nunca nasce, nem com dois workers que tinham a prestação na lista (a trava confere)", { timeout: 120_000 }, async () => {
    const { prestacaoId } = await prestacaoFechada();
    const { criarAlerta } = await import("../src/avisos");
    const aviso = await criarAlerta(db, { unidadeId, paraCargos: ["financeiro"], tipo: "fin.conta_pagar.motoboy_falhou", texto: "Teste: a prestação não virou conta." });
    await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('motoboy_conta', ${prestacaoId}, 'falha', ${aviso}::bigint)`.execute(db);
    await Promise.all([lancarPrestacoesDosMotoboys(conferente), lancarPrestacoesDosMotoboys(conferente)]);
    expect(await contaDa(prestacaoId)).toEqual([]);
    expect(await tentativas("motoboy_conta", prestacaoId)).toBe(0);
  });

  it("antes de contar a falha, confere se a conta já existe; a falha da diferença também conta e avisa (acerte esta mesma conta)", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const { prestacaoId } = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    await registrarFalhaDoMotoboy(conferente, { origem: "motoboy_conta", prestacaoId }, new Error("falhou"));
    expect(await tentativas("motoboy_conta", prestacaoId)).toBe(0);
    const [c] = await contaDa(prestacaoId);
    const aj = await ajustar(fin, prestacaoId, 500, "Gorjeta combinada pelo gerente");
    const ajusteId = (await sql<{ id: number }>`SELECT id FROM entrega_prestacao_ajuste WHERE prestacao_id = ${prestacaoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    expect(aj.ajustesCentavos).toBe(500);
    await comErroSimulado("fin_conta_pagar_motoboy_acerto", "ajuste_id", ajusteId, "P0001", async () => {
      await lancarPrestacoesDosMotoboys(conferente);
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(31) });
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(125) });
    });
    expect(await tentativas("motoboy_ajuste", ajusteId)).toBe(3);
    expect(await acertosDa(c!)).toEqual([]);
    const aviso = (await sql<{ texto: string }>`SELECT a.texto FROM fin_automatico_aviso f JOIN aviso a ON a.id = f.aviso_id WHERE f.origem = 'motoboy_ajuste' AND f.alvo = ${ajusteId}`.execute(db)).rows;
    expect(aviso).toHaveLength(1);
    expect(aviso[0]!.texto).toContain("Acerte o valor desta mesma conta à mão");
    // Depois do aviso, o acerto não acontece mais sozinho (a pessoa acerta à mão).
    await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(600) });
    expect(await acertosDa(c!)).toEqual([]);
  });

  it("24 horas com valor sem a conta (40001 que não para): um aviso de que o sistema continua tentando; some quando a conta nasce; nunca uma 2ª conta", { timeout: 120_000 }, async () => {
    const { prestacaoId } = await prestacaoFechada();
    const demora = async () =>
      (await sql<{ texto: string; resolvido: Date | null }>`SELECT a.texto, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM fin_automatico_aviso f JOIN aviso a ON a.id = f.aviso_id
        WHERE f.origem = 'motoboy_conta' AND f.alvo = ${prestacaoId} AND f.tipo = 'demora'`.execute(db)).rows;
    await comErroSimulado("fin_conta_pagar_motoboy", "prestacao_id", prestacaoId, "40001", async () => {
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(23 * 60) });
      expect(await demora()).toEqual([]);
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(25 * 60) });
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(48 * 60) });
    });
    const [aviso] = await demora();
    expect(aviso!.texto).toMatch(/ainda não virou conta a pagar\. O sistema continua tentando: não lance à mão\. Se o pagamento for urgente, avise o programador\.$/);
    expect(aviso!.resolvido).toBeNull();
    await Promise.all([lancarPrestacoesDosMotoboys(conferente, { agora: minutos(49 * 60) }), lancarPrestacoesDosMotoboys(conferente, { agora: minutos(49 * 60) })]);
    expect(await contaDa(prestacaoId)).toHaveLength(1);
    expect((await demora())[0]!.resolvido).toBeInstanceOf(Date);
    expect(await demora()).toHaveLength(1);
  });

  it("14 → -14 → +14 (revisão do PR 774, B1): a conta cancelada pelo sistema volta como conta nova de R$ 14,00; dois workers, uma só", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const { prestacaoId } = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    const [primeira] = await contaDa(prestacaoId);
    await ajustar(fin, prestacaoId, -1_400, "Entregas pagas em outra prestação");
    await lancarPrestacoesDosMotoboys(conferente);
    expect((await verContaAPagar(db, fin, { id: primeira! })).situacao).toBe("cancelada");
    await ajustar(fin, prestacaoId, 1_400, "Era desta prestação, afinal");
    await Promise.all([lancarPrestacoesDosMotoboys(conferente), lancarPrestacoesDosMotoboys(conferente)]);
    await lancarPrestacoesDosMotoboys(conferente);
    const contas = await contaDa(prestacaoId);
    expect(contas).toHaveLength(2);
    const nova = await verContaAPagar(db, fin, { id: contas.find((c) => c !== primeira)! });
    expect(nova.situacao).toBe("a_aprovar");
    expect(nova.atual.valorCentavos).toBe(1_400);
    expect((await verContaAPagar(db, fin, { id: primeira! })).situacao).toBe("cancelada");
    // A diferença que devolveu o valor é acertada (sem mudar nada) na conta nova, a que vale.
    expect(await acertosDa(primeira!)).toEqual(["cancelada"]);
    expect(await acertosDa(nova.id)).toEqual(["nada"]);
  });

  it("a conta cancelada por uma pessoa e depois uma diferença: o sistema não cria outra e avisa, com o devido", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const { prestacaoId, motoboy } = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    const [c] = await contaDa(prestacaoId);
    const { cancelarContaAPagar } = await import("../src/index");
    await cancelarContaAPagar(db, fin, { id: c!, motivo: "Paguei por fora, no dinheiro" });
    await ajustar(fin, prestacaoId, 300, "Gorjeta combinada pelo gerente");
    await lancarPrestacoesDosMotoboys(conferente);
    await lancarPrestacoesDosMotoboys(conferente);
    expect(await contaDa(prestacaoId)).toEqual([c]);
    expect(await acertosDa(c!)).toEqual(["avisada"]);
    const texto = (await sql<{ texto: string }>`SELECT a.texto FROM fin_conta_pagar_motoboy_acerto k JOIN aviso a ON a.id = k.aviso_id WHERE k.conta_id = ${c!}`.execute(db)).rows[0]!.texto;
    expect(texto).toBe(
      `A conta da prestação nº ${prestacaoId} de ${motoboy.nome} foi cancelada por ${fin.nome}, mas agora o devido é R$ 17,00. Confira se já foi pago por fora. Se não foi, lance uma conta à mão uma vez. O sistema não vai criar outra.`,
    );
  });

  it("a diferença que chega depois do aviso das 3 falhas: um aviso novo com o devido atualizado (L2)", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const { prestacaoId } = await prestacaoFechada();
    const { criarAlerta } = await import("../src/avisos");
    const aviso = await criarAlerta(db, { unidadeId, paraCargos: ["financeiro"], tipo: "fin.conta_pagar.motoboy_falhou", texto: "Teste: a prestação não virou conta." });
    await sql`INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('motoboy_conta', ${prestacaoId}, 'falha', ${aviso}::bigint)`.execute(db);
    await ajustar(fin, prestacaoId, 600, "Corrida longa combinada");
    await lancarPrestacoesDosMotoboys(conferente);
    await lancarPrestacoesDosMotoboys(conferente);
    const avisos = (await sql<{ texto: string }>`
      SELECT a.texto FROM fin_automatico_aviso f JOIN aviso a ON a.id = f.aviso_id JOIN entrega_prestacao_ajuste j ON j.id = f.alvo
      WHERE f.origem = 'motoboy_ajuste' AND f.tipo = 'diferenca' AND j.prestacao_id = ${prestacaoId}`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.texto).toContain("o devido agora é R$ 20,00. Se já lançou à mão, acerte o valor dessa conta");
    expect(await contaDa(prestacaoId)).toEqual([]);
  });

  /** A 1ª conta da prestação cancelada pelo sistema (o devido zerou) e o devido de volta: a 2ª geração fica pendente. */
  async function segundaGeracaoPendente() {
    const fin = await atorDoCargo(db, "financeiro");
    const r = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    await ajustar(fin, r.prestacaoId, -1_400, "Entregas pagas em outra prestação");
    await lancarPrestacoesDosMotoboys(conferente);
    await ajustar(fin, r.prestacaoId, 1_400, "Era desta prestação, afinal");
    return { ...r, fin };
  }

  it("1ª conta cancelada pelo sistema, 3 falhas na 2ª e depois +R$ 6,00: sai o aviso da diferença; a tela pede o lançamento à mão (774, 2ª rodada, L1 e L3)", { timeout: 120_000 }, async () => {
    const { prestacaoId, fin } = await segundaGeracaoPendente();
    await comErroSimulado("fin_conta_pagar_motoboy", "prestacao_id", prestacaoId, "P0001", async () => {
      await lancarPrestacoesDosMotoboys(conferente);
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(31) });
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(125) });
    });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_automatico_aviso WHERE origem = 'motoboy_conta' AND alvo = ${prestacaoId} AND tipo = 'falha'`.execute(db)).rows[0]!.n).toBe(1);
    expect((await noFinanceiro(prestacaoId)).naoVirouConta).toBe(true);
    await ajustar(fin, prestacaoId, 600, "Corrida longa combinada");
    await lancarPrestacoesDosMotoboys(conferente);
    const avisos = (await sql<{ texto: string }>`
      SELECT a.texto FROM fin_automatico_aviso f JOIN aviso a ON a.id = f.aviso_id JOIN entrega_prestacao_ajuste j ON j.id = f.alvo
      WHERE f.origem = 'motoboy_ajuste' AND f.tipo = 'diferenca' AND j.prestacao_id = ${prestacaoId}`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.texto).toContain("o devido agora é R$ 20,00");
  });

  it("o aviso de demora na 2ª geração (erro que não passa) não se resolve pela conta da 1ª; resolve quando a 2ª nasce (774, 2ª rodada, L2)", { timeout: 120_000 }, async () => {
    const { prestacaoId } = await segundaGeracaoPendente();
    const demora = async () =>
      (await sql<{ resolvido: Date | null }>`SELECT ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM fin_automatico_aviso f JOIN aviso a ON a.id = f.aviso_id
        WHERE f.origem = 'motoboy_conta' AND f.alvo = ${prestacaoId} AND f.tipo = 'demora'`.execute(db)).rows;
    await comErroSimulado("fin_conta_pagar_motoboy", "prestacao_id", prestacaoId, "40001", async () => {
      await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(25 * 60) });
    });
    expect(await demora()).toHaveLength(1);
    expect((await demora())[0]!.resolvido).toBeNull();
    await lancarPrestacoesDosMotoboys(conferente, { agora: minutos(26 * 60) });
    expect(await contaDa(prestacaoId)).toHaveLength(2);
    expect((await demora())[0]!.resolvido).toBeInstanceOf(Date);
  });

  it("o devido zerado numa conta mudada ou paga: o aviso diz para cancelar a conta, estornando antes se já foi paga (774, 2ª rodada, L6)", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const adm = await atorDoCargo(db, "administrador");
    const nomeBanco = `Banco zerado ${s}-${++n}`;
    const banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: nomeBanco })).contas.find((c) => c.nome === nomeBanco)!.id;
    const { prestacaoId } = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    const [c] = await contaDa(prestacaoId);
    await aprovarContaAPagar(db, socio, { id: c!, versao: 1 });
    const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
    await pagarContaAPagar(db, fin, { chave: `pag-${randomUUID()}`, id: c!, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 1_400 });
    await ajustar(fin, prestacaoId, -1_400, "Entregas pagas em outra prestação");
    await lancarPrestacoesDosMotoboys(conferente);
    const texto = (await sql<{ texto: string }>`SELECT a.texto FROM fin_conta_pagar_motoboy_acerto k JOIN aviso a ON a.id = k.aviso_id WHERE k.conta_id = ${c!}`.execute(db)).rows[0]!.texto;
    expect(texto).toContain("o devido zerou");
    expect(texto).toContain("Cancele esta conta em Contas a pagar, estornando o pagamento antes. Não lance outra.");
  });

  it("o aporte enquanto o worker cancela a conta do motoboy zerado (pausa forçada no meio): o aporte é recusado", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const { lancarMovimentoDoSocio } = await import("../src/index");
    const { prestacaoId } = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    const [c] = await contaDa(prestacaoId);
    const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
    await ajustar(fin, prestacaoId, -1_400, "Entregas pagas em outra prestação");
    const [cancelou, aportou] = await comPausaNoCancelamento(db, c!, async () => {
      const worker = lancarPrestacoesDosMotoboys(conferente);
      await esperar(400);
      const aporte = lancarMovimentoDoSocio(db, socio, { chave: `aporte-moto-${randomUUID()}`, socioId: socio.usuarioId, tipo: "aporte", valorCentavos: 1_400, dia: hoje, contaPagarId: c!, descricao: "Pago ao motoboy pelo sócio" });
      return Promise.allSettled([worker, aporte]);
    });
    expect(cancelou.status).toBe("fulfilled");
    expect(aportou.status).toBe("rejected");
    expect(String((aportou as PromiseRejectedResult).reason.message)).toContain("cancelada");
    expect((await verContaAPagar(db, fin, { id: c! })).situacao).toBe("cancelada");
    expect(await acertosDa(c!)).toEqual(["cancelada"]);
  });

  it("14 → aporte do sócio → -14 → +14 (revisão do PR 775, B1): a conta paga pelo sócio não é cancelada nem muda; só avisa", { timeout: 120_000 }, async () => {
    const fin = await atorDoCargo(db, "financeiro");
    const { lancarMovimentoDoSocio } = await import("../src/index");
    const { prestacaoId } = await prestacaoFechada();
    await lancarPrestacoesDosMotoboys(conferente);
    const [c] = await contaDa(prestacaoId);
    const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.d;
    await lancarMovimentoDoSocio(db, socio, { chave: `aporte-moto-${randomUUID()}`, socioId: socio.usuarioId, tipo: "aporte", valorCentavos: 1_400, dia: hoje, contaPagarId: c!, descricao: "Pago ao motoboy pelo sócio" });
    await ajustar(fin, prestacaoId, -1_400, "Entregas pagas em outra prestação");
    await lancarPrestacoesDosMotoboys(conferente);
    const det = await verContaAPagar(db, fin, { id: c! });
    expect(det.situacao).not.toBe("cancelada");
    expect(det.atual.valorCentavos).toBe(1_400);
    const aviso = (await sql<{ texto: string }>`SELECT a.texto FROM fin_conta_pagar_motoboy_acerto k JOIN aviso a ON a.id = k.aviso_id WHERE k.conta_id = ${c!} ORDER BY k.ajuste_id`.execute(db)).rows;
    expect(aviso).toHaveLength(1);
    // O devido zerado: depois do estorno, cancele (2ª rodada do PR 775, L1).
    expect(aviso[0]!.texto).toContain(`Esta conta foi paga pelo sócio ${socio.nome}. Peça a um sócio para estornar o aporte e depois cancele esta mesma conta. Não lance outra.`);
    await ajustar(fin, prestacaoId, 1_400, "Era desta prestação, afinal");
    await lancarPrestacoesDosMotoboys(conferente);
    expect(await acertosDa(c!)).toEqual(["avisada", "nada"]);
    expect(await contaDa(prestacaoId)).toEqual([c]);
  });

  it("os avisos do motoboy no catálogo; a categoria Motoboys existe no plano", async () => {
    const { aparenciaDoAviso, destinoDoAviso } = await import("../src/central-de-alertas-comum");
    for (const tipo of ["fin.conta_pagar.motoboy_falhou", "fin.conta_pagar.motoboy_demorando", "fin.conta_pagar.motoboy_diferenca", "fin.conta_pagar.motoboy_diferenca_falhou"]) {
      expect(aparenciaDoAviso(tipo, "alerta").titulo, tipo).not.toBe("Aviso");
      expect(destinoDoAviso("financeiro", tipo, "alerta", {}).destino?.caminho, tipo).toBe("/financeiro/contas-a-pagar");
      expect(destinoDoAviso("gerente", tipo, "alerta", {}).visivel, tipo).toBe(false);
    }
    const plano = await verPlanoDeContas(db, socio);
    expect(plano.grupos.flatMap((g) => g.categorias).some((c) => c.chave === "taxas.motoboys" && c.ativa)).toBe(true);
  });
});

