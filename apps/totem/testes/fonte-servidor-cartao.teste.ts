/**
 * O cartão na tela do totem (Totem T5-2c; decisão 0066, H297 a H304): a fonte REAL contra as rotas de verdade, o papel `erp_totem` e
 * o PostgreSQL, com a maquininha SIMULADA (a mesma da T5-2a). Confere que o cartão passa pela mesma porta do Pagar e pelo mesmo
 * total visto do Pix; que só o provedor confirma (a tela nunca; "conferir" nunca libera); que o cartão na maquininha bloqueia o Pix
 * e outra cobrança; que o reinício com o armazenamento apagado retoma o cartão pelas rotas DELE (nunca pelas do Pix); e que o
 * "Pagar" sem resposta é cancelado perguntando à maquininha. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  conferirCartoesDoTotem,
  ligarMaquininhaAoTotem,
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
import { criarFonteDoServidor, ErroDoServidor } from "../fonte/servidor";
import { CARTAO_EM_ANDAMENTO, CartaoEmAndamento, type Gaveta } from "../fonte/retomada";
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
let cookie: string;
let totemId: number;
let fonte: ReturnType<typeof criarFonteDoServidor>;
/** A maquininha do lado do teste (aprovar, recusar, chegar ao terminal). */
let maquininha: ProvedorCartaoPresencialSimulado;
/** Sem provedor do cartão no servidor (o cartão não aparece). */
let semProvedor = false;
let aparelho: Map<string, string>;
const gaveta: Gaveta = { getItem: (k) => aparelho.get(k) ?? null, setItem: (k, v) => void aparelho.set(k, v), removeItem: (k) => void aparelho.delete(k) };
const reiniciar = () => (fonte = criarFonteDoServidor({ buscar, gaveta }));
const sufixo = randomUUID().slice(0, 6);
const ambiente = { ...process.env };
const BASE = "http://totem.local";
let rede: "boa" | "o pagar se perde" = "boa";
/** Cada caminho que a fonte pediu (para conferir que o cartão nunca passa pelas rotas do Pix). */
let caminhos: string[] = [];

const buscar: typeof fetch = async (caminho, o) => {
  const req = new Request(`${BASE}${String(caminho)}`, {
    method: o?.method,
    body: o?.body,
    headers: { ...(o?.headers as Record<string, string>), host: "totem.local", origin: BASE, cookie, "x-forwarded-for": "10.77.0.2" },
  });
  const limpo = String(caminho).split("?")[0]!;
  caminhos.push(limpo);
  const [, rota, id, acao] = /^\/api\/totem\/(\w+)(?:\/(\w+))?(?:\/(\w+))?$/.exec(limpo)!;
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
  usarCartao((b) => (semProvedor ? null : (new ProvedorCartaoPresencialSimulado(b) as ProvedorCartaoPresencial)));
  maquininha = new ProvedorCartaoPresencialSimulado(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Fonte cartão ${sufixo}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fonte cartão ${sufixo}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne fonte cartão ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "500", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: `Prato fonte cartão ${sufixo}`, categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 2900, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  process.env.CONFIAR_PROXY = "1";
});
let n = 0;
beforeEach(async () => {
  rede = "boa";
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
