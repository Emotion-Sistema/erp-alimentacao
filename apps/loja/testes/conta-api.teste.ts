/**
 * API pública da conta do cliente (E26 parte 2, decisão 0053; skill pagina-publica). Contra PostgreSQL real, só dados
 * fictícios: cookie HttpOnly e SameSite, Origin obrigatório nos POST, limite por e-mail, resposta sem dado de outra
 * pessoa, a revisão do pedido com a conta do aparelho (o desconto não passa de uma conta para outra pela memória) e o
 * endereço usado no limite (IPv4 escrito como IPv6).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { criarUsuario, enviadorSimulado, salvarBairroDaLojaOnline, salvarCategoria, salvarProduto, salvarTipoDeProducao, SENHA_DE_TESTE, VERSAO_DO_ACEITE, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as conta from "../src/servidor/conta";
import { blocoV6, enderecoDoLimite } from "../src/servidor/http";
import * as loja from "../src/servidor/loja-online";

let db: Banco;
let gerente: Ator;
let produtoId: number;
let bairroId: number;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  conta.usarBanco(() => db);
  conta.usarEnviador(() => enviadorSimulado);
  loja.usarBanco(() => db);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Conta API ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa conta API ${s}`, area: "cozinha" })).id;
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato conta API ${s}`, categoriaId: cat, precoCentavos: 4000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  bairroId = (await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro conta API ${s}`, taxaCentavos: 0, minutosEntrega: 10 })).bairros.find((b) => b.nome === `Bairro conta API ${s}`)!.id;
});
afterAll(() => db.destroy());

function req(caminho: string, opcoes: { metodo?: string; corpo?: unknown; cookie?: string; origem?: string | null } = {}) {
  const metodo = opcoes.metodo ?? "POST";
  const headers: Record<string, string> = { host: "localhost:3001" };
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  if (opcoes.origem !== null && metodo !== "GET") headers.origin = opcoes.origem ?? BASE;
  if (opcoes.corpo !== undefined) headers["content-type"] = "application/json";
  return new Request(`${BASE}${caminho}`, { method: metodo, headers, body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo) });
}
const agir = (acao: string, opcoes: Parameters<typeof req>[1] = {}) => conta.agirNaConta(req(`/api/loja/conta/${acao}`, opcoes), { params: Promise.resolve({ acao }) });

/** Cria a conta pela API e devolve o cookie do aparelho. */
async function entrarPelaApi(email: string): Promise<string> {
  const c = await (await agir("codigo", { corpo: { email } })).json();
  const r = await agir("entrar", { corpo: { email, codigo: c.codigoDeTeste, cadastro: { nome: "Cliente API", telefone: "32999991111", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } } });
  expect(r.status).toBe(200);
  const cookie = r.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/SameSite=Lax/);
  expect(cookie).toMatch(/Max-Age=7776000/);
  return cookie.split(";")[0]!;
}

describe("API da conta do cliente", () => {
  it("entrar pelo código grava o cookie; a conta só aparece para o próprio aparelho; sair esquece o cookie", async () => {
    const email = `api.${s}.1@exemplo.com`;
    const cookie = await entrarPelaApi(email);
    const v = await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie }));
    expect(v.headers.get("cache-control")).toBe("no-store");
    expect(await v.json()).toMatchObject({ conta: { email, nome: "Cliente API", telefone: "32999991111" }, entrarDisponivel: true, simulacao: true });
    // Outro aparelho (sem cookie): nada.
    expect((await (await conta.verConta(req("/api/loja/conta", { metodo: "GET" }))).json()).conta).toBeNull();
    const sair = await agir("sair", { cookie });
    expect(sair.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    // Cookie que não vale mais: a leitura manda o navegador esquecer.
    const depois = await conta.verConta(req("/api/loja/conta", { metodo: "GET", cookie }));
    expect((await depois.json()).conta).toBeNull();
    expect(depois.headers.get("set-cookie")).toMatch(/Max-Age=0/);
  });

  it("todo POST exige o Origin da própria loja (sem ele ou de outro site: 403); ação desconhecida: 404", async () => {
    for (const origem of [null, "https://outro-site.example"]) {
      expect((await agir("codigo", { corpo: { email: `api.${s}.x@exemplo.com` }, origem })).status).toBe(403);
      expect((await agir("apagar", { corpo: { confirmar: true }, origem })).status).toBe(403);
    }
    expect((await agir("nao-existe", { corpo: {} })).status).toBe(404);
  });

  it("limite por e-mail: 3 pedidos de código por minuto para o mesmo endereço", async () => {
    const email = `api.${s}.limite@exemplo.com`;
    const status: number[] = [];
    for (let i = 0; i < 4; i++) status.push((await agir("codigo", { corpo: { email } })).status);
    expect(status).toEqual([200, 200, 200, 429]);
  });

  it("revisão com a conta do aparelho: o desconto de funcionário aparece só para ela (a memória não mistura contas)", async () => {
    const login = `func.api.${s}`;
    await criarUsuario(db, gerente, { nome: `Func API ${s}`, login, senha: SENHA_DE_TESTE, cargo: "atendente" });
    const cookie = await entrarPelaApi(`api.${s}.func@exemplo.com`);
    expect((await agir("funcionario", { cookie, corpo: { login, senha: SENHA_DE_TESTE } })).status).toBe(200);
    const corpo = { chave: `api-${randomUUID()}`, receber: "entrega", bairroId, endereco: { rua: "Rua A", numero: "1" }, itens: [{ produtoId, quantidade: 1 }] };
    const comConta = await (await loja.revisar(req("/api/loja/revisar", { corpo, cookie }))).json();
    expect(comConta).toMatchObject({ identificacao: "conta", descontoCentavos: 600, totalCentavos: 3400, desconto: { tipo: "funcionario" } });
    // O mesmo carrinho, logo depois, num aparelho sem conta: sem desconto (e pede nome e telefone).
    const convidado = await (await loja.revisar(req("/api/loja/revisar", { corpo: { ...corpo, chave: `api-${randomUUID()}` } }))).json();
    expect(convidado).toMatchObject({ identificacao: null, descontoCentavos: 0, totalCentavos: 4000 });
    // Apagar a conta pela API: o cookie é esquecido e a revisão volta sem desconto.
    const apagar = await agir("apagar", { cookie, corpo: { confirmar: true } });
    expect(apagar.status).toBe(200);
    expect(apagar.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_dados WHERE email = ${`api.${s}.func@exemplo.com`}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("sem envio de código ligado: a loja diz que a conta não está disponível (o convidado continua pedindo)", async () => {
    conta.usarEnviador(() => null);
    try {
      expect(await (await conta.verConta(req("/api/loja/conta", { metodo: "GET" }))).json()).toMatchObject({ conta: null, entrarDisponivel: false });
      const r = await agir("codigo", { corpo: { email: `api.${s}.sem@exemplo.com` } });
      expect(r.status).toBe(409);
      expect((await r.json()).mensagem).toMatch(/pedir sem conta/);
    } finally {
      conta.usarEnviador(() => enviadorSimulado);
    }
  });
});

describe("endereço do limite de requisições", () => {
  it("IPv4 escrito como IPv6 conta como o IPv4; IPv6 pela faixa /64", () => {
    expect(enderecoDoLimite("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(enderecoDoLimite("::FFFF:203.0.113.9")).toBe("203.0.113.9");
    expect(enderecoDoLimite("0:0:0:0:0:ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(enderecoDoLimite("203.0.113.9")).toBe("203.0.113.9");
    // Dois IPv4 diferentes, escritos como IPv6, NÃO caem no mesmo grupo.
    expect(enderecoDoLimite("::ffff:203.0.113.9")).not.toBe(enderecoDoLimite("::ffff:198.51.100.7"));
    expect(enderecoDoLimite("2001:db8:1:2::1")).toBe(blocoV6("2001:db8:1:2:ffff::9"));
    expect(enderecoDoLimite("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
  });
});
