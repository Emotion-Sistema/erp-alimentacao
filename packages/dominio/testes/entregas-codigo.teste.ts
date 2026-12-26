/**
 * O código de confirmação da entrega (E29 parte 2, decisão 0073; RC-14, critérios 2 e 3), contra PostgreSQL real e só com
 * dados fictícios. A gestão (o caixa e o motoboy) roda no papel do aplicativo (`erp_app`) e a loja (o "Pagar" e a página
 * do pedido) no papel dela (`erp_loja`), com as MESMAS permissões da implantação.
 * Cobre: o código nasce no Saí e só a página do pedido o mostra (o motoboy e o caixa nunca); código certo entrega e fecha;
 * errado não entrega e conta; 3 erros seguidos travam e avisam o caixa e o supervisor uma vez; o caixa libera (mais 3
 * tentativas ou sem o código) com o motivo; o mesmo toque reenviado (sem sinal) conta uma vez e guarda a hora do aparelho;
 * dois Entregue ao mesmo tempo; o banco recusa sozinho (tentativa direta, Entregue sem código, nada muda nem se apaga); cada
 * papel lê só o necessário; nenhum cargo indevido libera; sem a chave do cofre, a entrega sai sem código e só o caixa
 * libera. Nada disso baixa estoque nem cria ticket (RC-01).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirRetiradas,
  aceitarSaida,
  cadastrarEstacao,
  centralDeAlertas,
  chaveDaEntrega,
  CODIGO_DE_TESTE,
  codigoDaEntrega,
  conferirEstoque,
  cpfFicticio,
  criarUsuario,
  darCargo,
  entrar,
  entregarRetirada,
  ErroDeRegra,
  liberarCodigo,
  minhasEntregas,
  montarSaida,
  pagarPedidoOnline,
  passoNaEntrega,
  pegarRetirada,
  PROPRIA_ENTREGA,
  ProvedorPixSimulado,
  registrarEntrada,
  resumoDoCodigo,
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
  tocarItens,
  trocarCargoAtivo,
  verExpedicao,
  verPedidoOnline,
  type Ator,
} from "../src/index";
import { entrarNaEstacao } from "../src/estacao";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import { abrirSempre, atorDoCargo, bancoDaLoja, conferenciaDoWorker, bancoDeTeste, passarSegundoFator, prepararDados, telefoneDeTeste } from "./apoio";
import { exigeSegundoFator } from "../src/permissoes";

let db: Banco;
let app: Banco;
let worker: Banco;
let loja: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let supervisor: Ator;
let motoboy: Ator;
let motoboy2: Ator;
let unidadeId: number;
let burger: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
let cozinha: { id: number; token: string };
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const NOME_DO_BAIRRO = `Bairro Código ${s}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
const ENDERECO = { rua: "Rua do Código Fictício", numero: "77", complemento: "Fundos", referencia: "Muro verde", cep: "36099123" };
const negado = /permission denied|permissão negada/;

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

/** Pessoa nova da unidade, já dentro: sessão aberta agora = no turno. */
async function pessoa(cargo: string): Promise<Ator> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `e29c.${cargo.replace("_", ".")}.${++n}.${s}`;
  await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId });
  const a = (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
  // O financeiro (e os outros cargos com segundo fator, decisão 0041) passa pelo código, como a pessoa faria.
  return exigeSegundoFator(a.cargos) ? passarSegundoFator(db, a) : a;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  loja = await bancoDaLoja(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  unidadeId = gerente.unidadeId!;
  atendente = await pessoa("atendente");
  caixa = await pessoa("caixa");
  supervisor = await pessoa("supervisor");
  motoboy = await pessoa("motoboy");
  motoboy2 = await pessoa("motoboy");
  const cat = (await salvarCategoria(db, gerente, { nome: `Código ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa código ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  burger = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: NOME_DO_BAIRRO, taxaCentavos: 500, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === NOME_DO_BAIRRO)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
  const elevadores = (
    await sql<{ id: number }>`
      SELECT e.id FROM estacao e JOIN LATERAL (SELECT tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
      WHERE e.unidade_id = ${unidadeId} AND e.revogada_em IS NULL AND t.tela = 'elevador'`.execute(db)
  ).rows;
  for (const e of elevadores) await revogarEstacao(db, gerente, e.id);
  cozinha = await cadastrarEstacao(db, gerente, { nome: nome("Tablet código") });
  await entrarNaEstacao(db, cozinha.token, { usuarioId: (await atorDoCargo(db, "cozinheira")).usuarioId, codigo: CODIGO_DE_TESTE });
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await revogarEstacao(db, gerente, cozinha.id);
  await Promise.all([loja.destroy(), app.destroy(), worker.destroy()]);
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

/** O pedido de entrega pago pela loja, pronto na cozinha e levado ao caixa pelo atendente. */
async function pedidoNoCaixa() {
  const corpo = {
    chave: `codigo-${randomUUID()}`,
    receber: "entrega" as const,
    bairroId,
    endereco: ENDERECO,
    itens: [{ produtoId: burger, quantidade: 1 }],
    cliente: { nome: "Clara Código Fictícia", telefone: telefoneDeTeste() },
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
  await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(worker, { pix: new ProvedorPixSimulado(worker) }) });
  const pedidoId = (await sql<{ pedido_id: number }>`SELECT pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!.pedido_id;
  const itens = (
    await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db)
  ).rows.map((x) => x.id);
  await tocarItens(db, cozinha.token, { ticketItemIds: itens, para: "pronto" });
  await abrirRetiradas(db, { pedidoIds: [pedidoId] });
  const ret = (await sql<{ id: number }>`SELECT id FROM retirada WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
  await pegarRetirada(db, atendente, { retiradaId: ret });
  await entregarRetirada(db, atendente, { retiradaId: ret });
  return { segredo: r.acompanhar, pedidoId };
}

/** Pedido na rua com o motoboy (o caixa e o motoboy no papel do aplicativo): devolve a entrega e o segredo do link. */
async function naRua(quem: Ator = motoboy) {
  const p = await pedidoNoCaixa();
  const { saidaId } = await montarSaida(app, caixa, { motoboyId: quem.usuarioId, pedidoIds: [p.pedidoId] });
  await aceitarSaida(app, quem, { saidaId });
  await sairComASaida(app, quem, { saidaId });
  const entregaId = (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${p.pedidoId} ORDER BY tentativa DESC LIMIT 1`.execute(db)).rows[0]!.id;
  return { ...p, entregaId, saidaId };
}

/** A página do pedido (no papel da loja). */
const pagina = async (segredo: string) => (await verPedidoOnline(loja, segredo, { simulacao: true, env: DURANTE }))!.acompanhamento!;
/** O código que o cliente vê. */
const codigoNaPagina = async (segredo: string) => (await pagina(segredo)).codigoDeEntrega!;
/** Um código errado (o certo mais 1, com 4 números). */
const errado = (certo: string) => String((Number(certo) + 1) % 10_000).padStart(4, "0");
const entregue = (quem: Ator, entregaId: number, codigo: string | undefined, chave = randomUUID(), tocadoEm?: string) =>
  passoNaEntrega(app, quem, { entregaId, passo: "entregue", ...(codigo === undefined ? {} : { codigo }), chave, ...(tocadoEm ? { tocadoEm } : {}) });
const fim = async (pedidoId: number) => (await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]?.situacao ?? null;
const eventos = async (entregaId: number) => (await sql<{ tipo: string }>`SELECT tipo FROM entrega_evento WHERE entrega_id = ${entregaId} ORDER BY id`.execute(db)).rows.map((x) => x.tipo);
const tentativas = async (entregaId: number) =>
  (await sql<{ acertou: boolean; tocado_em: Date | null; recebido_em: Date; por: number }>`SELECT acertou, tocado_em, recebido_em, por FROM entrega_codigo_tentativa WHERE entrega_id = ${entregaId} ORDER BY id`.execute(db)).rows;
const avisosDe = async (entregaId: number) =>
  (await sql<{ para_cargos: string[]; prioridade: string; texto: string }>`SELECT para_cargos, prioridade, texto FROM aviso WHERE tipo = 'entrega.codigo_travado' AND dados->>'entregaId' = ${String(entregaId)}`.execute(db)).rows;
const confirmacaoDoMotoboy = async (quem: Ator, entregaId: number) =>
  (await minhasEntregas(app, quem)).saidas.flatMap((x) => x.entregas).find((e) => e.entregaId === entregaId)!.confirmacao;
const confirmacaoNoCaixa = async (pedidoId: number) => (await verExpedicao(app, caixa)).pedidos.find((x) => x.pedidoId === pedidoId)?.confirmacao ?? null;
const efeitos = async (pedidoId: number) =>
  (
    await sql<{ tickets: number; movimentos: number }>`
      SELECT (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
        (SELECT count(*)::int FROM estoque_movimento m JOIN pedido_rodada r ON r.movimento_id = m.id WHERE r.pedido_id = ${pedidoId}) AS movimentos`.execute(db)
  ).rows[0]!;

describe("o código (E29 parte 2): nasce no Saí, só o cliente vê, o certo entrega", () => {
  it("código certo: a página mostra 4 números só na rua; o motoboy e o caixa nunca recebem o código; o Entregue fecha o pedido", async () => {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(app, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(app, motoboy, { saidaId });
    // Antes do Saí: sem código (nem no banco, nem na página).
    expect((await pagina(p.segredo)).codigoDeEntrega).toBeNull();
    expect((await sql`SELECT 1 FROM entrega_codigo c JOIN entrega e ON e.id = c.entrega_id WHERE e.pedido_id = ${p.pedidoId}`.execute(db)).rows).toHaveLength(0);
    await sairComASaida(app, motoboy, { saidaId });
    const entregaId = (await sql<{ id: number }>`SELECT id FROM entrega WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.id;
    const a = await pagina(p.segredo);
    expect(a.etapa).toBe("saiu_para_entrega");
    expect(a.codigoDeEntrega).toMatch(/^\d{4}$/);
    const codigo = a.codigoDeEntrega!;
    // A página mostra sempre o mesmo código (sai do sal e da chave; o banco não guarda o código).
    expect(await codigoNaPagina(p.segredo)).toBe(codigo);
    const guardado = (await sql<{ sal: Buffer; resumo: Buffer }>`SELECT sal, resumo FROM entrega_codigo WHERE entrega_id = ${entregaId}`.execute(db)).rows[0]!;
    expect(guardado.sal).toHaveLength(16);
    expect(guardado.resumo).toHaveLength(32);
    expect(guardado.resumo.equals(resumoDoCodigo(chaveDaEntrega()!, entregaId, guardado.sal, codigo))).toBe(true);
    expect(guardado.sal.toString("hex")).not.toContain(codigo);
    // O motoboy e o caixa: a situação ("pedir", 3 tentativas), nunca o código.
    const doMotoboy = await minhasEntregas(app, motoboy);
    const doCaixa = await verExpedicao(app, caixa);
    expect(doMotoboy.saidas.flatMap((x) => x.entregas).find((e) => e.entregaId === entregaId)!.confirmacao).toEqual({ situacao: "pedir", restam: 3 });
    expect(doCaixa.pedidos.find((x) => x.pedidoId === p.pedidoId)!.confirmacao).toEqual({ situacao: "pedir", restam: 3 });
    for (const dados of [doMotoboy, doCaixa]) {
      const texto = JSON.stringify(dados);
      expect(texto).not.toContain(`"${codigo}"`);
      expect(texto).not.toMatch(/"(codigo|sal|resumo)"\s*:/);
    }
    const antes = await efeitos(p.pedidoId);
    const agora = new Date().toISOString();
    expect(await entregue(motoboy, entregaId, codigo, randomUUID(), agora)).toEqual({ entregaId, situacao: "entregue" });
    // O cliente e o caixa veem "Entregue" na hora (critério 2); a página não mostra mais o código.
    expect(await fim(p.pedidoId)).toBe("fechado");
    const depois = await pagina(p.segredo);
    expect(depois.etapa).toBe("entregue");
    expect(depois.codigoDeEntrega).toBeNull();
    expect((await verExpedicao(app, caixa)).pedidos.some((x) => x.pedidoId === p.pedidoId)).toBe(false);
    const t = await tentativas(entregaId);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ acertou: true, por: motoboy.usuarioId });
    expect(t[0]!.tocado_em?.toISOString()).toBe(agora);
    expect(await eventos(entregaId)).toEqual(["aceita", "saiu", "entregue"]);
    expect(await efeitos(p.pedidoId)).toEqual(antes);
  });

  it("código errado não entrega e conta; 3 erros seguidos travam e avisam o caixa e o supervisor uma vez; travado, nem o certo passa", async () => {
    const r = await naRua();
    const certo = await codigoNaPagina(r.segredo);
    let e = await erroDe(entregue(motoboy, r.entregaId, errado(certo)));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/Código errado\. Restam 2 tentativas/);
    expect(e.dados).toEqual({ codigo: "errado", restam: 2 });
    expect(await fim(r.pedidoId)).toBeNull();
    expect((await pagina(r.segredo)).etapa).toBe("saiu_para_entrega");
    expect(await confirmacaoDoMotoboy(motoboy, r.entregaId)).toEqual({ situacao: "pedir", restam: 2 });
    e = await erroDe(entregue(motoboy, r.entregaId, "0000" === certo ? "0001" : "0000"));
    expect(e.message).toMatch(/Resta 1 tentativa/);
    expect(await avisosDe(r.entregaId)).toHaveLength(0);
    e = await erroDe(entregue(motoboy, r.entregaId, errado(certo)));
    expect(e.codigo).toBe("bloqueado");
    expect(e.message).toMatch(/Código travado/);
    // O aviso (E05): um, urgente, para o caixa e o supervisor.
    const avisos = await avisosDe(r.entregaId);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({ para_cargos: ["caixa", "supervisor"], prioridade: "urgente" });
    expect(avisos[0]!.texto).toMatch(/3 códigos errados seguidos/);
    expect(avisos[0]!.texto).not.toContain(certo);
    // Chega ao caixa (com o botão para Motoboys) e ao supervisor no turno (que vê o pedido no Histórico); não ao motoboy.
    const cartao = async (quem: Ator) => (await centralDeAlertas(db, quem)).cartoes.find((x) => x.tipo === "entrega.codigo_travado" && x.texto.includes(motoboy.nome));
    expect((await cartao(caixa))?.acao).toEqual({ texto: "Liberar", caminho: "/caixa/motoboys" });
    expect((await cartao(supervisor))?.acao).toEqual({ texto: "Ver", caminho: "/historico" });
    expect(await cartao(motoboy)).toBeUndefined();
    // Travado: nem o código certo entra, e a tentativa não é gravada (nem conta).
    e = await erroDe(entregue(motoboy, r.entregaId, certo));
    expect(e.codigo).toBe("bloqueado");
    expect((await tentativas(r.entregaId)).map((x) => x.acertou)).toEqual([false, false, false]);
    expect(await eventos(r.entregaId)).toEqual(["aceita", "saiu"]);
    expect(await confirmacaoDoMotoboy(motoboy, r.entregaId)).toEqual({ situacao: "travado", restam: 0 });
    expect(await confirmacaoNoCaixa(r.pedidoId)).toEqual({ situacao: "travado", restam: 0 });
    // O motoboy pode marcar Não entregue (o pedido volta para o caixa); aqui o caixa libera (próximo teste faz o resto).
    await liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "nova_chance", motivo: "Liguei para a cliente: ela leu o código ao contrário" });
    expect(await confirmacaoDoMotoboy(motoboy, r.entregaId)).toEqual({ situacao: "pedir", restam: 3 });
    await entregue(motoboy, r.entregaId, certo);
    expect(await fim(r.pedidoId)).toBe("fechado");
    expect(await avisosDe(r.entregaId)).toHaveLength(1);
  });

  it("o caixa libera: mais 3 tentativas só travado; sem o código com o cliente confirmando por telefone; sempre com motivo, quem e quando; repetir não grava de novo", async () => {
    const r = await naRua();
    const certo = await codigoNaPagina(r.segredo);
    // Sem trava: "mais 3 tentativas" é recusado (no domínio e no banco).
    expect((await erroDe(liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "nova_chance", motivo: "Cliente ligou" }))).message).toMatch(/não está travado/);
    await expect(sql`INSERT INTO entrega_codigo_liberacao (entrega_id, tipo, motivo, por) VALUES (${r.entregaId}, 'nova_chance', 'Direto no banco', ${caixa.usuarioId})`.execute(db)).rejects.toThrow(/não está travado/);
    for (let i = 0; i < 3; i++) await erroDe(entregue(motoboy, r.entregaId, errado(certo)));
    // Motivo obrigatório (de 3 a 200 letras, sem caractere de controle); campo a mais recusado.
    for (const ruim of [{}, { motivo: "" }, { motivo: "ok" }, { motivo: "x".repeat(201) }, { motivo: "linha\nnova" }, { motivo: "Cliente ligou", extra: 1 }])
      expect((await erroDe(liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "nova_chance", ...ruim }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "outra", motivo: "Cliente ligou" }))).codigo).toBe("dados_invalidos");
    // Dois toques do caixa ao mesmo tempo: uma liberação.
    await Promise.all([
      liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "nova_chance", motivo: "Liguei: a cliente achou o código" }),
      liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "nova_chance", motivo: "Liguei: a cliente achou o código" }),
    ]);
    const lib = (await sql<{ tipo: string; motivo: string; por: number; em: Date }>`SELECT tipo, motivo, por, em FROM entrega_codigo_liberacao WHERE entrega_id = ${r.entregaId}`.execute(db)).rows;
    expect(lib).toHaveLength(1);
    expect(lib[0]).toMatchObject({ tipo: "nova_chance", motivo: "Liguei: a cliente achou o código", por: caixa.usuarioId });
    expect(lib[0]!.em).toBeInstanceOf(Date);
    // Sem o código: a cliente está sem o celular e confirmou por telefone; o motoboy toca Entregue sem o código.
    await liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "sem_codigo", motivo: "Liguei: a cliente está sem o celular, a filha recebe" });
    await liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "sem_codigo", motivo: "Outro toque" });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM entrega_codigo_liberacao WHERE entrega_id = ${r.entregaId} AND tipo = 'sem_codigo'`.execute(db)).rows[0]!.n).toBe(1);
    expect(await confirmacaoDoMotoboy(motoboy, r.entregaId)).toEqual({ situacao: "sem_codigo", restam: 3 });
    expect(await confirmacaoNoCaixa(r.pedidoId)).toEqual({ situacao: "sem_codigo", restam: 3 });
    expect(await entregue(motoboy, r.entregaId, undefined)).toEqual({ entregaId: r.entregaId, situacao: "entregue" });
    expect(await fim(r.pedidoId)).toBe("fechado");
    // O Entregue continua do motoboy; depois do fim, nada se libera.
    expect((await sql<{ por: number }>`SELECT por FROM entrega_evento WHERE entrega_id = ${r.entregaId} AND tipo = 'entregue'`.execute(db)).rows[0]!.por).toBe(motoboy.usuarioId);
    expect((await erroDe(liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "sem_codigo", motivo: "Depois do fim" }))).message).toMatch(/já terminou/);
    // Antes do Saí também não (o código nasce no Saí).
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(app, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    const antesDoSai = (await sql<{ id: number }>`SELECT id FROM entrega WHERE saida_id = ${saidaId}`.execute(db)).rows[0]!.id;
    expect((await erroDe(liberarCodigo(app, caixa, { entregaId: antesDoSai, tipo: "sem_codigo", motivo: "Antes do Saí" }))).message).toMatch(/ainda não saiu/);
    await aceitarSaida(app, motoboy, { saidaId });
    await sairComASaida(app, motoboy, { saidaId });
    await entregue(motoboy, antesDoSai, await codigoNaPagina(p.segredo));
  });

  it("quem libera: o caixa, a gerência e o programador; nunca o motoboy (nem o da entrega), o atendente, o supervisor ou a cozinha", async () => {
    const r = await naRua();
    for (const cargo of ["motoboy", "atendente", "supervisor", "cozinheira", "financeiro", "contador"]) {
      const quem = cargo === "motoboy" ? motoboy : await pessoa(cargo);
      const e = await erroDe(liberarCodigo(app, quem, { entregaId: r.entregaId, tipo: "sem_codigo", motivo: "Tentativa indevida" }));
      expect(e.codigo, cargo).toBe("sem_permissao");
    }
    expect((await sql`SELECT 1 FROM entrega_codigo_liberacao WHERE entrega_id = ${r.entregaId}`.execute(db)).rows).toHaveLength(0);
    // A recusa fica na auditoria.
    const recusas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'entregas.liberar_codigo' AND resultado = 'recusado' AND usuario_id = ${motoboy.usuarioId}`.execute(db);
    expect(recusas.rows[0]!.n).toBeGreaterThan(0);
    // De outra unidade (ou entrega inexistente): "não encontrada".
    expect((await erroDe(liberarCodigo(app, caixa, { entregaId: 2_000_000_000, tipo: "sem_codigo", motivo: "Não existe" }))).codigo).toBe("nao_encontrado");
    // A gerência libera.
    const gerenteDaLoja = await atorDoCargo(db, "gerente");
    await liberarCodigo(app, gerenteDaLoja, { entregaId: r.entregaId, tipo: "sem_codigo", motivo: "Gerente falou com o cliente" });
    await entregue(motoboy, r.entregaId, undefined);
    expect(await fim(r.pedidoId)).toBe("fechado");
  });
});

describe("quem está com a entrega não libera o próprio código (revisão do PR 403)", () => {
  it("a pessoa com os cargos Motoboy e Caixa troca para Caixa e tenta liberar a própria entrega: recusado no domínio e no banco, com auditoria; outro caixa libera", async () => {
    const adm = await atorDoCargo(db, "administrador");
    const login = `e29c.motoboy.caixa.${++n}.${s}`;
    const criado = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA_DE_TESTE, cargo: "motoboy", unidadeId });
    await darCargo(db, adm, criado.id, { cargo: "caixa", unidadeId });
    let duplo = (await entrar(db, { login, senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
    expect([...duplo.cargos].sort()).toEqual(["caixa", "motoboy"]);
    duplo = await trocarCargoAtivo(db, duplo, { cargo: "motoboy" });
    const r = await naRua(duplo);
    const certo = await codigoNaPagina(r.segredo);
    for (let i = 0; i < 3; i++) await erroDe(entregue(duplo, r.entregaId, errado(certo)));
    // Com o cargo de Caixa ativo: nem "sem o código", nem "mais 3 tentativas".
    const comoCaixa = await trocarCargoAtivo(db, duplo, { cargo: "caixa" });
    for (const tipo of ["sem_codigo", "nova_chance"] as const) {
      const e = await erroDe(liberarCodigo(app, comoCaixa, { entregaId: r.entregaId, tipo, motivo: "Eu mesmo liberando" }));
      expect(e.codigo, tipo).toBe("sem_permissao");
      expect(e.message).toBe(PROPRIA_ENTREGA);
    }
    const recusas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'entregas.liberar_codigo' AND resultado = 'recusado'
      AND usuario_id = ${duplo.usuarioId} AND detalhes->>'motivo' = 'propria_entrega'`.execute(db);
    expect(recusas.rows[0]!.n).toBe(2);
    // Direto no banco (sem o domínio), o gatilho recusa também.
    await expect(sql`INSERT INTO entrega_codigo_liberacao (entrega_id, tipo, motivo, por) VALUES (${r.entregaId}, 'sem_codigo', 'Direto no banco', ${duplo.usuarioId})`.execute(app)).rejects.toThrow(/não pode liberar o próprio código/);
    expect((await sql`SELECT 1 FROM entrega_codigo_liberacao WHERE entrega_id = ${r.entregaId}`.execute(db)).rows).toHaveLength(0);
    // De volta a Motoboy: sem a liberação, o Entregue sem código continua recusado.
    const deVolta = await trocarCargoAtivo(db, comoCaixa, { cargo: "motoboy" });
    expect((await erroDe(entregue(deVolta, r.entregaId, undefined))).codigo).toBe("dados_invalidos");
    expect(await eventos(r.entregaId)).toEqual(["aceita", "saiu"]);
    // Outra pessoa do caixa libera; aí ele entrega.
    await liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "sem_codigo", motivo: "Liguei: o cliente confirmou" });
    await entregue(deVolta, r.entregaId, undefined);
    expect(await fim(r.pedidoId)).toBe("fechado");
  });
});

describe("toque repetido, sem sinal e ao mesmo tempo", () => {
  it("o mesmo toque reenviado (sem sinal, resposta perdida) conta uma vez: o errado devolve o mesmo erro; o certo, o mesmo Entregue", async () => {
    const r = await naRua();
    const certo = await codigoNaPagina(r.segredo);
    const toqueErrado = randomUUID();
    for (let i = 0; i < 4; i++) {
      const e = await erroDe(entregue(motoboy, r.entregaId, errado(certo), toqueErrado));
      expect(e.message).toMatch(/Restam 2 tentativas/);
    }
    expect(await tentativas(r.entregaId)).toHaveLength(1);
    const toqueCerto = randomUUID();
    await entregue(motoboy, r.entregaId, certo, toqueCerto);
    await entregue(motoboy, r.entregaId, certo, toqueCerto);
    // Até com outro código no reenvio do toque certo: a resposta é a do toque gravado.
    expect(await entregue(motoboy, r.entregaId, errado(certo), toqueCerto)).toEqual({ entregaId: r.entregaId, situacao: "entregue" });
    expect((await tentativas(r.entregaId)).map((x) => x.acertou)).toEqual([false, true]);
    expect(await eventos(r.entregaId)).toEqual(["aceita", "saiu", "entregue"]);
    const fechou = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(r.pedidoId)} AND detalhes->>'operacao' = 'pedido_fechado'`.execute(db);
    expect(fechou.rows[0]!.n).toBe(1);
    // O toque errado reenviado depois do fim: a mesma resposta (o toque era errado); nada muda.
    expect((await erroDe(entregue(motoboy, r.entregaId, errado(certo), toqueErrado))).codigo).toBe("conflito");
    // A chave de um toque de outra entrega: recusada, sem gravar.
    const outra = await naRua();
    expect((await erroDe(entregue(motoboy, outra.entregaId, await codigoNaPagina(outra.segredo), toqueCerto))).codigo).toBe("conflito");
    expect(await tentativas(outra.entregaId)).toHaveLength(0);
    await entregue(motoboy, outra.entregaId, await codigoNaPagina(outra.segredo));
  });

  it("sem sinal: os toques guardados chegam depois, na ordem, com a hora do aparelho; hora fora do razoável fica nula", async () => {
    const r = await naRua();
    const certo = await codigoNaPagina(r.segredo);
    const saiu = (await sql<{ em: Date }>`SELECT em FROM entrega_evento WHERE entrega_id = ${r.entregaId} AND tipo = 'saiu'`.execute(db)).rows[0]!.em;
    // Na porta, sem sinal: o motoboy digitou errado e depois certo; o aparelho guarda os dois e envia ao reconectar.
    const t1 = new Date(Date.now() - 90_000).toISOString();
    const t2 = new Date(Date.now() - 60_000).toISOString();
    const fila = [
      { codigo: errado(certo), chave: randomUUID(), tocadoEm: t1 },
      { codigo: certo, chave: randomUUID(), tocadoEm: t2 },
    ];
    const respostas: string[] = [];
    for (const toque of fila) {
      try {
        respostas.push((await entregue(motoboy, r.entregaId, toque.codigo, toque.chave, toque.tocadoEm)).situacao);
      } catch (e) {
        respostas.push((e as ErroDeRegra).codigo);
      }
    }
    expect(respostas).toEqual(["conflito", "entregue"]);
    // A conexão caiu de novo e o aparelho reenvia tudo: nada muda.
    for (const toque of fila) await entregue(motoboy, r.entregaId, toque.codigo, toque.chave, toque.tocadoEm).catch(() => null);
    const t = await tentativas(r.entregaId);
    expect(t.map((x) => [x.acertou, x.tocado_em?.toISOString()])).toEqual([
      [false, t1],
      [true, t2],
    ]);
    expect(t[0]!.recebido_em.getTime()).toBeLessThan(t[1]!.recebido_em.getTime());
    expect(t.every((x) => x.recebido_em.getTime() >= saiu.getTime())).toBe(true);
    expect(await eventos(r.entregaId)).toEqual(["aceita", "saiu", "entregue"]);
    // Relógio do aparelho errado (um dia antes do Saí, ou no futuro): a tentativa vale, a hora fica nula.
    for (const tocadoEm of [new Date(Date.now() - 86_400_000).toISOString(), new Date(Date.now() + 3_600_000).toISOString()]) {
      const x = await naRua();
      await entregue(motoboy, x.entregaId, await codigoNaPagina(x.segredo), randomUUID(), tocadoEm);
      expect((await tentativas(x.entregaId))[0]!.tocado_em).toBeNull();
    }
    expect((await erroDe(entregue(motoboy, r.entregaId, certo, randomUUID(), "ontem"))).codigo).toBe("dados_invalidos");
  });

  it("dois Entregue ao mesmo tempo (dois aparelhos, toque duplo): um só grava; dois errados com 2 erros: um trava, o outro não conta; um aviso", async () => {
    const r = await naRua();
    const certo = await codigoNaPagina(r.segredo);
    const [a, b] = await Promise.all([entregue(motoboy, r.entregaId, certo), entregue(motoboy, r.entregaId, certo)]);
    expect([a.situacao, b.situacao]).toEqual(["entregue", "entregue"]);
    expect(await eventos(r.entregaId)).toEqual(["aceita", "saiu", "entregue"]);
    expect((await tentativas(r.entregaId)).filter((x) => x.acertou)).toHaveLength(1);
    expect(await fim(r.pedidoId)).toBe("fechado");

    const x = await naRua();
    const certoX = await codigoNaPagina(x.segredo);
    await erroDe(entregue(motoboy, x.entregaId, errado(certoX)));
    await erroDe(entregue(motoboy, x.entregaId, errado(certoX)));
    const r2 = await Promise.allSettled([entregue(motoboy, x.entregaId, errado(certoX)), entregue(motoboy, x.entregaId, errado(certoX))]);
    expect(r2.every((y) => y.status === "rejected" && (y.reason as ErroDeRegra).codigo === "bloqueado")).toBe(true);
    expect((await erroDe(entregue(motoboy, x.entregaId, certoX))).codigo).toBe("bloqueado");
    expect((await tentativas(x.entregaId)).map((y) => y.acertou)).toEqual([false, false, false]);
    expect(await avisosDe(x.entregaId)).toHaveLength(1);
    await liberarCodigo(app, caixa, { entregaId: x.entregaId, tipo: "sem_codigo", motivo: "Cliente confirmou por telefone" });
    await entregue(motoboy, x.entregaId, undefined);
  });

  it("corridas sem impasse (uma ordem só: pedido antes da entrega): Entregue × liberação do caixa, Entregue × mais 3 tentativas, reenvio em lote", { timeout: 120_000 }, async () => {
    /** Toda recusa é uma regra (nunca um impasse 40P01 nem outro erro do banco). */
    const soRegras = (r: PromiseSettledResult<unknown>[]) => {
      for (const x of r)
        if (x.status === "rejected") {
          expect(x.reason, String((x.reason as { code?: string }).code ?? (x.reason as Error).message)).toBeInstanceOf(ErroDeRegra);
          // O impasse (40P01) também vira "conflito", com a mensagem própria: aqui não pode aparecer nenhum.
          expect((x.reason as Error).message).not.toMatch(/mudou agora mesmo/);
        }
    };
    for (let rodada = 0; rodada < 6; rodada++) {
      // Entregue com o código certo × "entregar sem o código" do caixa: o Entregue vale uma vez, o pedido fecha.
      const a = await naRua();
      const certo = await codigoNaPagina(a.segredo);
      const r1 = await Promise.allSettled([entregue(motoboy, a.entregaId, certo), liberarCodigo(app, caixa, { entregaId: a.entregaId, tipo: "sem_codigo", motivo: "Cliente ligou na hora" })]);
      soRegras(r1);
      expect(r1[0]!.status, `rodada ${rodada}`).toBe("fulfilled");
      expect((await eventos(a.entregaId)).filter((x) => x === "entregue")).toHaveLength(1);
      expect(await fim(a.pedidoId)).toBe("fechado");
      // Travado: o código certo × "mais 3 tentativas": ou trava (antes da liberação) ou entrega (depois); nunca impasse.
      const b = await naRua();
      const certoB = await codigoNaPagina(b.segredo);
      for (let i = 0; i < 3; i++) await erroDe(entregue(motoboy, b.entregaId, errado(certoB)));
      const r2 = await Promise.allSettled([entregue(motoboy, b.entregaId, certoB), liberarCodigo(app, caixa, { entregaId: b.entregaId, tipo: "nova_chance", motivo: "Cliente achou o código" })]);
      soRegras(r2);
      if (r2[0]!.status === "rejected") {
        expect((r2[0]!.reason as ErroDeRegra).codigo).toBe("bloqueado");
        await entregue(motoboy, b.entregaId, certoB);
      }
      expect(await fim(b.pedidoId)).toBe("fechado");
    }
    // Reenvio em lote (o celular volta a ter sinal com a fila e reenvia duas vezes, ao mesmo tempo): duas entregas da mesma
    // saída, cada toque com a sua chave; cada chave conta uma vez; nenhum impasse.
    const p1 = await pedidoNoCaixa();
    const p2 = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(app, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p1.pedidoId, p2.pedidoId] });
    await aceitarSaida(app, motoboy, { saidaId });
    await sairComASaida(app, motoboy, { saidaId });
    const ids = (await sql<{ id: number; pedido_id: number }>`SELECT id, pedido_id FROM entrega WHERE saida_id = ${saidaId} ORDER BY ordem`.execute(db)).rows;
    const [c1, c2] = [await codigoNaPagina(p1.segredo), await codigoNaPagina(p2.segredo)];
    const lote = [
      { entregaId: ids[0]!.id, codigo: errado(c1), chave: randomUUID() },
      { entregaId: ids[1]!.id, codigo: c2, chave: randomUUID() },
      { entregaId: ids[0]!.id, codigo: c1, chave: randomUUID() },
    ];
    const r3 = await Promise.allSettled([...lote, ...lote].map((t) => entregue(motoboy, t.entregaId, t.codigo, t.chave)));
    soRegras(r3);
    // A 1ª entrega: o certo entrou (o errado conta se chegou antes; depois do Entregue, não grava nada); cada chave, uma vez.
    const t0 = (await tentativas(ids[0]!.id)).map((x) => x.acertou);
    expect(t0.filter(Boolean)).toHaveLength(1);
    expect(t0.length).toBeLessThanOrEqual(2);
    expect(await tentativas(ids[1]!.id)).toHaveLength(1);
    expect([await fim(p1.pedidoId), await fim(p2.pedidoId)]).toEqual(["fechado", "fechado"]);
  });

  it("outro motoboy não toca o código da entrega de outro; o Entregue sem código e sem liberação é recusado", async () => {
    const r = await naRua();
    const certo = await codigoNaPagina(r.segredo);
    expect((await erroDe(entregue(motoboy2, r.entregaId, certo))).codigo).toBe("nao_encontrado");
    expect((await erroDe(entregue(motoboy, r.entregaId, undefined))).message).toMatch(/Digite os 4 números/);
    for (const ruim of ["123", "12345", "abcd", " 1234", 1234])
      expect((await erroDe(passoNaEntrega(app, motoboy, { entregaId: r.entregaId, passo: "entregue", codigo: ruim, chave: randomUUID() }))).codigo).toBe("dados_invalidos");
    // Sem a chave do toque, e o código fora do Entregue: recusados.
    expect((await erroDe(passoNaEntrega(app, motoboy, { entregaId: r.entregaId, passo: "entregue", codigo: certo }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(passoNaEntrega(app, motoboy, { entregaId: r.entregaId, passo: "cheguei", codigo: certo }))).codigo).toBe("dados_invalidos");
    expect(await tentativas(r.entregaId)).toHaveLength(0);
    await entregue(motoboy, r.entregaId, certo);
  });
});

describe("o banco confere sozinho e cada papel lê só o necessário (migração 0104)", () => {
  it("a tentativa só pela função; a função confere o motoboy, a trava e a chave; o Entregue direto sem código é recusado; nada muda nem se apaga", async () => {
    const r = await naRua();
    const certo = await codigoNaPagina(r.segredo);
    const sal = (await sql<{ sal: Buffer }>`SELECT sal FROM entrega_codigo WHERE entrega_id = ${r.entregaId}`.execute(db)).rows[0]!.sal;
    const resumo = (c: string) => resumoDoCodigo(chaveDaEntrega()!, r.entregaId, sal, c);
    // A gestão não grava tentativa direto (nem "acertou"), não muda nem apaga; também não grava o Entregue sem o código.
    await expect(sql`INSERT INTO entrega_codigo_tentativa (entrega_id, chave, acertou, por) VALUES (${r.entregaId}, ${randomUUID()}::uuid, true, ${motoboy.usuarioId})`.execute(app)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO entrega_evento (entrega_id, tipo, por) VALUES (${r.entregaId}, 'entregue', ${motoboy.usuarioId})`.execute(app)).rejects.toThrow(/sem o código/);
    const tentar = (quem: number, c: Buffer | null, chave = randomUUID()) =>
      sql<{ acertou: boolean; erros_seguidos: number; repetida: boolean }>`SELECT * FROM entrega_codigo_tentar(${r.entregaId}, ${c}, ${chave}::uuid, ${quem}, NULL)`.execute(app);
    await expect(tentar(motoboy2.usuarioId, resumo(certo))).rejects.toThrow(/só o motoboy da saída/);
    await expect(tentar(caixa.usuarioId, resumo(certo))).rejects.toThrow(/só o motoboy da saída/);
    const chave = randomUUID();
    expect((await tentar(motoboy.usuarioId, resumo(errado(certo)), chave)).rows[0]).toEqual({ acertou: false, erros_seguidos: 1, repetida: false });
    expect((await tentar(motoboy.usuarioId, resumo(certo), chave)).rows[0]).toEqual({ acertou: false, erros_seguidos: 1, repetida: true });
    await tentar(motoboy.usuarioId, null);
    expect((await tentar(motoboy.usuarioId, resumo(errado(certo)))).rows[0]!.erros_seguidos).toBe(3);
    await expect(tentar(motoboy.usuarioId, resumo(certo))).rejects.toThrow(/código travado/);
    // O código nasce só no Saí, uma vez.
    await expect(sql`INSERT INTO entrega_codigo (entrega_id, sal, resumo) VALUES (${r.entregaId}, ${sal}, ${resumo(certo)})`.execute(app)).rejects.toThrow(/entrega_codigo_pkey|duplicate|duplicad/);
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(app, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    const semSair = (await sql<{ id: number }>`SELECT id FROM entrega WHERE saida_id = ${saidaId}`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO entrega_codigo (entrega_id, sal, resumo) VALUES (${semSair}, ${sal}, ${resumo(certo)})`.execute(app)).rejects.toThrow(/nasce no Saí/);
    await liberarCodigo(app, caixa, { entregaId: r.entregaId, tipo: "sem_codigo", motivo: "Fecha o teste" });
    // Nada muda nem se apaga (RC-17), nem pelo dono do banco (as três tabelas têm linhas desta entrega).
    for (const [t, coluna] of [["entrega_codigo", "criado_em"], ["entrega_codigo_tentativa", "recebido_em"], ["entrega_codigo_liberacao", "em"]] as const) {
      await expect(sql`UPDATE ${sql.table(t)} SET ${sql.ref(coluna)} = ${sql.ref(coluna)}`.execute(db)).rejects.toThrow(/RC-17/);
      await expect(sql`DELETE FROM ${sql.table(t)}`.execute(db)).rejects.toThrow(/RC-17/);
      await expect(sql`TRUNCATE ${sql.table(t)} CASCADE`.execute(db)).rejects.toThrow(/RC-17/);
    }
    await entregue(motoboy, r.entregaId, undefined);
    await aceitarSaida(app, motoboy, { saidaId });
    await sairComASaida(app, motoboy, { saidaId });
    await entregue(motoboy, semSair, await codigoNaPagina(p.segredo));
  });

  it("papéis: a gestão lê o sal, nunca o resumo; o worker não lê nada nem executa a tentativa; a loja lê só o sal (nem tentativas, nem liberações, nem a função)", async () => {
    await expect(sql`SELECT entrega_id, sal, criado_em FROM entrega_codigo LIMIT 1`.execute(app)).resolves.toBeTruthy();
    await expect(sql`SELECT resumo FROM entrega_codigo LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM entrega_codigo LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT count(*) FROM entrega_codigo_tentativa, entrega_codigo_liberacao`.execute(app)).resolves.toBeTruthy();
    await expect(sql`UPDATE entrega_codigo_liberacao SET motivo = motivo WHERE false`.execute(app)).rejects.toThrow(negado);
    for (const t of ["entrega_codigo", "entrega_codigo_tentativa", "entrega_codigo_liberacao"])
      await expect(sql`SELECT count(*) FROM ${sql.table(t)}`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM entrega_codigo_tentar(1, NULL, ${randomUUID()}::uuid, 1, NULL)`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT entrega_id, sal FROM entrega_codigo LIMIT 1`.execute(loja)).resolves.toBeTruthy();
    await expect(sql`SELECT resumo FROM entrega_codigo LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT count(*) FROM entrega_codigo_tentativa`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT count(*) FROM entrega_codigo_liberacao`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM entrega_codigo_tentar(1, NULL, ${randomUUID()}::uuid, 1, NULL)`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO entrega_codigo_liberacao (entrega_id, tipo, motivo, por) SELECT 1, 'sem_codigo', 'loja', 1 WHERE false`.execute(loja)).rejects.toThrow(negado);
  });
});

describe("a chave das entregas (o cofre)", () => {
  it("o código: 4 números, sempre o mesmo para o mesmo sal, outro com outro sal; o resumo muda com o código; a chave tem 32 bytes", () => {
    const k = chaveDaEntrega()!;
    const sal = Buffer.alloc(16, 3);
    const c = codigoDaEntrega(k, 10, sal);
    expect(c).toMatch(/^\d{4}$/);
    expect(codigoDaEntrega(k, 10, sal)).toBe(c);
    const outros = new Set(Array.from({ length: 50 }, (_, i) => codigoDaEntrega(k, 10, Buffer.alloc(16, i + 10))));
    expect(outros.size).toBeGreaterThan(40);
    expect(codigoDaEntrega(Buffer.alloc(32, 1), 10, sal)).not.toBe(codigoDaEntrega(Buffer.alloc(32, 2), 10, sal));
    expect(resumoDoCodigo(k, 10, sal, c).equals(resumoDoCodigo(k, 10, sal, errado(c)))).toBe(false);
    expect(resumoDoCodigo(k, 10, sal, c).equals(resumoDoCodigo(k, 11, sal, c))).toBe(false);
    expect(chaveDaEntrega({ ERP_CHAVE_ENTREGA: Buffer.alloc(32, 1).toString("base64"), NODE_ENV: "production" })).toEqual(Buffer.alloc(32, 1));
    expect(chaveDaEntrega({ ERP_CHAVE_ENTREGA: Buffer.alloc(16, 1).toString("base64"), NODE_ENV: "test" })).toBeNull();
    // Sem a chave: a de mentira só no teste e no desenvolvimento; na homologação, no treino e na produção, nada.
    expect(chaveDaEntrega({ NODE_ENV: "test" })).not.toBeNull();
    expect(chaveDaEntrega({ ERP_AMBIENTE: "desenvolvimento" })).not.toBeNull();
    for (const env of [{ NODE_ENV: "production" }, { NODE_ENV: "test", ERP_AMBIENTE: "homologacao" }, { ERP_AMBIENTE: "treino" }, { ERP_AMBIENTE: "producao", NODE_ENV: "test" }])
      expect(chaveDaEntrega(env)).toBeNull();
  });

  it("sem a chave no servidor: o Saí funciona, a entrega sai sem código, a página não mostra código e só a liberação do caixa entrega", async () => {
    const p = await pedidoNoCaixa();
    const { saidaId } = await montarSaida(app, caixa, { motoboyId: motoboy.usuarioId, pedidoIds: [p.pedidoId] });
    await aceitarSaida(app, motoboy, { saidaId });
    const antes = process.env.ERP_AMBIENTE;
    process.env.ERP_AMBIENTE = "homologacao";
    try {
      await sairComASaida(app, motoboy, { saidaId });
    } finally {
      if (antes === undefined) delete process.env.ERP_AMBIENTE;
      else process.env.ERP_AMBIENTE = antes;
    }
    const entregaId = (await sql<{ id: number }>`SELECT id FROM entrega WHERE saida_id = ${saidaId}`.execute(db)).rows[0]!.id;
    expect((await sql`SELECT 1 FROM entrega_codigo WHERE entrega_id = ${entregaId}`.execute(db)).rows).toHaveLength(0);
    const a = await pagina(p.segredo);
    expect(a.etapa).toBe("saiu_para_entrega");
    expect(a.codigoDeEntrega).toBeNull();
    expect(await confirmacaoDoMotoboy(motoboy, entregaId)).toEqual({ situacao: "indisponivel", restam: 3 });
    expect((await erroDe(entregue(motoboy, entregaId, "1234"))).message).toMatch(/saiu sem código/);
    expect((await erroDe(liberarCodigo(app, caixa, { entregaId, tipo: "nova_chance", motivo: "Mais tentativas" }))).message).toMatch(/saiu sem código/);
    await liberarCodigo(app, caixa, { entregaId, tipo: "sem_codigo", motivo: "Liguei: o cliente recebeu" });
    await entregue(motoboy, entregaId, undefined);
    expect(await fim(p.pedidoId)).toBe("fechado");
  });
});
