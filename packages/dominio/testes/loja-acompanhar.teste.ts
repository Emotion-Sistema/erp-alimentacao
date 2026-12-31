/**
 * Acompanhamento do pedido online (E28 parte 1, decisão 0068; RC-08 itens 6 e 7 e critério 6; RC-10 §8). Contra
 * PostgreSQL real, só dados fictícios, com a loja no papel restrito dela (`erp_loja`, decisão 0059) e o Pix de SIMULAÇÃO.
 * Cobre: o link certo mostra o pedido (o mínimo); código errado, de outro pedido, vencido ou da conta apagada não mostra
 * nada; as etapas avançam com a produção, a retirada e a entrega; a posição na fila e a previsão vêm da estimativa da
 * cozinha; a conta só abre os próprios pedidos; e ler o link nunca mexe no estoque nem nos tickets (RC-01).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  aceitarSaida,
  montarSaida,
  NA_RUA_A_CADA_S,
  passoNaEntrega,
  sairComASaida,
  abrirRetiradas,
  anonimizarPedidosDaLoja,
  apagarContaDoCliente,
  avisarParados,
  clubeDaConta,
  CORTESIA_SEM_PEDIDO_PAGO,
  cpfFicticio,
  entrarNoClube,
  pedirCortesiaDeAniversario,
  salvarPresente,
  salvarRegrasDoClube,
  VERSAO_DO_ACEITE_DO_CLUBE,
  CARRINHO_JA_VIROU_PEDIDO,
  PAGAR_REPETIDO_DIFERENTE,
  resumoDaChaveDoCarrinho,
  MOTIVO_CARRINHO_ENCERRADO,
  CARTAO_NAO_CONFIRMADO,
  conferirPagamentosOnline,
  DEVOLVENDO_A_CADA_S,
  ProvedorCartaoSimulado,
  proximaLeituraEmMs,
  cadastrarEstacao,
  CODIGO_DE_TESTE,
  conferirEstoque,
  contaDaSessao,
  entrarComCodigo,
  enviadorSimulado,
  enviarRodada,
  entregarRetirada,
  ErroDeRegra,
  estimarRodadaNoCenario,
  lancarItem,
  lerCenario,
  linkDoPedidoDaConta,
  LINKS_POR_PEDIDO,
  pagarPedidoOnline,
  pausarVenda,
  pedidosDaConta,
  pedirCodigoDeEntrada,
  relatorioDeVendas,
  verPedido,
  criarAlerta,
  abrirCaixa,
  criarTerminal,
  criarUsuario,
  entrar,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  pegarRetirada,
  processarDevolucoesOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  revogarEstacao,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  simularPagamentoOnline,
  tocarItens,
  tratarAvisoPix,
  verContaDoCliente,
  verPedidoOnline,
  VERSAO_DO_ACEITE,
  type Ator,
  type FornecedorDeCenario,
  type ProvedorCartao,
  type ProvedorPix,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { textoDaSenha } from "../src/pedidos-comum";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDoPapel, complementoDeTeste, conferenciaDoWorker, bancoDeTeste, prepararDados, soEstesParados, TODA_A_FILA, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
/** O worker (papel erp_worker) na conferência pedida pelo "Simular pagamento" (Portão 3, M2). */
let conferente: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let motoboy: Ator;
let unidadeId: number;
let burger: number;
let refri: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const NOME_DO_BAIRRO = `Bairro Acompanhar ${s}`;
const MINUTOS_DO_BAIRRO = 25;
// Grande de propósito (revisão do PR 344, M3): tirar o prazo a mais da conta muda a previsão bem além do arredondamento.
const PRAZO_EXTRA = 30;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: PRAZO_EXTRA };
/** Nada de outro arquivo de teste (o banco é dividido): pedir código de entrada sem esbarrar no limite por e-mail. */
const email = () => `acompanhar.${s}.${++n}@exemplo.com`;
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;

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
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  caixa = await atorDoCargo(db, "caixa");
  motoboy = await atorDoCargo(db, "motoboy");
  unidadeId = gerente.unidadeId!;
  const cat = (await salvarCategoria(db, gerente, { nome: `Acompanhar ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa acompanhar ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  const lata = (await salvarIngrediente(db, gerente, { nome: nome("Lata"), unidadeBase: "un", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, {
    itens: [
      { ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 },
      { ingredienteId: lata, quantidade: "1000", local: "em_uso", valorCentavos: 1000 },
    ],
  });
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  // Sem tipo de produção: não passa pela cozinha (bebida da geladeira).
  refri = (await salvarProduto(db, gerente, { nome: nome("Refri"), categoriaId: cat, precoCentavos: 600, tipoProducaoId: null })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: refri, receita: { rende: "1", itens: [{ ingredienteId: lata, quantidade: "1" }] } });
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: NOME_DO_BAIRRO, taxaCentavos: 500, minutosEntrega: MINUTOS_DO_BAIRRO });
  bairroId = v.bairros.find((b) => b.nome === NOME_DO_BAIRRO)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  // Sem Elevador na unidade (o Pronto da cozinha já vale para a retirada), e um tablet com a cozinheira dentro.
  for (const id of await elevadores()) await revogarEstacao(db, gerente, id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet acompanhar") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, prazoExtraMin: 0, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, gerente, cozinha.id);
  await loja.destroy();
  await conferente.destroy();
  await db.destroy();
});

const ENDERECO = { rua: "Rua das Acácias Secretas", numero: "987", complemento: "Apto 654", referencia: "Ao lado da padaria escondida", cep: "36099123" };
type Itens = { produtoId: number; quantidade: number; observacao?: string }[];

/** O "Pagar" pela loja (papel erp_loja), como a tela faz: revisa, paga e devolve o segredo do link e o pedido. */
async function pagar(o: { receber: "entrega" | "retirada"; itens?: Itens; contaId?: number | null; segredoDaConta?: string; nomeDoCliente?: string; tel?: string; chave?: string }) {
  const corpo = {
    chave: o.chave ?? `acomp-${randomUUID()}`,
    receber: o.receber,
    ...(o.receber === "entrega" ? { bairroId, endereco: ENDERECO } : {}),
    itens: o.itens ?? [{ produtoId: burger, quantidade: 2 }],
    cliente: { nome: o.nomeDoCliente ?? "Ana Maria Souza", telefone: o.tel ?? telefoneDeTeste() },
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: o.contaId ?? null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const pedido = { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos };
  const r = await pagarPedidoOnline(loja, pedido, { contaId: o.contaId ?? null, segredoDaConta: o.segredoDaConta ?? null }, pix);
  const pedidoId = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.pedido_id;
  // O corpo inteiro do "Pagar": o "Pagar" repetido só vale com o MESMO corpo (Portão 3, M5).
  return { segredo: r.acompanhar, pedidoId, chave: corpo.chave, corpo: pedido };
}
/** O banco (simulado) confirma: o pedido vai para a cozinha. */
const confirmar = (segredo: string) => simularPagamentoOnline(loja, segredo, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(conferente, { pix: new ProvedorPixSimulado(conferente) }) });
async function pagarEConfirmar(o: Parameters<typeof pagar>[0]) {
  const p = await pagar(o);
  await confirmar(p.segredo);
  return p;
}
/** O link como a loja lê (papel erp_loja). */
const ver = (segredo: string, agora?: Date) => verPedidoOnline(loja, segredo, { simulacao: true, env: DURANTE, ...(agora ? { agora } : {}) });
const verAcomp = async (segredo: string) => (await ver(segredo))!.acompanhamento!;
const daqui = (horas: number) => new Date(Date.now() + horas * 3600_000);
async function ticketItens(pedidoId: number): Promise<number[]> {
  return (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
}
const tocar = async (pedidoId: number, para: "fila" | "preparo" | "pronto") => tocarItens(db, cozinha.token, { ticketItemIds: await ticketItens(pedidoId), para });
async function retiradaDe(pedidoId: number): Promise<number> {
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  return (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
}
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; baixas: number; movimentos: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM estoque_movimento) AS movimentos`.execute(db)
  ).rows[0]!;

/** Todas as chaves de um JSON, em qualquer nível. */
function chavesDe(x: unknown, saida = new Set<string>()): Set<string> {
  if (Array.isArray(x)) x.forEach((y) => chavesDe(y, saida));
  else if (x && typeof x === "object")
    for (const [k, y] of Object.entries(x)) {
      saida.add(k);
      chavesDe(y, saida);
    }
  return saida;
}
/** As únicas chaves que a página do link pode receber (qualquer campo novo tem de passar por aqui de propósito). */
const CHAVES_PERMITIDAS = [
  "situacao", "nome", "bairro", "acompanhamento", "logado", "forma", "texto", "receber", "itens", "quantidade", "totalCentavos",
  "subtotalCentavos", "taxaEntregaCentavos", "descontoCentavos", "faturaEmpresaCentavos", "aPagarCentavos", "pix",
  "copiaECola", "expiraEm", "simulacao", "simulacaoPedeCodigo",
  // a senha do dia do pedido para retirar (decisão 0066, H130 a H137): só o número, depois de pago
  "senha",
  // a troca por prêmios do Clube (parte 4 da 0072): o item marcado como prêmio, os pontos usados e o valor dos prêmios
  "premio", "resgatePontos", "resgateCentavos",
  // endereço da entrega (H3 respondida em 17/12/2026: o fundamental)
  "endereco", "rua", "numero", "complemento",
  // acompanhamento
  "etapa", "etapas", "pedidosAFrente", "previsao", "previstoPara", "mudou", "calculadoEm",
  // o código da entrega com o pedido na rua (E29 parte 2, decisão 0073): os 4 números que o cliente mostra ao entregador
  "codigoDeEntrega",
  // pagar na entrega (E29 parte 5, decisão 0073): a forma, o valor e o troco que o cliente escolheu, e se o caixa já marcou Pago
  "naEntrega", "valorCentavos", "trocoParaCentavos", "trocoCentavos", "pago",
].sort();

async function novaConta() {
  const e = email();
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email: e, codigo: codigoDeTeste, cadastro: { nome: "Bruna Cliente", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { segredo: r.segredo, contaId: (await contaDaSessao(db, r.segredo))!.contaId };
}

describe("o link de acompanhamento (E28, decisão 0068)", () => {
  it("o link certo mostra o pedido, só o necessário: primeiro nome, endereço da entrega, itens, etapas e previsão; antes de pagar, sem etapas", async () => {
    const tel = telefoneDeTeste();
    const p = await pagar({ receber: "entrega", itens: [{ produtoId: burger, quantidade: 2 }, { produtoId: refri, quantidade: 1 }], tel });
    const antes = (await ver(p.segredo))!;
    expect(antes).toMatchObject({ situacao: "aguardando_pagamento", nome: "Ana", bairro: NOME_DO_BAIRRO, acompanhamento: null });
    // H3 (resposta do responsável): na entrega, o endereço que importa para receber: rua, número, complemento e bairro.
    expect(antes.endereco).toEqual({ rua: ENDERECO.rua, numero: ENDERECO.numero, complemento: ENDERECO.complemento });
    await confirmar(p.segredo);
    const x = (await ver(p.segredo))!;
    expect(x).toMatchObject({ situacao: "pago", nome: "Ana", bairro: NOME_DO_BAIRRO, receber: "entrega" });
    const a = x.acompanhamento!;
    expect(a.etapa).toBe("recebido");
    expect(a.etapas).toEqual(["recebido", "na_fila", "em_preparo", "pronto", "saiu_para_entrega", "entregue"]);
    // Cada item: o hambúrguer na cozinha (recebido) e o refrigerante, que não passa pela cozinha, pronto.
    expect(a.itens).toEqual([
      { nome: expect.stringMatching(/^Burger /), quantidade: 2, situacao: "recebido" },
      { nome: expect.stringMatching(/^Refri /), quantidade: 1, situacao: "pronto" },
    ]);
    expect(a.previsao).toMatchObject({ mudou: false });
    expect(Date.parse(a.previsao!.previstoPara!)).toBeGreaterThan(Date.now());
    expect(a.pedidosAFrente).toBeGreaterThanOrEqual(0);
    // Nada além do permitido (nenhum campo de id passa pela lista); nada do telefone, do resto do nome, da referência e do
    // CEP do endereço nem de quem trabalha.
    expect([...chavesDe(x)].sort().filter((k) => !CHAVES_PERMITIDAS.includes(k))).toEqual([]);
    const texto = JSON.stringify(x);
    for (const proibido of [tel, tel.slice(-8), "Maria", "Souza", ENDERECO.referencia, ENDERECO.cep, p.chave, "Cozinheira", "sistema", "bairroId"])
      expect(texto, proibido).not.toContain(proibido);
  });

  it("código errado, de outro formato, só com o número do pedido ou trocado numa letra: nada (igual a inexistente); o código de outro pedido mostra só aquele", async () => {
    const a = await pagarEConfirmar({ receber: "retirada", nomeDoCliente: "Carla Primeira" });
    const b = await pagarEConfirmar({ receber: "retirada", nomeDoCliente: "Diego Segundo" });
    const trocado = a.segredo.slice(0, -1) + (a.segredo.endsWith("A") ? "B" : "A");
    for (const errado of [trocado, "A".repeat(43), String(a.pedidoId).padStart(43, "0"), String(a.pedidoId), "", a.segredo + "x", a.segredo.slice(1), a.chave, ` ${a.segredo}`])
      expect(await ver(errado), errado).toBeNull();
    for (const errado of [null, undefined, 123, { segredo: a.segredo }, [a.segredo]]) expect(await verPedidoOnline(loja, errado)).toBeNull();
    const deA = (await ver(a.segredo))!;
    const deB = (await ver(b.segredo))!;
    expect(deA.nome).toBe("Carla");
    expect(deB.nome).toBe("Diego");
    expect(JSON.stringify(deB)).not.toContain("Carla");
    // Na retirada, sem bairro nem endereço.
    expect(deA.bairro).toBeNull();
    expect(deA.endereco).toBeNull();
    expect(deA.acompanhamento!.etapas).toEqual(["recebido", "na_fila", "em_preparo", "pronto", "pronto_para_retirada", "entregue"]);
  });

  it("retirada: as etapas avançam com o tablet da cozinha e o Peguei e o Entregue do atendente; ler o link não mexe no estoque nem nos tickets", async () => {
    const p = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    const antes = await efeitos(p.pedidoId);
    expect(antes).toMatchObject({ tickets: 1, baixas: 1 });
    expect((await verAcomp(p.segredo)).etapa).toBe("recebido");
    await tocar(p.pedidoId, "fila");
    let a = await verAcomp(p.segredo);
    expect([a.etapa, a.itens[0]!.situacao]).toEqual(["na_fila", "na_fila"]);
    await tocar(p.pedidoId, "preparo");
    a = await verAcomp(p.segredo);
    expect([a.etapa, a.itens[0]!.situacao]).toEqual(["em_preparo", "em_preparo"]);
    expect(a.previsao).not.toBeNull();
    await tocar(p.pedidoId, "pronto");
    a = await verAcomp(p.segredo);
    expect([a.etapa, a.itens[0]!.situacao]).toEqual(["pronto", "pronto"]);
    // Pronto na retirada: sem previsão (já está pronto) e sem fila.
    expect(a.previsao).toBeNull();
    expect(a.pedidosAFrente).toBeNull();
    const retirada = await retiradaDe(p.pedidoId);
    await pegarRetirada(db, atendente, { retiradaId: retirada });
    expect((await verAcomp(p.segredo)).etapa).toBe("pronto_para_retirada");
    await entregarRetirada(db, atendente, { retiradaId: retirada });
    // Pago e Entregue: o pedido fechou; o link continua mostrando "Entregue".
    expect((await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]?.situacao).toBe("fechado");
    a = await verAcomp(p.segredo);
    expect(a.etapa).toBe("entregue");
    expect(a.previsao).toBeNull();
    // Ler 20 vezes não gera baixa nem ticket (RC-01).
    for (let i = 0; i < 20; i++) await ver(p.segredo);
    expect(await efeitos(p.pedidoId)).toEqual(antes);
  });

  it("entrega: pronto mostra o tempo do bairro; o 'Levei ao caixa' do atendente não muda a etapa; o Saí do motoboy vira 'Saiu para entrega' e o Entregue dele, 'Entregue' (E29); o link vale 24 h depois do fim", async () => {
    const p = await pagarEConfirmar({ receber: "entrega", itens: [{ produtoId: burger, quantidade: 1 }] });
    await tocar(p.pedidoId, "pronto");
    let a = await verAcomp(p.segredo);
    expect(a.etapa).toBe("pronto");
    // Pronto na entrega: a embalagem (padrão 2 min) mais o tempo do bairro; nada de fila.
    const pronto = Date.parse(a.previsao!.previstoPara!) - Date.parse(a.calculadoEm);
    expect(pronto).toBeGreaterThanOrEqual(MINUTOS_DO_BAIRRO * 60_000);
    expect(pronto).toBeLessThanOrEqual((MINUTOS_DO_BAIRRO + 2 + 5) * 60_000);
    expect(a.pedidosAFrente).toBeNull();
    const retirada = await retiradaDe(p.pedidoId);
    await pegarRetirada(db, atendente, { retiradaId: retirada });
    // Na entrega, o Peguei não muda a etapa (ainda não saiu).
    expect((await verAcomp(p.segredo)).etapa).toBe("pronto");
    // "Levei ao caixa" (o Entregue do atendente no pedido de entrega; E29, decisão 0073): ainda não saiu, e não fecha.
    await entregarRetirada(db, atendente, { retiradaId: retirada });
    expect((await verAcomp(p.segredo)).etapa).toBe("pronto");
    expect((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows).toHaveLength(0);
    // O caixa monta a saída; o motoboy aceita (ainda "pronto") e toca Saí.
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId });
    expect((await verAcomp(p.segredo)).etapa).toBe("pronto");
    await sairComASaida(db, motoboy, { saidaId });
    a = await verAcomp(p.segredo);
    expect(a.etapa).toBe("saiu_para_entrega");
    // A previsão: a hora da saída mais o tempo do bairro.
    const falta = Date.parse(a.previsao!.previstoPara!) - Date.parse(a.calculadoEm);
    expect(falta).toBeGreaterThan((MINUTOS_DO_BAIRRO - 1) * 60_000);
    expect(falta).toBeLessThanOrEqual((MINUTOS_DO_BAIRRO + 5) * 60_000);
    const entregaId = (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.id;
    // O código da entrega (E29 parte 2): a página (no papel da loja) mostra os 4 números com o pedido na rua.
    expect(a.codigoDeEntrega).toMatch(/^\d{4}$/);
    await passoNaEntrega(db, motoboy, { entregaId, passo: "entregue", codigo: a.codigoDeEntrega!, chave: randomUUID() });
    expect((await verAcomp(p.segredo)).etapa).toBe("entregue");
    expect((await verAcomp(p.segredo)).codigoDeEntrega).toBeNull();
    // O pedido fechou (Pago e Entregue). O link vale mais 24 h e depois some (igual a inexistente).
    expect((await ver(p.segredo, daqui(23)))?.acompanhamento?.etapa).toBe("entregue");
    expect(await ver(p.segredo, daqui(25))).toBeNull();
  });

  it("pedido parado (sem fim) vale no máximo 7 dias; pagamento a devolver vale enquanto o dinheiro não volta, e 24 h depois da devolução", async () => {
    const p = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    expect(await ver(p.segredo, daqui(6 * 24))).not.toBeNull();
    expect(await ver(p.segredo, daqui(7 * 24 + 1))).toBeNull();
    // A loja pausou no meio do pagamento: pagou e não deu para fazer, o dinheiro volta sozinho.
    const d = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    const txid = (await sql<{ txid: string }>`SELECT lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.chave = loja_chave_resumo(${d.chave})`.execute(db)).rows[0]!.txid;
    await pausarVenda(db, gerente, { canal: "delivery", minutos: 30, motivo: "Teste do acompanhamento" });
    try {
      const { aviso } = await pix.pagar(txid);
      expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["loja_fechada"]);
    } finally {
      await abrirSempre(db);
    }
    expect((await ver(d.segredo))?.situacao).toBe("a_devolver");
    // O pedido foi cancelado agora; 3 dias depois, com o dinheiro ainda a devolver, o link continua valendo.
    expect((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${d.pedidoId} AND situacao = 'cancelado'`.execute(db)).rows).toHaveLength(1);
    expect((await ver(d.segredo, daqui(72)))?.situacao).toBe("a_devolver");
    // Quem devolve é o worker (no servidor, com o papel dele): o simulador com a conexão do sistema, não a da loja.
    // A fila pega as mais antigas primeiro, 20 por volta; com devoluções pendentes de outros arquivos da suíte no mesmo banco, a
    // deste teste podia ficar para a próxima volta (CI dos PRs 414, 436 e 442). Uma volta com a fila toda (apoio.ts).
    await processarDevolucoesOnline(db, { pix: new ProvedorPixSimulado(db), cartao: null }, { porVolta: TODA_A_FILA });
    expect((await ver(d.segredo))?.situacao).toBe("devolvido");
    expect((await ver(d.segredo, daqui(23)))?.situacao).toBe("devolvido");
    expect(await ver(d.segredo, daqui(25))).toBeNull();
    // A devolução não tem etapas de cozinha.
    expect((await ver(d.segredo))?.acompanhamento).toBeNull();
  });

  it("posição na fila e previsão: as da estimativa da cozinha (capacidade por quem entrou), mais o prazo a mais e o bairro; a fila anda", async () => {
    // Um pedido do balcão chega antes e ocupa a chapa.
    const { pedidoId: balcao } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Balcão Antes" });
    const { rodadaId: rb } = await lancarItem(db, atendente, { pedidoId: balcao, produtoId: burger, quantidade: 3 });
    await enviarRodada(db, atendente, { pedidoId: balcao, rodadaId: rb });
    const p = await pagarEConfirmar({ receber: "entrega", itens: [{ produtoId: burger, quantidade: 1 }] });
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${p.pedidoId} AND estado = 'enviada'`.execute(db)).rows[0]!.id;
    const a = await verAcomp(p.segredo);
    // A mesma conta da cozinha (lida agora, pelo papel do app): o preparo pela fila + prazo a mais + o tempo do bairro,
    // com o horário arredondado para cima de 5 em 5 minutos no relógio.
    const c = await lerCenario(db, unidadeId);
    const e = estimarRodadaNoCenario(c, rodada, true)!;
    expect(a.pedidosAFrente).toBe(e.pedidosAFrente);
    expect(a.pedidosAFrente).toBeGreaterThanOrEqual(1);
    const alvo = c.agora.getTime() + (e.prontoS + PRAZO_EXTRA * 60 + MINUTOS_DO_BAIRRO * 60) * 1000;
    const previsto = Date.parse(a.previsao!.previstoPara!);
    expect(new Date(previsto).getUTCMinutes() % 5).toBe(0);
    // Pelo lado seguro: nunca antes do alvo (a página leu o relógio uns milissegundos antes da conta do teste), e no máximo
    // o arredondamento de 5 minutos depois. Sem o prazo a mais (30 min), ficaria bem antes do alvo (revisão do PR 344, M3).
    expect(previsto).toBeGreaterThanOrEqual(alvo - 2_000);
    expect(previsto).toBeLessThanOrEqual(alvo + 5 * 60_000);
    // O balcão fica pronto: um pedido a menos na frente.
    await tocarItens(db, cozinha.token, { ticketItemIds: await ticketItens(balcao), para: "pronto" });
    const depois = await verAcomp(p.segredo);
    expect(depois.pedidosAFrente).toBe(a.pedidosAFrente! - 1);
    // O prometido no envio era bem menor que a previsão de agora: a página avisa que a previsão mudou.
    await sql`INSERT INTO rodada_estimativa (rodada_id, motivo, pronto_s, previsto_para, faixa_de, faixa_ate, em)
      VALUES (${rodada}, 'envio', 1, now() - interval '1 hour', 0, 5, now() - interval '1 hour')`.execute(db);
    expect((await verAcomp(p.segredo)).previsao!.mudou).toBe(true);
  });

  it("a fila guardada de antes do pedido chegar à cozinha é lida de novo (a previsão e a posição não somem); a que já tem o pedido, não", async () => {
    const p = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    // A loja guarda a fila por alguns segundos: esta é de antes da confirmação (o pedido ainda não estava na cozinha).
    const velha = await lerCenario(loja, unidadeId);
    const lidas: boolean[] = [];
    const guardada =
      (paraNaoFresco: Awaited<ReturnType<typeof lerCenario>>): FornecedorDeCenario =>
      async (u, fresco) => {
        lidas.push(fresco);
        return fresco ? lerCenario(loja, u) : paraNaoFresco;
      };
    await confirmar(p.segredo);
    const a = (await verPedidoOnline(loja, p.segredo, { simulacao: true, env: DURANTE, cenario: guardada(velha) }))!.acompanhamento!;
    expect(lidas).toEqual([false, true]);
    expect(a.etapa).toBe("recebido");
    expect(a.previsao).not.toBeNull();
    expect(a.pedidosAFrente).not.toBeNull();
    // Com a fila guardada que já tem o pedido: nada de ler de novo.
    lidas.length = 0;
    const atual = await lerCenario(loja, unidadeId);
    expect((await verPedidoOnline(loja, p.segredo, { simulacao: true, env: DURANTE, cenario: guardada(atual) }))!.acompanhamento!.previsao).not.toBeNull();
    expect(lidas).toEqual([false]);
  });

  it("'Pagar' repetido com a chave de um carrinho cujo pedido já terminou (link vencido): resposta útil, sem link novo gravado, sem 500", async () => {
    const linksDe = async (chave: string) =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n;
    const repetir = (chave: string, contaId: number | null = null) =>
      pagarPedidoOnline(loja, { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Igor", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 }, { contaId }, pix);
    // 1. Um pedido de 8 dias atrás (passou do teto de 7 dias). Só no banco de teste: a data recua sem os gatilhos.
    const velho = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pedido SET criado_em = criado_em - interval '8 days' WHERE chave = loja_chave_resumo(${velho.chave})`.execute(trx);
    });
    expect(await ver(velho.segredo)).toBeNull();
    const antes = await linksDe(velho.chave);
    const e = await erroDe(repetir(velho.chave));
    expect([e.codigo, e.message, e.dados]).toEqual(["conflito", CARRINHO_JA_VIROU_PEDIDO, { motivo: MOTIVO_CARRINHO_ENCERRADO }]);
    expect(await linksDe(velho.chave)).toBe(antes);
    // 2. A conta foi apagada (LGPD): o mesmo carrinho também não ganha link.
    const eu = await novaConta();
    const daConta = await pagarEConfirmar({ receber: "retirada", contaId: eu.contaId, segredoDaConta: eu.segredo });
    await apagarContaDoCliente(loja, eu.segredo, { confirmar: true });
    const antes2 = await linksDe(daConta.chave);
    expect((await erroDe(repetir(daConta.chave))).message).toBe(CARRINHO_JA_VIROU_PEDIDO);
    expect(await linksDe(daConta.chave)).toBe(antes2);
    // 3. Com o link valendo, repetir o MESMO corpo continua devolvendo o MESMO pedido com um link novo (clique duplo,
    // recarregar).
    const vale = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    const r = await pagarPedidoOnline(loja, vale.corpo, { contaId: null }, pix);
    expect(r.acompanhar).not.toBe(vale.segredo);
    expect((await ver(r.acompanhar))?.situacao).toBe("pago");
    // 4. Só a chave, com outro corpo (outro nome e telefone; Portão 3, M5): 409 sem nenhum dado e sem link novo.
    const antes3 = await linksDe(vale.chave);
    const outro = await erroDe(repetir(vale.chave));
    expect([outro.codigo, outro.message, outro.dados]).toEqual(["conflito", PAGAR_REPETIDO_DIFERENTE, undefined]);
    expect(await linksDe(vale.chave)).toBe(antes3);
  });

  it("pedido NOVO cuja conta é apagada no mesmo instante: o 'Pagar' devolve o Pix mesmo assim (nunca 'carrinho encerrado', que trocaria a chave)", async () => {
    const eu = await novaConta();
    // O banco gera a cobrança e, nesse meio tempo, a conta é apagada (em outro aparelho): o link deixa de valer.
    const comApagar: ProvedorPix = Object.assign(Object.create(Object.getPrototypeOf(pix)) as ProvedorPix, pix, {
      criarCobranca: async (x: Parameters<ProvedorPix["criarCobranca"]>[0]) => {
        await apagarContaDoCliente(loja, eu.segredo, { confirmar: true });
        return pix.criarCobranca(x);
      },
    });
    const chave = `acomp-mesmo-instante-${randomUUID()}`;
    const corpo = { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], forma: "pix", totalVistoCentavos: 2500 };
    const r = await pagarPedidoOnline(loja, corpo, { contaId: eu.contaId, segredoDaConta: eu.segredo }, comApagar);
    // A resposta sai com o Pix (o cliente vê o que pagar); só o link, a partir daqui, não abre (LGPD).
    expect(r.pedido.situacao).toBe("aguardando_pagamento");
    expect(r.pedido.pix?.copiaECola).toBeTruthy();
    expect(await ver(r.acompanhar)).toBeNull();
    // Repetir a MESMA chave agora: aí sim, carrinho encerrado (sem link novo), e a loja troca a chave.
    expect((await erroDe(pagarPedidoOnline(loja, corpo, { contaId: null }, pix))).dados).toEqual({ motivo: MOTIVO_CARRINHO_ENCERRADO });
  });

  it("cartão sem confirmação (incerto) conta como pendente: o link não vence 24 h depois do fim e continua quando vira 'a devolver'", async () => {
    const cartao = new ProvedorCartaoSimulado(loja);
    let pendente: Parameters<ProvedorCartao["cobrarCartao"]>[0] | null = null;
    // A operadora recebe, mas não responde a tempo (e a consulta logo depois ainda não conhece a cobrança).
    const semResposta: ProvedorCartao = {
      nome: cartao.nome,
      simulacao: true,
      tokenValido: (t) => cartao.tokenValido(t),
      cobrarCartao: async (e) => {
        pendente = e;
        throw new Error("sem resposta");
      },
      consultarCobranca: (t) => cartao.consultarCobranca(t),
      conferirAviso: (a) => cartao.conferirAviso(a),
      devolver: (e) => cartao.devolver(e),
      consultarDevolucao: (c) => cartao.consultarDevolucao(c),
    };
    const corpo = {
      chave: `acomp-cartao-${randomUUID()}`,
      receber: "retirada",
      itens: [{ produtoId: burger, quantidade: 1 }],
      cliente: { nome: "Júlia Cartão", telefone: telefoneDeTeste() },
      forma: "cartao",
      cartaoToken: `SIMTOKA${randomBytes(12).toString("hex")}`,
      totalVistoCentavos: 2500,
    };
    const erros = console.error;
    console.error = () => undefined;
    try {
      expect((await erroDe(pagarPedidoOnline(loja, corpo, { contaId: null, env: DURANTE, conferencia: conferenciaDoWorker(conferente, { pix, cartao: semResposta }) }, pix, semResposta))).message).toBe(CARTAO_NAO_CONFIRMADO);
    } finally {
      console.error = erros;
    }
    // O mesmo carrinho leva ao mesmo pedido: o link (o pedido foi encerrado agora, sem ir para a cozinha).
    const { acompanhar } = await pagarPedidoOnline(loja, corpo, { contaId: null, env: DURANTE }, pix, cartao);
    expect((await ver(acompanhar))?.situacao).toBe("sem_confirmacao");
    // Antes da revisão (B4), vencia aqui; agora vale até resolver (com o teto de 7 dias).
    expect((await ver(acompanhar, daqui(25)))?.situacao).toBe("sem_confirmacao");
    expect(await ver(acompanhar, daqui(7 * 24 + 1))).toBeNull();
    // A operadora cobrou depois: o worker acha o dinheiro e ele fica a devolver (o link continua o mesmo).
    const doWorker = new ProvedorCartaoSimulado(db);
    await doWorker.cobrarCartao(pendente!);
    await conferirPagamentosOnline(db, new ProvedorPixSimulado(db), { cartao: doWorker, conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA } });
    expect((await ver(acompanhar, daqui(25)))?.situacao).toBe("a_devolver");
  });

  it("a página pergunta de novo: 3 s pagando, 5 s com o pedido andando, 20 s na rua (E29), 60 s com dinheiro a devolver; para no fim (entregue)", () => {
    const com = (situacao: string, etapa: Parameters<typeof proximaLeituraEmMs>[0]["acompanhamento"] = null) => proximaLeituraEmMs({ situacao, acompanhamento: etapa });
    expect(com("gerando")).toBe(3000);
    expect(com("aguardando_pagamento")).toBe(3000);
    expect(com("a_devolver")).toBe(DEVOLVENDO_A_CADA_S * 1000);
    // O cartão sem confirmação ainda muda (vira "a devolver" ou se resolve): devagar, mas pergunta (2ª rodada, item 2).
    expect(com("sem_confirmacao")).toBe(DEVOLVENDO_A_CADA_S * 1000);
    expect(DEVOLVENDO_A_CADA_S).toBeGreaterThanOrEqual(60);
    for (const etapa of ["recebido", "na_fila", "em_preparo", "pronto", "pronto_para_retirada"] as const) expect(com("pago", { etapa })).toBe(5000);
    expect(com("na_fatura", { etapa: "em_preparo" })).toBe(5000);
    // Na rua, até o Entregue do motoboy (E29, decisão 0073; antes da E29 parava aqui).
    expect(com("pago", { etapa: "saiu_para_entrega" })).toBe(NA_RUA_A_CADA_S * 1000);
    expect(NA_RUA_A_CADA_S).toBe(20);
    expect(com("pago", { etapa: "entregue" })).toBeNull();
    for (const s of ["devolvido", "expirado", "falhou", "recusado", "cancelado"]) expect(com(s)).toBeNull();
  });
});

describe("a conta do cliente e a exclusão a pedido (LGPD)", () => {
  it("a conta lista só os próprios pedidos e pede um link novo; de outra conta ou de convidado: não encontrado; teto de links", async () => {
    const eu = await novaConta();
    const outra = await novaConta();
    const p = await pagarEConfirmar({ receber: "retirada", contaId: eu.contaId, segredoDaConta: eu.segredo });
    const convidado = await pagarEConfirmar({ receber: "retirada" });
    const lista = await pedidosDaConta(loja, eu.contaId);
    const meu = lista.find((x) => x.texto && x.receber === "retirada")!;
    expect(lista.map((x) => x.texto)).toEqual(["Em andamento"]);
    expect((await verContaDoCliente(loja, eu.segredo))!.pedidos).toEqual(lista);
    expect(await pedidosDaConta(loja, outra.contaId)).toEqual([]);
    // Um link novo, do mesmo pedido, que abre o acompanhamento.
    const { acompanhar } = await linkDoPedidoDaConta(loja, eu.segredo, { ref: meu.ref });
    expect(acompanhar).not.toBe(p.segredo);
    expect((await ver(acompanhar))?.acompanhamento?.etapa).toBe("recebido");
    // Outra conta, o pedido do convidado, um número inventado, sem sessão: nada.
    const refConvidado = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE chave = loja_chave_resumo(${convidado.chave})`.execute(db)).rows[0]!.id;
    expect((await erroDe(linkDoPedidoDaConta(loja, outra.segredo, { ref: meu.ref }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(linkDoPedidoDaConta(loja, eu.segredo, { ref: refConvidado }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(linkDoPedidoDaConta(loja, eu.segredo, { ref: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(linkDoPedidoDaConta(loja, null, { ref: meu.ref }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(linkDoPedidoDaConta(loja, eu.segredo, { ref: "1" }))).codigo).toBe("dados_invalidos");
    // O teto de links por pedido (o mesmo do "Pagar"): o 21º é recusado.
    for (let i = 2; i < LINKS_POR_PEDIDO; i++) await linkDoPedidoDaConta(loja, eu.segredo, { ref: meu.ref });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_link WHERE loja_pedido_id = ${meu.ref}`.execute(db)).rows[0]!.n).toBe(LINKS_POR_PEDIDO);
    expect((await erroDe(linkDoPedidoDaConta(loja, eu.segredo, { ref: meu.ref }))).codigo).toBe("conflito");
  });

  it("corrida: o 'Pagar' repetido e o 'Acompanhar' da conta ao mesmo tempo, com 19 links: a mesma trava, nunca passam do teto de 20", async () => {
    const eu = await novaConta();
    const p = await pagar({ receber: "retirada", contaId: eu.contaId, segredoDaConta: eu.segredo });
    const [meu] = await pedidosDaConta(loja, eu.contaId);
    const links = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_link WHERE loja_pedido_id = ${meu!.ref}`.execute(db)).rows[0]!.n;
    for (let i = 1; i < LINKS_POR_PEDIDO - 1; i++) await linkDoPedidoDaConta(loja, eu.segredo, { ref: meu!.ref });
    expect(await links()).toBe(LINKS_POR_PEDIDO - 1);
    // Os links "antigos" (só no banco de teste): o teto do "Pagar" repetido por janela não entra nesta corrida.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pedido_link SET criado_em = criado_em - interval '1 hour' WHERE loja_pedido_id = ${meu!.ref}`.execute(trx);
    });
    // Outra conexão segura a trava do pedido (o resumo da chave, a que o "Acompanhar" usa): os dois têm de esperar por ela.
    let soltar = () => undefined as void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    let segurando = () => undefined as void;
    const segura = new Promise<void>((ok) => (segurando = ok));
    const trava = db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`loja_pedido:${resumoDaChaveDoCarrinho(p.chave)}`}))`.execute(trx);
      segurando();
      await solta;
    });
    await segura;
    let terminou = 0;
    const corrida = [
      pagarPedidoOnline(loja, p.corpo, { contaId: eu.contaId, segredoDaConta: eu.segredo }, pix).finally(() => terminou++),
      linkDoPedidoDaConta(loja, eu.segredo, { ref: meu!.ref }).finally(() => terminou++),
    ].map((x) => x.then(() => "ok" as const, (e: unknown) => (e instanceof ErroDeRegra ? e.codigo : e)));
    await new Promise((ok) => setTimeout(ok, 700));
    // Nenhum dos dois passou com a trava segura (antes, o "Pagar" travava pela chave em texto e passava).
    expect(terminou).toBe(0);
    expect(await links()).toBe(LINKS_POR_PEDIDO - 1);
    soltar();
    await trava;
    const r = await Promise.all(corrida);
    expect([...r].sort()).toEqual(["conflito", "ok"]);
    expect(await links()).toBe(LINKS_POR_PEDIDO);
  });

  it("pedido feito COM conta: rua, número e complemento só para a conta dona; só o link (sem sessão, ou outra conta): o bairro; pedido de convidado: o endereço para quem tem o link", async () => {
    const dona = await novaConta();
    const outra = await novaConta();
    const p = await pagarEConfirmar({ receber: "entrega", contaId: dona.contaId, segredoDaConta: dona.segredo });
    const como = (contaId: number | null | undefined) => verPedidoOnline(loja, p.segredo, { simulacao: true, env: DURANTE, ...(contaId !== undefined ? { contaId } : {}) });
    const completo = { rua: ENDERECO.rua, numero: ENDERECO.numero, complemento: ENDERECO.complemento };
    // A conta dona (o cookie do aparelho logado nela): o endereço completo.
    expect((await como(dona.contaId))!).toMatchObject({ endereco: completo, bairro: NOME_DO_BAIRRO, logado: true });
    // Sem sessão (o mesmo celular depois do "Sair", outro aparelho) e outra conta: só o bairro.
    for (const quem of [undefined, null, outra.contaId]) {
      const x = (await como(quem))!;
      expect(x).toMatchObject({ endereco: null, bairro: NOME_DO_BAIRRO, logado: true, receber: "entrega" });
      // A lista fechada sem o endereço: nem rua, nem número, nem complemento, nem o texto deles em lugar nenhum.
      expect([...chavesDe(x)].filter((k) => ["rua", "numero", "complemento"].includes(k))).toEqual([]);
      expect([...chavesDe(x)].sort().filter((k) => !CHAVES_PERMITIDAS.includes(k))).toEqual([]);
      for (const proibido of [ENDERECO.rua, ENDERECO.complemento, ENDERECO.referencia, ENDERECO.cep]) expect(JSON.stringify(x), proibido).not.toContain(proibido);
    }
    // O "Pagar" repetido com a chave e o MESMO corpo: com a conta dona, o endereço. Sem ela (outra conta ou ninguém logado),
    // a mesma chave e o mesmo corpo não bastam (Portão 3, M5): 409 sem nenhum dado.
    const repetir = async (contaId: number | null, segredoDaConta: string | null = null) => (await pagarPedidoOnline(loja, p.corpo, { contaId, segredoDaConta }, pix)).pedido.endereco;
    expect(await repetir(dona.contaId, dona.segredo)).toEqual(completo);
    for (const [quem, segredo] of [[null, null], [outra.contaId, outra.segredo]] as const) {
      const e = await erroDe(repetir(quem, segredo));
      expect([e.codigo, e.message, e.dados]).toEqual(["conflito", PAGAR_REPETIDO_DIFERENTE, undefined]);
    }
    // A conta saiu do aparelho (sessão encerrada): o cookie dela não vale mais, então a loja lê sem conta: só o bairro.
    // (A rota pega a conta pela sessão: `contaDaSessao` de uma sessão encerrada é nula; conferido na API.)
    // Pedido de convidado: o endereço continua para quem tem o link (sem sessão e com qualquer conta).
    const conv = await pagarEConfirmar({ receber: "entrega" });
    for (const quem of [null, outra.contaId]) expect((await verPedidoOnline(loja, conv.segredo, { simulacao: true, env: DURANTE, contaId: quem }))!.endereco).toEqual(completo);
  });

  it("apagar a conta a pedido invalida na hora todos os links dos pedidos dela (o do Pagar e os da conta)", async () => {
    const eu = await novaConta();
    const p = await pagarEConfirmar({ receber: "entrega", contaId: eu.contaId, segredoDaConta: eu.segredo });
    const [meu] = await pedidosDaConta(loja, eu.contaId);
    const { acompanhar } = await linkDoPedidoDaConta(loja, eu.segredo, { ref: meu!.ref });
    expect(await ver(p.segredo)).not.toBeNull();
    expect(await ver(acompanhar)).not.toBeNull();
    await apagarContaDoCliente(loja, eu.segredo, { confirmar: true });
    expect(await ver(p.segredo)).toBeNull();
    expect(await ver(acompanhar)).toBeNull();
    expect(await pedidosDaConta(loja, eu.contaId)).toEqual([]);
    // O pedido continua na cozinha (a exclusão apaga dados pessoais, não o pedido).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
  });
});

// ---------------------------------------------------------------- LGPD e aniversário (migração 0137)

/** Leva o pedido de retirada até o fim (Pronto na cozinha, Peguei e Entregue do atendente): pago e entregue, fechado. */
async function concluirRetirada(pedidoId: number) {
  for (const para of ["fila", "preparo", "pronto"] as const) await tocar(pedidoId, para);
  const r = await retiradaDe(pedidoId);
  await pegarRetirada(db, atendente, { retiradaId: r });
  await entregarRetirada(db, atendente, { retiradaId: r });
  expect((await sql<{ s: string }>`SELECT situacao AS s FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.s).toBe("fechado");
}
/** Leva o pedido de entrega até o fim (o motoboy entrega com o código). */
async function concluirEntrega(p: { pedidoId: number; segredo: string }) {
  await tocar(p.pedidoId, "pronto");
  const r = await retiradaDe(p.pedidoId);
  await pegarRetirada(db, atendente, { retiradaId: r });
  await entregarRetirada(db, atendente, { retiradaId: r });
  const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
  await aceitarSaida(db, motoboy, { saidaId });
  await sairComASaida(db, motoboy, { saidaId });
  const entregaId = (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.id;
  await passoNaEntrega(db, motoboy, { entregaId, passo: "entregue", codigo: (await verAcomp(p.segredo)).codigoDeEntrega!, chave: randomUUID() });
  expect((await sql<{ s: string }>`SELECT situacao AS s FROM pedido_fim WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]?.s).toBe("fechado");
}
/** O contato do pedido e o nome no pedido, como estão no banco. */
const contatoDoPedido = async (pedidoId: number) =>
  (
    await sql<{ nome: string; telefone: string | null; endereco: unknown; anonimizado: boolean; pedido_nome: string | null; itens: number; total: number }>`
      SELECT k.nome, k.telefone, k.endereco, k.anonimizado_em IS NOT NULL AS anonimizado, p.nome AS pedido_nome,
        (SELECT count(*)::int FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = p.id) AS itens, o.total_centavos AS total
      FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id JOIN pedido p ON p.id = o.pedido_id WHERE o.pedido_id = ${pedidoId}`.execute(db)
  ).rows[0]!;
const SEM_CONTATO = { nome: "Cliente", telefone: null, endereco: null, anonimizado: true, pedido_nome: "Cliente" };
/** Recua o fim do pedido (só no banco de teste, sem os gatilhos), para o prazo de 90 dias. */
async function recuarOFim(pedidoId: number, dias: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE pedido_fim SET em = now() - make_interval(days => ${dias}) WHERE pedido_id = ${pedidoId}`.execute(trx);
  });
}

describe("LGPD (decisão do responsável, 26/12/2026; Portão 3, M3): o contato dos pedidos sai", () => {
  it("excluir a conta: os pedidos concluídos ficam na hora com 'Cliente', sem telefone e sem endereço; o em andamento, quando conclui (o worker); itens e valores ficam", async () => {
    const eu = await novaConta();
    const entregue = await pagarEConfirmar({ receber: "entrega", itens: [{ produtoId: burger, quantidade: 1 }], contaId: eu.contaId, segredoDaConta: eu.segredo });
    await concluirEntrega(entregue);
    const andando = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], contaId: eu.contaId, segredoDaConta: eu.segredo });
    // De outra pessoa (convidado), concluído agora: não é tocado.
    const outro = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], nomeDoCliente: "Otávio Convidado" });
    await concluirRetirada(outro.pedidoId);
    const antes = await contatoDoPedido(entregue.pedidoId);
    expect(antes).toMatchObject({ telefone: expect.stringMatching(/^\d{10,11}$/), anonimizado: false });
    expect(antes.endereco).not.toBeNull();
    await apagarContaDoCliente(loja, eu.segredo, { confirmar: true });
    // O concluído: na hora. Os itens e o valor ficam (histórico, fiscal).
    expect(await contatoDoPedido(entregue.pedidoId)).toEqual({ ...SEM_CONTATO, itens: antes.itens, total: antes.total });
    // O em andamento: a cozinha e o atendente ainda precisam do contato.
    expect(await contatoDoPedido(andando.pedidoId)).toMatchObject({ anonimizado: false, nome: "Bruna Cliente", pedido_nome: "Bruna Cliente" });
    await anonimizarPedidosDaLoja(conferente);
    expect((await contatoDoPedido(andando.pedidoId)).anonimizado).toBe(false);
    // Concluiu: a próxima volta do worker tira o contato.
    await concluirRetirada(andando.pedidoId);
    expect(await anonimizarPedidosDaLoja(conferente)).toBeGreaterThanOrEqual(1);
    expect(await contatoDoPedido(andando.pedidoId)).toMatchObject(SEM_CONTATO);
    // O de outra pessoa continua como estava.
    expect(await contatoDoPedido(outro.pedidoId)).toMatchObject({ nome: "Otávio Convidado", anonimizado: false });
    // O telefone da conta apagada não sobrou em nenhum contato de pedido.
    const sobrou = await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_contato WHERE telefone = ${antes.telefone}`.execute(db);
    expect(sobrou.rows[0]!.n).toBe(0);
  });

  it("pedido sem conta: 90 dias depois de concluído (não antes); o da conta que continua existindo, nunca", async () => {
    const convidado = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], nomeDoCliente: "Gustavo Convidado Antigo" });
    await concluirRetirada(convidado.pedidoId);
    const viva = await novaConta();
    const daConta = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], contaId: viva.contaId, segredoDaConta: viva.segredo });
    await concluirRetirada(daConta.pedidoId);
    // Pago e sem fim (o dinheiro entrou e o pedido não terminou): fica, mesmo parado há muito tempo (0177, B5; o teste do parado abaixo).
    const parado = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], nomeDoCliente: "Paulo Parado" });
    await anonimizarPedidosDaLoja(conferente);
    expect((await contatoDoPedido(convidado.pedidoId)).anonimizado).toBe(false);
    for (const p of [convidado, daConta]) await recuarOFim(p.pedidoId, 89);
    await anonimizarPedidosDaLoja(conferente);
    expect((await contatoDoPedido(convidado.pedidoId)).anonimizado).toBe(false);
    for (const p of [convidado, daConta]) await recuarOFim(p.pedidoId, 91);
    expect(await anonimizarPedidosDaLoja(conferente)).toBeGreaterThanOrEqual(1);
    expect(await contatoDoPedido(convidado.pedidoId)).toMatchObject(SEM_CONTATO);
    expect(await contatoDoPedido(daConta.pedidoId)).toMatchObject({ anonimizado: false, nome: "Bruna Cliente" });
    expect(await contatoDoPedido(parado.pedidoId)).toMatchObject({ anonimizado: false, nome: "Paulo Parado" });
    // A segunda volta não acha mais nada deles (uma vez só).
    const de = (await sql<{ em: Date }>`SELECT k.anonimizado_em AS em FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id WHERE o.pedido_id = ${convidado.pedidoId}`.execute(db)).rows[0]!.em;
    await anonimizarPedidosDaLoja(conferente);
    expect((await sql<{ em: Date }>`SELECT k.anonimizado_em AS em FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id WHERE o.pedido_id = ${convidado.pedidoId}`.execute(db)).rows[0]!.em).toEqual(de);
  });

  it("o banco só deixa tirar o contato de quem pode, por qualquer papel: nem trocar, nem antes do prazo, nem duas vezes, nem apagar", async () => {
    const app = await bancoDoPapel(db, "erp_app");
    try {
      const vivo = await pagarEConfirmar({ receber: "entrega", itens: [{ produtoId: burger, quantidade: 1 }], nomeDoCliente: "Rita Viva" });
      await concluirEntrega(vivo);
      const lp = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id = ${vivo.pedidoId}`.execute(db)).rows[0]!.id;
      const anonimizarDireto = sql`UPDATE loja_pedido_contato SET nome = 'Cliente', telefone = NULL, endereco = NULL, anonimizado_em = now() WHERE loja_pedido_id = ${lp}`;
      // Antes do prazo: recusado para o dono das tabelas e para a gestão (que tem UPDATE).
      for (const b of [db, app]) await expect(anonimizarDireto.execute(b)).rejects.toThrow(/só de inserção/);
      for (const b of [db, app]) await expect(sql`UPDATE pedido SET nome = 'Cliente' WHERE id = ${vivo.pedidoId}`.execute(b)).rejects.toThrow(/não pode ser alterado/);
      // A loja nem tem a permissão; e a função da exclusão recusa conta viva.
      await expect(anonimizarDireto.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
      const viva = await novaConta();
      await expect(sql`SELECT loja_conta_anonimizar_pedidos(${viva.contaId})`.execute(loja)).rejects.toThrow(/conta apagada/);
      // A gestão não roda a volta do worker; o worker não roda a da exclusão.
      await expect(sql`SELECT loja_pedidos_anonimizar(10)`.execute(app)).rejects.toThrow(/permission denied|permissão negada/);
      await expect(sql`SELECT loja_conta_anonimizar_pedidos(${viva.contaId})`.execute(conferente)).rejects.toThrow(/permission denied|permissão negada/);
      // No prazo: trocar por outro dado, ou só parte, continua recusado; mudar outra coluna do pedido também.
      await recuarOFim(vivo.pedidoId, 91);
      for (const troca of [
        sql`UPDATE loja_pedido_contato SET nome = 'Outra Pessoa', telefone = NULL, endereco = NULL, anonimizado_em = now() WHERE loja_pedido_id = ${lp}`,
        sql`UPDATE loja_pedido_contato SET nome = 'Cliente', telefone = '32999990000', endereco = NULL, anonimizado_em = now() WHERE loja_pedido_id = ${lp}`,
        sql`UPDATE loja_pedido_contato SET nome = 'Cliente', telefone = NULL, endereco = NULL WHERE loja_pedido_id = ${lp}`,
        sql`DELETE FROM loja_pedido_contato WHERE loja_pedido_id = ${lp}`,
      ])
        await expect(troca.execute(db)).rejects.toThrow(/só de inserção|check constraint|viola/);
      await expect(sql`UPDATE pedido SET nome = 'Cliente', tipo = 'balcao' WHERE id = ${vivo.pedidoId}`.execute(db)).rejects.toThrow(/não pode ser alterado/);
      await expect(sql`UPDATE pedido SET nome = 'Outro Nome' WHERE id = ${vivo.pedidoId}`.execute(db)).rejects.toThrow(/não pode ser alterado/);
      // A troca certa passa (a hora é a do banco); depois, nada muda de novo (nem anonimizar outra vez).
      await anonimizarDireto.execute(db);
      expect(await contatoDoPedido(vivo.pedidoId)).toMatchObject({ nome: "Cliente", telefone: null, endereco: null, anonimizado: true });
      await expect(anonimizarDireto.execute(db)).rejects.toThrow(/só de inserção/);
      await expect(sql`DELETE FROM loja_pedido_contato WHERE loja_pedido_id = ${lp}`.execute(db)).rejects.toThrow(/só de inserção/);
    } finally {
      await app.destroy();
    }
  });
  it("revisão do PR 493, M1: o aviso gravado (pedido parado na cozinha) não leva o nome de quem pediu online", async () => {
    const p = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], nomeDoCliente: "Zuleica Avisada Fictícia" });
    expect((await sql<{ nome: string }>`SELECT nome FROM pedido WHERE id = ${p.pedidoId}`.execute(db)).rows[0]!.nome).toBe("Zuleica Avisada Fictícia");
    // O ticket fica parado (ninguém tocou Fila nem Iniciar) e o worker avisa o supervisor (um aviso só com este pedido).
    await soEstesParados(db, [p.pedidoId]);
    await avisarParados(db, { agora: new Date(Date.now() + 6 * 60_000) });
    const aviso = (
      await sql<{ texto: string; dados: unknown }>`
        SELECT a.texto, a.dados FROM producao_ticket_parado x JOIN aviso a ON a.id = x.aviso_id JOIN producao_ticket t ON t.id = x.ticket_id
        JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${p.pedidoId}`.execute(db)
    ).rows[0];
    expect(aviso).toBeDefined();
    // No lugar do nome, a senha do dia (desde a 0147 o pedido do app para retirar tem senha; sem ela, o número do pedido).
    const senha = (await sql<{ numero: number }>`SELECT numero FROM pedido_senha WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.numero;
    expect(aviso!.texto).toContain(`Retirada: senha ${textoDaSenha(senha)}`);
    expect(JSON.stringify(aviso)).not.toMatch(/Zuleica|Avisada/);
    // Nenhum aviso gravado da casa tem o nome.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE texto LIKE '%Zuleica%' OR dados::text LIKE '%Zuleica%'`.execute(db)).rows[0]!.n).toBe(0);
    await concluirRetirada(p.pedidoId);
  });

  it("revisão do PR 493, B2: ninguém insere um contato já anonimizado (sem telefone)", async () => {
    const p = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    const lp = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.id;
    // Na hora da inserção (o gatilho vem antes da chave primária): recusado para a loja e para o dono das tabelas.
    for (const b of [loja, db]) {
      // A hora da anonimização a loja nem tem (Segurança S3, migração 0203): a permissão recusa antes do gatilho.
      await expect(sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone, endereco, anonimizado_em) VALUES (${lp}, 'Cliente', NULL, NULL, now())`.execute(b)).rejects.toThrow(
        b === loja ? /permission denied|permissão negada/ : /nasce com o nome e o telefone/,
      );
      await expect(sql`INSERT INTO loja_pedido_contato (loja_pedido_id, nome, telefone, endereco) VALUES (${lp}, 'Alguém', NULL, NULL)`.execute(b)).rejects.toThrow(/nasce com o nome e o telefone/);
    }
  });
});

/** A observação dos itens do pedido e o pedaço dela nos tickets da produção, como estão no banco. */
const observacoesDoPedido = async (pedidoId: number) =>
  (
    await sql<{ itens: (string | null)[]; tickets: string[] }>`
      SELECT (SELECT coalesce(array_agg(i.observacao ORDER BY i.id), '{}') FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}) AS itens,
        (SELECT coalesce(array_agg(t.descricao ORDER BY t.id), '{}') FROM producao_ticket_item t JOIN pedido_item i ON i.id = t.pedido_item_id
           JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets`.execute(db)
  ).rows[0]!;
/** O que não pode mudar com a anonimização: os itens (produto, quantidade, escolhas, preço), os valores, os pagamentos, o fim e o estoque. */
const historicoDoPedido = async (pedidoId: number) =>
  (
    await sql<{ itens: unknown; total: number; pagos: number; fim: string; baixas: number; tickets: number }>`
      SELECT (SELECT jsonb_agg(jsonb_build_object('produto', i.produto_id, 'qtd', i.quantidade, 'escolha', i.escolha, 'unitario', i.unitario_centavos,
                'total', i.total_centavos, 'preco', i.preco, 'removido', i.removido_em IS NOT NULL) ORDER BY i.id)
              FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId}) AS itens,
        (SELECT o.total_centavos FROM loja_pedido o WHERE o.pedido_id = ${pedidoId}) AS total,
        (SELECT coalesce(sum(g.valor_centavos), 0)::int FROM pedido_pagamento g WHERE g.pedido_id = ${pedidoId}) AS pagos,
        (SELECT f.situacao || '@' || f.em::text FROM pedido_fim f WHERE f.pedido_id = ${pedidoId}) AS fim,
        (SELECT count(*)::int FROM pedido_rodada r JOIN estoque_movimento m ON m.id = r.movimento_id WHERE r.pedido_id = ${pedidoId}) AS baixas,
        (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets`.execute(db)
  ).rows[0]!;
/** Só no banco de teste, sem os gatilhos: o pedido (e o pedido online) criado há tantos dias (o prazo do pedido parado). */
async function recuarACriacao(pedidoId: number, dias: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE pedido SET aberto_em = now() - make_interval(days => ${dias}) WHERE id = ${pedidoId}`.execute(trx);
    await sql`UPDATE loja_pedido SET criado_em = now() - make_interval(days => ${dias}) WHERE pedido_id = ${pedidoId}`.execute(trx);
  });
}
/**
 * Só no banco de teste, sem os gatilhos: a cobrança online do pedido terminou sem dinheiro (o Pix venceu há uma hora) e o
 * provedor já respondeu, depois da validade, que não foi pago (0139).
 */
async function cobrancaVenceu(pedidoId: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE loja_pagamento g SET estado = 'expirado', motivo = 'expirado', expira_em = now() - interval '1 hour',
        encerrado_em = now() - interval '1 hour', respondida_em = now() FROM loja_pedido o
      WHERE o.id = g.loja_pedido_id AND o.pedido_id = ${pedidoId}`.execute(trx);
  });
}
/**
 * Só no banco de teste: o Pix venceu e o provedor NÃO respondeu que não foi pago. `dias` nulo: o worker ainda pergunta (sem o
 * alerta); com número: o alerta "Pix não conferido" saiu há tantos dias (sem_resposta_em).
 */
async function pixSemResposta(pedidoId: number, dias: number | null) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE loja_pagamento g SET estado = 'expirado', motivo = 'expirado', expira_em = now() - interval '1 hour',
        encerrado_em = now() - interval '1 hour', respondida_em = NULL,
        sem_resposta_em = CASE WHEN ${dias}::int IS NULL THEN NULL ELSE now() - make_interval(days => ${dias}::int) END
      FROM loja_pedido o WHERE o.id = g.loja_pedido_id AND o.pedido_id = ${pedidoId}`.execute(trx);
  });
}
const estadoDaCobranca = async (pedidoId: number) =>
  (await sql<{ e: string }>`SELECT g.estado AS e FROM loja_pagamento g JOIN loja_pedido o ON o.id = g.loja_pedido_id WHERE o.pedido_id = ${pedidoId}`.execute(db)).rows.map((x) => x.e);
const OBS = "Sem cebola; deixar com a Mariana Fictícia do apto 12, tel 32999990000";
const semObservacaoNaComanda = (c: unknown) => JSON.parse(JSON.stringify(c, (k, v) => (k === "observacao" ? undefined : v)));

describe("LGPD (decisão 0053, B4 e B5; migração 0177): a observação do item sai junto, e o pedido parado também é anonimizado", () => {
  it("B4: a observação (e a cópia no ticket) sai com a mesma regra e o mesmo prazo do contato; o pedido, os itens e os valores continuam", async () => {
    const p = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 2, observacao: OBS }, { produtoId: refri, quantidade: 1 }], nomeDoCliente: "Mariana Observação" });
    await concluirRetirada(p.pedidoId);
    const antes = await observacoesDoPedido(p.pedidoId);
    expect(antes.itens).toEqual([OBS, null]);
    expect(antes.tickets).toHaveLength(1);
    expect(antes.tickets[0]).toContain(`Obs.: ${OBS}`);
    const historico = await historicoDoPedido(p.pedidoId);
    expect(historico).toMatchObject({ tickets: 1, baixas: 1 });
    expect(historico.pagos).toBe(historico.total);
    // Como a regra do contato: 89 dias depois do fim, nada; 91, sai.
    await recuarOFim(p.pedidoId, 89);
    const fim89 = await historicoDoPedido(p.pedidoId);
    const comandaAntes = await verPedido(db, gerente, p.pedidoId);
    const agora = new Date();
    const relatorioAntes = await relatorioDeVendas(db, gerente, { periodo: "hoje" }, { agora });
    await anonimizarPedidosDaLoja(conferente);
    expect(await observacoesDoPedido(p.pedidoId)).toEqual(antes);
    expect((await contatoDoPedido(p.pedidoId)).anonimizado).toBe(false);
    await recuarOFim(p.pedidoId, 91);
    const fim91 = await historicoDoPedido(p.pedidoId);
    expect({ ...fim91, fim: null }).toEqual({ ...fim89, fim: null });
    expect(await anonimizarPedidosDaLoja(conferente)).toBeGreaterThanOrEqual(1);
    const depois = await observacoesDoPedido(p.pedidoId);
    expect(depois.itens).toEqual([null, null]);
    expect(depois.tickets).toHaveLength(1);
    expect(depois.tickets[0]).not.toMatch(/Obs\.|Mariana|32999990000|cebola/);
    // O resto da descrição do ticket fica (o que se fez).
    expect(depois.tickets[0]).toBe(antes.tickets[0]!.replace(` · Obs.: ${OBS}`, ""));
    expect(await contatoDoPedido(p.pedidoId)).toMatchObject(SEM_CONTATO);
    // O pedido, os itens, os valores, o pagamento, o fim e a baixa: iguais (relatórios e fiscal leem daqui).
    expect(await historicoDoPedido(p.pedidoId)).toEqual(fim91);
    // A comanda na gestão abre igual (só sem a observação) e o relatório de vendas dá o mesmo.
    const comandaDepois = await verPedido(db, gerente, p.pedidoId);
    expect(semObservacaoNaComanda(comandaDepois)).toEqual(semObservacaoNaComanda({ ...comandaAntes, nome: "Cliente" }));
    expect(JSON.stringify(comandaDepois)).not.toContain("Mariana");
    expect(await relatorioDeVendas(db, gerente, { periodo: "hoje" }, { agora })).toEqual(relatorioAntes);
  });

  it("B5: o pedido parado (sem fim) sem conta: com 89 dias, não; com 91, sim; com o pagamento em aberto, em conferência ou pago, nunca", async () => {
    // Pix vencido (terminou sem dinheiro): o carrinho abandonado.
    const vencido = await pagar({ receber: "entrega", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }, { produtoId: refri, quantidade: 1, observacao: OBS }], nomeDoCliente: "Paula Parada Vencida" });
    await cobrancaVenceu(vencido.pedidoId);
    // Um dos itens foi tirado da rodada aberta (como o totem tira): ele também perde a observação.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE pedido_item i SET removido_por = i.lancado_por, removido_em = now(), unitario_centavos = NULL, total_centavos = NULL, preco = NULL
        FROM pedido_rodada r WHERE r.id = i.rodada_id AND r.pedido_id = ${vencido.pedidoId} AND i.produto_id = ${refri}`.execute(trx);
    });
    // Pix ainda aguardando (em aberto).
    const aguardando = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Paula Parada Aguardando" });
    // Pix vencido, mas com a consulta ao provedor pedida e sem resposta (em conferência).
    const conferindo = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], nomeDoCliente: "Paula Parada Conferindo" });
    await cobrancaVenceu(conferindo.pedidoId);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE loja_pagamento g SET conferir_pedido_em = now() FROM loja_pedido o WHERE o.id = g.loja_pedido_id AND o.pedido_id = ${conferindo.pedidoId}`.execute(trx);
    });
    // Pago e foi para a cozinha, mas nunca concluiu (o dinheiro entrou e o pedido não terminou).
    const pago = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Paula Parada Paga" });
    expect(await estadoDaCobranca(vencido.pedidoId)).toEqual(["expirado"]);
    expect(await estadoDaCobranca(aguardando.pedidoId)).toEqual(["aguardando"]);
    expect(await estadoDaCobranca(pago.pedidoId)).toEqual(["pago"]);
    const todos = [vencido, aguardando, conferindo, pago];
    for (const x of todos) expect(await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_fim WHERE pedido_id = ${x.pedidoId}`.execute(db).then((r) => r.rows[0]!.n)).toBe(0);

    for (const x of todos) await recuarACriacao(x.pedidoId, 89);
    await anonimizarPedidosDaLoja(conferente);
    for (const x of todos) expect((await contatoDoPedido(x.pedidoId)).anonimizado, x.corpo.cliente.nome).toBe(false);

    for (const x of todos) await recuarACriacao(x.pedidoId, 91);
    const historico = await historicoDoPedido(vencido.pedidoId);
    expect(await anonimizarPedidosDaLoja(conferente)).toBeGreaterThanOrEqual(1);
    // O vencido: sem o contato, sem o nome e sem a observação; o pedido e os itens ficam (e continua sem fim).
    expect(await contatoDoPedido(vencido.pedidoId)).toMatchObject(SEM_CONTATO);
    expect((await observacoesDoPedido(vencido.pedidoId)).itens).toEqual([null, null]);
    expect(await historicoDoPedido(vencido.pedidoId)).toEqual(historico);
    // Os outros: nada muda (nem o contato, nem o nome, nem a observação).
    expect(await contatoDoPedido(aguardando.pedidoId)).toMatchObject({ anonimizado: false, nome: "Paula Parada Aguardando", pedido_nome: "Paula Parada Aguardando" });
    expect(await contatoDoPedido(conferindo.pedidoId)).toMatchObject({ anonimizado: false, nome: "Paula Parada Conferindo" });
    expect(await contatoDoPedido(pago.pedidoId)).toMatchObject({ anonimizado: false, nome: "Paula Parada Paga" });
    for (const x of [aguardando, pago]) expect((await observacoesDoPedido(x.pedidoId)).itens).toEqual([OBS]);
    expect((await observacoesDoPedido(pago.pedidoId)).tickets[0]).toContain(`Obs.: ${OBS}`);
    // O banco também recusa direto, para o dono: o pedido com o pagamento em aberto não é anonimizável.
    for (const x of [aguardando, conferindo, pago])
      expect((await sql<{ ok: boolean }>`SELECT loja_pedido_anonimizavel(o.id) AS ok FROM loja_pedido o WHERE o.pedido_id = ${x.pedidoId}`.execute(db)).rows[0]!.ok).toBe(false);
  });

  it("rodar duas vezes não estraga nada: a segunda volta não acha os mesmos pedidos e não muda a hora, o ticket nem os itens", async () => {
    const a = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Ivo Idempotente" });
    await concluirRetirada(a.pedidoId);
    const b = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Ivo Idempotente Parado" });
    await cobrancaVenceu(b.pedidoId);
    await recuarOFim(a.pedidoId, 91);
    await recuarACriacao(b.pedidoId, 91);
    const lps = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id IN (${a.pedidoId}, ${b.pedidoId}) ORDER BY id`.execute(db)).rows.map((x) => x.id);
    const retrato = async () => ({
      a: { ...(await contatoDoPedido(a.pedidoId)), ...(await observacoesDoPedido(a.pedidoId)), h: await historicoDoPedido(a.pedidoId) },
      b: { ...(await contatoDoPedido(b.pedidoId)), ...(await observacoesDoPedido(b.pedidoId)), h: await historicoDoPedido(b.pedidoId) },
      horas: (await sql<{ em: Date }>`SELECT anonimizado_em AS em FROM loja_pedido_contato WHERE loja_pedido_id = ANY(${lps}::int[]) ORDER BY loja_pedido_id`.execute(db)).rows.map((x) => x.em),
    });
    await anonimizarPedidosDaLoja(conferente, 10000);
    const uma = await retrato();
    expect(uma.a).toMatchObject({ ...SEM_CONTATO, itens: [null] });
    expect(uma.b).toMatchObject({ ...SEM_CONTATO, itens: [null] });
    expect(uma.a.tickets[0]).not.toContain("Obs.");
    // A segunda (e a terceira) volta: nada destes muda; direto, a função de um pedido diz que não mudou nada.
    await anonimizarPedidosDaLoja(conferente, 10000);
    await anonimizarPedidosDaLoja(conferente, 10000);
    expect(await retrato()).toEqual(uma);
    for (const lp of lps) expect((await sql<{ m: boolean }>`SELECT loja_pedido_anonimizar(${lp}) AS m`.execute(db)).rows[0]!.m).toBe(false);
    expect(await retrato()).toEqual(uma);
  });

  it("o banco só deixa tirar a observação na anonimização: nem antes do prazo, nem trocar por outra, nem mudar outra coluna, nem mexer no ticket", async () => {
    const app = await bancoDoPapel(db, "erp_app");
    try {
      const p = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Sara Sabotagem" });
      await concluirRetirada(p.pedidoId);
      const item = (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.id;
      const tirar = sql`UPDATE pedido_item SET observacao = NULL WHERE id = ${item}`;
      const ticket = sql`UPDATE producao_ticket_item SET descricao = producao_descricao_sem_observacao(descricao, ${OBS}) WHERE pedido_item_id = ${item}`;
      // Antes do prazo: recusado para o dono das tabelas e para a gestão.
      await expect(tirar.execute(db)).rejects.toThrow(/já foi enviado|não mudam/);
      await expect(tirar.execute(app)).rejects.toThrow(/já foi enviado|não mudam|permission denied|permissão negada/);
      await expect(ticket.execute(db)).rejects.toThrow(/não pode ser alterado/);
      // A gestão e o worker não executam os ajudantes (só as funções do banco).
      for (const b of [app, conferente]) {
        await expect(sql`SELECT loja_pedido_parado_prazo()`.execute(b)).rejects.toThrow(/permission denied|permissão negada/);
        await expect(sql`SELECT producao_descricao_sem_observacao('a', 'b')`.execute(b)).rejects.toThrow(/permission denied|permissão negada/);
      }
      // No prazo: trocar por outro texto, mudar outra coluna junto, ou mexer na descrição de outro jeito, continua recusado.
      await recuarOFim(p.pedidoId, 91);
      for (const troca of [
        sql`UPDATE pedido_item SET observacao = 'Outra observação' WHERE id = ${item}`,
        sql`UPDATE pedido_item SET observacao = NULL, quantidade = 2 WHERE id = ${item}`,
        sql`UPDATE producao_ticket_item SET descricao = 'Outra coisa' WHERE pedido_item_id = ${item}`,
        sql`UPDATE producao_ticket_item SET descricao = producao_descricao_sem_observacao(descricao, ${OBS}), quantidade = 2 WHERE pedido_item_id = ${item}`,
        sql`DELETE FROM producao_ticket_item WHERE pedido_item_id = ${item}`,
        sql`DELETE FROM pedido_item WHERE id = ${item}`,
      ])
        await expect(troca.execute(db)).rejects.toThrow(/já foi enviado|não mudam|não pode ser alterado/);
      // A troca certa passa (primeiro o ticket, depois o item); depois, o ticket não muda mais.
      await ticket.execute(db);
      await tirar.execute(db);
      expect(await observacoesDoPedido(p.pedidoId)).toMatchObject({ itens: [null] });
      await expect(sql`UPDATE producao_ticket_item SET descricao = descricao || ' ' WHERE pedido_item_id = ${item}`.execute(db)).rejects.toThrow(/não pode ser alterado/);
    } finally {
      await app.destroy();
    }
  });
});

describe("LGPD (revisão do PR 694, B1 e L1): cada guarda do dinheiro em aberto segura a anonimização; a loja não aponta para pedido alheio", () => {
  const replica = (f: (trx: Banco) => Promise<unknown>) =>
    db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await f(trx as unknown as Banco);
    });
  const lpDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
  const anonimizavel = async (pedidoId: number) =>
    (await sql<{ ok: boolean }>`SELECT loja_pedido_anonimizavel(${await lpDe(pedidoId)}) AS ok`.execute(db)).rows[0]!.ok;
  const alnum = () => randomUUID().replace(/-/g, "").slice(0, 30);
  /** Concluído há 91 dias, sem conta: sem a guarda, já pode ser anonimizado. */
  async function concluidoAntigo(quem: string) {
    const p = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: quem });
    await concluirRetirada(p.pedidoId);
    await recuarOFim(p.pedidoId, 91);
    expect(await anonimizavel(p.pedidoId), quem).toBe(true);
    return p;
  }
  /** Parado há 91 dias, sem conta, com o Pix vencido: sem a guarda, já pode ser anonimizado. */
  async function paradoAntigo(quem: string) {
    const p = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: quem });
    await cobrancaVenceu(p.pedidoId);
    await recuarACriacao(p.pedidoId, 91);
    expect(await anonimizavel(p.pedidoId), quem).toBe(true);
    return p;
  }
  /** Um caixa aberto só deste teste (o Pix do caixa precisa da sessão). */
  async function sessaoDeCaixa(): Promise<{ sessaoId: number; usuarioId: number }> {
    const adm = await atorDoCargo(db, "administrador");
    const login = `lgpd694.caixa.${s}.${++n}`;
    await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Caixa ${login}`, login, senha: SENHA_DE_TESTE, cargo: "caixa", unidadeId });
    const eu = (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
    const t = (await criarTerminal(db, gerente, { nome: nome("Terminal LGPD 694") })).id;
    await abrirCaixa(db, eu, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, eu)).checklist, chave: `lgpd694-${randomUUID()}` });
    const sessaoId = (await sql<{ id: number }>`SELECT id FROM caixa_sessao WHERE operador_id = ${eu.usuarioId} AND fechada_em IS NULL`.execute(db)).rows[0]!.id;
    return { sessaoId, usuarioId: eu.usuarioId };
  }

  it("B1: incerto, a devolver, devolução não terminada e Pix do caixa aguardando (pedidos CONCLUÍDOS há 91 dias); pago, pagamento registrado e pagar na entrega (PARADOS há 91 dias), cada um sozinho", async () => {
    const casos: { nome: string; pedidoId: number }[] = [];
    // Concluídos há mais de 90 dias, com o dinheiro em aberto.
    const incerto = await concluidoAntigo("Guarda Incerto");
    await replica(async (t) => sql`UPDATE loja_pagamento SET forma = 'cartao', copia_e_cola = NULL, estado = 'incerto' WHERE loja_pedido_id = ${await lpDe(incerto.pedidoId)}`.execute(t));
    casos.push({ nome: "cobrança incerto", pedidoId: incerto.pedidoId });
    const aDevolver = await concluidoAntigo("Guarda A Devolver");
    await replica(async (t) => sql`UPDATE loja_pagamento SET estado = 'estorno_pendente' WHERE loja_pedido_id = ${await lpDe(aDevolver.pedidoId)}`.execute(t));
    casos.push({ nome: "cobrança estorno_pendente", pedidoId: aDevolver.pedidoId });
    const devolucao = await concluidoAntigo("Guarda Devolução");
    await replica(async (t) =>
      sql`INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos, estado)
        SELECT g.id, g.provedor, g.forma, g.id_pagamento, g.valor_centavos, 'a_conferir' FROM loja_pagamento g WHERE g.loja_pedido_id = ${await lpDe(devolucao.pedidoId)}`.execute(t));
    casos.push({ nome: "loja_estorno a_conferir", pedidoId: devolucao.pedidoId });
    const pixDoCaixa = await concluidoAntigo("Guarda Pix do Caixa");
    const cx = await sessaoDeCaixa();
    await replica((t) =>
      sql`INSERT INTO pix_cobranca (unidade_id, pedido_id, sessao_id, valor_centavos, provedor, txid, copia_e_cola, expira_em, gerada_por, chave)
        VALUES (${unidadeId}, ${pixDoCaixa.pedidoId}, ${cx.sessaoId}, 1000, 'simulado', ${alnum()}, ${`copia-e-cola-${alnum()}`}, now() + interval '1 hour', ${cx.usuarioId}, ${`lgpd694-${randomUUID()}`})`.execute(t));
    casos.push({ nome: "pix_cobranca aguardando", pedidoId: pixDoCaixa.pedidoId });
    // Parados há mais de 90 dias, cada guarda sozinha (o "pago" sem pagamento registrado; o pagamento registrado sem o "pago").
    const pago = await paradoAntigo("Guarda Pago");
    await replica(async (t) =>
      sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = ${alnum()}, pago_em = now(), valor_pago_centavos = valor_centavos
        WHERE loja_pedido_id = ${await lpDe(pago.pedidoId)}`.execute(t));
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE pedido_id = ${pago.pedidoId}`.execute(db)).rows[0]!.n).toBe(0);
    casos.push({ nome: "parado: cobrança pago", pedidoId: pago.pedidoId });
    const registrado = await paradoAntigo("Guarda Registrado");
    await replica(async (t) =>
      sql`INSERT INTO pedido_pagamento (pedido_id, forma, valor_centavos, chave, loja_pagamento_id)
        SELECT ${registrado.pedidoId}, 'pix', g.valor_centavos, ${`lgpd694-${randomUUID()}`}, g.id FROM loja_pagamento g WHERE g.loja_pedido_id = ${await lpDe(registrado.pedidoId)}`.execute(t));
    expect(await estadoDaCobranca(registrado.pedidoId)).toEqual(["expirado"]);
    casos.push({ nome: "parado: pedido_pagamento não devolvido", pedidoId: registrado.pedidoId });
    const naEntrega = await paradoAntigo("Guarda Na Entrega");
    await replica(async (t) =>
      sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id)
        VALUES (${await lpDe(naEntrega.pedidoId)}, 'dinheiro', 1000, (SELECT max(id) FROM loja_online_config))`.execute(t));
    casos.push({ nome: "parado: pagar na entrega", pedidoId: naEntrega.pedidoId });

    // Cada guarda segura sozinha: o banco diz que não pode, e o worker não tira nada (nem o contato, nem o nome, nem a observação).
    // expect.soft: com uma guarda a menos, o teste lista cada caso que deixou de segurar (não só o primeiro).
    for (const c of casos) expect.soft(await anonimizavel(c.pedidoId), c.nome).toBe(false);
    await anonimizarPedidosDaLoja(conferente, 10000);
    for (const c of casos) {
      expect.soft((await contatoDoPedido(c.pedidoId)).anonimizado, c.nome).toBe(false);
      expect.soft((await observacoesDoPedido(c.pedidoId)).itens, c.nome).toEqual([OBS]);
    }
  });

  it("L1: a loja não grava um pedido online num pedido que não é dela (um balcão de 100 dias), e o worker não chega nele", async () => {
    const { pedidoId: balcao } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Balcão Alheio Fictício" });
    await replica((t) => sql`UPDATE pedido SET aberto_em = now() - interval '100 days' WHERE id = ${balcao}`.execute(t));
    // Sem o ponto de venda (o padrão do banco é "online"; a loja nem tem a coluna desde a Segurança S3, migração 0203).
    const gravar = (ponto?: string) =>
      ponto === undefined
        ? sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
            VALUES (${balcao}, ${`l1-${randomUUID()}`}, 'retirada', 100, 0, 0, 100)`.execute(loja)
        : sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda)
            VALUES (${balcao}, ${`l1-${randomUUID()}`}, 'retirada', 100, 0, 0, 100, ${ponto})`.execute(loja);
    await expect(gravar()).rejects.toThrow(/só nasce num pedido do canal delivery/);
    // Como pedido do totem (ou com o ponto de venda escrito), a permissão recusa antes do gatilho.
    await expect(gravar("totem")).rejects.toThrow(/permission denied|permissão negada/);
    await expect(gravar("online")).rejects.toThrow(/permission denied|permissão negada/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE pedido_id = ${balcao}`.execute(db)).rows[0]!.n).toBe(0);
    await anonimizarPedidosDaLoja(conferente, 10000);
    expect((await sql<{ nome: string }>`SELECT nome FROM pedido WHERE id = ${balcao}`.execute(db)).rows[0]!.nome).toBe("Balcão Alheio Fictício");
  });

  it("cartão online sem confirmação da operadora: segura o contato enquanto o sistema confere e por 30 dias depois do alerta; depois libera (concluído, parado e conta apagada)", async () => {
    const cancelar = (pedidoId: number) =>
      replica((t) => sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${atendente.usuarioId})`.execute(t));
    /**
     * Só no banco de teste: a cobrança do pedido vira cartão online. `"conferindo"`: incerto (o sistema ainda pergunta à
     * operadora); com número: o prazo acabou ("falhou", "sem_confirmacao") e o alerta para a gerência saiu há tantos dias;
     * a cobrança foi encerrada há `encerrada` dias (o alerta sai depois: com o worker parado, bem depois).
     */
    const cartao = async (pedidoId: number, momento: "conferindo" | number, encerrada = 35) => {
      const lp = await lpDe(pedidoId);
      await replica(async (t) => {
        if (momento === "conferindo")
          await sql`UPDATE loja_pagamento SET forma = 'cartao', copia_e_cola = NULL, estado = 'incerto', motivo = 'sem_confirmacao',
            encerrado_em = now() - interval '10 minutes', expira_em = NULL WHERE loja_pedido_id = ${lp}`.execute(t);
        else {
          await sql`UPDATE loja_pagamento SET forma = 'cartao', copia_e_cola = NULL, estado = 'falhou', motivo = 'sem_confirmacao',
            encerrado_em = now() - make_interval(days => ${encerrada}), expira_em = NULL WHERE loja_pedido_id = ${lp}`.execute(t);
          const g = (await sql<{ id: number }>`SELECT id FROM loja_pagamento WHERE loja_pedido_id = ${lp}`.execute(t)).rows[0]!.id;
          // O alerta é só de inserção: no banco de teste, sem os gatilhos, a hora dele recua junto.
          const mudou = await sql`UPDATE aviso SET criado_em = now() - make_interval(days => ${momento}) WHERE tipo = 'loja_online.cartao_sem_confirmacao'
            AND dados ->> 'lojaPagamentoId' = ${String(g)}`.execute(t);
          if (!Number(mudou.numAffectedRows ?? 0)) {
            // Como o worker grava (encerrarIncerto): o alerta para a gerência, com o pagamento nos dados.
            const id = await criarAlerta(t, { unidadeId, paraCargos: ["gerente_geral"], tipo: "loja_online.cartao_sem_confirmacao",
              texto: "Cartão online sem confirmação (teste fictício).", dados: { lojaPagamentoId: g } });
            await sql`UPDATE aviso SET criado_em = now() - make_interval(days => ${momento}) WHERE id = ${id}::bigint`.execute(t);
          }
        }
      });
    };
    const concluido = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Cartão Sem Confirmação Concluído" });
    await cancelar(concluido.pedidoId);
    await recuarOFim(concluido.pedidoId, 91);
    const parado = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Cartão Sem Confirmação Parado" });
    await recuarACriacao(parado.pedidoId, 91);
    const eu = await novaConta();
    const daConta = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], contaId: eu.contaId, segredoDaConta: eu.segredo });
    await cancelar(daConta.pedidoId);
    const todos = [concluido, parado, daConta];
    const situacao = async () => {
      const r: { anonimizavel: boolean; anonimizado: boolean }[] = [];
      for (const x of todos) r.push({ anonimizavel: await anonimizavel(x.pedidoId), anonimizado: (await contatoDoPedido(x.pedidoId)).anonimizado });
      return r;
    };
    const NADA = { anonimizavel: false, anonimizado: false };

    // 1. O sistema ainda confere com a operadora (incerto): fica, e a exclusão da conta não tira na hora.
    for (const x of todos) await cartao(x.pedidoId, "conferindo");
    await apagarContaDoCliente(loja, eu.segredo, { confirmar: true });
    await anonimizarPedidosDaLoja(conferente, 10000);
    expect(await situacao()).toEqual([NADA, NADA, NADA]);
    // 2. O alerta saiu há 29 dias (a cobrança foi encerrada há 35: o worker demorou a avisar): fica, pela hora do alerta; e
    //    com o encerramento de 29 dias, também.
    for (const x of todos) await cartao(x.pedidoId, 29);
    await anonimizarPedidosDaLoja(conferente, 10000);
    expect(await situacao()).toEqual([NADA, NADA, NADA]);
    for (const x of todos) await cartao(x.pedidoId, 29, 29);
    await anonimizarPedidosDaLoja(conferente, 10000);
    expect(await situacao()).toEqual([NADA, NADA, NADA]);
    // 3. O alerta saiu há 31 dias: libera; o worker tira o contato, o nome e a observação dos três.
    for (const x of todos) await cartao(x.pedidoId, 31);
    for (const x of todos) expect(await anonimizavel(x.pedidoId)).toBe(true);
    await anonimizarPedidosDaLoja(conferente, 10000);
    for (const x of todos) {
      expect(await contatoDoPedido(x.pedidoId)).toMatchObject(SEM_CONTATO);
      expect((await observacoesDoPedido(x.pedidoId)).itens).toEqual([null]);
    }
  });

  it("L1 (2ª rodada): o Pix vencido sem a resposta do provedor segura o contato enquanto o worker pergunta e por 30 dias depois do alerta; depois libera (concluído, parado e conta apagada)", async () => {
    const cancelar = (pedidoId: number) =>
      replica((t) => sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${atendente.usuarioId})`.execute(t));
    // Concluído (cancelado) sem conta, há 91 dias.
    const concluido = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Pix Sem Resposta Concluído" });
    await cancelar(concluido.pedidoId);
    await recuarOFim(concluido.pedidoId, 91);
    // Parado sem conta, há 91 dias.
    const parado = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], nomeDoCliente: "Pix Sem Resposta Parado" });
    await recuarACriacao(parado.pedidoId, 91);
    // Da conta que vai ser apagada, concluído (cancelado) agora: sem a guarda, sairia na hora da exclusão.
    const eu = await novaConta();
    const daConta = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1, observacao: OBS }], contaId: eu.contaId, segredoDaConta: eu.segredo });
    await cancelar(daConta.pedidoId);
    const todos = [concluido, parado, daConta];
    const situacao = async () => {
      const r: { anonimizavel: boolean; anonimizado: boolean }[] = [];
      for (const x of todos) r.push({ anonimizavel: await anonimizavel(x.pedidoId), anonimizado: (await contatoDoPedido(x.pedidoId)).anonimizado });
      return r;
    };
    const NADA = { anonimizavel: false, anonimizado: false };

    // 1. Ainda perguntando ao provedor (sem o alerta; os 30 minutos da 0139): fica, e a exclusão da conta não tira na hora.
    for (const x of todos) await pixSemResposta(x.pedidoId, null);
    await apagarContaDoCliente(loja, eu.segredo, { confirmar: true });
    await anonimizarPedidosDaLoja(conferente, 10000);
    expect(await situacao()).toEqual([NADA, NADA, NADA]);
    // 2. O alerta saiu há 29 dias: fica.
    for (const x of todos) await pixSemResposta(x.pedidoId, 29);
    await anonimizarPedidosDaLoja(conferente, 10000);
    expect(await situacao()).toEqual([NADA, NADA, NADA]);
    // 3. O alerta saiu há 31 dias: libera; o worker tira o contato, o nome e a observação dos três.
    for (const x of todos) await pixSemResposta(x.pedidoId, 31);
    for (const x of todos) expect(await anonimizavel(x.pedidoId)).toBe(true);
    await anonimizarPedidosDaLoja(conferente, 10000);
    for (const x of todos) {
      expect(await contatoDoPedido(x.pedidoId)).toMatchObject(SEM_CONTATO);
      expect((await observacoesDoPedido(x.pedidoId)).itens).toEqual([null]);
    }
  });

});

describe("aniversário (decisão do responsável, 26/12/2026; Portão 3, M4): o presente só com pelo menos 1 pedido pago", () => {
  it("sem pedido pago, a cortesia não aparece nem entra (pela loja e direto no banco); pago mas não concluído, também não; com o pedido fechado, entra", async () => {
    const hoje = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'MM-DD') AS d`.execute(db)).rows[0]!.d;
    const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
    const REGRAS_DO_CLUBE = { ligado: true, descontoPb: 0, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 0, pontosValidadeMeses: 12, horarios: TODO_DIA };
    await salvarRegrasDoClube(db, gerente, REGRAS_DO_CLUBE);
    await salvarPresente(db, gerente, { tipo: "aniversario", ligado: true, beneficio: "pontos", valor: 33, validadeDias: 10 });
    try {
      const m = await novaConta();
      await entrarNoClube(loja, m.segredo, { cpf: cpfFicticio(), nascimento: `1990-${hoje}`, cep: "36010010", endereco: { rua: "Rua do Aniversário", numero: "7", complemento: complementoDeTeste(), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: `198.51.100.${(n % 200) + 20}` });
      const presentes = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento WHERE conta_id = ${m.contaId} AND presente = 'aniversario'`.execute(db)).rows[0]!.n;
      const sessao = { contaId: m.contaId, segredo: m.segredo };
      // Sem pedido nenhum: nem aparece, nem entra (a loja recebe a resposta certa; o banco recusa por qualquer caminho).
      expect((await clubeDaConta(loja, sessao)).cortesia).toBeNull();
      expect((await erroDe(pedirCortesiaDeAniversario(loja, m.segredo, {}))).message).toBe(CORTESIA_SEM_PEDIDO_PAGO);
      // Direto na função, com o segredo da sessão nesta transação (Segurança S8g, migração 0237).
      const cortesiaDireta = () =>
        loja.transaction().execute(async (trx) => {
          await sql`SELECT set_config('erp.loja_sessao', ${m.segredo}, true)`.execute(trx);
          return (await sql<{ r: string }>`SELECT clube_cortesia_pedir(${m.contaId}) AS r`.execute(trx)).rows[0]!.r;
        });
      expect(await cortesiaDireta()).toBe("sem_pedido_pago");
      // A função que grava o presente confere sozinha também (o mesmo caminho da cortesia pedida, com a marca dela ligada).
      const direto = await db.transaction().execute(async (trx) => {
        await sql`SELECT set_config('erp.clube_cortesia_pedida', ${String(m.contaId)}, true)`.execute(trx);
        return (await sql<{ r: boolean }>`SELECT clube_presente_aniversario(${m.contaId}) AS r`.execute(trx)).rows[0]!.r;
      });
      expect(direto).toBe(false);
      expect(await presentes()).toBe(0);
      // Pago (o Pix confirmado) mas ainda não concluído: não conta.
      const p = await pagarEConfirmar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], contaId: m.contaId, segredoDaConta: m.segredo });
      expect((await clubeDaConta(loja, sessao)).cortesia).toBeNull();
      expect((await erroDe(pedirCortesiaDeAniversario(loja, m.segredo, {}))).message).toBe(CORTESIA_SEM_PEDIDO_PAGO);
      // O pedido fechou (pago e entregue): a cortesia aparece e entra, uma vez.
      await concluirRetirada(p.pedidoId);
      expect((await clubeDaConta(loja, sessao)).cortesia).toMatchObject({ pontos: 33 });
      await pedirCortesiaDeAniversario(loja, m.segredo, {});
      expect(await presentes()).toBe(1);
      // O pedido de OUTRA conta não serve: outro membro, sem pedido, continua sem.
      const outra = await novaConta();
      await entrarNoClube(loja, outra.segredo, { cpf: cpfFicticio(), nascimento: `1991-${hoje}`, cep: "36010010", endereco: { rua: "Rua do Outro Aniversário", numero: "8", complemento: complementoDeTeste(), bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: `198.51.100.${(n % 200) + 21}` });
      expect((await erroDe(pedirCortesiaDeAniversario(loja, outra.segredo, {}))).message).toBe(CORTESIA_SEM_PEDIDO_PAGO);
    } finally {
      await salvarPresente(db, gerente, { tipo: "aniversario", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
      await salvarRegrasDoClube(db, gerente, { ...REGRAS_DO_CLUBE, ligado: false });
    }
  });
});

describe("o papel da loja (erp_loja) no acompanhamento", () => {
  it("da devolução, só a hora (e o que os gatilhos já liam); nada do provedor; o resumo do link, nunca o código", async () => {
    await expect(sql`SELECT loja_pagamento_id, estado, estornado_em FROM loja_estorno LIMIT 1`.execute(loja)).resolves.toBeDefined();
    for (const coluna of ["id_pagamento", "id_devolucao", "valor_centavos", "erro", "provedor"])
      await expect(sql`SELECT ${sql.ref(coluna)} FROM loja_estorno LIMIT 1`.execute(loja), coluna).rejects.toThrow(/permission denied|permissão negada/);
    // Nada muda no link (só inserir): nem apagar, nem trocar o resumo.
    await expect(sql`DELETE FROM loja_pedido_link WHERE false`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
    await expect(sql`UPDATE loja_pedido_link SET criado_em = now() WHERE false`.execute(loja)).rejects.toThrow(/permission denied|permissão negada/);
    // O banco guarda 32 bytes de resumo; o código (43 letras) não aparece em tabela nenhuma.
    const p = await pagar({ receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }] });
    const linhas = (await sql<{ resumo: Buffer }>`SELECT l.resumo FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id WHERE o.chave = loja_chave_resumo(${p.chave})`.execute(db)).rows;
    expect(linhas).toHaveLength(1);
    expect(linhas[0]!.resumo.length).toBe(32);
    expect(linhas[0]!.resumo.toString("base64url")).not.toBe(p.segredo);
    const achou = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_publico WHERE chave LIKE ${`%${p.segredo}%`}`.execute(db)).rows[0]!.n;
    expect(achou).toBe(0);
  });
});
