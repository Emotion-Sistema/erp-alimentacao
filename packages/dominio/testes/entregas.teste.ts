/**
 * Entregas (E29 parte 1, decisão 0073; RC-14): a expedição no caixa e o aplicativo do motoboy, contra PostgreSQL real e só
 * com dados fictícios. A loja (o "Pagar" e a página do pedido) roda no papel restrito dela (`erp_loja`), com o Pix de
 * SIMULAÇÃO.
 * Cobre: a fila do caixa (na cozinha, pronto para buscar, para sair, com o motoboy, na rua, voltou); montar a saída só com
 * motoboy no turno e pedido no caixa; a ordem dos passos (no domínio e no gatilho do banco); o pedido de entrega fechando
 * só no Entregue do motoboy; a página do cliente ("Pronto", "Saiu para entrega", "Entregue"); repetir não duplica; dois
 * caixas ao mesmo tempo; o Não entregue voltando para a fila; tirar do motoboy antes do Saí; um motoboy não vê nem mexe
 * na saída de outro; nada disso baixa estoque nem cria ticket (RC-01).
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirRetiradas,
  aceitarSaida,
  cancelarPedidoOnlinePago,
  ENTREGA_EXIGE_CODIGO,
  verPedidoOnlineParaCancelar,
  cadastrarEstacao,
  chaveDaEntrega,
  CODIGO_DE_TESTE,
  codigoDaEntrega,
  conferirEstoque,
  cpfFicticio,
  criarUsuario,
  entrar,
  entregarRetirada,
  ErroDeRegra,
  minhasEntregas,
  minhasRetiradas,
  montarSaida,
  pagarPedidoOnline,
  passoNaEntrega,
  pegarRetirada,
  ProvedorPixSimulado,
  revisarPedidoOnline,
  revogarEstacao,
  sairComASaida,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  simularPagamentoOnline,
  tirarDoMotoboy,
  tocarItens,
  registrarEntrada,
  verExpedicao,
  verPedidoOnline,
  type Ator,
  type PedidoNaExpedicao,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDoPapel, conferenciaDoWorker, bancoDeTeste, contadorDeConsultas, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
/** O worker (papel erp_worker) na conferência pedida pelo "Simular pagamento" (Portão 3, M2). */
let conferente: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let caixa2: Ator;
let motoboy: Ator;
let motoboy2: Ator;
let unidadeId: number;
let burger: number;
let refri: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const NOME_DO_BAIRRO = `Bairro Entregas ${s}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
const ENDERECO = { rua: "Rua das Entregas Fictícias", numero: "321", complemento: "Casa 2", referencia: "Portão azul", cep: "36099123" };

/** Pessoa nova da unidade, já dentro: sessão aberta agora = no turno. */
async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `e29.${cargo.replace("_", ".")}.${++n}.${s}`;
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
  conferente = await bancoDoPapel(db, "erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  unidadeId = gerente.unidadeId!;
  atendente = await pessoa("atendente");
  caixa = await pessoa("caixa");
  caixa2 = await pessoa("caixa");
  motoboy = await pessoa("motoboy");
  motoboy2 = await pessoa("motoboy");
  const cat = (await salvarCategoria(db, gerente, { nome: `Entregas ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa entregas ${s}`, area: "cozinha" })).id;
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
  refri = (await salvarProduto(db, gerente, { nome: nome("Refri"), categoriaId: cat, precoCentavos: 600, tipoProducaoId: null })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: refri, receita: { rende: "1", itens: [{ ingredienteId: lata, quantidade: "1" }] } });
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: NOME_DO_BAIRRO, taxaCentavos: 500, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === NOME_DO_BAIRRO)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  for (const id of await elevadores()) await revogarEstacao(db, gerente, id);
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet entregas") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, gerente, cozinha.id);
  await loja.destroy();
  await conferente.destroy();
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

/** O "Pagar" pela loja (erp_loja) e a confirmação do banco (simulada): o pedido vai para a cozinha. */
async function pedidoPago(o: { receber?: "entrega" | "retirada"; itens?: { produtoId: number; quantidade: number }[]; tel?: string } = {}) {
  const receber = o.receber ?? "entrega";
  const corpo = {
    chave: `entregas-${randomUUID()}`,
    receber,
    ...(receber === "entrega" ? { bairroId, endereco: ENDERECO } : {}),
    itens: o.itens ?? [{ produtoId: burger, quantidade: 1 }, { produtoId: refri, quantidade: 1 }],
    cliente: { nome: "Carla Entrega Fictícia", telefone: o.tel ?? telefoneDeTeste() },
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
  await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(conferente, { pix: new ProvedorPixSimulado(conferente) }) });
  const pedidoId = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.pedido_id;
  return { segredo: r.acompanhar, pedidoId, telefone: corpo.cliente.telefone };
}

async function ticketItens(pedidoId: number): Promise<number[]> {
  return (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows.map((x) => x.id);
}
const prontoNaCozinha = async (pedidoId: number) => tocarItens(db, cozinha.token, { ticketItemIds: await ticketItens(pedidoId), para: "pronto" });
/** A cozinha termina e o atendente leva ao caixa (Peguei e "Levei ao caixa"). */
async function noCaixa(pedidoId: number) {
  await prontoNaCozinha(pedidoId);
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  const id = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
  await pegarRetirada(db, atendente, { retiradaId: id });
  await entregarRetirada(db, atendente, { retiradaId: id });
}
async function pedidoNoCaixa(o: Parameters<typeof pedidoPago>[0] = {}) {
  const p = await pedidoPago(o);
  await noCaixa(p.pedidoId);
  return p;
}
const naFila = async (pedidoId: number, quem: Ator = caixa): Promise<PedidoNaExpedicao | undefined> => (await verExpedicao(db, quem)).pedidos.find((x) => x.pedidoId === pedidoId);
const etapa = async (segredo: string) => (await verPedidoOnline(loja, segredo, { simulacao: true, env: DURANTE }))!.acompanhamento!.etapa;
const fim = async (pedidoId: number) => (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.situacao ?? null;
const eventos = async (entregaId: number) => (await sql<{ tipo: string }>`SELECT tipo FROM entrega_evento WHERE entrega_id = ${entregaId} ORDER BY id`.execute(db)).rows.map((x) => x.tipo);
const entregaDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
/** O código da entrega (como a página do pedido o calcula: o sal e a chave das entregas de mentira dos testes). */
const codigoDe = async (entregaId: number) => {
  const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${entregaId}`.execute(db)).rows[0]!.sal;
  return codigoDaEntrega(chaveDaEntrega()!, entregaId, sal);
};
/** O Entregue do motoboy com o código certo (parte 2) e um toque novo. */
const entregar = async (quem: Ator, entregaId: number) => passoNaEntrega(db, quem, { entregaId, passo: "entregue", codigo: await codigoDe(entregaId), chave: randomUUID() });
/** Um Entregue com um toque novo e um código qualquer (para os casos que param antes do código). */
const TOQUE = () => ({ codigo: "0000", chave: randomUUID() });
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; baixas: number; movimentos: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = ${pedidoId} AND r.movimento_id IS NOT NULL) AS baixas,
        (SELECT count(*)::int FROM estoque_movimento m JOIN pedido_rodada r ON r.movimento_id = m.id WHERE r.pedido_id = ${pedidoId}) AS movimentos`.execute(db)
  ).rows[0]!;

describe("expedição no caixa e aplicativo do motoboy (E29 parte 1, decisão 0073)", () => {
  it("caminho completo: cozinha, caixa, saída, Saí e Entregue; o cliente vê cada etapa; o pedido fecha só no Entregue do motoboy; nada baixa de novo", async () => {
    const p = await pedidoPago();
    expect((await naFila(p.pedidoId))?.situacao).toBe("na_cozinha");
    await prontoNaCozinha(p.pedidoId);
    await abrirRetiradas(db, { pedidoIds: [p.pedidoId] });
    expect((await naFila(p.pedidoId))?.situacao).toBe("pronto_para_buscar");
    // O aviso do atendente diz que é de entrega ("Levei ao caixa" na tela).
    const aviso = (await minhasRetiradas(db, atendente)).aguardando.find((x) => x.pedidoId === p.pedidoId)!;
    expect(aviso).toMatchObject({ entrega: true, rotulo: "Entrega: Carla Entrega Fictícia" });
    await pegarRetirada(db, atendente, { retiradaId: aviso.id });
    await entregarRetirada(db, atendente, { retiradaId: aviso.id });
    // "Levei ao caixa": o pedido NÃO fecha e o cliente vê "Pronto" (antes da E29 viraria "Saiu para entrega").
    expect(await fim(p.pedidoId)).toBeNull();
    expect(await etapa(p.segredo)).toBe("pronto");
    const fila = (await naFila(p.pedidoId))!;
    expect(fila).toMatchObject({ situacao: "para_sair", bairro: NOME_DO_BAIRRO, rotulo: "Entrega: Carla", motoboy: null, tentativas: 0 });
    expect(fila.itens.map((i) => i.quantidade)).toEqual([1, 1]);
    // O caixa vê o motoboy no turno.
    expect((await verExpedicao(db, caixa)).motoboys.some((m) => m.usuarioId === motoboy.usuarioId && m.comEle === 0)).toBe(true);
    const antes = await efeitos(p.pedidoId);

    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    expect((await naFila(p.pedidoId))).toMatchObject({ situacao: "com_motoboy", motoboy: motoboy.nome });
    let minhas = await minhasEntregas(db, motoboy);
    let saida = minhas.saidas.find((x) => x.saidaId === saidaId)!;
    expect(saida.situacao).toBe("recebida");
    const e = saida.entregas[0]!;
    expect(e).toMatchObject({ situacao: "recebida", cliente: "Carla", aReceberCentavos: 0, telefone: null });
    expect(e.endereco).toEqual({ rua: ENDERECO.rua, numero: ENDERECO.numero, complemento: ENDERECO.complemento, referencia: ENDERECO.referencia, bairro: NOME_DO_BAIRRO });
    // Antes de aceitar não sai; antes de sair não chega nem entrega.
    expect((await erroDe(sairComASaida(db, motoboy, { saidaId }))).message).toMatch(/Aceitar/);
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId: e.entregaId, passo: "entregue", ...TOQUE() }))).message).toMatch(/Saí/);
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId: e.entregaId, passo: "cheguei" }))).message).toMatch(/Saí/);
    await aceitarSaida(db, motoboy, { saidaId });
    expect(await etapa(p.segredo)).toBe("pronto");
    await sairComASaida(db, motoboy, { saidaId });
    expect(await etapa(p.segredo)).toBe("saiu_para_entrega");
    expect((await naFila(p.pedidoId))).toMatchObject({ situacao: "na_rua", motoboy: motoboy.nome });
    expect((await verExpedicao(db, caixa)).motoboys.find((m) => m.usuarioId === motoboy.usuarioId)).toMatchObject({ comEle: 1, naRuaDesde: expect.any(String) });
    // Durante a entrega, o telefone aparece (só para ele).
    minhas = await minhasEntregas(db, motoboy);
    expect(minhas.saidas.find((x) => x.saidaId === saidaId)!.entregas[0]).toMatchObject({ situacao: "saiu", telefone: p.telefone });
    await passoNaEntrega(db, motoboy, { entregaId: e.entregaId, passo: "cheguei" });
    expect(await fim(p.pedidoId)).toBeNull();
    const r = await entregar(motoboy, e.entregaId);
    expect(r.situacao).toBe("entregue");
    // Pago (online) e Entregue (motoboy): o pedido fechou, saiu da fila, e o cliente vê "Entregue".
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await naFila(p.pedidoId)).toBeUndefined();
    expect(await etapa(p.segredo)).toBe("entregue");
    // Depois do fim: sem telefone e sem o endereço completo.
    saida = (await minhasEntregas(db, motoboy)).saidas.find((x) => x.saidaId === saidaId)!;
    expect(saida.situacao).toBe("terminada");
    expect(saida.entregas[0]).toMatchObject({ situacao: "entregue", telefone: null, endereco: { rua: "", numero: "", complemento: null, referencia: null, bairro: NOME_DO_BAIRRO } });
    expect(await eventos(e.entregaId)).toEqual(["aceita", "saiu", "cheguei", "entregue"]);
    // Cada passo com quem e quando.
    const quem = (await sql<{ por: number; em: Date }>`SELECT por, em FROM entrega_evento WHERE entrega_id = ${e.entregaId}`.execute(db)).rows;
    expect(quem.every((x) => x.por === motoboy.usuarioId && x.em instanceof Date)).toBe(true);
    expect((await sql<{ criada_por: number }>`SELECT criada_por FROM entrega_saida WHERE id = ${saidaId}`.execute(db)).rows[0]!.criada_por).toBe(caixa.usuarioId);
    // RC-01: nenhuma baixa ou ticket a mais.
    expect(await efeitos(p.pedidoId)).toEqual(antes);
  });

  it("repetir não duplica: Aceitar, Saí, Cheguei e Entregue duas vezes (também ao mesmo tempo) gravam uma vez e fecham uma vez", async () => {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await Promise.all([aceitarSaida(db, motoboy, { saidaId }), aceitarSaida(db, motoboy, { saidaId })]);
    await Promise.all([sairComASaida(db, motoboy, { saidaId }), sairComASaida(db, motoboy, { saidaId })]);
    const entregaId = await entregaDe(p.pedidoId);
    await passoNaEntrega(db, motoboy, { entregaId, passo: "cheguei" });
    await passoNaEntrega(db, motoboy, { entregaId, passo: "cheguei" });
    const [a, b] = await Promise.all([entregar(motoboy, entregaId), entregar(motoboy, entregaId)]);
    expect([a.situacao, b.situacao]).toEqual(["entregue", "entregue"]);
    expect(await entregar(motoboy, entregaId)).toEqual({ entregaId, situacao: "entregue" });
    expect(await eventos(entregaId)).toEqual(["aceita", "saiu", "cheguei", "entregue"]);
    const fechou = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(p.pedidoId)} AND detalhes->>'operacao' = 'pedido_fechado'`.execute(db);
    expect(fechou.rows[0]!.n).toBe(1);
    expect(await fim(p.pedidoId)).toBe("fechado");
    // Depois de entregue, o Não entregue é recusado (a entrega terminou).
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId, passo: "nao_entregue", motivo: "ausente" }))).codigo).toBe("conflito");
  });

  it("dois caixas montando a saída do mesmo pedido ao mesmo tempo: um só leva; o outro ouve com quem está e nada dele é gravado", async () => {
    const p = await pedidoNoCaixa();
    const saidasAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_saida`.execute(db)).rows[0]!.n;
    const r = await Promise.allSettled([
      montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] }),
      montarSaida(db, caixa2, { motoboyId: motoboy2.usuarioId, pedidoIds: [p.pedidoId] }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const falhou = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(falhou.reason).toBeInstanceOf(ErroDeRegra);
    expect((falhou.reason as ErroDeRegra).codigo).toBe("conflito");
    expect((falhou.reason as ErroDeRegra).message).toMatch(/já está com/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_saida`.execute(db)).rows[0]!.n).toBe(saidasAntes + 1);
    // A saída de agora vale; tentar de novo com o pedido já com um motoboy: recusado.
    expect((await erroDe(montarSaida(db, caixa2, { motoboyId: motoboy2.usuarioId, pedidoIds: [p.pedidoId] }))).message).toMatch(/já está com/);
    await terminar(p.pedidoId);
  });

  it("não entregue: volta para a fila do caixa com o motivo, o cliente volta a ver 'Pronto'; a 2ª saída é a tentativa 2 e o Entregue fecha", async () => {
    const p = await pedidoNoCaixa();
    const um = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId: um.saidaId });
    await sairComASaida(db, motoboy, { saidaId: um.saidaId });
    const e1 = await entregaDe(p.pedidoId);
    // "Outro" exige o texto; motivo fora da lista é recusado.
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId: e1, passo: "nao_entregue", motivo: "outro" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId: e1, passo: "nao_entregue", motivo: "sumiu" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId: e1, passo: "nao_entregue" }))).codigo).toBe("dados_invalidos");
    await passoNaEntrega(db, motoboy, { entregaId: e1, passo: "nao_entregue", motivo: "outro", observacao: "Portão trancado e ninguém atende" });
    expect(await fim(p.pedidoId)).toBeNull();
    expect(await naFila(p.pedidoId)).toMatchObject({ situacao: "voltou", motivo: "Portão trancado e ninguém atende", motoboy: motoboy.nome, tentativas: 1 });
    expect(await etapa(p.segredo)).toBe("pronto");
    // Repetir o Não entregue: nada muda; o Entregue depois dele: recusado.
    await passoNaEntrega(db, motoboy, { entregaId: e1, passo: "nao_entregue", motivo: "outro", observacao: "Portão trancado e ninguém atende" });
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId: e1, passo: "entregue", ...TOQUE() }))).codigo).toBe("conflito");
    expect(await eventos(e1)).toEqual(["aceita", "saiu", "nao_entregue"]);
    // Volta a sair, com outro motoboy.
    const dois = await montarSaida(db, caixa, { motoboyId: motoboy2.usuarioId, pedidoIds: [p.pedidoId] });
    const e2 = await entregaDe(p.pedidoId);
    expect((await sql<{ tentativa: number }>`SELECT tentativa FROM entrega WHERE id = ${e2}`.execute(db)).rows[0]!.tentativa).toBe(2);
    await aceitarSaida(db, motoboy2, { saidaId: dois.saidaId });
    await sairComASaida(db, motoboy2, { saidaId: dois.saidaId });
    expect(await etapa(p.segredo)).toBe("saiu_para_entrega");
    await entregar(motoboy2, e2);
    expect(await fim(p.pedidoId)).toBe("fechado");
    expect(await etapa(p.segredo)).toBe("entregue");
  });

  it("tirar do motoboy: antes do Saí o pedido volta para 'Para sair' (repetir não muda nada); depois do Saí, recusado", async () => {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId });
    const e1 = await entregaDe(p.pedidoId);
    await tirarDoMotoboy(db, caixa, { entregaId: e1 });
    await tirarDoMotoboy(db, caixa, { entregaId: e1 });
    expect(await eventos(e1)).toEqual(["aceita", "tirada"]);
    expect(await naFila(p.pedidoId)).toMatchObject({ situacao: "para_sair", motoboy: null, entregaId: null, tentativas: 0 });
    // A saída dele terminou: o Saí é recusado.
    expect((await erroDe(sairComASaida(db, motoboy, { saidaId }))).message).toMatch(/terminou/);
    const dois = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId: dois.saidaId });
    await sairComASaida(db, motoboy, { saidaId: dois.saidaId });
    const e2 = await entregaDe(p.pedidoId);
    expect((await erroDe(tirarDoMotoboy(db, caixa, { entregaId: e2 }))).message).toMatch(/já saiu/);
    await entregar(motoboy, e2);
    expect(await fim(p.pedidoId)).toBe("fechado");
  });

  it("uma saída com vários pedidos: a ordem do caixa; um Saí leva todos; cada pedido termina por si", async () => {
    const a = await pedidoNoCaixa();
    const b = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [b.pedidoId, a.pedidoId] });
    const saida = (await minhasEntregas(db, motoboy)).saidas.find((x) => x.saidaId === saidaId)!;
    expect(saida.entregas.map((e) => e.ordem)).toEqual([1, 2]);
    const ordem = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM entrega WHERE saida_id = ${saidaId} ORDER BY ordem`.execute(db)).rows.map((x) => x.pedido_id);
    expect(ordem).toEqual([b.pedidoId, a.pedidoId]);
    await aceitarSaida(db, motoboy, { saidaId });
    await sairComASaida(db, motoboy, { saidaId });
    expect([await etapa(a.segredo), await etapa(b.segredo)]).toEqual(["saiu_para_entrega", "saiu_para_entrega"]);
    await entregar(motoboy, await entregaDe(b.pedidoId));
    expect([await fim(a.pedidoId), await fim(b.pedidoId)]).toEqual([null, "fechado"]);
    expect((await minhasEntregas(db, motoboy)).saidas.find((x) => x.saidaId === saidaId)!.situacao).toBe("na_rua");
    await passoNaEntrega(db, motoboy, { entregaId: await entregaDe(a.pedidoId), passo: "nao_entregue", motivo: "ausente" });
    expect((await minhasEntregas(db, motoboy)).saidas.find((x) => x.saidaId === saidaId)!.situacao).toBe("terminada");
    expect(await naFila(a.pedidoId)).toMatchObject({ situacao: "voltou", motivo: "Cliente ausente" });
    await terminar(a.pedidoId);
  });

  it("a fila com vários pedidos: cada um com a sua situação e a sua hora; a quantidade de consultas não cresce com os pedidos", { timeout: 60_000 }, async () => {
    const naCozinha = await pedidoPago();
    const pronto = await pedidoPago();
    await prontoNaCozinha(pronto.pedidoId);
    await abrirRetiradas(db, { pedidoIds: [pronto.pedidoId] });
    const soBebida = await pedidoPago({ itens: [{ produtoId: refri, quantidade: 1 }] });
    const trazido = await pedidoNoCaixa();
    const trazidoDepois = await pedidoNoCaixa();

    const hora = async (consulta: ReturnType<typeof sql<{ em: Date }>>) => (await consulta.execute(db)).rows[0]!.em.toISOString();
    const feito = (id: number) => hora(sql<{ em: Date }>`SELECT criado_em AS em FROM loja_pedido WHERE pedido_id = ${id}`);
    const levado = (id: number) => hora(sql<{ em: Date }>`SELECT e.em FROM retirada_evento e JOIN retirada r ON r.id = e.retirada_id WHERE r.pedido_id = ${id} AND e.tipo = 'entregue'`);
    const esperado = [
      [naCozinha.pedidoId, "na_cozinha", await feito(naCozinha.pedidoId)],
      [pronto.pedidoId, "pronto_para_buscar", await hora(sql<{ em: Date }>`SELECT criada_em AS em FROM retirada WHERE pedido_id = ${pronto.pedidoId}`)],
      [soBebida.pedidoId, "para_sair", await feito(soBebida.pedidoId)], // não passa pela cozinha: ninguém precisa trazer
      [trazido.pedidoId, "para_sair", await levado(trazido.pedidoId)],
      [trazidoDepois.pedidoId, "para_sair", await levado(trazidoDepois.pedidoId)],
    ];
    const meus = esperado.map((x) => x[0]);
    const c = contadorDeConsultas(db);
    const fila = (await verExpedicao(c.banco, caixa)).pedidos;
    expect(fila.filter((x) => meus.includes(x.pedidoId)).map((x) => [x.pedidoId, x.situacao, x.desde])).toEqual(esperado);

    const antes = c.total();
    const mais = [await pedidoPago(), await pedidoPago(), await pedidoPago()];
    c.zerar();
    expect((await verExpedicao(c.banco, caixa)).pedidos).toHaveLength(fila.length + mais.length);
    expect(c.total()).toBe(antes);
    // Nada fica na fila dos outros testes.
    for (const p of [naCozinha, pronto, ...mais]) await noCaixa(p.pedidoId);
    for (const p of [naCozinha, pronto, soBebida, trazido, trazidoDepois, ...mais]) await terminar(p.pedidoId);
  });

  it("montar a saída: só pedido que chegou ao caixa, só pedido de entrega, só motoboy no turno, de 1 a 6 pedidos, sem repetir", async () => {
    const naCozinha = await pedidoPago();
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [naCozinha.pedidoId] }))).message).toMatch(/ainda não chegou ao caixa/);
    const retirada = await pedidoPago({ receber: "retirada" });
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [retirada.pedidoId] }))).message).toMatch(/não é de entrega/);
    const p = await pedidoNoCaixa();
    // Quem não é motoboy (o atendente), ou o motoboy que saiu do aparelho: recusado.
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: atendente.usuarioId, pedidoIds: [p.pedidoId] }))).message).toMatch(/não está no turno/);
    const foraDoTurno = await pessoa("motoboy");
    await sql`UPDATE sessao SET revogada_em = now() WHERE id = ${foraDoTurno.sessaoId}`.execute(db);
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: foraDoTurno.usuarioId, pedidoIds: [p.pedidoId] }))).message).toMatch(/não está no turno/);
    expect((await verExpedicao(db, caixa)).motoboys.some((m) => m.usuarioId === foraDoTurno.usuarioId)).toBe(false);
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId, p.pedidoId] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [1, 2, 3, 4, 5, 6, 7] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [999_999_999] }))).codigo).toBe("nao_encontrado");
    // Campo a mais no corpo é recusado.
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId], ordem: [1] }))).codigo).toBe("dados_invalidos");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega WHERE pedido_id IN (${naCozinha.pedidoId}, ${retirada.pedidoId}, ${p.pedidoId})`.execute(db)).rows[0]!.n).toBe(0);
    await terminar(p.pedidoId);
  });

  it("cada motoboy só vê e só mexe nas próprias saídas; os outros cargos não entram (permissão no servidor)", async () => {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    const entregaId = await entregaDe(p.pedidoId);
    expect((await minhasEntregas(db, motoboy2)).saidas.some((x) => x.saidaId === saidaId)).toBe(false);
    expect((await erroDe(aceitarSaida(db, motoboy2, { saidaId }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(sairComASaida(db, motoboy2, { saidaId }))).codigo).toBe("nao_encontrado");
    await aceitarSaida(db, motoboy, { saidaId });
    await sairComASaida(db, motoboy, { saidaId });
    expect((await erroDe(passoNaEntrega(db, motoboy2, { entregaId, passo: "entregue", ...TOQUE() }))).codigo).toBe("nao_encontrado");
    // O caixa organiza mas não entrega; o atendente e o motoboy não organizam.
    for (const [quem, f] of [
      [caixa, () => minhasEntregas(db, caixa)],
      [caixa, () => passoNaEntrega(db, caixa, { entregaId, passo: "entregue", ...TOQUE() })],
      [gerente, () => passoNaEntrega(db, gerente, { entregaId, passo: "entregue", ...TOQUE() })],
      [atendente, () => verExpedicao(db, atendente)],
      [motoboy, () => verExpedicao(db, motoboy)],
      [motoboy, () => montarSaida(db, motoboy, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] })],
      [motoboy, () => tirarDoMotoboy(db, motoboy, { entregaId })],
    ] as const) {
      const e = await erroDe(f());
      expect(e.codigo, quem.login).toBe("sem_permissao");
    }
    expect(await eventos(entregaId)).toEqual(["aceita", "saiu"]);
    await entregar(motoboy, entregaId);
  });

  it("pedido cancelado com o motoboy: aparece como cancelado, sem passos; o caixa não o vê mais na fila", async () => {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId });
    await sairComASaida(db, motoboy, { saidaId });
    // Simula o fim "cancelado" (o cancelamento do pedido online, com a devolução, é de outra parte e tem os próprios testes).
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    const e = (await minhasEntregas(db, motoboy)).saidas.find((x) => x.saidaId === saidaId)!;
    expect(e.situacao).toBe("terminada");
    expect(e.entregas[0]).toMatchObject({ situacao: "cancelada", telefone: null });
    expect((await erroDe(passoNaEntrega(db, motoboy, { entregaId: e.entregas[0]!.entregaId, passo: "entregue", ...TOQUE() }))).message).toMatch(/cancelou/);
    expect(await naFila(p.pedidoId)).toBeUndefined();
  });

  it("Minhas entregas: a janela de 12 h é pela hora em que a saída foi criada; fora dela só a entrega em andamento; endereço e telefone só do que falta entregar", { timeout: 60_000 }, async () => {
    const m = await pessoa("motoboy");
    const saida = async (quantos: number, ate: "recebida" | "aceita" | "na_rua" = "na_rua") => {
      const pedidos = [];
      for (let i = 0; i < quantos; i++) pedidos.push(await pedidoNoCaixa());
      const { saidaId } = await montarSaida(db, caixa, { motoboyId: m.usuarioId, pedidoIds: pedidos.map((p) => p.pedidoId) });
      if (ate !== "recebida") await aceitarSaida(db, m, { saidaId });
      if (ate === "na_rua") await sairComASaida(db, m, { saidaId });
      const entregas = [];
      for (const p of pedidos) entregas.push({ ...p, entregaId: await entregaDe(p.pedidoId) });
      return { saidaId, entregas };
    };
    /** A saída "de ontem": só o teste muda a hora dela (o gatilho de só inserção fica desligado o mínimo, nesta transação). */
    const envelhecer = (saidaId: number, horas: number) =>
      db.transaction().execute(async (trx) => {
        await sql`ALTER TABLE entrega_saida DISABLE TRIGGER entrega_saida_imutavel`.execute(trx);
        await sql`UPDATE entrega_saida SET criada_em = criada_em - make_interval(hours => ${horas}) WHERE id = ${saidaId}`.execute(trx);
        await sql`ALTER TABLE entrega_saida ENABLE TRIGGER entrega_saida_imutavel`.execute(trx);
      });
    const cancelar = (pedidoId: number) => sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);

    const velhaNaRua = await saida(2); // uma entregue e a outra ainda na rua
    await entregar(m, velhaNaRua.entregas[0]!.entregaId);
    const velhaRecebida = await saida(1, "recebida");
    const velhaEntregueAgora = await saida(1);
    await entregar(m, velhaEntregueAgora.entregas[0]!.entregaId);
    const velhaCancelada = await saida(1);
    await cancelar(velhaCancelada.entregas[0]!.pedidoId);
    const velhaNaoEntregue = await saida(1); // o pedido continua aberto (volta ao caixa), a entrega terminou
    await passoNaEntrega(db, m, { entregaId: velhaNaoEntregue.entregas[0]!.entregaId, passo: "nao_entregue", motivo: "ausente", chave: randomUUID() });
    for (const x of [velhaNaRua, velhaRecebida, velhaEntregueAgora, velhaCancelada, velhaNaoEntregue]) await envelhecer(x.saidaId, 13);

    const novaCancelada = await saida(1);
    await cancelar(novaCancelada.entregas[0]!.pedidoId);
    const novaTirada = await saida(1, "aceita");
    await tirarDoMotoboy(db, caixa, { entregaId: novaTirada.entregas[0]!.entregaId });
    const novaEntregue = await saida(1);
    await entregar(m, novaEntregue.entregas[0]!.entregaId);
    await envelhecer(novaEntregue.saidaId, 11); // quase no fim da janela: ainda aparece

    const retrato = async (banco: Banco = db) =>
      (await minhasEntregas(banco, m)).saidas.map((x) => [x.saidaId, x.situacao, x.entregas.map((e) => [e.entregaId, e.ordem, e.situacao, e.telefone, ...Object.values(e.endereco)])]);
    const COMPLETO = [ENDERECO.rua, ENDERECO.numero, ENDERECO.complemento, ENDERECO.referencia, NOME_DO_BAIRRO];
    const MINIMO = [null, "", "", null, null, NOME_DO_BAIRRO];
    const esperado = [
      [velhaNaRua.saidaId, "na_rua", [[velhaNaRua.entregas[1]!.entregaId, 2, "saiu", velhaNaRua.entregas[1]!.telefone, ...COMPLETO]]],
      [velhaRecebida.saidaId, "recebida", [[velhaRecebida.entregas[0]!.entregaId, 1, "recebida", null, ...COMPLETO]]],
      [novaEntregue.saidaId, "terminada", [[novaEntregue.entregas[0]!.entregaId, 1, "entregue", ...MINIMO]]],
      [novaTirada.saidaId, "terminada", [[novaTirada.entregas[0]!.entregaId, 1, "tirada", ...MINIMO]]],
      [novaCancelada.saidaId, "terminada", [[novaCancelada.entregas[0]!.entregaId, 1, "cancelada", ...MINIMO]]],
    ];
    expect(await retrato()).toEqual(esperado);

    // A saída de outra loja (a mesma pessoa pode ser motoboy das duas) não aparece: nem a nova, nem a velha em andamento.
    await expect(
      db.transaction().execute(async (trx) => {
        const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Outra loja")} FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`ALTER TABLE entrega_saida DISABLE TRIGGER entrega_saida_imutavel`.execute(trx);
        await sql`UPDATE entrega_saida SET unidade_id = ${outra} WHERE id IN (${novaEntregue.saidaId}, ${velhaRecebida.saidaId})`.execute(trx);
        expect(await retrato(trx)).toEqual(esperado.filter((x) => x[0] !== novaEntregue.saidaId && x[0] !== velhaRecebida.saidaId));
        throw new Error("desfazer o teste");
      }),
    ).rejects.toThrow("desfazer o teste");

    // Nada fica na fila dos outros testes.
    await entregar(m, velhaNaRua.entregas[1]!.entregaId);
    await tirarDoMotoboy(db, caixa, { entregaId: velhaRecebida.entregas[0]!.entregaId });
    for (const x of [velhaRecebida, velhaNaoEntregue, novaTirada]) await terminar(x.entregas[0]!.pedidoId);
  });
});

describe("o banco confere sozinho (migração 0099), mesmo sem passar pelo domínio", () => {
  it("ordem dos passos, quem toca, pedido certo, um motoboy por vez; nada muda nem se apaga", async () => {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    const entregaId = await entregaDe(p.pedidoId);
    const inserir = (tipo: string, por: number, motivo: string | null = null) =>
      sql`INSERT INTO entrega_evento (entrega_id, tipo, por, motivo) VALUES (${entregaId}, ${tipo}, ${por}, ${motivo})`.execute(db);
    await expect(inserir("saiu", motoboy.usuarioId)).rejects.toThrow(/fora da ordem/);
    await expect(inserir("entregue", motoboy.usuarioId)).rejects.toThrow(/fora da ordem/);
    await expect(inserir("nao_entregue", motoboy.usuarioId, "ausente")).rejects.toThrow(/fora da ordem/);
    await expect(inserir("aceita", motoboy2.usuarioId)).rejects.toThrow(/só o motoboy da saída/);
    await inserir("aceita", motoboy.usuarioId);
    await expect(inserir("aceita", motoboy.usuarioId)).rejects.toThrow(/entrega_evento_uma_vez/);
    await inserir("saiu", motoboy.usuarioId);
    await expect(inserir("tirada", caixa.usuarioId)).rejects.toThrow(/fora da ordem/);
    await expect(inserir("nao_entregue", motoboy.usuarioId)).rejects.toThrow(/entrega_evento_motivo/);
    // Um pedido, um motoboy por vez: outra saída para o mesmo pedido é recusada pelo banco.
    const outra = (await sql<{ id: number }>`INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por) VALUES (${unidadeId}, ${motoboy2.usuarioId}, ${caixa.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES (${outra}, ${p.pedidoId}, 1, 2)`.execute(db)).rejects.toThrow(/já está com um motoboy/);
    // Pedido que não é de entrega (a retirada online) e saída para quem não é motoboy: recusados.
    const r = await pedidoPago({ receber: "retirada" });
    await expect(sql`INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES (${outra}, ${r.pedidoId}, 1, 1)`.execute(db)).rejects.toThrow(/não é de entrega/);
    await expect(sql`INSERT INTO entrega_saida (unidade_id, motoboy_id, criada_por) VALUES (${unidadeId}, ${atendente.usuarioId}, ${caixa.usuarioId})`.execute(db)).rejects.toThrow(/não é motoboy/);
    // Parte 2 (migração 0104): o Entregue direto no banco, sem tentativa certa nem liberação do caixa, é recusado.
    await expect(inserir("entregue", motoboy.usuarioId)).rejects.toThrow(/sem o código/);
    await sql`INSERT INTO entrega_codigo_liberacao (entrega_id, tipo, motivo, por) VALUES (${entregaId}, 'sem_codigo', 'Teste do banco', ${caixa.usuarioId})`.execute(db);
    await inserir("entregue", motoboy.usuarioId);
    await expect(inserir("cheguei", motoboy.usuarioId)).rejects.toThrow(/já terminou/);
    // Depois de entregue: nenhuma entrega nova para o pedido.
    await expect(sql`INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) VALUES (${outra}, ${p.pedidoId}, 1, 2)`.execute(db)).rejects.toThrow(/já foi entregue/);
    // Nada muda nem se apaga (RC-17).
    for (const [t, coluna] of [["entrega_saida", "criada_em"], ["entrega", "ordem"], ["entrega_evento", "em"]] as const) {
      await expect(sql`UPDATE ${sql.table(t)} SET ${sql.ref(coluna)} = ${sql.ref(coluna)}`.execute(db)).rejects.toThrow(/recus|não pode|imut/i);
      await expect(sql`DELETE FROM ${sql.table(t)}`.execute(db)).rejects.toThrow();
      await expect(sql`TRUNCATE ${sql.table(t)} CASCADE`.execute(db)).rejects.toThrow();
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_saida WHERE id = ${saidaId}`.execute(db)).rows[0]!.n).toBe(1);
  });
});

describe("revisão do PR 399: Entregue e cancelamento, entregue sem fechar, fila sem prazo", () => {
  /** Um pedido de entrega já na rua com o motoboy. */
  async function naRua() {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(db, motoboy, { saidaId });
    await sairComASaida(db, motoboy, { saidaId });
    return { ...p, entregaId: await entregaDe(p.pedidoId) };
  }
  const cancelar = (pedidoId: number) =>
    cancelarPedidoOnlinePago(db, gerente, { pedidoId, motivo: "Cliente desistiu (teste da corrida)", materialServe: false, chave: `corrida-${randomUUID()}` }, { pix, cartao: null });

  it("M1: Entregue e cancelamento ao mesmo tempo (várias rodadas): um só vence; nunca entregue E cancelado", { timeout: 120_000 }, async () => {
    const vencedores = new Set<string>();
    for (let rodada = 0; rodada < 10; rodada++) {
      const p = await naRua();
      const [entregou, cancelou] = await Promise.allSettled([entregar(motoboy, p.entregaId), cancelar(p.pedidoId)]);
      const estado = (
        await sql<{ fim: string | null; entregue: boolean; cancelamento: boolean }>`
          SELECT (SELECT situacao FROM pedido_fim WHERE pedido_id = ${p.pedidoId}) AS fim,
            EXISTS (SELECT 1 FROM entrega_evento WHERE entrega_id = ${p.entregaId} AND tipo = 'entregue') AS entregue,
            EXISTS (SELECT 1 FROM loja_pedido_cancelamento c JOIN loja_pedido o ON o.id = c.loja_pedido_id WHERE o.pedido_id = ${p.pedidoId}) AS cancelamento`.execute(db)
      ).rows[0]!;
      // Exatamente um vence, e o banco conta a mesma história.
      expect([entregou.status, cancelou.status].filter((x) => x === "fulfilled"), `rodada ${rodada}`).toHaveLength(1);
      if (entregou.status === "fulfilled") {
        vencedores.add("entregue");
        expect(estado, `rodada ${rodada}`).toEqual({ fim: "fechado", entregue: true, cancelamento: false });
        expect(((cancelou as PromiseRejectedResult).reason as ErroDeRegra).codigo).toBe("conflito");
      } else {
        vencedores.add("cancelado");
        expect(estado, `rodada ${rodada}`).toEqual({ fim: "cancelado", entregue: false, cancelamento: true });
        expect(((entregou as PromiseRejectedResult).reason as ErroDeRegra).codigo).toBe("conflito");
      }
    }
    // Pelo menos um dos lados venceu; a regra vale para os dois.
    expect(vencedores.size).toBeGreaterThanOrEqual(1);
  });

  it("M2: entregue sem fechar (conta não quitada) fica 'Entregue, falta fechar': não sai de novo, não se cancela; o Entregue repetido fecha", async () => {
    const p = await naRua();
    // O estado que só o pagar na entrega (desligado) produz: o Entregue gravado com o pedido ainda aberto. Gravado direto no
    // banco (o domínio fecha na mesma transação quando a conta está quitada), com a liberação do caixa (parte 2: sem ela, o
    // banco recusa o Entregue sem o código).
    await sql`INSERT INTO entrega_codigo_liberacao (entrega_id, tipo, motivo, por) VALUES (${p.entregaId}, 'sem_codigo', 'Teste do M2', ${caixa.usuarioId})`.execute(db);
    await sql`INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES (${p.entregaId}, 'entregue', ${motoboy.usuarioId})`.execute(db);
    expect(await fim(p.pedidoId)).toBeNull();
    expect(await naFila(p.pedidoId)).toMatchObject({ situacao: "entregue_falta_fechar", motoboy: motoboy.nome, entregaId: null });
    expect((await erroDe(montarSaida(db, caixa, { motoboyId: motoboy2.usuarioId, pedidoIds: [p.pedidoId] }))).message).toMatch(/já foi entregue .*falta o caixa marcar Pago/);
    // Cancelar pedido entregue: recusado (a tela já mostra o porquê).
    expect(await verPedidoOnlineParaCancelar(db, gerente, { pedidoId: p.pedidoId })).toMatchObject({ podeCancelar: false, porqueNao: expect.stringMatching(/motoboy já entregou/) });
    expect((await erroDe(cancelar(p.pedidoId))).message).toMatch(/motoboy já entregou/);
    // O Entregue repetido (o celular reenvia) fecha agora, na mesma transação; repetir de novo não fecha duas vezes.
    await entregar(motoboy, p.entregaId);
    await entregar(motoboy, p.entregaId);
    expect(await fim(p.pedidoId)).toBe("fechado");
    const fechou = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(p.pedidoId)} AND detalhes->>'operacao' = 'pedido_fechado'`.execute(db);
    expect(fechou.rows[0]!.n).toBe(1);
    expect(await eventos(p.entregaId)).toEqual(["aceita", "saiu", "entregue"]);
  });

  it("B2: o pedido de entrega que não terminou continua na fila depois de 24 h (o que voltou também)", async () => {
    const p = await pedidoNoCaixa();
    // O pedido "de anteontem": só o teste muda a hora (o gatilho de só inserção fica desligado o mínimo, nesta transação).
    await db.transaction().execute(async (trx) => {
      await sql`ALTER TABLE loja_pedido DISABLE TRIGGER loja_pedido_imutavel`.execute(trx);
      await sql`UPDATE loja_pedido SET criado_em = criado_em - interval '3 days' WHERE pedido_id = ${p.pedidoId}`.execute(trx);
      await sql`ALTER TABLE loja_pedido ENABLE TRIGGER loja_pedido_imutavel`.execute(trx);
    });
    expect(await naFila(p.pedidoId)).toMatchObject({ situacao: "para_sair" });
    await terminar(p.pedidoId);
  });

  it("B1: com a parte 2, o código está ligado e a trava da skill publicar (o mesmo comando) não acusa TRAVADO", () => {
    expect(ENTREGA_EXIGE_CODIGO).toBe(true);
    const raiz = join(import.meta.dirname, "..", "..", "..");
    const skill = readFileSync(join(raiz, ".claude", "skills", "publicar", "SKILL.md"), "utf8");
    const comando = skill.match(/`(test -f packages\/banco\/migracoes\/0099_entregas\.up\.sql[^`]+)`/)?.[1];
    expect(comando).toBeTruthy();
    expect(execFileSync("bash", ["-c", `${comando} || true`], { cwd: raiz, encoding: "utf8" })).not.toContain("TRAVADO");
  });
});

describe("revisão do PR 399, 2ª rodada: uma ordem só de travas (pedido, saída, entrega) e a lista dos abertos", () => {
  /** Nenhuma recusa pode ser o impasse (40P01, ou a rede de segurança "Atualize a tela"). */
  function semImpasse(r: PromiseSettledResult<unknown>, onde: string) {
    if (r.status === "fulfilled") return;
    const e = r.reason as ErroDeRegra & { code?: string };
    expect(e.code, onde).not.toBe("40P01");
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect(e.message, onde).not.toMatch(/Atualize a tela/);
  }
  async function saidaRecebida() {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    return { ...p, saidaId, entregaId: await entregaDe(p.pedidoId) };
  }
  const RODADAS = 15;

  it("Saí x Cheguei ao mesmo tempo (15 rodadas): sem impasse; o Saí sempre vale; o Cheguei vale ou pede o Saí antes", { timeout: 120_000 }, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaRecebida();
      await aceitarSaida(db, motoboy, { saidaId: x.saidaId });
      const [sai, chega] = await Promise.allSettled([sairComASaida(db, motoboy, { saidaId: x.saidaId }), passoNaEntrega(db, motoboy, { entregaId: x.entregaId, passo: "cheguei" })]);
      semImpasse(sai, `rodada ${i}, Saí`);
      semImpasse(chega, `rodada ${i}, Cheguei`);
      expect(sai.status, `rodada ${i}`).toBe("fulfilled");
      if (chega.status === "rejected") expect((chega.reason as Error).message).toMatch(/Saí antes/);
    }
  });

  it("Aceitar x Cheguei ao mesmo tempo (15 rodadas): sem impasse; o Aceitar vale; o Cheguei pede o Saí antes", { timeout: 120_000 }, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaRecebida();
      const [aceita, chega] = await Promise.allSettled([aceitarSaida(db, motoboy, { saidaId: x.saidaId }), passoNaEntrega(db, motoboy, { entregaId: x.entregaId, passo: "cheguei" })]);
      semImpasse(aceita, `rodada ${i}, Aceitar`);
      semImpasse(chega, `rodada ${i}, Cheguei`);
      expect(aceita.status, `rodada ${i}`).toBe("fulfilled");
      expect(chega.status, `rodada ${i}`).toBe("rejected");
      expect((chega as PromiseRejectedResult).reason.message).toMatch(/Saí antes/);
      await tirarDoMotoboy(db, caixa, { entregaId: x.entregaId });
    }
  });

  it("Tirar do motoboy x Cheguei ao mesmo tempo (15 rodadas): sem impasse; o Tirar vale; o Cheguei é recusado", { timeout: 120_000 }, async () => {
    for (let i = 0; i < RODADAS; i++) {
      const x = await saidaRecebida();
      await aceitarSaida(db, motoboy, { saidaId: x.saidaId });
      const [tira, chega] = await Promise.allSettled([tirarDoMotoboy(db, caixa, { entregaId: x.entregaId }), passoNaEntrega(db, motoboy, { entregaId: x.entregaId, passo: "cheguei" })]);
      semImpasse(tira, `rodada ${i}, Tirar`);
      semImpasse(chega, `rodada ${i}, Cheguei`);
      expect(tira.status, `rodada ${i}`).toBe("fulfilled");
      expect(chega.status, `rodada ${i}`).toBe("rejected");
      expect((chega as PromiseRejectedResult).reason.message).toMatch(/Saí antes|já terminou/);
      expect(await eventos(x.entregaId)).toEqual(["aceita", "tirada"]);
    }
  });

  it("a lista dos pedidos de entrega abertos: entra com o pedido de entrega, sai ao fechar e ao cancelar; a retirada não entra; ninguém grava direto", async () => {
    const naLista = async (pedidoId: number) => (await sql`SELECT 1 FROM entrega_pedido_aberto WHERE pedido_id = ${pedidoId}`.execute(db)).rows.length > 0;
    const entrega = await pedidoNoCaixa();
    const retirada = await pedidoPago({ receber: "retirada" });
    expect(await naLista(entrega.pedidoId)).toBe(true);
    expect(await naLista(retirada.pedidoId)).toBe(false);
    await terminar(entrega.pedidoId);
    expect(await fim(entrega.pedidoId)).toBe("fechado");
    expect(await naLista(entrega.pedidoId)).toBe(false);
    const outro = await pedidoPago();
    expect(await naLista(outro.pedidoId)).toBe(true);
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: outro.pedidoId, motivo: "Teste da lista dos abertos", materialServe: true, chave: `lista-${randomUUID()}` }, { pix, cartao: null });
    expect(await naLista(outro.pedidoId)).toBe(false);
    expect(await naFila(outro.pedidoId)).toBeUndefined();
    // A fila lê só a lista: um pedido que não está nela não aparece (mesmo aberto).
    const sumido = await pedidoNoCaixa();
    await expect(
      db.transaction().execute(async (trx) => {
        await sql`DELETE FROM entrega_pedido_aberto WHERE pedido_id = ${sumido.pedidoId}`.execute(trx);
        expect((await verExpedicao(trx, caixa)).pedidos.some((x) => x.pedidoId === sumido.pedidoId)).toBe(false);
        throw new Error("desfazer o teste");
      }),
    ).rejects.toThrow("desfazer o teste");
    expect(await naLista(sumido.pedidoId)).toBe(true);
    await terminar(sumido.pedidoId);
  });
});

/** Fecha um pedido que sobrou (entrega pelo motoboy), para não ficar na fila dos outros testes. */
async function terminar(pedidoId: number) {
  const v = await naFila(pedidoId);
  if (!v) return;
  let entregaId = v.entregaId;
  if (!entregaId) {
    await montarSaida(db, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [pedidoId] });
    entregaId = await entregaDe(pedidoId);
  }
  const dono = (await sql<{ motoboy_id: number; saida_id: number }>`SELECT s.motoboy_id, s.id AS saida_id FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = ${entregaId}`.execute(db)).rows[0]!;
  const quem = dono.motoboy_id === motoboy.usuarioId ? motoboy : motoboy2;
  await aceitarSaida(db, quem, { saidaId: dono.saida_id });
  await sairComASaida(db, quem, { saidaId: dono.saida_id });
  await entregar(quem, entregaId);
}
