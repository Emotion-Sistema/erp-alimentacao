/**
 * Os avisos no celular pela API da loja (E28 parte 3, decisão 0071). Contra PostgreSQL real, só dados fictícios, com a loja
 * no papel restrito dela (`erp_loja`). Cobre: a chave pública (e só ela) para o navegador; "Avisar no celular" e "Parar"
 * com Origin obrigatório, corpo pequeno, a MESMA resposta 404 do link para todo "não achei", nenhum detalhe interno no
 * erro, o limite por código e por IP, o pedido da conta só com o cookie da conta dona, a saída da conta que para os
 * avisos na hora, e o "conferir" (a inscrição de agora do navegador está ligada a este pedido?).
 */
import { createECDH, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  AVISOS_SO_NA_CONTA,
  enviadorSimulado,
  LINK_NAO_ENCONTRADO,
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
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import { aparelhoFalso } from "../../../packages/dominio/testes/servidor-de-push-falso";
import * as conta from "../src/servidor/conta";
import * as api from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
let gerente: Ator;
let produtoId: number;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const ipNovo = () => `10.71.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;
let publica: string;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  api.usarPix(() => new ProvedorPixSimulado(lojaDb));
  conta.usarBanco(() => lojaDb);
  conta.usarEnviador(() => enviadorSimulado);
  // Chaves geradas na hora; a loja recebe só a pública.
  const e = createECDH("prime256v1");
  e.generateKeys();
  publica = e.getPublicKey().toString("base64url");
  api.usarChavePublica(() => publica);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Avisos API ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa avisos API ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne avisos API ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato avisos API ${s}`, categoriaId: cat, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
});
afterEach(() => api.usarChavePublica(() => publica));
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await lojaDb.destroy();
  await db.destroy();
});

function req(caminho: string, opcoes: { metodo?: string; corpo?: unknown; bruto?: string; cookie?: string; origem?: string | null; ip?: string } = {}) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.origem !== null && metodo !== "GET") headers.origin = opcoes.origem ?? BASE;
  if (opcoes.corpo !== undefined || opcoes.bruto !== undefined) headers["content-type"] = "application/json";
  return new Request(`${BASE}${caminho}`, { method: metodo, headers, body: opcoes.bruto ?? (opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo)) });
}
const ligar = (segredo: string, opcoes: Parameters<typeof req>[1] = {}) => api.inscreverAvisos(req(`/api/loja/pedido/${segredo}/avisos`, opcoes), segredo);
const parar = (segredo: string, opcoes: Parameters<typeof req>[1] = {}) => api.pararAvisosDoAparelho(req(`/api/loja/pedido/${segredo}/avisos/parar`, opcoes), segredo);
const conferir = (segredo: string, opcoes: Parameters<typeof req>[1] = {}) => api.conferirAvisosDoAparelho(req(`/api/loja/pedido/${segredo}/avisos/conferir`, opcoes), segredo);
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
/** Paga pela API (sem confirmar): o segredo do link. */
async function pedido(cookie?: string): Promise<string> {
  const corpo = { chave: `avisos-api-${randomUUID()}`, receber: "retirada", itens: [{ produtoId, quantidade: 1 }], cliente: { nome: "Helena Avisos", telefone: telefone() }, forma: "pix", totalVistoCentavos: 3000 };
  const r = await atrasDoProxy(() =>
    api.pedir(new Request(`${BASE}/api/loja/pedir`, { method: "POST", headers: { host: "localhost:3001", origin: BASE, "content-type": "application/json", "x-forwarded-for": ipNovo(), ...(cookie ? { cookie } : {}) }, body: JSON.stringify(corpo) })),
  );
  expect(r.status).toBe(200);
  return ((await r.json()) as { acompanhar: string }).acompanhar;
}
async function entrarPelaApi(): Promise<string> {
  const email = `avisos.api.${s}.${randomUUID().slice(0, 4)}@exemplo.com`;
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Íris Conta", telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  return r.headers.get("set-cookie")!.split(";")[0]!;
}
/**
 * Os limites contam por janela de minuto fixa (no relógio do banco): uma rajada que atravessa a virada recomeça a conta e
 * o último pedido não dá 429. Cada rajada daqui roda em `naMesmaJanela` (perto da virada espera o minuto novo e, se mesmo
 * assim virar no meio, repete do zero): por isso cada vez usa código e IP novos. Antes era só a espera, sem conferir depois
 * (uma rajada lenta, na máquina carregada, ainda podia atravessar; o CEP do Clube, sem nada, falhou assim no CI do PR 431).
 */
const motivoDe = async (ref: string) =>
  (await sql<{ motivo: string | null }>`SELECT f.motivo FROM loja_aviso_inscricao i LEFT JOIN loja_aviso_inscricao_fim f ON f.inscricao_id = i.id WHERE i.ref = ${ref}`.execute(db)).rows[0]?.motivo ?? null;

describe("avisos no celular pela API da loja (decisão 0071)", () => {
  it("GET /api/loja/avisos: só a chave pública, sem cache; sem chave no servidor, nula (o botão não aparece)", async () => {
    const r = await api.verChaveDosAvisos(req("/api/loja/avisos", { metodo: "GET" }));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ chave: publica });
    api.usarChavePublica(() => null);
    expect(await (await api.verChaveDosAvisos(req("/api/loja/avisos", { metodo: "GET" }))).json()).toEqual({ chave: null });
    // Sem chave, "Avisar no celular" responde que não está disponível (e nada é gravado).
    const segredo = await pedido();
    const l = await ligar(segredo, { corpo: aparelhoFalso().inscricao });
    expect(l.status).toBe(409);
  });

  it("ligar: Origin obrigatório e da própria loja; corpo pequeno; inscrição inválida sem detalhe interno; o mesmo 404 do link para todo 'não achei'", async () => {
    const segredo = await pedido();
    const a = aparelhoFalso().inscricao;
    expect((await ligar(segredo, { corpo: a, origem: null })).status).toBe(403);
    expect((await ligar(segredo, { corpo: a, origem: "https://outro-site.exemplo" })).status).toBe(403);
    expect((await ligar(segredo, { bruto: JSON.stringify({ ...a, lixo: "x".repeat(5000) }) })).status).toBe(400);
    const ruim = await ligar(segredo, { corpo: { ...a, endpoint: "https://banco.interno/x" } });
    expect(ruim.status).toBe(400);
    expect(await ruim.json()).toEqual({ erro: "dados_invalidos", mensagem: "Não deu para ligar os avisos neste navegador." });
    // Todo "não achei" igual ao do link (código errado, fora do formato, inventado).
    const doLink = await (await api.verPedido(req(`/api/loja/pedido/${"A".repeat(43)}`, { metodo: "GET" }), "A".repeat(43))).json();
    expect(doLink).toEqual({ erro: "nao_encontrado", mensagem: LINK_NAO_ENCONTRADO });
    for (const errado of ["A".repeat(43), segredo.slice(1), "x", `${segredo}A`]) {
      const r = await ligar(errado, { corpo: a });
      expect(r.status, errado).toBe(404);
      expect(await r.json()).toEqual(doLink);
      const p = await parar(errado, { corpo: { endpoint: a.endpoint } });
      expect(p.status).toBe(404);
      expect(await p.json()).toEqual(doLink);
    }
    const ok = await ligar(segredo, { corpo: a });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const { ref } = (await ok.json()) as { ref: string };
    expect(Object.keys((await (await ligar(segredo, { corpo: a })).json()) as object)).toEqual(["ref"]);
    // Parar: Origin obrigatório; depois, a inscrição terminou ("cliente").
    expect((await parar(segredo, { corpo: { endpoint: a.endpoint }, origem: null })).status).toBe(403);
    expect((await parar(segredo, { corpo: { endpoint: a.endpoint } })).status).toBe(200);
    expect(await motivoDe(ref)).toBe("cliente");
  });

  it("conferir (revisão do PR 363, rodada 2, item 7): só 'ligados' sim ou não, para ESTA inscrição do navegador e ESTE pedido; Origin obrigatório; o mesmo 404 do link", async () => {
    const segredo = await pedido();
    const outro = await pedido();
    const a = aparelhoFalso().inscricao;
    const refeita = aparelhoFalso().inscricao;
    const ligados = async (s: string, endpoint: string) => {
      const r = await conferir(s, { corpo: { endpoint } });
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-store");
      const j = (await r.json()) as Record<string, unknown>;
      expect(Object.keys(j)).toEqual(["ligados"]);
      return j.ligados;
    };
    expect(await ligados(segredo, a.endpoint)).toBe(false);
    expect((await ligar(segredo, { corpo: a })).status).toBe(200);
    expect(await ligados(segredo, a.endpoint)).toBe(true);
    // A inscrição do navegador foi refeita (outro endereço) e ligada a OUTRO pedido: para este, não está ligada.
    expect((await ligar(outro, { corpo: refeita })).status).toBe(200);
    expect(await ligados(segredo, refeita.endpoint)).toBe(false);
    expect(await ligados(outro, a.endpoint)).toBe(false);
    expect(await ligados(outro, refeita.endpoint)).toBe(true);
    // Terminada no servidor (parou; o servidor de push recusou...): não está mais ligada. Parar num pedido não mexe na
    // inscrição do mesmo endereço em outro pedido.
    expect((await ligar(outro, { corpo: a })).status).toBe(200);
    expect((await parar(segredo, { corpo: { endpoint: a.endpoint } })).status).toBe(200);
    expect(await ligados(segredo, a.endpoint)).toBe(false);
    expect(await ligados(outro, a.endpoint)).toBe(true);
    // Origin, corpo e o 404 igual ao do link.
    expect((await conferir(segredo, { corpo: { endpoint: a.endpoint }, origem: null })).status).toBe(403);
    expect((await conferir(segredo, { corpo: { endpoint: a.endpoint, lixo: 1 } })).status).toBe(400);
    const doLink = await (await api.verPedido(req(`/api/loja/pedido/${"A".repeat(43)}`, { metodo: "GET" }), "A".repeat(43))).json();
    const nao = await conferir("A".repeat(43), { corpo: { endpoint: a.endpoint } });
    expect(nao.status).toBe(404);
    expect(await nao.json()).toEqual(doLink);
  });

  it("limite por código (10 por minuto, de IPs diferentes) e por IP; o código nunca vai para a tabela dos limites", async () => {
    const a = aparelhoFalso().inscricao;
    // O primeiro código antes da rajada (criar um pedido é a parte lenta); se a rajada repetir, um código novo.
    const usados = [await pedido()];
    let vez = 0;
    const status = await naMesmaJanela(db, ["minuto"], async () => {
      if (vez++ > 0) usados.push(await pedido());
      const segredo = usados.at(-1)!;
      return atrasDoProxy(async () => {
        const st: number[] = [];
        for (let i = 0; i < 11; i++) st.push((await ligar(segredo, { corpo: a, ip: ipNovo() })).status);
        return st;
      });
    });
    expect(status.slice(0, 10).every((x) => x === 200)).toBe(true);
    expect(status[10]).toBe(429);
    // Os 21 pedidos antes da rajada (criar um pedido é a parte lenta). Se a rajada repetir, o IP é novo; cada pedido
    // recebe um aparelho a mais (longe do teto de 10 por código e de 5 aparelhos por pedido).
    const pedidos: string[] = [];
    for (let i = 0; i < 21; i++) pedidos.push(await pedido());
    const porIp = await naMesmaJanela(db, ["minuto"], () =>
      atrasDoProxy(async () => {
        const ip = ipNovo();
        const st: number[] = [];
        for (const outro of pedidos) st.push((await ligar(outro, { corpo: aparelhoFalso().inscricao, ip })).status);
        return st;
      }),
    );
    expect(porIp.slice(0, 20).every((x) => x === 200)).toBe(true);
    expect(porIp[20]).toBe(429);
    const chaves = (await sql<{ chave: string }>`SELECT chave FROM limite_publico WHERE chave LIKE 'loja:avisos:%'`.execute(db)).rows.map((r) => r.chave);
    for (const segredo of usados) expect(chaves.some((c) => c.includes(segredo) || c.includes(segredo.slice(0, 20)))).toBe(false);
  });

  it("conferir: limite próprio por código (30 por minuto, de IPs diferentes) e por IP (60); o código nunca vai para a tabela dos limites (revisão do PR 363, rodada 3, item 4)", async () => {
    const a = aparelhoFalso().inscricao;
    // O código ligado antes da rajada; se a rajada repetir, outro código ligado (a contagem do conferir começa do zero).
    const usados: string[] = [];
    const novoLigado = async () => {
      usados.push(await pedido());
      expect((await ligar(usados.at(-1)!, { corpo: a })).status).toBe(200);
    };
    await novoLigado();
    let vez = 0;
    const status = await naMesmaJanela(db, ["minuto"], async () => {
      if (vez++ > 0) await novoLigado();
      const segredo = usados.at(-1)!;
      return atrasDoProxy(async () => {
        const st: number[] = [];
        for (let i = 0; i < 31; i++) st.push((await conferir(segredo, { corpo: { endpoint: a.endpoint }, ip: ipNovo() })).status);
        return st;
      });
    });
    const segredo = usados.at(-1)!;
    expect(status.slice(0, 30).every((x) => x === 200)).toBe(true);
    expect(status[30]).toBe(429);
    // O limite do conferir é dele: ligar e parar o mesmo pedido continuam valendo.
    expect((await parar(segredo, { corpo: { endpoint: a.endpoint } })).status).toBe(200);
    // Por IP: 60 por minuto (códigos no formato certo, de pedidos que não existem: contam do mesmo jeito).
    const porIp = await naMesmaJanela(db, ["minuto"], () =>
      atrasDoProxy(async () => {
        const ip = ipNovo();
        const st: number[] = [];
        for (let i = 0; i < 61; i++) {
          const outro = randomUUID().replace(/-/g, "").padEnd(43, "A").slice(0, 43);
          st.push((await conferir(outro, { corpo: { endpoint: a.endpoint }, ip })).status);
        }
        return st;
      }),
    );
    expect(porIp.slice(0, 60).every((x) => x === 404)).toBe(true);
    expect(porIp[60]).toBe(429);
    const chaves = (await sql<{ chave: string }>`SELECT chave FROM limite_publico WHERE chave LIKE 'loja:conferirAvisos:%'`.execute(db)).rows.map((r) => r.chave);
    expect(chaves.length).toBeGreaterThan(0);
    for (const sg of usados) expect(chaves.some((c) => c.includes(sg) || c.includes(sg.slice(0, 20)))).toBe(false);
  });

  it("pedido da conta: sem cookie ou com outra conta, recusado; com a conta dona, liga; 'Sair' para os avisos na hora", async () => {
    const dona = await entrarPelaApi();
    const outra = await entrarPelaApi();
    const segredo = await pedido(dona);
    const a = aparelhoFalso().inscricao;
    for (const cookie of [undefined, outra, "erp_cliente=invalido"]) {
      const r = await ligar(segredo, { corpo: a, cookie });
      expect(r.status, String(cookie)).toBe(403);
      expect(await r.json()).toEqual({ erro: "sem_permissao", mensagem: AVISOS_SO_NA_CONTA });
    }
    const r = await ligar(segredo, { corpo: a, cookie: dona });
    expect(r.status).toBe(200);
    const { ref } = (await r.json()) as { ref: string };
    expect(await motivoDe(ref)).toBeNull();
    expect((await agir("sair", { corpo: {}, cookie: dona })).status).toBe(200);
    expect(await motivoDe(ref)).toBe("saiu_da_conta");
    // Depois de sair, o mesmo aparelho sem a conta não liga de novo.
    expect((await ligar(segredo, { corpo: a, cookie: dona })).status).toBe(403);
  });

  it("'Sair de todos' e 'Apagar a conta' param os avisos de todos os aparelhos da conta", async () => {
    for (const acao of ["sair-de-todos", "apagar"] as const) {
      const c1 = await entrarPelaApi();
      const segredo = await pedido(c1);
      const r = await ligar(segredo, { corpo: aparelhoFalso().inscricao, cookie: c1 });
      const { ref } = (await r.json()) as { ref: string };
      expect((await agir(acao, { corpo: acao === "apagar" ? { confirmar: true } : {}, cookie: c1 })).status).toBe(200);
      expect(await motivoDe(ref), acao).toBe("saiu_da_conta");
    }
  });
});
