/**
 * O cartão na tela do totem (Totem T5-2c; decisão 0066, H297 a H304): a fonte REAL contra as rotas de verdade, o papel `erp_totem` e
 * o PostgreSQL, com a maquininha SIMULADA (a mesma da T5-2a). Confere que o cartão passa pela mesma porta do Pagar e pelo mesmo
 * total visto do Pix; que só o provedor confirma (a tela nunca; "conferir" nunca libera); que o cartão na maquininha bloqueia o Pix
 * e outra cobrança; que o reinício com o armazenamento apagado retoma o cartão pelas rotas DELE (nunca pelas do Pix); e que o
 * "Pagar" sem resposta é cancelado perguntando à maquininha. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  conferirCartoesDoTotem,
  ligarMaquininhaAoTotem,
  processarDevolucoesOnline,
  ProvedorCartaoPresencialSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tratarAvisoCartaoPresencial,
  type Ator,
  type ProvedorCartaoPresencial,
  type ProvedorPix,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import { ConferindoOCartao, criarFonteDoServidor, ErroDoServidor } from "../fonte/servidor";
import { CARTAO_EM_ANDAMENTO, CartaoEmAndamento, CartaoSemConfirmacao, FimDaCobrancaDeAntes, type Gaveta } from "../fonte/retomada";
import type { PedidoDoTotem } from "../fonte/tipos";
import { conferirSemCredencialDoCartao, provedorDoCartaoNoTotem, usarCartao } from "../servidor/cartao";
import * as api from "../servidor/rotas";
import * as rotasDoCartao from "../servidor/rotas-cartao";
import { ultimaCobranca, usarBancoDaUltima } from "../servidor/rotas-ultima-cobranca";

let db: Banco;
let totemDb: Banco;
let app: Banco;
let worker: Banco;
let gerente: Ator;
let prato: number;
let carne: number;
let cookie: string;
let totemId: number;
let fonte: ReturnType<typeof criarFonteDoServidor>;
/** A maquininha do lado do teste (aprovar, recusar, chegar ao terminal). */
let maquininha: ProvedorCartaoPresencialSimulado;
/** Sem provedor do cartão no servidor (o cartão não aparece). */
let semProvedor = false;
let aparelho: Map<string, string>;
const gaveta: Gaveta = { getItem: (k) => aparelho.get(k) ?? null, setItem: (k, v) => void aparelho.set(k, v), removeItem: (k) => void aparelho.delete(k) };
/** O relógio do aparelho (os testes do B4 adiantam). */
let relogio = 0;
const reiniciar = () => (fonte = criarFonteDoServidor({ buscar, gaveta, agora: () => Date.now() + relogio }));
const sufixo = randomUUID().slice(0, 6);
const ambiente = { ...process.env };
const BASE = "http://totem.local";
let rede: "boa" | "o pagar se perde" | "o pagar atrasa" | "o proxy responde 504" = "boa";
/** B4: segura o "Pagar com cartão" ANTES de chegar ao servidor, até soltar. */
let segurarAntes: Promise<void> | null = null;
/** B4: o "Pagar com cartão" que a rede atrasou: a tela já desistiu dele (sem resposta), mas ele ainda chega ao servidor. */
let atrasado: (() => Promise<Response>) | null = null;
/** A maquininha que não deixa cancelar (a pessoa pagando nela) e a que não reconhece mais a cobrança (B2). */
let maquininhaSegura = false;
let maquininhaEsquece = false;
/** Cada caminho que a fonte pediu (para conferir que o cartão nunca passa pelas rotas do Pix). */
let caminhos: string[] = [];
/** L14: segura a PRÓXIMA pergunta da última cobrança (só uma) antes de chegar ao servidor; `chegou` avisa que ela está segurada. */
let segurarUmaUltima: { chegou: () => void; solta: Promise<void> } | null = null;

const buscar: typeof fetch = async (caminho, o) => {
  const req = new Request(`${BASE}${String(caminho)}`, {
    method: o?.method,
    body: o?.body,
    headers: { ...(o?.headers as Record<string, string>), host: "totem.local", origin: BASE, cookie, "x-forwarded-for": "10.77.0.2" },
  });
  const limpo = String(caminho).split("?")[0]!;
  caminhos.push(limpo);
  const [, rota, id, acao] = /^\/api\/totem\/(\w+)(?:\/(\w+))?(?:\/(\w+))?$/.exec(limpo)!;
  if (rota === "ultima" && segurarUmaUltima) {
    const s = segurarUmaUltima;
    segurarUmaUltima = null;
    s.chegou();
    await s.solta;
  }
  if (rota === "cartao" && id === "pagar") {
    if (segurarAntes) await segurarAntes;
    if (rede === "o pagar atrasa") {
      atrasado = () => rotasDoCartao.pagarComCartao(req);
      throw new TypeError("Failed to fetch");
    }
    // L11: o proxy desiste e responde 504, mas o pedido ainda está a caminho do servidor.
    if (rede === "o proxy responde 504") {
      atrasado = () => rotasDoCartao.pagarComCartao(req);
      return new Response(JSON.stringify({ erro: "interno", mensagem: "Algo deu errado. Chame o atendente, por favor." }), { status: 504, headers: { "content-type": "application/json" } });
    }
  }
  const r = await (rota === "cartao"
    ? id === "pagar"
      ? rotasDoCartao.pagarComCartao(req)
      : acao === "cancelar"
        ? rotasDoCartao.cancelarCartao(req, id!)
        : rotasDoCartao.situacaoDoCartao(req, id!)
    : rota === "pagar"
      ? api.pagar(req)
      : rota === "pagamento" && id === "procurar"
        ? api.procurar(req)
        : rota === "pagamento" && acao === "cancelar"
          ? api.cancelar(req, id!)
          : rota === "pagamento"
            ? api.pagamento(req, id!)
            : rota === "revisar"
              ? api.revisar(req)
              : rota === "ultima"
                ? ultimaCobranca(req)
                : api.cardapio(req));
  if (rede === "o pagar se perde" && (rota === "pagar" || (rota === "cartao" && id === "pagar"))) throw new TypeError("Failed to fetch");
  return r;
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  totemDb = await bancoDoTotem(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  api.usarBanco(() => totemDb);
  usarBancoDaUltima(() => totemDb);
  rotasDoCartao.usarBancoDoCartao(() => totemDb);
  api.usarPix((b) => new ProvedorPixSimulado(b) as ProvedorPix);
  usarCartao((b) => {
    if (semProvedor) return null;
    const p = new ProvedorCartaoPresencialSimulado(b) as ProvedorCartaoPresencial;
    if (!maquininhaSegura && !maquininhaEsquece) return p;
    return {
      nome: p.nome,
      simulacao: true,
      iniciarCobranca: (e) => p.iniciarCobranca(e),
      consultarCobranca: (r) => (maquininhaEsquece ? Promise.resolve(null) : p.consultarCobranca(r)),
      cancelarCobranca: (r) => (maquininhaSegura ? Promise.resolve() : p.cancelarCobranca(r)),
      conferirAviso: (a) => p.conferirAviso(a),
      devolver: (e) => p.devolver(e),
      consultarDevolucao: (c) => p.consultarDevolucao(c),
    } as ProvedorCartaoPresencial;
  });
  maquininha = new ProvedorCartaoPresencialSimulado(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Fonte cartão ${sufixo}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fonte cartão ${sufixo}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, gerente, { nome: `Carne fonte cartão ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "500", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: `Prato fonte cartão ${sufixo}`, categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 2900, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  process.env.CONFIAR_PROXY = "1";
});
let n = 0;
beforeEach(async () => {
  rede = "boa";
  relogio = 0;
  segurarAntes = null;
  atrasado = null;
  segurarUmaUltima = null;
  maquininhaSegura = false;
  maquininhaEsquece = false;
  semProvedor = false;
  caminhos = [];
  rotasDoCartao.usarBancoDoCartao(() => totemDb);
  api.usarBanco(() => totemDb);
  usarBancoDaUltima(() => totemDb);
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem cartão ${randomUUID().slice(0, 8)}` });
  const r = await api.parear(
    new Request(`${BASE}/api/totem/parear`, { method: "POST", body: JSON.stringify({ codigo: c.codigo }), headers: { host: "totem.local", origin: BASE, "x-forwarded-for": "10.77.0.2" } }),
  );
  cookie = r.headers.get("set-cookie")!.split(";")[0]!;
  totemId = c.totemId;
  // Uma maquininha por teste, ligada pela gestão (o formato do Mercado Pago Point, H291).
  await ligarMaquininhaAoTotem(app, gerente, maquininha.nome, { totemId, terminal: `PAX_A910__SNF${sufixo.toUpperCase()}${++n}` });
  aparelho = new Map();
  reiniciar();
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  process.env = ambiente;
  await abrirSempre(db);
  await totemDb.destroy();
  await app.destroy();
  await worker.destroy();
  await db.destroy();
});

const novoPedido = (quantidade = 1): PedidoDoTotem => ({ modo: "aqui", nome: "", talheres: false, mesa: null, itens: [{ produtoId: prato, quantidade, opcoes: [], sem: [], observacao: "" }] });
const cobrancas = async () =>
  (
    await sql<{ id: number; estado: string; forma: string; txid: string | null }>`SELECT lp.id, lp.estado, lp.forma, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
      WHERE o.totem_id = ${totemId} ORDER BY lp.id`.execute(db)
  ).rows;
const txidDe = async (id: string) => (await cobrancas()).find((c) => c.id === Number(id))!.txid!;
const erroDe = async (p: Promise<unknown>) => p.then(() => null, (e) => e as Error);
/** A gestão recebe o aviso da maquininha (só acorda: a decisão é pela consulta ao provedor, H240). */
const avisar = async (aviso: Parameters<typeof tratarAvisoCartaoPresencial>[2]) => tratarAvisoCartaoPresencial(app, new ProvedorCartaoPresencialSimulado(app), aviso);
const baixas = async (cobrancaId: string) =>
  (
    await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada r JOIN loja_pedido o ON o.pedido_id = r.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE lp.id = ${Number(cobrancaId)} AND r.estado = 'enviada' AND r.movimento_id IS NOT NULL`.execute(db)
  ).rows[0]!.n;
const rotasDoPix = () => caminhos.filter((c) => /^\/api\/totem\/pagamento\/\d+/.test(c));

describe("o cartão no Pagar (H299)", () => {
  it("aparece só com a maquininha ligada a este totem E o provedor no servidor", async () => {
    expect((await fonte.situacao()).formasDePagar).toEqual(["pix", "cartao"]);
    semProvedor = true;
    reiniciar();
    expect((await fonte.situacao()).formasDePagar).toEqual(["pix"]);
    semProvedor = false;
    // Outro totem, sem maquininha.
    const c = await cadastrarTotem(db, gerente, { nome: `Totem sem maquininha ${randomUUID().slice(0, 8)}` });
    const r = await api.parear(new Request(`${BASE}/api/totem/parear`, { method: "POST", body: JSON.stringify({ codigo: c.codigo }), headers: { host: "totem.local", origin: BASE, "x-forwarded-for": "10.77.0.3" } }));
    cookie = r.headers.get("set-cookie")!.split(";")[0]!;
    reiniciar();
    expect((await fonte.situacao()).formasDePagar).toEqual(["pix"]);
  });
});

describe("pagar com cartão: só o provedor confirma", () => {
  it("o valor vai à maquininha; perguntar não libera; aprovado (pelo aviso, que só acorda), a senha; uma baixa só", async () => {
    const p = novoPedido();
    const c = await fonte.pagarComCartao(p, 2500);
    expect(c).toMatchObject({ forma: "cartao", valorCentavos: 2500 });
    fonte.mostrada(c, "aqui");
    expect(fonte.pendente()).toBe(true);
    for (let i = 0; i < 3; i++) expect(await fonte.situacaoDoCartao(c.id)).toEqual({ estado: "aguardando" });
    expect(await baixas(c.id)).toBe(0);
    const { aviso } = await maquininha.aprovar(await txidDe(c.id));
    await avisar(aviso);
    await avisar(aviso);
    expect(await fonte.situacaoDoCartao(c.id)).toMatchObject({ estado: "pago", senha: expect.any(String) });
    expect(await baixas(c.id)).toBe(1);
    // O toque duplo do mesmo pedido devolve a MESMA cobrança (a mesma chave), nunca outra.
    expect(rotasDoPix()).toEqual([]);
  });

  it("o total que a pessoa viu é o único que pode ser cobrado: outro total é recusado, sem nada gravado", async () => {
    const e = await erroDe(fonte.pagarComCartao(novoPedido(), 2400));
    expect(e).toBeInstanceOf(ErroDoServidor);
    expect((e as ErroDoServidor).status).toBe(409);
    expect(await cobrancas()).toEqual([]);
  });

  it("recusado: nada cobrado; tentar de novo gera outra cobrança (outra referência), não a recusada", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComCartao(p, 2500);
    fonte.mostrada(a, "aqui");
    await avisar((await maquininha.recusar(await txidDe(a.id))).aviso);
    expect(await fonte.situacaoDoCartao(a.id)).toEqual({ estado: "recusado" });
    expect(fonte.pendente()).toBe(false);
    const b = await fonte.pagarComCartao(p, 2500);
    expect(b.id).not.toBe(a.id);
    expect(await txidDe(b.id)).not.toBe(await txidDe(a.id));
  });

  it("'conferir' (o resultado ficou na tela da maquininha) nunca libera", async () => {
    const c = await fonte.pagarComCartao(novoPedido(), 2500);
    fonte.mostrada(c, "aqui");
    await avisar((await maquininha.deixarParaConferir(await txidDe(c.id))).aviso);
    expect(await fonte.situacaoDoCartao(c.id)).toEqual({ estado: "aguardando" });
    // Passou do prazo sem o provedor dizer: incerto, "sem confirmação", nunca a senha nem "nada foi cobrado".
    await conferirCartoesDoTotem(worker, new ProvedorCartaoPresencialSimulado(worker), { conferencia: { presoSegundos: -1, intervaloSegundos: -1, porVolta: 10_000, margemSegundos: -3600 } });
    expect(await fonte.situacaoDoCartao(c.id)).toEqual({ estado: "sem_confirmacao" });
    expect(await baixas(c.id)).toBe(0);
  });
});

describe("o cartão na maquininha bloqueia o Pix e outra cobrança (H298)", () => {
  it("Cancelar pergunta à maquininha: não valeu (a pessoa está pagando nela), o Pix não sai; a maquininha encerrou, o Pix sai", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    // A pessoa começou a pagar na maquininha: o cancelamento não vale.
    await maquininha.chegarAoTerminal(await txidDe(a.id));
    const e = await erroDe(fonte.cancelarCartao(a.id));
    expect(e).toMatchObject({ status: 409, message: expect.stringMatching(/não deu para cancelar/) });
    expect(await fonte.situacaoDoCartao(a.id)).toEqual({ estado: "aguardando" });
    expect(fonte.pendente()).toBe(true);
    // Outro pedido: nem Pix nem cartão (a porta bloqueia, sem cancelar o cartão), e nada novo gravado.
    expect(await erroDe(fonte.pagarComPix(novoPedido(2), 5000))).toBeInstanceOf(CartaoEmAndamento);
    expect(await erroDe(fonte.pagarComCartao(novoPedido(2), 5000))).toMatchObject({ message: CARTAO_EM_ANDAMENTO });
    expect((await cobrancas()).map((c) => c.estado)).toEqual(["aguardando"]);
    // A maquininha encerra sozinha (o tempo acabou): o Pix sai.
    await avisar((await maquininha.esgotarTempo(await txidDe(a.id))).aviso);
    expect(await fonte.situacaoDoCartao(a.id)).toEqual({ estado: "vencido" });
    const pix = await fonte.pagarComPix(novoPedido(2), 5000);
    expect((await cobrancas()).map((c) => [c.forma, c.estado])).toEqual([
      ["cartao_presencial", "expirado"],
      ["pix", "aguardando"],
    ]);
    await fonte.cancelar(pix.id);
    expect(rotasDoPix().filter((c) => c.includes(`/${a.id}`))).toEqual([]);
  });

  it("o servidor também recusa o Pix com o cartão na maquininha (a fonte que não sabia do cartão)", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    // Um aparelho com o armazenamento de antes do cartão (com a marca, sem nada guardado): a fonte não sabe do cartão.
    aparelho = new Map([["erp_totem_aparelho", "1"]]);
    reiniciar();
    expect(fonte.pendente()).toBe(false);
    expect(await erroDe(fonte.pagarComPix(novoPedido(2), 5000))).toMatchObject({ status: 409, message: CARTAO_EM_ANDAMENTO });
    expect((await cobrancas()).map((c) => c.estado)).toEqual(["aguardando"]);
    await fonte.cancelarCartao(a.id);
  });
});

describe("o totem reinicia com o cartão na maquininha (armazenamento apagado; H275 e H302)", () => {
  it("a última diz cartão: a fonte fica pendente, retoma pela rota do cartão e não gera Pix; o Cancelar pergunta à maquininha", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    fonte.mostrada(a, "levar");
    aparelho = new Map();
    reiniciar();
    expect(fonte.pendente()).toBe(true);
    const r = await fonte.retomar();
    expect(r).toMatchObject({ modo: "aqui", cobranca: { forma: "cartao", id: a.id, valorCentavos: 2500 } });
    expect(fonte.pendente()).toBe(true);
    expect(await erroDe(fonte.pagarComPix(novoPedido(), 2500))).toBeInstanceOf(CartaoEmAndamento);
    // Nenhuma pergunta pelas rotas do Pix sobre a cobrança do cartão (nem a situação com o QR, nem o cancelar).
    expect(rotasDoPix()).toEqual([]);
    await fonte.cancelarCartao(a.id);
    expect(await fonte.situacaoDoCartao(a.id)).toEqual({ estado: "vencido" });
    expect(fonte.pendente()).toBe(false);
    expect(await fonte.retomar()).toBeNull();
  });

  it("aprovado enquanto o totem estava fora: a retomada mostra a senha (o fim), sem gerar nada", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    await avisar((await maquininha.aprovar(await txidDe(a.id))).aviso);
    aparelho = new Map();
    reiniciar();
    expect(await fonte.retomar()).toMatchObject({ modo: "aqui", fim: { estado: "pago", senha: expect.any(String) } });
    expect(rotasDoPix()).toEqual([]);
  });

  it("o 'Pagar com cartão' sem resposta: o próximo Pagar acha a cobrança pela chave e a cancela perguntando à maquininha", async () => {
    rede = "o pagar se perde";
    expect(await erroDe(fonte.pagarComCartao(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    expect(fonte.pendente()).toBe(true);
    const [perdida] = await cobrancas();
    expect(perdida).toMatchObject({ forma: "cartao_presencial", estado: "aguardando" });
    // A pessoa mudou o pedido e escolheu o Pix: o cartão perdido é cancelado na maquininha antes, e só então o Pix sai.
    const pix = await fonte.pagarComPix(novoPedido(2), 5000);
    expect((await cobrancas()).map((c) => [c.forma, c.estado])).toEqual([
      ["cartao_presencial", "falhou"],
      ["pix", "aguardando"],
    ]);
    expect(await maquininha.consultarCobranca(perdida!.txid!)).toMatchObject({ situacao: "cancelado" });
    expect(caminhos).toContain(`/api/totem/cartao/${perdida!.id}/cancelar`);
    expect(rotasDoPix().filter((c) => c.includes(`/${perdida!.id}`))).toEqual([]);
    await fonte.cancelar(pix.id);
  });
});

describe("as rotas do cartão (rotas-cartao.ts)", () => {
  const pedir = (caminho: string, o: { metodo?: string; corpo?: unknown; comCookie?: string | null; origem?: string } = {}) =>
    new Request(`${BASE}/api/totem/${caminho}`, {
      method: o.metodo ?? "GET",
      body: o.corpo === undefined ? undefined : JSON.stringify(o.corpo),
      headers: { host: "totem.local", origin: o.origem ?? BASE, "content-type": "application/json", "x-forwarded-for": "10.77.0.9", ...(o.comCookie === null ? {} : { cookie: o.comCookie ?? cookie }) },
    });
  it("sem o cookie ou com token inventado: recusa (401); outra origem: 403; a cobrança de outro totem: não encontrada", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    expect((await rotasDoCartao.situacaoDoCartao(pedir(`cartao/${a.id}`, { comCookie: null }), a.id)).status).toBe(401);
    expect((await rotasDoCartao.situacaoDoCartao(pedir(`cartao/${a.id}`, { comCookie: "__Host-erp_totem=inventado-123" }), a.id)).status).toBe(401);
    expect((await rotasDoCartao.cancelarCartao(pedir(`cartao/${a.id}/cancelar`, { metodo: "POST", corpo: {}, origem: "https://outro.site" }), a.id)).status).toBe(403);
    expect((await rotasDoCartao.pagarComCartao(pedir("cartao/pagar", { metodo: "POST", corpo: {}, origem: "https://outro.site" }))).status).toBe(403);
    // Outro totem (pareado agora) não vê nem cancela a cobrança deste.
    const c = await cadastrarTotem(db, gerente, { nome: `Totem outro ${randomUUID().slice(0, 8)}` });
    const r = await api.parear(new Request(`${BASE}/api/totem/parear`, { method: "POST", body: JSON.stringify({ codigo: c.codigo }), headers: { host: "totem.local", origin: BASE, "x-forwarded-for": "10.77.0.4" } }));
    const outro = r.headers.get("set-cookie")!.split(";")[0]!;
    expect((await rotasDoCartao.situacaoDoCartao(pedir(`cartao/${a.id}`, { comCookie: outro }), a.id)).status).toBe(404);
    expect((await rotasDoCartao.cancelarCartao(pedir(`cartao/${a.id}/cancelar`, { metodo: "POST", corpo: {}, comCookie: outro }), a.id)).status).toBe(404);
    expect(await fonte.situacaoDoCartao(a.id)).toEqual({ estado: "aguardando" });
    // A resposta da situação: nada interno (sem a referência da maquininha, sem o terminal).
    const corpo = (await (await rotasDoCartao.situacaoDoCartao(pedir(`cartao/${a.id}`), a.id)).json()) as Record<string, unknown>;
    expect(Object.keys(corpo).sort()).toEqual(["agora", "estado", "valorCentavos", "venceEm"]);
    await fonte.cancelarCartao(a.id);
  });
  it("o limite por totem: passou, 'Muitos toques seguidos'", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    let ultima = 200;
    for (let i = 0; i < rotasDoCartao.LIMITES_DO_CARTAO.situacao.porChave + 1; i++) ultima = (await rotasDoCartao.situacaoDoCartao(pedir(`cartao/${a.id}`), a.id)).status;
    expect(ultima).toBe(429);
    await fonte.cancelarCartao(a.id);
  });
});

describe("H297: o servidor do totem nunca tem a credencial da Mercado Pago (servidor/cartao.ts)", () => {
  it("com a credencial (ou o segredo do aviso) no ambiente, não sobe; sem, sobe", () => {
    expect(() => conferirSemCredencialDoCartao({ ERP_MP_POINT_TOKEN: "qualquer" })).toThrow(/ERP_MP_POINT_TOKEN não pode estar no servidor do totem/);
    expect(() => conferirSemCredencialDoCartao({ ERP_MP_POINT_SEGREDO_AVISO: "qualquer" })).toThrow(/ERP_MP_POINT_SEGREDO_AVISO/);
    expect(() => conferirSemCredencialDoCartao({ ERP_MP_POINT_TOKEN: "" })).not.toThrow();
    expect(() => conferirSemCredencialDoCartao({})).not.toThrow();
  });
  it("só o simulador é montado; com a Mercado Pago pedida, o totem fica sem cartão e nada do adaptador real é montado", () => {
    // Sem a credencial, montar o adaptador real seria erro (H258): não dá erro porque ele nem é montado.
    expect(provedorDoCartaoNoTotem(totemDb, { ERP_CARTAO_PRESENCIAL_PROVEDOR: "mercado_pago_point", ERP_AMBIENTE: "homologacao" })).toBeNull();
    expect(provedorDoCartaoNoTotem(totemDb, { ERP_CARTAO_PRESENCIAL_PROVEDOR: "outro", ERP_AMBIENTE: "homologacao" })).toBeNull();
    expect(provedorDoCartaoNoTotem(totemDb, { ERP_AMBIENTE: "homologacao" })).toBeNull();
    expect(provedorDoCartaoNoTotem(totemDb, { ERP_CARTAO_PRESENCIAL_PROVEDOR: "simulador", ERP_AMBIENTE: "homologacao" })?.nome).toBe("simulador_cartao_presencial");
    // O simulador na produção, recusado (como sempre).
    expect(provedorDoCartaoNoTotem(totemDb, { ERP_CARTAO_PRESENCIAL_PROVEDOR: "simulador", ERP_AMBIENTE: "producao" })).toBeNull();
  });
});

/** O "Pagar com cartão" chega ao servidor (o valor vai à maquininha), mas a resposta se perde. Devolve a cobrança gravada. */
async function perderOCartao(p: PedidoDoTotem, total = 2500) {
  rede = "o pagar se perde";
  expect(await erroDe(fonte.pagarComCartao(p, total))).toMatchObject({ codigo: "sem_resposta" });
  rede = "boa";
  const c = (await cobrancas()).at(-1)!;
  expect(c).toMatchObject({ forma: "cartao_presencial", estado: "aguardando" });
  return c;
}
const aprovarNaMaquininha = async (txid: string) => avisar((await maquininha.aprovar(txid)).aviso);

describe("B1 (revisão do PR 660): o cartão com a resposta perdida e PAGO na maquininha mostra o fim, nunca é esquecido", () => {
  for (const [nome, depois] of [
    ["Pix no mesmo pedido", (p: PedidoDoTotem) => fonte.pagarComPix(p, 2500)],
    ["Pix noutro pedido", () => fonte.pagarComPix(novoPedido(2), 5000)],
    ["cartão noutro pedido", () => fonte.pagarComCartao(novoPedido(2), 5000)],
  ] as const)
    it(`depois, ${nome}: a porta mostra a senha (o cancelar recebeu 409) e nada novo é cobrado`, async () => {
      const p = novoPedido();
      const perdida = await perderOCartao(p);
      await aprovarNaMaquininha(perdida.txid!);
      const e = await erroDe(depois(p));
      expect(e).toBeInstanceOf(FimDaCobrancaDeAntes);
      expect((e as FimDaCobrancaDeAntes).fim).toMatchObject({ estado: "pago", forma: "cartao", senha: expect.any(String) });
      expect(caminhos).toContain(`/api/totem/cartao/${perdida.id}/cancelar`);
      expect((await cobrancas()).map((c) => c.estado)).toEqual(["pago"]);
      // A cobrança ficou guardada como a do aparelho: o retomar() também mostra a senha.
      expect(await fonte.retomar()).toMatchObject({ fim: { estado: "pago" } });
    });

  it("reinício com o armazenamento mantido: o retomar() acha a cobrança pela chave e mostra a senha", async () => {
    const perdida = await perderOCartao(novoPedido());
    await aprovarNaMaquininha(perdida.txid!);
    reiniciar();
    expect(fonte.pendente()).toBe(true);
    expect(await fonte.retomar()).toMatchObject({ modo: "aqui", fim: { estado: "pago", forma: "cartao" } });
    expect((await cobrancas()).map((c) => c.estado)).toEqual(["pago"]);
  });

  it("resposta tardia: a pessoa pagando na maquininha (o cancelar não vale): bloqueia; aprovado depois, a senha", async () => {
    const perdida = await perderOCartao(novoPedido());
    await maquininha.chegarAoTerminal(perdida.txid!);
    expect(await erroDe(fonte.pagarComPix(novoPedido(2), 5000))).toMatchObject({ codigo: "sem_resposta" });
    expect((await cobrancas()).map((c) => c.estado)).toEqual(["aguardando"]);
    expect(fonte.pendente()).toBe(true);
    await aprovarNaMaquininha(perdida.txid!);
    expect(await erroDe(fonte.pagarComPix(novoPedido(2), 5000))).toBeInstanceOf(FimDaCobrancaDeAntes);
    expect((await cobrancas()).map((c) => c.estado)).toEqual(["pago"]);
  });
});

describe("B3 (revisão do PR 660): o preço mudou (R$ 25 → R$ 24) depois do Pagar sem resposta, no Pix e no cartão", () => {
  const mudarPreco = (centavos: number) => salvarProduto(db, gerente, { id: prato, precoCentavos: centavos, precoDeliveryCentavos: 2900 });
  for (const forma of ["pix", "cartao"] as const)
    it(`${forma}: a cobrança de antes (R$ 25) é cancelada pela rota dela e só então o novo total (R$ 24) é cobrado`, async () => {
      const p = novoPedido();
      rede = "o pagar se perde";
      expect(await erroDe(forma === "pix" ? fonte.pagarComPix(p, 2500) : fonte.pagarComCartao(p, 2500))).toMatchObject({ codigo: "sem_resposta" });
      rede = "boa";
      try {
        await mudarPreco(2400);
        expect((await fonte.revisar(p)).totalCentavos).toBe(2400);
        const nova = forma === "pix" ? await fonte.pagarComPix(p, 2400) : await fonte.pagarComCartao(p, 2400);
        expect(nova.valorCentavos).toBe(2400);
        const linhas = await cobrancas();
        expect(linhas.map((c) => c.estado)).toEqual(["falhou", "aguardando"]);
        const valores = (await sql<{ valor_centavos: number }>`SELECT valor_centavos FROM loja_pagamento WHERE id = ANY(${linhas.map((c) => c.id)}) ORDER BY id`.execute(db)).rows;
        expect(valores.map((v) => v.valor_centavos)).toEqual([2500, 2400]);
        if (forma === "cartao") {
          expect(caminhos).toContain(`/api/totem/cartao/${linhas[0]!.id}/cancelar`);
          await fonte.cancelarCartao(nova.id);
        } else await fonte.cancelar(nova.id);
        expect(rotasDoPix().filter((c) => forma === "cartao" && c.includes(`/${linhas[0]!.id}`))).toEqual([]);
      } finally {
        await mudarPreco(2500);
      }
    });

  it("cartão: a maquininha não deixa cancelar a de antes (a pessoa pagando nela): bloqueia, sem cobrar o novo total", async () => {
    const p = novoPedido();
    const perdida = await perderOCartao(p);
    await maquininha.chegarAoTerminal(perdida.txid!);
    try {
      await mudarPreco(2400);
      expect(await erroDe(fonte.pagarComCartao(p, 2400))).toMatchObject({ codigo: "sem_resposta" });
      expect((await cobrancas()).map((c) => c.estado)).toEqual(["aguardando"]);
    } finally {
      await mudarPreco(2500);
      await avisar((await maquininha.esgotarTempo(perdida.txid!)).aviso);
    }
  });
});

describe("L3 (revisão do PR 660): as sabotagens que tinham passado verdes", () => {
  it("trocar de forma troca a chave: o Pix sem resposta é cancelado e o cartão do mesmo pedido sai (não a cobrança do Pix)", async () => {
    const p = novoPedido();
    rede = "o pagar se perde";
    expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    const c = await fonte.pagarComCartao(p, 2500);
    expect(c.forma).toBe("cartao");
    expect((await cobrancas()).map((x) => [x.forma, x.estado])).toEqual([
      ["pix", "falhou"],
      ["cartao_presencial", "aguardando"],
    ]);
    await fonte.cancelarCartao(c.id);
  });

  it("H300: uma forma desconhecida guardada no aparelho conta como apagado: pergunta ao servidor e retoma o cartão pela rota dele", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    aparelho = new Map([
      ["erp_totem_aparelho", "1"],
      ["erp_totem_cobranca", JSON.stringify({ cobrancaId: a.id, modo: "aqui", venceEm: null, forma: "outra" })],
    ]);
    reiniciar();
    expect(fonte.pendente()).toBe(true);
    expect(aparelho.has("erp_totem_aparelho")).toBe(false);
    expect(await fonte.retomar()).toMatchObject({ cobranca: { forma: "cartao", id: a.id } });
    expect(rotasDoPix()).toEqual([]);
    await fonte.cancelarCartao(a.id);
  });
});

describe("H297 na partida de verdade (instrumentation.ts → instrumentation-node.ts)", () => {
  it("com a credencial da Mercado Pago no ambiente, o totem não sobe (a mensagem não mostra o valor); sem, sobe", async () => {
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const antes = { ...process.env };
    try {
      Object.assign(process.env, { NEXT_RUNTIME: "nodejs" });
      for (const k of ["ERP_AMBIENTE", "DATABASE_URL_TOTEM", "ERP_TOTEM_UNIDADE", "ERP_ESPERA_ESTOQUE_MS", "ENDERECO_DA_LOJA", "ERP_MP_POINT_TOKEN", "ERP_MP_POINT_SEGREDO_AVISO"]) delete process.env[k];
      await register();
      expect(saidas).toEqual([]);
      process.env.ERP_MP_POINT_TOKEN = "TEST-valor-de-mentira-do-teste";
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls.at(-1)?.[0])).toMatch(/totem: o servidor não sobe\. ERP_MP_POINT_TOKEN não pode estar no servidor do totem/);
      expect(String(erros.mock.calls.at(-1)?.[0])).not.toContain("TEST-valor-de-mentira-do-teste");
    } finally {
      process.env = antes;
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});

describe("B2 (revisão do PR 660): resolverSemResposta, antes de dizer 'nada foi cobrado'", () => {
  it("cancelado na maquininha: nulo (nada cobrado é verdade); pago: o fim; a pessoa pagando nela: erro; sem Pagar perdido: nulo sem perguntar", async () => {
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect(caminhos.filter((c) => c.includes("procurar"))).toEqual([]);
    const a = await perderOCartao(novoPedido());
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect((await cobrancas()).find((c) => c.id === a.id)!.estado).toBe("falhou");
    const b = await perderOCartao(novoPedido());
    await maquininha.chegarAoTerminal(b.txid!);
    expect(await erroDe(fonte.resolverSemResposta())).toMatchObject({ codigo: "sem_resposta" });
    await aprovarNaMaquininha(b.txid!);
    expect(await fonte.resolverSemResposta()).toMatchObject({ fim: { estado: "pago", forma: "cartao" } });
  });
});

describe("B2 (re-revisão do PR 660): o cartão perdido que acaba SEM confirmação nunca vira 'nada cobrado'", () => {
  /** O worker passou do prazo com a pessoa ainda na maquininha (o cancelar não vale): a cobrança fica incerta. */
  const deixarIncerta = async (txid: string) => {
    await maquininha.chegarAoTerminal(txid);
    await conferirCartoesDoTotem(worker, new ProvedorCartaoPresencialSimulado(worker), { conferencia: { presoSegundos: -1, intervaloSegundos: -1, porVolta: 10_000, margemSegundos: -3600 } });
  };
  it("o worker já a deixou incerta: o resolver diz 'sem confirmação' (não nulo), e a chave sai", async () => {
    const a = await perderOCartao(novoPedido());
    await deixarIncerta(a.txid!);
    expect((await cobrancas())[0]!.estado).toBe("incerto");
    expect(await fonte.resolverSemResposta()).toEqual({ semConfirmacao: true });
    expect(fonte.pendente()).toBe(false);
  });
  it("a maquininha não reconhece mais a cobrança: o resolver diz 'sem confirmação'", async () => {
    await perderOCartao(novoPedido());
    maquininhaEsquece = true;
    expect(await fonte.resolverSemResposta()).toEqual({ semConfirmacao: true });
    expect((await cobrancas())[0]!.estado).toBe("incerto");
  });
  it("no Pagar seguinte: a porta avisa 'sem confirmação' antes de cobrar; o Pagar depois disso cobra", async () => {
    const a = await perderOCartao(novoPedido());
    await deixarIncerta(a.txid!);
    expect(await erroDe(fonte.pagarComPix(novoPedido(2), 5000))).toBeInstanceOf(CartaoSemConfirmacao);
    expect((await cobrancas()).length).toBe(1);
    const pix = await fonte.pagarComPix(novoPedido(2), 5000);
    expect((await cobrancas()).map((c) => [c.forma, c.estado])).toEqual([
      ["cartao_presencial", "incerto"],
      ["pix", "aguardando"],
    ]);
    await fonte.cancelar(pix.id);
  });
});

describe("B4 (re-revisão do PR 660): Recomeçar com o 'Pagar com cartão' ainda a caminho não apaga a chave", () => {
  it("o Pagar segurado antes do servidor: o resolver espera por ele, acha a cobrança e a cancela na maquininha", async () => {
    let soltar!: () => void;
    segurarAntes = new Promise((ok) => (soltar = ok));
    const pagar = fonte.pagarComCartao(novoPedido(), 2500);
    const resolver = fonte.resolverSemResposta();
    await new Promise((ok) => setTimeout(ok, 50));
    expect(caminhos.filter((c) => c.includes("procurar"))).toEqual([]);
    soltar();
    const c = await pagar;
    expect(await resolver).toBeNull();
    expect((await cobrancas()).map((x) => x.estado)).toEqual(["falhou"]);
    expect(await maquininha.consultarCobranca((await cobrancas())[0]!.txid!)).toMatchObject({ situacao: "cancelado" });
    expect(c.forma).toBe("cartao");
  });
  it("o Pagar segurado e a maquininha não deixa cancelar: erro, a chave fica guardada; aprovado depois, a senha", async () => {
    let soltar!: () => void;
    segurarAntes = new Promise((ok) => (soltar = ok));
    maquininhaSegura = true;
    const pagar = fonte.pagarComCartao(novoPedido(), 2500);
    const resolver = fonte.resolverSemResposta();
    soltar();
    await pagar;
    expect(await erroDe(resolver)).toMatchObject({ codigo: "sem_resposta" });
    expect(fonte.pendente()).toBe(true);
    expect(aparelho.get("erp_totem_pagando")).toBeTruthy();
    await aprovarNaMaquininha((await cobrancas())[0]!.txid!);
    expect(await fonte.resolverSemResposta()).toMatchObject({ fim: { estado: "pago", forma: "cartao" } });
  });
  it("o Pagar que a rede atrasou: logo depois, a busca não acha e a chave FICA (H305); ele chega, e é achado e cancelado", async () => {
    rede = "o pagar atrasa";
    expect(await erroDe(fonte.pagarComCartao(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    expect(await erroDe(fonte.resolverSemResposta())).toMatchObject({ codigo: "sem_resposta" });
    expect(fonte.pendente()).toBe(true);
    await atrasado!();
    expect((await cobrancas()).map((x) => x.estado)).toEqual(["aguardando"]);
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect((await cobrancas()).map((x) => x.estado)).toEqual(["falhou"]);
    expect(fonte.pendente()).toBe(false);
  });
  it("o Pagar que nunca chegou: passado o tempo da chegada tardia (60 s), a busca não acha e a chave sai (nada cobrado)", async () => {
    rede = "o pagar atrasa";
    expect(await erroDe(fonte.pagarComCartao(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    relogio = 61_000;
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect(fonte.pendente()).toBe(false);
    expect(await cobrancas()).toEqual([]);
  });
});

describe("3ª revisão do PR 660", () => {
  const mudarPreco = (centavos: number) => salvarProduto(db, gerente, { id: prato, precoCentavos: centavos, precoDeliveryCentavos: 2900 });
  it("B5: 409 por preço, depois Pix, depois Cartão, depois Recomeçar: nenhum fica preso na janela da chegada tardia", async () => {
    try {
      await mudarPreco(2400);
      expect(await erroDe(fonte.pagarComCartao(novoPedido(), 2500))).toMatchObject({ status: 409 });
      expect(aparelho.has("erp_totem_pagando_desde")).toBe(false);
      const pix = await fonte.pagarComPix(novoPedido(), 2400);
      await fonte.cancelar(pix.id);
      const cartao = await fonte.pagarComCartao(novoPedido(), 2400);
      await fonte.cancelarCartao(cartao.id);
      expect(await fonte.resolverSemResposta()).toBeNull();
    } finally {
      await mudarPreco(2500);
    }
  });
  it("B5: outro 409 sem cobrança gravada (sem estoque): o Recomeçar logo depois não fica preso", async () => {
    // Um prato cujo ingrediente não tem estoque: o servidor recusa o Pagar (409) sem gravar nada.
    const cat = (await salvarCategoria(db, gerente, { nome: `Sem estoque ${randomUUID().slice(0, 6)}` })).id;
    const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa sem estoque ${randomUUID().slice(0, 6)}`, area: "cozinha" })).id;
    const vazio = (await salvarIngrediente(db, gerente, { nome: `Sem estoque ${randomUUID().slice(0, 6)}`, unidadeBase: "g", area: "cozinha" })).id;
    const semEstoque = (await salvarProduto(db, gerente, { nome: `Prato sem estoque ${randomUUID().slice(0, 6)}`, categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 2900, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: semEstoque, receita: { rende: "1", itens: [{ ingredienteId: vazio, quantidade: "1" }] } });
    const p: PedidoDoTotem = { ...novoPedido(), itens: [{ produtoId: semEstoque, quantidade: 1, opcoes: [], sem: [], observacao: "" }] };
    expect(await erroDe(fonte.pagarComCartao(p, 2500))).toMatchObject({ status: 409 });
    expect(await cobrancas()).toEqual([]);
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect(fonte.pendente()).toBe(false);
  });
  it("B2: o 'sem confirmação' fica na fonte, venha de onde vier (o cancelar da cobrança que chegou tarde); só o pedido novo apaga", async () => {
    const c = await fonte.pagarComCartao(novoPedido(), 2500);
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
    maquininhaEsquece = true;
    await fonte.cancelarCartao(c.id);
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    fonte.novoPedido();
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
  });
  it("L8: reiniciar com o 'Pagar com cartão' a caminho: a hora vai junto da chave, e a primeira busca não a apaga", async () => {
    rede = "o pagar atrasa";
    expect(await erroDe(fonte.pagarComCartao(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    reiniciar();
    expect(await erroDe(fonte.resolverSemResposta())).toMatchObject({ codigo: "sem_resposta" });
    await atrasado!();
    expect((await cobrancas()).map((x) => x.estado)).toEqual(["aguardando"]);
    expect(fonte.pendente()).toBe(true);
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect((await cobrancas()).map((x) => x.estado)).toEqual(["falhou"]);
  });
});

describe("L11 e L12 (4ª revisão do PR 660)", () => {
  it("L11: o proxy responde 504 com o 'Pagar com cartão' a caminho: a busca não apaga a chave; o cartão que chega depois é achado", async () => {
    rede = "o proxy responde 504";
    expect(await erroDe(fonte.pagarComCartao(novoPedido(), 2500))).toMatchObject({ status: 504 });
    rede = "boa";
    expect(await erroDe(fonte.resolverSemResposta())).toMatchObject({ codigo: "sem_resposta" });
    expect(fonte.pendente()).toBe(true);
    await atrasado!();
    expect((await cobrancas()).map((x) => x.estado)).toEqual(["aguardando"]);
    expect(fonte.pendente()).toBe(true);
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect((await cobrancas()).map((x) => x.estado)).toEqual(["falhou"]);
  });
  it("L12: a retomada que resolve o cartão sem confirmação de quem já foi não marca o pedido da próxima pessoa", async () => {
    const a = await perderOCartao(novoPedido());
    await maquininha.chegarAoTerminal(a.txid!);
    await conferirCartoesDoTotem(worker, new ProvedorCartaoPresencialSimulado(worker), { conferencia: { presoSegundos: -1, intervaloSegundos: -1, porVolta: 10_000, margemSegundos: -3600 } });
    reiniciar();
    expect(fonte.pendente()).toBe(true);
    expect(await fonte.retomar()).toBeNull();
    expect(fonte.pendente()).toBe(false);
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
  });
});

/** O worker passou do prazo com a cobrança na maquininha: ela fica incerta ("sem confirmação"). */
const deixarSemConfirmacao = async (txid: string) => {
  await maquininha.chegarAoTerminal(txid);
  await conferirCartoesDoTotem(worker, new ProvedorCartaoPresencialSimulado(worker), { conferencia: { presoSegundos: -1, intervaloSegundos: -1, porVolta: 10_000, margemSegundos: -3600 } });
};

describe("L13 e L14 (antes do cartão real, T5-2c parte 2)", () => {
  it("L13: na janela da H305 depois de um 5xx, o Pix e o Recomeçar dizem que estão conferindo o cartão e quanto falta; fora dela, não", async () => {
    rede = "o proxy responde 504";
    expect(await erroDe(fonte.pagarComCartao(novoPedido(), 2500))).toMatchObject({ status: 504 });
    rede = "boa";
    const conferindo = /^Estamos conferindo o pagamento no cartão\. Espere (\d+) s e tente de novo, ou chame o atendente\.$/;
    const r = await erroDe(fonte.resolverSemResposta());
    expect(r).toBeInstanceOf(ConferindoOCartao);
    expect(r).toMatchObject({ codigo: "sem_resposta", status: 0 });
    expect(Number(conferindo.exec(r!.message)?.[1])).toBe(60);
    relogio = 55_500;
    const pix = await erroDe(fonte.pagarComPix(novoPedido(2), 5000));
    expect(pix).toBeInstanceOf(ConferindoOCartao);
    expect(Number(conferindo.exec(pix!.message)?.[1])).toBe(5);
    expect(await cobrancas()).toEqual([]);
    // Passou o minuto: o "Pagar" não chega mais; nada foi cobrado, e o Recomeçar segue sem a frase da espera.
    relogio = 61_000;
    expect(await fonte.resolverSemResposta()).toBeNull();
    expect(fonte.pendente()).toBe(false);
  });

  it("L14: com a retomada (no descanso) segurada, B paga no cartão e a maquininha não confirma: a cobrança de B marca B", async () => {
    let chegou!: () => void;
    const segurada = new Promise<void>((ok) => (chegou = ok));
    let soltar!: () => void;
    segurarUmaUltima = { chegou, solta: new Promise<void>((ok) => (soltar = ok)) };
    const retomada = fonte.retomar();
    await segurada;
    const b = await fonte.pagarComCartao(novoPedido(2), 5000);
    maquininhaEsquece = true;
    await fonte.cancelarCartao(b.id);
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    soltar();
    expect(await retomada).toBeNull();
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    fonte.novoPedido();
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
  });

  it("L12 e L14: a retomada no descanso que resolve o cartão sem confirmação de A, na mesma página com o pedido zerado, não marca B", async () => {
    await perderOCartao(novoPedido());
    maquininhaEsquece = true;
    fonte.novoPedido();
    expect(await fonte.retomar()).toBeNull();
    expect(fonte.pendente()).toBe(false);
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
  });

  for (const como of ["o pedido zerou", "a página reabriu"] as const)
    for (const quem of ["a porta do Pagar", "o Recomeçar"] as const)
      it(`B1 (revisão do PR 696): ${como}, e ${quem} descobre o cartão perdido sem confirmação: marca o pedido de agora (pode ser a mesma pessoa)`, async () => {
        await perderOCartao(novoPedido());
        maquininhaEsquece = true;
        if (como === "o pedido zerou") fonte.novoPedido();
        else reiniciar();
        if (quem === "o Recomeçar") expect(await fonte.resolverSemResposta()).toEqual({ semConfirmacao: true });
        else expect(await erroDe(fonte.pagarComCartao(novoPedido(2), 5000))).toBeInstanceOf(CartaoSemConfirmacao);
        expect(fonte.semConfirmacaoNoPedido()).toBe(true);
      });

  it("B1 (revisão do PR 696): a página reabriu com o cartão guardado; ele fica sem confirmação e a porta do Pagar o acha: marca", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    reiniciar();
    await deixarSemConfirmacao(await txidDe(a.id));
    await fonte.pagarComPix(novoPedido(2), 5000);
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
  });

  for (const como of ["o pedido zerou", "a página reabriu"] as const)
    it(`L1 e L2: ${como}, a retomada devolve o cartão na maquininha e a tela o mostra (assumida): o sem confirmação dele marca o pedido de agora`, async () => {
      const a = await fonte.pagarComCartao(novoPedido(), 2500);
      fonte.mostrada(a, "aqui");
      if (como === "o pedido zerou") fonte.novoPedido();
      else reiniciar();
      const r = await fonte.retomar();
      expect(r).toMatchObject({ cobranca: { forma: "cartao", id: a.id } });
      fonte.assumida(a.id);
      maquininhaEsquece = true;
      await fonte.cancelarCartao(a.id);
      expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    });

  it("L14: a cobrança que a retomada devolveu e a tela NÃO mostrou fica com o dono de antes: não marca o pedido de agora", async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    fonte.novoPedido();
    expect(await fonte.retomar()).toMatchObject({ cobranca: { id: a.id } });
    maquininhaEsquece = true;
    await fonte.cancelarCartao(a.id);
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
  });

  for (const alguemAli of [true, false])
    it(`B1 (2ª revisão do PR 696): o 'Pagar com cartão' responde depois de o pedido zerar e a tela o cancela sem confirmação: ${alguemAli ? "com um pedido em montagem, marca" : "no descanso vazio, não marca, e a chave fica para a retomada"}`, async () => {
      let soltar!: () => void;
      segurarAntes = new Promise<void>((ok) => (soltar = ok));
      const pagar = fonte.pagarComCartao(novoPedido(), 2500);
      // A internet caiu e voltou com o Pagar a caminho: a tela zerou o pedido. A resposta chega depois, e a tela cancela a cobrança.
      fonte.novoPedido();
      soltar();
      const c = await pagar;
      maquininhaEsquece = true;
      await fonte.cancelarCartao(c.id, { descarte: { alguemAli: () => alguemAli } });
      expect(fonte.semConfirmacaoNoPedido()).toBe(alguemAli);
      expect(fonte.pendente()).toBe(!alguemAli);
      if (alguemAli) return;
      // No descanso, a retomada resolve a chave guardada sem marcar o pedido de agora (L12), e ela sai.
      expect(await fonte.retomar()).toBeNull();
      expect(fonte.pendente()).toBe(false);
      expect(fonte.semConfirmacaoNoPedido()).toBe(false);
      expect(caminhos.filter((x) => x.endsWith("/procurar"))).toHaveLength(1);
    });

  it("L14: a própria tela cancela (não é o descarte) o cartão de um pedido que já zerou: o dono é o de antes, não marca", async () => {
    let soltar!: () => void;
    segurarAntes = new Promise<void>((ok) => (soltar = ok));
    const pagar = fonte.pagarComCartao(novoPedido(), 2500);
    fonte.novoPedido();
    soltar();
    const c = await pagar;
    maquininhaEsquece = true;
    await fonte.cancelarCartao(c.id);
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
  });
});

describe("3ª revisão do PR 696: o cartão GUARDADO no aparelho e a resposta tardia sem confirmação", () => {
  /** O cartão na tela ("Pague no cartão") e o totem reinicia: ele fica guardado no aparelho, sem dono nesta página. */
  const guardarOCartaoEReiniciar = async () => {
    const a = await fonte.pagarComCartao(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    reiniciar();
    return a;
  };

  it("B1 a): o Recomeçar resolve o cartão guardado sem confirmação: diz e marca", async () => {
    const a = await guardarOCartaoEReiniciar();
    await deixarSemConfirmacao(await txidDe(a.id));
    expect(await fonte.resolverSemResposta()).toEqual({ semConfirmacao: true });
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    expect(fonte.pendente()).toBe(false);
  });

  for (const maquininhaDiz of ["cancela", "não deixa", "não reconhece"] as const)
    it(`B1 a): o Recomeçar resolve o cartão guardado ainda na maquininha, que ${maquininhaDiz}`, async () => {
      await guardarOCartaoEReiniciar();
      maquininhaSegura = maquininhaDiz === "não deixa";
      maquininhaEsquece = maquininhaDiz === "não reconhece";
      if (maquininhaDiz === "cancela") {
        expect(await fonte.resolverSemResposta()).toBeNull();
        expect(fonte.semConfirmacaoNoPedido()).toBe(false);
        expect(fonte.pendente()).toBe(false);
        expect((await cobrancas()).map((x) => x.estado)).not.toContain("aguardando");
      } else if (maquininhaDiz === "não deixa") {
        expect(await erroDe(fonte.resolverSemResposta())).toMatchObject({ codigo: "sem_resposta" });
        expect(fonte.pendente()).toBe(true);
      } else {
        expect(await fonte.resolverSemResposta()).toEqual({ semConfirmacao: true });
        expect(fonte.semConfirmacaoNoPedido()).toBe(true);
        expect(fonte.pendente()).toBe(false);
      }
    });

  for (const depois of ["Recomeçar", "Pagar"] as const)
    it(`B1 b): a retomada com um pedido em montagem (soNaTela) acha o cartão guardado sem confirmação: marca, e o ${depois} seguinte não perde a marca`, async () => {
      const a = await guardarOCartaoEReiniciar();
      await deixarSemConfirmacao(await txidDe(a.id));
      expect(await fonte.retomar({ soNaTela: true })).toBeNull();
      expect(fonte.semConfirmacaoNoPedido()).toBe(true);
      if (depois === "Recomeçar") expect(await fonte.resolverSemResposta()).toBeNull();
      else await fonte.pagarComPix(novoPedido(2), 5000);
      expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    });

  it("L12: a retomada do DESCANSO (sem soNaTela) com o cartão guardado sem confirmação não marca o pedido de agora", async () => {
    const a = await guardarOCartaoEReiniciar();
    await deixarSemConfirmacao(await txidDe(a.id));
    expect(await fonte.retomar()).toBeNull();
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
    expect(fonte.pendente()).toBe(false);
  });

  for (const alguemAli of [true, false])
    it(`L2: a resposta do 'Pagar com cartão' chega depois de o pedido zerar e já diz 'sem confirmação': ${alguemAli ? "com alguém ali, marca" : "no descanso vazio, não marca e a chave fica para a retomada"}`, async () => {
      const p = novoPedido();
      const a = await perderOCartao(p);
      await deixarSemConfirmacao(a.txid!);
      let soltar!: () => void;
      segurarAntes = new Promise<void>((ok) => (soltar = ok));
      const pagar = fonte.pagarComCartao(p, 2500, false, { alguemAli: () => alguemAli });
      await vi.waitFor(() => expect(caminhos.filter((x) => x === "/api/totem/cartao/pagar")).toHaveLength(2));
      fonte.novoPedido();
      soltar();
      expect(await pagar).toMatchObject({ id: String(a.id) });
      expect(fonte.semConfirmacaoNoPedido()).toBe(alguemAli);
      expect(fonte.pendente()).toBe(!alguemAli);
      if (alguemAli) return;
      expect(await fonte.retomar()).toBeNull();
      expect(fonte.pendente()).toBe(false);
      expect(fonte.semConfirmacaoNoPedido()).toBe(false);
    });
});

describe("4ª revisão do PR 696: o fim que o Recomeçar acha diz se é do Pagar desta tela ou de uma cobrança de antes", () => {
  const paraLevar = (): PedidoDoTotem => ({ ...novoPedido(), modo: "levar" });
  const aprovar = async (txid: string) => avisar((await maquininha.aprovar(txid)).aviso);
  /** O cartão (para levar) na tela e o totem reinicia: ele fica guardado no aparelho, sem dono nesta página. */
  const guardarOCartaoEReiniciar = async () => {
    const a = await fonte.pagarComCartao(paraLevar(), 2500);
    fonte.mostrada(a, "levar");
    reiniciar();
    return a;
  };

  it("B1: o cartão guardado foi aprovado depois de o totem reiniciar: o fim é de antes, com o modo dele", async () => {
    const a = await guardarOCartaoEReiniciar();
    await aprovar(await txidDe(a.id));
    expect(await fonte.resolverSemResposta()).toMatchObject({ deAntes: true, modo: "levar", fim: { estado: "pago", forma: "cartao" } });
  });

  it("B1: o cartão guardado foi devolvido (aprovado depois de ficar sem confirmação): o fim é de antes", async () => {
    const a = await guardarOCartaoEReiniciar();
    const txid = await txidDe(a.id);
    await deixarSemConfirmacao(txid);
    await aprovar(txid);
    await processarDevolucoesOnline(worker, { pix: null, cartao: null, cartaoPresencial: new ProvedorCartaoPresencialSimulado(worker) }, { porVolta: 10_000 });
    expect(await fonte.resolverSemResposta()).toMatchObject({ deAntes: true, modo: "levar", fim: { estado: "devolvido", forma: "cartao" } });
  });

  it("B1: o 'Pagar' perdido de antes de a página reabrir foi aprovado: o fim é de antes", async () => {
    const a = await perderOCartao(paraLevar());
    reiniciar();
    await aprovar(a.txid!);
    expect(await fonte.resolverSemResposta()).toMatchObject({ deAntes: true, modo: "levar", fim: { estado: "pago" } });
  });

  it("o 'Pagar' perdido DESTA tela (o mesmo pedido, o mesmo total) foi aprovado: o fim é do Pagar desta tela", async () => {
    const p = paraLevar();
    const a = await perderOCartao(p);
    await aprovar(a.txid!);
    expect(await fonte.resolverSemResposta({ pedido: p, totalCentavos: 2500, comConta: false })).toMatchObject({ deAntes: false, modo: "levar", fim: { estado: "pago" } });
  });

  it("o cartão guardado deste pedido (o Pagar desta página, mostrado) foi aprovado: o fim é do Pagar desta tela", async () => {
    const p = paraLevar();
    const a = await fonte.pagarComCartao(p, 2500);
    fonte.mostrada(a, "levar");
    await aprovar(await txidDe(a.id));
    expect(await fonte.resolverSemResposta({ pedido: p, totalCentavos: 2500, comConta: false })).toMatchObject({ deAntes: false, modo: "levar", fim: { estado: "pago" } });
  });

  it("o 'Pagar' perdido de um pedido que já zerou foi aprovado: o fim é de antes", async () => {
    const a = await perderOCartao(paraLevar());
    fonte.novoPedido();
    await aprovar(a.txid!);
    expect(await fonte.resolverSemResposta()).toMatchObject({ deAntes: true, fim: { estado: "pago" } });
  });
});

describe("5ª revisão do PR 696: o fim só é do Pagar desta tela se a cobrança for do pedido COMO ELE ESTÁ AGORA", () => {
  const aprovar = async (txid: string) => avisar((await maquininha.aprovar(txid)).aviso);
  const umCheddar = (): PedidoDoTotem => ({ ...novoPedido(), modo: "levar" });
  type Mudanca = "aumentou para 2×" | "trocou o item (mesmo total)" | "o total mudou" | "nada mudou";
  const mudar = (p: PedidoDoTotem, como: Mudanca): { pedido: PedidoDoTotem; total: number } =>
    como === "aumentou para 2×"
      ? { pedido: { ...p, itens: [{ ...p.itens[0]!, quantidade: 2 }] }, total: 5000 }
      : como === "trocou o item (mesmo total)"
        ? { pedido: { ...p, itens: [{ ...p.itens[0]!, observacao: "sem cebola" }] }, total: 2500 }
        : como === "o total mudou"
          ? { pedido: p, total: 2600 }
          : { pedido: p, total: 2500 };

  for (const como of ["aumentou para 2×", "trocou o item (mesmo total)", "o total mudou", "nada mudou"] as const) {
    it(`B1: 'Pagar' perdido de 1× aprovado; a pessoa ${como} sem zerar; Recomeçar: ${como === "nada mudou" ? "do Pagar desta tela" : "de antes"}`, async () => {
      const p = umCheddar();
      const a = await perderOCartao(p);
      const agora = mudar(p, como);
      await aprovar(a.txid!);
      expect(await fonte.resolverSemResposta({ pedido: agora.pedido, totalCentavos: agora.total, comConta: false })).toMatchObject({
        deAntes: como !== "nada mudou",
        modo: "levar",
        fim: { estado: "pago" },
      });
    });
    it(`B1: cartão deste pedido guardado e aprovado; a pessoa ${como} sem zerar; Recomeçar: ${como === "nada mudou" ? "do Pagar desta tela" : "de antes"}`, async () => {
      const p = umCheddar();
      const a = await fonte.pagarComCartao(p, 2500);
      fonte.mostrada(a, "levar");
      const agora = mudar(p, como);
      await aprovar(await txidDe(a.id));
      expect(await fonte.resolverSemResposta({ pedido: agora.pedido, totalCentavos: agora.total, comConta: false })).toMatchObject({
        deAntes: como !== "nada mudou",
        fim: { estado: "pago" },
      });
    });
  }

  it("sem o pedido de agora (ou sem o total dele), todo fim é de antes", async () => {
    const p = umCheddar();
    const a = await perderOCartao(p);
    await aprovar(a.txid!);
    expect(await fonte.resolverSemResposta({ pedido: p, totalCentavos: null, comConta: false })).toMatchObject({ deAntes: true });
  });

  it("a conta do app entrou depois do 'Pagar' perdido: o fim é de antes", async () => {
    const p = umCheddar();
    const a = await perderOCartao(p);
    await aprovar(a.txid!);
    expect(await fonte.resolverSemResposta({ pedido: p, totalCentavos: 2500, comConta: true })).toMatchObject({ deAntes: true });
  });
});

