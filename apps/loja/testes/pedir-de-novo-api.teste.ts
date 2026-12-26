/**
 * "Pedir de novo" pela API da loja (E28 parte 2, decisão 0070). Contra PostgreSQL real, só dados fictícios, com a loja no
 * papel restrito dela (`erp_loja`). Cobre: pelo link, a mesma resposta 404 do link para todo "não achei", sem cache e fora
 * da busca; o limite por CÓDIGO e por IP; o código nunca na tabela dos limites; no pedido da conta, a observação pelo link só
 * para o cookie da conta dona; pela conta, só a própria conta, com Origin.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  enviadorSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  VERSAO_DO_ACEITE,
  type Ator,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, chaveDe, encerrarOsAbertos, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as conta from "../src/servidor/conta";
import * as api from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
let gerente: Ator;
let produtoId: number;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const ipNovo = () => `10.70.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  api.usarPix(() => new ProvedorPixSimulado(lojaDb));
  conta.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Pedir de novo API ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa de novo API ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne de novo API ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato de novo API ${s}`, categoriaId: cat, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
});
afterAll(async () => {
  // Os pedidos deste arquivo ficaram esperando o Pix: encerrados como o worker faria (um Pix aberto para sempre ocuparia a
  // volta da conferência de outro arquivo, que trata no máximo 20 por vez).
  await encerrarOsAbertos(db, "de-novo-api");
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await lojaDb.destroy();
  await db.destroy();
});

function req(caminho: string, opcoes: { metodo?: string; corpo?: unknown; cookie?: string; origem?: string | null; ip?: string } = {}) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.origem !== null && metodo !== "GET") headers.origin = opcoes.origem ?? BASE;
  if (opcoes.corpo !== undefined) headers["content-type"] = "application/json";
  return new Request(`${BASE}${caminho}`, { method: metodo, headers, body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo) });
}
const deNovo = (segredo: string, ip?: string, cookie?: string) => api.pedirDeNovo(req(`/api/loja/pedido/${segredo}/pedir-de-novo`, { metodo: "GET", ip, cookie }), segredo);
const agir = (acao: string, opcoes: Parameters<typeof req>[1] = {}) => conta.agirNaConta(req(`/api/loja/conta/${acao}`, opcoes), { params: Promise.resolve({ acao }) });
async function atrasDoProxy<T>(fn: () => Promise<T>): Promise<T> {
  const antes = process.env.CONFIAR_PROXY;
  process.env.CONFIAR_PROXY = "1";
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.CONFIAR_PROXY;
    else process.env.CONFIAR_PROXY = antes;
  }
}
async function comLimites<T>(l: Partial<(typeof api.LIMITES)["pedirDeNovo"]>, fn: () => Promise<T>): Promise<T> {
  const original = { ...api.LIMITES.pedirDeNovo };
  Object.assign(api.LIMITES.pedirDeNovo, l);
  try {
    return await fn();
  } finally {
    Object.assign(api.LIMITES.pedirDeNovo, original);
  }
}
/** O "Pagar" pela API (o pedido fica aguardando o Pix: para pedir de novo, não precisa estar pago). */
async function pedido(cookie?: string): Promise<string> {
  const corpo = { chave: chaveDe("de-novo-api"), receber: "retirada", itens: [{ produtoId, quantidade: 2, observacao: "bem passado" }], cliente: { nome: "Olga Teste", telefone: telefone() }, forma: "pix", totalVistoCentavos: 6000 };
  const r = await atrasDoProxy(() =>
    api.pedir(new Request(`${BASE}/api/loja/pedir`, { method: "POST", headers: { host: "localhost:3001", origin: BASE, "content-type": "application/json", "x-forwarded-for": ipNovo(), ...(cookie ? { cookie } : {}) }, body: JSON.stringify(corpo) })),
  );
  expect(r.status).toBe(200);
  return ((await r.json()) as { acompanhar: string }).acompanhar;
}
async function entrarPelaApi(): Promise<string> {
  const email = `de.novo.api.${s}.${randomUUID().slice(0, 4)}@exemplo.com`;
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Hugo Conta", telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}

describe("pedir de novo pelo link (E28 parte 2, decisão 0070)", () => {
  it("o link certo: os itens, sem cache e fora da busca; todo 'não achei' tem a MESMA resposta do link", async () => {
    const segredo = await pedido();
    const r = await deNovo(segredo);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    expect(await r.json()).toEqual({
      receber: "retirada",
      itens: [{ situacao: "igual", produtoId, nome: `Prato de novo API ${s}`, quantidade: 2, observacao: "bem passado", detalhe: [], unitarioCentavos: 3000, aviso: null }],
    });
    const respostas: { status: number; corpo: string }[] = [];
    for (const errado of [randomBytes(32).toString("base64url"), segredo.slice(0, -2) + "zz", "curto", "x".repeat(200), "%00"]) {
      const e = await deNovo(errado);
      respostas.push({ status: e.status, corpo: await e.text() });
    }
    expect(new Set(respostas.map((x) => JSON.stringify(x))).size).toBe(1);
    expect(respostas[0]).toEqual({ status: 404, corpo: JSON.stringify({ erro: "nao_encontrado", mensagem: api.PEDIDO_NAO_ENCONTRADO }) });
  });

  it("pedido feito COM conta: pelo link, sem cookie ou com o de OUTRA conta, sem a observação; com o cookie da conta dona, com ela", async () => {
    const eu = await entrarPelaApi();
    const outra = await entrarPelaApi();
    const segredo = await pedido(eu);
    const semObs = { situacao: "igual", produtoId, nome: `Prato de novo API ${s}`, quantidade: 2, detalhe: [], unitarioCentavos: 3000, aviso: null };
    for (const cookie of [undefined, outra, `${conta.COOKIE_CLIENTE}=${"x".repeat(43)}`]) {
      const r = await deNovo(segredo, undefined, cookie);
      expect(r.status).toBe(200);
      const texto = await r.text();
      expect(JSON.parse(texto)).toEqual({ receber: "retirada", itens: [semObs] });
      expect(texto).not.toContain("bem passado");
    }
    const dona = await deNovo(segredo, undefined, eu);
    expect(await dona.json()).toEqual({ receber: "retirada", itens: [{ ...semObs, observacao: "bem passado" }] });
    // Pedido de convidado: com qualquer cookie (ou nenhum), a observação volta.
    const convidado = await pedido();
    expect((await (await deNovo(convidado, undefined, outra)).json()).itens[0].observacao).toBe("bem passado");
  });

  it("limite por CÓDIGO (mesmo de IPs diferentes e sem IP) e por IP (quem tenta adivinhar); o código não vai para a tabela dos limites", async () => {
    // Cada rajada numa janela só do limite (minuto fixo, pelo relógio do banco), com pedidos e IPs novos: atravessando a
    // virada, a contagem recomeçava e o 429 esperado virava 200 (suíte de 22/12/2026, a 11ª do limite padrão).
    const usados: string[] = [];
    await naMesmaJanela(db, ["minuto"], async () => {
      const a = await pedido();
      const b = await pedido();
      usados.push(a, b);
      await atrasDoProxy(() =>
        comLimites({ link: 3 }, async () => {
          const s1: number[] = [];
          for (let i = 0; i < 4; i++) s1.push((await deNovo(a, ipNovo())).status);
          expect(s1).toEqual([200, 200, 200, 429]);
          expect((await deNovo(b, ipNovo())).status).toBe(200);
        }),
      );
    });
    await naMesmaJanela(db, ["minuto"], async () => {
      const c = await pedido();
      usados.push(c);
      await comLimites({ link: 2 }, async () => {
        expect([(await deNovo(c)).status, (await deNovo(c)).status, (await deNovo(c)).status]).toEqual([200, 200, 429]);
      });
    });
    await naMesmaJanela(db, ["minuto"], async () => {
      const certo = await pedido();
      usados.push(certo);
      await atrasDoProxy(() =>
        comLimites({ ip: 3 }, async () => {
          const ip = ipNovo();
          const s1: number[] = [];
          for (let i = 0; i < 4; i++) s1.push((await deNovo(randomBytes(32).toString("base64url"), ip)).status);
          expect(s1).toEqual([404, 404, 404, 429]);
          expect((await deNovo(certo, ip)).status).toBe(429);
          expect((await deNovo(certo, ipNovo())).status).toBe(200);
        }),
      );
    });
    // Com o limite padrão (10 por código por minuto), de IPs diferentes: o 11º é barrado.
    await naMesmaJanela(db, ["minuto"], async () => {
      const d = await pedido();
      usados.push(d);
      await atrasDoProxy(async () => {
        const s1: number[] = [];
        for (let i = 0; i < 11; i++) s1.push((await deNovo(d, ipNovo())).status);
        expect(s1).toEqual([...Array<number>(10).fill(200), 429]);
      });
    });
    for (const segredo of usados) expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_publico WHERE chave LIKE ${`%${segredo}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("pedir de novo pela conta (E28 parte 2, decisão 0070)", () => {
  it("só pedido da própria conta; sem Origin ou de outra origem, 403; outra conta, 404; sem conta, 401; o limite próprio da ação", async () => {
    const eu = await entrarPelaApi();
    const outra = await entrarPelaApi();
    await pedido(eu);
    const ref = (await (await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie: eu }))).json()).conta.pedidos[0].ref as number;
    expect((await agir("pedir-de-novo", { corpo: { ref }, cookie: eu, origem: null })).status).toBe(403);
    expect((await agir("pedir-de-novo", { corpo: { ref }, cookie: eu, origem: "https://outro-site.example" })).status).toBe(403);
    const deOutra = await agir("pedir-de-novo", { corpo: { ref }, cookie: outra });
    expect([deOutra.status, await deOutra.json()]).toEqual([404, { erro: "nao_encontrado", mensagem: "Pedido não encontrado." }]);
    expect((await agir("pedir-de-novo", { corpo: { ref } })).status).toBe(401);
    expect((await agir("pedir-de-novo", { corpo: { ref: "1" }, cookie: eu })).status).toBe(400);
    const r = await agir("pedir-de-novo", { corpo: { ref }, cookie: eu });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await r.json()).itens).toEqual([expect.objectContaining({ situacao: "igual", produtoId, quantidade: 2, unitarioCentavos: 3000 })]);
    // A ação tem o limite dela (por aparelho), separado do "mexer" da conta.
    expect(conta.LIMITES_DA_CONTA.pedirDeNovo).toEqual({ ip: 30, aparelho: 30, email: 0, todos: 6_000 });
    const original = { ...conta.LIMITES_DA_CONTA.pedirDeNovo };
    Object.assign(conta.LIMITES_DA_CONTA.pedirDeNovo, { aparelho: 1 });
    try {
      // Duas na mesma janela do minuto (pelo relógio do banco): a segunda passa do 1 por aparelho.
      const segunda = await naMesmaJanela(db, ["minuto"], async () => {
        await agir("pedir-de-novo", { corpo: { ref }, cookie: eu });
        return (await agir("pedir-de-novo", { corpo: { ref }, cookie: eu })).status;
      });
      expect(segunda).toBe(429);
    } finally {
      Object.assign(conta.LIMITES_DA_CONTA.pedirDeNovo, original);
    }
  });
});
